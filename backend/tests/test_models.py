"""Automated tests verifying SQLAlchemy 2.x ORM models, relationships, and metadata fidelity."""

from sqlalchemy import CheckConstraint, Numeric, inspect
from sqlalchemy.dialects import postgresql
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.orm import configure_mappers
from sqlalchemy.schema import CreateIndex, CreateTable

import app.models as models_pkg
from app.models import (
    AdminInvitationCode,
    Base,
    Category,
    Customer,
    FcmDeviceToken,
    GatewayExpense,
    Invoice,
    InvoiceAdjustment,
    InvoiceAdjustmentAuditLog,
    InvoiceItem,
    Notification,
    NotificationOutbox,
    OcrSession,
    Order,
    OrderItem,
    OtpVerification,
    Payment,
    Product,
    ShoppingList,
    ShoppingListItem,
    Store,
    UdhaarLedgerEntry,
    User,
    UserSession,
    RazorpayDispute,
    RazorpayRefund,
    RazorpayWebhookEvent,
    WhatsappNotificationDelivery,
    WhatsappShareLog,
)

EXPECTED_TABLES: set[str] = {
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


def test_all_24_tables_registered_and_exported() -> None:
    """Verify Base.metadata contains the exact approved domain tables (24 initial + 1 WhatsApp delivery)."""
    assert len(EXPECTED_TABLES) == 28
    assert set(Base.metadata.tables.keys()) == EXPECTED_TABLES

    expected_model_classes = {
        Store,
        User,
        UserSession,
        AdminInvitationCode,
        OtpVerification,
        Customer,
        Category,
        Product,
        ShoppingList,
        ShoppingListItem,
        Order,
        OrderItem,
        OcrSession,
        Invoice,
        InvoiceItem,
        InvoiceAdjustment,
        InvoiceAdjustmentAuditLog,
        Payment,
        RazorpayRefund,
        RazorpayDispute,
        RazorpayWebhookEvent,
        GatewayExpense,
        UdhaarLedgerEntry,
        FcmDeviceToken,
        Notification,
        NotificationOutbox,
        WhatsappNotificationDelivery,
        WhatsappShareLog,
    }
    assert len(expected_model_classes) == 28
    for model_cls in expected_model_classes:
        assert hasattr(models_pkg, model_cls.__name__)


def test_mappers_and_bidirectional_relationships_configure_cleanly() -> None:
    """Verify all ORM mappers resolve with valid bidirectional back_populates pairs."""
    configure_mappers()

    mappers = list(Base.registry.mappers)
    assert len(mappers) == 28

    for mapper in mappers:
        for rel in mapper.relationships:
            assert rel.back_populates is not None, (
                f"{mapper.class_.__name__}.{rel.key} missing back_populates"
            )
            target_mapper = rel.mapper
            reverse_rel = target_mapper.relationships[rel.back_populates]
            assert reverse_rel.back_populates == rel.key
            assert reverse_rel.mapper is mapper


def test_root_store_and_tenant_foreign_keys() -> None:
    """Verify stores is root (no store_id) and all 23 dependent tables reference stores.id with RESTRICT."""
    stores_table = Base.metadata.tables["stores"]
    assert "store_id" not in stores_table.c
    assert len(stores_table.foreign_keys) == 0

    for table_name in EXPECTED_TABLES - {"stores"}:
        table = Base.metadata.tables[table_name]
        assert "store_id" in table.c, f"{table_name} missing store_id column"
        store_col = table.c["store_id"]
        if table_name == "razorpay_webhook_events":
            # Unknown or unsupported provider events cannot always be attributed to a store.
            assert store_col.nullable is True
        else:
            assert store_col.nullable is False
        assert isinstance(store_col.type, PGUUID)
        fks = list(store_col.foreign_keys)
        assert len(fks) == 1
        assert fks[0].column.table.name == "stores"
        assert fks[0].column.name == "id"
        assert fks[0].ondelete == "RESTRICT"


def test_uuid_primary_keys_and_delete_policies() -> None:
    """Verify DB-01 native uuidv7() PKs across all 24 tables and CASCADE only on shopping_list_items."""
    for table_name, table in Base.metadata.tables.items():
        pk_cols = list(table.primary_key.columns)
        assert len(pk_cols) == 1, f"{table_name} must have single-column surrogate PK"
        pk_col = pk_cols[0]
        assert pk_col.name == "id"
        assert isinstance(pk_col.type, PGUUID)
        assert pk_col.default is None, (
            f"{table_name}.id must not define a Python-side default (DB-01 requires PostgreSQL uuidv7())"
        )
        assert pk_col.server_default is not None
        assert str(pk_col.server_default.arg) == "uuidv7()"

        for fk in table.foreign_keys:
            if (
                table_name == "shopping_list_items"
                and fk.parent.name == "shopping_list_id"
            ):
                assert fk.ondelete == "CASCADE"
            else:
                assert fk.ondelete == "RESTRICT", (
                    f"Unexpected ondelete={fk.ondelete} on {table_name}.{fk.parent.name}"
                )


def test_scope_rules_and_financial_precision() -> None:
    """Verify image-free catalog, no order/pickup status columns, and NUMERIC(12,2)/NUMERIC(10,3) precision."""
    products_cols = set(Base.metadata.tables["products"].c.keys())
    forbidden_image_cols = {"image", "image_url", "photo", "photo_url", "thumbnail"}
    assert products_cols.isdisjoint(forbidden_image_cols)

    orders_cols = set(Base.metadata.tables["orders"].c.keys())
    forbidden_order_cols = {
        "status",
        "order_status",
        "packing_status",
        "readiness_status",
        "pickup_status",
        "delivery_status",
    }
    assert orders_cols.isdisjoint(forbidden_order_cols)
    assert {"is_read", "read_at", "is_cancelled", "cancelled_at"}.issubset(orders_cols)

    money_columns = [
        ("products", "internal_reference_price"),
        ("order_items", "manual_line_amount"),
        ("invoices", "original_total"),
        ("invoice_items", "line_amount"),
        ("invoice_adjustments", "amount"),
        ("invoice_adjustment_audit_logs", "previous_net_payable"),
        ("invoice_adjustment_audit_logs", "new_net_payable"),
        ("invoice_adjustment_audit_logs", "adjustment_amount"),
        ("payments", "amount"),
        ("gateway_expenses", "gross_payment_amount"),
        ("gateway_expenses", "gateway_fee_amount"),
        ("gateway_expenses", "tax_amount"),
        ("gateway_expenses", "total_charge_amount"),
        ("udhaar_ledger_entries", "debit_amount"),
        ("udhaar_ledger_entries", "credit_amount"),
    ]
    for table_name, col_name in money_columns:
        col_type = Base.metadata.tables[table_name].c[col_name].type
        assert isinstance(col_type, Numeric)
        assert (col_type.precision, col_type.scale) == (12, 2)

    qty_columns = [
        ("shopping_list_items", "quantity_value"),
        ("order_items", "requested_qty"),
        ("order_items", "fulfilled_qty"),
        ("invoice_items", "fulfilled_qty"),
    ]
    for table_name, col_name in qty_columns:
        col_type = Base.metadata.tables[table_name].c[col_name].type
        assert isinstance(col_type, Numeric)
        assert (col_type.precision, col_type.scale) == (10, 3)


def test_critical_indexes_and_constraints_present() -> None:
    """Verify pg_trgm GIN indexes (DB-04), partial unique indexes, and key check constraints."""
    products_indexes = {idx.name: idx for idx in Base.metadata.tables["products"].indexes}
    assert "ix_products_name_en_trgm" in products_indexes
    assert "ix_products_name_hi_trgm" in products_indexes
    assert products_indexes["ix_products_name_en_trgm"].dialect_options["postgresql"]["using"] == "gin"
    assert products_indexes["ix_products_name_hi_trgm"].dialect_options["postgresql"]["using"] == "gin"

    customers_table = Base.metadata.tables["customers"]
    customer_idx_names = {idx.name for idx in customers_table.indexes}
    assert {"uq_customers_store_mobile", "uq_customers_generic_walkin"}.issubset(
        customer_idx_names
    )
    customer_checks = {
        c.name for c in customers_table.constraints if isinstance(c, CheckConstraint)
    }
    assert "ck_customers_walkin_or_registered_identity" in customer_checks

    outbox_indexes = {
        idx.name: idx for idx in Base.metadata.tables["notification_outbox"].indexes
    }
    assert "ix_notification_outbox_pending_retry" in outbox_indexes

    udhaar_uqs = {c.name for c in Base.metadata.tables["udhaar_ledger_entries"].constraints}
    assert "uq_udhaar_ledger_entries_ref_type_ref_id_entry_type" in udhaar_uqs


def test_postgresql_ddl_compiles_for_all_24_tables() -> None:
    """Verify PostgreSQL CREATE TABLE and CREATE INDEX DDL compiles cleanly without touching DB."""
    pg_dialect = postgresql.dialect()
    for table in Base.metadata.sorted_tables:
        ddl = str(CreateTable(table).compile(dialect=pg_dialect))
        assert f"CREATE TABLE {table.name}" in ddl
        assert "DEFAULT uuidv7()" in ddl
        for index in table.indexes:
            idx_ddl = str(CreateIndex(index).compile(dialect=pg_dialect))
            assert "CREATE " in idx_ddl

    # Also verify SQLAlchemy inspector-friendly mapper state on instances without DB
    store = Store(
        name_en="Sharma Kirana",
        owner_name="Ramesh Sharma",
        phone_number="+919876543210",
        address_line="Main Bazaar",
    )
    user = User(
        store=store,
        role="CUSTOMER",
        mobile_number="+919811111111",
        full_name="Asha Devi",
        pin_hash="hashed_pin",
    )
    assert inspect(user).transient
    assert user.store is store
