"""Automated integration tests for Phase 47 Automatic Bill Total Calculation."""

from collections.abc import Generator, Iterator
from contextlib import contextmanager
from decimal import Decimal
from pathlib import Path
import uuid

from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine, select, text
from sqlalchemy.engine import Engine, make_url
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings, get_settings, load_validated_settings
from app.core.database import ensure_windows_libpq_available, get_db
from app.main import create_app
from app.models import (
    Category,
    Customer,
    Invoice,
    InvoiceItem,
    Order,
    Payment,
    Product,
    Store,
    UdhaarLedgerEntry,
    User,
)
from app.services.orders import clear_order_idempotency_cache
from app.utils.security import hash_pin

BACKEND_DIR = Path(__file__).resolve().parents[1]


@contextmanager
def _isolated_migrated_db() -> Iterator[tuple[Engine, sessionmaker[Session]]]:
    """Create a disposable PostgreSQL 19 DB upgraded to Alembic head and drop it afterward."""
    ensure_windows_libpq_available()
    cfg_settings = Settings()
    if cfg_settings.DATABASE_URL is None:
        pytest.fail("DATABASE_URL must be configured in backend/.env.")

    base_url = make_url(cfg_settings.DATABASE_URL.get_secret_value())
    temp_db_name = f"smart_kirana_bill_{uuid.uuid4().hex[:8]}"
    admin_engine = create_engine(
        base_url.set(database="postgres"),
        isolation_level="AUTOCOMMIT",
        pool_pre_ping=True,
    )
    temp_url = base_url.set(database=temp_db_name)
    temp_engine: Engine | None = None
    try:
        with admin_engine.connect() as conn:
            conn.execute(text(f'CREATE DATABASE "{temp_db_name}"'))

        alembic_cfg = Config(str(BACKEND_DIR / "alembic.ini"))
        alembic_cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
        alembic_cfg.attributes["database_url"] = temp_url.render_as_string(
            hide_password=False
        )
        command.upgrade(alembic_cfg, "head")

        temp_engine = create_engine(temp_url, pool_pre_ping=True)
        factory = sessionmaker(
            bind=temp_engine,
            class_=Session,
            autocommit=False,
            autoflush=False,
            expire_on_commit=False,
        )
        yield temp_engine, factory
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


def _make_test_client(
    session_factory: sessionmaker[Session],
    test_settings: Settings,
) -> TestClient:
    app = create_app()

    def override_get_db() -> Generator[Session, None, None]:
        db = session_factory()
        try:
            yield db
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_settings] = lambda: test_settings
    return TestClient(app, raise_server_exceptions=False)


def _seed_store(
    session_factory: sessionmaker[Session],
    *,
    name_en: str,
    phone_number: str,
) -> Store:
    with session_factory() as db:
        store = Store(
            name_en=name_en,
            name_hi="स्मार्ट किराना",
            owner_name="Owner",
            phone_number=phone_number,
            address_line="Market Road",
            opening_hours="07:00 AM - 09:00 PM",
            is_active=True,
        )
        db.add(store)
        db.flush()
        db.add(
            Customer(
                store_id=store.id,
                user_id=None,
                full_name="Walk-in Cash Customer",
                mobile_number=None,
                is_walkin_cash_generic=True,
            )
        )
        db.commit()
        db.refresh(store)
        return store


def _seed_user(
    session_factory: sessionmaker[Session],
    *,
    store_id: uuid.UUID,
    role: str,
    mobile_number: str,
    full_name: str,
    pin: str,
) -> tuple[User, Customer | None]:
    with session_factory() as db:
        user = User(
            store_id=store_id,
            role=role,
            mobile_number=mobile_number,
            full_name=full_name,
            pin_hash=hash_pin(pin),
            preferred_language="en",
            is_active=True,
        )
        db.add(user)
        db.flush()
        customer: Customer | None = None
        if role == "CUSTOMER":
            customer = Customer(
                store_id=store_id,
                user_id=user.id,
                full_name=full_name,
                mobile_number=mobile_number,
                is_walkin_cash_generic=False,
                is_active=True,
            )
            db.add(customer)
        db.commit()
        db.refresh(user)
        if customer is not None:
            db.refresh(customer)
        return user, customer


