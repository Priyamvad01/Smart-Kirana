"""Official Meta WhatsApp Business Cloud API webhook challenge & status endpoints (Phase 63)."""

import hmac
import json

from fastapi import APIRouter, Depends, Header, Query, Request, Response, status
from fastapi.responses import PlainTextResponse
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.core.database import get_db
from app.core.rate_limit import require_rate_limit
from app.core.exceptions import BadRequestException, ForbiddenException
from app.core.logging import get_logger
from app.schemas.common import ApiResponse
from app.schemas.whatsapp_webhooks import WhatsappWebhookStatusSummaryData
from app.services.whatsapp_outbox import (
    process_whatsapp_webhook_statuses,
    verify_meta_webhook_signature,
)
from app.utils.responses import success_response

whatsapp_webhook_logger = get_logger("whatsapp_webhook")

router = APIRouter(
    prefix="/webhooks/whatsapp",
    tags=["WhatsApp Cloud API Webhooks"],
)


@router.get(
    "",
    response_class=PlainTextResponse,
    status_code=status.HTTP_200_OK,
    summary="Verify Meta WhatsApp Business Cloud API webhook subscription challenge",
)
def verify_whatsapp_webhook_endpoint(
    hub_mode: str | None = Query(default=None, alias="hub.mode"),
    hub_verify_token: str | None = Query(default=None, alias="hub.verify_token"),
    hub_challenge: str | None = Query(default=None, alias="hub.challenge"),
    settings: Settings = Depends(get_settings),
) -> PlainTextResponse:
    """Validate Meta hub.verify_token in constant time and echo hub.challenge cleanly."""
    configured_token = (
        settings.WHATSAPP_WEBHOOK_VERIFY_TOKEN.get_secret_value().strip()
        if settings.WHATSAPP_WEBHOOK_VERIFY_TOKEN is not None
        else ""
    )
    if (
        not configured_token
        or hub_mode != "subscribe"
        or not hub_verify_token
        or not hub_challenge
        or not hmac.compare_digest(hub_verify_token.strip(), configured_token)
    ):
        whatsapp_webhook_logger.warning(
            "Rejected WhatsApp webhook verification challenge mode=%s",
            hub_mode,
        )
        raise ForbiddenException(
            "WhatsApp webhook verification failed.",
            error_code="WEBHOOK_VERIFICATION_FAILED",
        )

    return PlainTextResponse(content=hub_challenge, status_code=status.HTTP_200_OK)


@router.post(
    "",
    response_model=ApiResponse[WhatsappWebhookStatusSummaryData],
    status_code=status.HTTP_200_OK,
    summary="Ingest signed Meta WhatsApp Cloud API delivery-status callbacks",
    dependencies=[Depends(require_rate_limit("whatsapp_webhook", "RATE_LIMIT_WEBHOOK_PER_MINUTE"))],
)
async def ingest_whatsapp_webhook_endpoint(
    request: Request,
    x_hub_signature_256: str | None = Header(default=None, alias="X-Hub-Signature-256"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Response:
    """Verify X-Hub-Signature-256 HMAC and idempotently correlate message status events."""
    raw_body = await request.body()
    app_secret = (
        settings.WHATSAPP_APP_SECRET.get_secret_value().strip()
        if settings.WHATSAPP_APP_SECRET is not None
        else ""
    )
    if not verify_meta_webhook_signature(
        raw_body=raw_body,
        signature_header=x_hub_signature_256,
        app_secret=app_secret,
    ):
        whatsapp_webhook_logger.warning(
            "Rejected WhatsApp webhook POST due to missing or invalid signature."
        )
        raise ForbiddenException(
            "Invalid WhatsApp webhook signature.",
            error_code="INVALID_WEBHOOK_SIGNATURE",
        )

    try:
        parsed_payload = json.loads(raw_body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise BadRequestException(
            "Malformed JSON payload in WhatsApp webhook.",
            error_code="INVALID_WEBHOOK_PAYLOAD",
        ) from exc

    if not isinstance(parsed_payload, dict):
        raise BadRequestException(
            "WhatsApp webhook payload must be a JSON object.",
            error_code="INVALID_WEBHOOK_PAYLOAD",
        )

    counts = process_whatsapp_webhook_statuses(
        db,
        payload=parsed_payload,
        settings=settings,
    )
    summary = WhatsappWebhookStatusSummaryData(**counts)
    return success_response(
        data=summary,
        message="WhatsApp webhook processed.",
    )
