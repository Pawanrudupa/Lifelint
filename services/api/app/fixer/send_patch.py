"""Creation and verification of single-action mail_schedule_send ChangeSets."""

from __future__ import annotations

import json
import sqlite3

from app.clock import Clock, get_scenario_clock
from app.config import Settings
from app.db import connect, init_lifelint_db
from app.fixer.shadow import map_violations_to_persisted_ids, verify_actions_detailed
from app.graph.queries import (
    list_patches,
    list_persisted_violations,
    load_world_snapshot,
)
from app.mcp_gateway import McpGateway
from app.models import ChangeSet, CompensationRef, PatchAction, PolicyResult
from app.safety import audit
from app.safety.policy import count_writes_today, evaluate_action
from app.settings_store import get_user_settings


class PreScanRequiredError(RuntimeError):
    """Raised when creating a send patch before any scan has run."""


class DraftNotFoundError(LookupError):
    """Raised when the requested draft_id does not exist."""


class DraftPolicyDeniedError(PermissionError):
    """Raised when PolicyGate denies scheduling a send for the requested draft."""


class DraftAlreadyScheduledError(RuntimeError):
    """Raised when the draft already has an active scheduled or sent record."""


def _next_patch_counter_conn(conn: sqlite3.Connection) -> int:
    rows = conn.execute("SELECT id FROM patches").fetchall()
    max_num = 0
    for row in rows:
        pid = str(row["id"])
        if pid.startswith("p_") and pid[2:].isdigit():
            max_num = max(max_num, int(pid[2:]))
    return max_num + 1


async def create_send_patch(
    draft_id: str,
    settings: Settings,
    *,
    gateway: McpGateway | None = None,
    scenario_clock: Clock | None = None,
) -> ChangeSet:
    """Validate draft/recipient/sends state and create a proposed mail_schedule_send ChangeSet."""
    active_scenario_clock = scenario_clock or get_scenario_clock(settings)
    now_iso = active_scenario_clock.now_utc_iso()
    active_gateway = (
        gateway
        if gateway is not None
        else McpGateway(
            workspace_db=settings.workspace_db,
            now_iso=now_iso,
            transport=settings.mcp_transport,
        )
    )
    world = await load_world_snapshot(
        workspace_db=settings.workspace_db,
        lifelint_db=settings.lifelint_db,
        now_iso=now_iso,
        gateway=active_gateway,
    )
    if world is None:
        raise PreScanRequiredError("Run POST /api/scan before creating a send patch.")

    draft = next((item for item in world.drafts if item.id == draft_id), None)
    if draft is None:
        raise DraftNotFoundError(f"Draft not found: {draft_id}")

    person = world.people.get(draft.to_person_id)
    if person is None or not person.trusted:
        raise DraftPolicyDeniedError(
            f"Denied: draft '{draft.id}' recipient is not a trusted contact."
        )

    with connect(settings.workspace_db) as wconn:
        active_send = wconn.execute(
            "SELECT state FROM sends WHERE draft_id = ? AND state IN ('scheduled', 'sent') LIMIT 1",
            (draft.id,),
        ).fetchone()
    if active_send is not None:
        raise DraftAlreadyScheduledError(
            f"Draft {draft.id} already has a {active_send['state']} send."
        )

    for existing in list_patches(settings.lifelint_db):
        if (
            existing.status == "proposed"
            and existing.graph_version == world.graph_version
            and len(existing.actions) == 1
            and existing.actions[0].tool == "mail_schedule_send"
            and existing.actions[0].args.get("draft_id") == draft.id
        ):
            return existing

    first_name = person.name.strip().split()[0] if person.name.strip() else person.id
    candidate_action = PatchAction(
        id="pending_a_1",
        seq=1,
        tool="mail_schedule_send",
        args={"draft_id": draft.id, "delay_seconds": settings.settle_seconds},
        risk="irreversible",
        rationale=(
            f"Schedules delivery of draft {draft.id} to {person.name} "
            f"after a {settings.settle_seconds}s settle window."
        ),
        compensation=CompensationRef(
            tool="mail_cancel_send",
            args={"send_id": "$result.send_id"},
        ),
        policy=PolicyResult(decision="allow", reason="pending"),
        status="pending",
    )

    used_today = count_writes_today(settings.lifelint_db, world.now)
    policy_res = evaluate_action(
        candidate_action,
        world,
        patch_graph_version=world.graph_version,
        current_graph_version=world.graph_version,
        daily_write_budget=settings.daily_write_budget,
        writes_used_today=used_today,
        lifelint_db=settings.lifelint_db,
    )
    if policy_res.decision == "deny":
        raise DraftPolicyDeniedError(policy_res.reason)

    init_lifelint_db(settings.lifelint_db)
    persisted_violations = list_persisted_violations(settings.lifelint_db, scan_id=world.scan_id)
    _, id_by_sig = map_violations_to_persisted_ids([], persisted_violations)

    with connect(settings.lifelint_db) as lconn:
        patch_id = f"p_{_next_patch_counter_conn(lconn):03d}"
        action = candidate_action.model_copy(update={"id": f"{patch_id}_a_1", "policy": policy_res})
        user_settings = get_user_settings(
            settings.lifelint_db,
            fallback_focus_floor=settings.focus_floor_enabled,
        )
        verification, _, _, _ = verify_actions_detailed(
            world,
            [action],
            user_settings=user_settings,
            patch_prefix=patch_id,
            id_by_signature=id_by_sig,
        )
        if verification.introduces:
            raise DraftPolicyDeniedError(
                "Scheduling this send introduced unexpected schedule violations."
            )

        cs = ChangeSet(
            id=patch_id,
            title=f"Send reply to {first_name}",
            summary=(
                f"Schedules sending draft {draft.id} to {person.name} "
                f"with a {settings.settle_seconds}s cancel window."
            ),
            violation_ids=[],
            actions=[action],
            verification=verification,
            graph_version=world.graph_version,
            status="proposed",
        )
        lconn.execute(
            "INSERT INTO patches (id, violation_ids, title, summary, status, "
            "graph_version, verification, created_at, merged_at, reverted_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)",
            (
                cs.id,
                json.dumps(cs.violation_ids),
                cs.title,
                cs.summary,
                cs.status,
                cs.graph_version,
                json.dumps(cs.verification.model_dump(by_alias=True)),
                world.now,
            ),
        )
        lconn.execute(
            "INSERT INTO patch_actions (id, patch_id, seq, tool, args, risk, "
            "rationale, compensation, policy, status, result) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)",
            (
                action.id,
                cs.id,
                action.seq,
                action.tool,
                json.dumps(action.args),
                action.risk,
                action.rationale,
                json.dumps(action.compensation.model_dump(by_alias=True))
                if action.compensation
                else None,
                json.dumps(action.policy.model_dump(by_alias=True)),
                action.status,
            ),
        )

    audit.append(
        settings.lifelint_db,
        actor="system",
        event="patch.proposed",
        payload={
            "patch_id": cs.id,
            "violation_ids": cs.violation_ids,
            "action_count": len(cs.actions),
        },
        ts=world.now,
    )
    audit.append(
        settings.lifelint_db,
        actor="system",
        event="patch.verified",
        payload={
            "patch_id": cs.id,
            "resolves": cs.verification.resolves,
            "introduces": cs.verification.introduces,
            "score_before": cs.verification.score_before,
            "score_after": cs.verification.score_after,
        },
        ts=world.now,
    )
    return cs
