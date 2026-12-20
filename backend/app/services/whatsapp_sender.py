"""Official Meta WhatsApp Business Cloud API sender & explicit local mock provider (Phase 63)."""

from dataclasses import dataclass
from typing import Literal, Protocol
import uuid

import httpx2 as httpx

from app.core.config import Settings, collect_configured_secrets, redact_sensitive_text
from app.core.logging import get_logger
from app.services.whatsapp_templates import (
    build_meta_template_components,
    is_whatsapp_template_approved,
)
from app.utils.phone import mask_mobile_number, normalize_mobile_number

whatsapp_sender_logger = get_logger("whatsapp_sender")

_DEFAULT_GRAPH_API_BASE_URL = "https://graph.facebook.com"

WhatsappSendOutcome = Literal[
    "ACCEPTED",
    "TRANSIENT_FAILURE",
    "PERMANENT_FAILURE",
    "SKIPPED",
]

WhatsappProviderName = Literal["MOCK", "META_CLOUD_API"]

# Meta Cloud API error codes mapped by retry/permanent policy
_META_RATE_LIMIT_CODES = frozenset({4, 80007, 130429, 131048, 131056})
_META_TRANSIENT_CODES = frozenset({1, 2, 131000, 131016})
_META_TEMPLATE_PERMANENT_CODES = frozenset(
    {132000, 132001, 132005, 132007, 132012, 132015, 132016}
)
_META_RECIPIENT_PERMANENT_CODES = frozenset(
    {131021, 131026, 131030, 131047, 131051, 131052}
)
_META_CREDENTIAL_PERMANENT_CODES = frozenset({10, 190, 200, 133010})


@dataclass(frozen=True, slots=True)
class WhatsappTemplateMessage:
    """Credential-free outbound template notification request."""

    recipient_mobile: str
    template_name: str
    meta_language_code: str
    body_parameters: list[str]
    event_type: str
    store_id: str
    notification_id: str


@dataclass(frozen=True, slots=True)
class WhatsappSendResult:
    """Normalized provider response keeping ACCEPTED strictly separate from DELIVERED."""

    outcome: WhatsappSendOutcome
    delivery_mode: Literal["live", "mock"]
    provider_name: WhatsappProviderName
    provider_message_id: str | None = None
    error_category: str | None = None
    error_message: str | None = None
    retry_after_seconds: int | None = None
    metadata: dict[str, object] | None = None


class WhatsappSenderProtocol(Protocol):
    """Protocol for official Meta Cloud API sender, local mock sender, and test doubles."""

    def send_template(self, message: WhatsappTemplateMessage) -> WhatsappSendResult: ...


def _to_meta_whatsapp_recipient(raw_mobile: str) -> str:
    """Normalize mobile number into Meta WhatsApp digit format without '+'."""
    canonical = normalize_mobile_number(raw_mobile)
    return canonical[1:] if canonical.startswith("+") else canonical


def _parse_retry_after_seconds(raw_header: str | None) -> int | None:
    if not raw_header:
        return None
    stripped = raw_header.strip()
    if stripped.isdigit():
        return max(1, min(3600, int(stripped)))
    return None


def resolve_effective_whatsapp_mode(settings: Settings) -> Literal["disabled", "mock", "meta"]:
    """Resolve effective WhatsApp delivery mode cleanly from centralized configuration."""
    if not settings.WHATSAPP_ENABLED:
        return "disabled"
    if settings.WHATSAPP_PROVIDER == "mock":
        return "mock"
    if settings.WHATSAPP_PROVIDER == "meta":
        return "meta"
    return "meta" if settings.WHATSAPP_CLOUD_API_ENABLED else "mock"


class MockWhatsappSender:
    """Explicit local/testing mock provider that never pretends live Meta delivery occurred."""

    def send_template(self, message: WhatsappTemplateMessage) -> WhatsappSendResult:
        try:
            canonical = normalize_mobile_number(message.recipient_mobile)
        except ValueError as exc:
            return WhatsappSendResult(
                outcome="PERMANENT_FAILURE",
                delivery_mode="mock",
                provider_name="MOCK",
                error_category="INVALID_RECIPIENT",
                error_message=str(exc),
            )

        masked = mask_mobile_number(canonical)
        mock_wamid = f"wamid.mock.{uuid.uuid4().hex[:24]}"
        whatsapp_sender_logger.info(
            "Mock WhatsApp notification ACCEPTED (not live delivered) event=%s template=%s lang=%s to=%s wamid=%s",
            message.event_type,
            message.template_name,
            message.meta_language_code,
            masked,
            mock_wamid,
        )
        return WhatsappSendResult(
            outcome="ACCEPTED",
            delivery_mode="mock",
            provider_name="MOCK",
            provider_message_id=mock_wamid,
            metadata={
                "delivery_mode": "mock",
                "template_name": message.template_name,
                "template_language": message.meta_language_code,
                "simulated_only": True,
            },
        )


