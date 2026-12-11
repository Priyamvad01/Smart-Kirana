"""Q-01 OTP delivery service abstraction (WhatsApp primary, SMS fallback, local mock dev)."""

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Literal, Protocol
import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings, collect_configured_secrets, redact_sensitive_text
from app.core.exceptions import (
    AppException,
    BadRequestException,
    BusinessRuleException,
    RateLimitException,
)
from app.core.logging import get_logger
from app.models.store_auth import OtpVerification
from app.utils.phone import mask_mobile_number
from app.utils.security import generate_otp_code, hash_otp_code, verify_otp_code

otp_logger = get_logger("otp")

DeliveryChannelLiteral = Literal["WHATSAPP", "SMS", "MOCK"]
DeliveryStatusLiteral = Literal["SENT", "FALLBACK_SENT"]


@dataclass(frozen=True, slots=True)
class OtpDeliveryResult:
    """Metadata describing how an OTP dispatch succeeded (never holds raw OTP)."""

    channel_used: DeliveryChannelLiteral
    delivery_status: DeliveryStatusLiteral


class OtpTransport(Protocol):
    """Protocol for pluggable WhatsApp or SMS OTP delivery transports."""

    def send_otp(self, *, mobile_number: str, otp_code: str, purpose: str) -> None:
        """Deliver an OTP to the destination mobile number or raise on failure."""


class UnconfiguredLiveOtpTransport:
    """Safe placeholder transport when ARCH-02 production vendor integration is not wired yet."""

    def __init__(self, channel_name: str) -> None:
        self.channel_name = channel_name

    def send_otp(self, *, mobile_number: str, otp_code: str, purpose: str) -> None:
        raise RuntimeError(
            f"Live {self.channel_name} OTP transport is not integrated yet (pending ARCH-02 vendor approval)."
        )


class OtpDeliveryUnavailableException(AppException):
    """Raised when live OTP delivery fails across all configured channels (503)."""

    default_status_code = 503
    default_error_code = "OTP_DELIVERY_UNAVAILABLE"
    default_message = (
        "Unable to deliver verification OTP at the moment. Please try again later."
    )


class OtpDeliveryService:
    """Dispatches OTPs per approved Q-01 channel policy without exposing OTP codes or secrets."""

    def __init__(
        self,
        *,
        settings: Settings,
        whatsapp_transport: OtpTransport | None = None,
        sms_transport: OtpTransport | None = None,
    ) -> None:
        self._settings = settings
        self._whatsapp_transport = whatsapp_transport or UnconfiguredLiveOtpTransport(
            "WhatsApp"
        )
        self._sms_transport = sms_transport or UnconfiguredLiveOtpTransport("SMS")

    def dispatch_otp(
        self,
        *,
        mobile_number: str,
        otp_code: str,
        purpose: str,
    ) -> OtpDeliveryResult:
        """Dispatch OTP using mock mode in dev/testing or WhatsApp->SMS fallback in live mode."""
        masked = mask_mobile_number(mobile_number)

        if self._settings.OTP_DELIVERY_MODE == "mock":
            # Mock mode records dispatch metadata cleanly without logging or returning plaintext OTPs.
            otp_logger.info(
                "Mock OTP dispatched via MOCK channel for %s (purpose=%s)",
                masked,
                purpose,
            )
            return OtpDeliveryResult(channel_used="MOCK", delivery_status="SENT")

        secrets = collect_configured_secrets(self._settings)
        primary = self._settings.OTP_PRIMARY_CHANNEL
        fallback = self._settings.OTP_FALLBACK_CHANNEL

        primary_transport = (
            self._whatsapp_transport if primary == "whatsapp" else self._sms_transport
        )
        primary_label: DeliveryChannelLiteral = (
            "WHATSAPP" if primary == "whatsapp" else "SMS"
        )

        try:
            primary_transport.send_otp(
                mobile_number=mobile_number,
                otp_code=otp_code,
                purpose=purpose,
            )
            otp_logger.info(
                "OTP dispatched via primary %s channel for %s (purpose=%s)",
                primary_label,
                masked,
                purpose,
            )
            return OtpDeliveryResult(channel_used=primary_label, delivery_status="SENT")
        except Exception as primary_exc:
            safe_primary_err = redact_sensitive_text(
                str(primary_exc), (*secrets, otp_code)
            )
            otp_logger.warning(
                "Primary %s OTP delivery failed for %s: %s",
                primary_label,
                masked,
                safe_primary_err,
            )

        if fallback == "sms" and primary != "sms":
            try:
                self._sms_transport.send_otp(
                    mobile_number=mobile_number,
                    otp_code=otp_code,
                    purpose=purpose,
                )
                otp_logger.info(
                    "OTP delivered via SMS fallback channel for %s (purpose=%s)",
                    masked,
                    purpose,
                )
                return OtpDeliveryResult(
                    channel_used="SMS", delivery_status="FALLBACK_SENT"
                )
            except Exception as fallback_exc:
                safe_fallback_err = redact_sensitive_text(
                    str(fallback_exc), (*secrets, otp_code)
                )
                otp_logger.error(
                    "Fallback SMS OTP delivery failed for %s: %s",
                    masked,
                    safe_fallback_err,
                )
                raise OtpDeliveryUnavailableException(
                    internal_detail=f"Primary {primary_label} and SMS fallback failed: {safe_fallback_err}",
                ) from fallback_exc

        raise OtpDeliveryUnavailableException(
            internal_detail=f"Primary {primary_label} failed with no active fallback.",
        )


