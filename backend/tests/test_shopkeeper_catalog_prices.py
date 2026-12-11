"""Automated integration tests for Phase 44 Add, Edit & Manage Product Prices APIs."""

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
from app.models import Customer, OrderItem, Store, User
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
    temp_db_name = f"smart_kirana_prc_{uuid.uuid4().hex[:8]}"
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


def test_shopkeeper_product_price_crud_validation_and_customer_privacy() -> None:
    """Verify non-negative price creation/updates/clearing, validation, and zero customer/billing exposure."""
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

        client = _make_test_client(session_factory, test_settings)
        shop_token = _login_user(
            client, store_id=store.id, mobile_number="+919876543210", pin="1234"
        )
        cust_token = _login_user(
            client, store_id=store.id, mobile_number="+919811112222", pin="5678"
        )

        cats = client.get(
            "/api/v1/shopkeeper/categories",
            headers={"Authorization": f"Bearer {shop_token}"},
        ).json()["data"]["categories"]
        atta_cat_id = cats[0]["id"]

        # 1. Invalid prices rejected cleanly (negative, >2 decimals, non-numeric, boolean, overflow).
        for bad_price in (-1, "-0.01", "12.345", "abc", True, "99999999999.00"):
            bad_create = client.post(
                "/api/v1/shopkeeper/products",
                headers={"Authorization": f"Bearer {shop_token}"},
                json={
                    "category_id": atta_cat_id,
                    "name_en": "Chakki Atta",
                    "name_hi": "चक्की आटा",
                    "default_unit": "kg",
                    "internal_reference_price": bad_price,
                },
            )
            assert bad_create.status_code == 422, f"Expected 422 for {bad_price}"

        # 2. Create product with initial valid price -> formatted to 2 decimals.
        create_resp = client.post(
            "/api/v1/shopkeeper/products",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={
                "category_id": atta_cat_id,
                "name_en": "Chakki Atta",
                "name_hi": "चक्की आटा",
                "default_unit": "kg",
                "internal_reference_price": "145.5",
            },
        )
        assert create_resp.status_code == 201, create_resp.text
        created = create_resp.json()["data"]
        product_id = created["id"]
        assert Decimal(str(created["internal_reference_price"])) == Decimal("145.50")

        # 3. Dedicated PATCH /products/{id}/price validates negative/3dp and updates cleanly (including 0.00).
        for bad_price in ("-5", "10.999", "invalid"):
            assert (
                client.patch(
                    f"/api/v1/shopkeeper/products/{product_id}/price",
                    headers={"Authorization": f"Bearer {shop_token}"},
                    json={"internal_reference_price": bad_price},
                ).status_code
                == 422
            )

        zero_resp = client.patch(
            f"/api/v1/shopkeeper/products/{product_id}/price",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={"internal_reference_price": "0"},
        )
        assert zero_resp.status_code == 200
        assert Decimal(str(zero_resp.json()["data"]["internal_reference_price"])) == Decimal(
            "0.00"
        )

        # Updating another field via PATCH preserves existing saved price unless explicitly cleared.
        keep_resp = client.patch(
            f"/api/v1/shopkeeper/products/{product_id}",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={"default_unit": "packet"},
        )
        assert keep_resp.status_code == 200
        assert Decimal(str(keep_resp.json()["data"]["internal_reference_price"])) == Decimal(
            "0.00"
        )

        update_resp = client.patch(
            f"/api/v1/shopkeeper/products/{product_id}/price",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={"internal_reference_price": "168.75"},
        )
        assert update_resp.status_code == 200
        assert Decimal(str(update_resp.json()["data"]["internal_reference_price"])) == Decimal(
            "168.75"
        )

        # Shopkeeper list exposes saved price cleanly.
        shop_list = client.get(
            "/api/v1/shopkeeper/products",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        assert shop_list.status_code == 200
        assert Decimal(
            str(shop_list.json()["data"]["products"][0]["internal_reference_price"])
        ) == Decimal("168.75")

        # 4. Customer Catalog NEVER exposes prices!
        cust_catalog = client.get(
            "/api/v1/customer/catalog",
            headers={"Authorization": f"Bearer {cust_token}"},
        )
        assert cust_catalog.status_code == 200
        cust_prod = cust_catalog.json()["data"]["products"][0]
        assert "internal_reference_price" not in cust_prod
        assert "168.75" not in str(cust_catalog.json())

        # 5. Creating a customer order NEVER uses internal_reference_price to populate manual_line_amount.
        order_resp = client.post(
            "/api/v1/customer/orders",
            headers={
                "Authorization": f"Bearer {cust_token}",
                "Idempotency-Key": "phase44-privacy-1",
            },
            json={
                "store_id": str(store.id),
                "items": [
                    {
                        "item_type": "CATALOG",
                        "product_id": product_id,
                        "requested_qty": 2,
                        "requested_unit": "packet",
                    }
                ],
            },
        )
        assert order_resp.status_code == 201
        order_id = order_resp.json()["data"]["order_id"]

        with session_factory() as db:
            order_item = db.scalar(
                select(OrderItem).where(OrderItem.order_id == uuid.UUID(order_id))
            )
            assert order_item is not None
            assert order_item.manual_line_amount is None

        # Order detail endpoint also never exposes product reference prices.
        order_detail = client.get(
            f"/api/v1/shopkeeper/orders/{order_id}",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        assert order_detail.status_code == 200
        assert "168.75" not in str(order_detail.json())
        assert "internal_reference_price" not in str(order_detail.json())

        # 6. Clear price explicitly with null.
        clear_resp = client.patch(
            f"/api/v1/shopkeeper/products/{product_id}/price",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={"internal_reference_price": None},
        )
        assert clear_resp.status_code == 200
        assert clear_resp.json()["data"]["internal_reference_price"] is None


def test_shopkeeper_product_price_rbac_and_cross_store_isolation() -> None:
    """Enforce 401/403 RBAC and strict cross-store isolation on product price endpoints."""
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

        client = _make_test_client(session_factory, test_settings)
        shop_a = _login_user(
            client, store_id=store_a.id, mobile_number="+919800000001", pin="1111"
        )
        shop_b = _login_user(
            client, store_id=store_b.id, mobile_number="+919800000002", pin="2222"
        )
        cust_a = _login_user(
            client, store_id=store_a.id, mobile_number="+919800000003", pin="3333"
        )

        cats_a = client.get(
            "/api/v1/shopkeeper/categories",
            headers={"Authorization": f"Bearer {shop_a}"},
        ).json()["data"]["categories"]

        prod_a_id = client.post(
            "/api/v1/shopkeeper/products",
            headers={"Authorization": f"Bearer {shop_a}"},
            json={
                "category_id": cats_a[0]["id"],
                "name_en": "Basmati Rice",
                "name_hi": "बासमती चावल",
                "default_unit": "kg",
                "internal_reference_price": "120.00",
            },
        ).json()["data"]["id"]

        # Unauthenticated -> 401.
        assert (
            client.patch(
                f"/api/v1/shopkeeper/products/{prod_a_id}/price",
                json={"internal_reference_price": "99.00"},
            ).status_code
            == 401
        )

        # Customer role -> 403.
        assert (
            client.patch(
                f"/api/v1/shopkeeper/products/{prod_a_id}/price",
                headers={"Authorization": f"Bearer {cust_a}"},
                json={"internal_reference_price": "99.00"},
            ).status_code
            == 403
        )

        # Cross-store shopkeeper B cannot modify Store A's product price -> 404.
        cross_resp = client.patch(
            f"/api/v1/shopkeeper/products/{prod_a_id}/price",
            headers={"Authorization": f"Bearer {shop_b}"},
            json={"internal_reference_price": "1.00"},
        )
        assert cross_resp.status_code == 404
        assert cross_resp.json()["error"]["code"] == "PRODUCT_NOT_FOUND"

        # Store A price remains untouched at 120.00.
        verify_a = client.get(
            "/api/v1/shopkeeper/products",
            headers={"Authorization": f"Bearer {shop_a}"},
        )
        assert Decimal(
            str(verify_a.json()["data"]["products"][0]["internal_reference_price"])
        ) == Decimal("120.00")
