"""Automated integration tests for Phase 48 Final Invoice Generation."""

from collections.abc import Generator, Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from decimal import Decimal
from pathlib import Path
from threading import Barrier
from types import SimpleNamespace
import uuid

from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine, select, text
from sqlalchemy.engine import Engine, make_url
from sqlalchemy.exc import SQLAlchemyError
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
from app.services.orders import clear_order_idempotency_cache, generate_shopkeeper_order_invoice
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
    temp_db_name = f"smart_kirana_inv_{uuid.uuid4().hex[:8]}"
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


def test_final_invoice_generation_eligibility_snapshots_sequential_and_post_invoice_locks() -> None:
    """Verify eligibility gates, Phase 47 subtotal parity, sequential INV-, snapshot immutability, post-locks, and zero payment/Udhaar rows."""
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

        # Create two orders: ord_1 for full multi-item + zero-amount + unavailable lifecycle, ord_2 for sequential INV-000002.
        ord1_resp = client.post(
            "/api/v1/customer/orders",
            headers={
                "Authorization": f"Bearer {cust_token}",
                "Idempotency-Key": "phase48-ord-1",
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
                        "custom_product_name": "Free Dhaniya",
                        "requested_qty": 1,
                        "requested_unit": "bundle",
                    },
                    {
                        "item_type": "CUSTOM_REQUEST",
                        "product_id": None,
                        "custom_product_name": "Unavailable Jaggery",
                    },
                ],
            },
        )
        assert ord1_resp.status_code == 201
        ord1_id = ord1_resp.json()["data"]["order_id"]

        details = client.get(
            f"/api/v1/shopkeeper/orders/{ord1_id}",
            headers={"Authorization": f"Bearer {shop_token}"},
        ).json()["data"]
        cat_id = details["items"][0]["order_item_id"]
        custom_free_id = details["items"][1]["order_item_id"]
        custom_unavail_id = details["items"][2]["order_item_id"]

        # GET invoice before generation -> 404 INVOICE_NOT_FOUND
        before_get = client.get(
            f"/api/v1/shopkeeper/orders/{ord1_id}/invoice",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        assert before_get.status_code == 404
        assert before_get.json()["error"]["code"] == "INVOICE_NOT_FOUND"

        # 1. Incomplete quantity review -> 422 PENDING_ORDER_REVIEW
        r1 = client.post(
            f"/api/v1/shopkeeper/orders/{ord1_id}/invoice",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        assert r1.status_code == 422
        assert r1.json()["error"]["code"] == "PENDING_ORDER_REVIEW"

        # 2. Mark all items unavailable -> 422 NO_BILLABLE_ITEMS
        assert (
            client.patch(
                f"/api/v1/shopkeeper/orders/{ord1_id}/review",
                headers={"Authorization": f"Bearer {shop_token}"},
                json={
                    "items": [
                        {"order_item_id": cat_id, "is_available": False},
                        {"order_item_id": custom_free_id, "is_available": False},
                        {"order_item_id": custom_unavail_id, "is_available": False},
                    ]
                },
            ).status_code
            == 200
        )
        r2 = client.post(
            f"/api/v1/shopkeeper/orders/{ord1_id}/invoice",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        assert r2.status_code == 422
        assert r2.json()["error"]["code"] == "NO_BILLABLE_ITEMS"

        # 3. Review two items available, leave third unavailable, missing manual prices -> 422 INCOMPLETE_BILL_PRICING
        assert (
            client.patch(
                f"/api/v1/shopkeeper/orders/{ord1_id}/review",
                headers={"Authorization": f"Bearer {shop_token}"},
                json={
                    "items": [
                        {
                            "order_item_id": cat_id,
                            "is_available": True,
                            "fulfilled_qty": "3.5",
                            "fulfilled_unit": "kg",
                        },
                        {
                            "order_item_id": custom_free_id,
                            "is_available": True,
                            "fulfilled_qty": "1",
                            "fulfilled_unit": "bundle",
                        },
                    ]
                },
            ).status_code
            == 200
        )
        r3 = client.post(
            f"/api/v1/shopkeeper/orders/{ord1_id}/invoice",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        assert r3.status_code == 422
        assert r3.json()["error"]["code"] == "INCOMPLETE_BILL_PRICING"

        # Price only catalog item -> still 422 INCOMPLETE_BILL_PRICING
        assert (
            client.patch(
                f"/api/v1/shopkeeper/orders/{ord1_id}/manual-prices",
                headers={"Authorization": f"Bearer {shop_token}"},
                json={"items": [{"order_item_id": cat_id, "manual_line_amount": "162.55"}]},
            ).status_code
            == 200
        )
        assert (
            client.post(
                f"/api/v1/shopkeeper/orders/{ord1_id}/invoice",
                headers={"Authorization": f"Bearer {shop_token}"},
            ).status_code
            == 422
        )

        # Price custom free item at 0.00 -> bill summary = 162.55 (NOT 3.5*162.55 or 3.5*45.00).
        assert (
            client.patch(
                f"/api/v1/shopkeeper/orders/{ord1_id}/manual-prices",
                headers={"Authorization": f"Bearer {shop_token}"},
                json={
                    "items": [{"order_item_id": custom_free_id, "manual_line_amount": "0.00"}]
                },
            ).status_code
            == 200
        )
        bill_summary = client.get(
            f"/api/v1/shopkeeper/orders/{ord1_id}/bill-summary",
            headers={"Authorization": f"Bearer {shop_token}"},
        ).json()["data"]
        assert bill_summary["is_ready_for_billing"] is True
        assert Decimal(str(bill_summary["subtotal"])) == Decimal("162.55")

        # 4. Generate final invoice -> 201 Created, INV-000001, 2 billable snapshot items (unavailable excluded).
        inv1_resp = client.post(
            f"/api/v1/shopkeeper/orders/{ord1_id}/invoice",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        assert inv1_resp.status_code == 201, inv1_resp.text
        inv1 = inv1_resp.json()["data"]
        assert inv1["invoice_number"] == "INV-000001"
        assert inv1["invoice_source"] == "APP_ORDER"
        assert inv1["order_id"] == ord1_id
        assert inv1["is_walkin_cash_generic"] is False
        assert inv1["is_immutable"] is True
        assert Decimal(str(inv1["original_total"])) == Decimal(str(bill_summary["subtotal"]))
        assert inv1["item_count"] == 2
        assert inv1["items"][0]["description_en"] == "Chakki Atta"
        assert inv1["items"][0]["description_hi"] == "चक्की आटा"
        assert Decimal(str(inv1["items"][0]["fulfilled_qty"])) == Decimal("3.500")
        assert inv1["items"][0]["unit_label"] == "kg"
        assert Decimal(str(inv1["items"][0]["line_amount"])) == Decimal("162.55")
        assert inv1["items"][1]["description_en"] == "Free Dhaniya"
        assert Decimal(str(inv1["items"][1]["line_amount"])) == Decimal("0.00")

        # 5. Duplicate invoice attempt -> 409 ORDER_ALREADY_INVOICED.
        dup_resp = client.post(
            f"/api/v1/shopkeeper/orders/{ord1_id}/invoice",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        assert dup_resp.status_code == 409
        assert dup_resp.json()["error"]["code"] == "ORDER_ALREADY_INVOICED"

        # 6. Post-invoice locks: review & manual-prices reject edits with 409 ORDER_ALREADY_INVOICED.
        rev_locked = client.patch(
            f"/api/v1/shopkeeper/orders/{ord1_id}/review",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={"items": [{"order_item_id": cat_id, "is_available": False}]},
        )
        assert rev_locked.status_code == 409
        assert rev_locked.json()["error"]["code"] == "ORDER_ALREADY_INVOICED"

        price_locked = client.patch(
            f"/api/v1/shopkeeper/orders/{ord1_id}/manual-prices",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={"items": [{"order_item_id": cat_id, "manual_line_amount": "999.00"}]},
        )
        assert price_locked.status_code == 409
        assert price_locked.json()["error"]["code"] == "ORDER_ALREADY_INVOICED"

        # 7. Snapshot immutability check: changing Product name / internal_reference_price later does NOT alter GET /invoice!
        with session_factory() as db:
            db_prod = db.scalar(select(Product).where(Product.id == product.id))
            assert db_prod is not None
            db_prod.name_en = "Renamed Future Atta"
            db_prod.internal_reference_price = Decimal("999.99")
            db.commit()

        fetched_inv1 = client.get(
            f"/api/v1/shopkeeper/orders/{ord1_id}/invoice",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        assert fetched_inv1.status_code == 200
        assert fetched_inv1.json()["data"]["items"][0]["description_en"] == "Chakki Atta"
        assert Decimal(str(fetched_inv1.json()["data"]["original_total"])) == Decimal("162.55")

        # 8. Order details & bill summary reflect has_invoice=True and is_ready_for_billing=False.
        ord_detail_after = client.get(
            f"/api/v1/shopkeeper/orders/{ord1_id}",
            headers={"Authorization": f"Bearer {shop_token}"},
        ).json()["data"]
        assert ord_detail_after["has_invoice"] is True
        bs_after = client.get(
            f"/api/v1/shopkeeper/orders/{ord1_id}/bill-summary",
            headers={"Authorization": f"Bearer {shop_token}"},
        ).json()["data"]
        assert bs_after["has_invoice"] is True
        assert bs_after["is_ready_for_billing"] is False

        # 9. Second order generates sequential INV-000002; zero payment or Udhaar records exist!
        ord2_resp = client.post(
            "/api/v1/customer/orders",
            headers={
                "Authorization": f"Bearer {cust_token}",
                "Idempotency-Key": "phase48-ord-2",
            },
            json={
                "store_id": str(store.id),
                "items": [
                    {
                        "item_type": "CATALOG",
                        "product_id": str(product.id),
                        "requested_qty": 2,
                        "requested_unit": "kg",
                    }
                ],
            },
        )
        assert ord2_resp.status_code == 201
        ord2_id = ord2_resp.json()["data"]["order_id"]
        ord2_item_id = ord2_resp.json()["data"]["items"][0]["item_id"]
        assert (
            client.patch(
                f"/api/v1/shopkeeper/orders/{ord2_id}/review",
                headers={"Authorization": f"Bearer {shop_token}"},
                json={
                    "items": [
                        {
                            "order_item_id": ord2_item_id,
                            "is_available": True,
                            "fulfilled_qty": "2",
                            "fulfilled_unit": "kg",
                        }
                    ]
                },
            ).status_code
            == 200
        )
        assert (
            client.patch(
                f"/api/v1/shopkeeper/orders/{ord2_id}/manual-prices",
                headers={"Authorization": f"Bearer {shop_token}"},
                json={"items": [{"order_item_id": ord2_item_id, "manual_line_amount": "80.00"}]},
            ).status_code
            == 200
        )
        inv2_resp = client.post(
            f"/api/v1/shopkeeper/orders/{ord2_id}/invoice",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        assert inv2_resp.status_code == 201
        assert inv2_resp.json()["data"]["invoice_number"] == "INV-000002"

        with session_factory() as db:
            assert db.scalar(select(Payment)) is None
            udhaar_rows = list(db.scalars(select(UdhaarLedgerEntry)))
            assert len(udhaar_rows) == 2
            assert all(r.entry_type == "INVOICE_DEBIT" and r.credit_amount == 0 for r in udhaar_rows)


def test_invoice_concurrency_atomic_rollback_cancelled_rbac_and_cross_store_isolation() -> None:
    """Verify concurrent requests create only 1 invoice, DB failures roll back atomically, and 401/403/404/409 hold."""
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

        # Order 1: test RBAC, cross-store, atomic rollback, and concurrent generation.
        c1 = client.post(
            "/api/v1/customer/orders",
            headers={
                "Authorization": f"Bearer {cust_token}",
                "Idempotency-Key": "phase48-conc-1",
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
        assert c1.status_code == 201
        ord1_id = c1.json()["data"]["order_id"]
        item1_id = c1.json()["data"]["items"][0]["item_id"]

        assert (
            client.patch(
                f"/api/v1/shopkeeper/orders/{ord1_id}/review",
                headers={"Authorization": f"Bearer {shop_a_token}"},
                json={
                    "items": [
                        {
                            "order_item_id": item1_id,
                            "is_available": True,
                            "fulfilled_qty": "2",
                            "fulfilled_unit": "kg",
                        }
                    ]
                },
            ).status_code
            == 200
        )
        assert (
            client.patch(
                f"/api/v1/shopkeeper/orders/{ord1_id}/manual-prices",
                headers={"Authorization": f"Bearer {shop_a_token}"},
                json={"items": [{"order_item_id": item1_id, "manual_line_amount": "90.00"}]},
            ).status_code
            == 200
        )

        # Unauthenticated -> 401; Customer -> 403; Cross-store -> 404.
        assert client.post(f"/api/v1/shopkeeper/orders/{ord1_id}/invoice").status_code == 401
        assert (
            client.post(
                f"/api/v1/shopkeeper/orders/{ord1_id}/invoice",
                headers={"Authorization": f"Bearer {cust_token}"},
            ).status_code
            == 403
        )
        assert (
            client.post(
                f"/api/v1/shopkeeper/orders/{ord1_id}/invoice",
                headers={"Authorization": f"Bearer {shop_b_token}"},
            ).status_code
            == 404
        )
        assert (
            client.get(
                f"/api/v1/shopkeeper/orders/{ord1_id}/invoice",
                headers={"Authorization": f"Bearer {shop_b_token}"},
            ).status_code
            == 404
        )

        # Atomic rollback when InvoiceItem batch insertion fails -> zero Invoices left behind.
        actor_a = SimpleNamespace(
            user_id=shop_a_user.id,
            store_id=store_a.id,
            role="SHOPKEEPER",
            customer_id=None,
            session_id=uuid.uuid4(),
        )
        with session_factory() as fail_db:
            original_add_all = fail_db.add_all

            def failing_add_all(instances: object) -> None:
                raise SQLAlchemyError("Simulated invoice_items persistence error")

            fail_db.add_all = failing_add_all  # type: ignore[method-assign]
            with pytest.raises(SQLAlchemyError):
                generate_shopkeeper_order_invoice(
                    fail_db, actor=actor_a, order_id=uuid.UUID(ord1_id)
                )
            fail_db.add_all = original_add_all  # type: ignore[method-assign]

        with session_factory() as verify_db:
            assert (
                verify_db.scalar(
                    select(Invoice).where(Invoice.order_id == uuid.UUID(ord1_id))
                )
                is None
            )
            assert verify_db.scalar(select(InvoiceItem)) is None

        # Concurrent generation on the same order -> strictly 1 succeeds, 1 raises ORDER_ALREADY_INVOICED.
        barrier = Barrier(2)

        def worker() -> str:
            with session_factory() as db:
                barrier.wait(timeout=10)
                try:
                    inv = generate_shopkeeper_order_invoice(
                        db, actor=actor_a, order_id=uuid.UUID(ord1_id)
                    )
                    return f"CREATED:{inv.invoice_number}"
                except Exception as exc:
                    return f"ERROR:{getattr(exc, 'error_code', type(exc).__name__)}"

        with ThreadPoolExecutor(max_workers=2) as pool:
            futures = [pool.submit(worker) for _ in range(2)]
            outcomes = sorted(f.result() for f in futures)

        assert outcomes == ["CREATED:INV-000002", "ERROR:ORDER_ALREADY_INVOICED"]

        with session_factory() as check_db:
            rows = list(
                check_db.scalars(
                    select(Invoice).where(Invoice.order_id == uuid.UUID(ord1_id))
                )
            )
            assert len(rows) == 1

        # Cancelled order -> 409 ORDER_CANCELLED.
        c2 = client.post(
            "/api/v1/customer/orders",
            headers={
                "Authorization": f"Bearer {cust_token}",
                "Idempotency-Key": "phase48-cancel-2",
            },
            json={
                "store_id": str(store_a.id),
                "items": [
                    {
                        "item_type": "CATALOG",
                        "product_id": str(prod_a.id),
                        "requested_qty": 1,
                        "requested_unit": "kg",
                    }
                ],
            },
        )
        ord2_id = c2.json()["data"]["order_id"]
        with session_factory() as db:
            o2 = db.scalar(select(Order).where(Order.id == uuid.UUID(ord2_id)))
            assert o2 is not None
            o2.is_cancelled = True
            db.commit()

        cancel_inv = client.post(
            f"/api/v1/shopkeeper/orders/{ord2_id}/invoice",
            headers={"Authorization": f"Bearer {shop_a_token}"},
        )
        assert cancel_inv.status_code == 409
        assert cancel_inv.json()["error"]["code"] == "ORDER_CANCELLED"
