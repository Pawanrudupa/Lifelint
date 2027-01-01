"""Validation and provenance tagging for user edits to PatchActions."""

from __future__ import annotations

import unicodedata
from datetime import UTC, datetime
from typing import Any

from app.models import ChangeSet, PatchAction
from app.safety.trust import Tagged

ALLOWED_EDIT_FIELDS_BY_TOOL: dict[str, frozenset[str]] = {
    "calendar_create_event": frozenset({"title", "start", "end"}),
    "calendar_move_event": frozenset({"start"}),
    "calendar_create_reminder": frozenset({"at"}),
    "mail_create_draft": frozenset({"subject", "body"}),
}

MIN_EVENT_DURATION_MINUTES = 15
MAX_EVENT_DURATION_MINUTES = 480
TIME_STEP_MINUTES = 15
TITLE_MAX_LENGTH = 120
SUBJECT_MAX_LENGTH = 150
BODY_MAX_LENGTH = 4000

_FORBIDDEN_KEY_MESSAGES: dict[str, str] = {
    "tool": "Tool cannot be edited.",
    "to_person_id": "Recipient cannot be edited.",
    "toPersonId": "Recipient cannot be edited.",
    "to": "Recipient cannot be edited.",
    "recipient": "Recipient cannot be edited.",
    "event_id": "Event ID cannot be edited.",
    "eventId": "Event ID cannot be edited.",
    "draft_id": "Draft ID cannot be edited.",
    "draftId": "Draft ID cannot be edited.",
    "send_id": "Send ID cannot be edited.",
    "sendId": "Send ID cannot be edited.",
    "risk": "Risk level cannot be edited.",
    "compensation": "Undo action cannot be edited.",
    "idempotency_key": "Idempotency key cannot be edited.",
    "idempotencyKey": "Idempotency key cannot be edited.",
    "lease_epoch": "Lease epoch cannot be edited.",
    "expected_start": "Precondition cannot be edited.",
    "expected_end": "Precondition cannot be edited.",
}


class EditValidationError(ValueError):
    """Raised when a patch edit request contains invalid fields or values."""


def _validate_single_line_text(value: Any, *, label: str, max_length: int) -> str:
    if not isinstance(value, str):
        raise EditValidationError(f"{label} must be text.")
    if any(unicodedata.category(ch).startswith("C") for ch in value):
        raise EditValidationError(f"{label} cannot contain line breaks or control characters.")
    trimmed = value.strip()
    if not trimmed:
        raise EditValidationError(f"{label} cannot be empty.")
    if len(value) > max_length or len(trimmed) > max_length:
        raise EditValidationError(f"{label} must be {max_length} characters or fewer.")
    return trimmed


def _validate_multiline_body(value: Any) -> str:
    if not isinstance(value, str):
        raise EditValidationError("Draft body must be text.")
    normalized = value.replace("\r\n", "\n")
    for ch in normalized:
        if ch in ("\n", "\t"):
            continue
        if unicodedata.category(ch) in ("Cc", "Cf", "Cs", "Co"):
            raise EditValidationError("Draft body contains invalid control characters.")
    if not normalized.strip():
        raise EditValidationError("Draft body cannot be empty.")
    if len(normalized) > BODY_MAX_LENGTH:
        raise EditValidationError(f"Draft body must be {BODY_MAX_LENGTH} characters or fewer.")
    return normalized


def _parse_tz_iso_step(value: Any, *, label: str) -> tuple[str, datetime]:
    if not isinstance(value, str):
        raise EditValidationError(f"{label} must be an ISO timestamp string.")
    raw = value.strip()
    if not raw or ("T" not in raw and "t" not in raw and " " not in raw):
        raise EditValidationError(f"{label} must be a valid ISO date and time.")
    try:
        dt = datetime.fromisoformat(raw)
    except ValueError as exc:
        raise EditValidationError(f"{label} must be a valid ISO timestamp.") from exc
    if dt.tzinfo is None or dt.utcoffset() is None:
        raise EditValidationError(f"{label} must include a timezone offset.")
    if dt.minute % TIME_STEP_MINUTES != 0 or dt.second != 0 or dt.microsecond != 0:
        raise EditValidationError(f"{label} must align to 15-minute steps.")
    return raw, dt


def _reject_disallowed_key(action: PatchAction, key: str) -> None:
    if key in _FORBIDDEN_KEY_MESSAGES:
        raise EditValidationError(_FORBIDDEN_KEY_MESSAGES[key])
    allowed = ALLOWED_EDIT_FIELDS_BY_TOOL.get(action.tool)
    if not allowed:
        raise EditValidationError("This action step cannot be edited.")
    if action.tool == "calendar_move_event" and key == "end":
        raise EditValidationError(
            "End time cannot be edited when moving an event; it keeps the original duration."
        )
    raise EditValidationError(f"Field '{key}' cannot be edited on this step.")


