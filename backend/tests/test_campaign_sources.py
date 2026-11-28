"""The books a campaign admits: its characters pick from those alone.

A pack holds Fireball (PHB) and Toll the Dead (XGE), and a server ruleset
Shadow Blade (XGE); the table's own ruleset holds Frost Bolt (Custom). Species
and lineages share one list.
"""
import pytest

from backend.config import SessionLocal
from backend.models import AppSetting, Campaign, CampaignMember, Character
from backend.services.characters import campaign_sources as cs

SCHEMA_ID = "sources-demo"

SCHEMA = {
    "id": SCHEMA_ID,
    "name": "Sources Demo",
    "fields": {
        "spells": {"type": "content_list", "content_type": "spell"},
        "lineage": {"type": "content_ref", "content_type": "lineage"},
    },
    "computed": {"spell_count": {"formula": "len(spells)"}},
    "content_types": {
        "spell": {
            "label": "Spell",
            "label_plural": "Spells",
            "source_field": "source",
            "filter_fields": ["source"],
            "fields": {"name": {"type": "text"}, "source": {"type": "text"}},
        },
        "species": {
            "label_plural": "Species",
            "source_field": "source",
            "fields": {"name": {"type": "text"}, "source": {"type": "text"}},
        },
        "lineage": {
            "source_field": "source",
            "source_group": "species",
            "fields": {"name": {"type": "text"}, "source": {"type": "text"}},
        },
        "trait": {"fields": {"name": {"type": "text"}, "source": {"type": "text"}}},
    },
}


def _campaign(owner_id, *members, name="Sources Table"):
    db = SessionLocal()
    try:
        campaign = Campaign(name=name, owner_id=owner_id)
        db.add(campaign)
        db.flush()
        for user_id in members:
            db.add(CampaignMember(campaign_id=campaign.id, user_id=user_id, status="accepted"))
        db.commit()
        return campaign.id
    finally:
        db.close()


@pytest.fixture
def table(gm_id, player_id):
    return _campaign(gm_id, player_id)


@pytest.fixture
def catalog(client, admin_headers, gm_headers, player_headers, table):
    from backend.models import ContentEntry, ContentPack, Ruleset, RulesetEntry  # noqa: PLC0415

    for headers in (admin_headers, gm_headers, player_headers):
        resp = client.post("/api/characters/schemas", json={"document": SCHEMA}, headers=headers)
        assert resp.status_code == 200, resp.text
    db = SessionLocal()
    try:
        pack = ContentPack(pack_id="sources-pack", schema_id=SCHEMA_ID, name="Pack")
        db.add(pack)
        db.flush()
        for content_type, entry_id, name, source in (
            ("spell", "fireball", "Fireball", "PHB"),
            ("spell", "toll", "Toll the Dead", "XGE"),
            ("species", "elf", "Elf", "PHB"),
            ("lineage", "drow", "Drow", "PHB"),
            ("lineage", "sea", "Sea Elf", "MPMM"),
            ("trait", "darkvision", "Darkvision", "MPMM"),
        ):
            db.add(ContentEntry(
                pack_id=pack.id, schema_id=SCHEMA_ID, content_type=content_type,
                entry_id=entry_id, source="pack", name=name,
                data={"name": name, "source": source},
            ))
        server = Ruleset(schema_id=SCHEMA_ID, name="Compendium")
        own = Ruleset(campaign_id=table, schema_id=SCHEMA_ID, name="Table")
        db.add_all([server, own])
        db.flush()
        for ruleset, entry_id, name, source in (
            (server, "shadow", "Shadow Blade", "XGE"),
            (own, "frost", "Frost Bolt", "Custom"),
        ):
            db.add(RulesetEntry(
                ruleset_id=ruleset.id, schema_id=SCHEMA_ID, content_type="spell",
                entry_id=entry_id, name=name, data={"name": name, "source": source},
            ))
        db.commit()
    finally:
        db.close()
    yield
    db = SessionLocal()
    try:
        db.query(Character).delete()
        db.query(AppSetting).filter_by(key=cs.SETTING_KEY).delete()
        db.query(RulesetEntry).filter_by(schema_id=SCHEMA_ID).delete()
        db.query(Ruleset).filter_by(schema_id=SCHEMA_ID).delete()
        db.query(ContentEntry).filter_by(schema_id=SCHEMA_ID).delete()
        db.query(ContentPack).filter_by(pack_id="sources-pack").delete()
        db.commit()
    finally:
        db.close()
    for headers in (admin_headers, gm_headers, player_headers):
        client.delete(f"/api/characters/schemas/{SCHEMA_ID}", headers=headers)


