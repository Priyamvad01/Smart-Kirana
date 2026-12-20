"""Pydantic response schemas for Phase 63 Meta WhatsApp Cloud API webhooks."""

from pydantic import BaseModel


class WhatsappWebhookStatusSummaryData(BaseModel):
    """Idempotent webhook status ingestion summary returned to Meta callbacks."""

    processed_events: int
    updated: int
    duplicate_or_stale: int
    unknown_message_id: int
