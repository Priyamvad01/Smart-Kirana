"""Automated integration tests for Phase 46 Manual Price Entry for Each Product."""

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
    Order,
    OrderItem,
    Product,
    Store,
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
    temp_db_name = f"smart_kirana_manp_{uuid.uuid4().hex[:8]}"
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


def test_manual_price_entry_eligibility_validation_edit_and_reference_price_isolation() -> None:
    """Verify eligible item pricing, editing, clearing, invalid rejection, and ref-price separation."""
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
                "Idempotency-Key": "phase46-mp-1",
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

        # 1. Before Phase 45 review, fulfilled_qty is NULL -> pricing rejected cleanly.
        unfulfilled_resp = client.patch(
            f"/api/v1/shopkeeper/orders/{order_id}/manual-prices",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={"items": [{"order_item_id": cat_item_id, "manual_line_amount": "180.00"}]},
        )
        assert unfulfilled_resp.status_code == 422
        assert unfulfilled_resp.json()["error"]["code"] == "ITEM_NOT_FULFILLED"

        # 2. Review order: fulfill catalog (3.5 kg), mark Fresh Paneer available (250 gram), mark Organic Gur unavailable.
        rev_resp = client.patch(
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
        )
        assert rev_resp.status_code == 200
        # Reference price was never auto-copied during review.
        assert all(
            item["manual_line_amount"] is None for item in rev_resp.json()["data"]["items"]
        )

        # 3. Unavailable item cannot receive a manual amount.
        unavail_price_resp = client.patch(
            f"/api/v1/shopkeeper/orders/{order_id}/manual-prices",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={
                "items": [
                    {"order_item_id": custom_unavail_id, "manual_line_amount": "50.00"}
                ]
            },
        )
        assert unavail_price_resp.status_code == 422
        assert unavail_price_resp.json()["error"]["code"] == "ITEM_UNAVAILABLE_FOR_PRICING"

        # 4. Invalid monetary values, blank strings, booleans, >2 decimals, duplicates, and extra keys rejected -> 422.
        for bad_amt in (-1, "-0.01", "12.345", "abc", "", "   ", True, "99999999999.00"):
            resp = client.patch(
                f"/api/v1/shopkeeper/orders/{order_id}/manual-prices",
                headers={"Authorization": f"Bearer {shop_token}"},
                json={
                    "items": [
                        {"order_item_id": cat_item_id, "manual_line_amount": bad_amt}
                    ]
                },
            )
            assert resp.status_code == 422, f"Expected 422 for {bad_amt!r}"

        assert (
            client.patch(
                f"/api/v1/shopkeeper/orders/{order_id}/manual-prices",
                headers={"Authorization": f"Bearer {shop_token}"},
                json={
                    "items": [
                        {"order_item_id": cat_item_id, "manual_line_amount": "150"},
                        {"order_item_id": cat_item_id, "manual_line_amount": "160"},
                    ]
                },
            ).status_code
            == 422
        )

        assert (
            client.patch(
                f"/api/v1/shopkeeper/orders/{order_id}/manual-prices",
                headers={"Authorization": f"Bearer {shop_token}"},
                json={
                    "items": [
                        {
                            "order_item_id": cat_item_id,
                            "manual_line_amount": "150",
                            "unexpected": "x",
                        }
                    ]
                },
            ).status_code
            == 422
        )

        # 5. Valid manual entry for eligible items (custom decided price 162.50 != 45.00 * 3.5 = 157.50, and 0.00 allowed).
        save_resp = client.patch(
            f"/api/v1/shopkeeper/orders/{order_id}/manual-prices",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={
                "items": [
                    {"order_item_id": cat_item_id, "manual_line_amount": "162.5"},
                    {"order_item_id": custom_avail_id, "manual_line_amount": "0"},
                ]
            },
        )
        assert save_resp.status_code == 200, save_resp.text
        saved_data = save_resp.json()["data"]
        assert "bill_total" not in saved_data
        assert "original_total" not in saved_data
        assert "internal_reference_price" not in str(saved_data).lower()

        saved_items = saved_data["items"]
        assert Decimal(str(saved_items[0]["manual_line_amount"])) == Decimal("162.50")
        assert Decimal(str(saved_items[0]["requested_qty"])) == Decimal("5.000")
        assert Decimal(str(saved_items[0]["fulfilled_qty"])) == Decimal("3.500")
        assert Decimal(str(saved_items[1]["manual_line_amount"])) == Decimal("0.00")
        assert saved_items[2]["manual_line_amount"] is None

        # Product internal_reference_price stayed untouched at 45.00, and zero invoices were created.
        with session_factory() as db:
            db_prod = db.scalar(select(Product).where(Product.id == product.id))
            assert db_prod is not None
            assert db_prod.internal_reference_price == Decimal("45.00")
            assert db.scalar(select(Invoice)) is None

        # 6. Edit existing manual price and clear another back to NULL.
        edit_resp = client.patch(
            f"/api/v1/shopkeeper/orders/{order_id}/manual-prices",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={
                "items": [
                    {"order_item_id": cat_item_id, "manual_line_amount": "175.25"},
                    {"order_item_id": custom_avail_id, "manual_line_amount": None},
                ]
            },
        )
        assert edit_resp.status_code == 200
        edited_items = edit_resp.json()["data"]["items"]
        assert Decimal(str(edited_items[0]["manual_line_amount"])) == Decimal("175.25")
        assert edited_items[1]["manual_line_amount"] is None

        # 7. Marking a priced item unavailable via Phase 45 review clears its manual_line_amount cleanly.
        unavail_rev = client.patch(
            f"/api/v1/shopkeeper/orders/{order_id}/review",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={"items": [{"order_item_id": cat_item_id, "is_available": False}]},
        )
        assert unavail_rev.status_code == 200
        assert unavail_rev.json()["data"]["items"][0]["manual_line_amount"] is None


