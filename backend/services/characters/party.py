"""The party's common ground: shared values, their history, and the party's lists.

A sheet field reads these with ``from_campaign`` (``house_rules.SOURCES``):

* ``party:<key>`` - a number the whole party shares, such as the purse's gold.
  Every sheet at the table shows the campaign's value; an edit on any of them
  writes it, when the editor has an active character there or runs the table.
* ``party_edited`` - who changed a shared value last, and when.
* ``party_log`` - the latest changes, as Markdown lines.
* ``in_party`` - whether the character sits at a table with a GM other than its
  player: the only place a party exists. A character in no campaign, or in its
  player's own personal campaign, has nobody to share with.
* ``party_list:<field>`` - the rows of ``<field>`` on every active character of
  the campaign, the reader's own included, each with ``owner`` (the character)
  and ``player`` added, sorted by name. Read the way each owner reads their own
  sheet, read-only.

The same module keeps a campaign's other party-wide switch: whether its GM edits
every sheet at the table, whatever each player chose (``gm_edits_all``).

Nickramone fork.
"""

from __future__ import annotations

import datetime
import json
import math
import re
from typing import Any, Iterable, Optional

from sqlalchemy.orm import Session

from ...models import (
    AppSetting,
    Campaign,
    CampaignPartyLog,
    CampaignPartyValue,
    Character,
    CharacterSchema,
    User,
)

__all__ = [
    "GM_SETTING_KEY",
    "LOG_SHOWN",
    "LOG_KEPT",
    "is_party_source",
    "party_key",
    "list_field",
    "gm_edits_all",
    "set_gm_edits_all",
    "in_party",
    "may_write",
    "derive",
    "apply_writes",
    "party_summary",
]

GM_SETTING_KEY = "gm_edits_all_by_campaign"
#: Changes a sheet shows, and changes kept per campaign.
LOG_SHOWN = 20
LOG_KEPT = 200

_FIXED = frozenset({"in_party", "party_edited", "party_log"})
_KEY_RE = re.compile(r"^[a-z][a-z0-9_]{0,39}$")
_FIELD_RE = re.compile(r"^[A-Za-z][A-Za-z0-9_]{0,99}$")
_ACTIVE = "active"
#: What a ``party_list`` row carries from its entry: scalars only, so a sheet
#: shows the item without the party's whole catalog travelling with it.
_MAX_TEXT = 20000


# --- sources ---------------------------------------------------------------


def party_key(source: Any) -> Optional[str]:
    """The key of a ``party:<key>`` source, or None."""
    if isinstance(source, str) and source.startswith("party:"):
        key = source[len("party:") :]
        return key if _KEY_RE.match(key) else None
    return None


def list_field(source: Any) -> Optional[str]:
    """The field of a ``party_list:<field>`` source, or None."""
    if isinstance(source, str) and source.startswith("party_list:"):
        name = source[len("party_list:") :]
        return name if _FIELD_RE.match(name) else None
    return None


def is_party_source(source: Any) -> bool:
    return source in _FIXED or party_key(source) is not None or list_field(source) is not None


# --- the GM's switch -------------------------------------------------------


def _campaigns_gm_edits_all(db: Session) -> set[str]:
    row = db.query(AppSetting).filter_by(key=GM_SETTING_KEY).first()
    if not row or not row.value:
        return set()
    try:
        value = json.loads(row.value)
    except (TypeError, ValueError):
        return set()
    if not isinstance(value, dict):
        return set()
    return {str(key) for key, on in value.items() if on is True}


def gm_edits_all(db: Optional[Session], campaign_id: Optional[str]) -> bool:
    """Whether the campaign's GM edits every sheet at the table."""
    return bool(db is not None and campaign_id and campaign_id in _campaigns_gm_edits_all(db))


def set_gm_edits_all(db: Session, campaign_id: str, on: bool) -> None:
    """Switch it for one campaign; the caller commits."""
    current = _campaigns_gm_edits_all(db)
    if on:
        current.add(campaign_id)
    else:
        current.discard(campaign_id)
    value = json.dumps({key: True for key in sorted(current)})
    row = db.query(AppSetting).filter_by(key=GM_SETTING_KEY).first()
    if row:
        row.value = value
    else:
        db.add(AppSetting(key=GM_SETTING_KEY, value=value))