def _pc(client, headers, campaign_id, data=None):
    body = {"schema_ref": SCHEMA_ID, "name": "Hero", "campaign_id": campaign_id, "data": data or {}}
    resp = client.post("/api/characters", json=body, headers=headers)
    assert resp.status_code == 200, resp.text
    return resp.json()["id"]


def _browse(client, headers, content_type, character_id=None):
    params = {"character_id": character_id} if character_id else {}
    resp = client.get(f"/api/content/{SCHEMA_ID}/{content_type}", params=params, headers=headers)
    assert resp.status_code == 200, resp.text
    return sorted(row["entry_id"] for row in resp.json()["entries"])


def _set(client, headers, campaign_id, lists):
    return client.put(
        f"/api/campaigns/{campaign_id}/sources", json={"lists": lists}, headers=headers
    )


def _group(payload, key):
    sheet = next(s for s in payload["sheets"] if s["schema_id"] == SCHEMA_ID)
    return next(g for g in sheet["groups"] if g["key"] == key)


def test_a_campaign_starts_admitting_everything(client, catalog, table, gm_headers, player_headers):
    pc_id = _pc(client, player_headers, table)
    assert _browse(client, player_headers, "spell", pc_id) == ["fireball", "frost", "shadow", "toll"]
    resp = client.get(f"/api/campaigns/{table}/sources", headers=gm_headers)
    assert resp.status_code == 200, resp.text
    assert resp.json()["restricted"] is False
    spells = _group(resp.json(), "spell")
    assert spells["label"] == "Spells"
    # The table's own Frost Bolt is not counted: it is always admitted.
    assert spells["sources"] == [
        {"code": "PHB", "count": 1, "allowed": True},
        {"code": "XGE", "count": 2, "allowed": True},
    ]
    species = _group(resp.json(), "species")
    assert species["content_types"] == ["species", "lineage"]
    assert [(s["code"], s["count"]) for s in species["sources"]] == [("MPMM", 1), ("PHB", 2)]
    sheet = next(s for s in resp.json()["sheets"] if s["schema_id"] == SCHEMA_ID)
    assert [g["key"] for g in sheet["groups"]] == ["spell", "species"]


def test_the_catalog_offers_the_admitted_books_and_the_tables_own(
    client, catalog, table, gm_headers, player_headers
):
    pc_id = _pc(client, player_headers, table)
    resp = _set(client, gm_headers, table, {"spell": ["PHB"], "species": ["PHB"]})
    assert resp.status_code == 200, resp.text
    assert resp.json()["restricted"] is True
    assert _group(resp.json(), "spell")["sources"] == [
        {"code": "PHB", "count": 1, "allowed": True},
        {"code": "XGE", "count": 2, "allowed": False},
    ]
    assert _browse(client, player_headers, "spell", pc_id) == ["fireball", "frost"]
    # Lineages read the species' list.
    assert _browse(client, player_headers, "lineage", pc_id) == ["drow"]
    # A type with no source_field is never restricted.
    assert _browse(client, player_headers, "trait", pc_id) == ["darkvision"]
    # Without a character the Compendium shows everything.
    assert _browse(client, player_headers, "spell") == ["fireball", "frost", "shadow", "toll"]


def test_a_facet_lists_only_the_admitted_books(client, catalog, table, gm_headers, player_headers):
    pc_id = _pc(client, player_headers, table)
    _set(client, gm_headers, table, {"spell": ["XGE"]})
    resp = client.get(
        f"/api/content/{SCHEMA_ID}/spell", params={"character_id": pc_id}, headers=player_headers
    )
    assert resp.json()["filters_available"]["source"] == [
        {"value": "Custom", "count": 1},
        {"value": "XGE", "count": 2},
    ]


def test_an_entry_picked_before_stays_and_counts_out_of_source(
    client, catalog, table, gm_headers, player_headers
):
    pc_id = _pc(client, player_headers, table, {"spells": [{"_ref": "toll"}, {"_ref": "fireball"}]})
    _set(client, gm_headers, table, {"spell": ["PHB"]})
    pc = client.get(f"/api/characters/{pc_id}", headers=player_headers).json()
    assert pc["computed"]["spell_count"] == 2
    assert pc["entries"]["toll"][cs.OUT_OF_SOURCE] is True
    assert cs.OUT_OF_SOURCE not in pc["entries"]["fireball"]


