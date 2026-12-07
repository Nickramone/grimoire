"""Request and response models for the content catalog."""
from typing import Any, Optional

from pydantic import BaseModel, Field


class PackSummary(BaseModel):
    """An installed content pack, with the credit it must be shown under."""

    pack_id: str
    schema_id: str
    name: str
    version: str = ""
    description: str = ""
    license: str = ""
    license_url: str = ""
    # Rendered verbatim wherever this pack's content is surfaced. Several open
    # licences mandate exact wording.
    attribution: str = ""
    source_url: str = ""
    entry_count: int = 0


class PackListResponse(BaseModel):
    packs: list[PackSummary]


class CatalogEntry(BaseModel):
    """One catalog entry as the browser lists it."""

    entry_id: str
    source: str
    name: str
    content_type: str
    data: dict[str, Any] = Field(default_factory=dict)
    # Rendered from the content type's `compact_display` template, when it has
    # one, so a list row reads the way the schema author intended.
    display: str = ""
    # True when this row comes from a ruleset rather than an installed pack.
    ruleset: bool = False
    owner_name: str = ""
    # The row's own id, for editing it from the browser.
    row_id: Optional[str] = None
    ruleset_id: Optional[str] = None
    ruleset_name: str = ""


class FilterOption(BaseModel):
    value: Any
    count: int


class CatalogResponse(BaseModel):
    entries: list[CatalogEntry]
    total: int
    page: int
    page_size: int
    # Facets built from the content type's `filter_fields`, each with the values
    # actually present and how many entries carry them.
    filters_available: dict[str, list[FilterOption]] = Field(default_factory=dict)
    # For each `filter_depends` child, whether some entry carries it without its
    # parent - the browser keeps that filter usable before a parent is chosen.
    filters_without_parent: dict[str, bool] = Field(default_factory=dict)


class ContentTypeSummary(BaseModel):
    """A content type a schema declares, for building the browser's chrome."""

    name: str
    label: str = ""
    label_plural: str = ""
    icon: str = ""
    identity_field: str = "name"
    sort_default: list[str] = Field(default_factory=list)
    search_fields: list[str] = Field(default_factory=list)
    filter_fields: list[str] = Field(default_factory=list)
    filter_depends: dict[str, str] = Field(default_factory=dict)
    compact_display: str = ""
    fields: dict[str, Any] = Field(default_factory=dict)
    entry_count: int = 0


class ContentTypeListResponse(BaseModel):
    content_types: list[ContentTypeSummary]


class ResolvedEntry(BaseModel):
    """An entry resolved from a character's reference.

    ``missing`` is true when the reference points at something no installed pack
    provides — the pack was removed, or the character came from another server.
    The sheet still renders; it shows what the character stored.
    """

    entry_id: str
    source: Optional[str] = None
    name: str = ""
    content_type: str = ""
    data: dict[str, Any] = Field(default_factory=dict)
    missing: bool = False
    #: From a book the character's campaign does not admit (Nickramone fork):
    #: a sheet keeps it, a grant does not make it.
    out_of_source: bool = False


class ResolveResponse(BaseModel):
    entries: dict[str, ResolvedEntry]


class CompendiumSystem(BaseModel):
    """A library system linked to a compendium schema."""

    id: str
    name: str = ""


class CompendiumSchema(BaseModel):
    """A game system with compendium content the caller can read."""

    schema_id: str
    name: str = ""
    entry_count: int = 0
    # The library systems (editions) whose compendium this schema is.
    systems: list[CompendiumSystem] = Field(default_factory=list)
    # A bestiary (monsters only) is browsed on its own page, not the compendium.
    bestiary: bool = False


class CompendiumResponse(BaseModel):
    """The compendium: every readable catalog entry of one schema, across types.

    ``content_types`` carries each type's chrome with the number of entries the
    caller can see, so one request builds the category chips and the list.
    ``filters_available`` is filled only when the request names a content type,
    because facets are declared per type.
    """

    schemas: list[CompendiumSchema]
    schema_id: Optional[str] = None
    content_types: list[ContentTypeSummary] = Field(default_factory=list)
    entries: list[CatalogEntry] = Field(default_factory=list)
    total: int = 0
    page: int = 1
    page_size: int = 0
    filters_available: dict[str, list[FilterOption]] = Field(default_factory=dict)


class CompendiumEntryResponse(BaseModel):
    """One compendium entry and the type that describes its fields."""

    entry: CatalogEntry
    content_type: ContentTypeSummary
