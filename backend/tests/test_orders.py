"""Automated unit and PostgreSQL 19 integration tests for Phase 38 Order Creation & Storage."""

from collections.abc import Generator, Iterator
from contextlib import contextmanager
from decimal import Decimal
from pathlib import Path
import uuid

from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from pydantic import ValidationError
import pytest
from sqlalchemy import create_engine, func, select, text
from sqlalchemy.engine import Engine, make_url
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings, get_settings, load_validated_settings
from app.core.database import ensure_windows_libpq_available, get_db
from app.main import create_app
from app.models import (
    Category,
    Customer,
    Invoice,
    Notification,
    NotificationOutbox,
    Order,
    OrderItem,
    Product,
    Store,
    User,
)
from app.schemas.orders import CustomerOrderCreateRequest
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
    temp_db_name = f"smart_kirana_ord_test_{uuid.uuid4().hex[:8]}"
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
    """Create a FastAPI TestClient wired to the isolated PostgreSQL session factory."""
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
    name_en: str = "Smart Kirana",
    phone_number: str = "+919876543210",
    is_active: bool = True,
) -> Store:
    with session_factory() as db:
        store = Store(
            name_en=name_en,
            name_hi="स्मार्ट किराना",
            owner_name="Store Owner",
            phone_number=phone_number,
            address_line="Station Road",
            opening_hours="07:00 AM - 09:00 PM",
            is_active=is_active,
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


def _seed_category_and_products(
    session_factory: sessionmaker[Session],
    *,
    store_id: uuid.UUID,
) -> dict[str, Product]:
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

        atta = Product(
            store_id=store_id,
            category_id=cat.id,
            name_en="Chakki Fresh Atta",
            name_hi="चक्की फ्रेश आटा",
            default_unit="kg",
            internal_reference_price=Decimal("42.00"),
            is_available=True,
            is_active=True,
        )
        rice = Product(
            store_id=store_id,
            category_id=cat.id,
            name_en="Basmati Rice",
            name_hi="बासमती चावल",
            default_unit="kg",
            internal_reference_price=Decimal("95.00"),
            is_available=True,
            is_active=True,
        )
        out_of_stock = Product(
            store_id=store_id,
            category_id=cat.id,
            name_en="Sugar",
            name_hi="चीनी",
            default_unit="kg",
            internal_reference_price=Decimal("46.00"),
            is_available=False,
            is_active=True,
        )
        archived = Product(
            store_id=store_id,
            category_id=cat.id,
            name_en="Archived Pulses",
            name_hi="पुरानी दाल",
            default_unit="kg",
            is_available=True,
            is_active=False,
        )
        db.add_all([atta, rice, out_of_stock, archived])
        db.commit()
        for prod in (atta, rice, out_of_stock, archived):
            db.refresh(prod)
        return {
            "atta": atta,
            "rice": rice,
            "out_of_stock": out_of_stock,
            "archived": archived,
        }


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


def test_order_create_schema_validation_rejects_malformed_and_spoofed_fields() -> None:
    """Validate CustomerOrderCreateRequest accepts valid items and rejects bad inputs."""
    store_id = uuid.uuid4()
    prod_id = uuid.uuid4()

    valid = CustomerOrderCreateRequest(
        store_id=store_id,
        items=[  # type: ignore[arg-type]
            {
                "item_type": "CATALOG",
                "product_id": str(prod_id),
                "requested_qty": "2.5",
                "requested_unit": "kg",
            },
            {
                "item_type": "CUSTOM_REQUEST",
                "product_id": None,
                "custom_product_name": "Fresh Paneer",
                "requested_qty": None,
                "requested_unit": None,
                "notes": "Malai paneer",
            },
        ],
    )
    assert len(valid.items) == 2

    invalid_payloads = [
        {"store_id": str(store_id), "items": []},
        {
            "store_id": str(store_id),
            "customer_id": str(uuid.uuid4()),
            "items": [
                {
                    "item_type": "CUSTOM_REQUEST",
                    "custom_product_name": "Paneer",
                }
            ],
        },
        {
            "store_id": str(store_id),
            "items": [
                {
                    "item_type": "CATALOG",
                    "product_id": str(prod_id),
                    "requested_qty": "0",
                    "requested_unit": "kg",
                }
            ],
        },
        {
            "store_id": str(store_id),
            "items": [
                {
                    "item_type": "CATALOG",
                    "product_id": str(prod_id),
                    "requested_qty": "1.2345",
                    "requested_unit": "kg",
                }
            ],
        },
        {
            "store_id": str(store_id),
            "items": [
                {
                    "item_type": "CUSTOM_REQUEST",
                    "custom_product_name": "   ",
                }
            ],
        },
        {
            "store_id": str(store_id),
            "items": [
                {
                    "item_type": "CUSTOM_REQUEST",
                    "custom_product_name": "Desi Ghee",
                    "requested_qty": "2",
                    "requested_unit": None,
                }
            ],
        },
    ]
    for bad in invalid_payloads:
        with pytest.raises(ValidationError):
            CustomerOrderCreateRequest(**bad)  # type: ignore[arg-type]


def test_customer_order_creation_catalog_custom_mixed_and_trusted_db_names() -> None:
    """Verify catalog-only, custom-only, and mixed orders persist atomically with trusted names."""
    clear_order_idempotency_cache()
    test_settings = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        OTP_DELIVERY_MODE="mock",
        JWT_SECRET_KEY="O" * 48,
    )

    with _isolated_migrated_db() as (_, session_factory):
        store = _seed_store(session_factory)
        _seed_user(
            session_factory,
            store_id=store.id,
            role="SHOPKEEPER",
            mobile_number="+919811110009",
            full_name="Ramesh Shopkeeper",
            pin="9999",
        )
        _, customer = _seed_user(
            session_factory,
            store_id=store.id,
            role="CUSTOMER",
            mobile_number="+919811110001",
            full_name="Asha Verma",
            pin="1234",
        )
        assert customer is not None
        products = _seed_category_and_products(session_factory, store_id=store.id)

        with _make_test_client(session_factory, test_settings) as client:
            tokens = _login(
                client,
                store_id=store.id,
                mobile_number="+919811110001",
                pin="1234",
            )
            headers = {"Authorization": f"Bearer {tokens['access_token']}"}

            # 1. Catalog-only order: client tries passing tampered item_name_en -> backend uses DB name!
            cat_resp = client.post(
                "/api/v1/customer/orders",
                headers=headers,
                json={
                    "store_id": str(store.id),
                    "items": [
                        {
                            "item_type": "CATALOG",
                            "product_id": str(products["atta"].id),
                            "item_name_en": "SPOOFED FREE GOLD",
                            "item_name_hi": "नकली नाम",
                            "requested_qty": "5",
                            "requested_unit": "kg",
                        }
                    ],
                },
            )
            assert cat_resp.status_code == 201
            cat_body = cat_resp.json()
            assert cat_body["success"] is True
            cat_data = cat_body["data"]
            assert cat_data["order_number"] == "ORD-000001"
            assert cat_data["store_id"] == str(store.id)
            assert cat_data["customer_id"] == str(customer.id)
            assert cat_data["item_count"] == 1
            assert cat_data["items"][0]["item_name_en"] == "Chakki Fresh Atta"
            assert cat_data["items"][0]["item_name_hi"] == "चक्की फ्रेश आटा"
            assert "internal_reference_price" not in cat_data["items"][0]
            assert "manual_line_amount" not in cat_data["items"][0]

            # 2. Custom-request-only order (one with qty/unit, one omitting qty/unit)
            cust_resp = client.post(
                "/api/v1/customer/orders",
                headers=headers,
                json={
                    "store_id": str(store.id),
                    "items": [
                        {
                            "item_type": "CUSTOM_REQUEST",
                            "product_id": None,
                            "custom_product_name": "Fresh Paneer",
                            "requested_qty": "500",
                            "requested_unit": "gram",
                            "notes": "Low fat",
                        },
                        {
                            "item_type": "CUSTOM_REQUEST",
                            "product_id": None,
                            "custom_product_name": "देसी गुड़",
                            "requested_qty": None,
                            "requested_unit": None,
                            "notes": None,
                        },
                    ],
                },
            )
            assert cust_resp.status_code == 201
            cust_data = cust_resp.json()["data"]
            assert cust_data["order_number"] == "ORD-000002"
            assert cust_data["items"][0]["is_quantity_specified"] is True
            assert cust_data["items"][0]["requested_unit"] == "gram"
            assert cust_data["items"][0]["notes"] == "Low fat"
            assert cust_data["items"][1]["is_quantity_specified"] is False
            assert cust_data["items"][1]["product_id"] is None

            # 3. Mixed catalog + custom request order
            mixed_resp = client.post(
                "/api/v1/customer/orders",
                headers=headers,
                json={
                    "store_id": str(store.id),
                    "items": [
                        {
                            "item_type": "CATALOG",
                            "product_id": str(products["rice"].id),
                            "requested_qty": "2.5",
                            "requested_unit": "kg",
                        },
                        {
                            "item_type": "CUSTOM_REQUEST",
                            "product_id": None,
                            "custom_product_name": "Kala Namak",
                            "requested_qty": "1",
                            "requested_unit": "packet",
                            "notes": "Crystal form",
                        },
                    ],
                },
            )
            assert mixed_resp.status_code == 201
            mixed_data = mixed_resp.json()["data"]
            assert mixed_data["order_number"] == "ORD-000003"
            assert mixed_data["item_count"] == 2

        with session_factory() as db:
            # Verify official products table untouched (no custom requests added as products)
            assert db.scalar(select(func.count()).select_from(Product)) == 4
            assert db.scalar(select(func.count()).select_from(Order)) == 3
            assert db.scalar(select(func.count()).select_from(OrderItem)) == 5
            # No invoices created; 3 orders generated 3 individual shopkeeper notifications
            assert db.scalar(select(func.count()).select_from(Invoice)) == 0
            assert db.scalar(select(func.count()).select_from(Notification)) == 3
            assert db.scalar(select(func.count()).select_from(NotificationOutbox)) == 3


