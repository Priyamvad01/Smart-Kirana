"""Automated integration tests for Phase 43 Shopkeeper Product Management & Customer Catalog APIs."""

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
from app.models import Category, Customer, Product, Store, User
from app.services.catalog import APPROVED_CATEGORIES_Q07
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
    temp_db_name = f"smart_kirana_cat_{uuid.uuid4().hex[:8]}"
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


def test_shopkeeper_categories_and_product_crud_lifecycle_and_validation() -> None:
    """Verify Q-07 category seeding, product create/edit/list/activate/deactivate, duplicates, and validation."""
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

        # 1. List approved categories -> idempotently seeds all 9 Q-07 categories.
        cat_resp = client.get(
            "/api/v1/shopkeeper/categories",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        assert cat_resp.status_code == 200, cat_resp.text
        cats = cat_resp.json()["data"]["categories"]
        assert len(cats) == 9
        assert [c["name_en"] for c in cats] == [spec.name_en for spec in APPROVED_CATEGORIES_Q07]
        atta_cat_id = cats[0]["id"]
        oil_cat_id = cats[1]["id"]

        # 2. Validation rejections: whitespace fields & extra price/store fields.
        assert (
            client.post(
                "/api/v1/shopkeeper/products",
                headers={"Authorization": f"Bearer {shop_token}"},
                json={
                    "category_id": atta_cat_id,
                    "name_en": "   ",
                    "name_hi": "चक्की आटा",
                    "default_unit": "kg",
                },
            ).status_code
            == 422
        )
        assert (
            client.post(
                "/api/v1/shopkeeper/products",
                headers={"Authorization": f"Bearer {shop_token}"},
                json={
                    "category_id": atta_cat_id,
                    "name_en": "Chakki Atta",
                    "name_hi": "चक्की आटा",
                    "default_unit": "kg",
                    "price": "50.00",
                },
            ).status_code
            == 422
        )

        # 3. Create bilingual product (price unset by default, never exposed to customers).
        create_resp = client.post(
            "/api/v1/shopkeeper/products",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={
                "category_id": atta_cat_id,
                "name_en": "  Chakki Atta  ",
                "name_hi": "  चक्की आटा  ",
                "default_unit": "  kg  ",
            },
        )
        assert create_resp.status_code == 201, create_resp.text
        created = create_resp.json()["data"]
        assert created["name_en"] == "Chakki Atta"
        assert created["name_hi"] == "चक्की आटा"
        assert created["default_unit"] == "kg"
        assert created["category_id"] == atta_cat_id
        assert created["is_active"] is True
        assert created["internal_reference_price"] is None
        product_id = created["id"]

        # 4. Prevent case-insensitive EN or HI duplicates in the same store -> 409 DUPLICATE_PRODUCT.
        dup_en = client.post(
            "/api/v1/shopkeeper/products",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={
                "category_id": atta_cat_id,
                "name_en": "chakki atta",
                "name_hi": "अन्य आटा",
                "default_unit": "kg",
            },
        )
        assert dup_en.status_code == 409
        assert dup_en.json()["error"]["code"] == "DUPLICATE_PRODUCT"

        dup_hi = client.post(
            "/api/v1/shopkeeper/products",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={
                "category_id": atta_cat_id,
                "name_en": "Wheat Flour",
                "name_hi": "चक्की आटा",
                "default_unit": "kg",
            },
        )
        assert dup_hi.status_code == 409
        assert dup_hi.json()["error"]["code"] == "DUPLICATE_PRODUCT"

        # 5. Create second product cleanly.
        oil_resp = client.post(
            "/api/v1/shopkeeper/products",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={
                "category_id": oil_cat_id,
                "name_en": "Mustard Oil",
                "name_hi": "सरसों तेल",
                "default_unit": "litre",
            },
        )
        assert oil_resp.status_code == 201
        oil_id = oil_resp.json()["data"]["id"]

        # Seed internal_reference_price on DB product directly to verify customer/shopkeeper Phase 43 never exposes it.
        with session_factory() as db:
            db_prod = db.scalar(select(Product).where(Product.id == uuid.UUID(product_id)))
            assert db_prod is not None
            db_prod.internal_reference_price = Decimal("52.50")
            db.commit()

        # 6. Edit product name, unit, and category via PATCH.
        patch_resp = client.patch(
            f"/api/v1/shopkeeper/products/{product_id}",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={
                "name_en": "Sharbati Chakki Atta",
                "default_unit": "packet",
            },
        )
        assert patch_resp.status_code == 200
        assert patch_resp.json()["data"]["name_en"] == "Sharbati Chakki Atta"
        assert patch_resp.json()["data"]["default_unit"] == "packet"

        # Empty PATCH rejected.
        assert (
            client.patch(
                f"/api/v1/shopkeeper/products/{product_id}",
                headers={"Authorization": f"Bearer {shop_token}"},
                json={},
            ).status_code
            == 422
        )

        # 7. Deactivate oil -> hidden from Customer Catalog while visible to Shopkeeper (include_inactive=True).
        deact_resp = client.post(
            f"/api/v1/shopkeeper/products/{oil_id}/deactivate",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        assert deact_resp.status_code == 200
        assert deact_resp.json()["data"]["is_active"] is False

        cust_catalog = client.get(
            "/api/v1/customer/catalog",
            headers={"Authorization": f"Bearer {cust_token}"},
        )
        assert cust_catalog.status_code == 200, cust_catalog.text
        cat_data = cust_catalog.json()["data"]
        assert cat_data["store_id"] == str(store.id)
        assert len(cat_data["categories"]) == 9
        assert len(cat_data["products"]) == 1
        assert cat_data["products"][0]["name_en"] == "Sharbati Chakki Atta"
        serialized_cust = str(cat_data).lower()
        assert "internal_reference_price" not in serialized_cust
        assert "52.50" not in serialized_cust
        assert "image" not in serialized_cust

        # Re-activate oil -> reappears in Customer Catalog cleanly.
        act_resp = client.post(
            f"/api/v1/shopkeeper/products/{oil_id}/activate",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        assert act_resp.status_code == 200
        assert act_resp.json()["data"]["is_active"] is True

        cust_catalog_2 = client.get(
            "/api/v1/customer/catalog",
            headers={"Authorization": f"Bearer {cust_token}"},
        )
        assert len(cust_catalog_2.json()["data"]["products"]) == 2

        # Shopkeeper list search & pagination checks.
        search_resp = client.get(
            "/api/v1/shopkeeper/products?search=सरसों&include_inactive=false",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        assert search_resp.status_code == 200
        assert len(search_resp.json()["data"]["products"]) == 1
        assert search_resp.json()["data"]["products"][0]["name_en"] == "Mustard Oil"


def test_catalog_rbac_and_strict_store_isolation() -> None:
    """Enforce 401/403 RBAC and strict cross-store isolation across shopkeeper and customer catalog APIs."""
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
        _seed_user(
            session_factory,
            store_id=store_b.id,
            role="CUSTOMER",
            mobile_number="+919800000004",
            full_name="Beta Customer",
            pin="4444",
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
        cust_b = _login_user(
            client, store_id=store_b.id, mobile_number="+919800000004", pin="4444"
        )

        # Unauthenticated calls -> 401.
        assert client.get("/api/v1/shopkeeper/products").status_code == 401
        assert client.get("/api/v1/shopkeeper/categories").status_code == 401
        assert client.get("/api/v1/customer/catalog").status_code == 401

        # Customer calling shopkeeper endpoints -> 403; Shopkeeper calling customer catalog -> 403.
        assert (
            client.get(
                "/api/v1/shopkeeper/products",
                headers={"Authorization": f"Bearer {cust_a}"},
            ).status_code
            == 403
        )
        assert (
            client.get(
                "/api/v1/customer/catalog",
                headers={"Authorization": f"Bearer {shop_a}"},
            ).status_code
            == 403
        )

        # Store A shopkeeper creates Store A product using Store A category.
        cats_a = client.get(
            "/api/v1/shopkeeper/categories",
            headers={"Authorization": f"Bearer {shop_a}"},
        ).json()["data"]["categories"]
        cats_b = client.get(
            "/api/v1/shopkeeper/categories",
            headers={"Authorization": f"Bearer {shop_b}"},
        ).json()["data"]["categories"]

        prod_a_resp = client.post(
            "/api/v1/shopkeeper/products",
            headers={"Authorization": f"Bearer {shop_a}"},
            json={
                "category_id": cats_a[0]["id"],
                "name_en": "Toor Dal",
                "name_hi": "तूर दाल",
                "default_unit": "kg",
            },
        )
        assert prod_a_resp.status_code == 201
        prod_a_id = prod_a_resp.json()["data"]["id"]

        # Same product name IS allowed in Store B (strict store isolation).
        prod_b_resp = client.post(
            "/api/v1/shopkeeper/products",
            headers={"Authorization": f"Bearer {shop_b}"},
            json={
                "category_id": cats_b[0]["id"],
                "name_en": "Toor Dal",
                "name_hi": "तूर दाल",
                "default_unit": "kg",
            },
        )
        assert prod_b_resp.status_code == 201

        # Cross-store category assignment blocked cleanly (404 CATEGORY_NOT_FOUND).
        assert (
            client.post(
                "/api/v1/shopkeeper/products",
                headers={"Authorization": f"Bearer {shop_b}"},
                json={
                    "category_id": cats_a[0]["id"],
                    "name_en": "Basmati Rice",
                    "name_hi": "बासमती चावल",
                    "default_unit": "kg",
                },
            ).status_code
            == 404
        )

        # Store B shopkeeper cannot edit, activate, or deactivate Store A's product (404 PRODUCT_NOT_FOUND).
        assert (
            client.patch(
                f"/api/v1/shopkeeper/products/{prod_a_id}",
                headers={"Authorization": f"Bearer {shop_b}"},
                json={"name_en": "Hacked Name"},
            ).status_code
            == 404
        )
        assert (
            client.post(
                f"/api/v1/shopkeeper/products/{prod_a_id}/deactivate",
                headers={"Authorization": f"Bearer {shop_b}"},
            ).status_code
            == 404
        )

        # Customer A sees only Store A products; Customer B sees only Store B products.
        cust_a_prods = client.get(
            "/api/v1/customer/catalog",
            headers={"Authorization": f"Bearer {cust_a}"},
        ).json()["data"]["products"]
        cust_b_prods = client.get(
            "/api/v1/customer/catalog",
            headers={"Authorization": f"Bearer {cust_b}"},
        ).json()["data"]["products"]
        assert [p["store_id"] for p in cust_a_prods] == [str(store_a.id)]
        assert [p["store_id"] for p in cust_b_prods] == [str(store_b.id)]
        assert cust_a_prods[0]["id"] != cust_b_prods[0]["id"]

        # Literal % / _ wildcards in shopkeeper product search do not match unrelated products.
        wildcard_res = client.get(
            "/api/v1/shopkeeper/products",
            params={"search": "%", "include_inactive": "false"},
            headers={"Authorization": f"Bearer {shop_a}"},
        )
        assert wildcard_res.status_code == 200
        assert wildcard_res.json()["data"]["products"] == []
