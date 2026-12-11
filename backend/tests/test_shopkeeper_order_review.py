"""Automated integration tests for Phase 45 Order Quantity & Availability Review APIs."""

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
from app.models import Category, Customer, Invoice, Order, OrderItem, Product, Store, User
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
    temp_db_name = f"smart_kirana_rev_{uuid.uuid4().hex[:8]}"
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
    name_en: str = "Chakki Atta",
    name_hi: str = "चक्की आटा",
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
            name_en=name_en,
            name_hi=name_hi,
            default_unit="kg",
            internal_reference_price=Decimal("45.00"),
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


def test_shopkeeper_order_review_adjusts_qty_marks_unavailable_and_preserves_custom_requests() -> None:
    """Verify catalog & custom request review, original quantity preservation, validation, and zero pricing."""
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
        product = _seed_product(session_factory, store_id=store.id)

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
                "Idempotency-Key": "phase45-rev-1",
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
                        "requested_qty": 2,
                        "requested_unit": "packet",
                        "notes": "Morning stock",
                    },
                    {
                        "item_type": "CUSTOM_REQUEST",
                        "product_id": None,
                        "custom_product_name": "Loose Haldi",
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
        custom_specified_id = details["items"][1]["order_item_id"]
        custom_unspecified_id = details["items"][2]["order_item_id"]

        # 1. Invalid payloads rejected (positive qty for unavailable, <=0 for available, extra fields, missing unit for unspecified custom).
        for bad_item in (
            {
                "order_item_id": cat_item_id,
                "is_available": False,
                "fulfilled_qty": "2",
            },
            {
                "order_item_id": cat_item_id,
                "is_available": True,
                "fulfilled_qty": "0",
                "fulfilled_unit": "kg",
            },
            {
                "order_item_id": cat_item_id,
                "is_available": True,
                "fulfilled_qty": "-1",
                "fulfilled_unit": "kg",
            },
            {
                "order_item_id": cat_item_id,
                "is_available": True,
                "fulfilled_qty": "1.2345",
                "fulfilled_unit": "kg",
            },
        ):
            assert (
                client.patch(
                    f"/api/v1/shopkeeper/orders/{order_id}/review",
                    headers={"Authorization": f"Bearer {shop_token}"},
                    json={"items": [bad_item]},
                ).status_code
                == 422
            )

        assert (
            client.patch(
                f"/api/v1/shopkeeper/orders/{order_id}/review",
                headers={"Authorization": f"Bearer {shop_token}"},
                json={
                    "items": [
                        {
                            "order_item_id": custom_unspecified_id,
                            "is_available": True,
                            "fulfilled_qty": "250",
                        }
                    ]
                },
            ).status_code
            == 422
        )

        # Duplicate item in single PATCH rejected.
        assert (
            client.patch(
                f"/api/v1/shopkeeper/orders/{order_id}/review",
                headers={"Authorization": f"Bearer {shop_token}"},
                json={
                    "items": [
                        {"order_item_id": cat_item_id, "is_available": False},
                        {"order_item_id": cat_item_id, "is_available": False},
                    ]
                },
            ).status_code
            == 422
        )

        # 2. Valid review: reduce catalog qty (5 kg -> 3.5 kg), mark custom specified unavailable, review custom unspecified with explicit unit.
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
                        "order_item_id": custom_specified_id,
                        "is_available": False,
                    },
                    {
                        "order_item_id": custom_unspecified_id,
                        "is_available": True,
                        "fulfilled_qty": "250",
                        "fulfilled_unit": "gram",
                    },
                ]
            },
        )
        assert rev_resp.status_code == 200, rev_resp.text
        updated = rev_resp.json()["data"]["items"]

        # Original requested_qty & requested_unit stay untouched while fulfilled values persist cleanly.
        assert Decimal(str(updated[0]["requested_qty"])) == Decimal("5.000")
        assert updated[0]["requested_unit"] == "kg"
        assert updated[0]["is_available"] is True
        assert Decimal(str(updated[0]["fulfilled_qty"])) == Decimal("3.500")
        assert updated[0]["fulfilled_unit"] == "kg"

        assert updated[1]["item_type"] == "CUSTOM_REQUEST"
        assert updated[1]["product_id"] is None
        assert Decimal(str(updated[1]["requested_qty"])) == Decimal("2.000")
        assert updated[1]["requested_unit"] == "packet"
        assert updated[1]["is_available"] is False
        assert updated[1]["fulfilled_qty"] is None
        assert updated[1]["fulfilled_unit"] is None

        assert updated[2]["item_type"] == "CUSTOM_REQUEST"
        assert updated[2]["product_id"] is None
        assert updated[2]["is_quantity_specified"] is False
        assert updated[2]["is_available"] is True
        assert Decimal(str(updated[2]["fulfilled_qty"])) == Decimal("250.000")
        assert updated[2]["fulfilled_unit"] == "gram"

        # Verify manual_line_amount stayed NULL and custom requests were NOT added to products table.
        with session_factory() as db:
            db_items = db.scalars(
                select(OrderItem).where(OrderItem.order_id == uuid.UUID(order_id))
            ).all()
            assert all(item.manual_line_amount is None for item in db_items)
            all_products = db.scalars(
                select(Product).where(Product.store_id == store.id)
            ).all()
            assert len(all_products) == 1


