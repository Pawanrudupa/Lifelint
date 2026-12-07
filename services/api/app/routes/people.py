"""Read-only trusted people display map endpoint."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends

from app.config import Settings, get_settings
from app.db import connect, init_lifelint_db
from app.models import TrustedPeopleResponse

router = APIRouter(prefix="/api", tags=["people"])
SettingsDep = Annotated[Settings, Depends(get_settings)]


@router.get("/people", response_model=TrustedPeopleResponse)
def get_people(settings: SettingsDep) -> TrustedPeopleResponse:
    """Return a read-only map from trusted person_id to display name.

    Excludes untrusted contacts (trusted=0) and never returns email addresses.
    """
    init_lifelint_db(settings.lifelint_db)
    with connect(settings.lifelint_db) as conn:
        rows = conn.execute(
            "SELECT id, name FROM people WHERE trusted = 1 ORDER BY id ASC"
        ).fetchall()

    people: dict[str, str] = {}
    for row in rows:
        person_id = str(row["id"] or "").strip()
        display_name = str(row["name"] or "").strip()
        if person_id and display_name:
            people[person_id] = display_name
    return TrustedPeopleResponse(people=people)
