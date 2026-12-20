"""Live PostgreSQL 19 migration, extension, sequence, trigger, and isolation tests."""

from contextlib import contextmanager
from collections.abc import Iterator
from pathlib import Path
import uuid

from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.config import Config
from alembic.runtime.migration import MigrationContext
import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine, make_url
from sqlalchemy.exc import DBAPIError

from app.core.config import Settings
from app.core.database import (
    DatabaseConfigurationError,
    ensure_windows_libpq_available,
    get_engine,
)
from app.models import Base

BACKEND_DIR = Path(__file__).resolve().parents[1]
ALEMBIC_INI_PATH = BACKEND_DIR / "alembic.ini"

EXPECTED_DOMAIN_TABLES: set[str] = {
    "stores",
    "users",
    "user_sessions",
    "admin_invitation_codes",
    "otp_verifications",
    "customers",
    "categories",
    "products",
    "shopping_lists",
    "shopping_list_items",
    "orders",
    "order_items",
    "ocr_sessions",
    "invoices",
    "invoice_items",
    "invoice_adjustments",
    "invoice_adjustment_audit_logs",
    "payments",
    "razorpay_refunds",
    "razorpay_disputes",
    "razorpay_webhook_events",
    "gateway_expenses",
    "udhaar_ledger_entries",
    "fcm_device_tokens",
    "notifications",
    "notification_outbox",
    "whatsapp_notification_deliveries",
    "whatsapp_share_logs",
}

EXPECTED_SEQUENCES: set[str] = {
    "seq_order_number",
    "seq_invoice_number",
    "seq_adjustment_number",
}

EXPECTED_TRIGGERS: dict[str, str] = {
    "trg_invoices_append_only": "invoices",
    "trg_invoice_items_append_only": "invoice_items",
    "trg_invoice_adjustments_append_only": "invoice_adjustments",
    "trg_invoice_adjustment_audit_logs_append_only": "invoice_adjustment_audit_logs",
    "trg_udhaar_ledger_entries_append_only": "udhaar_ledger_entries",
    "trg_shopping_lists_reject_generic_walkin": "shopping_lists",
    "trg_orders_reject_generic_walkin": "orders",
    "trg_invoices_validate_generic_walkin": "invoices",
    "trg_invoice_adjustments_validate_generic_walkin": "invoice_adjustments",
    "trg_udhaar_ledger_entries_reject_generic_walkin": "udhaar_ledger_entries",
    "trg_payments_enforce_generic_walkin_cash_only": "payments",
}


def _make_alembic_config(database_url: str | None = None) -> Config:
    """Build an Alembic Config without writing database credentials into ini options."""
    cfg = Config(str(ALEMBIC_INI_PATH))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    if database_url is not None:
        cfg.attributes["database_url"] = database_url
    return cfg


@contextmanager
def _disposable_database() -> Iterator[tuple[str, Engine]]:
    """Create and tear down an isolated disposable PostgreSQL database for downgrade/upgrade tests."""
    ensure_windows_libpq_available()
    settings = Settings()
    if settings.DATABASE_URL is None:
        pytest.fail("DATABASE_URL must be configured in backend/.env for migration tests.")

    base_url = make_url(settings.DATABASE_URL.get_secret_value())
    temp_db_name = f"smart_kirana_mig_test_{uuid.uuid4().hex[:8]}"
    admin_url = base_url.set(database="postgres")
    temp_url = base_url.set(database=temp_db_name)

    admin_engine = create_engine(
        admin_url, isolation_level="AUTOCOMMIT", pool_pre_ping=True
    )
    temp_engine: Engine | None = None
    try:
        with admin_engine.connect() as conn:
            conn.execute(text(f'CREATE DATABASE "{temp_db_name}"'))
        temp_engine = create_engine(temp_url, pool_pre_ping=True)
        yield temp_url.render_as_string(hide_password=False), temp_engine
    finally:
        if temp_engine is not None:
            temp_engine.dispose()
        with admin_engine.connect() as conn:
            conn.execute(
                text(
                    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity "
                    "WHERE datname = :db_name AND pid <> pg_backend_pid()"
                ),
                {"db_name": temp_db_name},
            )
            conn.execute(text(f'DROP DATABASE IF EXISTS "{temp_db_name}"'))
        admin_engine.dispose()


