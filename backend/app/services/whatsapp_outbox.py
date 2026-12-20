"""Transactional WhatsApp notification delivery dispatcher, webhook processor & worker (Phase 63)."""

from datetime import UTC, datetime, timedelta
import hashlib
import hmac
import os
from threading import Event, Lock, Thread
from typing import Any

from sqlalchemy import or_, select
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import (
    Settings,
    collect_configured_secrets,
    get_settings,
    redact_sensitive_text,
)
from app.core.database import get_session_factory
from app.core.logging import get_logger
from app.models.catalog import Customer
from app.models.notification import Notification, WhatsappNotificationDelivery
from app.models.store_auth import Store, User
from app.services.rbac import apply_store_scope
from app.services.whatsapp_sender import (
    WhatsappSenderProtocol,
    WhatsappTemplateMessage,
    resolve_effective_whatsapp_mode,
    resolve_whatsapp_sender,
)
from app.services.whatsapp_templates import (
    build_whatsapp_template_payload,
    normalize_whatsapp_language,
)
from app.utils.phone import mask_mobile_number, normalize_mobile_number

whatsapp_outbox_logger = get_logger("whatsapp_outbox")

_WHATSAPP_ALLOWED_EVENTS = frozenset(
    {"NEW_ORDER", "INVOICE_GENERATED", "PAYMENT_RECORDED"}
)
_WEBHOOK_TERMINAL_OR_LATER_STATUSES = frozenset({"DELIVERED", "READ"})


def _compute_whatsapp_next_retry_at(
    *,
    attempt_count: int,
    base_delay_seconds: int,
    now_utc: datetime,
    retry_after_seconds: int | None = None,
) -> datetime:
    exp_delay = min(3600, max(1, base_delay_seconds) * (2 ** max(0, attempt_count - 1)))
    if retry_after_seconds is not None:
        exp_delay = min(3600, max(exp_delay, retry_after_seconds))
    return now_utc + timedelta(seconds=exp_delay)


def _safe_redact_message(
    raw_text: str | None,
    *,
    settings: Settings,
    extra_secrets: tuple[str, ...] = (),
) -> str | None:
    if raw_text is None:
        return None
    secrets = collect_configured_secrets(settings) + extra_secrets
    return redact_sensitive_text(raw_text, secrets)[:500]


def create_whatsapp_delivery_entry(
    db: Session,
    *,
    notification: Notification,
    recipient: User,
    store: Store | None,
    event_type: str,
    template_payload_data: dict[str, object],
    provider_name: str = "MOCK",
) -> WhatsappNotificationDelivery:
    """Idempotently queue one WhatsappNotificationDelivery inside caller transaction."""
    existing = db.scalar(
        apply_store_scope(
            select(WhatsappNotificationDelivery),
            WhatsappNotificationDelivery,
            store_id=notification.store_id,
        ).where(WhatsappNotificationDelivery.notification_id == notification.id)
    )
    if existing is not None:
        return existing

    resolved_store = store or db.scalar(
        select(Store).where(Store.id == notification.store_id)
    )
    store_name_en = resolved_store.name_en if resolved_store is not None else "Smart Kirana"
    store_name_hi = resolved_store.name_hi if resolved_store is not None else None
    language = normalize_whatsapp_language(recipient.preferred_language)

    spec, meta_lang, body_params = build_whatsapp_template_payload(
        event_type=event_type,
        language=language,
        store_name_en=store_name_en,
        store_name_hi=store_name_hi,
        payload_data=template_payload_data,
    )

    delivery = WhatsappNotificationDelivery(
        store_id=notification.store_id,
        notification_id=notification.id,
        recipient_user_id=recipient.id,
        event_type=event_type,
        template_name=spec.template_name,
        template_language=language,
        payload_json={
            "event_type": event_type,
            "template_name": spec.template_name,
            "meta_language_code": meta_lang,
            "body_parameters": body_params,
            "reference_type": notification.reference_type,
            "reference_id": str(notification.reference_id),
        },
        provider_name=provider_name,
        delivery_status="PENDING",
        attempt_count=0,
    )
    db.add(delivery)
    db.flush()
    return delivery


