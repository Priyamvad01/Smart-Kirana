"""Automated tests for PostgreSQL configuration, SQLAlchemy session lifecycle, and safe error handling."""

from unittest.mock import MagicMock

import pytest

from app.core.config import Settings
from app.core.database import (
    DatabaseConfigurationError,
    DatabaseConnectionError,
    check_database_connection,
    create_db_engine,
    get_db,
    get_session_factory,
    mask_database_url,
    reset_database_state,
)


def test_database_settings_defaults_and_secret_masking() -> None:
    """Verify DATABASE_URL defaults to None and SecretStr masks credentials."""
    default_settings = Settings(_env_file=None)
    assert default_settings.DATABASE_URL is None
    assert default_settings.DB_POOL_SIZE == 5
    assert default_settings.DB_MAX_OVERFLOW == 10
    assert default_settings.DB_POOL_TIMEOUT == 30
    assert default_settings.DB_POOL_RECYCLE == 1800
    assert default_settings.DB_ECHO is False

    empty_url_settings = Settings(_env_file=None, DATABASE_URL="   ")
    assert empty_url_settings.DATABASE_URL is None

    secret_settings = Settings(
        _env_file=None,
        DATABASE_URL="postgresql+psycopg://postgres:my_hidden_pass@localhost:5432/smart_kirana",
    )
    assert "my_hidden_pass" not in repr(secret_settings)
    assert "my_hidden_pass" not in str(secret_settings)


def test_mask_database_url_hides_password() -> None:
    """Verify mask_database_url obscures passwords while preserving host and database."""
    masked = mask_database_url(
        "postgresql+psycopg://app_user:top_secret_pw@127.0.0.1:5432/smart_kirana"
    )
    assert "top_secret_pw" not in masked
    assert "app_user:***@127.0.0.1:5432/smart_kirana" in masked


def test_missing_or_invalid_database_url_raises_configuration_error() -> None:
    """Verify missing or non-PostgreSQL DATABASE_URL raises DatabaseConfigurationError."""
    with pytest.raises(DatabaseConfigurationError):
        create_db_engine(Settings(_env_file=None, DATABASE_URL=None))

    with pytest.raises(DatabaseConfigurationError):
        create_db_engine(
            Settings(_env_file=None, DATABASE_URL="sqlite:///./not_allowed.db")
        )


def test_create_db_engine_configures_sync_psycopg_pool() -> None:
    """Verify synchronous SQLAlchemy engine uses psycopg driver and safe pool settings."""
    settings = Settings(
        _env_file=None,
        DATABASE_URL="postgresql+psycopg://postgres:dummy_pass@127.0.0.1:5432/smart_kirana",
        DB_POOL_SIZE=3,
        DB_MAX_OVERFLOW=6,
        DB_POOL_TIMEOUT=15,
    )
    engine = create_db_engine(settings)
    try:
        assert engine.dialect.name == "postgresql"
        assert engine.dialect.driver == "psycopg"
        assert engine.pool._pre_ping is True
        assert engine.pool.size() == 3
        assert engine.pool._max_overflow == 6
        assert engine.pool._timeout == 15
    finally:
        engine.dispose()


def test_get_db_dependency_closes_on_success_and_rolls_back_on_error(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify get_db yields a session, rolls back on exception, and always closes."""
    reset_database_state()
    mock_session = MagicMock()
    mock_factory = MagicMock(return_value=mock_session)
    monkeypatch.setattr("app.core.database.get_session_factory", lambda: mock_factory)

    gen = get_db()
    yielded = next(gen)
    assert yielded is mock_session
    with pytest.raises(StopIteration):
        next(gen)
    mock_session.rollback.assert_not_called()
    mock_session.close.assert_called_once()

    mock_session_err = MagicMock()
    monkeypatch.setattr(
        "app.core.database.get_session_factory",
        lambda: MagicMock(return_value=mock_session_err),
    )
    gen_err = get_db()
    next(gen_err)
    with pytest.raises(RuntimeError, match="boom"):
        gen_err.throw(RuntimeError("boom"))
    mock_session_err.rollback.assert_called_once()
    mock_session_err.close.assert_called_once()


def test_connection_failure_does_not_expose_credentials() -> None:
    """Verify PostgreSQL connection errors raise DatabaseConnectionError without leaking passwords."""
    sentinel_password = "super_secret_pw_999"
    raw_url = f"postgresql+psycopg://postgres:{sentinel_password}@127.0.0.1:59999/smart_kirana"
    engine = create_db_engine(Settings(_env_file=None, DATABASE_URL=raw_url))
    try:
        with pytest.raises(DatabaseConnectionError) as exc_info:
            check_database_connection(engine=engine, raw_url_for_sanitization=raw_url)
        assert sentinel_password not in str(exc_info.value)
        assert sentinel_password not in repr(exc_info.value)
    finally:
        engine.dispose()


def test_psycopg_uses_pure_python_with_signed_libpq() -> None:
    """Verify psycopg runs in pure-Python mode using the local PostgreSQL libpq library."""
    import psycopg.pq

    assert psycopg.pq.__impl__ == "python"
    assert psycopg.pq.version() >= 190000