def test_order_creation_auth_isolation_atomic_rollback_and_idempotency() -> None:
    """Verify JWT/RBAC, cross-store checks, atomic rollback on failure, and Idempotency-Key."""
    clear_order_idempotency_cache()
    test_settings = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        OTP_DELIVERY_MODE="mock",
        JWT_SECRET_KEY="P" * 48,
    )

    with _isolated_migrated_db() as (_, session_factory):
        store_1 = _seed_store(session_factory, name_en="Store One", phone_number="+919800000001")
        store_2 = _seed_store(session_factory, name_en="Store Two", phone_number="+919800000002")

        _, cust_1 = _seed_user(
            session_factory,
            store_id=store_1.id,
            role="CUSTOMER",
            mobile_number="+919822220001",
            full_name="Customer One",
            pin="1111",
        )
        _seed_user(
            session_factory,
            store_id=store_1.id,
            role="SHOPKEEPER",
            mobile_number="+919822220009",
            full_name="Shopkeeper One",
            pin="2222",
        )
        _, cust_2 = _seed_user(
            session_factory,
            store_id=store_2.id,
            role="CUSTOMER",
            mobile_number="+919822220002",
            full_name="Customer Two",
            pin="3333",
        )
        _seed_user(
            session_factory,
            store_id=store_2.id,
            role="SHOPKEEPER",
            mobile_number="+919822220099",
            full_name="Shopkeeper Two",
            pin="4444",
        )
        assert cust_1 is not None and cust_2 is not None

        prods_s1 = _seed_category_and_products(session_factory, store_id=store_1.id)
        prods_s2 = _seed_category_and_products(session_factory, store_id=store_2.id)

        with _make_test_client(session_factory, test_settings) as client:
            # Missing / invalid JWT -> 401
            assert client.post("/api/v1/customer/orders", json={}).status_code == 401
            assert (
                client.post(
                    "/api/v1/customer/orders",
                    headers={"Authorization": "Bearer invalid.jwt.token"},
                    json={"store_id": str(store_1.id), "items": []},
                ).status_code
                == 401
            )

            cust_1_tokens = _login(
                client, store_id=store_1.id, mobile_number="+919822220001", pin="1111"
            )
            shop_1_tokens = _login(
                client, store_id=store_1.id, mobile_number="+919822220009", pin="2222"
            )
            cust_2_tokens = _login(
                client, store_id=store_2.id, mobile_number="+919822220002", pin="3333"
            )

            # Wrong role (SHOPKEEPER) -> 403
            shop_resp = client.post(
                "/api/v1/customer/orders",
                headers={"Authorization": f"Bearer {shop_1_tokens['access_token']}"},
                json={
                    "store_id": str(store_1.id),
                    "items": [
                        {
                            "item_type": "CATALOG",
                            "product_id": str(prods_s1["atta"].id),
                            "requested_qty": "1",
                            "requested_unit": "kg",
                        }
                    ],
                },
            )
            assert shop_resp.status_code == 403

            c1_headers = {"Authorization": f"Bearer {cust_1_tokens['access_token']}"}
            c2_headers = {"Authorization": f"Bearer {cust_2_tokens['access_token']}"}

            # Cross-store store_id -> 403
            cross_store_resp = client.post(
                "/api/v1/customer/orders",
                headers=c1_headers,
                json={
                    "store_id": str(store_2.id),
                    "items": [
                        {
                            "item_type": "CATALOG",
                            "product_id": str(prods_s2["atta"].id),
                            "requested_qty": "1",
                            "requested_unit": "kg",
                        }
                    ],
                },
            )
            assert cross_store_resp.status_code == 403

            # Cross-store product_id in mixed batch -> 403 + atomic rollback (0 orders persisted)
            cross_prod_resp = client.post(
                "/api/v1/customer/orders",
                headers=c1_headers,
                json={
                    "store_id": str(store_1.id),
                    "items": [
                        {
                            "item_type": "CATALOG",
                            "product_id": str(prods_s1["atta"].id),
                            "requested_qty": "2",
                            "requested_unit": "kg",
                        },
                        {
                            "item_type": "CATALOG",
                            "product_id": str(prods_s2["rice"].id),
                            "requested_qty": "1",
                            "requested_unit": "kg",
                        },
                    ],
                },
            )
            assert cross_prod_resp.status_code == 403

            # Inactive or out-of-stock item alongside valid item -> 422 + atomic rollback
            for bad_prod_key in ("out_of_stock", "archived"):
                bad_item_resp = client.post(
                    "/api/v1/customer/orders",
                    headers=c1_headers,
                    json={
                        "store_id": str(store_1.id),
                        "items": [
                            {
                                "item_type": "CATALOG",
                                "product_id": str(prods_s1["atta"].id),
                                "requested_qty": "2",
                                "requested_unit": "kg",
                            },
                            {
                                "item_type": "CATALOG",
                                "product_id": str(prods_s1[bad_prod_key].id),
                                "requested_qty": "1",
                                "requested_unit": "kg",
                            },
                        ],
                    },
                )
                assert bad_item_resp.status_code == 422
                assert bad_item_resp.json()["error"]["code"] == "PRODUCT_UNAVAILABLE"

            # Unknown product_id -> 404 + atomic rollback
            missing_prod_resp = client.post(
                "/api/v1/customer/orders",
                headers=c1_headers,
                json={
                    "store_id": str(store_1.id),
                    "items": [
                        {
                            "item_type": "CATALOG",
                            "product_id": str(uuid.uuid4()),
                            "requested_qty": "1",
                            "requested_unit": "kg",
                        }
                    ],
                },
            )
            assert missing_prod_resp.status_code == 404

            # Duplicate product_id in same order -> 422
            dup_resp = client.post(
                "/api/v1/customer/orders",
                headers=c1_headers,
                json={
                    "store_id": str(store_1.id),
                    "items": [
                        {
                            "item_type": "CATALOG",
                            "product_id": str(prods_s1["atta"].id),
                            "requested_qty": "1",
                            "requested_unit": "kg",
                        },
                        {
                            "item_type": "CATALOG",
                            "product_id": str(prods_s1["atta"].id),
                            "requested_qty": "2",
                            "requested_unit": "kg",
                        },
                    ],
                },
            )
            assert dup_resp.status_code == 422

            with session_factory() as db:
                assert db.scalar(select(func.count()).select_from(Order)) == 0
                assert db.scalar(select(func.count()).select_from(OrderItem)) == 0

            # Idempotent retry test: same Idempotency-Key + same payload returns 200 replay with same order
            idem_headers = {**c1_headers, "Idempotency-Key": "retry-key-abc"}
            payload_1 = {
                "store_id": str(store_1.id),
                "items": [
                    {
                        "item_type": "CATALOG",
                        "product_id": str(prods_s1["atta"].id),
                        "requested_qty": "3",
                        "requested_unit": "kg",
                    }
                ],
            }
            first_res = client.post("/api/v1/customer/orders", headers=idem_headers, json=payload_1)
            assert first_res.status_code == 201
            first_order_id = first_res.json()["data"]["order_id"]
            first_order_number = first_res.json()["data"]["order_number"]

            replay_res = client.post("/api/v1/customer/orders", headers=idem_headers, json=payload_1)
            assert replay_res.status_code == 200
            assert replay_res.json()["data"]["order_id"] == first_order_id
            assert replay_res.json()["data"]["order_number"] == first_order_number

            # Reusing same Idempotency-Key with DIFFERENT items -> 409 IDEMPOTENCY_CONFLICT
            conflict_res = client.post(
                "/api/v1/customer/orders",
                headers=idem_headers,
                json={
                    "store_id": str(store_1.id),
                    "items": [
                        {
                            "item_type": "CATALOG",
                            "product_id": str(prods_s1["rice"].id),
                            "requested_qty": "1",
                            "requested_unit": "kg",
                        }
                    ],
                },
            )
            assert conflict_res.status_code == 409

            # Customer 2 can use same Idempotency-Key independently in Store 2 (store/customer isolated!)
            c2_res = client.post(
                "/api/v1/customer/orders",
                headers={**c2_headers, "Idempotency-Key": "retry-key-abc"},
                json={
                    "store_id": str(store_2.id),
                    "items": [
                        {
                            "item_type": "CATALOG",
                            "product_id": str(prods_s2["atta"].id),
                            "requested_qty": "4",
                            "requested_unit": "kg",
                        }
                    ],
                },
            )
            assert c2_res.status_code == 201
            assert c2_res.json()["data"]["customer_id"] == str(cust_2.id)
            assert c2_res.json()["data"]["store_id"] == str(store_2.id)

        with session_factory() as db:
            assert db.scalar(select(func.count()).select_from(Order)) == 2
            assert db.scalar(select(func.count()).select_from(OrderItem)) == 2
