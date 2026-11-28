"""Content catalog endpoints.

The catalog is **server-wide content described by a per-user schema**: packs are
installed once by an admin, but which content types exist, what shape their
entries have, and how they are sorted and filtered all come from the calling
user's own copy of the sheet. Two people may have different versions of a schema
installed, and each should browse what their copy declares.

Reading the catalog needs only an account. Installing packs is an admin action
and lives with the rest of maintenance; nothing here writes.
"""
import logging
from typing import Optional

from fastapi import Depends, HTTPException, Query, Request
from sqlalchemy.orm import Session

from ...auth import CurrentUser, get_current_user, require_admin
from ...config import get_db
from ...models import ContentEntry, ContentPack, Ruleset, RulesetEntry
from ...services.characters import campaign_sources
from ...services.characters import house_rules
from ...services.characters import packs as pack_service
from ...services.characters import rulesets as rs
from ...services.characters.user_schemas import user_schema_document
from ..characters._helpers import readable_character_or_404
from . import _helpers as helpers

logger = logging.getLogger("grimoire.content")


class _CatalogRow:
    """A pack entry or a ruleset entry, seen the same way.

    Ruleset content is first-class: it is the same data, so the catalog should
    not care which table a row came from. This wrapper gives both the handful
    of attributes the sort, filter and serialize helpers read, plus the markers
    the UI uses to label which ruleset a row belongs to.
    """

    __slots__ = ("id", "entry_id", "source", "name", "data", "content_type",
                 "ruleset", "owner_name", "row_id", "ruleset_id", "ruleset_name",
                 "ruleset_campaign_id")

    def __init__(self, *, id, entry_id, source, name, data, content_type,
                 ruleset=False, owner_name="", row_id=None,
                 ruleset_id=None, ruleset_name="", ruleset_campaign_id=None):
        self.id = id
        self.entry_id = entry_id
        self.source = source
        self.name = name
        self.data = data
        self.content_type = content_type
        self.ruleset = ruleset
        self.owner_name = owner_name
        self.row_id = row_id
        self.ruleset_id = ruleset_id
        self.ruleset_name = ruleset_name
        self.ruleset_campaign_id = ruleset_campaign_id


def _catalog_rows(
    db: Session,
    user_id: str,
    schema_id: str,
    content_type: str,
    *,
    include_rulesets: bool,
    scope: Optional[house_rules.CharacterScope] = None,
) -> list:
    """Every entry of one type this user can see, packs and rulesets together.

    With ``scope`` (picking for one character), only that character's campaign
    rulesets, and a rewrite in it replaces its original while the house rules
    are on.
    """
    rows = [
        _CatalogRow(
            id=row.id,
            entry_id=row.entry_id,
            source=row.source,
            name=row.name,
            data=row.data if isinstance(row.data, dict) else {},
            content_type=row.content_type,
        )
        for row in db.query(ContentEntry)
        .filter_by(schema_id=schema_id, content_type=content_type)
        .all()
    ]
    if not include_rulesets:
        return rows

    ruleset_rows = (
        db.query(RulesetEntry, Ruleset)
        .join(Ruleset, Ruleset.id == RulesetEntry.ruleset_id)
        .filter(RulesetEntry.schema_id == schema_id)
        .filter(RulesetEntry.content_type == content_type)
        .filter(rs.readable_filter(db, user_id))
        .filter(house_rules.ruleset_scope(scope))
        .all()
    )

    rows.extend(
        _CatalogRow(
            id=entry.id,
            entry_id=entry.entry_id,
            source="ruleset",
            name=entry.name,
            data=entry.data if isinstance(entry.data, dict) else {},
            content_type=entry.content_type,
            ruleset=True,
            owner_name=ruleset.name,
            row_id=entry.id,
            ruleset_id=ruleset.id,
            ruleset_name=ruleset.name,
            ruleset_campaign_id=ruleset.campaign_id,
        )
        for entry, ruleset in ruleset_rows
    )
    return house_rules.pick_catalog_rows(rows, scope)


def _character_scope(
    db: Session, user_id: str, character_id: Optional[str]
) -> Optional[house_rules.CharacterScope]:
    """The scope of a character the caller may read; none without an id."""
    if not character_id:
        return None
    character = readable_character_or_404(db, character_id, user_id)
    return house_rules.scope_for(db, character)


