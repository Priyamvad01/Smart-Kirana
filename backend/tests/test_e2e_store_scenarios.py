"""Phase 68 — End-to-End Realistic Store Scenarios (Scenarios A–G).

All tests run against isolated, freshly migrated PostgreSQL 19 databases using
deterministic mocks for external payment/FCM/WhatsApp providers (zero live calls).
"""

from decimal import Decimal
import hashlib
import hmac
import json
import uuid

from sqlalchemy import func, select

from app.core.config import load_validated_settings
from app.models import (
    Category,
    Customer,
    GatewayExpense,
    Invoice,
    InvoiceAdjustmentAuditLog,
    Notification,
    NotificationOutbox,
    Order,
    Payment,
    Product,
    Store,
    UdhaarLedgerEntry,
    User,
    WhatsappNotificationDelivery,
)
from app.services.whatsapp_outbox import dispatch_pending_whatsapp_deliveries_batch
from app.services.whatsapp_sender import MockWhatsappSender
from tests.test_shopkeeper_invoice_generation import (
    _isolated_migrated_db,
    _login_user,
    _make_test_client,
    _seed_store,
    _seed_user,
)

_RZP_KEY_ID = "rzp_test_p68_mock_key"
_RZP_KEY_SECRET = "rzp_test_p68_secret_000111222"
_RZP_WEBHOOK_SECRET = "rzp_test_p68_whsec_333444555"


def _p68_settings():
    return load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        OTP_DELIVERY_MODE="mock",
        RAZORPAY_ENABLED=True,
        RAZORPAY_MOCK_MODE=True,
        RAZORPAY_KEY_ID=_RZP_KEY_ID,
        RAZORPAY_KEY_SECRET=_RZP_KEY_SECRET,
        RAZORPAY_WEBHOOK_SECRET=_RZP_WEBHOOK_SECRET,
        RATE_LIMIT_ENABLED=False,
    )