class MetaWhatsappCloudApiSender:
    """Official Meta WhatsApp Business Cloud API HTTPS template sender."""

    def __init__(
        self,
        settings: Settings,
        *,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self._settings = settings
        self._transport = transport

    def _safe_redact(self, text: str, extra_secrets: tuple[str, ...] = ()) -> str:
        secrets = collect_configured_secrets(self._settings) + extra_secrets
        return redact_sensitive_text(text, secrets)

    def send_template(self, message: WhatsappTemplateMessage) -> WhatsappSendResult:
        if not self._settings.WHATSAPP_ENABLED:
            return WhatsappSendResult(
                outcome="SKIPPED",
                delivery_mode="live",
                provider_name="META_CLOUD_API",
                error_category="WHATSAPP_DISABLED",
                error_message="WhatsApp notification channel is disabled.",
            )

        phone_number_id = (self._settings.WHATSAPP_PHONE_NUMBER_ID or "").strip()
        access_token = (
            self._settings.WHATSAPP_ACCESS_TOKEN.get_secret_value().strip()
            if self._settings.WHATSAPP_ACCESS_TOKEN is not None
            else ""
        )
        if not phone_number_id or not access_token:
            return WhatsappSendResult(
                outcome="PERMANENT_FAILURE",
                delivery_mode="live",
                provider_name="META_CLOUD_API",
                error_category="INVALID_CONFIGURATION",
                error_message=(
                    "WhatsApp Cloud API credentials (WHATSAPP_PHONE_NUMBER_ID / "
                    "WHATSAPP_ACCESS_TOKEN) are missing."
                ),
            )

        if not is_whatsapp_template_approved(self._settings, message.template_name):
            return WhatsappSendResult(
                outcome="PERMANENT_FAILURE",
                delivery_mode="live",
                provider_name="META_CLOUD_API",
                error_category="TEMPLATE_UNAPPROVED",
                error_message=(
                    f"WhatsApp template '{message.template_name}' is not marked "
                    "approved in WHATSAPP_APPROVED_TEMPLATES."
                ),
            )

        try:
            canonical = normalize_mobile_number(message.recipient_mobile)
            recipient_digits = _to_meta_whatsapp_recipient(canonical)
        except ValueError as exc:
            return WhatsappSendResult(
                outcome="PERMANENT_FAILURE",
                delivery_mode="live",
                provider_name="META_CLOUD_API",
                error_category="INVALID_RECIPIENT",
                error_message=str(exc),
            )

        base_url = (
            self._settings.WHATSAPP_BUSINESS_API_URL or _DEFAULT_GRAPH_API_BASE_URL
        ).rstrip("/")
        graph_version = self._settings.WHATSAPP_GRAPH_API_VERSION.strip()
        endpoint_url = f"{base_url}/{graph_version}/{phone_number_id}/messages"
        masked_phone = mask_mobile_number(canonical)

        request_body = {
            "messaging_product": "whatsapp",
            "recipient_type": "individual",
            "to": recipient_digits,
            "type": "template",
            "template": {
                "name": message.template_name,
                "language": {"code": message.meta_language_code},
                "components": build_meta_template_components(message.body_parameters),
            },
        }
        headers = {
            "Authorization": f"Bearer {access_token}",
            "Content-Type": "application/json",
        }

        try:
            with httpx.Client(
                timeout=self._settings.WHATSAPP_API_TIMEOUT_SECONDS,
                transport=self._transport,
            ) as client:
                response = client.post(endpoint_url, headers=headers, json=request_body)
        except httpx.TimeoutException:
            whatsapp_sender_logger.warning(
                "Meta WhatsApp Cloud API timeout event=%s template=%s to=%s",
                message.event_type,
                message.template_name,
                masked_phone,
            )
            return WhatsappSendResult(
                outcome="TRANSIENT_FAILURE",
                delivery_mode="live",
                provider_name="META_CLOUD_API",
                error_category="TRANSIENT_TIMEOUT",
                error_message="WhatsApp Cloud API request timed out.",
            )
        except httpx.RequestError as exc:
            safe_msg = self._safe_redact(
                str(exc), (access_token, canonical, recipient_digits)
            )
            whatsapp_sender_logger.warning(
                "Meta WhatsApp Cloud API transport failure event=%s to=%s err=%s",
                message.event_type,
                masked_phone,
                safe_msg[:180],
            )
            return WhatsappSendResult(
                outcome="TRANSIENT_FAILURE",
                delivery_mode="live",
                provider_name="META_CLOUD_API",
                error_category="TRANSIENT_NETWORK",
                error_message="Network failure communicating with WhatsApp Cloud API.",
            )

        return self._classify_meta_response(
            response=response,
            message=message,
            masked_phone=masked_phone,
            extra_secrets=(access_token, canonical, recipient_digits),
        )

    def _classify_meta_response(
        self,
        *,
        response: httpx.Response,
        message: WhatsappTemplateMessage,
        masked_phone: str,
        extra_secrets: tuple[str, ...],
    ) -> WhatsappSendResult:
        try:
            payload = response.json()
        except ValueError:
            payload = None

        if 200 <= response.status_code < 300 and isinstance(payload, dict):
            messages_list = payload.get("messages")
            wamid: str | None = None
            if isinstance(messages_list, list) and messages_list:
                first_msg = messages_list[0]
                if isinstance(first_msg, dict) and isinstance(first_msg.get("id"), str):
                    wamid = first_msg["id"].strip() or None

            if not wamid:
                return WhatsappSendResult(
                    outcome="TRANSIENT_FAILURE",
                    delivery_mode="live",
                    provider_name="META_CLOUD_API",
                    error_category="INVALID_PROVIDER_RESPONSE",
                    error_message="Meta Cloud API returned 2xx without message id.",
                )

            whatsapp_sender_logger.info(
                "Meta WhatsApp Cloud API ACCEPTED event=%s template=%s to=%s wamid=%s",
                message.event_type,
                message.template_name,
                masked_phone,
                wamid,
            )
            return WhatsappSendResult(
                outcome="ACCEPTED",
                delivery_mode="live",
                provider_name="META_CLOUD_API",
                provider_message_id=wamid,
                metadata={
                    "delivery_mode": "live",
                    "http_status": response.status_code,
                    "template_name": message.template_name,
                    "template_language": message.meta_language_code,
                },
            )

        meta_code: int | None = None
        raw_err_msg = f"HTTP {response.status_code}"
        if isinstance(payload, dict) and isinstance(payload.get("error"), dict):
            err_obj = payload["error"]
            if isinstance(err_obj.get("code"), int):
                meta_code = err_obj["code"]
            if isinstance(err_obj.get("message"), str) and err_obj["message"].strip():
                raw_err_msg = err_obj["message"].strip()

        safe_err_msg = self._safe_redact(raw_err_msg, extra_secrets)[:300]
        retry_after = _parse_retry_after_seconds(response.headers.get("Retry-After"))

        if response.status_code == 429 or meta_code in _META_RATE_LIMIT_CODES:
            return WhatsappSendResult(
                outcome="TRANSIENT_FAILURE",
                delivery_mode="live",
                provider_name="META_CLOUD_API",
                error_category="RATE_LIMITED",
                error_message=safe_err_msg,
                retry_after_seconds=retry_after,
                metadata={"http_status": response.status_code, "meta_code": meta_code},
            )

        if response.status_code >= 500 or meta_code in _META_TRANSIENT_CODES:
            return WhatsappSendResult(
                outcome="TRANSIENT_FAILURE",
                delivery_mode="live",
                provider_name="META_CLOUD_API",
                error_category="PROVIDER_UNAVAILABLE",
                error_message=safe_err_msg,
                retry_after_seconds=retry_after,
                metadata={"http_status": response.status_code, "meta_code": meta_code},
            )

        if response.status_code in (401, 403) or meta_code in _META_CREDENTIAL_PERMANENT_CODES:
            return WhatsappSendResult(
                outcome="PERMANENT_FAILURE",
                delivery_mode="live",
                provider_name="META_CLOUD_API",
                error_category="INVALID_CREDENTIALS",
                error_message="Meta WhatsApp Cloud API authentication or permission rejected.",
                metadata={"http_status": response.status_code, "meta_code": meta_code},
            )

        if meta_code in _META_TEMPLATE_PERMANENT_CODES:
            return WhatsappSendResult(
                outcome="PERMANENT_FAILURE",
                delivery_mode="live",
                provider_name="META_CLOUD_API",
                error_category="TEMPLATE_UNAPPROVED",
                error_message=safe_err_msg,
                metadata={"http_status": response.status_code, "meta_code": meta_code},
            )

        if meta_code in _META_RECIPIENT_PERMANENT_CODES:
            return WhatsappSendResult(
                outcome="PERMANENT_FAILURE",
                delivery_mode="live",
                provider_name="META_CLOUD_API",
                error_category="INVALID_RECIPIENT",
                error_message=safe_err_msg,
                metadata={"http_status": response.status_code, "meta_code": meta_code},
            )

        return WhatsappSendResult(
            outcome="PERMANENT_FAILURE",
            delivery_mode="live",
            provider_name="META_CLOUD_API",
            error_category="PROVIDER_REJECTED",
            error_message=safe_err_msg,
            metadata={"http_status": response.status_code, "meta_code": meta_code},
        )


def resolve_whatsapp_sender(
    settings: Settings,
    *,
    transport: httpx.BaseTransport | None = None,
) -> WhatsappSenderProtocol:
    """Select either MockWhatsappSender or MetaWhatsappCloudApiSender per settings."""
    mode = resolve_effective_whatsapp_mode(settings)
    if mode == "meta":
        return MetaWhatsappCloudApiSender(settings, transport=transport)
    return MockWhatsappSender()
