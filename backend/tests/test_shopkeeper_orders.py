"""Automated integration tests for Phase 40 Shopkeeper Order Dashboard API."""

from collections.abc import Generator, Iterator
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
import uuid

from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine, make_url
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings, get_settings, load_validated_settings
from app.core.database import ensure_windows_libpq_available, get_db
from app.main import create_app
from app.models import Category, Customer, Order, Product, Store, User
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
    temp_db_name = f"smart_kirana_sk_ord_{uuid.uuid4().hex[:8]}"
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
            db.flush()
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
        cat = Category(
            store_id=store_id,
            name_en="Atta, Rice & Dal",
            name_hi="आटा, चावल और दाल",
            sort_order=1,
            is_system_seeded=True,
            is_active=True,
        )
        db.add(cat)
        db.flush()
        prod = Product(
            store_id=store_id,
            category_id=cat.id,
            name_en="Chakki Atta",
            name_hi="चक्की आटा",
            default_unit="kg",
            internal_reference_price=Decimal("40.00"),
            is_available=True,
            is_active=True,
        )
        db.add(prod)
        db.commit()
        db.refresh(prod)
        return prod


def _login(
    client: TestClient,
    *,
    store_id: uuid.UUID,
    mobile_number: str,
    pin: str,
) -> dict:
    resp = client.post(
        "/api/v1/auth/login",
        json={"store_id": str(store_id), "mobile_number": mobile_number, "pin": pin},
    )
    assert resp.status_code == 200
    return resp.json()["data"]


def test_shopkeeper_orders_auth_rbac_empty_and_store_isolation() -> None:
    """Verify JWT/SHOPKEEPER RBAC, empty store list, and strict store isolation."""
    clear_order_idempotency_cache()
    test_settings = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        OTP_DELIVERY_MODE="mock",
        JWT_SECRET_KEY="S" * 48,
    )

    with _isolated_migrated_db() as (_, session_factory):
        store_1 = _seed_store(
            session_factory, name_en="Store One", phone_number="+919800030001"
        )
        store_2 = _seed_store(
            session_factory, name_en="Store Two", phone_number="+919800030002"
        )

        _seed_user(
            session_factory,
            store_id=store_1.id,
            role="SHOPKEEPER",
            mobile_number="+919800030091",
            full_name="SK One",
            pin="1111",
        )
        _seed_user(
            session_factory,
            store_id=store_2.id,
            role="SHOPKEEPER",
            mobile_number="+919800030092",
            full_name="SK Two",
            pin="2222",
        )
        _, cust_1 = _seed_user(
            session_factory,
            store_id=store_1.id,
            role="CUSTOMER",
            mobile_number="+919800030011",
            full_name="Customer Alpha",
            pin="3333",
        )
        _, cust_2 = _seed_user(
            session_factory,
            store_id=store_2.id,
            role="CUSTOMER",
            mobile_number="+919800030022",
            full_name="Customer Beta",
            pin="4444",
        )
        assert cust_1 is not None and cust_2 is not None

        prod_1 = _seed_product(session_factory, store_id=store_1.id)
        prod_2 = _seed_product(session_factory, store_id=store_2.id)

        with _make_test_client(session_factory, test_settings) as client:
            # Missing / invalid JWT -> 401
            assert client.get("/api/v1/shopkeeper/orders").status_code == 401
            assert (
                client.get(
                    "/api/v1/shopkeeper/orders",
                    headers={"Authorization": "Bearer invalid.token"},
                ).status_code
                == 401
            )

            sk1_tok = _login(
                client, store_id=store_1.id, mobile_number="+919800030091", pin="1111"
            )
            sk2_tok = _login(
                client, store_id=store_2.id, mobile_number="+919800030092", pin="2222"
            )
            c1_tok = _login(
                client, store_id=store_1.id, mobile_number="+919800030011", pin="3333"
            )
            c2_tok = _login(
                client, store_id=store_2.id, mobile_number="+919800030022", pin="4444"
            )

            # Customer role forbidden -> 403
            assert (
                client.get(
                    "/api/v1/shopkeeper/orders",
                    headers={"Authorization": f"Bearer {c1_tok['access_token']}"},
                ).status_code
                == 403
            )

            sk1_headers = {"Authorization": f"Bearer {sk1_tok['access_token']}"}
            sk2_headers = {"Authorization": f"Bearer {sk2_tok['access_token']}"}

            # Empty order list on brand new store -> 200 OK with empty orders and valid meta
            empty_res = client.get("/api/v1/shopkeeper/orders", headers=sk1_headers)
            assert empty_res.status_code == 200
            empty_body = empty_res.json()
            assert empty_body["success"] is True
            assert empty_body["data"]["store_id"] == str(store_1.id)
            assert empty_body["data"]["orders"] == []
            assert empty_body["meta"] == {
                "page": 1,
                "page_size": 20,
                "total_items": 0,
                "total_pages": 0,
                "has_next": False,
                "has_previous": False,
            }

            # Customer 2 creates an order in Store 2
            o2_res = client.post(
                "/api/v1/customer/orders",
                headers={"Authorization": f"Bearer {c2_tok['access_token']}"},
                json={
                    "store_id": str(store_2.id),
                    "items": [
                        {
                            "item_type": "CATALOG",
                            "product_id": str(prod_2.id),
                            "requested_qty": "3",
                            "requested_unit": "kg",
                        }
                    ],
                },
            )
            assert o2_res.status_code == 201

            # Store 1 shopkeeper still sees 0 orders even if passing spoofed store_id query param!
            spoof_res = client.get(
                f"/api/v1/shopkeeper/orders?store_id={store_2.id}",
                headers=sk1_headers,
            )
            assert spoof_res.status_code == 200
            assert spoof_res.json()["data"]["store_id"] == str(store_1.id)
            assert spoof_res.json()["data"]["orders"] == []

            # Customer 1 creates a mixed order in Store 1 (2 items)
            o1_res = client.post(
                "/api/v1/customer/orders",
                headers={"Authorization": f"Bearer {c1_tok['access_token']}"},
                json={
                    "store_id": str(store_1.id),
                    "items": [
                        {
                            "item_type": "CATALOG",
                            "product_id": str(prod_1.id),
                            "requested_qty": "2",
                            "requested_unit": "kg",
                        },
                        {
                            "item_type": "CUSTOM_REQUEST",
                            "custom_product_name": "Fresh Paneer",
                            "requested_qty": "250",
                            "requested_unit": "gram",
                        },
                    ],
                },
            )
            assert o1_res.status_code == 201
            o1_data = o1_res.json()["data"]

            # Store 1 shopkeeper sees Store 1 order with essential summary fields and no customer PII
            list_1 = client.get("/api/v1/shopkeeper/orders", headers=sk1_headers)
            assert list_1.status_code == 200
            body_1 = list_1.json()
            assert len(body_1["data"]["orders"]) == 1
            summary = body_1["data"]["orders"][0]
            assert summary["order_id"] == o1_data["order_id"]
            assert summary["order_number"] == o1_data["order_number"]
            assert summary["store_id"] == str(store_1.id)
            assert summary["customer_display_name"] == "Customer Alpha"
            assert summary["item_count"] == 2
            assert "+919800030011" not in str(summary)
            assert "is_read" not in summary
            assert "items" not in summary

            # Store 2 shopkeeper sees only Store 2 order
            list_2 = client.get("/api/v1/shopkeeper/orders", headers=sk2_headers)
            assert list_2.status_code == 200
            assert len(list_2.json()["data"]["orders"]) == 1
            assert (
                list_2.json()["data"]["orders"][0]["customer_display_name"]
                == "Customer Beta"
            )