def _sign_rzp_payment(order_id: str, payment_id: str) -> str:
    return hmac.new(
        _RZP_KEY_SECRET.encode("utf-8"),
        f"{order_id}|{payment_id}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def _sign_rzp_webhook(raw_body: bytes) -> str:
    return hmac.new(
        _RZP_WEBHOOK_SECRET.encode("utf-8"),
        raw_body,
        hashlib.sha256,
    ).hexdigest()


def _seed_store_catalog(session_factory, *, store_id: uuid.UUID, upi_id: str | None = None):
    with session_factory() as db:
        if upi_id is not None:
            store = db.scalar(select(Store).where(Store.id == store_id))
            assert store is not None
            store.upi_id = upi_id
            store.upi_display_name = f"{store.name_en} UPI"

        cat_grains = Category(
            store_id=store_id,
            name_en="Atta, Rice & Dal",
            name_hi="आटा, चावल और दाल",
            sort_order=1,
            is_active=True,
        )
        cat_oil = Category(
            store_id=store_id,
            name_en="Oil & Ghee",
            name_hi="तेल और घी",
            sort_order=2,
            is_active=True,
        )
        db.add_all([cat_grains, cat_oil])
        db.flush()

        p_atta = Product(
            store_id=store_id,
            category_id=cat_grains.id,
            name_en="Sharbati Atta",
            name_hi="शरबती आटा",
            default_unit="kg",
            internal_reference_price=Decimal("42.00"),
            is_active=True,
            is_available=True,
        )
        p_dal = Product(
            store_id=store_id,
            category_id=cat_grains.id,
            name_en="Toor Dal",
            name_hi="तूर दाल",
            default_unit="kg",
            internal_reference_price=Decimal("150.00"),
            is_active=True,
            is_available=True,
        )
        p_ghee = Product(
            store_id=store_id,
            category_id=cat_oil.id,
            name_en="Desi Ghee",
            name_hi="देसी घी",
            default_unit="litre",
            internal_reference_price=Decimal("650.00"),
            is_active=True,
            is_available=True,
        )
        db.add_all([p_atta, p_dal, p_ghee])
        db.commit()
        return p_atta.id, p_dal.id, p_ghee.id


def _make_app_invoice(
    client,
    *,
    store_id: uuid.UUID,
    cust_token: str,
    shop_token: str,
    prod_id: uuid.UUID,
    amount_str: str,
    idem_key: str,
) -> tuple[str, str]:
    ord_resp = client.post(
        "/api/v1/customer/orders",
        headers={"Authorization": f"Bearer {cust_token}", "Idempotency-Key": idem_key},
        json={
            "store_id": str(store_id),
            "items": [
                {
                    "item_type": "CATALOG",
                    "product_id": str(prod_id),
                    "requested_qty": "2.000",
                    "requested_unit": "kg",
                }
            ],
        },
    )
    assert ord_resp.status_code == 201, ord_resp.text
    order_id = ord_resp.json()["data"]["order_id"]
    detail = client.get(
        f"/api/v1/shopkeeper/orders/{order_id}",
        headers={"Authorization": f"Bearer {shop_token}"},
    )
    assert detail.status_code == 200
    item_id = detail.json()["data"]["items"][0]["order_item_id"]

    assert (
        client.patch(
            f"/api/v1/shopkeeper/orders/{order_id}/review",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={
                "items": [
                    {
                        "order_item_id": item_id,
                        "is_available": True,
                        "fulfilled_qty": "2.000",
                        "fulfilled_unit": "kg",
                    }
                ]
            },
        ).status_code
        == 200
    )
    assert (
        client.patch(
            f"/api/v1/shopkeeper/orders/{order_id}/manual-prices",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={"items": [{"order_item_id": item_id, "manual_line_amount": amount_str}]},
        ).status_code
        == 200
    )
    inv_resp = client.post(
        f"/api/v1/shopkeeper/orders/{order_id}/invoice",
        headers={"Authorization": f"Bearer {shop_token}"},
    )
    assert inv_resp.status_code == 201, inv_resp.text
    return order_id, inv_resp.json()["data"]["invoice_id"]


def test_scenario_a_registered_customer_shopping_and_billing_workflow() -> None:
    """Scenario A: Bilingual selection, partial fulfillment, unavailable item, manual price, immutable invoice."""
    with _isolated_migrated_db() as (_engine, session_factory):
        store = _seed_store(session_factory, name_en="Gupta Kirana", phone_number="9876600001")
        _seed_user(
            session_factory,
            store_id=store.id,
            role="SHOPKEEPER",
            mobile_number="+919876600001",
            full_name="Mohan Gupta",
            pin="1234",
        )
        _seed_user(
            session_factory,
            store_id=store.id,
            role="CUSTOMER",
            mobile_number="+919876600002",
            full_name="Anita Verma",
            pin="5678",
        )
        p_atta, p_dal, p_ghee = _seed_store_catalog(session_factory, store_id=store.id)
        client = _make_test_client(session_factory, _p68_settings())

        shop_tok = _login_user(client, store_id=store.id, mobile_number="+919876600001", pin="1234")
        cust_tok = _login_user(client, store_id=store.id, mobile_number="+919876600002", pin="5678")

        # Customer browses bilingual catalog (no prices exposed)
        cat = client.get("/api/v1/customer/catalog", headers={"Authorization": f"Bearer {cust_tok}"})
        assert cat.status_code == 200
        assert len(cat.json()["data"]["products"]) == 3
        assert "internal_reference_price" not in cat.text

        # Customer submits catalog + unavailable item + custom request
        ord_resp = client.post(
            "/api/v1/customer/orders",
            headers={"Authorization": f"Bearer {cust_tok}", "Idempotency-Key": "scen-a-ord-1"},
            json={
                "store_id": str(store.id),
                "items": [
                    {
                        "item_type": "CATALOG",
                        "product_id": str(p_atta),
                        "requested_qty": "5.000",
                        "requested_unit": "kg",
                    },
                    {
                        "item_type": "CATALOG",
                        "product_id": str(p_ghee),
                        "requested_qty": "1.000",
                        "requested_unit": "litre",
                    },
                    {
                        "item_type": "CUSTOM_REQUEST",
                        "custom_product_name": "धनिया पत्ती ताजा",
                        "requested_qty": "2.000",
                        "requested_unit": "bundle",
                    },
                ],
            },
        )
        assert ord_resp.status_code == 201, ord_resp.text
        order_id = ord_resp.json()["data"]["order_id"]

        # Shopkeeper sees NEW_ORDER notification and opens order from dashboard
        sk_unread = client.get(
            "/api/v1/shopkeeper/notifications/unread-count",
            headers={"Authorization": f"Bearer {shop_tok}"},
        )
        assert sk_unread.status_code == 200
        assert sk_unread.json()["data"]["unread_count"] == 1

        dash = client.get("/api/v1/shopkeeper/orders", headers={"Authorization": f"Bearer {shop_tok}"})
        assert dash.status_code == 200
        assert dash.json()["data"]["orders"][0]["order_id"] == order_id

        detail = client.get(
            f"/api/v1/shopkeeper/orders/{order_id}",
            headers={"Authorization": f"Bearer {shop_tok}"},
        )
        items = detail.json()["data"]["items"]
        atta_item = next(i for i in items if i["product_id"] == str(p_atta))
        ghee_item = next(i for i in items if i["product_id"] == str(p_ghee))
        custom_item = next(i for i in items if i["item_type"] == "CUSTOM_REQUEST")

        # Mark atta partially fulfilled (4.5 kg), ghee UNAVAILABLE, custom available
        rev = client.patch(
            f"/api/v1/shopkeeper/orders/{order_id}/review",
            headers={"Authorization": f"Bearer {shop_tok}"},
            json={
                "items": [
                    {
                        "order_item_id": atta_item["order_item_id"],
                        "is_available": True,
                        "fulfilled_qty": "4.500",
                        "fulfilled_unit": "kg",
                    },
                    {
                        "order_item_id": ghee_item["order_item_id"],
                        "is_available": False,
                    },
                    {
                        "order_item_id": custom_item["order_item_id"],
                        "is_available": True,
                        "fulfilled_qty": "2.000",
                        "fulfilled_unit": "bundle",
                    },
                ]
            },
        )
        assert rev.status_code == 200, rev.text

        # Manual line amounts only for fulfilled items (₹225.00 + ₹30.00 = ₹255.00)
        price_resp = client.patch(
            f"/api/v1/shopkeeper/orders/{order_id}/manual-prices",
            headers={"Authorization": f"Bearer {shop_tok}"},
            json={
                "items": [
                    {"order_item_id": atta_item["order_item_id"], "manual_line_amount": "225.00"},
                    {"order_item_id": custom_item["order_item_id"], "manual_line_amount": "30.00"},
                ]
            },
        )
        assert price_resp.status_code == 200

        bill = client.get(
            f"/api/v1/shopkeeper/orders/{order_id}/bill-summary",
            headers={"Authorization": f"Bearer {shop_tok}"},
        )
        assert bill.status_code == 200
        assert Decimal(bill.json()["data"]["subtotal"]) == Decimal("255.00")

        # Generate immutable invoice (unavailable ghee excluded from invoice items)
        inv_resp = client.post(
            f"/api/v1/shopkeeper/orders/{order_id}/invoice",
            headers={"Authorization": f"Bearer {shop_tok}"},
        )
        assert inv_resp.status_code == 201
        inv_data = inv_resp.json()["data"]
        invoice_id = inv_data["invoice_id"]
        assert Decimal(inv_data["original_total"]) == Decimal("255.00")
        assert len(inv_data["items"]) == 2

        # Duplicate invoice generation is blocked (409)
        dup_inv = client.post(
            f"/api/v1/shopkeeper/orders/{order_id}/invoice",
            headers={"Authorization": f"Bearer {shop_tok}"},
        )
        assert dup_inv.status_code == 409

        # Customer receives INVOICE_GENERATED notification and views invoice balance
        c_notif = client.get(
            "/api/v1/customer/notifications",
            headers={"Authorization": f"Bearer {cust_tok}"},
        )
        assert c_notif.status_code == 200
        assert c_notif.json()["data"]["notifications"][0]["notification_type"] == "INVOICE_GENERATED"

        c_pay = client.get(
            f"/api/v1/customer/invoices/{invoice_id}/payment-interface",
            headers={"Authorization": f"Bearer {cust_tok}"},
        )
        assert c_pay.status_code == 200
        assert Decimal(c_pay.json()["data"]["outstanding_amount"]) == Decimal("255.00")
        assert c_pay.json()["data"]["payment_status"] == "UNPAID"
        _ = p_dal


def test_scenario_b_partial_and_full_payment_workflow() -> None:
    """Scenario B: Partial Cash, pending UPI, rejected UPI, verified UPI, final installment -> PAID."""
    with _isolated_migrated_db() as (_engine, session_factory):
        store = _seed_store(session_factory, name_en="B-Mart Kirana", phone_number="9876600101")
        _seed_user(
            session_factory,
            store_id=store.id,
            role="SHOPKEEPER",
            mobile_number="+919876600101",
            full_name="Owner B",
            pin="1234",
        )
        _seed_user(
            session_factory,
            store_id=store.id,
            role="CUSTOMER",
            mobile_number="+919876600102",
            full_name="Customer B",
            pin="5678",
        )
        p_atta, _, _ = _seed_store_catalog(session_factory, store_id=store.id, upi_id="bmart@upi")
        client = _make_test_client(session_factory, _p68_settings())

        shop_tok = _login_user(client, store_id=store.id, mobile_number="+919876600101", pin="1234")
        cust_tok = _login_user(client, store_id=store.id, mobile_number="+919876600102", pin="5678")

        _, inv_id = _make_app_invoice(
            client,
            store_id=store.id,
            cust_token=cust_tok,
            shop_token=shop_tok,
            prod_id=p_atta,
            amount_str="500.00",
            idem_key="scen-b-ord",
        )

        # 1. Partial Cash ₹150.00 -> outstanding ₹350.00
        c1 = client.post(
            f"/api/v1/shopkeeper/invoices/{inv_id}/payments/cash",
            headers={"Authorization": f"Bearer {shop_tok}", "Idempotency-Key": "sb-c1"},
            json={"amount": "150.00"},
        )
        assert c1.status_code == 201
        assert Decimal(c1.json()["data"]["summary"]["outstanding_amount"]) == Decimal("350.00")

        # 2. Pending UPI ₹100.00 does NOT reduce balance
        u1 = client.post(
            f"/api/v1/customer/invoices/{inv_id}/payments/upi-intent",
            headers={"Authorization": f"Bearer {cust_tok}", "Idempotency-Key": "sb-u1"},
            json={"amount": "100.00", "upi_reference": "UTRSB0000001"},
        )
        assert u1.status_code == 201
        u1_id = u1.json()["data"]["payment"]["payment_id"]
        assert Decimal(u1.json()["data"]["payment_interface"]["outstanding_amount"]) == Decimal("350.00")

        # 3. Reject UPI claim -> still ₹350.00, zero credit/notification
        r1 = client.post(
            f"/api/v1/shopkeeper/payments/{u1_id}/verify-upi",
            headers={"Authorization": f"Bearer {shop_tok}"},
            json={"decision": "REJECTED", "upi_reference": "UTRSB0000001"},
        )
        assert r1.status_code == 200
        assert Decimal(r1.json()["data"]["summary"]["outstanding_amount"]) == Decimal("350.00")

        # 4. Submit & verify valid UPI ₹200.00 -> outstanding ₹150.00
        u2 = client.post(
            f"/api/v1/customer/invoices/{inv_id}/payments/upi-intent",
            headers={"Authorization": f"Bearer {cust_tok}", "Idempotency-Key": "sb-u2"},
            json={"amount": "200.00", "upi_reference": "UTRSB0000002"},
        )
        assert u2.status_code == 201
        u2_id = u2.json()["data"]["payment"]["payment_id"]
        v2 = client.post(
            f"/api/v1/shopkeeper/payments/{u2_id}/verify-upi",
            headers={"Authorization": f"Bearer {shop_tok}"},
            json={"decision": "VERIFIED", "upi_reference": "UTRSB0000002"},
        )
        assert v2.status_code == 200
        assert Decimal(v2.json()["data"]["summary"]["outstanding_amount"]) == Decimal("150.00")

        # 5. Final Cash ₹150.00 -> PAID, ₹0.00 outstanding
        c2 = client.post(
            f"/api/v1/shopkeeper/invoices/{inv_id}/payments/cash",
            headers={"Authorization": f"Bearer {shop_tok}", "Idempotency-Key": "sb-c2"},
            json={"amount": "150.00"},
        )
        assert c2.status_code == 201
        assert c2.json()["data"]["summary"]["payment_status"] == "PAID"
        assert Decimal(c2.json()["data"]["summary"]["outstanding_amount"]) == Decimal("0.00")

        # Verify payment history shows all 4 rows, Udhaar reconciled, 3 PAYMENT_RECORDED notifications
        hist = client.get(
            f"/api/v1/customer/invoices/{inv_id}/payments/history",
            headers={"Authorization": f"Bearer {cust_tok}"},
        )
        assert hist.status_code == 200
        assert len(hist.json()["data"]["payments"]) == 4

        with session_factory() as db:
            assert (
                db.scalar(
                    select(func.count())
                    .select_from(Notification)
                    .where(Notification.notification_type == "PAYMENT_RECORDED")
                )
                == 3
            )
            assert (
                db.scalar(
                    select(func.count())
                    .select_from(UdhaarLedgerEntry)
                    .where(UdhaarLedgerEntry.entry_type == "PAYMENT_CREDIT")
                )
                == 3
            )

        recon = client.get(
            "/api/v1/shopkeeper/financial-reconciliation",
            headers={"Authorization": f"Bearer {shop_tok}"},
        )
        assert recon.status_code == 200
        assert recon.json()["data"]["is_reconciled"] is True


def test_scenario_c_razorpay_online_payment_workflow() -> None:
    """Scenario C: Integer paise, invalid/valid HMAC, duplicate webhooks, late failure, separate GatewayExpense."""
    with _isolated_migrated_db() as (_engine, session_factory):
        store = _seed_store(session_factory, name_en="C-Mart Kirana", phone_number="9876600201")
        _seed_user(
            session_factory,
            store_id=store.id,
            role="SHOPKEEPER",
            mobile_number="+919876600201",
            full_name="Owner C",
            pin="1234",
        )
        _seed_user(
            session_factory,
            store_id=store.id,
            role="CUSTOMER",
            mobile_number="+919876600202",
            full_name="Customer C",
            pin="5678",
        )
        p_atta, _, _ = _seed_store_catalog(session_factory, store_id=store.id)
        client = _make_test_client(session_factory, _p68_settings())

        shop_tok = _login_user(client, store_id=store.id, mobile_number="+919876600201", pin="1234")
        cust_tok = _login_user(client, store_id=store.id, mobile_number="+919876600202", pin="5678")

        _, inv_id = _make_app_invoice(
            client,
            store_id=store.id,
            cust_token=cust_tok,
            shop_token=shop_tok,
            prod_id=p_atta,
            amount_str="300.00",
            idem_key="scen-c-ord",
        )

        ord_1 = client.post(
            f"/api/v1/customer/invoices/{inv_id}/payments/razorpay/order",
            headers={"Authorization": f"Bearer {cust_tok}", "Idempotency-Key": "sc-o1"},
            json={"amount": "175.50"},
        )
        assert ord_1.status_code == 201
        assert ord_1.json()["data"]["amount_paise"] == 17550
        rzp_ord_1 = ord_1.json()["data"]["razorpay_order_id"]

        # Invalid signature rejected
        assert (
            client.post(
                "/api/v1/customer/payments/razorpay/verify",
                headers={"Authorization": f"Bearer {cust_tok}"},
                json={
                    "razorpay_order_id": rzp_ord_1,
                    "razorpay_payment_id": "pay_sc_001",
                    "razorpay_signature": "f" * 64,
                },
            ).status_code
            == 403
        )

        # Valid signature settles payment
        ver = client.post(
            "/api/v1/customer/payments/razorpay/verify",
            headers={"Authorization": f"Bearer {cust_tok}"},
            json={
                "razorpay_order_id": rzp_ord_1,
                "razorpay_payment_id": "pay_sc_001",
                "razorpay_signature": _sign_rzp_payment(rzp_ord_1, "pay_sc_001"),
            },
        )
        assert ver.status_code == 200
        assert Decimal(ver.json()["data"]["payment_interface"]["outstanding_amount"]) == Decimal("124.50")

        # Signed webhook attaches separate GatewayExpense without reducing ₹175.50 customer credit
        cap_raw = json.dumps(
            {
                "event": "payment.captured",
                "payload": {
                    "payment": {
                        "entity": {
                            "id": "pay_sc_001",
                            "order_id": rzp_ord_1,
                            "amount": 17550,
                            "currency": "INR",
                            "fee": 414,
                            "tax": 63,
                        }
                    }
                },
            }
        ).encode("utf-8")
        wh1 = client.post(
            "/api/v1/webhooks/razorpay",
            content=cap_raw,
            headers={"Content-Type": "application/json", "X-Razorpay-Signature": _sign_rzp_webhook(cap_raw)},
        )
        assert wh1.status_code == 200
        assert wh1.json()["data"]["gateway_expense_recorded"] is True

        # Duplicate webhook & late payment.failed never duplicate expense or regress VERIFIED
        wh2 = client.post(
            "/api/v1/webhooks/razorpay",
            content=cap_raw,
            headers={"Content-Type": "application/json", "X-Razorpay-Signature": _sign_rzp_webhook(cap_raw)},
        )
        assert wh2.status_code == 200
        assert wh2.json()["data"]["gateway_expense_recorded"] is False

        fail_raw = json.dumps(
            {
                "event": "payment.failed",
                "payload": {
                    "payment": {
                        "entity": {"id": "pay_sc_001", "order_id": rzp_ord_1, "amount": 17550, "currency": "INR"}
                    }
                },
            }
        ).encode("utf-8")
        wh_late_fail = client.post(
            "/api/v1/webhooks/razorpay",
            content=fail_raw,
            headers={"Content-Type": "application/json", "X-Razorpay-Signature": _sign_rzp_webhook(fail_raw)},
        )
        assert wh_late_fail.status_code == 200
        assert wh_late_fail.json()["data"]["verification_status"] == "VERIFIED"

        # Second order genuinely fails via webhook
        ord_2 = client.post(
            f"/api/v1/customer/invoices/{inv_id}/payments/razorpay/order",
            headers={"Authorization": f"Bearer {cust_tok}", "Idempotency-Key": "sc-o2"},
            json={"amount": "124.50"},
        )
        assert ord_2.status_code == 201
        rzp_ord_2 = ord_2.json()["data"]["razorpay_order_id"]
        fail2_raw = json.dumps(
            {
                "event": "payment.failed",
                "payload": {
                    "payment": {
                        "entity": {"id": "pay_sc_002", "order_id": rzp_ord_2, "amount": 12450, "currency": "INR"}
                    }
                },
            }
        ).encode("utf-8")
        assert (
            client.post(
                "/api/v1/webhooks/razorpay",
                content=fail2_raw,
                headers={
                    "Content-Type": "application/json",
                    "X-Razorpay-Signature": _sign_rzp_webhook(fail2_raw),
                },
            ).json()["data"]["verification_status"]
            == "FAILED"
        )

        with session_factory() as db:
            exp = db.scalar(select(GatewayExpense))
            assert exp is not None
            assert exp.gross_payment_amount == Decimal("175.50")
            assert exp.total_charge_amount == Decimal("4.77")
            assert db.scalar(select(func.count()).select_from(UdhaarLedgerEntry).where(UdhaarLedgerEntry.entry_type == "PAYMENT_CREDIT")) == 1

        recon = client.get(
            "/api/v1/shopkeeper/financial-reconciliation",
            headers={"Authorization": f"Bearer {shop_tok}"},
        )
        assert recon.json()["data"]["is_reconciled"] is True


def test_scenario_d_invoice_adjustment_and_excess_credit_workflow() -> None:
    """Scenario D: Credit note causing EXCESS_PAID (never negative), then Debit note restoring balance."""
    with _isolated_migrated_db() as (_engine, session_factory):
        store = _seed_store(session_factory, name_en="D-Mart Kirana", phone_number="9876600301")
        _seed_user(
            session_factory,
            store_id=store.id,
            role="SHOPKEEPER",
            mobile_number="+919876600301",
            full_name="Owner D",
            pin="1234",
        )
        _seed_user(
            session_factory,
            store_id=store.id,
            role="CUSTOMER",
            mobile_number="+919876600302",
            full_name="Customer D",
            pin="5678",
        )
        p_atta, _, _ = _seed_store_catalog(session_factory, store_id=store.id)
        client = _make_test_client(session_factory, _p68_settings())

        shop_tok = _login_user(client, store_id=store.id, mobile_number="+919876600301", pin="1234")
        cust_tok = _login_user(client, store_id=store.id, mobile_number="+919876600302", pin="5678")

        _, inv_id = _make_app_invoice(
            client,
            store_id=store.id,
            cust_token=cust_tok,
            shop_token=shop_tok,
            prod_id=p_atta,
            amount_str="300.00",
            idem_key="scen-d-ord",
        )

        # Pay ₹250.00 Cash -> outstanding ₹50.00
        assert (
            client.post(
                f"/api/v1/shopkeeper/invoices/{inv_id}/payments/cash",
                headers={"Authorization": f"Bearer {shop_tok}", "Idempotency-Key": "sd-c1"},
                json={"amount": "250.00"},
            ).status_code
            == 201
        )

        # Credit Note ₹80.00 -> net payable ₹220.00, paid ₹250.00 -> EXCESS_PAID ₹30.00, outstanding ₹0.00
        cr = client.post(
            f"/api/v1/shopkeeper/invoices/{inv_id}/adjustments",
            headers={"Authorization": f"Bearer {shop_tok}", "Idempotency-Key": "sd-cr1"},
            json={"adjustment_type": "CREDIT", "amount": "80.00", "reason": "Returned torn bag"},
        )
        assert cr.status_code == 201
        cr_sum = cr.json()["data"]["summary"]
        assert Decimal(cr_sum["net_payable_total"]) == Decimal("220.00")
        assert Decimal(cr_sum["outstanding_amount"]) == Decimal("0.00")
        assert Decimal(cr_sum["excess_paid_amount"]) == Decimal("30.00")
        assert cr_sum["has_excess_payment"] is True
        assert cr_sum["payment_status"] == "EXCESS_PAID"

        # Debit Note ₹50.00 -> net payable ₹270.00, paid ₹250.00 -> PARTIALLY_PAID, outstanding ₹20.00
        dr = client.post(
            f"/api/v1/shopkeeper/invoices/{inv_id}/adjustments",
            headers={"Authorization": f"Bearer {shop_tok}", "Idempotency-Key": "sd-dr1"},
            json={"adjustment_type": "DEBIT", "amount": "50.00", "reason": "Added extra oil pouch"},
        )
        assert dr.status_code == 201
        dr_sum = dr.json()["data"]["summary"]
        assert Decimal(dr_sum["net_payable_total"]) == Decimal("270.00")
        assert Decimal(dr_sum["outstanding_amount"]) == Decimal("20.00")
        assert dr_sum["has_excess_payment"] is False
        assert dr_sum["payment_status"] == "PARTIALLY_PAID"

        # Original invoice remains immutable at ₹300.00 + 2 audit logs exist + reconciliation clean
        with session_factory() as db:
            inv = db.scalar(select(Invoice).where(Invoice.id == uuid.UUID(inv_id)))
            assert inv is not None and inv.original_total == Decimal("300.00")
            assert db.scalar(select(func.count()).select_from(InvoiceAdjustmentAuditLog)) == 2

        udhaar = client.get("/api/v1/customer/udhaar", headers={"Authorization": f"Bearer {cust_tok}"})
        assert udhaar.status_code == 200
        assert Decimal(udhaar.json()["data"]["total_outstanding_udhaar"]) == Decimal("20.00")
        assert udhaar.json()["data"]["ledger_reconciled"] is True


def test_scenario_e_walkin_anonymous_and_registered_customer_workflows() -> None:
    """Scenario E: Anonymous walk-in (cash-only, no Udhaar) + registered customer counter POS (partial + Udhaar)."""
    with _isolated_migrated_db() as (_engine, session_factory):
        store = _seed_store(session_factory, name_en="E-Mart Kirana", phone_number="9876600401")
        _seed_user(
            session_factory,
            store_id=store.id,
            role="SHOPKEEPER",
            mobile_number="+919876600401",
            full_name="Owner E",
            pin="1234",
        )
        _seed_user(
            session_factory,
            store_id=store.id,
            role="CUSTOMER",
            mobile_number="+919876600402",
            full_name="Vijay Kumar",
            pin="5678",
        )
        p_atta, _, _ = _seed_store_catalog(session_factory, store_id=store.id)
        client = _make_test_client(session_factory, _p68_settings())

        shop_tok = _login_user(client, store_id=store.id, mobile_number="+919876600401", pin="1234")

        # Anonymous partial cash rejected
        bad_anon = client.post(
            "/api/v1/shopkeeper/walkin/invoices",
            headers={"Authorization": f"Bearer {shop_tok}", "Idempotency-Key": "se-bad-anon"},
            json={
                "customer_mode": "ANONYMOUS_WALKIN",
                "items": [
                    {
                        "item_type": "WALKIN_ADHOC",
                        "description_en": "Biscuit",
                        "fulfilled_qty": "2.000",
                        "unit_label": "packet",
                        "line_amount": "40.00",
                    }
                ],
                "initial_payment": {"mode": "CASH", "cash_amount": "20.00"},
            },
        )
        assert bad_anon.status_code == 422

        # Anonymous full cash succeeds (no registered User created, no Udhaar entries)
        ok_anon = client.post(
            "/api/v1/shopkeeper/walkin/invoices",
            headers={"Authorization": f"Bearer {shop_tok}", "Idempotency-Key": "se-ok-anon"},
            json={
                "customer_mode": "ANONYMOUS_WALKIN",
                "items": [
                    {
                        "item_type": "WALKIN_ADHOC",
                        "description_en": "Biscuit",
                        "fulfilled_qty": "2.000",
                        "unit_label": "packet",
                        "line_amount": "40.00",
                    }
                ],
                "initial_payment": {"mode": "CASH", "cash_amount": "40.00"},
            },
        )
        assert ok_anon.status_code == 201

        with session_factory() as db:
            assert db.scalar(select(func.count()).select_from(User)) == 2  # only Owner E + Vijay
            assert db.scalar(select(func.count()).select_from(UdhaarLedgerEntry)) == 0

        # Search existing registered customer Vijay & issue partial-cash walk-in invoice
        search = client.get(
            "/api/v1/shopkeeper/customers?search=Vijay",
            headers={"Authorization": f"Bearer {shop_tok}"},
        )
        assert search.status_code == 200
        vijay_id = search.json()["data"]["customers"][0]["customer_id"]

        reg_wi = client.post(
            "/api/v1/shopkeeper/walkin/invoices",
            headers={"Authorization": f"Bearer {shop_tok}", "Idempotency-Key": "se-reg-wi"},
            json={
                "customer_mode": "REGISTERED",
                "customer_id": vijay_id,
                "items": [
                    {
                        "item_type": "CATALOG",
                        "product_id": str(p_atta),
                        "description_en": "Sharbati Atta",
                        "fulfilled_qty": "3.000",
                        "unit_label": "kg",
                        "line_amount": "140.00",
                    }
                ],
                "initial_payment": {"mode": "CASH", "cash_amount": "60.00"},
            },
        )
        assert reg_wi.status_code == 201, reg_wi.text

        ud = client.get(
            f"/api/v1/shopkeeper/udhaar/customers/{vijay_id}",
            headers={"Authorization": f"Bearer {shop_tok}"},
        )
        assert ud.status_code == 200
        assert Decimal(ud.json()["data"]["total_outstanding_udhaar"]) == Decimal("80.00")

        out = client.get(
            "/api/v1/shopkeeper/outstanding-summary",
            headers={"Authorization": f"Bearer {shop_tok}"},
        )
        assert Decimal(out.json()["data"]["walkin_verified_cash_payments"]) == Decimal("40.00")
        assert Decimal(out.json()["data"]["total_outstanding_udhaar"]) == Decimal("80.00")


def test_scenario_f_notifications_whatsapp_consent_and_deduplication() -> None:
    """Scenario F: Consent opt-out (SKIPPED) vs opt-in (PENDING), unread counts, read-all, zero live calls."""
    with _isolated_migrated_db() as (_engine, session_factory):
        store = _seed_store(session_factory, name_en="F-Mart Kirana", phone_number="9876600501")
        _seed_user(
            session_factory,
            store_id=store.id,
            role="SHOPKEEPER",
            mobile_number="+919876600501",
            full_name="Owner F",
            pin="1234",
        )
        _seed_user(
            session_factory,
            store_id=store.id,
            role="CUSTOMER",
            mobile_number="+919876600502",
            full_name="OptOut Cust",
            pin="5678",
        )
        _seed_user(
            session_factory,
            store_id=store.id,
            role="CUSTOMER",
            mobile_number="+919876600503",
            full_name="OptIn Cust",
            pin="5678",
        )
        p_atta, _, _ = _seed_store_catalog(session_factory, store_id=store.id, upi_id="fmart@upi")
        client = _make_test_client(session_factory, _p68_settings())

        shop_tok = _login_user(client, store_id=store.id, mobile_number="+919876600501", pin="1234")
        opt_out_tok = _login_user(client, store_id=store.id, mobile_number="+919876600502", pin="5678")
        opt_in_tok = _login_user(client, store_id=store.id, mobile_number="+919876600503", pin="5678")

        assert (
            client.patch(
                "/api/v1/customer/profile",
                headers={"Authorization": f"Bearer {opt_in_tok}"},
                json={"whatsapp_notifications_enabled": True},
            ).status_code
            == 200
        )

        # Create invoices for both customers
        _, inv_out = _make_app_invoice(
            client,
            store_id=store.id,
            cust_token=opt_out_tok,
            shop_token=shop_tok,
            prod_id=p_atta,
            amount_str="100.00",
            idem_key="sf-out",
        )
        _, inv_in = _make_app_invoice(
            client,
            store_id=store.id,
            cust_token=opt_in_tok,
            shop_token=shop_tok,
            prod_id=p_atta,
            amount_str="100.00",
            idem_key="sf-in",
        )

        # Pending UPI claim produces ZERO PAYMENT_RECORDED notification
        assert (
            client.post(
                f"/api/v1/customer/invoices/{inv_in}/payments/upi-intent",
                headers={"Authorization": f"Bearer {opt_in_tok}", "Idempotency-Key": "sf-u1"},
                json={"amount": "50.00", "upi_reference": "UTRSF0000001"},
            ).status_code
            == 201
        )
        assert (
            client.get(
                "/api/v1/customer/notifications/unread-count",
                headers={"Authorization": f"Bearer {opt_in_tok}"},
            ).json()["data"]["unread_count"]
            == 1
        )

        # Run WhatsApp outbox worker with deterministic MockWhatsappSender (zero live calls)
        with session_factory() as db:
            dispatch_pending_whatsapp_deliveries_batch(
                db,
                settings=_p68_settings(),
                sender=MockWhatsappSender(),
                batch_size=20,
            )

        # Verify opt-out customer's WhatsApp delivery row is SKIPPED, opt-in is ACCEPTED via mock
        with session_factory() as db:
            out_user = db.scalar(select(User).where(User.mobile_number == "+919876600502"))
            in_user = db.scalar(select(User).where(User.mobile_number == "+919876600503"))
            assert out_user is not None and in_user is not None
            wa_out = db.scalar(
                select(WhatsappNotificationDelivery).where(
                    WhatsappNotificationDelivery.recipient_user_id == out_user.id
                )
            )
            wa_in = db.scalar(
                select(WhatsappNotificationDelivery).where(
                    WhatsappNotificationDelivery.recipient_user_id == in_user.id
                )
            )
            assert wa_out is not None and wa_out.delivery_status == "SKIPPED"
            assert wa_out.last_error_category == "CONSENT_NOT_GRANTED"
            assert wa_in is not None and wa_in.delivery_status == "ACCEPTED"
            assert wa_in.provider_name == "MOCK"
            assert db.scalar(select(func.count()).select_from(NotificationOutbox)) >= 4

        # Shopkeeper marks all NEW_ORDER notifications read
        assert (
            client.post(
                "/api/v1/shopkeeper/notifications/read-all",
                headers={"Authorization": f"Bearer {shop_tok}"},
            ).json()["data"]["marked_count"]
            == 2
        )
        _ = inv_out


def test_scenario_g_multi_store_data_isolation() -> None:
    """Scenario G: Two independent stores with zero cross-store or cross-customer data leakage."""
    with _isolated_migrated_db() as (_engine, session_factory):
        store_a = _seed_store(session_factory, name_en="Store Alpha", phone_number="9876600601")
        store_b = _seed_store(session_factory, name_en="Store Beta", phone_number="9876600602")
        _seed_user(
            session_factory,
            store_id=store_a.id,
            role="SHOPKEEPER",
            mobile_number="+919876600601",
            full_name="Alpha Owner",
            pin="1234",
        )
        _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919876600603",
            full_name="Alpha Cust",
            pin="5678",
        )
        _seed_user(
            session_factory,
            store_id=store_b.id,
            role="SHOPKEEPER",
            mobile_number="+919876600602",
            full_name="Beta Owner",
            pin="1234",
        )
        _seed_user(
            session_factory,
            store_id=store_b.id,
            role="CUSTOMER",
            mobile_number="+919876600604",
            full_name="Beta Cust",
            pin="5678",
        )
        pa, _, _ = _seed_store_catalog(session_factory, store_id=store_a.id)
        pb, _, _ = _seed_store_catalog(session_factory, store_id=store_b.id)
        client = _make_test_client(session_factory, _p68_settings())

        shop_a = _login_user(client, store_id=store_a.id, mobile_number="+919876600601", pin="1234")
        cust_a = _login_user(client, store_id=store_a.id, mobile_number="+919876600603", pin="5678")
        shop_b = _login_user(client, store_id=store_b.id, mobile_number="+919876600602", pin="1234")
        cust_b = _login_user(client, store_id=store_b.id, mobile_number="+919876600604", pin="5678")

        ord_a, inv_a = _make_app_invoice(
            client,
            store_id=store_a.id,
            cust_token=cust_a,
            shop_token=shop_a,
            prod_id=pa,
            amount_str="180.00",
            idem_key="sg-a",
        )
        ord_b, inv_b = _make_app_invoice(
            client,
            store_id=store_b.id,
            cust_token=cust_b,
            shop_token=shop_b,
            prod_id=pb,
            amount_str="240.00",
            idem_key="sg-b",
        )

        # Store A cannot read Store B's order or invoice
        assert (
            client.get(
                f"/api/v1/shopkeeper/orders/{ord_b}",
                headers={"Authorization": f"Bearer {shop_a}"},
            ).status_code
            == 404
        )
        assert (
            client.get(
                f"/api/v1/shopkeeper/invoices/{inv_b}/payments",
                headers={"Authorization": f"Bearer {shop_a}"},
            ).status_code
            == 404
        )
        # Store A cannot modify Store B's product
        assert (
            client.patch(
                f"/api/v1/shopkeeper/products/{pb}/price",
                headers={"Authorization": f"Bearer {shop_a}"},
                json={"internal_reference_price": "999.00"},
            ).status_code
            == 404
        )
        # Customer A cannot access Customer B's invoice or payment history
        assert (
            client.get(
                f"/api/v1/customer/invoices/{inv_b}/payment-interface",
                headers={"Authorization": f"Bearer {cust_a}"},
            ).status_code
            == 404
        )
        assert (
            client.get(
                f"/api/v1/customer/invoices/{inv_b}/payments/history",
                headers={"Authorization": f"Bearer {cust_a}"},
            ).status_code
            == 404
        )
        # Shopkeeper A & B reconciliations and customer searches stay strictly isolated
        ra = client.get(
            "/api/v1/shopkeeper/financial-reconciliation",
            headers={"Authorization": f"Bearer {shop_a}"},
        ).json()["data"]
        rb = client.get(
            "/api/v1/shopkeeper/financial-reconciliation",
            headers={"Authorization": f"Bearer {shop_b}"},
        ).json()["data"]
        assert ra["checked_invoices"] == 1 and ra["store_id"] == str(store_a.id)
        assert rb["checked_invoices"] == 1 and rb["store_id"] == str(store_b.id)
        assert ra["is_reconciled"] is True and rb["is_reconciled"] is True

        cust_search_a = client.get(
            "/api/v1/shopkeeper/customers?search=Beta",
            headers={"Authorization": f"Bearer {shop_a}"},
        )
        assert cust_search_a.status_code == 200
        assert len(cust_search_a.json()["data"]["customers"]) == 0
        _ = (ord_a, inv_a)
