"""Central WhatsApp Business template registry & safe parameter builder (Phase 63)."""

from dataclasses import dataclass
from decimal import Decimal
import re
from typing import Literal

from app.core.config import Settings

WhatsappEventType = Literal["NEW_ORDER", "INVOICE_GENERATED", "PAYMENT_RECORDED"]
WhatsappLanguageCode = Literal["en", "hi"]

_CONTROL_CHAR_RE = re.compile(r"[\x00-\x1f\x7f]+")


@dataclass(frozen=True, slots=True)
class WhatsappTemplateSpec:
    """Metadata describing one Meta-template-based business notification category."""

    event_type: WhatsappEventType
    template_name: str
    recipient_role: Literal["SHOPKEEPER", "CUSTOMER"]
    supported_languages: tuple[WhatsappLanguageCode, ...]
    meta_language_codes: dict[WhatsappLanguageCode, str]
    parameter_names: tuple[str, ...]
    purpose_summary: str


WHATSAPP_TEMPLATE_REGISTRY: dict[WhatsappEventType, WhatsappTemplateSpec] = {
    "NEW_ORDER": WhatsappTemplateSpec(
        event_type="NEW_ORDER",
        template_name="smart_kirana_new_order_v1",
        recipient_role="SHOPKEEPER",
        supported_languages=("en", "hi"),
        meta_language_codes={"en": "en", "hi": "hi"},
        parameter_names=("store_name", "order_number", "item_count"),
        purpose_summary=(
            "Notify the store shopkeeper when a new customer order is persisted."
        ),
    ),
    "INVOICE_GENERATED": WhatsappTemplateSpec(
        event_type="INVOICE_GENERATED",
        template_name="smart_kirana_invoice_ready_v1",
        recipient_role="CUSTOMER",
        supported_languages=("en", "hi"),
        meta_language_codes={"en": "en", "hi": "hi"},
        parameter_names=("store_name", "invoice_number", "invoice_amount"),
        purpose_summary=(
            "Notify a registered customer when their final invoice is issued."
        ),
    ),
    "PAYMENT_RECORDED": WhatsappTemplateSpec(
        event_type="PAYMENT_RECORDED",
        template_name="smart_kirana_payment_confirmed_v1",
        recipient_role="CUSTOMER",
        supported_languages=("en", "hi"),
        meta_language_codes={"en": "en", "hi": "hi"},
        parameter_names=(
            "store_name",
            "payment_amount",
            "invoice_number",
            "payment_mode_label",
        ),
        purpose_summary=(
            "Notify a registered customer once a Cash or verified UPI payment is recorded."
        ),
    ),
}


def sanitize_template_parameter(raw_value: object, *, max_length: int = 120) -> str:
    """Clean dynamic template parameter text without newlines, control chars, or overflow."""
    text = str(raw_value or "").strip()
    text = _CONTROL_CHAR_RE.sub(" ", text)
    text = " ".join(text.split())
    if not text:
        return "-"
    return text[:max_length]


def normalize_whatsapp_language(raw_language: str | None) -> WhatsappLanguageCode:
    """Map user language preferences cleanly onto supported WhatsApp template languages."""
    return "hi" if (raw_language or "").strip().lower() == "hi" else "en"


def get_whatsapp_template_spec(event_type: str) -> WhatsappTemplateSpec | None:
    """Return registered WhatsApp template spec for an approved business event."""
    return WHATSAPP_TEMPLATE_REGISTRY.get(event_type)  # type: ignore[arg-type]


def is_whatsapp_template_approved(
    settings: Settings,
    template_name: str,
) -> bool:
    """Return True only when the template is explicitly declared approved in config.

    Never assumes Meta Business Manager approval implicitly for live sending.
    """
    approved_set = {
        item.strip() for item in settings.WHATSAPP_APPROVED_TEMPLATES if item.strip()
    }
    return template_name in approved_set


def _localize_payment_mode_label(
    payment_mode: object,
    language: WhatsappLanguageCode,
) -> str:
    normalized = str(payment_mode or "PAYMENT").strip().upper()
    if normalized == "CASH":
        return "नकद (Cash)" if language == "hi" else "Cash"
    if normalized == "UPI":
        return "UPI"
    if normalized == "RAZORPAY":
        return "ऑनलाइन (Razorpay)" if language == "hi" else "Online"
    return sanitize_template_parameter(normalized, max_length=32)


def _format_inr_amount(raw_amount: object) -> str:
    try:
        dec = Decimal(str(raw_amount)).quantize(Decimal("0.01"))
        return f"INR {dec}"
    except Exception:
        return sanitize_template_parameter(raw_amount, max_length=32)


def build_whatsapp_template_payload(
    *,
    event_type: str,
    language: WhatsappLanguageCode,
    store_name_en: str,
    store_name_hi: str | None,
    payload_data: dict[str, object],
) -> tuple[WhatsappTemplateSpec, str, list[str]]:
    """Build deterministic template name, Meta language code, and ordered body parameters.

    Strictly omits PINs, OTPs, passwords, tokens, and internal database identifiers.
    """
    spec = get_whatsapp_template_spec(event_type)
    if spec is None:
        raise ValueError(f"Unsupported WhatsApp notification event_type: {event_type}")

    localized_store_name = sanitize_template_parameter(
        (store_name_hi if language == "hi" and store_name_hi else store_name_en),
        max_length=80,
    )
    meta_lang_code = spec.meta_language_codes[language]

    if event_type == "NEW_ORDER":
        order_number = sanitize_template_parameter(
            payload_data.get("order_number"), max_length=40
        )
        item_count = sanitize_template_parameter(
            payload_data.get("item_count"), max_length=16
        )
        return spec, meta_lang_code, [localized_store_name, order_number, item_count]

    if event_type == "INVOICE_GENERATED":
        invoice_number = sanitize_template_parameter(
            payload_data.get("invoice_number"), max_length=40
        )
        amount_display = _format_inr_amount(payload_data.get("invoice_amount"))
        return spec, meta_lang_code, [localized_store_name, invoice_number, amount_display]

    # PAYMENT_RECORDED
    amount_display = _format_inr_amount(payload_data.get("amount"))
    invoice_number = sanitize_template_parameter(
        payload_data.get("invoice_number"), max_length=40
    )
    mode_label = _localize_payment_mode_label(
        payload_data.get("payment_mode"), language
    )
    return spec, meta_lang_code, [
        localized_store_name,
        amount_display,
        invoice_number,
        mode_label,
    ]


def build_meta_template_components(
    body_parameters: list[str],
) -> list[dict[str, object]]:
    """Construct Meta WhatsApp Cloud API body component parameter payload."""
    return [
        {
            "type": "body",
            "parameters": [
                {"type": "text", "text": sanitize_template_parameter(param)}
                for param in body_parameters
            ],
        }
    ]
