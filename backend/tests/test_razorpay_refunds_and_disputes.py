"""Phase 76 automated tests: Razorpay full/partial refunds, verification, chargebacks & ARCH-09."""

from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
import json
from threading import Barrier
import uuid

import httpx2 as httpx
import pytest
from sqlalchemy import func, select

from app.core.exceptions import AppException
from app.models import (
    GatewayExpense,
    Payment,
    RazorpayDispute,
    RazorpayRefund,
    UdhaarLedgerEntry,
)
import app.services.razorpay_refunds as razorpay_refunds
from app.services.razorpay_service import (
    MockRazorpayGatewayClient,
    RazorpayHttpGatewayClient,
    RazorpayRefundResult,
)
from tests.test_payment_verification_integrity import (
    _TEST_KEY_ID,
    _TEST_KEY_SECRET,
    _TEST_WEBHOOK_SECRET,
    _create_extra_priced_invoice,
    _make_razorpay_test_settings,
    _sign_payment,
    _sign_webhook,
)
from tests.test_shopkeeper_invoice_generation import (
    _isolated_migrated_db,
    _login_user,
    _make_test_client,
    _seed_product,
    _seed_store,
    _seed_user,
)


def _seed_store_with_paid_razorpay_invoice(
    session_factory,
    client,
    *,
    suffix: str,
    amount_str: str = "500.00",
):
    store = _seed_store(
        session_factory,
        name_en=f"Kirana Ref {suffix}",
        phone_number=f"98800000{suffix}",
    )
    shop_mob = f"+9198800000{suffix}"
    cust_mob = f"+9198800001{suffix}"
    _seed_user(session_factory, store_id=store.id, role="SHOPKEEPER", mobile_number=shop_mob, full_name="Owner Ref", pin="1234")
    _seed_user(session_factory, store_id=store.id, role="CUSTOMER", mobile_number=cust_mob, full_name="Cust Ref", pin="5678")
    prod = _seed_product(session_factory, store_id=store.id, reference_price=Decimal("100.00"))

    shop_tok = _login_user(client, store_id=store.id, mobile_number=shop_mob, pin="1234")
    cust_tok = _login_user(client, store_id=store.id, mobile_number=cust_mob, pin="5678")

    _ord, inv_id = _create_extra_priced_invoice(
        client,
        store_id=store.id,
        cust_token=cust_tok,
        shop_token=shop_tok,
        prod_id=prod.id,
        amount_str=amount_str,
        key_suffix=f"p76-inv-{suffix}",
    )
    o_resp = client.post(
        f"/api/v1/customer/invoices/{inv_id}/payments/razorpay/order",
        headers={"Authorization": f"Bearer {cust_tok}", "Idempotency-Key": f"p76-ord-{suffix}"},
        json={"amount": amount_str},
    )
    assert o_resp.status_code == 201, o_resp.text
    pay_id = uuid.UUID(o_resp.json()["data"]["payment"]["payment_id"])
    rzp_order_id = o_resp.json()["data"]["razorpay_order_id"]
    rzp_pay_id = f"pay_p76_{suffix}"

    wh_body = json.dumps(
        {
            "event": "payment.captured",
            "payload": {
                "payment": {
                    "entity": {
                        "id": rzp_pay_id,
                        "order_id": rzp_order_id,
                        "amount": int(Decimal(amount_str) * 100),
                        "currency": "INR",
                        "status": "captured",
                        "fee": 1180,
                        "tax": 180,
                    }
                }
            },
        }
    ).encode("utf-8")
    wh_resp = client.post(
        "/api/v1/webhooks/razorpay",
        content=wh_body,
        headers={
            "Content-Type": "application/json",
            "X-Razorpay-Signature": _sign_webhook(wh_body, secret=_TEST_WEBHOOK_SECRET),
            "X-Razorpay-Event-Id": f"evt_cap_p76_{suffix}",
        },
    )
    assert wh_resp.status_code == 200, wh_resp.text
    return store, shop_tok, cust_tok, inv_id, pay_id, rzp_pay_id, rzp_order_id