def dispatch_pending_whatsapp_deliveries_batch(
    db: Session,
    *,
    settings: Settings,
    sender: WhatsappSenderProtocol | None = None,
    batch_size: int = 20,
    now_utc: datetime | None = None,
) -> dict[str, int]:
    """Claim due PENDING/FAILED_RETRYABLE WhatsApp deliveries via SKIP LOCKED and dispatch."""
    current_time = now_utc or datetime.now(UTC)
    effective_mode = resolve_effective_whatsapp_mode(settings)

    deliveries = list(
        db.scalars(
            select(WhatsappNotificationDelivery)
            .where(
                WhatsappNotificationDelivery.delivery_status.in_(
                    ("PENDING", "FAILED_RETRYABLE")
                ),
                or_(
                    WhatsappNotificationDelivery.next_retry_at.is_(None),
                    WhatsappNotificationDelivery.next_retry_at <= current_time,
                ),
            )
            .order_by(
                WhatsappNotificationDelivery.created_at.asc(),
                WhatsappNotificationDelivery.id.asc(),
            )
            .limit(batch_size)
            .with_for_update(skip_locked=True)
        )
    )

    stats = {
        "processed": 0,
        "accepted_live": 0,
        "accepted_mock": 0,
        "skipped": 0,
        "retried": 0,
        "failed_permanent": 0,
    }
    if not deliveries:
        return stats

    resolved_sender: WhatsappSenderProtocol | None = None

    for row in deliveries:
        stats["processed"] += 1
        row.delivery_status = "PROCESSING"

        if effective_mode == "disabled":
            row.delivery_status = "SKIPPED"
            row.last_error_category = "WHATSAPP_DISABLED"
            row.last_error_message = "WhatsApp notification channel is disabled."
            stats["skipped"] += 1
            continue

        if row.event_type not in _WHATSAPP_ALLOWED_EVENTS:
            row.delivery_status = "FAILED_PERMANENT"
            row.last_error_category = "UNSUPPORTED_EVENT_TYPE"
            row.last_error_message = "Unsupported WhatsApp notification event type."
            row.failed_at = current_time
            stats["failed_permanent"] += 1
            continue

        notification = db.scalar(
            apply_store_scope(
                select(Notification), Notification, store_id=row.store_id
            ).where(Notification.id == row.notification_id)
        )
        store = db.scalar(
            select(Store).where(Store.id == row.store_id, Store.is_active.is_(True))
        )
        recipient = db.scalar(
            apply_store_scope(select(User), User, store_id=row.store_id).where(
                User.id == row.recipient_user_id,
                User.is_active.is_(True),
            )
        )

        if notification is None or store is None or recipient is None:
            row.delivery_status = "FAILED_PERMANENT"
            row.last_error_category = "RECIPIENT_INACTIVE"
            row.last_error_message = "Notification, store, or recipient is inactive."
            row.failed_at = current_time
            stats["failed_permanent"] += 1
            continue

        if not recipient.whatsapp_notifications_enabled:
            row.delivery_status = "SKIPPED"
            row.last_error_category = "CONSENT_NOT_GRANTED"
            row.last_error_message = (
                "Recipient has not enabled WhatsApp business notifications."
            )
            stats["skipped"] += 1
            whatsapp_outbox_logger.info(
                "Skipped WhatsApp delivery_id=%s store=%s recipient=%s reason=CONSENT_NOT_GRANTED",
                row.id,
                row.store_id,
                recipient.id,
            )
            continue

        if recipient.role == "CUSTOMER":
            customer = db.scalar(
                apply_store_scope(select(Customer), Customer, store_id=row.store_id).where(
                    Customer.user_id == recipient.id,
                    Customer.is_walkin_cash_generic.is_(False),
                    Customer.is_active.is_(True),
                )
            )
            if customer is None:
                row.delivery_status = "SKIPPED"
                row.last_error_category = "WALKIN_EXCLUDED"
                row.last_error_message = (
                    "WhatsApp business alerts require an active registered customer."
                )
                stats["skipped"] += 1
                continue

        try:
            normalized_mobile = normalize_mobile_number(recipient.mobile_number)
        except ValueError as exc:
            row.delivery_status = "FAILED_PERMANENT"
            row.last_error_category = "INVALID_RECIPIENT"
            row.last_error_message = str(exc)
            row.failed_at = current_time
            stats["failed_permanent"] += 1
            continue

        payload_json = row.payload_json or {}
        raw_params = payload_json.get("body_parameters")
        body_params = (
            [str(item) for item in raw_params]
            if isinstance(raw_params, list)
            else []
        )
        meta_lang = str(
            payload_json.get("meta_language_code")
            or normalize_whatsapp_language(recipient.preferred_language)
        )

        if resolved_sender is None:
            resolved_sender = sender or resolve_whatsapp_sender(settings)

        msg = WhatsappTemplateMessage(
            recipient_mobile=normalized_mobile,
            template_name=row.template_name,
            meta_language_code=meta_lang,
            body_parameters=body_params,
            event_type=row.event_type,
            store_id=str(row.store_id),
            notification_id=str(row.notification_id),
        )
        result = resolved_sender.send_template(msg)

        row.provider_name = result.provider_name
        row.attempt_count += 1
        masked_recipient = mask_mobile_number(normalized_mobile)

        if result.outcome == "ACCEPTED":
            row.delivery_status = "ACCEPTED"
            row.provider_message_id = result.provider_message_id
            row.accepted_at = current_time
            row.last_error_category = (
                "MOCK_ACCEPTED" if result.delivery_mode == "mock" else None
            )
            row.last_error_message = None
            row.provider_metadata_json = dict(result.metadata or {})
            if result.delivery_mode == "mock":
                stats["accepted_mock"] += 1
            else:
                stats["accepted_live"] += 1
        elif result.outcome == "SKIPPED":
            row.delivery_status = "SKIPPED"
            row.last_error_category = result.error_category or "SKIPPED"
            row.last_error_message = _safe_redact_message(
                result.error_message,
                settings=settings,
                extra_secrets=(normalized_mobile,),
            )
            stats["skipped"] += 1
        elif result.outcome == "TRANSIENT_FAILURE":
            row.last_error_category = result.error_category or "TRANSIENT_FAILURE"
            row.last_error_message = _safe_redact_message(
                result.error_message,
                settings=settings,
                extra_secrets=(normalized_mobile,),
            )
            row.provider_metadata_json = (
                dict(result.metadata) if result.metadata is not None else None
            )
            if row.attempt_count >= settings.WHATSAPP_MAX_RETRY_COUNT:
                row.delivery_status = "FAILED_PERMANENT"
                row.failed_at = current_time
                stats["failed_permanent"] += 1
            else:
                row.delivery_status = "FAILED_RETRYABLE"
                row.next_retry_at = _compute_whatsapp_next_retry_at(
                    attempt_count=row.attempt_count,
                    base_delay_seconds=settings.WHATSAPP_BASE_RETRY_DELAY_SECONDS,
                    now_utc=current_time,
                    retry_after_seconds=result.retry_after_seconds,
                )
                stats["retried"] += 1
            whatsapp_outbox_logger.warning(
                "WhatsApp delivery transient failure delivery_id=%s to=%s attempt=%s category=%s status=%s",
                row.id,
                masked_recipient,
                row.attempt_count,
                row.last_error_category,
                row.delivery_status,
            )
        else:
            row.delivery_status = "FAILED_PERMANENT"
            row.last_error_category = result.error_category or "PERMANENT_FAILURE"
            row.last_error_message = _safe_redact_message(
                result.error_message,
                settings=settings,
                extra_secrets=(normalized_mobile,),
            )
            row.provider_metadata_json = (
                dict(result.metadata) if result.metadata is not None else None
            )
            row.failed_at = current_time
            stats["failed_permanent"] += 1
            whatsapp_outbox_logger.warning(
                "WhatsApp delivery permanent failure delivery_id=%s to=%s category=%s",
                row.id,
                masked_recipient,
                row.last_error_category,
            )

    db.commit()
    return stats


