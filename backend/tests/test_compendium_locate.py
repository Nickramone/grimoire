"""Opening an older compendium link, which names a sheet, in a system's compendium."""
from backend.config import SessionLocal
from backend.models import GameSystem

from . import test_compendium as base

# The compendium tests' fixtures, shared rather than copied.
SHEET_ID = base.SHEET_ID
_clean = base._clean
pack_root = base.pack_root
srd = base.srd
system = base.system

URL = "/api/compendium/locate"


def _locate(client, headers, **params):
    return client.get(URL, params=params, headers=headers)


def test_finds_the_system_holding_the_entry(client, player_headers, srd):
    response = _locate(client, player_headers, type="spell", id="fireball", schema=SHEET_ID)
    assert response.status_code == 200, response.text
    assert response.json() == {
        "system_id": srd.id,
        "game_type": srd.game_type,
        "content_type": "spell",
        "entry_id": "fireball",
        "origin": "demo-srd",
    }


def test_without_a_schema_any_system_will_do(client, player_headers, srd):
    body = _locate(client, player_headers, type="spell", id="fireball").json()
    assert body["system_id"] == srd.id


def test_another_sheet_or_a_missing_entry_is_404(client, player_headers, srd):
    assert _locate(client, player_headers, type="spell", id="fireball",
                   schema="other-sheet").status_code == 404
    assert _locate(client, player_headers, type="spell", id="nope",
                   schema=SHEET_ID).status_code == 404


def test_a_system_hidden_from_the_reader_is_skipped(
    client, player_headers, gm_headers, srd
):
    db = SessionLocal()
    try:
        db.query(GameSystem).filter_by(id=srd.id).update({"access_level": "gm"})
        db.commit()
    finally:
        db.close()
    params = {"type": "spell", "id": "fireball", "schema": SHEET_ID}
    assert _locate(client, player_headers, **params).status_code == 404
    assert _locate(client, gm_headers, **params).json()["system_id"] == srd.id


def test_lists_the_systems_with_a_compendium(client, player_headers, gm_headers, srd):
    db = SessionLocal()
    try:
        db.query(GameSystem).filter_by(id=srd.id).update({"access_level": "gm"})
        db.commit()
    finally:
        db.close()
    assert client.get("/api/compendium/systems", headers=player_headers).json() == []
    assert client.get("/api/compendium/systems", headers=gm_headers).json() == [
        {"id": srd.id, "name": srd.name, "game_type": srd.game_type, "access_level": "gm"}
    ]
