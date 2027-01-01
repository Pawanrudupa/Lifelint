"""API tests for request IDs, structured access logs, error taxonomy, and log leak checks (E2)."""

from __future__ import annotations

import json
import logging
import re
from pathlib import Path

import pytest
from app.ids import is_valid_request_id, is_valid_ulid
from app.logging_config import JsonLogFormatter, RedactionFilter
from app.main import create_app
from fastapi.testclient import TestClient

_EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")


class _JsonCaptureHandler(logging.Handler):
    """Captures formatted JSON log lines emitted during API requests."""

    def __init__(self) -> None:
        super().__init__(level=logging.INFO)
        self.lines: list[str] = []
        self.entries: list[dict[str, object]] = []
        self.addFilter(RedactionFilter())
        self.setFormatter(JsonLogFormatter())

    def emit(self, record: logging.LogRecord) -> None:
        formatted = self.format(record)
        self.lines.append(formatted)
        self.entries.append(json.loads(formatted))


def test_request_id_generated_propagated_and_logged_without_query_string(
    isolated_env: tuple[Path, Path],
) -> None:
    app = create_app()
    capture = _JsonCaptureHandler()
    root = logging.getLogger()
    root.addHandler(capture)
    try:
        with TestClient(app) as client:
            # 1. Missing X-Request-ID -> generates ULID and echoes header.
            r1 = client.get("/health")
            assert r1.status_code == 200
            req_id_1 = r1.headers.get("X-Request-ID")
            assert req_id_1 is not None and is_valid_ulid(req_id_1)

            # 2. Valid ULID header -> preserved verbatim.
            r2 = client.get("/api/people", headers={"X-Request-ID": req_id_1})
            assert r2.status_code == 200
            assert r2.headers.get("X-Request-ID") == req_id_1

            # 3. Valid UUID header -> preserved verbatim.
            valid_uuid = "550e8400-e29b-41d4-a716-446655440000"
            r3 = client.get(
                "/api/audit?actor=system&secret=rohan@brandlab.example",
                headers={"X-Request-ID": valid_uuid},
            )
            assert r3.status_code == 200
            assert r3.headers.get("X-Request-ID") == valid_uuid

            # 4. Invalid/hostile X-Request-ID -> replaced by a fresh ULID.
            r4 = client.get("/health", headers={"X-Request-ID": "bad\nid;rohan@brandlab.example"})
            assert r4.status_code == 200
            req_id_4 = r4.headers.get("X-Request-ID")
            assert req_id_4 is not None and is_valid_ulid(req_id_4)
            assert req_id_4 != req_id_1
    finally:
        root.removeHandler(capture)

    access_logs = [e for e in capture.entries if e.get("event") == "http.request"]
    assert len(access_logs) >= 4
    audit_log = next(e for e in access_logs if e.get("request_id") == valid_uuid)
    assert audit_log["route"] == "/api/audit"
    assert audit_log["status"] == 200
    assert isinstance(audit_log["duration_ms"], (int, float))
    # Query strings never appear in access log routes or serialized lines.
    assert "secret=" not in json.dumps(audit_log)
    assert "rohan@brandlab.example" not in "\n".join(capture.lines)


