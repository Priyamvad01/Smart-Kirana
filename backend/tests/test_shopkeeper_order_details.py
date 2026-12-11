"""Automated integration tests for Phase 42 Shopkeeper Order Details & Customer Info API."""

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
from app.models import Category, Customer, Notification, Order, Product, Store, User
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
    temp_db_name = f"smart_kirana_orddet_{uuid.uuid4().hex[:8]}"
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


def test_shopkeeper_order_details_success_catalog_custom_and_read_preservation() -> None:
    """Verify complete read-only order details, trusted catalog data, custom requests, and no side effects."""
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
        _, customer = _seed_user(
            session_factory,
            store_id=store.id,
            role="CUSTOMER",
            mobile_number="+919811112222",
            full_name="Asha Devi",
            pin="5678",
        )
        assert customer is not None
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
                "Idempotency-Key": "phase42-details-1",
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
                        "custom_product_name": "Fresh Dairy Paneer",
                        "requested_qty": 250,
                        "requested_unit": "gram",
                        "notes": "Fresh morning batch",
                    },
                    {
                        "item_type": "CUSTOM_REQUEST",
                        "product_id": None,
                        "custom_product_name": "Loose Haldi Powder",
                        "notes": "Small pouch if available",
                    },
                ],
            },
        )
        assert create_resp.status_code == 201, create_resp.text
        order_id = create_resp.json()["data"]["order_id"]
        order_number = create_resp.json()["data"]["order_number"]

        # Update DB catalog product name to confirm trusted DB catalog lookup wins.
        with session_factory() as db:
            db_prod = db.scalar(select(Product).where(Product.id == product.id))
            assert db_prod is not None
            db_prod.name_en = "Sharbati Chakki Atta"
            db_prod.name_hi = "शर्बती चक्की आटा"
            db.commit()

        detail_resp = client.get(
            f"/api/v1/shopkeeper/orders/{order_id}",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        assert detail_resp.status_code == 200, detail_resp.text
        body = detail_resp.json()
        assert body["success"] is True

        data = body["data"]
        assert data["order_id"] == order_id
        assert data["order_number"] == order_number
        assert data["store_id"] == str(store.id)
        assert data["item_count"] == 3
        assert data["created_at"]

        assert data["customer"] == {
            "customer_id": str(customer.id),
            "display_name": "Asha Devi",
            "mobile_number": "+919811112222",
            "is_walkin_cash_generic": False,
            "is_customer_available": True,
        }

        items = data["items"]
        assert len(items) == 3

        assert items[0]["item_type"] == "CATALOG"
        assert items[0]["product_id"] == str(product.id)
        assert items[0]["item_name_en"] == "Sharbati Chakki Atta"
        assert items[0]["item_name_hi"] == "शर्बती चक्की आटा"
        assert Decimal(str(items[0]["requested_qty"])) == Decimal("5.000")
        assert items[0]["requested_unit"] == "kg"
        assert items[0]["is_quantity_specified"] is True
        assert items[0]["is_available"] is True
        assert items[0]["fulfilled_qty"] is None
        assert items[0]["fulfilled_unit"] is None
        assert items[0]["manual_line_amount"] is None
        assert items[0]["notes"] is None

        assert items[1]["item_type"] == "CUSTOM_REQUEST"
        assert items[1]["product_id"] is None
        assert items[1]["item_name_en"] == "Fresh Dairy Paneer"
        assert items[1]["item_name_hi"] is None
        assert Decimal(str(items[1]["requested_qty"])) == Decimal("250.000")
        assert items[1]["requested_unit"] == "gram"
        assert items[1]["is_quantity_specified"] is True
        assert items[1]["notes"] == "Fresh morning batch"

        assert items[2]["item_type"] == "CUSTOM_REQUEST"
        assert items[2]["product_id"] is None
        assert items[2]["item_name_en"] == "Loose Haldi Powder"
        assert items[2]["is_quantity_specified"] is False
        assert items[2]["notes"] == "Small pouch if available"

        # Ensure sensitive/financial/tracking fields are never leaked.
        serialized = str(body).lower()
        for forbidden_key in (
            "pin_hash",
            "internal_reference_price",
            "access_token",
            "refresh_token",
        ):
            assert forbidden_key not in serialized

        # Ensure opening read-only Order Details does NOT modify Phase 41 notification read status.
        with session_factory() as db:
            order_row = db.scalar(select(Order).where(Order.id == uuid.UUID(order_id)))
            notif_row = db.scalar(
                select(Notification).where(
                    Notification.store_id == store.id,
                    Notification.reference_id == uuid.UUID(order_id),
                )
            )
            assert order_row is not None and order_row.is_read is False
            assert notif_row is not None and notif_row.is_read is False


def test_shopkeeper_order_details_empty_items_and_missing_customer_info_handled_safely() -> None:
    """Safely handle empty order items and blank/missing customer profiles within DB constraints."""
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
        # Note: PostgreSQL trigger fn_reject_generic_walkin_shopping_or_order forbids
        # generic walk-in rows from owning orders; verify blank display-name + empty-items handling.
        with session_factory() as db:
            minimal_cust = Customer(
                store_id=store.id,
                user_id=None,
                full_name="   ",
                mobile_number="+919877776666",
                is_walkin_cash_generic=False,
                is_active=True,
            )
            db.add(minimal_cust)
            db.flush()
            empty_order = Order(
                store_id=store.id,
                customer_id=minimal_cust.id,
                order_number="ORD-000999",
            )
            db.add(empty_order)
            db.commit()
            db.refresh(empty_order)
            empty_order_id = str(empty_order.id)

        client = _make_test_client(session_factory, test_settings)
        shop_token = _login_user(
            client, store_id=store.id, mobile_number="+919876543210", pin="1234"
        )

        resp = client.get(
            f"/api/v1/shopkeeper/orders/{empty_order_id}",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        assert resp.status_code == 200, resp.text
        data = resp.json()["data"]
        assert data["item_count"] == 0
        assert data["items"] == []
        assert data["customer"]["display_name"] == "Customer"
        assert data["customer"]["mobile_number"] == "+919877776666"
        assert data["customer"]["is_walkin_cash_generic"] is False
        assert data["customer"]["is_customer_available"] is True


def test_shopkeeper_order_details_rbac_404_and_cross_store_isolation() -> None:
    """Enforce 401/403 RBAC and identical 404 responses for missing or cross-store orders."""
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
        product_a = _seed_product(session_factory, store_id=store_a.id)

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
                "Idempotency-Key": "phase42-iso-1",
            },
            json={
                "store_id": str(store_a.id),
                "items": [
                    {
                        "item_type": "CATALOG",
                        "product_id": str(product_a.id),
                        "requested_qty": 2,
                        "requested_unit": "kg",
                    }
                ],
            },
        )
        assert create_resp.status_code == 201
        order_a_id = create_resp.json()["data"]["order_id"]

        # Unauthenticated -> 401.
        assert (
            client.get(f"/api/v1/shopkeeper/orders/{order_a_id}").status_code == 401
        )

        # Customer JWT -> 403.
        assert (
            client.get(
                f"/api/v1/shopkeeper/orders/{order_a_id}",
                headers={"Authorization": f"Bearer {cust_token}"},
            ).status_code
            == 403
        )

        # Cross-store access by Store B shopkeeper MUST return 404 without leaking existence.
        cross_store_resp = client.get(
            f"/api/v1/shopkeeper/orders/{order_a_id}",
            headers={"Authorization": f"Bearer {shop_b_token}"},
        )
        missing_resp = client.get(
            f"/api/v1/shopkeeper/orders/{uuid.uuid4()}",
            headers={"Authorization": f"Bearer {shop_a_token}"},
        )
        assert cross_store_resp.status_code == 404
        assert missing_resp.status_code == 404
        assert cross_store_resp.json()["error"]["code"] == "ORDER_NOT_FOUND"
        assert missing_resp.json()["error"]["code"] == "ORDER_NOT_FOUND"
        assert cross_store_resp.json()["message"] == missing_resp.json()["message"]
