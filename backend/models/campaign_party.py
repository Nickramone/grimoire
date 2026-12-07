"""What a campaign's party holds in common: shared values and their history.

A party keeps a purse together - the coins nobody has split yet. Every sheet at
the table shows the same numbers, and any player with an active character there
(or the GM) changes them. The values live with the campaign, not on a sheet: a
sheet field reads one with ``"from_campaign": "party:<key>"``
(``services.characters.party``).

Who changed a value is kept by id and by the name they had then, with no
foreign key to ``users``: a player leaving the server must not take the party's
history with them, nor be blocked from leaving by it.

Fork-only: the tables are created at startup (``db._ensure_fork_tables``), not by
an Alembic revision, so the migration history stays upstream's.
"""
import datetime
from typing import Optional

from sqlalchemy import DateTime, Float, ForeignKey, Index, String
from sqlalchemy.orm import Mapped, mapped_column

from .base import Base, _utcnow, _uuid


class CampaignPartyValue(Base):
    """One shared value of a campaign's party, such as its gold."""

    __tablename__ = "campaign_party_values"

    campaign_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("campaigns.id", ondelete="CASCADE"), primary_key=True
    )
    key: Mapped[str] = mapped_column(String(40), primary_key=True)
    value: Mapped[float] = mapped_column(Float, nullable=False, default=0)
    updated_by: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    updated_by_name: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    updated_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, default=_utcnow)


class CampaignPartyLog(Base):
    """One change to a shared value: who, when, from what to what."""

    __tablename__ = "campaign_party_log"
    __table_args__ = (Index("ix_campaign_party_log_campaign_at", "campaign_id", "at"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    campaign_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("campaigns.id", ondelete="CASCADE"), nullable=False
    )
    key: Mapped[str] = mapped_column(String(40), nullable=False)
    before: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    after: Mapped[float] = mapped_column(Float, nullable=False)
    user_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    user_name: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    at: Mapped[datetime.datetime] = mapped_column(DateTime, default=_utcnow, nullable=False)