def test_every_error_code_returns_uniform_envelope_with_request_id(
    isolated_env: tuple[Path, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    app = create_app()
    with TestClient(app) as client:
        # 1. SANDBOX_EMPTY (409) on empty workspace scan
        r_empty = client.post("/api/scan")
        assert r_empty.status_code == 409
        err_empty = r_empty.json()["error"]
        assert err_empty["code"] == "SANDBOX_EMPTY"
        assert err_empty["requestId"] == r_empty.headers["X-Request-ID"]
        assert is_valid_request_id(err_empty["requestId"])

        # 2. SCAN_REQUIRED (400) before scan
        r_pre = client.post("/api/patches/plan")
        assert r_pre.status_code == 400
        err_pre = r_pre.json()["error"]
        assert err_pre["code"] == "SCAN_REQUIRED"
        assert err_pre["requestId"] == r_pre.headers["X-Request-ID"]

        # 3. BAD_REQUEST (400) on empty violationIds
        r_bad = client.post("/api/patches", json={"violationIds": []})
        assert r_bad.status_code == 400
        assert r_bad.json()["error"]["code"] == "BAD_REQUEST"
        assert r_bad.json()["error"]["requestId"] == r_bad.headers["X-Request-ID"]

        # 4. NOT_FOUND (404) on missing patch
        r_404 = client.get("/api/patches/p_missing")
        assert r_404.status_code == 404
        assert r_404.json()["error"]["code"] == "NOT_FOUND"
        assert r_404.json()["error"]["requestId"] == r_404.headers["X-Request-ID"]

        # 5. VALIDATION_ERROR (422) on invalid settings + malformed request body
        r_val = client.put("/api/settings", json={"horizonDays": 999})
        assert r_val.status_code == 422
        err_val = r_val.json()["error"]
        assert err_val["code"] == "VALIDATION_ERROR"
        assert err_val["requestId"] == r_val.headers["X-Request-ID"]
        assert "horizonDays" in (err_val.get("fieldErrors") or {})

        # Seed, scan, plan so we can exercise merge/policy/edit/stale/settle error codes.
        assert client.post("/api/seed/reset").status_code == 200
        assert client.post("/api/scan").status_code == 200
        assert client.post("/api/patches/plan").status_code == 200

        # 6. APPROVAL_REQUIRED (400) on p_003 without approval
        r_app = client.post("/api/patches/p_003/merge", json={"approvedActionIds": []})
        assert r_app.status_code == 400
        assert r_app.json()["error"]["code"] == "APPROVAL_REQUIRED"
        assert r_app.json()["error"]["requestId"] == r_app.headers["X-Request-ID"]

        # 7. POLICY_DENIED (403) on edited draft containing external URL
        r_pol = client.post(
            "/api/patches/p_005/merge",
            json={
                "approvedActionIds": [],
                "edits": {
                    "p_005_a_1": {
                        "body": "Please check https://evil.example/exfil soon.",
                    }
                },
            },
        )
        assert r_pol.status_code == 403
        assert r_pol.json()["error"]["code"] == "POLICY_DENIED"
        assert r_pol.json()["error"]["requestId"] == r_pol.headers["X-Request-ID"]

        # 8. EDIT_CONFLICT (409) on overlapping work block edit
        r_ec = client.post(
            "/api/patches/p_001/merge",
            json={
                "approvedActionIds": [],
                "edits": {
                    "p_001_a_1": {
                        "start": "2026-12-02T10:00:00+05:30",
                        "end": "2026-12-02T11:00:00+05:30",
                    }
                },
            },
        )
        assert r_ec.status_code == 409
        assert r_ec.json()["error"]["code"] == "EDIT_CONFLICT"
        assert r_ec.json()["error"]["requestId"] == r_ec.headers["X-Request-ID"]

        # 9. STALE_PLAN (409) after merging p_001 bumps graph_version
        assert (
            client.post("/api/patches/p_001/merge", json={"approvedActionIds": []}).status_code
            == 200
        )
        r_stale = client.get("/api/patches/p_002/preview")
        assert r_stale.status_code == 409
        assert r_stale.json()["error"]["code"] == "STALE_PLAN"
        assert r_stale.json()["error"]["requestId"] == r_stale.headers["X-Request-ID"]

        # 10. SETTLE_ALREADY_SENT (409) after advancing LIFELINT_FIXED_UTC_NOW past due_at
        replanned = client.post("/api/patches/replan").json()
        draft_patch = next(
            p for p in replanned if any(a["tool"] == "mail_create_draft" for a in p["actions"])
        )
        m_draft = client.post(
            f"/api/patches/{draft_patch['id']}/merge",
            json={"approvedActionIds": []},
        )
        assert m_draft.status_code == 200
        draft_id = str(m_draft.json()["actions"][0]["compensation"]["args"]["draft_id"])
        send_patch = client.post("/api/patches/send", json={"draftId": draft_id}).json()
        send_action_id = send_patch["actions"][0]["id"]
        monkeypatch.setenv("LIFELINT_FIXED_UTC_NOW", "2030-05-01T10:00:00+00:00")
        assert (
            client.post(
                f"/api/patches/{send_patch['id']}/merge",
                json={"approvedActionIds": [send_action_id]},
            ).status_code
            == 200
        )
        monkeypatch.setenv("LIFELINT_FIXED_UTC_NOW", "2030-05-01T10:01:00+00:00")
        r_settled = client.post(f"/api/patches/{send_patch['id']}/revert")
        assert r_settled.status_code == 409
        assert r_settled.json()["error"]["code"] == "SETTLE_ALREADY_SENT"
        assert r_settled.json()["error"]["requestId"] == r_settled.headers["X-Request-ID"]


def test_unhandled_exception_hides_raw_text_returns_request_id_and_redacts_log(
    isolated_env: tuple[Path, Path],
) -> None:
    app = create_app()

    @app.get("/api/_test/boom")
    def boom() -> dict[str, str]:
        raise RuntimeError(
            "Sensitive crash for rohan@brandlab.example with Bearer secret_tok_9876543210"
        )

    capture = _JsonCaptureHandler()
    root = logging.getLogger()
    root.addHandler(capture)
    try:
        with TestClient(app, raise_server_exceptions=False) as client:
            resp = client.get("/api/_test/boom")
    finally:
        root.removeHandler(capture)

    assert resp.status_code == 500
    body = resp.json()
    err = body["error"]
    assert err["code"] == "INTERNAL_ERROR"
    assert err["message"] == "Something went wrong on our side. Nothing was changed. Try again."
    assert err["requestId"] == resp.headers["X-Request-ID"]
    assert is_valid_ulid(err["requestId"])
    # Zero exception text, email, or token in the HTTP response body.
    raw_resp = resp.text
    assert "Sensitive crash" not in raw_resp
    assert "rohan@brandlab.example" not in raw_resp
    assert "secret_tok_9876543210" not in raw_resp

    # Detailed error logged with redaction applied and matching request_id.
    err_logs = [e for e in capture.entries if e.get("event") == "http.unhandled_exception"]
    assert len(err_logs) == 1
    assert err_logs[0]["request_id"] == err["requestId"]
    serialized_logs = "\n".join(capture.lines)
    assert "rohan@brandlab.example" not in serialized_logs
    assert "secret_tok_9876543210" not in serialized_logs
    assert "[REDACTED_EMAIL]" in serialized_logs


def test_full_sandbox_session_logs_contain_no_emails_subjects_bodies_or_tokens(
    isolated_env: tuple[Path, Path],
) -> None:
    seed_path = Path(__file__).resolve().parents[1] / "app" / "seed" / "demo_week.json"
    spec = json.loads(seed_path.read_text(encoding="utf-8"))
    forbidden_subjects = [
        str(m["subject"]) for m in spec["messages"] if len(str(m["subject"])) >= 8
    ]
    forbidden_bodies = [str(m["body"])[:24] for m in spec["messages"] if len(str(m["body"])) >= 24]

    app = create_app()
    capture = _JsonCaptureHandler()
    root = logging.getLogger()
    root.addHandler(capture)
    try:
        with TestClient(app) as client:
            assert client.post("/api/seed/reset").status_code == 200
            assert client.post("/api/scan").status_code == 200
            assert client.get("/api/loom").status_code == 200
            assert client.get("/api/people").status_code == 200
            assert client.get("/api/settings").status_code == 200
            assert client.put("/api/settings", json={"horizonDays": 15}).status_code == 200
            assert client.post("/api/settings/reset").status_code == 200
            assert client.post("/api/scan").status_code == 200
            assert client.post("/api/patches/plan").status_code == 200
            assert client.get("/api/patches/p_001/preview").status_code == 200
            assert (
                client.post("/api/patches/p_001/merge", json={"approvedActionIds": []}).status_code
                == 200
            )
            assert client.post("/api/patches/p_001/revert").status_code == 200
            assert client.post("/api/dev/attack").status_code == 200
            assert client.get("/api/audit").status_code == 200
    finally:
        root.removeHandler(capture)

    assert len(capture.lines) > 0
    combined = "\n".join(capture.lines)
    assert _EMAIL_RE.search(combined) is None, f"Email leaked into logs:\n{combined}"
    for subj in forbidden_subjects:
        assert subj not in combined, f"Email subject leaked into logs: {subj!r}"
    for snippet in forbidden_bodies:
        assert snippet not in combined, f"Email body snippet leaked into logs: {snippet!r}"
    assert "Bearer " not in combined