def test_shopkeeper_orders_deterministic_newest_first_ordering_and_pagination() -> None:
    """Verify deterministic newest-first ordering and multi-page pagination."""
    clear_order_idempotency_cache()
    test_settings = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        OTP_DELIVERY_MODE="mock",
        JWT_SECRET_KEY="T" * 48,
    )

    with _isolated_migrated_db() as (_, session_factory):
        store = _seed_store(
            session_factory, name_en="Kirana Paginated", phone_number="+919800040001"
        )
        _seed_user(
            session_factory,
            store_id=store.id,
            role="SHOPKEEPER",
            mobile_number="+919800040099",
            full_name="SK Paginated",
            pin="1111",
        )
        _, cust = _seed_user(
            session_factory,
            store_id=store.id,
            role="CUSTOMER",
            mobile_number="+919800040011",
            full_name="Paginated Customer",
            pin="2222",
        )
        assert cust is not None
        prod = _seed_product(session_factory, store_id=store.id)

        with _make_test_client(session_factory, test_settings) as client:
            c_tok = _login(
                client, store_id=store.id, mobile_number="+919800040011", pin="2222"
            )
            sk_tok = _login(
                client, store_id=store.id, mobile_number="+919800040099", pin="1111"
            )

            created_order_ids: list[str] = []
            for idx in range(3):
                r = client.post(
                    "/api/v1/customer/orders",
                    headers={"Authorization": f"Bearer {c_tok['access_token']}"},
                    json={
                        "store_id": str(store.id),
                        "items": [
                            {
                                "item_type": "CATALOG",
                                "product_id": str(prod.id),
                                "requested_qty": str(idx + 1),
                                "requested_unit": "kg",
                            }
                        ],
                    },
                )
                assert r.status_code == 201
                created_order_ids.append(r.json()["data"]["order_id"])

            # Space created_at explicitly in DB so newest-first order is strictly deterministic
            base_time = datetime(2026, 12, 12, 1, 0, 0, tzinfo=timezone.utc)
            with session_factory() as db:
                for idx, oid in enumerate(created_order_ids):
                    order_row = db.get(Order, uuid.UUID(oid))
                    assert order_row is not None
                    order_row.created_at = base_time + timedelta(minutes=idx * 5)
                db.commit()

            sk_headers = {"Authorization": f"Bearer {sk_tok['access_token']}"}
            p1 = client.get(
                "/api/v1/shopkeeper/orders?page=1&page_size=2", headers=sk_headers
            )
            assert p1.status_code == 200
            b1 = p1.json()
            assert [o["order_id"] for o in b1["data"]["orders"]] == [
                created_order_ids[2],
                created_order_ids[1],
            ]
            assert b1["meta"] == {
                "page": 1,
                "page_size": 2,
                "total_items": 3,
                "total_pages": 2,
                "has_next": True,
                "has_previous": False,
            }

            p2 = client.get(
                "/api/v1/shopkeeper/orders?page=2&page_size=2", headers=sk_headers
            )
            assert p2.status_code == 200
            b2 = p2.json()
            assert [o["order_id"] for o in b2["data"]["orders"]] == [
                created_order_ids[0]
            ]
            assert b2["meta"] == {
                "page": 2,
                "page_size": 2,
                "total_items": 3,
                "total_pages": 2,
                "has_next": False,
                "has_previous": True,
            }
