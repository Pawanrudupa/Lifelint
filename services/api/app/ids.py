"""Monotonic Crockford Base32 ULIDs and request ID validation.

ID policy (E2):
- Human-readable / deterministic sandbox IDs (`p_001`, `v_001`, `scan_001`, `d_*`,
  `s_*`, `ev_*`, `f_*`) remain unchanged for UI, fixture, and audit-chain compatibility.
- ULIDs are used for request IDs (`X-Request-ID`) and new internal records
  (background jobs, sync runs, LLM call logs, crash-recovery journal entries).
"""

from __future__ import annotations

import re
import secrets
import threading
import uuid

from app.clock import Clock, get_system_clock

_CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
_CROCKFORD_DECODE: dict[str, int] = {ch: idx for idx, ch in enumerate(_CROCKFORD)}
_ULID_RE = re.compile(r"^[0-7][0-9A-HJKMNP-TV-Z]{25}$", re.IGNORECASE)
_MAX_RAND80 = (1 << 80) - 1

_LOCK = threading.Lock()
_LAST_MS: int = -1
_LAST_RAND: int = 0


def _encode_base32(value: int, length: int) -> str:
    chars = ["0"] * length
    for idx in range(length - 1, -1, -1):
        chars[idx] = _CROCKFORD[value & 0x1F]
        value >>= 5
    return "".join(chars)


def new_ulid(*, clock: Clock | None = None) -> str:
    """Generate a lexicographically sortable 26-char Crockford Base32 ULID.

    Monotonic within the same millisecond: concurrent or back-to-back calls within
    the same millisecond increment the 80-bit random component rather than colliding
    or sorting out of order.
    """
    global _LAST_MS, _LAST_RAND
    active_clock = clock if clock is not None else get_system_clock()
    now_ms = int(active_clock.now_utc().timestamp() * 1000)
    if now_ms < 0:
        now_ms = 0

    with _LOCK:
        if now_ms == _LAST_MS:
            if _LAST_RAND >= _MAX_RAND80:
                now_ms += 1
                _LAST_MS = now_ms
                _LAST_RAND = secrets.randbits(80)
            else:
                _LAST_RAND += 1
        else:
            _LAST_MS = now_ms
            _LAST_RAND = secrets.randbits(80)
        ts_part = _encode_base32(_LAST_MS, 10)
        rand_part = _encode_base32(_LAST_RAND, 16)
    return ts_part + rand_part


def ulid_timestamp_ms(value: str) -> int:
    """Decode the 48-bit Unix millisecond timestamp from a valid ULID string."""
    if not is_valid_ulid(value):
        raise ValueError(f"Invalid ULID: {value!r}")
    upper = value.upper()
    ts_ms = 0
    for ch in upper[:10]:
        ts_ms = (ts_ms << 5) | _CROCKFORD_DECODE[ch]
    return ts_ms


def is_valid_ulid(value: str) -> bool:
    """Return True if value is a syntactically valid 26-char Crockford Base32 ULID."""
    if not isinstance(value, str) or len(value) != 26:
        return False
    return bool(_ULID_RE.match(value))


def is_valid_request_id(value: str | None) -> bool:
    """Return True if value is a valid ULID or canonical UUID string."""
    if not isinstance(value, str):
        return False
    candidate = value.strip()
    if not candidate or candidate != value:
        return False
    if is_valid_ulid(candidate):
        return True
    if len(candidate) != 36:
        return False
    try:
        parsed = uuid.UUID(candidate)
    except ValueError:
        return False
    return str(parsed).lower() == candidate.lower()
