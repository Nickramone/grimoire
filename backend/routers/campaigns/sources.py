"""The sources a campaign admits (Nickramone fork).

The GM who owns the campaign, or an admin, ticks the books its characters
build from, one list per kind of entry, among the books the catalog holds. The
lists live in the ``allowed_sources_by_campaign`` app setting, see
``services.characters.campaign_sources``.
"""

from collections import Counter
from typing import Optional

from fastapi import Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import or_
from sqlalchemy.orm import Session

from ...auth import CurrentUser, get_current_user
from ...config import get_db
from ...models import CharacterSchema, ContentEntry, Ruleset, RulesetEntry
from ...services.characters import campaign_sources as cs
from ...services.characters.user_schemas import compendium_schema_document
from ._helpers import get_campaign_or_404

#: Codes in one list, and lists in one campaign, at most: a guard on the body.
MAX_CODES = 500
MAX_LISTS = 50


class SourceOut(BaseModel):
    code: str
    count: int
    allowed: bool


class SourceGroupOut(BaseModel):
    key: str
    label: str
    content_types: list[str]
    sources: list[SourceOut]


class SourceSheetOut(BaseModel):
    schema_id: str
    name: str
    groups: list[SourceGroupOut]


class CampaignSourcesOut(BaseModel):
    restricted: bool
    sheets: list[SourceSheetOut]


class CampaignSourcesUpdate(BaseModel):
    #: Group to the codes it admits; null admits everything again.
    lists: Optional[dict[str, list[str]]] = Field(default=None)


def _may_edit(campaign, user: CurrentUser) -> bool:
    return campaign.owner_id == user.id or user.role == "admin"


def _counts(db: Session, user_id: str, schema_id: str, content_types: dict, names: list[str]) -> Counter:
    """How many entries of these types each book holds, in what a character
    at the table could be offered: packs, server rulesets and the GM's own.
    The campaign's rulesets are left out - they are always admitted - and so
    are other tables'."""
    counts: Counter = Counter()
    for name in names:
        field = cs.source_field(content_types.get(name))
        if field is None:
            continue
        for (data,) in (
            db.query(ContentEntry.data)
            .filter_by(schema_id=schema_id, content_type=name)
            .all()
        ):
            counts[cs.entry_source(data, field)] += 1
        for (data,) in (
            db.query(RulesetEntry.data)
            .join(Ruleset, Ruleset.id == RulesetEntry.ruleset_id)
            .filter(RulesetEntry.schema_id == schema_id)
            .filter(RulesetEntry.content_type == name)
            .filter(Ruleset.campaign_id.is_(None))
            .filter(or_(Ruleset.owner_id.is_(None), Ruleset.owner_id == user_id))
            .all()
        ):
            counts[cs.entry_source(data, field)] += 1
    return counts


def _sheets(db: Session, user_id: str, allowed: Optional[cs.Allowed]) -> list[SourceSheetOut]:
    out: list[SourceSheetOut] = []
    schema_ids = sorted({sid for (sid,) in db.query(CharacterSchema.schema_id).distinct().all()})
    for schema_id in schema_ids:
        document = compendium_schema_document(db, user_id, schema_id)
        if not document:
            continue
        content_types = document.get("content_types") or {}
        groups: list[SourceGroupOut] = []
        for key, names in cs.groups(content_types).items():
            counts = _counts(db, user_id, schema_id, content_types, names)
            saved = allowed.get(key) if allowed is not None else None
            # A book still ticked but gone from the catalog stays listed, so it
            # can be struck off.
            codes = set(counts) | set(saved or ())
            head = content_types.get(key) or {}
            groups.append(
                SourceGroupOut(
                    key=key,
                    label=str(head.get("label_plural") or head.get("label") or key),
                    content_types=names,
                    sources=[
                        SourceOut(
                            code=code,
                            count=counts.get(code, 0),
                            allowed=saved is None or code in saved,
                        )
                        for code in sorted(codes, key=lambda c: (c == "", c.lower()))
                    ],
                )
            )
        if groups:
            out.append(
                SourceSheetOut(
                    schema_id=schema_id, name=str(document.get("name") or schema_id), groups=groups
                )
            )
    return out


def get_campaign_sources(
    campaign_id: str,
    current_user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> CampaignSourcesOut:
    c = get_campaign_or_404(db, campaign_id)
    if not _may_edit(c, current_user):
        raise HTTPException(403, "Only the campaign's GM sets its sources")
    allowed = cs.allowed_for(db, c.id)
    return CampaignSourcesOut(
        restricted=allowed is not None, sheets=_sheets(db, current_user.id, allowed)
    )


def set_campaign_sources(
    campaign_id: str,
    data: CampaignSourcesUpdate,
    current_user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> CampaignSourcesOut:
    c = get_campaign_or_404(db, campaign_id)
    if not _may_edit(c, current_user):
        raise HTTPException(403, "Only the campaign's GM sets its sources")
    lists = data.lists
    if lists is not None:
        if len(lists) > MAX_LISTS or any(len(codes) > MAX_CODES for codes in lists.values()):
            raise HTTPException(422, "Too many lists or sources")
        lists = {str(key): [str(code).strip() for code in codes] for key, codes in lists.items()}
    cs.set_allowed(db, c.id, lists)
    db.commit()
    allowed = cs.allowed_for(db, c.id)
    return CampaignSourcesOut(
        restricted=allowed is not None, sheets=_sheets(db, current_user.id, allowed)
    )
