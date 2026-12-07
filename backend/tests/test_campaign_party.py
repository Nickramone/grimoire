"""The party's shared values and lists, and the GM's switch to edit every sheet.

The GM account owns the campaign; the player and the admin have both joined it
and play a character each. Nickramone fork.
"""
import pytest

from backend.config import SessionLocal
from backend.models import (
    AppSetting,
    Campaign,
    CampaignMember,
    CampaignPartyLog,
    CampaignPartyValue,
    Character,
)
from backend.services.characters import party

SCHEMA = {
    "id": "party-demo",
    "name": "Party Demo",
    "fields": {
        "hp": {"type": "number", "label": "HP", "default": 10},
        "gp": {"type": "number", "label": "GP", "default": 0},
        "party_gp": {"type": "number", "label": "GP", "default": 0, "from_campaign": "party:gp"},
        "party_sp": {"type": "number", "label": "SP", "default": 0, "from_campaign": "party:sp"},
        "party_edited": {"type": "text", "label": "Edited", "from_campaign": "party_edited"},
        "party_log": {"type": "textarea", "label": "History", "from_campaign": "party_log"},
        "in_party": {"type": "checkbox", "label": "In a party", "from_campaign": "in_party"},
        "loot": {
            "type": "list",
            "label": "Loot",
            "columns": [
                {"key": "name", "label": "Name", "type": "text"},
                {"key": "attuned", "label": "Attuned", "type": "checkbox"},
            ],
        },
        "party_loot": {
            "type": "list",
            "label": "Party loot",
            "columns": [{"key": "name", "label": "Name", "type": "text"}],
            "from_campaign": "party_list:loot",
        },
    },
}


@pytest.fixture(autouse=True)
def _clean():
    yield
    db = SessionLocal()
    try:
        db.query(CampaignPartyLog).delete()
        db.query(CampaignPartyValue).delete()
        db.query(Character).delete()
        db.query(AppSetting).filter_by(key=party.GM_SETTING_KEY).delete()
        db.commit()
    finally:
        db.close()


@pytest.fixture
def sheets(client, admin_headers, gm_headers, player_headers):
    everyone = (admin_headers, gm_headers, player_headers)
    for headers in everyone:
        resp = client.post("/api/characters/schemas", json={"document": SCHEMA}, headers=headers)
        assert resp.status_code == 200, resp.text
    yield
    for headers in everyone:
        client.delete("/api/characters/schemas/party-demo", headers=headers)


@pytest.fixture
def table(gm_id, player_id, admin_id):
    db = SessionLocal()
    try:
        campaign = Campaign(name="Party Table", owner_id=gm_id)
        db.add(campaign)
        db.flush()
        for user_id in (player_id, admin_id):
            db.add(CampaignMember(campaign_id=campaign.id, user_id=user_id, status="accepted"))
        db.commit()
        return campaign.id
    finally:
        db.close()