def _assert_schema_objects_present(engine: Engine) -> None:
    """Assert all 24 tables, uuidv7 defaults, pg_trgm GIN indexes, sequences, and triggers exist."""
    with engine.connect() as conn:
        tables = set(
            conn.execute(
                text(
                    "SELECT tablename FROM pg_tables "
                    "WHERE schemaname = 'public' AND tablename <> 'alembic_version'"
                )
            ).scalars()
        )
        assert len(tables) == 28
        assert tables == EXPECTED_DOMAIN_TABLES
        assert "store_counters" not in tables

        # Verify pg_trgm extension and GIN trigram indexes on products
        ext_names = set(
            conn.execute(text("SELECT extname FROM pg_extension")).scalars()
        )
        assert "pg_trgm" in ext_names

        gin_rows = conn.execute(
            text(
                "SELECT indexname, indexdef FROM pg_indexes "
                "WHERE schemaname = 'public' AND tablename = 'products' "
                "AND indexname IN ('ix_products_name_en_trgm', 'ix_products_name_hi_trgm')"
            )
        ).all()
        assert len(gin_rows) == 2
        for _, indexdef in gin_rows:
            assert "USING gin" in indexdef
            assert "gin_trgm_ops" in indexdef

        # Verify DB-02 sequences exist
        sequences = set(
            conn.execute(
                text("SELECT sequencename FROM pg_sequences WHERE schemaname = 'public'")
            ).scalars()
        )
        assert EXPECTED_SEQUENCES.issubset(sequences)

        # Verify DB-03 non-internal triggers exist on expected tables
        trigger_rows = dict(
            conn.execute(
                text(
                    "SELECT t.tgname, c.relname "
                    "FROM pg_trigger t "
                    "JOIN pg_class c ON c.oid = t.tgrelid "
                    "JOIN pg_namespace n ON n.oid = c.relnamespace "
                    "WHERE n.nspname = 'public' AND NOT t.tgisinternal"
                )
            ).all()
        )
        for trg_name, expected_table in EXPECTED_TRIGGERS.items():
            assert trigger_rows.get(trg_name) == expected_table

        # Verify DB-01 PostgreSQL native uuidv7() default on all 24 tables
        pk_defaults = dict(
            conn.execute(
                text(
                    "SELECT table_name, column_default "
                    "FROM information_schema.columns "
                    "WHERE table_schema = 'public' AND column_name = 'id' "
                    "AND table_name <> 'alembic_version'"
                )
            ).all()
        )
        assert set(pk_defaults.keys()) == EXPECTED_DOMAIN_TABLES
        for tbl_name, default_expr in pk_defaults.items():
            assert default_expr is not None and "uuidv7()" in default_expr, (
                f"{tbl_name}.id missing uuidv7() default: {default_expr}"
            )

        generated_uuid, extracted_ver = conn.execute(
            text("SELECT u, uuid_extract_version(u) FROM uuidv7() AS u")
        ).one()
        assert isinstance(generated_uuid, uuid.UUID)
        assert extracted_ver == 7

        # Verify Alembic metadata matches live database schema (zero drift)
        mc = MigrationContext.configure(
            conn, opts={"compare_type": True, "compare_server_default": True}
        )
        diff = compare_metadata(mc, Base.metadata)
        assert diff == []


def _get_pg_trgm_state(engine: Engine) -> tuple[bool, str | None]:
    """Return whether pg_trgm is installed and its PostgreSQL extension description comment."""
    with engine.connect() as conn:
        row = conn.execute(
            text(
                "SELECT TRUE, obj_description(e.oid, 'pg_extension') "
                "FROM pg_extension e WHERE e.extname = 'pg_trgm'"
            )
        ).first()
        if row is None:
            return False, None
        return bool(row[0]), row[1]