def test_manual_price_rbac_cross_store_isolation_and_cancelled_invoiced_guards() -> None:
    """Enforce 401/403 RBAC, 404 cross-store & item isolation, and 409 locks on cancelled/invoiced orders."""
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
        shop_a_user, _ = _seed_user(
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
        _, cust_a = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919800000003",
            full_name="Alpha Customer",
            pin="3333",
        )
        assert cust_a is not None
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
                "Idempotency-Key": "phase46-iso-1",
            },
            json={
                "store_id": str(store_a.id),
                "items": [
                    {
                        "item_type": "CATALOG",
                        "product_id": str(prod_a.id),
                        "requested_qty": 3,
                        "requested_unit": "kg",
                    }
                ],
            },
        )
        assert create_resp.status_code == 201
        order_a_id = create_resp.json()["data"]["order_id"]
        item_a_id = create_resp.json()["data"]["items"][0]["item_id"]

        assert (
            client.patch(
                f"/api/v1/shopkeeper/orders/{order_a_id}/review",
                headers={"Authorization": f"Bearer {shop_a_token}"},
                json={
                    "items": [
                        {
                            "order_item_id": item_a_id,
                            "is_available": True,
                            "fulfilled_qty": "3",
                            "fulfilled_unit": "kg",
                        }
                    ]
                },
            ).status_code
            == 200
        )

        # Unauthenticated -> 401; Customer -> 403.
        assert (
            client.patch(
                f"/api/v1/shopkeeper/orders/{order_a_id}/manual-prices",
                json={"items": [{"order_item_id": item_a_id, "manual_line_amount": "120"}]},
            ).status_code
            == 401
        )
        assert (
            client.patch(
                f"/api/v1/shopkeeper/orders/{order_a_id}/manual-prices",
                headers={"Authorization": f"Bearer {cust_token}"},
                json={"items": [{"order_item_id": item_a_id, "manual_line_amount": "120"}]},
            ).status_code
            == 403
        )

        # Cross-store shopkeeper B -> 404 ORDER_NOT_FOUND without leaking data.
        cross_resp = client.patch(
            f"/api/v1/shopkeeper/orders/{order_a_id}/manual-prices",
            headers={"Authorization": f"Bearer {shop_b_token}"},
            json={"items": [{"order_item_id": item_a_id, "manual_line_amount": "120"}]},
        )
        assert cross_resp.status_code == 404
        assert cross_resp.json()["error"]["code"] == "ORDER_NOT_FOUND"

        # Non-existent order item ID in valid order -> 404 ORDER_ITEM_NOT_FOUND.
        missing_item_resp = client.patch(
            f"/api/v1/shopkeeper/orders/{order_a_id}/manual-prices",
            headers={"Authorization": f"Bearer {shop_a_token}"},
            json={
                "items": [
                    {"order_item_id": str(uuid.uuid4()), "manual_line_amount": "120"}
                ]
            },
        )
        assert missing_item_resp.status_code == 404
        assert missing_item_resp.json()["error"]["code"] == "ORDER_ITEM_NOT_FOUND"

        # Cancelled order -> 409 ORDER_CANCELLED.
        with session_factory() as db:
            ord_row = db.scalar(select(Order).where(Order.id == uuid.UUID(order_a_id)))
            assert ord_row is not None
            ord_row.is_cancelled = True
            db.commit()

        cancel_resp = client.patch(
            f"/api/v1/shopkeeper/orders/{order_a_id}/manual-prices",
            headers={"Authorization": f"Bearer {shop_a_token}"},
            json={"items": [{"order_item_id": item_a_id, "manual_line_amount": "120"}]},
        )
        assert cancel_resp.status_code == 409
        assert cancel_resp.json()["error"]["code"] == "ORDER_CANCELLED"

        # Invoiced order -> 409 ORDER_ALREADY_INVOICED.
        with session_factory() as db:
            ord_row = db.scalar(select(Order).where(Order.id == uuid.UUID(order_a_id)))
            assert ord_row is not None
            ord_row.is_cancelled = False
            db.add(
                Invoice(
                    store_id=store_a.id,
                    invoice_number="INV-000001",
                    invoice_source="APP_ORDER",
                    order_id=ord_row.id,
                    customer_id=cust_a.id,
                    is_walkin_cash_generic=False,
                    original_total=Decimal("120.00"),
                    created_by_user_id=shop_a_user.id,
                )
            )
            db.commit()

        invoiced_resp = client.patch(
            f"/api/v1/shopkeeper/orders/{order_a_id}/manual-prices",
            headers={"Authorization": f"Bearer {shop_a_token}"},
            json={"items": [{"order_item_id": item_a_id, "manual_line_amount": "140"}]},
        )
        assert invoiced_resp.status_code == 409
        assert invoiced_resp.json()["error"]["code"] == "ORDER_ALREADY_INVOICED"

        with session_factory() as db:
            item_row = db.scalar(select(OrderItem).where(OrderItem.id == uuid.UUID(item_a_id)))
            assert item_row is not None
            assert item_row.manual_line_amount is None
