"""Automated integration tests for Phase 41 New / Unread Order Management APIs."""

from collections.abc import Generator, Iterator
from contextlib import contextmanager
from datetime import datetime, timezone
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
    temp_db_name = f"smart_kirana_notif_{uuid.uuid4().hex[:8]}"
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
            name_en="Basmati Rice",
            name_hi="बासमती चावल",
            default_unit="kg",
            internal_reference_price=Decimal("120.00"),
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


def test_shopkeeper_notifications_lifecycle_read_and_pagination() -> None:
    """Verify listing, ordering, unread filtering, single read, idempotency, and read-all."""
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
        shopkeeper, _ = _seed_user(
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

        created_order_ids: list[str] = []
        created_order_numbers: list[str] = []
        for idx in range(3):
            create_resp = client.post(
                "/api/v1/customer/orders",
                headers={
                    "Authorization": f"Bearer {cust_token}",
                    "Idempotency-Key": f"phase41-order-{idx}",
                },
                json={
                    "store_id": str(store.id),
                    "items": [
                        {
                            "item_type": "CATALOG",
                            "product_id": str(product.id),
                            "requested_qty": idx + 1,
                            "requested_unit": "kg",
                        }
                    ],
                },
            )
            assert create_resp.status_code == 201, create_resp.text
            order_data = create_resp.json()["data"]
            created_order_ids.append(order_data["order_id"])
            created_order_numbers.append(order_data["order_number"])

        # Seed a non-NEW_ORDER notification (INVOICE_GENERATED) that Phase 41 must ignore.
        with session_factory() as db:
            db.add(
                Notification(
                    store_id=store.id,
                    recipient_user_id=shopkeeper.id,
                    notification_type="INVOICE_GENERATED",
                    reference_type="INVOICE",
                    reference_id=uuid.uuid4(),
                    title_en="Invoice Ready",
                    title_hi="बिल तैयार",
                    body_en="Invoice created",
                    body_hi="बिल बनाया गया",
                    is_read=False,
                    read_at=None,
                    created_at=datetime.now(timezone.utc),
                )
            )
            db.commit()

        # Page 1 listing (newest first, deterministic order, ignores non-NEW_ORDER rows).
        page1 = client.get(
            "/api/v1/shopkeeper/notifications?page=1&page_size=2",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        assert page1.status_code == 200, page1.text
        p1_body = page1.json()
        assert p1_body["success"] is True
        assert p1_body["data"]["store_id"] == str(store.id)
        assert p1_body["data"]["unread_count"] == 3
        p1_items = p1_body["data"]["notifications"]
        assert len(p1_items) == 2
        assert p1_items[0]["order_number"] == created_order_numbers[2]
        assert p1_items[1]["order_number"] == created_order_numbers[1]
        assert p1_items[0]["is_read"] is False
        assert p1_items[0]["read_at"] is None
        assert p1_body["meta"] == {
            "page": 1,
            "page_size": 2,
            "total_items": 3,
            "total_pages": 2,
            "has_next": True,
            "has_previous": False,
        }

        page2 = client.get(
            "/api/v1/shopkeeper/notifications?page=2&page_size=2",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        assert page2.status_code == 200
        assert len(page2.json()["data"]["notifications"]) == 1
        assert (
            page2.json()["data"]["notifications"][0]["order_number"]
            == created_order_numbers[0]
        )
        assert page2.json()["meta"]["has_next"] is False
        assert page2.json()["meta"]["has_previous"] is True

        # Mark newest notification read and verify idempotency + DB Order sync.
        target_notif_id = p1_items[0]["notification_id"]
        target_order_id = p1_items[0]["reference_id"]
        mark_resp = client.post(
            f"/api/v1/shopkeeper/notifications/{target_notif_id}/read",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        assert mark_resp.status_code == 200, mark_resp.text
        mark_data = mark_resp.json()["data"]
        assert mark_data["notification_id"] == target_notif_id
        assert mark_data["is_read"] is True
        assert mark_data["read_at"] is not None
        assert mark_data["unread_count"] == 2
        assert mark_data["order_number"] == created_order_numbers[2]
        first_read_at = mark_data["read_at"]

        # Re-marking same notification is idempotent and keeps original read_at.
        mark_repeat = client.post(
            f"/api/v1/shopkeeper/notifications/{target_notif_id}/read",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        assert mark_repeat.status_code == 200
        assert mark_repeat.json()["data"]["is_read"] is True
        assert mark_repeat.json()["data"]["read_at"] == first_read_at
        assert mark_repeat.json()["data"]["unread_count"] == 2

        with session_factory() as db:
            order_row = db.scalar(
                select(Order).where(Order.id == uuid.UUID(target_order_id))
            )
            assert order_row is not None
            assert order_row.is_read is True
            assert order_row.read_at is not None

        # unread_only=true returns only the 2 remaining unread NEW_ORDER rows.
        unread_resp = client.get(
            "/api/v1/shopkeeper/notifications?unread_only=true",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        assert unread_resp.status_code == 200
        assert unread_resp.json()["data"]["unread_count"] == 2
        assert len(unread_resp.json()["data"]["notifications"]) == 2
        assert {
            row["reference_id"] for row in unread_resp.json()["data"]["notifications"]
        } == {created_order_ids[0], created_order_ids[1]}

        # Mark all remaining unread NEW_ORDER notifications as read.
        read_all_resp = client.post(
            "/api/v1/shopkeeper/notifications/read-all",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        assert read_all_resp.status_code == 200, read_all_resp.text
        assert read_all_resp.json()["data"] == {
            "store_id": str(store.id),
            "marked_count": 2,
            "unread_count": 0,
        }

        # Idempotent read-all when zero unread exist.
        read_all_repeat = client.post(
            "/api/v1/shopkeeper/notifications/read-all",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        assert read_all_repeat.status_code == 200
        assert read_all_repeat.json()["data"] == {
            "store_id": str(store.id),
            "marked_count": 0,
            "unread_count": 0,
        }

        # Confirm all orders are read while non-NEW_ORDER notification remains untouched.
        with session_factory() as db:
            orders = db.scalars(select(Order).where(Order.store_id == store.id)).all()
            assert all(order.is_read for order in orders)
            invoice_notif = db.scalar(
                select(Notification).where(
                    Notification.store_id == store.id,
                    Notification.notification_type == "INVOICE_GENERATED",
                )
            )
            assert invoice_notif is not None
            assert invoice_notif.is_read is False


def test_shopkeeper_notifications_rbac_and_cross_store_isolation() -> None:
    """Enforce 401/403 RBAC, cross-store/cross-recipient isolation, and 404 handling."""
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
            store_id=store_a.id,
            role="SHOPKEEPER",
            mobile_number="+919800000011",
            full_name="Alpha Helper Shopkeeper",
            pin="1112",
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
            full_name="Customer Alpha",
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
        shop_a2_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919800000011", pin="1112"
        )
        shop_b_token = _login_user(
            client, store_id=store_b.id, mobile_number="+919800000002", pin="2222"
        )

        create_resp = client.post(
            "/api/v1/customer/orders",
            headers={
                "Authorization": f"Bearer {cust_token}",
                "Idempotency-Key": "phase41-iso-1",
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

        a_notifs = client.get(
            "/api/v1/shopkeeper/notifications",
            headers={"Authorization": f"Bearer {shop_a_token}"},
        )
        assert a_notifs.status_code == 200
        notif_id = a_notifs.json()["data"]["notifications"][0]["notification_id"]

        # Unauthenticated calls -> 401.
        assert client.get("/api/v1/shopkeeper/notifications").status_code == 401
        assert (
            client.post(f"/api/v1/shopkeeper/notifications/{notif_id}/read").status_code
            == 401
        )
        assert (
            client.post("/api/v1/shopkeeper/notifications/read-all").status_code == 401
        )

        # Customer role -> 403.
        assert (
            client.get(
                "/api/v1/shopkeeper/notifications",
                headers={"Authorization": f"Bearer {cust_token}"},
            ).status_code
            == 403
        )
        assert (
            client.post(
                f"/api/v1/shopkeeper/notifications/{notif_id}/read",
                headers={"Authorization": f"Bearer {cust_token}"},
            ).status_code
            == 403
        )
        assert (
            client.post(
                "/api/v1/shopkeeper/notifications/read-all",
                headers={"Authorization": f"Bearer {cust_token}"},
            ).status_code
            == 403
        )

        # Store B shopkeeper sees zero notifications from Store A and cannot mark A's read.
        b_list = client.get(
            "/api/v1/shopkeeper/notifications",
            headers={"Authorization": f"Bearer {shop_b_token}"},
        )
        assert b_list.status_code == 200
        assert b_list.json()["data"]["store_id"] == str(store_b.id)
        assert b_list.json()["data"]["unread_count"] == 0
        assert b_list.json()["data"]["notifications"] == []

        cross_store_read = client.post(
            f"/api/v1/shopkeeper/notifications/{notif_id}/read",
            headers={"Authorization": f"Bearer {shop_b_token}"},
        )
        assert cross_store_read.status_code == 403
        assert (
            cross_store_read.json()["error"]["code"] == "CROSS_STORE_ACCESS_FORBIDDEN"
        )

        # Another shopkeeper inside Store A cannot read Alpha Owner's recipient notification either.
        cross_recipient_read = client.post(
            f"/api/v1/shopkeeper/notifications/{notif_id}/read",
            headers={"Authorization": f"Bearer {shop_a2_token}"},
        )
        assert cross_recipient_read.status_code == 403

        # Store B read-all does not affect Store A's unread notification.
        b_read_all = client.post(
            "/api/v1/shopkeeper/notifications/read-all",
            headers={"Authorization": f"Bearer {shop_b_token}"},
        )
        assert b_read_all.status_code == 200
        assert b_read_all.json()["data"]["marked_count"] == 0

        a_check = client.get(
            "/api/v1/shopkeeper/notifications",
            headers={"Authorization": f"Bearer {shop_a_token}"},
        )
        assert a_check.status_code == 200
        assert a_check.json()["data"]["unread_count"] == 1
        assert a_check.json()["data"]["notifications"][0]["is_read"] is False

        # Unknown notification UUID -> 404.
        unknown_resp = client.post(
            f"/api/v1/shopkeeper/notifications/{uuid.uuid4()}/read",
            headers={"Authorization": f"Bearer {shop_a_token}"},
        )
        assert unknown_resp.status_code == 404
        assert unknown_resp.json()["error"]["code"] == "NOTIFICATION_NOT_FOUND"