def _assert_downgraded_cleanly(
    engine: Engine,
    *,
    expect_pg_trgm_present: bool,
    expected_pg_trgm_comment: str | None = None,
) -> None:
    """Assert tables, sequences, and triggers were removed while respecting pg_trgm ownership."""
    with engine.connect() as conn:
        remaining_tables = set(
            conn.execute(
                text(
                    "SELECT tablename FROM pg_tables "
                    "WHERE schemaname = 'public' AND tablename <> 'alembic_version'"
                )
            ).scalars()
        )
        assert remaining_tables == set()

        remaining_sequences = set(
            conn.execute(
                text("SELECT sequencename FROM pg_sequences WHERE schemaname = 'public'")
            ).scalars()
        )
        assert remaining_sequences.isdisjoint(EXPECTED_SEQUENCES)

        remaining_triggers = conn.execute(
            text(
                "SELECT COUNT(*) FROM pg_trigger t "
                "JOIN pg_class c ON c.oid = t.tgrelid "
                "JOIN pg_namespace n ON n.oid = c.relnamespace "
                "WHERE n.nspname = 'public' AND NOT t.tgisinternal"
            )
        ).scalar_one()
        assert remaining_triggers == 0

    pg_trgm_present, pg_trgm_comment = _get_pg_trgm_state(engine)
    assert pg_trgm_present is expect_pg_trgm_present
    if expect_pg_trgm_present:
        assert pg_trgm_comment == expected_pg_trgm_comment


def test_alembic_config_contains_no_credentials() -> None:
    """Ensure alembic.ini leaves sqlalchemy.url blank and stores no secrets."""
    cfg = _make_alembic_config()
    assert (cfg.get_main_option("sqlalchemy.url") or "").strip() == ""


def test_alembic_rejects_non_postgresql_url_without_exposing_password() -> None:
    """Verify Alembic env URL validation rejects non-PostgreSQL schemes cleanly."""
    from alembic.script import ScriptDirectory

    cfg = _make_alembic_config("sqlite+pysqlite:///:memory:")
    with pytest.raises(DatabaseConfigurationError):
        command.current(cfg)
    assert ScriptDirectory.from_config(cfg).get_current_head() == "e5a9c32d7f44"


def test_primary_database_matches_migrated_schema_read_only() -> None:
    """Verify primary smart_kirana DB is at head with all approved tables, triggers, sequences, and indexes."""
    engine = get_engine()
    with engine.connect() as conn:
        alembic_ver = conn.execute(
            text("SELECT version_num FROM alembic_version")
        ).scalar_one()
        assert alembic_ver == "e5a9c32d7f44"

    _assert_schema_objects_present(engine)