def _seed_product(
    session_factory: sessionmaker[Session],
    *,
    store_id: uuid.UUID,
    reference_price: Decimal = Decimal("45.00"),
) -> Product:
    with session_factory() as db:
        category = Category(
            store_id=store_id,
            name_en="Atta, Rice & Dal",
            name_hi="आटा, चावल और दाल",
            sort_order=1,
            is_system_seeded=True,
            is_active=True,
        )
        db.add(category)
        db.flush()
        product = Product(
            store_id=store_id,
            category_id=category.id,
            name_en="Chakki Atta",
            name_hi="चक्की आटा",
            default_unit="kg",
            internal_reference_price=reference_price,
            is_available=True,
            is_active=True,
        )
        db.add(product)
        db.commit()
        db.refresh(product)
        return product


def _login_user(
    client: TestClient,
    *,
    store_id: uuid.UUID,
    mobile_number: str,
    pin: str,
) -> str:
    resp = client.post(
        "/api/v1/auth/login",
        json={"store_id": str(store_id), "mobile_number": mobile_number, "pin": pin},
    )
    assert resp.status_code == 200, resp.text
    return resp.json()["data"]["access_token"]


def test_bill_summary_decimal_summation_missing_cleared_zero_and_no_qty_multiplication() -> None:
    """Verify exact Decimal summation, no qty/ref-price multiplication, missing/cleared/zero handling, and zero side effects."""
    clear_order_idempotency_cache()
    test_settings = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        OTP_DELIVERY_MODE="mock",
        JWT_SECRET_KEY="S" * 48,
    )

    with _isolated_migrated_db() as (_, session_factory):
        store = _seed_store(
            session_factory, name_en="Kirana Mart", phone_number="+919876543210"
        )
        _seed_user(
            session_factory,
            store_id=store.id,
            role="SHOPKEEPER",
            mobile_number="+919876543210",
            full_name="Mahesh Gupta",
            pin="1234",
        )
        _seed_user(
            session_factory,
            store_id=store.id,
            role="CUSTOMER",
            mobile_number="+919811112222",
            full_name="Asha Devi",
            pin="5678",
        )
        product = _seed_product(
            session_factory, store_id=store.id, reference_price=Decimal("45.00")
        )

        client = _make_test_client(session_factory, test_settings)
        cust_token = _login_user(
            client, store_id=store.id, mobile_number="+919811112222", pin="5678"
        )
        shop_token = _login_user(
            client, store_id=store.id, mobile_number="+919876543210", pin="1234"
        )

        create_resp = client.post(
            "/api/v1/customer/orders",
            headers={
                "Authorization": f"Bearer {cust_token}",
                "Idempotency-Key": "phase47-bill-1",
            },
            json={
                "store_id": str(store.id),
                "items": [
                    {
                        "item_type": "CATALOG",
                        "product_id": str(product.id),
                        "requested_qty": 5,
                        "requested_unit": "kg",
                    },
                    {
                        "item_type": "CUSTOM_REQUEST",
                        "product_id": None,
                        "custom_product_name": "Fresh Paneer",
                        "requested_qty": 250,
                        "requested_unit": "gram",
                    },
                    {
                        "item_type": "CUSTOM_REQUEST",
                        "product_id": None,
                        "custom_product_name": "Organic Gur",
                    },
                ],
            },
        )
        assert create_resp.status_code == 201
        order_id = create_resp.json()["data"]["order_id"]

        details = client.get(
            f"/api/v1/shopkeeper/orders/{order_id}",
            headers={"Authorization": f"Bearer {shop_token}"},
        ).json()["data"]
        cat_item_id = details["items"][0]["order_item_id"]
        custom_avail_id = details["items"][1]["order_item_id"]
        custom_unavail_id = details["items"][2]["order_item_id"]

        # 1. Before Phase 45 review -> unfulfilled items reported cleanly, subtotal=None, strict rejected.
        pending_rev = client.get(
            f"/api/v1/shopkeeper/orders/{order_id}/bill-summary",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        assert pending_rev.status_code == 200
        s1 = pending_rev.json()["data"]
        assert s1["pricing_status"] == "PENDING_QUANTITY_REVIEW"
        assert s1["is_pricing_complete"] is False
        assert s1["unfulfilled_item_count"] == 3
        assert s1["eligible_item_count"] == 0
        assert s1["subtotal"] is None

        strict_unfulfilled = client.get(
            f"/api/v1/shopkeeper/orders/{order_id}/bill-summary?require_complete=true",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        assert strict_unfulfilled.status_code == 422
        assert strict_unfulfilled.json()["error"]["code"] == "PENDING_ORDER_REVIEW"

        # 2. Review order: fulfill Catalog (3.5 kg), Fresh Paneer (250 gram), mark Organic Gur unavailable.
        assert (
            client.patch(
                f"/api/v1/shopkeeper/orders/{order_id}/review",
                headers={"Authorization": f"Bearer {shop_token}"},
                json={
                    "items": [
                        {
                            "order_item_id": cat_item_id,
                            "is_available": True,
                            "fulfilled_qty": "3.5",
                            "fulfilled_unit": "kg",
                        },
                        {
                            "order_item_id": custom_avail_id,
                            "is_available": True,
                            "fulfilled_qty": "250",
                            "fulfilled_unit": "gram",
                        },
                        {
                            "order_item_id": custom_unavail_id,
                            "is_available": False,
                        },
                    ]
                },
            ).status_code
            == 200
        )

        # Missing manual amounts -> INCOMPLETE_PRICES, subtotal is None (NOT 0.00!), strict -> 422.
        no_prices = client.get(
            f"/api/v1/shopkeeper/orders/{order_id}/bill-summary",
            headers={"Authorization": f"Bearer {shop_token}"},
        ).json()["data"]
        assert no_prices["pricing_status"] == "INCOMPLETE_PRICES"
        assert no_prices["eligible_item_count"] == 2
        assert no_prices["priced_item_count"] == 0
        assert no_prices["pending_price_item_count"] == 2
        assert no_prices["unavailable_item_count"] == 1
        assert no_prices["is_pricing_complete"] is False
        assert no_prices["subtotal"] is None
        assert "internal_reference_price" not in str(no_prices).lower()

        strict_missing = client.get(
            f"/api/v1/shopkeeper/orders/{order_id}/bill-summary?require_complete=true",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        assert strict_missing.status_code == 422
        assert strict_missing.json()["error"]["code"] == "INCOMPLETE_BILL_PRICING"

        # 3. Price ONLY Catalog item at 162.55 -> subtotal = 162.55 (NOT 3.5 * 162.55 and NOT 3.5 * 45.00).
        assert (
            client.patch(
                f"/api/v1/shopkeeper/orders/{order_id}/manual-prices",
                headers={"Authorization": f"Bearer {shop_token}"},
                json={
                    "items": [
                        {"order_item_id": cat_item_id, "manual_line_amount": "162.55"}
                    ]
                },
            ).status_code
            == 200
        )
        partial = client.get(
            f"/api/v1/shopkeeper/orders/{order_id}/bill-summary",
            headers={"Authorization": f"Bearer {shop_token}"},
        ).json()["data"]
        assert partial["pricing_status"] == "INCOMPLETE_PRICES"
        assert partial["eligible_item_count"] == 2
        assert partial["priced_item_count"] == 1
        assert partial["pending_price_item_count"] == 1
        assert partial["is_pricing_complete"] is False
        assert Decimal(str(partial["subtotal"])) == Decimal("162.55")
        assert [m["item_name_en"] for m in partial["missing_price_items"]] == [
            "Fresh Paneer"
        ]

        # 4. Price Fresh Paneer at 87.45 -> exact Decimal sum 162.55 + 87.45 = 250.00!
        assert (
            client.patch(
                f"/api/v1/shopkeeper/orders/{order_id}/manual-prices",
                headers={"Authorization": f"Bearer {shop_token}"},
                json={
                    "items": [
                        {
                            "order_item_id": custom_avail_id,
                            "manual_line_amount": "87.45",
                        }
                    ]
                },
            ).status_code
            == 200
        )
        complete = client.get(
            f"/api/v1/shopkeeper/orders/{order_id}/bill-summary?require_complete=true",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        assert complete.status_code == 200
        c_data = complete.json()["data"]
        assert c_data["pricing_status"] == "COMPLETE"
        assert c_data["is_pricing_complete"] is True
        assert c_data["is_ready_for_billing"] is True
        assert c_data["eligible_item_count"] == 2
        assert c_data["priced_item_count"] == 2
        assert c_data["pending_price_item_count"] == 0
        assert Decimal(str(c_data["subtotal"])) == Decimal("250.00")
        assert c_data["missing_price_items"] == []

        # 5. Zero manual amount (0.00) is an explicit priced amount, whereas cleared (None) returns to pending.
        assert (
            client.patch(
                f"/api/v1/shopkeeper/orders/{order_id}/manual-prices",
                headers={"Authorization": f"Bearer {shop_token}"},
                json={
                    "items": [
                        {"order_item_id": custom_avail_id, "manual_line_amount": "0.00"}
                    ]
                },
            ).status_code
            == 200
        )
        zero_summary = client.get(
            f"/api/v1/shopkeeper/orders/{order_id}/bill-summary",
            headers={"Authorization": f"Bearer {shop_token}"},
        ).json()["data"]
        assert zero_summary["is_pricing_complete"] is True
        assert zero_summary["priced_item_count"] == 2
        assert Decimal(str(zero_summary["subtotal"])) == Decimal("162.55")

        # Clear BOTH prices -> priced_item_count = 0, subtotal = None (missing != 0.00).
        assert (
            client.patch(
                f"/api/v1/shopkeeper/orders/{order_id}/manual-prices",
                headers={"Authorization": f"Bearer {shop_token}"},
                json={
                    "items": [
                        {"order_item_id": cat_item_id, "manual_line_amount": None},
                        {"order_item_id": custom_avail_id, "manual_line_amount": None},
                    ]
                },
            ).status_code
            == 200
        )
        cleared_summary = client.get(
            f"/api/v1/shopkeeper/orders/{order_id}/bill-summary",
            headers={"Authorization": f"Bearer {shop_token}"},
        ).json()["data"]
        assert cleared_summary["is_pricing_complete"] is False
        assert cleared_summary["priced_item_count"] == 0
        assert cleared_summary["subtotal"] is None

        # Mark remaining items unavailable -> NO_BILLABLE_ITEMS, require_complete -> 422.
        assert (
            client.patch(
                f"/api/v1/shopkeeper/orders/{order_id}/review",
                headers={"Authorization": f"Bearer {shop_token}"},
                json={
                    "items": [
                        {"order_item_id": cat_item_id, "is_available": False},
                        {"order_item_id": custom_avail_id, "is_available": False},
                    ]
                },
            ).status_code
            == 200
        )
        none_billable = client.get(
            f"/api/v1/shopkeeper/orders/{order_id}/bill-summary",
            headers={"Authorization": f"Bearer {shop_token}"},
        ).json()["data"]
        assert none_billable["pricing_status"] == "NO_BILLABLE_ITEMS"
        assert none_billable["unavailable_item_count"] == 3
        assert none_billable["eligible_item_count"] == 0
        assert none_billable["subtotal"] is None

        strict_none = client.get(
            f"/api/v1/shopkeeper/orders/{order_id}/bill-summary?require_complete=true",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        assert strict_none.status_code == 422
        assert strict_none.json()["error"]["code"] == "NO_BILLABLE_ITEMS"

        # 6. Zero invoices, payments, or Udhaar ledger rows created; product ref price untouched.
        with session_factory() as db:
            db_prod = db.scalar(select(Product).where(Product.id == product.id))
            assert db_prod is not None
            assert db_prod.internal_reference_price == Decimal("45.00")
            assert db.scalar(select(Invoice)) is None
            assert db.scalar(select(InvoiceItem)) is None
            assert db.scalar(select(Payment)) is None
            assert db.scalar(select(UdhaarLedgerEntry)) is None


def test_bill_summary_rbac_cross_store_isolation_invalid_order_id_and_cancelled_guard() -> None:
    """Enforce 401/403 RBAC, 404 cross-store & missing isolation, 422 bad UUID, and cancelled handling."""
    clear_order_idempotency_cache()
    test_settings = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        OTP_DELIVERY_MODE="mock",
        JWT_SECRET_KEY="S" * 48,
    )

    with _isolated_migrated_db() as (_, session_factory):
        store_a = _seed_store(
            session_factory, name_en="Store Alpha", phone_number="+919800000001"
        )
        store_b = _seed_store(
            session_factory, name_en="Store Beta", phone_number="+919800000002"
        )
        _seed_user(
            session_factory,
            store_id=store_a.id,
            role="SHOPKEEPER",
            mobile_number="+919800000001",
            full_name="Alpha Owner",
            pin="1111",
        )
        _seed_user(
            session_factory,
            store_id=store_b.id,
            role="SHOPKEEPER",
            mobile_number="+919800000002",
            full_name="Beta Owner",
            pin="2222",
        )
        _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919800000003",
            full_name="Alpha Customer",
            pin="3333",
        )
        prod_a = _seed_product(session_factory, store_id=store_a.id)

        client = _make_test_client(session_factory, test_settings)
        cust_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919800000003", pin="3333"
        )
        shop_a_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919800000001", pin="1111"
        )
        shop_b_token = _login_user(
            client, store_id=store_b.id, mobile_number="+919800000002", pin="2222"
        )

        create_resp = client.post(
            "/api/v1/customer/orders",
            headers={
                "Authorization": f"Bearer {cust_token}",
                "Idempotency-Key": "phase47-iso-1",
            },
            json={
                "store_id": str(store_a.id),
                "items": [
                    {
                        "item_type": "CATALOG",
                        "product_id": str(prod_a.id),
                        "requested_qty": 2,
                        "requested_unit": "kg",
                    }
                ],
            },
        )
        assert create_resp.status_code == 201
        order_a_id = create_resp.json()["data"]["order_id"]

        assert (
            client.get(f"/api/v1/shopkeeper/orders/{order_a_id}/bill-summary").status_code
            == 401
        )
        assert (
            client.get(
                f"/api/v1/shopkeeper/orders/{order_a_id}/bill-summary",
                headers={"Authorization": f"Bearer {cust_token}"},
            ).status_code
            == 403
        )

        cross_resp = client.get(
            f"/api/v1/shopkeeper/orders/{order_a_id}/bill-summary",
            headers={"Authorization": f"Bearer {shop_b_token}"},
        )
        assert cross_resp.status_code == 404
        assert cross_resp.json()["error"]["code"] == "ORDER_NOT_FOUND"

        assert (
            client.get(
                "/api/v1/shopkeeper/orders/not-a-uuid/bill-summary",
                headers={"Authorization": f"Bearer {shop_a_token}"},
            ).status_code
            == 422
        )

        with session_factory() as db:
            ord_row = db.scalar(select(Order).where(Order.id == uuid.UUID(order_a_id)))
            assert ord_row is not None
            ord_row.is_cancelled = True
            db.commit()

        cancel_summary = client.get(
            f"/api/v1/shopkeeper/orders/{order_a_id}/bill-summary",
            headers={"Authorization": f"Bearer {shop_a_token}"},
        )
        assert cancel_summary.status_code == 200
        assert cancel_summary.json()["data"]["pricing_status"] == "CANCELLED"
        assert cancel_summary.json()["data"]["is_pricing_complete"] is False

        cancel_strict = client.get(
            f"/api/v1/shopkeeper/orders/{order_a_id}/bill-summary?require_complete=true",
            headers={"Authorization": f"Bearer {shop_a_token}"},
        )
        assert cancel_strict.status_code == 409
        assert cancel_strict.json()["error"]["code"] == "ORDER_CANCELLED"
