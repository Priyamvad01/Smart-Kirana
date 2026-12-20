"""Transactional Notification Outbox dispatcher & lightweight background worker (Phase 61)."""

from datetime import UTC, datetime, timedelta
import os
from threading import Event, Lock, Thread
import uuid

from sqlalchemy import or_, select
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings, get_settings
from app.core.database import get_session_factory
from app.core.logging import get_logger
from app.models.notification import FcmDeviceToken, Notification, NotificationOutbox
from app.models.store_auth import User
from app.schemas.fcm import mask_fcm_token
from app.services.fcm_sender import (
    FcmMessagePayload,
    FcmSenderProtocol,
    GoogleFcmHttpV1Sender,
)
from app.services.fcm_tokens import deactivate_invalid_fcm_tokens
from app.services.rbac import apply_store_scope
from app.services.whatsapp_outbox import trigger_whatsapp_outbox_dispatch_async

fcm_outbox_logger = get_logger("fcm_outbox")

_DISPATCH_ALLOWED_EVENT_TYPES = frozenset(
    {"NEW_ORDER", "INVOICE_GENERATED", "PAYMENT_RECORDED"}
)


def _compute_next_retry_at(
    *,
    retry_count: int,
    base_delay_seconds: int,
    now_utc: datetime,
) -> datetime:
    delay_seconds = min(3600, max(1, base_delay_seconds) * (2 ** max(0, retry_count - 1)))
    return now_utc + timedelta(seconds=delay_seconds)


def build_safe_fcm_push_payload(
    *,
    token_value: str,
    notification: Notification,
    outbox_entry: NotificationOutbox,
    preferred_language: str,
) -> FcmMessagePayload:
    """Construct localized title/body and safe string data payload excluding sensitive fields."""
    use_hi = preferred_language == "hi"
    title = notification.title_hi if use_hi else notification.title_en
    body = notification.body_hi if use_hi else notification.body_en

    raw_json = outbox_entry.payload_json or {}
    safe_data: dict[str, str] = {
        "event_type": str(outbox_entry.event_type),
        "notification_id": str(notification.id),
        "store_id": str(notification.store_id),
        "reference_type": str(notification.reference_type),
        "reference_id": str(notification.reference_id),
    }
    for allowed_key in (
        "order_id",
        "order_number",
        "invoice_id",
        "invoice_number",
        "payment_id",
        "payment_mode",
        "amount",
    ):
        val = raw_json.get(allowed_key)
        if val is not None:
            safe_data[allowed_key] = str(val)

    return FcmMessagePayload(
        fcm_token=token_value,
        title=title,
        body=body,
        data=safe_data,
    )


