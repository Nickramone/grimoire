"""Where an entry lives: the system compendium that opens a link to it.

Older links name an entry by its sheet, not by a system:
``/compendium/<type>/<id>?schema=<sheet>`` (and ``/bestiary/...`` for monsters).
They come from notes outside Grimoire and from converted entries' text, so
they cannot be rewritten; this finds the first system the reader can see whose
compendium holds the entry, and the app opens it there.

Also the systems with a compendium, for the sidebar's Compendium and Bestiary
shortcuts.
"""
from typing import Optional

from fastapi import Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ...auth import CurrentUser, get_current_user
from ...config import get_db
from ...services import access_control
from ...services.characters import compendium as svc


class CompendiumSystemSummary(BaseModel):
    """A system the caller can see that has a compendium."""

    id: str
    name: str
    game_type: Optional[str] = None
    # "gm" or "admin" for a GM's reference such as a bestiary.
    access_level: Optional[str] = None


class CompendiumLocation(BaseModel):
    """The system compendium an entry opens in."""

    system_id: str
    game_type: Optional[str] = None
    content_type: str
    entry_id: str
    origin: str = ""


def locate_entry(
    content_type: str = Query(..., alias="type", description="The entry's content type"),
    entry_id: str = Query(..., alias="id", description="The entry's id"),
    schema: Optional[str] = Query(None, description="The sheet the link names"),
    current_user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """The first system the caller can see whose compendium holds the entry.

    With ``schema`` only systems whose compendium is described by that sheet
    count. A system hidden from the caller is skipped, so a player following a
    link to a monster finds nothing, as on the system page itself.
    """
    account = access_control.load_user(db, current_user)
    for system_id in svc.systems_with_links(db):
        try:
            system = svc.readable_system(db, system_id, account)
        except HTTPException:
            continue
        comp = svc.load(db, system, current_user.id)
        if schema and schema not in comp.schema_ids:
            continue
        entry = svc.find_entry(db, comp, content_type, entry_id)
        if entry is None:
            continue
        return CompendiumLocation(
            system_id=system.id,
            game_type=system.game_type,
            content_type=content_type,
            entry_id=entry_id,
            origin=entry.get("origin") or "",
        )
    raise HTTPException(404, "No compendium you can see holds this entry")


def list_compendium_systems(
    current_user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """The systems the caller can see that are linked to a pack or a sheet."""
    account = access_control.load_user(db, current_user)
    found = []
    for system_id in svc.systems_with_links(db):
        try:
            system = svc.readable_system(db, system_id, account)
        except HTTPException:
            continue
        found.append(
            CompendiumSystemSummary(
                id=system.id,
                name=system.name,
                game_type=system.game_type,
                access_level=system.access_level,
            )
        )
    return sorted(found, key=lambda row: row.name.lower())