def create_and_dispatch_otp(
    db: Session,
    *,
    store_id: uuid.UUID,
    mobile_number: str,
    purpose: str,
    settings: Settings,
    otp_service: OtpDeliveryService,
) -> tuple[str, OtpDeliveryResult, int]:
    """Generate, hash, dispatch (Q-01), supersede prior active OTPs, and persist a new OTP row."""
    now = datetime.now(timezone.utc)
    otp_code = generate_otp_code(6)
    otp_hash = hash_otp_code(otp_code)
    delivery = otp_service.dispatch_otp(
        mobile_number=mobile_number,
        otp_code=otp_code,
        purpose=purpose,
    )

    prior_active_otps = db.scalars(
        select(OtpVerification).where(
            OtpVerification.store_id == store_id,
            OtpVerification.mobile_number == mobile_number,
            OtpVerification.purpose == purpose,
            OtpVerification.verified_at.is_(None),
            OtpVerification.expires_at > now,
        )
    )
    for prior_otp in prior_active_otps:
        prior_otp.expires_at = now

    expires_delta = timedelta(minutes=settings.OTP_EXPIRE_MINUTES)
    db.add(
        OtpVerification(
            store_id=store_id,
            mobile_number=mobile_number,
            purpose=purpose,
            otp_hash=otp_hash,
            delivery_channel_used=delivery.channel_used,
            delivery_status=delivery.delivery_status,
            attempt_count=0,
            max_attempts=settings.OTP_MAX_ATTEMPTS,
            expires_at=now + expires_delta,
        )
    )
    return otp_code, delivery, int(expires_delta.total_seconds())


def lock_latest_otp_row(
    db: Session,
    *,
    store_id: uuid.UUID,
    mobile_number: str,
    purpose: str,
) -> OtpVerification | None:
    """Acquire a FOR UPDATE lock on the latest OTP verification row for a store + mobile."""
    return db.scalar(
        select(OtpVerification)
        .where(
            OtpVerification.store_id == store_id,
            OtpVerification.mobile_number == mobile_number,
            OtpVerification.purpose == purpose,
        )
        .order_by(OtpVerification.created_at.desc())
        .limit(1)
        .with_for_update()
    )


def verify_locked_otp_row(
    db: Session,
    *,
    otp_row: OtpVerification | None,
    submitted_otp: str,
) -> OtpVerification:
    """Validate a locked OTP row for existence, reuse, expiry, attempts, and code match."""
    if otp_row is None:
        raise BadRequestException(
            "No active verification OTP found. Please request an OTP first.",
            error_code="OTP_NOT_FOUND",
        )

    now = datetime.now(timezone.utc)
    if otp_row.verified_at is not None:
        raise BusinessRuleException(
            "This OTP has already been used. Please request a new OTP.",
            error_code="OTP_ALREADY_USED",
        )
    if otp_row.expires_at <= now:
        raise BusinessRuleException(
            "OTP has expired. Please request a new OTP.",
            error_code="OTP_EXPIRED",
        )
    if otp_row.attempt_count >= otp_row.max_attempts:
        raise RateLimitException(
            "Maximum OTP verification attempts exceeded. Please request a new OTP.",
            error_code="OTP_MAX_ATTEMPTS_EXCEEDED",
        )

    if not verify_otp_code(submitted_otp, otp_row.otp_hash):
        otp_row.attempt_count += 1
        attempts_remaining = otp_row.max_attempts - otp_row.attempt_count
        # Commit failed attempt count before raising so request rollback never resets attempt_count.
        db.commit()
        if attempts_remaining <= 0:
            raise RateLimitException(
                "Maximum OTP verification attempts exceeded. Please request a new OTP.",
                error_code="OTP_MAX_ATTEMPTS_EXCEEDED",
            )
        raise BadRequestException(
            "Invalid verification OTP.",
            error_code="INVALID_OTP",
            details={"attempts_remaining": attempts_remaining},
        )

    otp_row.verified_at = now
    return otp_row