def test_shopkeeper_order_review_isolation_rbac_cancelled_and_invoiced_guards() -> None:
    """Enforce 401/403 RBAC, 404 cross-store isolation, and locks on cancelled/invoiced orders."""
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
                "Idempotency-Key": "phase45-iso-1",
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

        # Unauthenticated -> 401; Customer -> 403.
        assert (
            client.patch(
                f"/api/v1/shopkeeper/orders/{order_a_id}/review",
                json={"items": [{"order_item_id": item_a_id, "is_available": False}]},
            ).status_code
            == 401
        )
        assert (
            client.patch(
                f"/api/v1/shopkeeper/orders/{order_a_id}/review",
                headers={"Authorization": f"Bearer {cust_token}"},
                json={"items": [{"order_item_id": item_a_id, "is_available": False}]},
            ).status_code
            == 403
        )

        # Cross-store shopkeeper B -> 404 ORDER_NOT_FOUND without leaking data.
        assert (
            client.patch(
                f"/api/v1/shopkeeper/orders/{order_a_id}/review",
                headers={"Authorization": f"Bearer {shop_b_token}"},
                json={"items": [{"order_item_id": item_a_id, "is_available": False}]},
            ).status_code
            == 404
        )

        # Mark order cancelled in DB -> 409 ORDER_CANCELLED, then clear cancel + insert invoice -> 409 ORDER_ALREADY_INVOICED.
        with session_factory() as db:
            ord_row = db.scalar(select(Order).where(Order.id == uuid.UUID(order_a_id)))
            assert ord_row is not None
            ord_row.is_cancelled = True
            db.commit()

        cancel_resp = client.patch(
            f"/api/v1/shopkeeper/orders/{order_a_id}/review",
            headers={"Authorization": f"Bearer {shop_a_token}"},
            json={"items": [{"order_item_id": item_a_id, "is_available": False}]},
        )
        assert cancel_resp.status_code == 409
        assert cancel_resp.json()["error"]["code"] == "ORDER_CANCELLED"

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
                    original_total=Decimal("150.00"),
                    created_by_user_id=shop_a_user.id,
                )
            )
            db.commit()

        invoiced_resp = client.patch(
            f"/api/v1/shopkeeper/orders/{order_a_id}/review",
            headers={"Authorization": f"Bearer {shop_a_token}"},
            json={"items": [{"order_item_id": item_a_id, "is_available": False}]},
        )
        assert invoiced_resp.status_code == 409
        assert invoiced_resp.json()["error"]["code"] == "ORDER_ALREADY_INVOICED"
