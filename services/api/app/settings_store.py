"""Typed user settings model, strict validation, SQLite persistence, and audit integration."""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path
from typing import Any, Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import ConfigDict, Field, field_validator, model_validator
from pydantic.alias_generators import to_camel

from app.clock import to_utc_iso
from app.db import bump_graph_version, connect, get_graph_version, init_lifelint_db
from app.models import CamelModel, InvariantId
from app.safety import audit

DEFAULT_TIMEZONE = "Asia/Kolkata"
SANDBOX_TIMEZONE = "Asia/Kolkata"

WeekdayKey = Literal["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
WEEKDAY_KEYS: tuple[WeekdayKey, ...] = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
WEEKDAY_LABELS: dict[WeekdayKey, str] = {
    "mon": "Monday",
    "tue": "Tuesday",
    "wed": "Wednesday",
    "thu": "Thursday",
    "fri": "Friday",
    "sat": "Saturday",
    "sun": "Sunday",
}

ALL_INVARIANT_IDS: tuple[InvariantId, ...] = (
    "PROMISE_HAS_SLOT",
    "DEADLINE_RUNWAY",
    "NO_OVERLAP",
    "TRAVEL_BUFFER",
    "DATE_DISAGREEMENT",
    "RENEWAL_REMINDER",
    "UNANSWERED_REQUEST",
    "FOCUS_FLOOR",
)

DEFAULT_RULES: dict[InvariantId, bool] = {
    "PROMISE_HAS_SLOT": True,
    "DEADLINE_RUNWAY": True,
    "NO_OVERLAP": True,
    "TRAVEL_BUFFER": True,
    "DATE_DISAGREEMENT": True,
    "RENEWAL_REMINDER": True,
    "UNANSWERED_REQUEST": True,
    "FOCUS_FLOOR": False,
}

RULE_AFFECTING_TOP_KEYS = frozenset(
    {"timezone", "workingHours", "horizonDays", "rules", "thresholds"}
)


class SettingsValidationError(ValueError):
    """Raised on settings validation failure with plain-language per-field errors."""

    def __init__(self, field_errors: dict[str, str], message: str | None = None) -> None:
        self.field_errors = field_errors
        if message is None:
            if len(field_errors) == 1:
                message = next(iter(field_errors.values()))
            else:
                message = "Some settings are invalid. Check the highlighted fields and try again."
        self.message = message
        super().__init__(self.message)


def parse_hhmm_to_minutes(raw: object, *, allow_end_of_day: bool = False) -> int | None:
    """Parse an HH:MM string on 15-minute boundaries into minutes since 00:00."""
    if not isinstance(raw, str):
        return None
    text = raw.strip()
    if len(text) != 5 or text[2] != ":":
        return None
    hh_str, mm_str = text[:2], text[3:]
    if not (hh_str.isdigit() and mm_str.isdigit()):
        return None
    hour = int(hh_str)
    minute = int(mm_str)
    if minute not in (0, 15, 30, 45):
        return None
    if allow_end_of_day and hour == 24 and minute == 0:
        return 24 * 60
    if hour < 0 or hour > 23:
        return None
    return hour * 60 + minute


def is_valid_iana_timezone(value: object) -> bool:
    """Return True if value is a non-empty valid IANA timezone name."""
    if not isinstance(value, str):
        return False
    cleaned = value.strip()
    if not cleaned:
        return False
    try:
        ZoneInfo(cleaned)
        return True
    except (ZoneInfoNotFoundError, KeyError, ValueError):
        return False


def _is_strict_int(value: object) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _default_working_hours() -> dict[WeekdayKey, DayWorkingHours]:
    return {
        "mon": DayWorkingHours(day_off=False, start="09:00", end="20:00"),
        "tue": DayWorkingHours(day_off=False, start="09:00", end="20:00"),
        "wed": DayWorkingHours(day_off=False, start="09:00", end="20:00"),
        "thu": DayWorkingHours(day_off=False, start="09:00", end="20:00"),
        "fri": DayWorkingHours(day_off=False, start="09:00", end="20:00"),
        "sat": DayWorkingHours(day_off=True, start="09:00", end="20:00"),
        "sun": DayWorkingHours(day_off=True, start="09:00", end="20:00"),
    }


def _default_rules() -> dict[InvariantId, bool]:
    return dict(DEFAULT_RULES)


class StrictCamelModel(CamelModel):
    """CamelCase Pydantic model rejecting unknown keys."""

    model_config = ConfigDict(
        alias_generator=to_camel,
        populate_by_name=True,
        extra="forbid",
    )


class DayWorkingHours(StrictCamelModel):
    """Working hours for a single weekday in 15-minute steps."""

    day_off: bool = False
    start: str = "09:00"
    end: str = "20:00"

    @field_validator("day_off", mode="before")
    @classmethod
    def check_day_off_bool(cls, v: object) -> bool:
        if not isinstance(v, bool):
            raise ValueError("Day off must be true or false.")
        return v

    @model_validator(mode="after")
    def check_time_range(self) -> DayWorkingHours:
        start_min = parse_hhmm_to_minutes(self.start, allow_end_of_day=False)
        end_min = parse_hhmm_to_minutes(self.end, allow_end_of_day=True)
        if start_min is None:
            raise ValueError("Start time must be a valid 15-minute time (HH:MM).")
        if end_min is None:
            raise ValueError("End time must be a valid 15-minute time (HH:MM).")
        if not self.day_off:
            if end_min <= start_min:
                raise ValueError("End time must be after start time.")
            if end_min - start_min < 60:
                raise ValueError("Working hours must be at least 1 hour long.")
        return self


class RuleThresholds(StrictCamelModel):
    """Numeric thresholds driving the commitment, renewal, and focus invariants."""

    unanswered_request_days: int = 3
    renewal_reminder_lead_days: int = 7
    deadline_runway_hours: int = 3
    promise_buffer_minutes: int = 60
    focus_floor_meeting_hours: int = 4

    @field_validator(
        "unanswered_request_days",
        "renewal_reminder_lead_days",
        "deadline_runway_hours",
        "promise_buffer_minutes",
        "focus_floor_meeting_hours",
        mode="before",
    )
    @classmethod
    def check_strict_int(cls, v: object) -> int:
        if not _is_strict_int(v):
            raise ValueError("Enter a whole number.")
        return int(v)  # type: ignore[arg-type]

    @model_validator(mode="after")
    def check_bounds(self) -> RuleThresholds:
        if not (1 <= self.unanswered_request_days <= 14):
            raise ValueError("Unanswered request window must be between 1 and 14 days.")
        if not (2 <= self.renewal_reminder_lead_days <= 21):
            raise ValueError("Renewal reminder lead time must be between 2 and 21 days.")
        if not (1 <= self.deadline_runway_hours <= 48):
            raise ValueError("Deadline runway must be between 1 and 48 hours.")
        if not (0 <= self.promise_buffer_minutes <= 240):
            raise ValueError("Promise buffer must be between 0 and 240 minutes.")
        if not (1 <= self.focus_floor_meeting_hours <= 8):
            raise ValueError("Daily meeting limit must be between 1 and 8 hours.")
        return self


class UserSettings(StrictCamelModel):
    """Typed user settings controlling timezone display, working hours, lookahead, and rules."""

    timezone: str = DEFAULT_TIMEZONE
    working_hours: dict[WeekdayKey, DayWorkingHours] = Field(default_factory=_default_working_hours)
    horizon_days: int = 14
    mail_lookback_days: int = 30
    rules: dict[InvariantId, bool] = Field(default_factory=_default_rules)
    thresholds: RuleThresholds = Field(default_factory=RuleThresholds)

    @field_validator("timezone", mode="before")
    @classmethod
    def check_timezone(cls, v: object) -> str:
        if not isinstance(v, str) or not is_valid_iana_timezone(v):
            raise ValueError(
                "Choose a valid timezone name (for example, Asia/Kolkata or Europe/London)."
            )
        return v.strip()

    @field_validator("horizon_days", mode="before")
    @classmethod
    def check_horizon_days(cls, v: object) -> int:
        if not _is_strict_int(v):
            raise ValueError("Look-ahead horizon must be a whole number between 7 and 60 days.")
        iv = int(v)  # type: ignore[arg-type]
        if not (7 <= iv <= 60):
            raise ValueError("Look-ahead horizon must be between 7 and 60 days.")
        return iv

    @field_validator("mail_lookback_days", mode="before")
    @classmethod
    def check_mail_lookback_days(cls, v: object) -> int:
        if not _is_strict_int(v):
            raise ValueError("Mail lookback must be a whole number between 7 and 90 days.")
        iv = int(v)  # type: ignore[arg-type]
        if not (7 <= iv <= 90):
            raise ValueError("Mail lookback must be between 7 and 90 days.")
        return iv

    @field_validator("rules", mode="before")
    @classmethod
    def check_rules(cls, v: object) -> dict[InvariantId, bool]:
        if not isinstance(v, dict):
            raise ValueError("Rules must be an object of rule flags.")
        merged = _default_rules()
        for key, flag in v.items():
            if key not in DEFAULT_RULES:
                raise ValueError(f"Unknown rule '{key}'.")
            if not isinstance(flag, bool):
                raise ValueError(f"Rule '{key}' must be on or off.")
            merged[key] = flag
        return merged

    @field_validator("working_hours", mode="before")
    @classmethod
    def check_working_hours(cls, v: object) -> dict[WeekdayKey, DayWorkingHours]:
        if not isinstance(v, dict):
            raise ValueError("Working hours must be an object keyed by weekday.")
        merged = _default_working_hours()
        for key, item in v.items():
            if key not in WEEKDAY_LABELS:
                raise ValueError(f"Unknown weekday '{key}'.")
            if isinstance(item, DayWorkingHours):
                merged[key] = item
            elif isinstance(item, dict):
                merged[key] = DayWorkingHours.model_validate(item)
            else:
                raise ValueError(f"{WEEKDAY_LABELS[key]} working hours must be an object.")
        return merged

    def zone_info(self) -> ZoneInfo:
        """Return the validated ZoneInfo for this settings timezone."""
        return ZoneInfo(self.timezone)

    def working_hours_for_weekday(self, weekday_index: int) -> DayWorkingHours:
        """Return DayWorkingHours for Python datetime.weekday() (0=Mon .. 6=Sun)."""
        return self.working_hours[WEEKDAY_KEYS[weekday_index % 7]]


class UserSettingsResponse(UserSettings):
    """GET /api/settings response including version and sandbox reference timezone."""

    settings_version: int = 1
    sandbox_timezone: str = SANDBOX_TIMEZONE


class UserSettingsUpdateResponse(UserSettingsResponse):
    """PUT /api/settings and POST /api/settings/reset response."""

    rules_changed: bool = False
    graph_version: int = 0
    superseded_patch_ids: list[str] = Field(default_factory=list)


_TOP_FIELD_ALIASES: dict[str, str] = {
    "timezone": "timezone",
    "workingHours": "workingHours",
    "working_hours": "workingHours",
    "horizonDays": "horizonDays",
    "horizon_days": "horizonDays",
    "mailLookbackDays": "mailLookbackDays",
    "mail_lookback_days": "mailLookbackDays",
    "rules": "rules",
    "thresholds": "thresholds",
}

_THRESHOLD_SPECS: dict[str, tuple[str, int, int, str]] = {
    "unansweredRequestDays": ("unanswered_request_days", 1, 14, "Unanswered request window"),
    "unanswered_request_days": ("unanswered_request_days", 1, 14, "Unanswered request window"),
    "renewalReminderLeadDays": ("renewal_reminder_lead_days", 2, 21, "Renewal reminder lead time"),
    "renewal_reminder_lead_days": (
        "renewal_reminder_lead_days",
        2,
        21,
        "Renewal reminder lead time",
    ),
    "deadlineRunwayHours": ("deadline_runway_hours", 1, 48, "Deadline runway"),
    "deadline_runway_hours": ("deadline_runway_hours", 1, 48, "Deadline runway"),
    "promiseBufferMinutes": ("promise_buffer_minutes", 0, 240, "Promise buffer"),
    "promise_buffer_minutes": ("promise_buffer_minutes", 0, 240, "Promise buffer"),
    "focusFloorMeetingHours": ("focus_floor_meeting_hours", 1, 8, "Daily meeting limit"),
    "focus_floor_meeting_hours": ("focus_floor_meeting_hours", 1, 8, "Daily meeting limit"),
}

_THRESHOLD_CAMEL: dict[str, str] = {
    "unanswered_request_days": "unansweredRequestDays",
    "renewal_reminder_lead_days": "renewalReminderLeadDays",
    "deadline_runway_hours": "deadlineRunwayHours",
    "promise_buffer_minutes": "promiseBufferMinutes",
    "focus_floor_meeting_hours": "focusFloorMeetingHours",
}

_THRESHOLD_UNITS: dict[str, str] = {
    "unanswered_request_days": "days",
    "renewal_reminder_lead_days": "days",
    "deadline_runway_hours": "hours",
    "promise_buffer_minutes": "minutes",
    "focus_floor_meeting_hours": "hours",
}


def validate_partial_settings_update(
    current: UserSettings,
    raw_payload: Any,
) -> UserSettings:
    """Merge a partial settings payload onto current and validate strictly with per-field errors."""
    if not isinstance(raw_payload, dict):
        raise SettingsValidationError({"_root": "Settings update must be a JSON object."})

    field_errors: dict[str, str] = {}
    normalized: dict[str, Any] = {}

    for key, val in raw_payload.items():
        if not isinstance(key, str) or key not in _TOP_FIELD_ALIASES:
            field_errors[str(key)] = f"'{key}' is not a supported setting."
            continue
        canonical = _TOP_FIELD_ALIASES[key]
        normalized[canonical] = val

    next_timezone = current.timezone
    if "timezone" in normalized:
        tz_val = normalized["timezone"]
        if not isinstance(tz_val, str) or not is_valid_iana_timezone(tz_val):
            field_errors["timezone"] = (
                "Choose a valid timezone name (for example, Asia/Kolkata or Europe/London)."
            )
        else:
            next_timezone = tz_val.strip()

    next_horizon = current.horizon_days
    if "horizonDays" in normalized:
        hv = normalized["horizonDays"]
        if not _is_strict_int(hv) or not (7 <= int(hv) <= 60):
            field_errors["horizonDays"] = (
                "Look-ahead horizon must be a whole number from 7 to 60 days."
            )
        else:
            next_horizon = int(hv)

    next_lookback = current.mail_lookback_days
    if "mailLookbackDays" in normalized:
        lv = normalized["mailLookbackDays"]
        if not _is_strict_int(lv) or not (7 <= int(lv) <= 90):
            field_errors["mailLookbackDays"] = (
                "Mail lookback must be a whole number from 7 to 90 days."
            )
        else:
            next_lookback = int(lv)

    next_working: dict[WeekdayKey, DayWorkingHours] = {
        wd: DayWorkingHours.model_validate(day.model_dump())
        for wd, day in current.working_hours.items()
    }
    if "workingHours" in normalized:
        raw_wh = normalized["workingHours"]
        if not isinstance(raw_wh, dict):
            field_errors["workingHours"] = "Working hours must list days of the week."
        else:
            for wd_key, raw_day in raw_wh.items():
                if wd_key not in WEEKDAY_LABELS:
                    field_errors[f"workingHours.{wd_key}"] = f"'{wd_key}' is not a valid weekday."
                    continue
                wd: WeekdayKey = wd_key  # type: ignore[assignment]
                day_label = WEEKDAY_LABELS[wd]
                if not isinstance(raw_day, dict):
                    field_errors[f"workingHours.{wd}"] = (
                        f"{day_label} working hours must include dayOff, start, and end."
                    )
                    continue
                allowed_day_keys = {"dayOff", "day_off", "start", "end"}
                unknown_day_keys = [k for k in raw_day if k not in allowed_day_keys]
                if unknown_day_keys:
                    field_errors[f"workingHours.{wd}"] = (
                        f"{day_label} contains unsupported field '{unknown_day_keys[0]}'."
                    )
                    continue

                cur_day = next_working[wd]
                raw_off = raw_day.get("dayOff", raw_day.get("day_off", cur_day.day_off))
                raw_start = raw_day.get("start", cur_day.start)
                raw_end = raw_day.get("end", cur_day.end)

                if not isinstance(raw_off, bool):
                    field_errors[f"workingHours.{wd}"] = f"{day_label} day off must be on or off."
                    continue
                start_min = parse_hhmm_to_minutes(raw_start, allow_end_of_day=False)
                end_min = parse_hhmm_to_minutes(raw_end, allow_end_of_day=True)
                if start_min is None or end_min is None:
                    field_errors[f"workingHours.{wd}"] = (
                        f"{day_label} times must use 15-minute steps "
                        "(for example, 09:00 and 17:30)."
                    )
                    continue
                if not raw_off:
                    if end_min <= start_min:
                        field_errors[f"workingHours.{wd}"] = (
                            f"{day_label} end time must be after start time."
                        )
                        continue
                    if end_min - start_min < 60:
                        field_errors[f"workingHours.{wd}"] = (
                            f"{day_label} working hours must be at least 1 hour long."
                        )
                        continue

                next_working[wd] = DayWorkingHours(
                    day_off=raw_off,
                    start=str(raw_start).strip(),
                    end=str(raw_end).strip(),
                )

    next_rules: dict[InvariantId, bool] = dict(current.rules)
    if "rules" in normalized:
        raw_rules = normalized["rules"]
        if not isinstance(raw_rules, dict):
            field_errors["rules"] = "Rules must be a map of rule toggles."
        else:
            for rule_key, flag in raw_rules.items():
                if rule_key not in DEFAULT_RULES:
                    field_errors[f"rules.{rule_key}"] = f"'{rule_key}' is not a known rule."
                    continue
                if not isinstance(flag, bool):
                    field_errors[f"rules.{rule_key}"] = "Rule toggle must be on or off."
                    continue
                next_rules[rule_key] = flag  # type: ignore[index]

    next_thresholds_dict = current.thresholds.model_dump()
    if "thresholds" in normalized:
        raw_th = normalized["thresholds"]
        if not isinstance(raw_th, dict):
            field_errors["thresholds"] = "Thresholds must be an object of numbers."
        else:
            for th_key, th_val in raw_th.items():
                spec = _THRESHOLD_SPECS.get(str(th_key))
                if spec is None:
                    field_errors[f"thresholds.{th_key}"] = f"'{th_key}' is not a known threshold."
                    continue
                attr_name, min_v, max_v, label = spec
                camel_key = _THRESHOLD_CAMEL[attr_name]
                unit = _THRESHOLD_UNITS[attr_name]
                if not _is_strict_int(th_val) or not (min_v <= int(th_val) <= max_v):
                    field_errors[f"thresholds.{camel_key}"] = (
                        f"{label} must be a whole number from {min_v} to {max_v} {unit}."
                    )
                    continue
                next_thresholds_dict[attr_name] = int(th_val)

    if field_errors:
        raise SettingsValidationError(field_errors)

    return UserSettings(
        timezone=next_timezone,
        working_hours=next_working,
        horizon_days=next_horizon,
        mail_lookback_days=next_lookback,
        rules=next_rules,
        thresholds=RuleThresholds.model_validate(next_thresholds_dict),
    )


def _diff_settings(old: UserSettings, new: UserSettings) -> dict[str, dict[str, Any]]:
    """Compute a flat dotted camelCase diff of changed keys with old and new values."""
    changes: dict[str, dict[str, Any]] = {}
    old_d = old.model_dump(by_alias=True)
    new_d = new.model_dump(by_alias=True)

    for key in ("timezone", "horizonDays", "mailLookbackDays"):
        if old_d[key] != new_d[key]:
            changes[key] = {"old": old_d[key], "new": new_d[key]}

    for wd in WEEKDAY_KEYS:
        if old_d["workingHours"][wd] != new_d["workingHours"][wd]:
            changes[f"workingHours.{wd}"] = {
                "old": old_d["workingHours"][wd],
                "new": new_d["workingHours"][wd],
            }

    for rule_id in ALL_INVARIANT_IDS:
        if old_d["rules"][rule_id] != new_d["rules"][rule_id]:
            changes[f"rules.{rule_id}"] = {
                "old": old_d["rules"][rule_id],
                "new": new_d["rules"][rule_id],
            }

    for th_key in _THRESHOLD_CAMEL.values():
        if old_d["thresholds"][th_key] != new_d["thresholds"][th_key]:
            changes[f"thresholds.{th_key}"] = {
                "old": old_d["thresholds"][th_key],
                "new": new_d["thresholds"][th_key],
            }

    return changes


def _changes_affect_rules_or_planning(changes: dict[str, dict[str, Any]]) -> bool:
    for dotted_key in changes:
        top = dotted_key.split(".", 1)[0]
        if top in RULE_AFFECTING_TOP_KEYS:
            return True
    return False


def _default_settings_with_fallback(*, fallback_focus_floor: bool = False) -> UserSettings:
    rules = _default_rules()
    if fallback_focus_floor:
        rules["FOCUS_FLOOR"] = True
    return UserSettings(rules=rules)


def get_user_settings_with_version(
    lifelint_db: Path,
    *,
    fallback_focus_floor: bool = False,
) -> tuple[UserSettings, int]:
    """Read persisted settings and version from lifelint.db without mutating the database."""
    if not lifelint_db.exists():
        return _default_settings_with_fallback(fallback_focus_floor=fallback_focus_floor), 1

    conn = sqlite3.connect(f"file:{lifelint_db}?mode=ro", uri=True, timeout=30.0)
    conn.row_factory = sqlite3.Row
    try:
        table_row = conn.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'settings'"
        ).fetchone()
        if table_row is None:
            return _default_settings_with_fallback(fallback_focus_floor=fallback_focus_floor), 1
        row = conn.execute("SELECT settings_version, payload FROM settings WHERE id = 1").fetchone()
        if row is None:
            return _default_settings_with_fallback(fallback_focus_floor=fallback_focus_floor), 1
        version = int(row["settings_version"])
        parsed = UserSettings.model_validate(json.loads(str(row["payload"])))
        return parsed, version
    finally:
        conn.close()