def dispatch_pending_outbox_batch(
    db: Session,
    *,
    settings: Settings,
    sender: FcmSenderProtocol | None = None,
    batch_size: int = 20,
    now_utc: datetime | None = None,
) -> dict[str, int]:
    """Claim due PENDING/FAILED outbox rows with SKIP LOCKED and deliver FCM notifications safely."""
    resolved_sender: FcmSenderProtocol = sender or GoogleFcmHttpV1Sender(settings)
    current_time = now_utc or datetime.now(UTC)

    outbox_rows = list(
        db.scalars(
            select(NotificationOutbox)
            .where(
                NotificationOutbox.delivery_status.in_(("PENDING", "FAILED")),
                or_(
                    NotificationOutbox.next_retry_at.is_(None),
                    NotificationOutbox.next_retry_at <= current_time,
                ),
            )
            .order_by(NotificationOutbox.created_at.asc(), NotificationOutbox.id.asc())
            .limit(batch_size)
            .with_for_update(skip_locked=True)
        )
    )

    stats = {
        "processed": 0,
        "sent_live": 0,
        "sent_mock": 0,
        "retried": 0,
        "failed_permanent": 0,
        "tokens_deactivated": 0,
    }
    if not outbox_rows:
        return stats

    for entry in outbox_rows:
        stats["processed"] += 1
        if entry.event_type not in _DISPATCH_ALLOWED_EVENT_TYPES:
            entry.delivery_status = "FAILED_PERMANENT"
            entry.last_error = "UNSUPPORTED_EVENT_TYPE"
            stats["failed_permanent"] += 1
            continue

        notification = db.scalar(
            apply_store_scope(
                select(Notification), Notification, store_id=entry.store_id
            ).where(Notification.id == entry.notification_id)
        )
        if notification is None:
            entry.delivery_status = "FAILED_PERMANENT"
            entry.last_error = "NOTIFICATION_MISSING"
            stats["failed_permanent"] += 1
            continue

        recipient = db.scalar(
            apply_store_scope(select(User), User, store_id=entry.store_id).where(
                User.id == notification.recipient_user_id,
                User.is_active.is_(True),
            )
        )
        if recipient is None:
            entry.delivery_status = "FAILED_PERMANENT"
            entry.last_error = "RECIPIENT_INACTIVE"
            stats["failed_permanent"] += 1
            continue

        active_tokens = list(
            db.scalars(
                apply_store_scope(
                    select(FcmDeviceToken), FcmDeviceToken, store_id=entry.store_id
                ).where(
                    FcmDeviceToken.user_id == recipient.id,
                    FcmDeviceToken.is_active.is_(True),
                )
            )
        )

        if not active_tokens:
            entry.delivery_status = "FAILED_PERMANENT"
            entry.last_error = "NO_ACTIVE_DEVICE_TOKENS"
            stats["failed_permanent"] += 1
            fcm_outbox_logger.info(
                "Skipped push dispatch outbox_id=%s store=%s recipient=%s reason=NO_ACTIVE_DEVICE_TOKENS",
                entry.id,
                entry.store_id,
                recipient.id,
            )
            continue

        preferred_lang = "hi" if recipient.preferred_language == "hi" else "en"
        any_sent = False
        any_mock = False
        any_transient = False
        invalid_token_ids: list[uuid.UUID] = []
        last_error_text: str | None = None

        for token_row in active_tokens:
            msg_payload = build_safe_fcm_push_payload(
                token_value=token_row.fcm_token,
                notification=notification,
                outbox_entry=entry,
                preferred_language=preferred_lang,
            )
            result = resolved_sender.send(msg_payload)
            if result.outcome == "SENT":
                any_sent = True
                if result.delivery_mode == "mock":
                    any_mock = True
            elif result.outcome == "INVALID_TOKEN":
                invalid_token_ids.append(token_row.id)
                last_error_text = f"{result.error_code or 'INVALID_TOKEN'}"
                fcm_outbox_logger.info(
                    "Deactivating invalid FCM token token_id=%s store=%s suffix=%s",
                    token_row.id,
                    entry.store_id,
                    mask_fcm_token(token_row.fcm_token),
                )
            elif result.outcome == "TRANSIENT_FAILURE":
                any_transient = True
                last_error_text = (
                    f"{result.error_code or 'TRANSIENT_FAILURE'}: {result.error_message or ''}"
                )[:300]
            else:
                last_error_text = (
                    f"{result.error_code or 'PERMANENT_FAILURE'}: {result.error_message or ''}"
                )[:300]

        if invalid_token_ids:
            stats["tokens_deactivated"] += deactivate_invalid_fcm_tokens(
                db, store_id=entry.store_id, token_ids=invalid_token_ids
            )

        if any_sent:
            entry.delivery_status = "SENT"
            entry.sent_at = current_time
            entry.last_error = "MOCK_DELIVERED" if any_mock else None
            if any_mock:
                stats["sent_mock"] += 1
            else:
                stats["sent_live"] += 1
        elif any_transient:
            entry.retry_count += 1
            entry.last_error = last_error_text
            if entry.retry_count >= settings.FCM_MAX_RETRY_COUNT:
                entry.delivery_status = "FAILED_PERMANENT"
                stats["failed_permanent"] += 1
            else:
                entry.delivery_status = "FAILED"
                entry.next_retry_at = _compute_next_retry_at(
                    retry_count=entry.retry_count,
                    base_delay_seconds=settings.FCM_BASE_RETRY_DELAY_SECONDS,
                    now_utc=current_time,
                )
                stats["retried"] += 1
        else:
            entry.delivery_status = "FAILED_PERMANENT"
            entry.last_error = last_error_text or "DELIVERY_FAILED_PERMANENT"
            stats["failed_permanent"] += 1

    db.commit()
    return stats


def _run_dispatch_cycle_safe(
    *,
    settings: Settings,
    session_factory: sessionmaker[Session] | None = None,
) -> None:
    """Execute one outbox dispatch pass outside caller business transactions."""
    try:
        factory = session_factory or get_session_factory()
        with factory() as db:
            dispatch_pending_outbox_batch(db, settings=settings)
    except Exception:
        fcm_outbox_logger.exception(
            "Non-fatal error while dispatching notification outbox batch."
        )


def trigger_outbox_dispatch_async(
    settings: Settings | None = None,
    *,
    session_factory: sessionmaker[Session] | None = None,
) -> None:
    """Trigger immediate asynchronous FCM & WhatsApp delivery strictly AFTER commit."""
    resolved_settings = settings or get_settings()
    trigger_whatsapp_outbox_dispatch_async(
        resolved_settings,
        session_factory=session_factory,
    )
    if not resolved_settings.FCM_WORKER_ENABLED or os.getenv("PYTEST_CURRENT_TEST"):
        return
    if session_factory is None and resolved_settings.DATABASE_URL is None:
        return
    worker = Thread(
        target=_run_dispatch_cycle_safe,
        kwargs={
            "settings": resolved_settings,
            "session_factory": session_factory,
        },
        name="smart-kirana-fcm-dispatch",
        daemon=True,
    )
    worker.start()


class FcmOutboxBackgroundWorker:
    """Lightweight daemon polling worker for retry/backoff notification outbox entries."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._stop_event = Event()
        self._lock = Lock()
        self._thread: Thread | None = None

    def start(self) -> None:
        if not self._settings.FCM_WORKER_ENABLED or self._settings.DATABASE_URL is None:
            return
        with self._lock:
            if self._thread is not None and self._thread.is_alive():
                return
            self._stop_event.clear()
            self._thread = Thread(
                target=self._loop,
                name="smart-kirana-fcm-outbox-worker",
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
        poll_interval = max(0.5, float(self._settings.FCM_OUTBOX_POLL_INTERVAL_SECONDS))
        while not self._stop_event.wait(poll_interval):
            _run_dispatch_cycle_safe(settings=self._settings)