def validate_and_apply_patch_edits(
    patch: ChangeSet,
    edits: dict[str, dict[str, Any]] | None,
) -> tuple[list[PatchAction], dict[str, dict[str, Tagged[Any]]]]:
    """Validate per-tool edits, apply them to copies of `patch.actions`, and tag provenance."""
    if not edits:
        return list(patch.actions), {}

    actions_by_id = {act.id: act for act in patch.actions}
    for action_id in edits:
        if action_id not in actions_by_id:
            raise EditValidationError(f"Action '{action_id}' does not belong to this fix.")

    updated_actions: list[PatchAction] = []
    provenance_by_action: dict[str, dict[str, Tagged[Any]]] = {}

    for action in patch.actions:
        raw_patch = edits.get(action.id)
        if raw_patch is None:
            updated_actions.append(action)
            continue

        allowed_fields = ALLOWED_EDIT_FIELDS_BY_TOOL.get(action.tool, frozenset())
        if not allowed_fields:
            raise EditValidationError("This action step cannot be edited.")

        for key in raw_patch:
            if key not in allowed_fields:
                _reject_disallowed_key(action, key)

        if not raw_patch:
            updated_actions.append(action)
            continue

        new_args = dict(action.args)
        action_prov: dict[str, Tagged[Any]] = {}

        if action.tool == "calendar_create_event":
            if "title" in raw_patch:
                clean_title = _validate_single_line_text(
                    raw_patch["title"],
                    label="Title",
                    max_length=TITLE_MAX_LENGTH,
                )
                new_args["title"] = clean_title
                action_prov["title"] = Tagged(
                    value=clean_title,
                    trust="TRUSTED_USER",
                    sources=("user_edit",),
                )

            if "start" in raw_patch or "end" in raw_patch:
                if "start" in raw_patch:
                    start_raw, start_dt = _parse_tz_iso_step(raw_patch["start"], label="Start time")
                else:
                    start_raw = str(action.args.get("start") or "")
                    _, start_dt = _parse_tz_iso_step(start_raw, label="Start time")

                if "end" in raw_patch:
                    end_raw, end_dt = _parse_tz_iso_step(raw_patch["end"], label="End time")
                else:
                    end_raw = str(action.args.get("end") or "")
                    _, end_dt = _parse_tz_iso_step(end_raw, label="End time")

                if end_dt <= start_dt:
                    raise EditValidationError("End time must be after start time.")
                total_seconds = (end_dt - start_dt).total_seconds()
                if total_seconds % (TIME_STEP_MINUTES * 60) != 0:
                    raise EditValidationError("Duration must align to 15-minute steps.")
                duration_min = int(total_seconds // 60)
                if (
                    duration_min < MIN_EVENT_DURATION_MINUTES
                    or duration_min > MAX_EVENT_DURATION_MINUTES
                ):
                    raise EditValidationError(
                        f"Event duration must be between {MIN_EVENT_DURATION_MINUTES} "
                        f"and {MAX_EVENT_DURATION_MINUTES} minutes."
                    )
                if (
                    start_dt.tzinfo is not None
                    and end_dt.astimezone(start_dt.tzinfo).date() != start_dt.date()
                ):
                    raise EditValidationError("Start and end times must be on the same day.")

                start_utc = start_dt.astimezone(UTC).isoformat()
                end_utc = end_dt.astimezone(UTC).isoformat()
                new_args["start"] = start_utc
                new_args["end"] = end_utc
                if "start" in raw_patch:
                    action_prov["start"] = Tagged(
                        value=start_utc,
                        trust="TRUSTED_USER",
                        sources=("user_edit",),
                    )
                if "end" in raw_patch:
                    action_prov["end"] = Tagged(
                        value=end_utc,
                        trust="TRUSTED_USER",
                        sources=("user_edit",),
                    )

        elif action.tool == "calendar_move_event":
            if "start" in raw_patch:
                _, new_start_dt = _parse_tz_iso_step(raw_patch["start"], label="Start time")
                orig_start = datetime.fromisoformat(str(action.args["start"]))
                orig_end = datetime.fromisoformat(str(action.args["end"]))
                duration = orig_end - orig_start
                new_end_dt = new_start_dt + duration
                if new_start_dt.tzinfo is not None:
                    orig_start_local = orig_start.astimezone(new_start_dt.tzinfo)
                    orig_end_local = orig_end.astimezone(new_start_dt.tzinfo)
                    if (
                        orig_end_local.date() == orig_start_local.date()
                        and new_end_dt.astimezone(new_start_dt.tzinfo).date() != new_start_dt.date()
                    ):
                        raise EditValidationError("Moved event must stay on the same day.")
                new_start_utc = new_start_dt.astimezone(UTC).isoformat()
                new_end_utc = new_end_dt.astimezone(UTC).isoformat()
                new_args["start"] = new_start_utc
                new_args["end"] = new_end_utc
                action_prov["start"] = Tagged(
                    value=new_start_utc,
                    trust="TRUSTED_USER",
                    sources=("user_edit",),
                )
                action_prov["end"] = Tagged(
                    value=new_end_utc,
                    trust="TRUSTED_USER",
                    sources=("user_edit",),
                )

        elif action.tool == "calendar_create_reminder":
            if "at" in raw_patch:
                _, at_dt = _parse_tz_iso_step(raw_patch["at"], label="Reminder time")
                at_utc = at_dt.astimezone(UTC).isoformat()
                new_args["at"] = at_utc
                action_prov["at"] = Tagged(
                    value=at_utc,
                    trust="TRUSTED_USER",
                    sources=("user_edit",),
                )

        elif action.tool == "mail_create_draft":
            if "subject" in raw_patch:
                clean_subject = _validate_single_line_text(
                    raw_patch["subject"],
                    label="Subject",
                    max_length=SUBJECT_MAX_LENGTH,
                )
                new_args["subject"] = clean_subject
                action_prov["subject"] = Tagged(
                    value=clean_subject,
                    trust="TRUSTED_USER",
                    sources=("user_edit",),
                )
            if "body" in raw_patch:
                clean_body = _validate_multiline_body(raw_patch["body"])
                new_args["body"] = clean_body
                action_prov["body"] = Tagged(
                    value=clean_body,
                    trust="TRUSTED_USER",
                    sources=("user_edit",),
                )

        updated_actions.append(action.model_copy(update={"args": new_args}))
        if action_prov:
            provenance_by_action[action.id] = action_prov

    return updated_actions, provenance_by_action