# --- who is in the party ---------------------------------------------------


def _campaign_owner(db: Session, campaign_id: Optional[str]) -> Optional[str]:
    if not campaign_id:
        return None
    return db.query(Campaign.owner_id).filter_by(id=campaign_id).scalar()


def in_party(db: Optional[Session], campaign_id: Optional[str], player_id: Optional[str]) -> bool:
    """A character of ``player_id`` in this campaign has a party: the table has
    a GM other than its player."""
    if db is None or not campaign_id or not player_id:
        return False
    owner = _campaign_owner(db, campaign_id)
    return bool(owner and owner != player_id)


def may_write(db: Session, campaign_id: str, user_id: str) -> bool:
    """The GM, or a player with an active character at the table."""
    if _campaign_owner(db, campaign_id) == user_id:
        return True
    return (
        db.query(Character.id)
        .filter(Character.campaign_id == campaign_id)
        .filter(Character.user_id == user_id)
        .filter(Character.status == _ACTIVE)
        .first()
        is not None
    )


# --- values ----------------------------------------------------------------


def _number(value: Any) -> Any:
    """A stored float as the sheet shows it: whole numbers without a decimal."""
    if isinstance(value, float) and math.isfinite(value) and value.is_integer():
        return int(value)
    return value


def _default(definition: Any) -> Any:
    if isinstance(definition, dict):
        value = definition.get("default")
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            return value
    return 0


def _when(value: Optional[datetime.datetime]) -> str:
    """A stored UTC time in the server's own time zone, short."""
    if value is None:
        return ""
    local = value.replace(tzinfo=datetime.timezone.utc).astimezone()
    return f"{local.day} {local:%b %Y %H:%M}"


def _labels(document: Optional[dict]) -> dict[str, str]:
    """Key -> the label of the field that reads it, for the history."""
    out: dict[str, str] = {}
    for name, definition in ((document or {}).get("fields") or {}).items():
        if not isinstance(definition, dict):
            continue
        key = party_key(definition.get("from_campaign"))
        if key and key not in out:
            label = definition.get("label")
            out[key] = label.strip() if isinstance(label, str) and label.strip() else key.upper()
    return out


def _fmt(value: Optional[float]) -> str:
    if value is None:
        return "-"
    shown = _number(value)
    return str(shown)


def _log_rows(db: Session, campaign_id: str, limit: int) -> list[CampaignPartyLog]:
    return (
        db.query(CampaignPartyLog)
        .filter(CampaignPartyLog.campaign_id == campaign_id)
        .order_by(CampaignPartyLog.at.desc(), CampaignPartyLog.id.desc())
        .limit(limit)
        .all()
    )


def _log_markdown(rows: Iterable[CampaignPartyLog], labels: dict[str, str]) -> str:
    return "\n".join(
        f"- {_when(row.at)} · {row.user_name or '?'} · "
        f"{labels.get(row.key, row.key.upper())} {_fmt(row.before)} → {_fmt(row.after)}"
        for row in rows
    )


def _edited(db: Session, campaign_id: str) -> str:
    row = (
        db.query(CampaignPartyValue)
        .filter(CampaignPartyValue.campaign_id == campaign_id)
        .order_by(CampaignPartyValue.updated_at.desc())
        .first()
    )
    if not row:
        return ""
    return f"{row.updated_by_name or '?'}, {_when(row.updated_at)}"


def _user_name(db: Session, user_id: str) -> str:
    row = db.query(User.display_name, User.username).filter(User.id == user_id).first()
    return (row[0] or row[1] or "")[:200] if row else ""


# --- the party's lists -----------------------------------------------------


def _owner_document(
    db: Session, cache: dict[tuple[str, str], Optional[dict]], user_id: str, schema_ref: str
) -> Optional[dict]:
    """The owner's copy of a sheet (or the server-wide one), validated once."""
    from .sheet_values import validated_document  # noqa: PLC0415

    key = (user_id, schema_ref)
    if key not in cache:
        rows = (
            db.query(CharacterSchema)
            .filter(CharacterSchema.schema_id == schema_ref)
            .filter((CharacterSchema.user_id == user_id) | CharacterSchema.user_id.is_(None))
            .all()
        )
        chosen = next((row for row in rows if row.user_id == user_id), None) or (
            rows[0] if rows else None
        )
        cache[key] = validated_document(chosen) if chosen else None
    return cache[key]


