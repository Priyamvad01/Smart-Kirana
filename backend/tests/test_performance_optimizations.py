"""Phase 69 regression tests: constant-query Udhaar batching & outbox zero-arg session factory."""

from decimal import Decimal
from unittest.mock import patch

from sqlalchemy import event

from app.core.config import load_validated_settings
from app.models import Category, Product
from app.services import fcm_outbox, whatsapp_outbox
from tests.test_shopkeeper_invoice_generation import (
    _isolated_migrated_db,
    _login_user,
    _make_test_client,
    _seed_store,
    _seed_user,
)


def _create_invoice_with_cash(client, *, store_id, cust_tok, shop_tok, prod_id, amount, cash, key):
    r = client.post(
        "/api/v1/customer/orders",
        headers={"Authorization": f"Bearer {cust_tok}", "Idempotency-Key": f"ord-{key}"},
        json={
            "store_id": str(store_id),
            "items": [
                {
                    "item_type": "CATALOG",
                    "product_id": str(prod_id),
                    "requested_qty": "1.000",
                    "requested_unit": "kg",
                }
            ],
        },
    )
    assert r.status_code == 201
    oid = r.json()["data"]["order_id"]
    iid = client.get(
        f"/api/v1/shopkeeper/orders/{oid}",
        headers={"Authorization": f"Bearer {shop_tok}"},
    ).json()["data"]["items"][0]["order_item_id"]
    assert (
        client.patch(
            f"/api/v1/shopkeeper/orders/{oid}/review",
            headers={"Authorization": f"Bearer {shop_tok}"},
            json={
                "items": [
                    {
                        "order_item_id": iid,
                        "is_available": True,
                        "fulfilled_qty": "1.000",
                        "fulfilled_unit": "kg",
                    }
                ]
            },
        ).status_code
        == 200
    )
    assert (
        client.patch(
            f"/api/v1/shopkeeper/orders/{oid}/manual-prices",
            headers={"Authorization": f"Bearer {shop_tok}"},
            json={"items": [{"order_item_id": iid, "manual_line_amount": amount}]},
        ).status_code
        == 200
    )
    inv_id = client.post(
        f"/api/v1/shopkeeper/orders/{oid}/invoice",
        headers={"Authorization": f"Bearer {shop_tok}"},
    ).json()["data"]["invoice_id"]
    assert (
        client.post(
            f"/api/v1/shopkeeper/invoices/{inv_id}/payments/cash",
            headers={"Authorization": f"Bearer {shop_tok}", "Idempotency-Key": f"pay-{key}"},
            json={"amount": cash},
        ).status_code
        == 201
    )


def test_outbox_dispatch_cycles_call_zero_arg_get_session_factory() -> None:
    """Ensure FCM & WhatsApp outbox dispatch threads never pass unhashable Settings to get_session_factory."""
    cfg = load_validated_settings(env_file=None, ENVIRONMENT="testing")
    with _isolated_migrated_db() as (_engine, session_factory):
        with (
            patch.object(fcm_outbox, "get_session_factory", return_value=session_factory) as fcm_mock,
            patch.object(
                whatsapp_outbox, "get_session_factory", return_value=session_factory
            ) as wa_mock,
        ):
            fcm_outbox._run_dispatch_cycle_safe(settings=cfg)
            whatsapp_outbox._run_whatsapp_dispatch_cycle_safe(settings=cfg)

        fcm_mock.assert_called_once_with()
        wa_mock.assert_called_once_with()


