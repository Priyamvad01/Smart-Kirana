"""FastAPI authentication dependencies verifying JWTs, sessions, account status, and store scope."""

from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Literal
import uuid

from fastapi import Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.core.database import get_db
from app.core.exceptions import ForbiddenException, UnauthorizedException
from app.core.logging import get_logger
from app.models.catalog import Customer
from app.models.store_auth import Store, User, UserSession
from app.services.auth import verify_active_actor_for_store
from app.services.jwt_service import AccessTokenClaims, decode_and_verify_access_token

_bearer_scheme = HTTPBearer(auto_error=False)
_deps_logger = get_logger("rbac")


@dataclass(frozen=True, slots=True)
class AuthenticatedActor:
    """Verified runtime actor resolved from JWT claims + active PostgreSQL UserSession."""

    user: User
    store: Store
    session: UserSession
    customer: Customer | None
    claims: AccessTokenClaims

    @property
    def user_id(self) -> uuid.UUID:
        return self.user.id

    @property
    def store_id(self) -> uuid.UUID:
        return self.store.id

    @property
    def session_id(self) -> uuid.UUID:
        return self.session.id

    @property
    def customer_id(self) -> uuid.UUID | None:
        return self.customer.id if self.customer is not None else None

    @property
    def role(self) -> Literal["CUSTOMER", "SHOPKEEPER"]:
        return "SHOPKEEPER" if self.user.role == "SHOPKEEPER" else "CUSTOMER"


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> AuthenticatedActor:
    """Verify Bearer access JWT, active UserSession (unrevoked/unexpired), account status & store scope."""
    if (
        credentials is None
        or credentials.scheme.lower() != "bearer"
        or not credentials.credentials.strip()
    ):
        raise UnauthorizedException(
            "Bearer access token is required.",
            error_code="MISSING_ACCESS_TOKEN",
        )

    claims = decode_and_verify_access_token(
        credentials.credentials.strip(),
        settings=settings,
    )

    session = db.scalar(
        select(UserSession).where(
            UserSession.id == claims.session_id,
            UserSession.user_id == claims.user_id,
            UserSession.store_id == claims.store_id,
        )
    )
    if session is None:
        raise UnauthorizedException(
            "Authentication session was not found.",
            error_code="SESSION_INVALID",
        )

    now = datetime.now(timezone.utc)
    if session.revoked_at is not None:
        raise UnauthorizedException(
            "Session has been revoked. Please log in again.",
            error_code="SESSION_REVOKED",
        )
    if session.expires_at <= now:
        raise UnauthorizedException(
            "Session has expired. Please log in again.",
            error_code="SESSION_EXPIRED",
        )

    store, user, customer = verify_active_actor_for_store(
        db,
        store_id=claims.store_id,
        user_id=claims.user_id,
        expected_role=claims.role,
    )
    return AuthenticatedActor(
        user=user,
        store=store,
        session=session,
        customer=customer,
        claims=claims,
    )


def _assert_allowed_roles(
    actor: AuthenticatedActor,
    allowed_roles: tuple[Literal["CUSTOMER", "SHOPKEEPER"], ...],
    denied_message: str,
) -> None:
    """Enforce consistent RBAC role verification across actor, DB user, and JWT claims."""
    if (
        actor.role not in allowed_roles
        or actor.user.role not in allowed_roles
        or actor.claims.role not in allowed_roles
    ):
        _deps_logger.warning(
            "RBAC denied access actor_role=%s user=%s store=%s required_roles=%s",
            actor.role,
            actor.user_id,
            actor.store_id,
            ",".join(allowed_roles),
        )
        raise ForbiddenException(
            denied_message,
            error_code="INSUFFICIENT_ROLE",
        )


def require_roles(
    *allowed_roles: Literal["CUSTOMER", "SHOPKEEPER"],
) -> Callable[..., AuthenticatedActor]:
    """Build a reusable FastAPI dependency enforcing membership in allowed_roles."""
    if not allowed_roles:
        raise ValueError("require_roles requires at least one allowed role.")

    def _role_dependency(
        actor: AuthenticatedActor = Depends(get_current_user),
    ) -> AuthenticatedActor:
        _assert_allowed_roles(
            actor,
            allowed_roles,
            "You do not have the required role to access this resource.",
        )
        return actor

    return _role_dependency


def require_customer(
    actor: AuthenticatedActor = Depends(get_current_user),
) -> AuthenticatedActor:
    """FastAPI dependency permitting only authenticated, active CUSTOMER accounts."""
    _assert_allowed_roles(
        actor,
        ("CUSTOMER",),
        "Customer role access is required.",
    )
    if (
        actor.customer is None
        or actor.customer.is_walkin_cash_generic
        or not actor.customer.is_active
        or actor.customer.store_id != actor.store_id
        or actor.customer.user_id != actor.user_id
    ):
        raise ForbiddenException(
            "Customer account is inactive or unauthorized.",
            error_code="ACCOUNT_INACTIVE",
        )
    return actor


def require_shopkeeper(
    actor: AuthenticatedActor = Depends(get_current_user),
) -> AuthenticatedActor:
    """FastAPI dependency permitting only authenticated, active SHOPKEEPER accounts."""
    _assert_allowed_roles(
        actor,
        ("SHOPKEEPER",),
        "Shopkeeper role access is required.",
    )
    return actor
