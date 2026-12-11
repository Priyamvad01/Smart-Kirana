"""JWT access-token issuance and strict verification service (Phase 16 / ARCH-06)."""

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import secrets
from typing import Literal
import uuid

import jwt
from jwt import ExpiredSignatureError, InvalidTokenError

from app.core.config import ConfigurationError, Settings
from app.core.exceptions import UnauthorizedException
from app.core.logging import get_logger
from app.models.store_auth import User

jwt_logger = get_logger("jwt")

_EPHEMERAL_DEV_SIGNING_KEYS: dict[str, str] = {}
_REQUIRED_ACCESS_CLAIMS: list[str] = [
    "sub",
    "sid",
    "store_id",
    "role",
    "type",
    "iss",
    "aud",
    "jti",
    "iat",
    "nbf",
    "exp",
]


@dataclass(frozen=True, slots=True)
class AccessTokenClaims:
    """Verified, typed claims extracted from a signed Smart Kirana access JWT."""

    user_id: uuid.UUID
    session_id: uuid.UUID
    store_id: uuid.UUID
    role: Literal["CUSTOMER", "SHOPKEEPER"]
    jti: uuid.UUID
    issued_at: datetime
    expires_at: datetime


def resolve_jwt_signing_key(settings: Settings) -> str:
    """Return the configured JWT HMAC secret or an ephemeral CSPRNG key in non-deployed envs.

    Production and staging fail closed when JWT_SECRET_KEY is absent or weak.
    Never returns a hardcoded secret literal.
    """
    if settings.JWT_SECRET_KEY is not None:
        configured = settings.JWT_SECRET_KEY.get_secret_value().strip()
        if configured:
            if settings.ENVIRONMENT in ("staging", "production") and len(configured) < 32:
                raise ConfigurationError(
                    "JWT_SECRET_KEY must be at least 32 characters in staging/production."
                )
            return configured

    if settings.ENVIRONMENT in ("staging", "production"):
        raise ConfigurationError(
            "JWT_SECRET_KEY is required in staging and production environments."
        )

    cache_key = settings.ENVIRONMENT
    if cache_key not in _EPHEMERAL_DEV_SIGNING_KEYS:
        _EPHEMERAL_DEV_SIGNING_KEYS[cache_key] = secrets.token_urlsafe(48)
        jwt_logger.warning(
            "JWT_SECRET_KEY is not set; generated an ephemeral in-memory signing key for %s runtime.",
            settings.ENVIRONMENT,
        )
    return _EPHEMERAL_DEV_SIGNING_KEYS[cache_key]


def create_access_token(
    *,
    user: User,
    store_id: uuid.UUID,
    session_id: uuid.UUID,
    settings: Settings,
    now: datetime | None = None,
) -> tuple[str, int]:
    """Issue a signed short-lived JWT access token bound to user, store, role, and session."""
    issued_at = now or datetime.now(timezone.utc)
    expires_delta = timedelta(minutes=settings.JWT_ACCESS_TOKEN_EXPIRE_MINUTES)
    expires_at = issued_at + expires_delta
    signing_key = resolve_jwt_signing_key(settings)

    payload = {
        "sub": str(user.id),
        "sid": str(session_id),
        "store_id": str(store_id),
        "role": user.role,
        "type": "access",
        "iss": settings.JWT_ISSUER,
        "aud": settings.JWT_AUDIENCE,
        "jti": str(uuid.uuid4()),
        "iat": int(issued_at.timestamp()),
        "nbf": int(issued_at.timestamp()),
        "exp": int(expires_at.timestamp()),
    }
    encoded = jwt.encode(payload, signing_key, algorithm=settings.JWT_ALGORITHM)
    return encoded, int(expires_delta.total_seconds())


def decode_and_verify_access_token(
    raw_token: str,
    *,
    settings: Settings,
) -> AccessTokenClaims:
    """Validate signature, expiry, issuer, audience, token type, and required UUID claims."""
    signing_key = resolve_jwt_signing_key(settings)
    try:
        decoded = jwt.decode(
            raw_token,
            signing_key,
            algorithms=[settings.JWT_ALGORITHM],
            issuer=settings.JWT_ISSUER,
            audience=settings.JWT_AUDIENCE,
            options={
                "require": _REQUIRED_ACCESS_CLAIMS,
                "verify_signature": True,
                "verify_exp": True,
                "verify_nbf": True,
                "verify_iat": True,
                "verify_iss": True,
                "verify_aud": True,
            },
        )
    except ExpiredSignatureError as exc:
        raise UnauthorizedException(
            "Access token has expired.",
            error_code="ACCESS_TOKEN_EXPIRED",
        ) from exc
    except InvalidTokenError as exc:
        raise UnauthorizedException(
            "Invalid or unauthorized access token.",
            error_code="INVALID_ACCESS_TOKEN",
        ) from exc

    if decoded.get("type") != "access":
        raise UnauthorizedException(
            "Invalid token type.",
            error_code="INVALID_ACCESS_TOKEN",
        )

    role_val = decoded.get("role")
    if role_val not in ("CUSTOMER", "SHOPKEEPER"):
        raise UnauthorizedException(
            "Invalid role claim in access token.",
            error_code="INVALID_ACCESS_TOKEN",
        )

    try:
        user_id = uuid.UUID(str(decoded["sub"]))
        session_id = uuid.UUID(str(decoded["sid"]))
        store_id = uuid.UUID(str(decoded["store_id"]))
        jti = uuid.UUID(str(decoded["jti"]))
        issued_at = datetime.fromtimestamp(int(decoded["iat"]), tz=timezone.utc)
        expires_at = datetime.fromtimestamp(int(decoded["exp"]), tz=timezone.utc)
    except (TypeError, ValueError, KeyError) as exc:
        raise UnauthorizedException(
            "Access token contains malformed identity claims.",
            error_code="INVALID_ACCESS_TOKEN",
        ) from exc

    return AccessTokenClaims(
        user_id=user_id,
        session_id=session_id,
        store_id=store_id,
        role=role_val,
        jti=jti,
        issued_at=issued_at,
        expires_at=expires_at,
    )