def verify_meta_webhook_signature(
    *,
    raw_body: bytes,
    signature_header: str | None,
    app_secret: str | None,
) -> bool:
    """Validate Meta X-Hub-Signature-256 HMAC-SHA256 digest using constant-time comparison."""
    if not app_secret or not app_secret.strip() or not signature_header:
        return False
    prefix = "sha256="
    if not signature_header.startswith(prefix):
        return False
    received_hex = signature_header[len(prefix) :].strip().lower()
    if len(received_hex) != 64:
        return False
    expected_hex = hmac.new(
        app_secret.strip().encode("utf-8"),
        raw_body,
        hashlib.sha256,
    ).hexdigest()
    return hmac.compare_digest(received_hex, expected_hex)


def _parse_meta_status_timestamp(raw_ts: object, fallback: datetime) -> datetime:
    if isinstance(raw_ts, (int, float)) or (isinstance(raw_ts, str) and raw_ts.strip().isdigit()):
        try:
            return datetime.fromtimestamp(int(raw_ts), tz=UTC)
        except (ValueError, OSError, OverflowError):
            return fallback
    return fallback


def process_whatsapp_webhook_statuses(
    db: Session,
    *,
    payload: dict[str, Any],
    settings: Settings,
    now_utc: datetime | None = None,
) -> dict[str, int]:
    """Process Meta WhatsApp Business Cloud API status callbacks idempotently.

    Correlates provider message IDs (wamid.*) strictly to existing delivery records
    without modifying any financial, order, payment, or Udhaar tables.
    """
    current_time = now_utc or datetime.now(UTC)
    counts = {
        "processed_events": 0,
        "updated": 0,
        "duplicate_or_stale": 0,
        "unknown_message_id": 0,
    }

    entries = payload.get("entry")
    if not isinstance(entries, list):
        return counts

    for entry in entries:
        if not isinstance(entry, dict):
            continue
        changes = entry.get("changes")
        if not isinstance(changes, list):
            continue
        for change in changes:
            if not isinstance(change, dict):
                continue
            value = change.get("value")
            if not isinstance(value, dict):
                continue
            statuses = value.get("statuses")
            if not isinstance(statuses, list):
                continue

            for status_obj in statuses:
                if not isinstance(status_obj, dict):
                    continue
                counts["processed_events"] += 1
                wamid = (
                    status_obj.get("id").strip()
                    if isinstance(status_obj.get("id"), str)
                    else ""
                )
                raw_state = (
                    status_obj.get("status").strip().lower()
                    if isinstance(status_obj.get("status"), str)
                    else ""
                )
                if not wamid or raw_state not in {"sent", "delivered", "read", "failed"}:
                    counts["duplicate_or_stale"] += 1
                    continue

                delivery = db.scalar(
                    select(WhatsappNotificationDelivery)
                    .where(WhatsappNotificationDelivery.provider_message_id == wamid)
                    .with_for_update()
                )
                if delivery is None:
                    counts["unknown_message_id"] += 1
                    continue

                event_time = _parse_meta_status_timestamp(
                    status_obj.get("timestamp"), current_time
                )
                meta_info: dict[str, object] = dict(delivery.provider_metadata_json or {})
                meta_info["last_webhook_status"] = raw_state
                meta_info["last_webhook_timestamp"] = event_time.isoformat()

                changed = False
                if raw_state == "sent":
                    if delivery.delivery_status in {
                        "PENDING",
                        "PROCESSING",
                        "FAILED_RETRYABLE",
                    }:
                        delivery.delivery_status = "ACCEPTED"
                        delivery.accepted_at = delivery.accepted_at or event_time
                        changed = True
                elif raw_state == "delivered":
                    if delivery.delivery_status in {
                        "PENDING",
                        "PROCESSING",
                        "ACCEPTED",
                        "FAILED_RETRYABLE",
                    }:
                        delivery.delivery_status = "DELIVERED"
                        delivery.accepted_at = delivery.accepted_at or event_time
                        delivery.delivered_at = delivery.delivered_at or event_time
                        changed = True
                elif raw_state == "read":
                    if delivery.delivery_status != "READ" and delivery.delivery_status != "FAILED_PERMANENT":
                        delivery.delivery_status = "READ"
                        delivery.accepted_at = delivery.accepted_at or event_time
                        delivery.delivered_at = delivery.delivered_at or event_time
                        delivery.read_at = delivery.read_at or event_time
                        changed = True
                elif raw_state == "failed":
                    if delivery.delivery_status not in _WEBHOOK_TERMINAL_OR_LATER_STATUSES:
                        err_title = "Webhook reported delivery failure."
                        err_code = "WEBHOOK_FAILED"
                        raw_errors = status_obj.get("errors")
                        if isinstance(raw_errors, list) and raw_errors and isinstance(raw_errors[0], dict):
                            first_err = raw_errors[0]
                            if first_err.get("code") is not None:
                                err_code = f"META_{first_err['code']}"
                            raw_title = first_err.get("title") or first_err.get("message")
                            if isinstance(raw_title, str) and raw_title.strip():
                                err_title = raw_title.strip()

                        if delivery.delivery_status != "FAILED_PERMANENT" or delivery.last_error_category != err_code:
                            delivery.delivery_status = "FAILED_PERMANENT"
                            delivery.last_error_category = str(err_code)[:60]
                            delivery.last_error_message = _safe_redact_message(
                                err_title, settings=settings
                            )
                            delivery.failed_at = delivery.failed_at or event_time
                            changed = True

                if changed:
                    delivery.provider_metadata_json = meta_info
                    counts["updated"] += 1
                else:
                    counts["duplicate_or_stale"] += 1

    db.commit()
    return counts