def _create(client, headers, name, campaign_id, **data):
    resp = client.post(
        "/api/characters",
        json={"schema_ref": "party-demo", "name": name, "campaign_id": campaign_id, "data": data},
        headers=headers,
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def _get(client, headers, character_id):
    resp = client.get(f"/api/characters/{character_id}", headers=headers)
    assert resp.status_code == 200, resp.text
    return resp.json()


def _patch(client, headers, character_id, body, status=200):
    resp = client.put(f"/api/characters/{character_id}", json=body, headers=headers)
    assert resp.status_code == status, resp.text
    return resp.json()


@pytest.fixture
def hero(client, player_headers, sheets, table):
    return _create(client, player_headers, "Hero", table)


@pytest.fixture
def friend(client, admin_headers, sheets, table):
    return _create(client, admin_headers, "Friend", table)


# --- the schema --------------------------------------------------------------


@pytest.mark.parametrize(
    "definition, message",
    [
        ({"type": "number", "from_campaign": "party:GP"}, "must be one of"),
        ({"type": "text", "from_campaign": "party:gp"}, "must be a number"),
        ({"type": "text", "from_campaign": "in_party"}, "must be a checkbox"),
        ({"type": "number", "from_campaign": "party_log"}, "must be a text or a textarea"),
        ({"type": "text", "from_campaign": "party_list:loot"}, "must be a list"),
    ],
)
def test_the_schema_checks_the_party_sources(client, player_headers, definition, message):
    document = {"id": "bad-party", "name": "Bad", "fields": {"shared": definition}}
    resp = client.post("/api/characters/schemas", json={"document": document}, headers=player_headers)
    assert resp.status_code == 400
    assert message in resp.text


# --- shared values -----------------------------------------------------------


def test_a_shared_value_reaches_every_sheet_at_the_table(client, player_headers, admin_headers, hero, friend):
    assert hero["data"]["in_party"] is True
    assert hero["data"]["party_gp"] == 0

    updated = _patch(
        client, player_headers, hero["id"], {"data": {"party_gp": 25}, "party_seen": {"party_gp": 0}}
    )
    assert updated["party_conflicts"] == []
    assert updated["data"]["party_gp"] == 25

    seen = _get(client, admin_headers, friend["id"])["data"]
    assert seen["party_gp"] == 25
    assert "GP 0 → 25" in seen["party_log"]
    # Not stored on the sheet that wrote it.
    db = SessionLocal()
    try:
        row = db.query(Character).filter_by(id=hero["id"]).first()
        assert (row.data or {}).get("party_gp") != 25
    finally:
        db.close()


def test_the_last_editor_is_named(client, player_headers, admin_headers, hero, friend, player_id):
    _patch(client, player_headers, hero["id"], {"data": {"party_sp": 3}})
    edited = _get(client, admin_headers, friend["id"])["data"]["party_edited"]
    db = SessionLocal()
    try:
        from backend.models import User

        user = db.query(User).filter_by(id=player_id).first()
        name = user.display_name or user.username
    finally:
        db.close()
    assert edited.startswith(f"{name}, ")


def test_a_value_changed_meanwhile_is_not_overwritten(client, player_headers, admin_headers, hero, friend):
    _patch(client, admin_headers, friend["id"], {"data": {"party_gp": 40}, "party_seen": {"party_gp": 0}})
    updated = _patch(
        client,
        player_headers,
        hero["id"],
        {"data": {"party_gp": 10, "hp": 7}, "party_seen": {"party_gp": 0}},
    )
    assert updated["party_conflicts"] == ["party_gp"]
    # The rest of the edit is saved; the party's value is what the friend wrote.
    assert updated["data"]["party_gp"] == 40
    assert updated["data"]["hp"] == 7


def test_a_cleared_field_writes_nothing(client, player_headers, hero):
    _patch(client, player_headers, hero["id"], {"data": {"party_gp": 5}})
    updated = _patch(client, player_headers, hero["id"], {"data": {"party_gp": None}})
    assert updated["data"]["party_gp"] == 5


def test_a_player_with_no_active_character_only_reads(client, player_headers, admin_headers, hero, friend):
    _patch(client, admin_headers, friend["id"], {"status": "retired"})
    updated = _patch(client, admin_headers, friend["id"], {"data": {"party_gp": 99}})
    assert updated["party_conflicts"] == ["party_gp"]
    assert _get(client, player_headers, hero["id"])["data"]["party_gp"] == 0


def test_history_keeps_every_change(client, player_headers, hero):
    for value in (1, 2, 3):
        _patch(client, player_headers, hero["id"], {"data": {"party_gp": value}})
    log = _get(client, player_headers, hero["id"])["data"]["party_log"].splitlines()
    assert len(log) == 3
    assert "GP 2 → 3" in log[0]


def test_no_party_without_a_gm(client, player_headers, sheets):
    alone = _create(client, player_headers, "Loner", None)
    assert alone["data"]["in_party"] is False
    updated = _patch(client, player_headers, alone["id"], {"data": {"party_gp": 12}})
    assert updated["data"]["party_gp"] == 0
    db = SessionLocal()
    try:
        assert db.query(CampaignPartyValue).count() == 0
    finally:
        db.close()


# --- the party's lists -------------------------------------------------------


def test_the_party_list_gathers_every_active_character(client, player_headers, admin_headers, sheets, table):
    hero = _create(client, player_headers, "Hero", table, loot=[{"name": "Wand"}, {"name": "Amulet", "attuned": True}])
    _create(client, admin_headers, "Friend", table, loot=[{"name": "Boots"}])
    gone = _create(client, admin_headers, "Fallen", table, loot=[{"name": "Cursed Ring"}])
    _patch(client, admin_headers, gone["id"], {"status": "dead"})

    rows = _get(client, player_headers, hero["id"])["data"]["party_loot"]
    assert [(row["name"], row["owner"]) for row in rows] == [
        ("Amulet", "Hero"),
        ("Boots", "Friend"),
        ("Wand", "Hero"),
    ]
    assert rows[0]["attuned"] is True
    assert rows[0]["player"]


def test_the_party_list_cannot_be_written(client, player_headers, hero):
    updated = _patch(client, player_headers, hero["id"], {"data": {"party_loot": [{"name": "Fake"}]}})
    assert updated["data"]["party_loot"] == []


# --- the GM ------------------------------------------------------------------


def test_the_gm_edits_every_sheet_once_switched_on(client, gm_headers, player_headers, admin_headers, hero, table):
    _patch(client, gm_headers, hero["id"], {"data": {"hp": 3}}, status=404)
    assert _get(client, gm_headers, hero["id"])["editable"] is False

    resp = client.put(f"/api/campaigns/{table}/gm-edits-all", json={"on": True}, headers=player_headers)
    assert resp.status_code == 403
    resp = client.put(f"/api/campaigns/{table}/gm-edits-all", json={"on": True}, headers=gm_headers)
    assert resp.status_code == 200, resp.text
    assert resp.json() == {"on": True, "editable": True}
    assert client.get(f"/api/campaigns/{table}/gm-edits-all", headers=player_headers).json() == {
        "on": True,
        "editable": False,
    }

    sheet = _get(client, gm_headers, hero["id"])
    assert sheet["editable"] is True
    assert sheet["gm_edits_all"] is True
    assert _patch(client, gm_headers, hero["id"], {"data": {"hp": 3}})["data"]["hp"] == 3
    # The GM writes the party's values too, and the player still owns the rest.
    assert _patch(client, gm_headers, hero["id"], {"data": {"party_gp": 8}})["data"]["party_gp"] == 8
    _patch(client, gm_headers, hero["id"], {"status": "dead"}, status=403)

    client.put(f"/api/campaigns/{table}/gm-edits-all", json={"on": False}, headers=gm_headers)
    _patch(client, gm_headers, hero["id"], {"data": {"hp": 4}}, status=404)


def test_the_gm_screen_shows_the_party(client, gm_headers, player_headers, admin_headers, sheets, table):
    hero = _create(client, player_headers, "Hero", table, loot=[{"name": "Wand"}])
    _patch(client, player_headers, hero["id"], {"data": {"party_gp": 30}})
    client.put(f"/api/campaigns/{table}/gm-edits-all", json={"on": True}, headers=gm_headers)

    resp = client.get(f"/api/campaigns/{table}/gm-screen/party", headers=gm_headers)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    shared = body["party"]
    assert {"key": "gp", "label": "GP", "value": 30} in shared["values"]
    assert shared["edited"]
    assert shared["log"][0]["after"] == 30
    assert [row["name"] for row in shared["lists"]["loot"]] == ["Wand"]
    assert all(character["editable"] for character in body["characters"])