def _scalar(value: Any) -> bool:
    return value is None or isinstance(value, (bool, int, float, str))


def _row_values(source: dict) -> dict:
    out = {}
    for key, value in source.items():
        if key.startswith("_") and key not in ("_ref", "_inline"):
            continue
        if _scalar(value):
            out[key] = value[:_MAX_TEXT] if isinstance(value, str) else value
    return out


def _party_rows(db: Session, campaign_id: str, field: str) -> list[dict]:
    """``field``'s rows on every active character of the campaign."""
    from .house_rules import scope_for  # noqa: PLC0415
    from .sheet_values import resolved_entries  # noqa: PLC0415

    characters = (
        db.query(Character)
        .filter(Character.campaign_id == campaign_id)
        .filter(Character.status == _ACTIVE)
        .all()
    )
    if not characters:
        return []
    names = {
        row[0]: row[1] or row[2]
        for row in db.query(User.id, User.display_name, User.username)
        .filter(User.id.in_({c.user_id for c in characters}))
        .all()
    }
    documents: dict[tuple[str, str], Optional[dict]] = {}
    out: list[dict] = []
    for character in characters:
        document = _owner_document(db, documents, character.user_id, character.schema_ref)
        definition = ((document or {}).get("fields") or {}).get(field)
        if not isinstance(definition, dict) or definition.get("type") not in ("content_list", "list"):
            continue
        data = character.data if isinstance(character.data, dict) else {}
        items = data.get(field)
        if not isinstance(items, list) or not items:
            continue
        entries: dict[str, Any] = {}
        if definition.get("type") == "content_list":
            # Only this field's references, read as the owner reads them.
            narrow = {
                "id": (document or {}).get("id") or character.schema_ref,
                "fields": {field: definition},
                "content_types": (document or {}).get("content_types") or {},
            }
            entries = resolved_entries(
                db, narrow, {field: items}, character.user_id, scope_for(db, character)
            )
        for item in items:
            if not isinstance(item, dict):
                continue
            raw_per = item.get("_per")
            per: dict = raw_per if isinstance(raw_per, dict) else {}
            base: dict
            if item.get("_inline") or definition.get("type") == "list":
                base = item
            else:
                entry = entries.get(str(item.get("_ref") or ""))
                base = entry if isinstance(entry, dict) else {}
                if not base:
                    continue
            row = _row_values({**base, **per})
            if definition.get("type") == "content_list" and not item.get("_inline"):
                row["_ref"] = str(item.get("_ref"))
            row["_inline"] = True
            row["owner"] = character.name or ""
            row["player"] = names.get(character.user_id, "")
            row["character_id"] = character.id
            out.append(row)
    out.sort(key=lambda row: (str(row.get("name") or "").casefold(), str(row["owner"]).casefold()))
    return out


# --- reading and writing ---------------------------------------------------


def derive(
    db: Optional[Session],
    document: Optional[dict],
    fields: dict[str, str],
    campaign_id: Optional[str],
    player_id: Optional[str],
    *,
    lists: bool = True,
) -> dict[str, Any]:
    """The values of the party fields ``fields`` (name -> source) names."""
    definitions = (document or {}).get("fields") or {}
    inside = in_party(db, campaign_id, player_id)
    stored: dict[str, CampaignPartyValue] = {}
    if inside and any(party_key(source) for source in fields.values()):
        stored = {
            row.key: row
            for row in db.query(CampaignPartyValue).filter(  # type: ignore[union-attr]
                CampaignPartyValue.campaign_id == campaign_id
            )
        }
    out: dict[str, Any] = {}
    for name, source in fields.items():
        key = party_key(source)
        if source == "in_party":
            out[name] = inside
        elif key:
            row = stored.get(key)
            out[name] = _number(row.value) if row else _default(definitions.get(name))
        elif source == "party_edited":
            out[name] = _edited(db, campaign_id) if inside else ""  # type: ignore[arg-type]
        elif source == "party_log":
            out[name] = (
                _log_markdown(_log_rows(db, campaign_id, LOG_SHOWN), _labels(document))  # type: ignore[arg-type]
                if inside
                else ""
            )
        elif list_field(source):
            out[name] = (
                _party_rows(db, campaign_id, list_field(source))  # type: ignore[arg-type]
                if inside and lists
                else []
            )
    return out