def test_disposable_db_fresh_pg_trgm_upgrade_downgrade_reupgrade() -> None:
    """Scenario 1 (fresh DB without pg_trgm): upgrade creates it, downgrade removes it safely, re-upgrade restores it."""
    with _disposable_database() as (temp_url, temp_engine):
        cfg = _make_alembic_config(temp_url)

        installed_before, _ = _get_pg_trgm_state(temp_engine)
        assert installed_before is False

        # 1. Initial upgrade to head
        command.upgrade(cfg, "head")
        _assert_schema_objects_present(temp_engine)
        installed_after_up, comment_after_up = _get_pg_trgm_state(temp_engine)
        assert installed_after_up is True
        assert comment_after_up == "smart_kirana:created_by_revision=713410bd5b63"

        # 2. Verify live DB-01 uuidv7(), DB-02 rollback gaps, and DB-03 triggers in disposable DB
        with temp_engine.begin() as conn:
            store_id = conn.execute(
                text(
                    "INSERT INTO stores (name_en, owner_name, phone_number, address_line) "
                    "VALUES ('Test Kirana', 'Owner', '+919876543210', 'Main Road') "
                    "RETURNING id"
                )
            ).scalar_one()
            assert store_id.version == 7

            shopkeeper_id = conn.execute(
                text(
                    "INSERT INTO users (store_id, role, mobile_number, full_name, pin_hash) "
                    "VALUES (:sid, 'SHOPKEEPER', '+919876543210', 'Owner', 'hash1') "
                    "RETURNING id"
                ),
                {"sid": store_id},
            ).scalar_one()

            walkin_cust_id = conn.execute(
                text(
                    "INSERT INTO customers (store_id, full_name, mobile_number, is_walkin_cash_generic) "
                    "VALUES (:sid, 'Walk-in Cash Customer', NULL, true) RETURNING id"
                ),
                {"sid": store_id},
            ).scalar_one()

            reg_cust_id = conn.execute(
                text(
                    "INSERT INTO customers (store_id, full_name, mobile_number, is_walkin_cash_generic) "
                    "VALUES (:sid, 'Sita Devi', '+919811111111', false) RETURNING id"
                ),
                {"sid": store_id},
            ).scalar_one()

            # DB-03: Generic walk-in customer blocked from shopping_lists & orders
            with pytest.raises(DBAPIError, match="Generic Walk-in Cash Customer"):
                with conn.begin_nested():
                    conn.execute(
                        text(
                            "INSERT INTO shopping_lists (store_id, customer_id, list_type) "
                            "VALUES (:sid, :cid, 'ACTIVE_CART')"
                        ),
                        {"sid": store_id, "cid": walkin_cust_id},
                    )
            with pytest.raises(DBAPIError, match="Generic Walk-in Cash Customer"):
                with conn.begin_nested():
                    conn.execute(
                        text(
                            "INSERT INTO orders (store_id, customer_id, order_number) "
                            "VALUES (:sid, :cid, 'ORD-000001')"
                        ),
                        {"sid": store_id, "cid": walkin_cust_id},
                    )

            # DB-03: Mismatched invoice walk-in flag blocked
            with pytest.raises(DBAPIError, match="invoices.is_walkin_cash_generic"):
                with conn.begin_nested():
                    conn.execute(
                        text(
                            "INSERT INTO invoices (store_id, customer_id, invoice_number, invoice_source, "
                            "is_walkin_cash_generic, original_total, created_by_user_id) "
                            "VALUES (:sid, :cid, 'INV-BAD', 'WALKIN_POS', false, 100.00, :uid)"
                        ),
                        {"sid": store_id, "cid": walkin_cust_id, "uid": shopkeeper_id},
                    )

            # Create valid generic Walk-in Cash Customer invoice
            walkin_inv_id = conn.execute(
                text(
                    "INSERT INTO invoices (store_id, customer_id, invoice_number, invoice_source, "
                    "is_walkin_cash_generic, original_total, created_by_user_id) "
                    "VALUES (:sid, :cid, 'INV-000001', 'WALKIN_POS', true, 150.00, :uid) "
                    "RETURNING id"
                ),
                {"sid": store_id, "cid": walkin_cust_id, "uid": shopkeeper_id},
            ).scalar_one()

            # DB-03: Non-CASH or PENDING payment blocked on generic walk-in cash invoice
            with pytest.raises(DBAPIError, match="VERIFIED CASH"):
                with conn.begin_nested():
                    conn.execute(
                        text(
                            "INSERT INTO payments (store_id, invoice_id, customer_id, payment_mode, "
                            "amount, verification_status, recorded_by_user_id) "
                            "VALUES (:sid, :iid, :cid, 'UPI', 150.00, 'VERIFIED', :uid)"
                        ),
                        {
                            "sid": store_id,
                            "iid": walkin_inv_id,
                            "cid": walkin_cust_id,
                            "uid": shopkeeper_id,
                        },
                    )

            # DB-03: Valid VERIFIED CASH payment succeeds on generic walk-in cash invoice
            conn.execute(
                text(
                    "INSERT INTO payments (store_id, invoice_id, customer_id, payment_mode, "
                    "amount, verification_status, recorded_by_user_id, verified_by_user_id) "
                    "VALUES (:sid, :iid, :cid, 'CASH', 150.00, 'VERIFIED', :uid, :uid)"
                ),
                {
                    "sid": store_id,
                    "iid": walkin_inv_id,
                    "cid": walkin_cust_id,
                    "uid": shopkeeper_id,
                },
            )

            # DB-03: Udhaar ledger entry blocked for generic walk-in customer/invoice
            with pytest.raises(DBAPIError, match="Udhaar ledger"):
                with conn.begin_nested():
                    conn.execute(
                        text(
                            "INSERT INTO udhaar_ledger_entries (store_id, customer_id, invoice_id, "
                            "entry_type, reference_type, reference_id, debit_amount, credit_amount, created_by_user_id) "
                            "VALUES (:sid, :cid, :iid, 'INVOICE_DEBIT', 'INVOICE', :iid, 150.00, 0.00, :uid)"
                        ),
                        {
                            "sid": store_id,
                            "cid": walkin_cust_id,
                            "iid": walkin_inv_id,
                            "uid": shopkeeper_id,
                        },
                    )

            # DB-03: Append-only protection on invoices (UPDATE and DELETE blocked)
            with pytest.raises(DBAPIError, match="append-only"):
                with conn.begin_nested():
                    conn.execute(
                        text("UPDATE invoices SET original_total = 200.00 WHERE id = :iid"),
                        {"iid": walkin_inv_id},
                    )
            with pytest.raises(DBAPIError, match="append-only"):
                with conn.begin_nested():
                    conn.execute(
                        text("DELETE FROM invoices WHERE id = :iid"),
                        {"iid": walkin_inv_id},
                    )

            # Valid registered customer invoice + Udhaar entry + append-only protection on udhaar_ledger_entries
            reg_inv_id = conn.execute(
                text(
                    "INSERT INTO invoices (store_id, customer_id, invoice_number, invoice_source, "
                    "is_walkin_cash_generic, original_total, created_by_user_id) "
                    "VALUES (:sid, :cid, 'INV-000002', 'WALKIN_POS', false, 250.00, :uid) "
                    "RETURNING id"
                ),
                {"sid": store_id, "cid": reg_cust_id, "uid": shopkeeper_id},
            ).scalar_one()
            ledger_id = conn.execute(
                text(
                    "INSERT INTO udhaar_ledger_entries (store_id, customer_id, invoice_id, "
                    "entry_type, reference_type, reference_id, debit_amount, credit_amount, created_by_user_id) "
                    "VALUES (:sid, :cid, :iid, 'INVOICE_DEBIT', 'INVOICE', :iid, 250.00, 0.00, :uid) "
                    "RETURNING id"
                ),
                {"sid": store_id, "cid": reg_cust_id, "iid": reg_inv_id, "uid": shopkeeper_id},
            ).scalar_one()
            with pytest.raises(DBAPIError, match="append-only"):
                with conn.begin_nested():
                    conn.execute(
                        text("DELETE FROM udhaar_ledger_entries WHERE id = :lid"),
                        {"lid": ledger_id},
                    )

            # DB-02: Verify sequences return 1..N and sequence increment survives savepoint/tx rollback
            assert conn.execute(text("SELECT nextval('seq_order_number')")).scalar_one() == 1
            try:
                with conn.begin_nested():
                    assert (
                        conn.execute(text("SELECT nextval('seq_order_number')")).scalar_one()
                        == 2
                    )
                    raise RuntimeError("trigger savepoint rollback")
            except RuntimeError:
                pass
            assert conn.execute(text("SELECT nextval('seq_order_number')")).scalar_one() == 3

        # 3. Clean downgrade to base on fresh disposable DB (removes migration-created pg_trgm)
        command.downgrade(cfg, "base")
        _assert_downgraded_cleanly(temp_engine, expect_pg_trgm_present=False)

        # 4. Repeatable re-upgrade to head on fresh disposable DB
        command.upgrade(cfg, "head")
        _assert_schema_objects_present(temp_engine)
        installed_reup, comment_reup = _get_pg_trgm_state(temp_engine)
        assert installed_reup is True
        assert comment_reup == "smart_kirana:created_by_revision=713410bd5b63"


