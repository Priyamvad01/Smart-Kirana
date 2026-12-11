"""Alembic migration environment for Smart Kirana (sync SQLAlchemy 2.x + PostgreSQL)."""

from logging.config import fileConfig

from alembic import context
from sqlalchemy import create_engine, pool
from sqlalchemy.engine import Connection, make_url
from sqlalchemy.exc import ArgumentError

# Import all 24 ORM models via Base registry package so metadata is complete.
from app.core.config import Settings
from app.core.database import (
    DatabaseConfigurationError,
    ensure_windows_libpq_available,
)
from app.models import Base

config = context.config

if config.config_file_name is not None:
    fileConfig(config.config_file_name, disable_existing_loggers=False)

target_metadata = Base.metadata


def _resolve_database_url() -> str:
    """Resolve and validate the PostgreSQL URL without storing or logging secrets."""
    raw_url: str | None = config.attributes.get("database_url")

    if not raw_url:
        ini_url = (config.get_main_option("sqlalchemy.url") or "").strip()
        if ini_url:
            raw_url = ini_url

    if not raw_url:
        settings = Settings()
        if settings.DATABASE_URL is not None:
            raw_url = settings.DATABASE_URL.get_secret_value()

    if not raw_url:
        raise DatabaseConfigurationError(
            "DATABASE_URL is not configured. Set DATABASE_URL in backend/.env."
        )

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

    return raw_url


def run_migrations_offline() -> None:
    """Run migrations in 'offline' mode without a live database connection."""
    url = _resolve_database_url()
    context.configure(
        url=url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        compare_type=True,
        compare_server_default=True,
    )

    with context.begin_transaction():
        context.run_migrations()


def _configure_and_run_migrations(connection: Connection) -> None:
    """Configure Alembic context on an active connection and execute migrations."""
    context.configure(
        connection=connection,
        target_metadata=target_metadata,
        compare_type=True,
        compare_server_default=True,
    )

    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    """Run migrations in 'online' mode using synchronous SQLAlchemy + psycopg."""
    ensure_windows_libpq_available()

    external_connection: Connection | None = config.attributes.get("connection")
    if external_connection is not None:
        _configure_and_run_migrations(external_connection)
        return

    connectable = create_engine(
        _resolve_database_url(),
        poolclass=pool.NullPool,
    )

    try:
        with connectable.connect() as connection:
            _configure_and_run_migrations(connection)
    finally:
        connectable.dispose()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
