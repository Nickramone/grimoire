"""The sources a campaign admits: which books its characters build from.

A table decides which books are in play - the core rules and one setting book,
say, and not the rest of a crowded catalog. The GM ticks them per kind of entry
(classes, spells, feats...) and the characters at the table pick from those
alone. The choice lives with the campaign, as the house rules do, so a player
never widens it and moving a character to another table changes what it is
offered at once.

A sheet says where an entry's book is written: a content type declares
``"source_field": "<field>"``, the field holding the book's code. One declaring
``"source_group": "<other type>"`` shares that type's list - lineages read the
species' books. A content type with no ``source_field`` is never restricted:
class features and species traits come with whatever granted them.

The lists are kept in one app setting, ``allowed_sources_by_campaign``: a JSON
object of campaign id to ``{content type: [source codes]}``. A campaign that is
not in it admits everything, and so does a content type its object leaves out.
A list is what is admitted, so a book imported after the GM saved stays out
until they tick it. The campaign's own rulesets are always admitted: they are
the table's own content.

What the filter does not do is take anything away. An entry picked before its
book was struck off stays on the sheet and keeps counting; it reads as out of
source (``_out_of_source`` on the entry), so the table can see it and decide.
A grant from an admitted entry - a spell a feat gives - is not made when the
granted entry's book is out.
"""

from __future__ import annotations

import json
from typing import Any, Iterable, Mapping, Optional

from sqlalchemy.orm import Session

from ...models import AppSetting

__all__ = [
    "SETTING_KEY",
    "OUT_OF_SOURCE",
    "Allowed",
    "source_field",
    "groups",
    "group_of",
    "entry_source",
    "allowed_for",
    "set_allowed",
    "admits",
    "admitted_rows",
    "marked",
]

SETTING_KEY = "allowed_sources_by_campaign"

#: The key an entry out of the table's sources carries, in its data.
OUT_OF_SOURCE = "_out_of_source"

#: One campaign's lists: content type (or group) to the codes it admits.
Allowed = Mapping[str, frozenset]


def source_field(definition: Any) -> Optional[str]:
    """The field a content type keeps its source code in, if it declares one."""
    if not isinstance(definition, dict):
        return None
    name = definition.get("source_field")
    return name if isinstance(name, str) and name else None


def group_of(content_types: Mapping[str, Any], content_type: str) -> str:
    """The list a content type reads: its ``source_group``, or its own."""
    definition = content_types.get(content_type)
    if isinstance(definition, dict):
        group = definition.get("source_group")
        if isinstance(group, str) and group:
            return group
    return content_type


def groups(content_types: Mapping[str, Any]) -> dict[str, list[str]]:
    """Every list a sheet's GM ticks, to the content types reading it.

    In the sheet's own order; a group heads its list even when a type joining
    it is declared first.
    """
    out: dict[str, list[str]] = {}
    for name, definition in content_types.items():
        if source_field(definition) is None:
            continue
        group = group_of(content_types, name)
        out.setdefault(group, [])
        if group == name:
            out[group].insert(0, name)
        else:
            out[group].append(name)
    return out


def entry_source(data: Any, field: str) -> str:
    """An entry's source code, ``""`` when it has none."""
    if not isinstance(data, dict):
        return ""
    value = data.get(field)
    return str(value).strip() if value not in (None, "") else ""


def _all(db: Session) -> dict[str, dict]:
    row = db.query(AppSetting).filter_by(key=SETTING_KEY).first()
    if not row or not row.value:
        return {}
    try:
        value = json.loads(row.value)
    except (TypeError, ValueError):
        return {}
    if not isinstance(value, dict):
        return {}
    return {str(key): lists for key, lists in value.items() if isinstance(lists, dict)}


def allowed_for(db: Optional[Session], campaign_id: Optional[str]) -> Optional[Allowed]:
    """One campaign's lists, or None when it admits everything."""
    if db is None or not campaign_id:
        return None
    lists = _all(db).get(campaign_id)
    if lists is None:
        return None
    return {
        str(name): frozenset(str(code) for code in codes)
        for name, codes in lists.items()
        if isinstance(codes, list)
    }


def set_allowed(
    db: Session, campaign_id: str, lists: Optional[Mapping[str, Iterable[str]]]
) -> None:
    """Save one campaign's lists, or with None admit everything again; the
    caller commits."""
    current = _all(db)
    if lists is None:
        current.pop(campaign_id, None)
    else:
        current[campaign_id] = {
            name: sorted({str(code) for code in codes}) for name, codes in sorted(lists.items())
        }
    value = json.dumps({key: current[key] for key in sorted(current)})
    row = db.query(AppSetting).filter_by(key=SETTING_KEY).first()
    if row:
        row.value = value
    else:
        db.add(AppSetting(key=SETTING_KEY, value=value))


def admits(
    allowed: Optional[Allowed],
    content_types: Mapping[str, Any],
    content_type: str,
    data: Any,
    *,
    own_ruleset: bool = False,
) -> bool:
    """Whether the table admits one entry of ``content_type``."""
    if allowed is None or own_ruleset:
        return True
    field = source_field(content_types.get(content_type))
    if field is None:
        return True
    codes = allowed.get(group_of(content_types, content_type))
    if codes is None:
        return True
    return entry_source(data, field) in codes


def admitted_rows(
    rows: list,
    allowed: Optional[Allowed],
    content_types: Mapping[str, Any],
    content_type: str,
    campaign_id: Optional[str],
) -> list:
    """The catalog rows a character at the table may pick.

    ``rows`` carry ``data``, ``ruleset`` and ``ruleset_campaign_id``, as the
    catalog builds them.
    """
    if allowed is None:
        return rows
    return [
        row
        for row in rows
        if admits(
            allowed,
            content_types,
            content_type,
            row.data,
            own_ruleset=bool(getattr(row, "ruleset", False))
            and campaign_id is not None
            and getattr(row, "ruleset_campaign_id", None) == campaign_id,
        )
    ]


def marked(
    data: Any,
    allowed: Optional[Allowed],
    content_types: Mapping[str, Any],
    content_type: str,
    *,
    own_ruleset: bool = False,
) -> dict:
    """An entry's data as a sheet at the table reads it: a copy carrying
    ``_out_of_source`` when its book is not admitted, the data itself when it
    is."""
    values = data if isinstance(data, dict) else {}
    if admits(allowed, content_types, content_type, values, own_ruleset=own_ruleset):
        return values
    return {**values, OUT_OF_SOURCE: True}