def _as_number(value: Any) -> Optional[float]:
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return float(value) if math.isfinite(value) else None
    if isinstance(value, str) and value.strip():
        try:
            number = float(value.strip())
        except ValueError:
            return None
        return number if math.isfinite(number) else None
    return None


def apply_writes(
    db: Session,
    document: Optional[dict],
    character: Character,
    submitted: dict,
    seen: Optional[dict],
    user_id: str,
) -> list[str]:
    """Write the shared values a sheet patch carries; the caller commits.

    ``seen`` is, per field, the value the editor's sheet showed before the
    edit. A value someone else changed in the meantime is not overwritten: the
    field is reported back, and the sheet reloads what the party has now. So is
    one the editor may not write - a player whose characters at the table are
    all retired or dead. A cleared field (null mid-edit) writes nothing.
    """
    definitions = (document or {}).get("fields") or {}
    wanted = {
        name: party_key(definition.get("from_campaign"))
        for name, definition in definitions.items()
        if isinstance(definition, dict) and party_key(definition.get("from_campaign")) and name in submitted
    }
    if not wanted:
        return []
    campaign_id = character.campaign_id
    if not in_party(db, campaign_id, character.user_id):
        return []
    assert campaign_id is not None
    allowed = may_write(db, campaign_id, user_id)
    seen = seen if isinstance(seen, dict) else {}
    conflicts: list[str] = []
    author = _user_name(db, user_id)
    now = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
    wrote = False
    for name, key in wanted.items():
        value = _as_number(submitted[name])
        if value is None:
            continue
        if not allowed:
            conflicts.append(name)
            continue
        row = (
            db.query(CampaignPartyValue)
            .filter_by(campaign_id=campaign_id, key=key)
            .first()
        )
        current = row.value if row else float(_default(definitions.get(name)))
        if name in seen:
            before = _as_number(seen[name])
            if before is None or abs(before - current) > 1e-9:
                conflicts.append(name)
                continue
        if abs(value - current) <= 1e-9:
            continue
        if row is None:
            row = CampaignPartyValue(campaign_id=campaign_id, key=key)
            db.add(row)
        row.value = value
        row.updated_by = user_id
        row.updated_by_name = author
        row.updated_at = now
        db.add(
            CampaignPartyLog(
                campaign_id=campaign_id,
                key=key,
                before=current,
                after=value,
                user_id=user_id,
                user_name=author,
                at=now,
            )
        )
        wrote = True
    if wrote:
        db.flush()
        stale = [row.id for row in _log_rows(db, campaign_id, LOG_KEPT + 50)[LOG_KEPT:]]
        if stale:
            db.query(CampaignPartyLog).filter(CampaignPartyLog.id.in_(stale)).delete(
                synchronize_session=False
            )
    return conflicts


def party_summary(db: Session, campaign_id: str, documents: Iterable[dict]) -> dict:
    """The party's shared values, history and lists, for the GM screen.

    ``documents`` are the sheets the table plays: their ``party:*`` fields name
    the values and label them, their ``party_list:*`` fields name the lists.
    """
    labels: dict[str, str] = {}
    list_fields: list[str] = []
    for document in documents:
        for key, label in _labels(document).items():
            labels.setdefault(key, label)
        for definition in (document.get("fields") or {}).values():
            field = list_field(definition.get("from_campaign")) if isinstance(definition, dict) else None
            if field and field not in list_fields:
                list_fields.append(field)
    stored = {
        row.key: row
        for row in db.query(CampaignPartyValue).filter(CampaignPartyValue.campaign_id == campaign_id)
    }
    keys = list(labels) + [key for key in stored if key not in labels]
    return {
        "values": [
            {
                "key": key,
                "label": labels.get(key, key.upper()),
                "value": _number(stored[key].value) if key in stored else 0,
            }
            for key in keys
        ],
        "edited": _edited(db, campaign_id),
        "log": [
            {
                "at": _when(row.at),
                "user": row.user_name,
                "label": labels.get(row.key, row.key.upper()),
                "before": _number(row.before) if row.before is not None else None,
                "after": _number(row.after),
            }
            for row in _log_rows(db, campaign_id, LOG_SHOWN)
        ],
        "lists": {field: _party_rows(db, campaign_id, field) for field in list_fields},
    }
