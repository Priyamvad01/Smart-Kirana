"""Synchronous SQLAlchemy database engine, session factory, and FastAPI dependency."""

from collections.abc import Generator
import ctypes.util
from functools import lru_cache
import os
from pathlib import Path
import re
import sys

from sqlalchemy import Engine, create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import ArgumentError, SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings, get_settings, redact_sensitive_text

_WINDOWS_PG19_BIN = Path(r"C:\Program Files\PostgreSQL\19\bin")


def ensure_windows_libpq_available() -> str | None:
    """Ensure the current process can locate PostgreSQL's signed libpq.dll on Windows."""
    if sys.platform != "win32":
        return None

    existing = ctypes.util.find_library("libpq.dll")
    if existing:
        resolved = Path(existing).resolve()
        if hasattr(os, "add_dll_directory") and resolved.parent.is_dir():
            os.add_dll_directory(str(resolved.parent))
        return str(resolved)

    candidate = _WINDOWS_PG19_BIN / "libpq.dll"
    if candidate.is_file():
        bin_dir = str(_WINDOWS_PG19_BIN)
        current_path = os.environ.get("PATH", "")
        if bin_dir.lower() not in current_path.lower():
            os.environ["PATH"] = f"{bin_dir}{os.pathsep}{current_path}" if current_path else bin_dir
        if hasattr(os, "add_dll_directory"):
            os.add_dll_directory(bin_dir)
        return str(candidate)

    return None


ensure_windows_libpq_available()


class DatabaseConfigurationError(RuntimeError):
    """Raised when required database configuration is missing or invalid."""


class DatabaseConnectionError(RuntimeError):
    """Raised when a PostgreSQL connectivity check fails without exposing secrets."""


def mask_database_url(raw_url: str) -> str:
    """Return a safe representation of a database URL with any password masked."""
    try:
        parsed = make_url(raw_url)
        return parsed.render_as_string(hide_password=True)
    except ArgumentError:
        return redact_sensitive_text(raw_url)


def _sanitize_exception_message(exc: Exception, raw_url: str | None = None) -> str:
    """Strip any password or raw DSN credentials from an exception string."""
    message = str(exc)
    secrets: list[str] = []
    if raw_url:
        try:
            password = make_url(raw_url).password
            if password:
                secrets.append(password)
        except ArgumentError:
            pass
        message = message.replace(raw_url, mask_database_url(raw_url))
    return redact_sensitive_text(message, secrets)


def create_db_engine(settings: Settings | None = None) -> Engine:
    """Create a synchronous SQLAlchemy engine configured for PostgreSQL + psycopg."""
    ensure_windows_libpq_available()
    cfg = settings or get_settings()
    if cfg.DATABASE_URL is None:
        raise DatabaseConfigurationError(
            "DATABASE_URL is not configured. Set DATABASE_URL in backend/.env."
        )

    raw_url = cfg.DATABASE_URL.get_secret_value()
    try:
        parsed = make_url(raw_url)
    except ArgumentError as exc:
        raise DatabaseConfigurationError(
            "DATABASE_URL is malformed and could not be parsed."
        ) from exc

    if not parsed.drivername.startswith("postgresql"):
        raise DatabaseConfigurationError(
            "DATABASE_URL must target PostgreSQL (e.g., postgresql+psycopg://...)."
        )

    return create_engine(
        raw_url,
        pool_pre_ping=True,
        pool_size=cfg.DB_POOL_SIZE,
        max_overflow=cfg.DB_MAX_OVERFLOW,
        pool_timeout=cfg.DB_POOL_TIMEOUT,
        pool_recycle=cfg.DB_POOL_RECYCLE,
        echo=cfg.DB_ECHO,
    )


@lru_cache
def get_engine() -> Engine:
    """Return the cached synchronous SQLAlchemy engine."""
    return create_db_engine(get_settings())


@lru_cache
def get_session_factory() -> sessionmaker[Session]:
    """Return the cached SQLAlchemy sessionmaker bound to the engine."""
    return sessionmaker(
        bind=get_engine(),
        class_=Session,
        autocommit=False,
        autoflush=False,
        expire_on_commit=False,
    )


def reset_database_state() -> None:
    """Dispose any cached engine and clear cached factories (mainly for tests/shutdown)."""
    if get_engine.cache_info().currsize > 0:
        get_engine().dispose()
    get_session_factory.cache_clear()
    get_engine.cache_clear()


def get_db() -> Generator[Session, None, None]:
    """FastAPI dependency yielding a synchronous database session with safe cleanup."""
    session_factory = get_session_factory()
    db = session_factory()
    try:
        yield db
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


def check_database_connection(
    engine: Engine | None = None,
    raw_url_for_sanitization: str | None = None,
) -> bool:
    """Execute `SELECT 1` against PostgreSQL and raise a safe error on failure."""
    target_engine = engine or get_engine()
    try:
        with target_engine.connect() as connection:
            result = connection.execute(text("SELECT 1")).scalar_one()
            return result == 1
    except SQLAlchemyError as exc:
        safe_detail = _sanitize_exception_message(exc, raw_url_for_sanitization)
        raise DatabaseConnectionError(
            f"PostgreSQL connectivity check failed: {safe_detail}"
        ) from exc
