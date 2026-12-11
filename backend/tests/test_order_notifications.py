"""Automated integration tests for Phase 39 Individual New Order Notifications."""

from collections.abc import Generator, Iterator
from contextlib import contextmanager
from decimal import Decimal
from pathlib import Path
import uuid

from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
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
    Notification,
    NotificationOutbox,
    Order,
    Product,
    Store,
    User,
)
from app.services.notifications import create_new_order_notification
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
    temp_db_name = f"smart_kirana_notif_test_{uuid.uuid4().hex[:8]}"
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
            address_line="Main Bazaar",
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
    is_active: bool = True,
) -> tuple[User, Customer | None]:
    with session_factory() as db:
        user = User(
            store_id=store_id,
            role=role,
            mobile_number=mobile_number,
            full_name=full_name,
            pin_hash=hash_pin(pin),
            preferred_language="en",
            is_active=is_active,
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
                is_active=is_active,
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
    is_available: bool = True,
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
            is_available=is_available,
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


def test_each_new_order_generates_individual_shopkeeper_notification_and_idempotent_replay_deduplicates() -> None:
    """Verify 1:1 order->notification, bilingual fields, no PII leakage, multiple orders, and replay."""
    clear_order_idempotency_cache()
    test_settings = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        OTP_DELIVERY_MODE="mock",
        JWT_SECRET_KEY="N" * 48,
    )

    with _isolated_migrated_db() as (_, session_factory):
        store_1 = _seed_store(
            session_factory, name_en="Kirana One", phone_number="+919800010001"
        )
        # Seed an inactive legacy shopkeeper + an active authorized shopkeeper for Store 1
        inactive_sk, _ = _seed_user(
            session_factory,
            store_id=store_1.id,
            role="SHOPKEEPER",
            mobile_number="+919800010098",
            full_name="Inactive Shopkeeper",
            pin="1111",
            is_active=False,
        )
        active_sk, _ = _seed_user(
            session_factory,
            store_id=store_1.id,
            role="SHOPKEEPER",
            mobile_number="+919800010099",
            full_name="Active Shopkeeper",
            pin="2222",
            is_active=True,
        )
        customer_mobile = "+919800010002"
        _, customer_1 = _seed_user(
            session_factory,
            store_id=store_1.id,
            role="CUSTOMER",
            mobile_number=customer_mobile,
            full_name="Customer One",
            pin="3333",
        )
        assert customer_1 is not None
        prod_1 = _seed_product(session_factory, store_id=store_1.id)

        with _make_test_client(session_factory, test_settings) as client:
            tokens = _login(
                client, store_id=store_1.id, mobile_number=customer_mobile, pin="3333"
            )
            headers = {
                "Authorization": f"Bearer {tokens['access_token']}",
                "Idempotency-Key": "notif-order-1",
            }
            payload_1 = {
                "store_id": str(store_1.id),
                "items": [
                    {
                        "item_type": "CATALOG",
                        "product_id": str(prod_1.id),
                        "requested_qty": "2",
                        "requested_unit": "kg",
                    }
                ],
            }

            # Order 1 created -> exactly 1 notification & 1 PENDING outbox entry for active_sk
            r1 = client.post("/api/v1/customer/orders", headers=headers, json=payload_1)
            assert r1.status_code == 201
            order1_id = uuid.UUID(r1.json()["data"]["order_id"])
            order1_num = r1.json()["data"]["order_number"]

            # Idempotent retry of Order 1 -> 200 OK and STILL only 1 notification
            r1_replay = client.post(
                "/api/v1/customer/orders", headers=headers, json=payload_1
            )
            assert r1_replay.status_code == 200

            # Order 2 (separate Idempotency-Key) -> 2nd individual notification
            r2 = client.post(
                "/api/v1/customer/orders",
                headers={
                    "Authorization": f"Bearer {tokens['access_token']}",
                    "Idempotency-Key": "notif-order-2",
                },
                json={
                    "store_id": str(store_1.id),
                    "items": [
                        {
                            "item_type": "CUSTOM_REQUEST",
                            "custom_product_name": "Fresh Paneer",
                            "requested_qty": "500",
                            "requested_unit": "gram",
                        }
                    ],
                },
            )
            assert r2.status_code == 201
            order2_id = uuid.UUID(r2.json()["data"]["order_id"])
            order2_num = r2.json()["data"]["order_number"]
            assert order1_id != order2_id

        with session_factory() as db:
            notifs = list(
                db.scalars(
                    select(Notification).order_by(Notification.created_at.asc())
                )
            )
            outboxes = list(
                db.scalars(
                    select(NotificationOutbox).order_by(NotificationOutbox.created_at.asc())
                )
            )
            assert len(notifs) == 2
            assert len(outboxes) == 2

            for notif, outbox, oid, onum in (
                (notifs[0], outboxes[0], order1_id, order1_num),
                (notifs[1], outboxes[1], order2_id, order2_num),
            ):
                assert notif.store_id == store_1.id
                assert notif.recipient_user_id == active_sk.id
                assert notif.recipient_user_id != inactive_sk.id
                assert notif.notification_type == "NEW_ORDER"
                assert notif.reference_type == "ORDER"
                assert notif.reference_id == oid
                assert notif.is_read is False
                assert onum in notif.title_en
                assert onum in notif.title_hi
                assert onum in notif.body_en
                assert onum in notif.body_hi
                # Customer mobile number / sensitive secrets must never leak into notifications
                assert customer_mobile not in notif.body_en
                assert customer_mobile not in notif.body_hi

                assert outbox.store_id == store_1.id
                assert outbox.notification_id == notif.id
                assert outbox.event_type == "NEW_ORDER"
                assert outbox.delivery_status == "PENDING"
                assert outbox.retry_count == 0
                assert outbox.payload_json["order_id"] == str(oid)
                assert outbox.payload_json["order_number"] == onum
                assert outbox.payload_json["recipient_user_id"] == str(active_sk.id)
                assert customer_mobile not in str(outbox.payload_json)

            # Calling create_new_order_notification directly again for order1_id is a no-op
            n_again, ob_again = create_new_order_notification(
                db,
                store_id=store_1.id,
                order_id=order1_id,
                order_number=order1_num,
                item_count=1,
            )
            assert n_again.id == notifs[0].id
            assert ob_again.id == outboxes[0].id
            assert db.scalar(select(func.count()).select_from(Notification)) == 2