def list_packs(
    schema_id: Optional[str] = None,
    current_user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Every installed content pack, with its licence and credit."""
    # Installed means on disk: a pack whose directory was removed by hand is
    # dropped here rather than listed until the next restart.
    pack_service.prune_removed_packs(db)
    query = db.query(ContentPack)
    if schema_id:
        query = query.filter_by(schema_id=schema_id)
    packs = query.order_by(ContentPack.name).all()
    return {
        "packs": [
            {
                "pack_id": pack.pack_id,
                "schema_id": pack.schema_id,
                "name": pack.name,
                "version": pack.version or "",
                "description": pack.description or "",
                "license": pack.license or "",
                "license_url": pack.license_url or "",
                "attribution": pack.attribution or "",
                "source_url": pack.source_url or "",
                "entry_count": pack.entry_count or 0,
            }
            for pack in packs
        ]
    }


def list_content_types(
    schema_id: str,
    current_user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """The content types this user's copy of a schema declares."""
    document = user_schema_document(db, current_user.id, schema_id)
    if document is None:
        raise HTTPException(status_code=404, detail="Schema not found")

    content_types = document.get("content_types") or {}

    # One grouped count rather than a query per declared type.
    counts: dict[str, int] = {}
    for (name,) in db.query(ContentEntry.content_type).filter_by(schema_id=schema_id).all():
        counts[name] = counts.get(name, 0) + 1

    return {
        "content_types": [
            {
                "name": name,
                "label": definition.get("label", name),
                "label_plural": definition.get("label_plural", ""),
                "icon": definition.get("icon", ""),
                "identity_field": definition.get("identity_field", "name"),
                "sort_default": definition.get("sort_default", []),
                "search_fields": definition.get("search_fields", []),
                "filter_fields": definition.get("filter_fields", []),
                "compact_display": definition.get("compact_display", ""),
                "fields": definition.get("fields", {}),
                "entry_count": counts.get(name, 0),
            }
            for name, definition in sorted(content_types.items())
        ]
    }


def browse_content(
    request: Request,
    schema_id: str,
    content_type: str,
    search: str = "",
    sort: str = "",
    page: int = 1,
    page_size: int = helpers.DEFAULT_PAGE_SIZE,
    include_rulesets: bool = True,
    character_id: Optional[str] = None,
    current_user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Browse one content type: search, filter, sort, paginate.

    ``character_id`` browses as that character picks: its campaign's rulesets
    and house rules (Nickramone fork).

    Filters arrive as `filter[field]=value` query parameters, which is why this
    handler takes the raw request — FastAPI cannot express that bracketed shape
    as a typed parameter.
    """
    document = user_schema_document(db, current_user.id, schema_id)
    if document is None:
        raise HTTPException(status_code=404, detail="Schema not found")

    content_types = document.get("content_types") or {}
    definition = content_types.get(content_type)
    if definition is None:
        raise HTTPException(
            status_code=404, detail=f"This schema declares no content type {content_type!r}"
        )

    scope = _character_scope(db, current_user.id, character_id)
    entries = _catalog_rows(
        db,
        current_user.id,
        schema_id,
        content_type,
        include_rulesets=include_rulesets,
        scope=scope,
    )
    # Picking for a character at a table: only the books it admits.
    if scope is not None:
        entries = campaign_sources.admitted_rows(
            entries, scope.sources, content_types, content_type, scope.campaign_id
        )

    # Facets describe the whole catalog, not the current page, so they are built
    # before filtering — otherwise choosing one value would empty every other
    # facet and leave no way back.
    facets = helpers.build_facets(entries, definition.get("filter_fields", []))

    # A field may be filtered on several values at once, `filter[f]=a&filter[f]=b`,
    # and then matches any of them.
    filters: dict[str, list[str]] = {}
    for key, value in request.query_params.multi_items():
        if key.startswith("filter[") and key.endswith("]") and value:
            filters.setdefault(key[7:-1], []).append(value)
    if filters:
        entries = [
            entry
            for entry in entries
            if helpers.matches_filters(entry.data or {}, filters)
        ]

    if search.strip():
        ranked = helpers.search_entry_ids(db, schema_id, content_type, search)
        order = {row_id: index for index, row_id in enumerate(ranked)}
        # The FTS index covers pack content; ruleset content is matched here on the
        # same terms rather than being indexed, because it changes on every
        # edit and the per-user set is small.
        definition_fields = definition.get("search_fields") or []
        matched = [
            entry
            for entry in entries
            if entry.id in order
            or (entry.ruleset and helpers.matches_text(entry, search, definition_fields))
        ]
        matched.sort(key=lambda entry: order.get(entry.id, len(order)))
        entries = matched
    else:
        sort_fields = (
            [field.strip() for field in sort.split(",") if field.strip()]
            if sort
            else definition.get("sort_default", [])
        )
        entries = helpers.sort_entries(entries, sort_fields)

    total = len(entries)
    size = max(1, min(page_size, helpers.MAX_PAGE_SIZE))
    current = max(1, page)
    window = entries[(current - 1) * size : current * size]

    return {
        "entries": [helpers.serialize_entry(entry, definition) for entry in window],
        "total": total,
        "page": current,
        "page_size": size,
        "filters_available": facets,
    }


def get_entry(
    schema_id: str,
    content_type: str,
    entry_id: str,
    source: Optional[str] = None,
    current_user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """One catalog entry in full."""
    document = user_schema_document(db, current_user.id, schema_id)
    if document is None:
        raise HTTPException(status_code=404, detail="Schema not found")

    query = db.query(ContentEntry).filter_by(
        schema_id=schema_id, content_type=content_type, entry_id=entry_id
    )
    if source:
        query = query.filter_by(source=source)
    entry = query.first()
    if not entry:
        raise HTTPException(status_code=404, detail="Entry not found")

    definition = (document.get("content_types") or {}).get(content_type) or {}
    return helpers.serialize_entry(entry, definition)


def resolve_entries(
    schema_id: str,
    ids: str = Query("", description="Comma-separated entry ids"),
    character_id: Optional[str] = Query(
        None, description="Resolve as this character's sheet reads them (its campaign's house rules)"
    ),
    current_user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Resolve many references at once, for rendering a sheet.

    A sheet with twenty referenced spells must not make twenty requests. Ids
    that no installed pack provides come back marked `missing` rather than being
    omitted, so the sheet can say "this entry is not installed" instead of
    silently dropping something the player chose.
    """
    wanted = [item.strip() for item in ids.split(",") if item.strip()]
    if not wanted:
        return {"entries": {}}

    capped = wanted[: helpers.MAX_PAGE_SIZE]
    scope = _character_scope(db, current_user.id, character_id)
    # With a character at a table that limits its books, each entry says
    # whether its book is admitted (Nickramone fork).
    allowed = scope.sources if scope is not None else None
    content_types = {}
    if allowed is not None:
        document = user_schema_document(db, current_user.id, schema_id) or {}
        content_types = document.get("content_types") or {}

    def out(row, own: bool = False) -> bool:
        data = row.data if isinstance(row.data, dict) else {}
        return not campaign_sources.admits(
            allowed, content_types, row.content_type, data, own_ruleset=own
        )

    rows = (
        db.query(ContentEntry)
        .filter(ContentEntry.schema_id == schema_id)
        .filter(ContentEntry.entry_id.in_(capped))
        .all()
    )
    found = {
        row.entry_id: {
            "entry_id": row.entry_id,
            "source": row.source,
            "name": row.name,
            "content_type": row.content_type,
            "data": row.data if isinstance(row.data, dict) else {},
            "missing": False,
            "out_of_source": out(row),
        }
        for row in rows
    }

    # Ruleset entries resolve too, or a sheet built on a table's own spell
    # would show it as missing. Readable rulesets only, by the shared filter.
    ruleset_rows = (
        db.query(RulesetEntry, Ruleset)
        .join(Ruleset, Ruleset.id == RulesetEntry.ruleset_id)
        .filter(RulesetEntry.schema_id == schema_id)
        .filter(RulesetEntry.entry_id.in_(capped))
        .filter(rs.readable_filter(db, current_user.id))
        .filter(house_rules.ruleset_scope(scope))
        .all()
    )
    ours = {
        ruleset.id
        for _, ruleset in ruleset_rows
        if scope is not None and scope.campaign_id and ruleset.campaign_id == scope.campaign_id
    }
    house_rules.merge_resolved(
        found,
        ruleset_rows,
        lambda row: {
            "entry_id": row.entry_id,
            "source": "ruleset",
            "name": row.name,
            "content_type": row.content_type,
            "data": row.data if isinstance(row.data, dict) else {},
            "missing": False,
            "out_of_source": out(row, row.ruleset_id in ours),
        },
        scope,
    )
    for entry_id in wanted:
        found.setdefault(
            entry_id,
            {
                "entry_id": entry_id,
                "source": None,
                "name": entry_id,
                "content_type": "",
                "data": {},
                "missing": True,
            },
        )
    return {"entries": found}


def reload_packs(
    current_user: CurrentUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """Re-read every content pack from disk.

    Packs load at startup and on rescan, but an admin who has just dropped a
    directory in should not have to restart to see it. The directory is the
    source of truth, so this is a re-read rather than a merge: a pack whose
    files changed is replaced, and one whose directory is gone loses its rows.
    """
    try:
        loaded = pack_service.sync_packs(db)
    except Exception as exc:  # a bad pack must not 500 the admin page
        logger.exception("Content pack reload failed")
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    return {
        "packs": [
            {
                "pack_id": pack.pack_id,
                "schema_id": pack.schema_id,
                "name": pack.name,
                "version": pack.version or "",
                "description": pack.description or "",
                "license": pack.license or "",
                "license_url": pack.license_url or "",
                "attribution": pack.attribution or "",
                "source_url": pack.source_url or "",
                "entry_count": pack.entry_count or 0,
            }
            for pack in loaded
        ]
    }