def test_disposable_db_preinstalled_pg_trgm_preserved_across_downgrade_and_reupgrade() -> None:
    """Scenario 2 (DB with pre-existing pg_trgm): upgrade & downgrade preserve pre-installed pg_trgm."""
    preexisting_comment = "preexisting_dba_extension"
    with _disposable_database() as (temp_url, temp_engine):
        cfg = _make_alembic_config(temp_url)

        with temp_engine.begin() as conn:
            conn.execute(text("CREATE EXTENSION pg_trgm"))
            conn.execute(text(f"COMMENT ON EXTENSION pg_trgm IS '{preexisting_comment}'"))

        installed_before, comment_before = _get_pg_trgm_state(temp_engine)
        assert installed_before is True
        assert comment_before == preexisting_comment

        # 1. Upgrade to head preserves pre-existing pg_trgm and its comment
        command.upgrade(cfg, "head")
        _assert_schema_objects_present(temp_engine)
        installed_after_up, comment_after_up = _get_pg_trgm_state(temp_engine)
        assert installed_after_up is True
        assert comment_after_up == preexisting_comment

        # 2. Downgrade to base drops all migration tables/sequences/triggers but preserves pre-existing pg_trgm
        command.downgrade(cfg, "base")
        _assert_downgraded_cleanly(
            temp_engine,
            expect_pg_trgm_present=True,
            expected_pg_trgm_comment=preexisting_comment,
        )

        # 3. Re-upgrade to head restores all 24 tables cleanly with pg_trgm still preserved
        command.upgrade(cfg, "head")
        _assert_schema_objects_present(temp_engine)
        installed_reup, comment_reup = _get_pg_trgm_state(temp_engine)
        assert installed_reup is True
        assert comment_reup == preexisting_comment