def _run_whatsapp_dispatch_cycle_safe(
    *,
    settings: Settings,
    session_factory: sessionmaker[Session] | None = None,
) -> None:
    """Execute one WhatsApp delivery batch outside caller business transactions."""
    try:
        factory = session_factory or get_session_factory()
        with factory() as db:
            dispatch_pending_whatsapp_deliveries_batch(db, settings=settings)
    except Exception:
        whatsapp_outbox_logger.exception(
            "Non-fatal error while dispatching WhatsApp notification outbox batch."
        )


def trigger_whatsapp_outbox_dispatch_async(
    settings: Settings | None = None,
    *,
    session_factory: sessionmaker[Session] | None = None,
) -> None:
    """Trigger immediate asynchronous WhatsApp delivery strictly AFTER commit."""
    resolved_settings = settings or get_settings()
    if not resolved_settings.WHATSAPP_WORKER_ENABLED or os.getenv("PYTEST_CURRENT_TEST"):
        return
    if session_factory is None and resolved_settings.DATABASE_URL is None:
        return
    worker = Thread(
        target=_run_whatsapp_dispatch_cycle_safe,
        kwargs={
            "settings": resolved_settings,
            "session_factory": session_factory,
        },
        name="smart-kirana-whatsapp-dispatch",
        daemon=True,
    )
    worker.start()


class WhatsappOutboxBackgroundWorker:
    """Lightweight daemon polling worker for retry/backoff WhatsApp delivery tracking."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._stop_event = Event()
        self._lock = Lock()
        self._thread: Thread | None = None

    def start(self) -> None:
        if (
            not self._settings.WHATSAPP_WORKER_ENABLED
            or self._settings.DATABASE_URL is None
        ):
            return
        with self._lock:
            if self._thread is not None and self._thread.is_alive():
                return
            self._stop_event.clear()
            self._thread = Thread(
                target=self._loop,
                name="smart-kirana-whatsapp-outbox-worker",
                daemon=True,
            )
            self._thread.start()

    def stop(self, *, timeout_seconds: float = 2.0) -> None:
        self._stop_event.set()
        with self._lock:
            thread = self._thread
            self._thread = None
        if thread is not None and thread.is_alive():
            thread.join(timeout=timeout_seconds)

    def _loop(self) -> None:
        poll_interval = max(
            0.5, float(self._settings.WHATSAPP_OUTBOX_POLL_INTERVAL_SECONDS)
        )
        while not self._stop_event.wait(poll_interval):
            _run_whatsapp_dispatch_cycle_safe(settings=self._settings)