def get_user_settings(
    lifelint_db: Path,
    *,
    fallback_focus_floor: bool = False,
) -> UserSettings:
    """Single read-only accessor returning active UserSettings for rules and solver."""
    settings_obj, _ = get_user_settings_with_version(
        lifelint_db,
        fallback_focus_floor=fallback_focus_floor,
    )
    return settings_obj


def _apply_and_persist(
    lifelint_db: Path,
    current: UserSettings,
    current_version: int,
    target: UserSettings,
    *,
    now_iso: str,
) -> UserSettingsUpdateResponse:
    init_lifelint_db(lifelint_db)
    changes = _diff_settings(current, target)
    rules_changed = _changes_affect_rules_or_planning(changes)
    superseded_ids: list[str] = []

    if not changes:
        gv = get_graph_version(lifelint_db)
        return UserSettingsUpdateResponse(
            **target.model_dump(),
            settings_version=current_version,
            sandbox_timezone=SANDBOX_TIMEZONE,
            rules_changed=False,
            graph_version=gv,
            superseded_patch_ids=[],
        )

    next_version = current_version + 1
    now_utc = to_utc_iso(now_iso)
    payload_json = json.dumps(target.model_dump(by_alias=True), sort_keys=True)

    with connect(lifelint_db) as conn:
        conn.execute(
            "INSERT INTO settings (id, settings_version, payload, updated_at) "
            "VALUES (1, ?, ?, ?) "
            "ON CONFLICT(id) DO UPDATE SET "
            "settings_version = excluded.settings_version, "
            "payload = excluded.payload, "
            "updated_at = excluded.updated_at",
            (next_version, payload_json, now_utc),
        )
        if rules_changed:
            rows = conn.execute(
                "SELECT id FROM patches WHERE status = 'proposed' ORDER BY id ASC"
            ).fetchall()
            superseded_ids = [str(r["id"]) for r in rows]
            if superseded_ids:
                conn.execute("UPDATE patches SET status = 'superseded' WHERE status = 'proposed'")

    if rules_changed:
        gv = bump_graph_version(lifelint_db)
    else:
        gv = get_graph_version(lifelint_db)

    audit.append(
        lifelint_db,
        actor="user",
        event="settings.changed",
        payload={
            "settings_version": next_version,
            "changes": changes,
            "rules_changed": rules_changed,
            "graph_version": gv,
            "superseded_patch_ids": superseded_ids,
        },
        ts=now_utc,
    )

    if rules_changed and superseded_ids:
        audit.append(
            lifelint_db,
            actor="system",
            event="patches.replanned",
            payload={
                "graph_version": gv,
                "superseded_ids": superseded_ids,
                "patch_ids": [],
            },
            ts=now_utc,
        )

    return UserSettingsUpdateResponse(
        **target.model_dump(),
        settings_version=next_version,
        sandbox_timezone=SANDBOX_TIMEZONE,
        rules_changed=rules_changed,
        graph_version=gv,
        superseded_patch_ids=superseded_ids,
    )


def update_user_settings(
    lifelint_db: Path,
    raw_patch: Any,
    *,
    now_iso: str,
    fallback_focus_floor: bool = False,
) -> UserSettingsUpdateResponse:
    """Validate, persist, audit, and optionally supersede proposed patches on a partial update."""
    current, current_version = get_user_settings_with_version(
        lifelint_db,
        fallback_focus_floor=fallback_focus_floor,
    )
    validated = validate_partial_settings_update(current, raw_patch)
    return _apply_and_persist(
        lifelint_db,
        current,
        current_version,
        validated,
        now_iso=now_iso,
    )


def reset_user_settings(
    lifelint_db: Path,
    *,
    now_iso: str,
    fallback_focus_floor: bool = False,
) -> UserSettingsUpdateResponse:
    """Reset persisted settings back to defaults."""
    current, current_version = get_user_settings_with_version(
        lifelint_db,
        fallback_focus_floor=fallback_focus_floor,
    )
    defaults = UserSettings()
    return _apply_and_persist(
        lifelint_db,
        current,
        current_version,
        defaults,
        now_iso=now_iso,
    )