def test_failed_orders_auth_errors_missing_shopkeeper_and_cross_store_isolation() -> None:
    """Verify failed/unauthorized orders leave 0 notifications and stores never cross-notify."""
    clear_order_idempotency_cache()
    test_settings = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        OTP_DELIVERY_MODE="mock",
        JWT_SECRET_KEY="X" * 48,
    )

    with _isolated_migrated_db() as (_, session_factory):
        store_1 = _seed_store(
            session_factory, name_en="Store Alpha", phone_number="+919800020001"
        )
        store_2 = _seed_store(
            session_factory, name_en="Store Beta", phone_number="+919800020002"
        )
        store_no_sk = _seed_store(
            session_factory, name_en="Store No Shopkeeper", phone_number="+919800020003"
        )

        sk_1, _ = _seed_user(
            session_factory,
            store_id=store_1.id,
            role="SHOPKEEPER",
            mobile_number="+919800020091",
            full_name="SK Alpha",
            pin="1111",
        )
        sk_2, _ = _seed_user(
            session_factory,
            store_id=store_2.id,
            role="SHOPKEEPER",
            mobile_number="+919800020092",
            full_name="SK Beta",
            pin="2222",
        )
        _, cust_1 = _seed_user(
            session_factory,
            store_id=store_1.id,
            role="CUSTOMER",
            mobile_number="+919800020011",
            full_name="Cust Alpha",
            pin="3333",
        )
        _, cust_no_sk = _seed_user(
            session_factory,
            store_id=store_no_sk.id,
            role="CUSTOMER",
            mobile_number="+919800020033",
            full_name="Cust Orphan Store",
            pin="4444",
        )
        assert cust_1 is not None and cust_no_sk is not None

        prod_s1_bad = _seed_product(
            session_factory, store_id=store_1.id, is_available=False
        )
        prod_s2 = _seed_product(session_factory, store_id=store_2.id, is_available=True)
        prod_s3 = _seed_product(
            session_factory, store_id=store_no_sk.id, is_available=True
        )

        with _make_test_client(session_factory, test_settings) as client:
            # 1. Missing/invalid JWT -> 401 and 0 notifications
            assert client.post("/api/v1/customer/orders", json={}).status_code == 401

            c1_tok = _login(
                client, store_id=store_1.id, mobile_number="+919800020011", pin="3333"
            )
            c3_tok = _login(
                client,
                store_id=store_no_sk.id,
                mobile_number="+919800020033",
                pin="4444",
            )

            # 2. Failed order due to out-of-stock product -> 422 and 0 notifications
            bad_resp = client.post(
                "/api/v1/customer/orders",
                headers={"Authorization": f"Bearer {c1_tok['access_token']}"},
                json={
                    "store_id": str(store_1.id),
                    "items": [
                        {
                            "item_type": "CATALOG",
                            "product_id": str(prod_s1_bad.id),
                            "requested_qty": "1",
                            "requested_unit": "kg",
                        }
                    ],
                },
            )
            assert bad_resp.status_code == 422

            # 3. Cross-store order attempt -> 403 and 0 notifications
            cross_resp = client.post(
                "/api/v1/customer/orders",
                headers={"Authorization": f"Bearer {c1_tok['access_token']}"},
                json={
                    "store_id": str(store_2.id),
                    "items": [
                        {
                            "item_type": "CATALOG",
                            "product_id": str(prod_s2.id),
                            "requested_qty": "1",
                            "requested_unit": "kg",
                        }
                    ],
                },
            )
            assert cross_resp.status_code == 403

            # 4. Store with NO active shopkeeper -> 422 SHOPKEEPER_UNAVAILABLE and atomic rollback!
            no_sk_resp = client.post(
                "/api/v1/customer/orders",
                headers={"Authorization": f"Bearer {c3_tok['access_token']}"},
                json={
                    "store_id": str(store_no_sk.id),
                    "items": [
                        {
                            "item_type": "CATALOG",
                            "product_id": str(prod_s3.id),
                            "requested_qty": "1",
                            "requested_unit": "kg",
                        }
                    ],
                },
            )
            assert no_sk_resp.status_code == 422
            assert no_sk_resp.json()["error"]["code"] == "SHOPKEEPER_UNAVAILABLE"

            with session_factory() as db:
                assert db.scalar(select(func.count()).select_from(Order)) == 0
                assert db.scalar(select(func.count()).select_from(Notification)) == 0
                assert (
                    db.scalar(select(func.count()).select_from(NotificationOutbox)) == 0
                )

            # 5. Valid custom order in Store 1 notifies SK Alpha only, never SK Beta
            ok_resp = client.post(
                "/api/v1/customer/orders",
                headers={"Authorization": f"Bearer {c1_tok['access_token']}"},
                json={
                    "store_id": str(store_1.id),
                    "items": [
                        {
                            "item_type": "CUSTOM_REQUEST",
                            "custom_product_name": "Fresh Curd",
                            "requested_qty": "500",
                            "requested_unit": "gram",
                        }
                    ],
                },
            )
            assert ok_resp.status_code == 201

        with session_factory() as db:
            assert (
                db.scalar(
                    select(func.count())
                    .select_from(Notification)
                    .where(
                        Notification.store_id == store_1.id,
                        Notification.recipient_user_id == sk_1.id,
                    )
                )
                == 1
            )
            assert (
                db.scalar(
                    select(func.count())
                    .select_from(Notification)
                    .where(Notification.recipient_user_id == sk_2.id)
                )
                == 0
            )