def test_shopkeeper_udhaar_dashboard_uses_constant_query_count() -> None:
    """Verify GET /shopkeeper/udhaar eliminates N+1 queries (constant O(1) count as customers grow)."""
    cfg = load_validated_settings(env_file=None, ENVIRONMENT="testing", RATE_LIMIT_ENABLED=False)
    with _isolated_migrated_db() as (engine, session_factory):
        store = _seed_store(session_factory, name_en="Batch Udhaar Store", phone_number="9876710001")
        _seed_user(
            session_factory,
            store_id=store.id,
            role="SHOPKEEPER",
            mobile_number="+919876710001",
            full_name="Batch Owner",
            pin="1234",
        )
        with session_factory() as db:
            cat = Category(
                store_id=store.id, name_en="Grains", name_hi="अनाज", sort_order=1, is_active=True
            )
            db.add(cat)
            db.flush()
            prod = Product(
                store_id=store.id,
                category_id=cat.id,
                name_en="Atta",
                name_hi="आटा",
                default_unit="kg",
                internal_reference_price=Decimal("50.00"),
                is_active=True,
                is_available=True,
            )
            db.add(prod)
            db.commit()
            prod_id = prod.id

        client = _make_test_client(session_factory, cfg)
        shop_tok = _login_user(client, store_id=store.id, mobile_number="+919876710001", pin="1234")

        # Seed 2 customers
        for i in range(2):
            mob = f"+91987671001{i}"
            _seed_user(
                session_factory,
                store_id=store.id,
                role="CUSTOMER",
                mobile_number=mob,
                full_name=f"Cust {i}",
                pin="5678",
            )
            tok = _login_user(client, store_id=store.id, mobile_number=mob, pin="5678")
            _create_invoice_with_cash(
                client,
                store_id=store.id,
                cust_tok=tok,
                shop_tok=shop_tok,
                prod_id=prod_id,
                amount="100.00",
                cash="40.00",
                key=f"batch-{i}",
            )

        qcount = {"n": 0}

        def count_sql(_conn, _cursor, _stmt, _params, _ctx, _many):
            qcount["n"] += 1

        event.listen(engine, "before_cursor_execute", count_sql)
        try:
            qcount["n"] = 0
            r2 = client.get(
                "/api/v1/shopkeeper/udhaar", headers={"Authorization": f"Bearer {shop_tok}"}
            )
            assert r2.status_code == 200
            queries_for_2 = qcount["n"]
            assert Decimal(r2.json()["data"]["total_store_udhaar_outstanding"]) == Decimal("120.00")
            assert all(c["ledger_reconciled"] for c in r2.json()["data"]["customers"])

            # Add 6 more customers (8 total, 4x scale)
            event.remove(engine, "before_cursor_execute", count_sql)
            for i in range(2, 8):
                mob = f"+91987671001{i}"
                _seed_user(
                    session_factory,
                    store_id=store.id,
                    role="CUSTOMER",
                    mobile_number=mob,
                    full_name=f"Cust {i}",
                    pin="5678",
                )
                tok = _login_user(client, store_id=store.id, mobile_number=mob, pin="5678")
                _create_invoice_with_cash(
                    client,
                    store_id=store.id,
                    cust_tok=tok,
                    shop_tok=shop_tok,
                    prod_id=prod_id,
                    amount="100.00",
                    cash="40.00",
                    key=f"batch-{i}",
                )
            event.listen(engine, "before_cursor_execute", count_sql)

            qcount["n"] = 0
            r8 = client.get(
                "/api/v1/shopkeeper/udhaar", headers={"Authorization": f"Bearer {shop_tok}"}
            )
            assert r8.status_code == 200
            queries_for_8 = qcount["n"]
            assert Decimal(r8.json()["data"]["total_store_udhaar_outstanding"]) == Decimal("480.00")
            assert len(r8.json()["data"]["customers"]) == 8
            assert all(c["ledger_reconciled"] for c in r8.json()["data"]["customers"])

            # Strictly constant O(1) SQL queries regardless of customer count
            # (11 baseline + 2 batched queries for processed refunds and lost disputes in Phase 76).
            assert queries_for_8 == queries_for_2, (
                f"Expected constant query count, got 2->{queries_for_2}, 8->{queries_for_8}"
            )
            assert queries_for_8 <= 14
        finally:
            if event.contains(engine, "before_cursor_execute", count_sql):
                event.remove(engine, "before_cursor_execute", count_sql)