def test_resolve_says_which_entries_are_out_of_source(
    client, catalog, table, gm_headers, player_headers
):
    pc_id = _pc(client, player_headers, table)
    _set(client, gm_headers, table, {"spell": ["PHB"]})
    params = {"ids": "fireball,toll,shadow,frost", "character_id": pc_id}
    entries = client.get(
        f"/api/content/{SCHEMA_ID}/resolve", params=params, headers=player_headers
    ).json()["entries"]
    assert {key: value["out_of_source"] for key, value in entries.items()} == {
        "fireball": False,
        "toll": True,
        "shadow": True,
        "frost": False,
    }
    # Without a character, nothing is out of source.
    entries = client.get(
        f"/api/content/{SCHEMA_ID}/resolve", params={"ids": "toll"}, headers=player_headers
    ).json()["entries"]
    assert entries["toll"]["out_of_source"] is False


def test_a_book_imported_after_the_save_stays_out(client, catalog, table, gm_headers, player_headers):
    from backend.models import ContentEntry, ContentPack  # noqa: PLC0415

    pc_id = _pc(client, player_headers, table)
    _set(client, gm_headers, table, {"spell": ["PHB", "XGE"]})
    db = SessionLocal()
    try:
        pack = db.query(ContentPack).filter_by(pack_id="sources-pack").one()
        db.add(ContentEntry(
            pack_id=pack.id, schema_id=SCHEMA_ID, content_type="spell", entry_id="new",
            source="pack", name="New", data={"name": "New", "source": "TCE"},
        ))
        db.commit()
    finally:
        db.close()
    assert "new" not in _browse(client, player_headers, "spell", pc_id)
    tce = next(
        s for s in _group(
            client.get(f"/api/campaigns/{table}/sources", headers=gm_headers).json(), "spell"
        )["sources"]
        if s["code"] == "TCE"
    )
    assert tce == {"code": "TCE", "count": 1, "allowed": False}
    # A group the save left out admits everything.
    assert _browse(client, player_headers, "lineage", pc_id) == ["drow", "sea"]


def test_null_admits_everything_again(client, catalog, table, gm_headers, player_headers):
    pc_id = _pc(client, player_headers, table)
    _set(client, gm_headers, table, {"spell": []})
    assert _browse(client, player_headers, "spell", pc_id) == ["frost"]
    resp = _set(client, gm_headers, table, None)
    assert resp.json()["restricted"] is False
    assert len(_browse(client, player_headers, "spell", pc_id)) == 4


def test_only_the_gm_reads_and_sets_them(client, catalog, table, player_headers, admin_headers):
    assert client.get(f"/api/campaigns/{table}/sources", headers=player_headers).status_code == 403
    assert _set(client, player_headers, table, {"spell": []}).status_code == 403
    assert _set(client, admin_headers, table, {"spell": ["PHB"]}).status_code == 200


def test_another_table_is_not_restricted(
    client, catalog, table, gm_id, player_id, gm_headers, player_headers
):
    other = _campaign(gm_id, player_id, name="Other")
    _set(client, gm_headers, table, {"spell": []})
    pc_id = _pc(client, player_headers, other)
    assert _browse(client, player_headers, "spell", pc_id) == ["fireball", "shadow", "toll"]


@pytest.mark.parametrize(
    "content_types, message",
    [
        ({"a": {"source_field": "nope", "fields": {"name": {"type": "text"}}}}, "source_field"),
        (
            {
                "a": {"source_field": "name", "fields": {"name": {"type": "text"}}},
                "b": {"source_group": "a", "fields": {"name": {"type": "text"}}},
            },
            "no source_field",
        ),
        (
            {"b": {"source_field": "name", "source_group": "x", "fields": {"name": {"type": "text"}}}},
            "not another content type",
        ),
    ],
)
def test_the_schema_checks_its_source_fields(client, player_headers, content_types, message):
    document = {"id": "sources-bad", "name": "Bad", "fields": {"x": {"type": "text"}},
                "content_types": content_types}
    resp = client.post("/api/characters/schemas", json={"document": document}, headers=player_headers)
    assert resp.status_code in (400, 422)
    assert message in resp.text
