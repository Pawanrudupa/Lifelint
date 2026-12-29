"""Tests for monotonic Crockford Base32 ULIDs and request ID validation (E2)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from app.clock import FixedClock
from app.ids import is_valid_request_id, is_valid_ulid, new_ulid, ulid_timestamp_ms


def test_ulid_format_validity_and_timestamp() -> None:
    clock = FixedClock("2026-12-29T01:45:00.123000+00:00")
    uid = new_ulid(clock=clock)
    assert len(uid) == 26
    assert is_valid_ulid(uid) is True
    assert is_valid_request_id(uid) is True
    expected_ms = int(datetime(2026, 12, 29, 1, 45, 0, 123000, tzinfo=UTC).timestamp() * 1000)
    assert ulid_timestamp_ms(uid) == expected_ms


def test_ulid_monotonic_within_same_millisecond_and_unique() -> None:
    clock = FixedClock("2026-12-29T01:45:00.500000+00:00")
    ids = [new_ulid(clock=clock) for _ in range(250)]
    assert len(set(ids)) == 250
    assert ids == sorted(ids)
    # Every pair is strictly increasing lexicographically even with identical millisecond clock.
    for prev, curr in zip(ids[:-1], ids[1:], strict=True):
        assert prev < curr


def test_ulid_sorts_across_advancing_clock() -> None:
    base = datetime(2026, 12, 29, 2, 0, 0, tzinfo=UTC)
    ids: list[str] = []
    for offset_ms in (0, 1, 5, 50, 1000, 60_000):
        ts = base + timedelta(milliseconds=offset_ms)
        ids.append(new_ulid(clock=FixedClock(ts)))
    assert ids == sorted(ids)
    assert len(set(ids)) == len(ids)


def test_request_id_accepts_valid_ulid_and_uuid_and_rejects_hostile() -> None:
    valid_ulid = new_ulid(clock=FixedClock("2026-12-29T02:00:00+00:00"))
    valid_uuid = "550e8400-e29b-41d4-a716-446655440000"
    assert is_valid_request_id(valid_ulid) is True
    assert is_valid_request_id(valid_ulid.lower()) is True
    assert is_valid_request_id(valid_uuid) is True
    assert is_valid_request_id(valid_uuid.upper()) is True

    for bad in [
        "",
        "   ",
        "not-a-valid-id",
        "req_12345",
        "user@example.com",
        "8ZZZZZZZZZZZZZZZZZZZZZZZZZ",  # first char > 7 overflows 48-bit timestamp
        "01ARZ3NDEKTSV4RRFFQ69G5FA!",
        "01ARZ3NDEKTSV4RRFFQ69G5FAV\nINJECTED",
        "550e8400-e29b-41d4-a716-446655440000; DROP TABLE",
    ]:
        assert is_valid_request_id(bad) is False, f"Expected invalid request id: {bad!r}"