def _send_webhook(client, payload: dict, *, event_id: str):
    raw = json.dumps(payload).encode("utf-8")
    return client.post(
        "/api/v1/webhooks/razorpay",
        content=raw,
        headers={
            "Content-Type": "application/json",
            "X-Razorpay-Signature": _sign_webhook(raw, secret=_TEST_WEBHOOK_SECRET),
            "X-Razorpay-Event-Id": event_id,
        },
    )


def _assert_reconciled(client, shop_tok: str) -> dict:
    resp = client.get(
        "/api/v1/shopkeeper/financial-reconciliation",
        headers={"Authorization": f"Bearer {shop_tok}"},
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()["data"]
    assert data["is_reconciled"] is True, data
    assert data["issue_count"] == 0, data
    return data


def _count_ledger(session_factory, *, invoice_id: uuid.UUID, entry_type: str) -> int:
    with session_factory() as db:
        return int(
            db.scalar(
                select(func.count(UdhaarLedgerEntry.id)).where(
                    UdhaarLedgerEntry.invoice_id == invoice_id,
                    UdhaarLedgerEntry.entry_type == entry_type,
                )
            )
            or 0
        )


def _stub_gateway(*, create_fn=None, fetch_fn=None):
    mock = MockRazorpayGatewayClient(key_id=_TEST_KEY_ID)

    class _Stub:
        def create_order(self, **kw):
            return mock.create_order(**kw)

        def fetch_payment(self, **kw):
            return mock.fetch_payment(**kw)

        def create_refund(self, **kw):
            return create_fn(**kw) if create_fn else mock.create_refund(**kw)

        def fetch_refund(self, **kw):
            return fetch_fn(**kw) if fetch_fn else mock.fetch_refund(**kw)

    return _Stub()


def test_http_gateway_refund_create_and_fetch_transport() -> None:
    """Verify real RazorpayHttpGatewayClient POST /refund and GET /refunds/{id} + timeout/4xx."""
    seen: list[httpx.Request] = []

    def handler_create(req: httpx.Request) -> httpx.Response:
        seen.append(req)
        body = json.loads(req.content.decode("utf-8"))
        assert body["amount"] == 20000
        assert body["speed"] == "normal"
        assert req.headers.get("x-razorpay-idempotency") == "rf-idem-1"
        return httpx.Response(
            200,
            json={
                "id": "rfnd_live_76",
                "payment_id": "pay_live_76",
                "amount": 20000,
                "currency": "INR",
                "status": "pending",
                "speed_requested": "normal",
                "created_at": 1700000000,
            },
        )

    gw = RazorpayHttpGatewayClient(
        base_url="https://api.razorpay.com",
        key_id=_TEST_KEY_ID,
        key_secret=_TEST_KEY_SECRET,
        timeout_seconds=5.0,
        secrets_to_redact=(_TEST_KEY_SECRET,),
        transport=httpx.MockTransport(handler_create),
    )
    res = gw.create_refund(
        razorpay_payment_id="pay_live_76",
        amount_paise=20000,
        speed="normal",
        idempotency_key="rf-idem-1",
    )
    assert seen[0].method == "POST"
    assert seen[0].url.path == "/v1/payments/pay_live_76/refund"
    assert res.razorpay_refund_id == "rfnd_live_76"
    assert res.status == "pending"

    # Fetch refund
    gw_fetch = RazorpayHttpGatewayClient(
        base_url="https://api.razorpay.com",
        key_id=_TEST_KEY_ID,
        key_secret=_TEST_KEY_SECRET,
        timeout_seconds=5.0,
        secrets_to_redact=(_TEST_KEY_SECRET,),
        transport=httpx.MockTransport(
            lambda _r: httpx.Response(
                200,
                json={
                    "id": "rfnd_live_76",
                    "payment_id": "pay_live_76",
                    "amount": 20000,
                    "currency": "INR",
                    "status": "processed",
                },
            )
        ),
    )
    fetched = gw_fetch.fetch_refund(razorpay_refund_id="rfnd_live_76")
    assert fetched.status == "processed"

    # Timeout raises 504 RAZORPAY_REFUND_TIMEOUT (uncertain!)
    gw_to = RazorpayHttpGatewayClient(
        base_url="https://api.razorpay.com",
        key_id=_TEST_KEY_ID,
        key_secret=_TEST_KEY_SECRET,
        timeout_seconds=5.0,
        secrets_to_redact=(_TEST_KEY_SECRET,),
        transport=httpx.MockTransport(lambda r: (_ for _ in ()).throw(httpx.ReadTimeout("timeout", request=r))),
    )
    with pytest.raises(AppException) as exc_to:
        gw_to.create_refund(razorpay_payment_id="pay_live_76", amount_paise=10000)
    assert exc_to.value.status_code == 504 and exc_to.value.error_code == "RAZORPAY_REFUND_TIMEOUT"

    # 400 raises 422 RAZORPAY_REFUND_REJECTED (definitive reject!)
    gw_400 = RazorpayHttpGatewayClient(
        base_url="https://api.razorpay.com",
        key_id=_TEST_KEY_ID,
        key_secret=_TEST_KEY_SECRET,
        timeout_seconds=5.0,
        secrets_to_redact=(_TEST_KEY_SECRET,),
        transport=httpx.MockTransport(lambda _r: httpx.Response(400, json={"error": {}})),
    )
    with pytest.raises(AppException) as exc_400:
        gw_400.create_refund(razorpay_payment_id="pay_live_76", amount_paise=10000)
    assert exc_400.value.error_code == "RAZORPAY_REFUND_REJECTED"


def test_refund_lifecycle_partial_full_adj_validation_and_uncertain_timeout(monkeypatch) -> None:
    """Cover partial/full refunds, ARCH-09 + CREDIT ADJ-, validation, RBAC, idempotency, timeout & verify."""
    test_settings = _make_razorpay_test_settings()
    with _isolated_migrated_db() as (_engine, session_factory):
        client = _make_test_client(session_factory, test_settings)
        store_a, shop_a, cust_a, inv_a, pay_a, rzp_pay_a, _ord_a = _seed_store_with_paid_razorpay_invoice(
            session_factory, client, suffix="61", amount_str="500.00"
        )
        store_b, shop_b, _cust_b, _inv_b, _pay_b, _rzp_pay_b, _ord_b = _seed_store_with_paid_razorpay_invoice(
            session_factory, client, suffix="62", amount_str="300.00"
        )

        # Validation & RBAC checks
        assert client.post(
            f"/api/v1/shopkeeper/payments/{pay_a}/refunds",
            headers={"Authorization": f"Bearer {cust_a}"},
            json={"amount": "100.00", "reason": "Customer forbidden"},
        ).status_code == 403
        assert client.post(
            f"/api/v1/shopkeeper/payments/{pay_a}/refunds",
            headers={"Authorization": f"Bearer {shop_b}"},
            json={"amount": "100.00", "reason": "Cross store forbidden"},
        ).status_code == 404
        assert client.post(
            f"/api/v1/shopkeeper/payments/{pay_a}/refunds",
            headers={"Authorization": f"Bearer {shop_a}"},
            json={"amount": "0.00", "reason": "Zero rejected"},
        ).status_code == 422
        assert client.post(
            f"/api/v1/shopkeeper/payments/{pay_a}/refunds",
            headers={"Authorization": f"Bearer {shop_a}"},
            json={"amount": "-10.00", "reason": "Negative rejected"},
        ).status_code == 422
        assert client.post(
            f"/api/v1/shopkeeper/payments/{pay_a}/refunds",
            headers={"Authorization": f"Bearer {shop_a}"},
            json={"amount": "500.01", "reason": "Exceeds captured"},
        ).status_code == 409

        # Partial refund #1: Rs 200.00 returns pending first, then verified -> processed
        monkeypatch.setattr(
            razorpay_refunds,
            "resolve_razorpay_gateway",
            lambda _s: _stub_gateway(
                create_fn=lambda **kw: RazorpayRefundResult(
                    razorpay_refund_id="rfnd_p76_1",
                    razorpay_payment_id=rzp_pay_a,
                    amount_paise=20000,
                    currency="INR",
                    status="pending",
                )
            ),
        )
        r1 = client.post(
            f"/api/v1/shopkeeper/payments/{pay_a}/refunds",
            headers={"Authorization": f"Bearer {shop_a}", "Idempotency-Key": "rf-key-1"},
            json={"amount": "200.00", "reason": "Partial return rice"},
        )
        assert r1.status_code == 201, r1.text
        ref1_id = r1.json()["data"]["refund_id"]
        assert r1.json()["data"]["status"] == "PENDING"
        assert _count_ledger(session_factory, invoice_id=uuid.UUID(inv_a), entry_type="REFUND_DEBIT") == 0

        # Idempotent replay returns same refund without calling gateway again
        r1_dup = client.post(
            f"/api/v1/shopkeeper/payments/{pay_a}/refunds",
            headers={"Authorization": f"Bearer {shop_a}", "Idempotency-Key": "rf-key-1"},
            json={"amount": "200.00", "reason": "Partial return rice"},
        )
        assert r1_dup.status_code == 200 and r1_dup.json()["data"]["refund_id"] == ref1_id

        # Verify refund mismatches rejected safely
        for bad_kw, expected_code in (
            ({"razorpay_refund_id": "rfnd_wrong"}, "RAZORPAY_REFUND_ID_MISMATCH"),
            ({"razorpay_payment_id": "pay_wrong"}, "RAZORPAY_PAYMENT_ID_MISMATCH"),
            ({"amount_paise": 19999}, "RAZORPAY_REFUND_AMOUNT_MISMATCH"),
            ({"currency": "USD"}, "RAZORPAY_CURRENCY_MISMATCH"),
        ):
            base = {
                "razorpay_refund_id": "rfnd_p76_1",
                "razorpay_payment_id": rzp_pay_a,
                "amount_paise": 20000,
                "currency": "INR",
                "status": "processed",
            }
            base.update(bad_kw)
            monkeypatch.setattr(
                razorpay_refunds,
                "resolve_razorpay_gateway",
                lambda _s, b=base: _stub_gateway(fetch_fn=lambda **kw: RazorpayRefundResult(**b)),
            )
            bad_v = client.post(
                f"/api/v1/shopkeeper/refunds/{ref1_id}/verify",
                headers={"Authorization": f"Bearer {shop_a}"},
            )
            assert bad_v.status_code == 409 and bad_v.json()["error"]["code"] == expected_code

        # Valid verify -> PROCESSED + single REFUND_DEBIT + ARCH-09 re-opens outstanding to Rs 200.00
        monkeypatch.setattr(
            razorpay_refunds,
            "resolve_razorpay_gateway",
            lambda _s: _stub_gateway(
                fetch_fn=lambda **kw: RazorpayRefundResult(
                    razorpay_refund_id="rfnd_p76_1",
                    razorpay_payment_id=rzp_pay_a,
                    amount_paise=20000,
                    currency="INR",
                    status="processed",
                )
            ),
        )
        v_ok = client.post(
            f"/api/v1/shopkeeper/refunds/{ref1_id}/verify",
            headers={"Authorization": f"Bearer {shop_a}"},
        )
        assert v_ok.status_code == 200, v_ok.text
        assert v_ok.json()["data"]["refund"]["status"] == "PROCESSED"
        assert _count_ledger(session_factory, invoice_id=uuid.UUID(inv_a), entry_type="REFUND_DEBIT") == 1

        iface = client.get(
            f"/api/v1/customer/invoices/{inv_a}/payment-interface",
            headers={"Authorization": f"Bearer {cust_a}"},
        ).json()["data"]
        assert Decimal(iface["paid_amount"]) == Decimal("300.00")
        assert Decimal(iface["outstanding_amount"]) == Decimal("200.00")
        _assert_reconciled(client, shop_a)

        # Repeated verify & refund.processed webhook create zero duplicate REFUND_DEBIT
        v_dup = client.post(
            f"/api/v1/shopkeeper/refunds/{ref1_id}/verify",
            headers={"Authorization": f"Bearer {shop_a}"},
        )
        assert v_dup.status_code == 200 and v_dup.json()["data"]["already_finalized"] is True
        wh_ref_dup = _send_webhook(
            client,
            {
                "event": "refund.processed",
                "payload": {"refund": {"entity": {"id": "rfnd_p76_1", "payment_id": rzp_pay_a, "amount": 20000, "currency": "INR"}}},
            },
            event_id="evt_rf_dup_1",
        )
        assert wh_ref_dup.status_code == 200 and wh_ref_dup.json()["data"]["status"] == "duplicate_or_stale"
        assert _count_ledger(session_factory, invoice_id=uuid.UUID(inv_a), entry_type="REFUND_DEBIT") == 1

        # Shopkeeper explicitly adds CREDIT Adjustment Note (Rs 200) -> net_payable 300, outstanding 0!
        adj = client.post(
            f"/api/v1/shopkeeper/invoices/{inv_a}/adjustments",
            headers={"Authorization": f"Bearer {shop_a}"},
            json={"adjustment_type": "CREDIT", "amount": "200.00", "reason": "Goods returned"},
        )
        assert adj.status_code == 201
        iface_after_adj = client.get(
            f"/api/v1/customer/invoices/{inv_a}/payment-interface",
            headers={"Authorization": f"Bearer {cust_a}"},
        ).json()["data"]
        assert Decimal(iface_after_adj["net_payable_total"]) == Decimal("300.00")
        assert Decimal(iface_after_adj["outstanding_amount"]) == Decimal("0.00")
        _assert_reconciled(client, shop_a)

        # Gateway timeout preserves UNKNOWN reservation (remaining refundable drops 300 -> 200!)
        monkeypatch.setattr(
            razorpay_refunds,
            "resolve_razorpay_gateway",
            lambda _s: _stub_gateway(
                create_fn=lambda **kw: (_ for _ in ()).throw(
                    AppException("Timeout", status_code=504, error_code="RAZORPAY_REFUND_TIMEOUT")
                )
            ),
        )
        r_to = client.post(
            f"/api/v1/shopkeeper/payments/{pay_a}/refunds",
            headers={"Authorization": f"Bearer {shop_a}", "Idempotency-Key": "rf-key-to"},
            json={"amount": "100.00", "reason": "Timeout test"},
        )
        assert r_to.status_code == 504
        list_resp = client.get(
            f"/api/v1/shopkeeper/payments/{pay_a}/refunds",
            headers={"Authorization": f"Bearer {shop_a}"},
        ).json()["data"]
        assert Decimal(list_resp["reserved_pending_refund_inr"]) == Decimal("100.00")
        assert Decimal(list_resp["refundable_amount_inr"]) == Decimal("200.00")
        _assert_reconciled(client, shop_a)

        # Original GatewayExpense untouched (ARCH-09 / A3)
        with session_factory() as db:
            exp = db.scalar(select(GatewayExpense).where(GatewayExpense.payment_id == pay_a))
            assert exp is not None and exp.gateway_fee_amount == Decimal("11.80")


def test_concurrent_refunds_and_chargeback_dispute_lifecycle(monkeypatch) -> None:
    """Cover Barrier(2) concurrent refunds and dispute pending/won/lost/unknown lifecycle."""
    test_settings = _make_razorpay_test_settings()
    with _isolated_migrated_db() as (_engine, session_factory):
        client = _make_test_client(session_factory, test_settings)
        _store1, shop1, cust1, inv1, pay1, rzp_pay1, _o1 = _seed_store_with_paid_razorpay_invoice(
            session_factory, client, suffix="63", amount_str="400.00"
        )
        _store2, shop2, cust2, inv2, pay2, rzp_pay2, _o2 = _seed_store_with_paid_razorpay_invoice(
            session_factory, client, suffix="64", amount_str="350.00"
        )

        # 1. Concurrent full-amount refunds -> strictly [201, 409]
        barrier = Barrier(2)

        def submit_refund(idx: int):
            barrier.wait(timeout=10)
            return client.post(
                f"/api/v1/shopkeeper/payments/{pay1}/refunds",
                headers={"Authorization": f"Bearer {shop1}", "Idempotency-Key": f"rf-race-{idx}"},
                json={"amount": "400.00", "reason": "Concurrent refund test"},
            )

        with ThreadPoolExecutor(max_workers=2) as pool:
            resps = list(pool.map(submit_refund, (1, 2)))
        statuses = sorted(r.status_code for r in resps)
        assert statuses == [201, 409], [(r.status_code, r.text) for r in resps]
        assert _count_ledger(session_factory, invoice_id=uuid.UUID(inv1), entry_type="REFUND_DEBIT") == 1
        _assert_reconciled(client, shop1)

        # 2. Dispute lifecycle on inv2: open -> under_review -> unknown status -> lost -> won ignored
        d_open = _send_webhook(
            client,
            {
                "event": "payment.dispute.created",
                "payload": {
                    "dispute": {
                        "entity": {
                            "id": "disp_p76_1",
                            "payment_id": rzp_pay2,
                            "amount": 35000,
                            "currency": "INR",
                            "reason_code": "product_not_received",
                            "phase": "chargeback",
                            "status": "open",
                            "respond_by": 1800000000,
                        }
                    }
                },
            },
            event_id="evt_disp_open",
        )
        assert d_open.status_code == 200
        assert _count_ledger(session_factory, invoice_id=uuid.UUID(inv2), entry_type="CHARGEBACK_DEBIT") == 0
        _assert_reconciled(client, shop2)

        # Unknown status stored safely with zero ledger reversal
        d_unk = _send_webhook(
            client,
            {
                "event": "payment.dispute.under_review",
                "payload": {
                    "dispute": {
                        "entity": {
                            "id": "disp_p76_1",
                            "payment_id": rzp_pay2,
                            "amount": 35000,
                            "currency": "INR",
                            "status": "future_weird_status",
                        }
                    }
                },
            },
            event_id="evt_disp_unk",
        )
        assert d_unk.status_code == 200
        with session_factory() as db:
            disp_row = db.scalar(select(RazorpayDispute).where(RazorpayDispute.razorpay_dispute_id == "disp_p76_1"))
            assert disp_row is not None and disp_row.status == "unknown"
            assert disp_row.raw_gateway_status == "future_weird_status"
        assert _count_ledger(session_factory, invoice_id=uuid.UUID(inv2), entry_type="CHARGEBACK_DEBIT") == 0

        # Dispute LOST posts single CHARGEBACK_DEBIT and re-opens outstanding Rs 350.00
        d_lost = _send_webhook(
            client,
            {
                "event": "payment.dispute.lost",
                "payload": {
                    "dispute": {
                        "entity": {
                            "id": "disp_p76_1",
                            "payment_id": rzp_pay2,
                            "amount": 35000,
                            "currency": "INR",
                            "status": "lost",
                        }
                    }
                },
            },
            event_id="evt_disp_lost",
        )
        assert d_lost.status_code == 200
        assert _count_ledger(session_factory, invoice_id=uuid.UUID(inv2), entry_type="CHARGEBACK_DEBIT") == 1
        iface2 = client.get(
            f"/api/v1/customer/invoices/{inv2}/payment-interface",
            headers={"Authorization": f"Bearer {cust2}"},
        ).json()["data"]
        assert Decimal(iface2["paid_amount"]) == Decimal("0.00")
        assert Decimal(iface2["outstanding_amount"]) == Decimal("350.00")
        _assert_reconciled(client, shop2)

        # Duplicate / stale won after lost does NOT regress or duplicate debit
        d_after = _send_webhook(
            client,
            {
                "event": "payment.dispute.won",
                "payload": {
                    "dispute": {
                        "entity": {
                            "id": "disp_p76_1",
                            "payment_id": rzp_pay2,
                            "amount": 35000,
                            "currency": "INR",
                            "status": "won",
                        }
                    }
                },
            },
            event_id="evt_disp_won_stale",
        )
        assert d_after.status_code == 200 and d_after.json()["data"]["status"] == "duplicate_or_stale"
        assert _count_ledger(session_factory, invoice_id=uuid.UUID(inv2), entry_type="CHARGEBACK_DEBIT") == 1

        # Shopkeeper disputes API returns disp_p76_1; customer forbidden (403)
        assert client.get(
            "/api/v1/shopkeeper/financial-reconciliation/disputes",
            headers={"Authorization": f"Bearer {cust2}"},
        ).status_code == 403
        disp_api = client.get(
            "/api/v1/shopkeeper/financial-reconciliation/disputes?status=lost",
            headers={"Authorization": f"Bearer {shop2}"},
        )
        assert disp_api.status_code == 200
        assert len(disp_api.json()["data"]["disputes"]) == 1
        assert disp_api.json()["data"]["disputes"][0]["ledger_entry_id"] is not None
        _assert_reconciled(client, shop2)

        # Verify dispute WON on another payment posts zero CHARGEBACK_DEBIT
        _s3, shop3, _cust3, inv3, _pay3, rzp_pay3, _o3 = _seed_store_with_paid_razorpay_invoice(
            session_factory, client, suffix="65", amount_str="220.00"
        )
        w_won = _send_webhook(
            client,
            {
                "event": "payment.dispute.won",
                "payload": {
                    "dispute": {
                        "entity": {
                            "id": "disp_p76_won",
                            "payment_id": rzp_pay3,
                            "amount": 22000,
                            "currency": "INR",
                            "status": "won",
                        }
                    }
                },
            },
            event_id="evt_disp_won_clean",
        )
        assert w_won.status_code == 200
        assert _count_ledger(session_factory, invoice_id=uuid.UUID(inv3), entry_type="CHARGEBACK_DEBIT") == 0
        _assert_reconciled(client, shop3)


def test_refunds_disputes_migration_roundtrip() -> None:
    """Verify e5a9c32d7f44 upgrade, downgrade to d4f8b21c6e33, and re-upgrade on disposable DB."""
    from alembic import command
    from sqlalchemy import text
    from tests.test_migrations import _make_alembic_config

    with _isolated_migrated_db() as (engine, _sf):
        db_url = engine.url.render_as_string(hide_password=False)
        engine.dispose()
        cfg = _make_alembic_config(db_url)
        command.downgrade(cfg, "d4f8b21c6e33")
        with engine.connect() as conn:
            cnt = conn.execute(
                text(
                    "SELECT COUNT(*) FROM information_schema.tables "
                    "WHERE table_name IN ('razorpay_refunds', 'razorpay_disputes')"
                )
            ).scalar_one()
            assert cnt == 0
        command.upgrade(cfg, "e5a9c32d7f44")
        with engine.connect() as conn:
            cnt_after = conn.execute(
                text(
                    "SELECT COUNT(*) FROM information_schema.tables "
                    "WHERE table_name IN ('razorpay_refunds', 'razorpay_disputes')"
                )
            ).scalar_one()
            assert cnt_after == 2
