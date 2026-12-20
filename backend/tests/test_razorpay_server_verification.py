"""Phase 72 automated tests: independent server-side Razorpay payment verification."""

from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from decimal import Decimal
import json
import logging
from threading import Barrier
import uuid

import httpx2 as httpx
import pytest
from sqlalchemy import func, select

from app.core.exceptions import AppException, BadRequestException
from app.models import GatewayExpense, Payment, UdhaarLedgerEntry
from app.services.customer_payments import reconcile_expired_razorpay_reservations
import app.services.razorpay_service as razorpay_service
from app.services.razorpay_service import (
    MockRazorpayGatewayClient,
    RazorpayHttpGatewayClient,
    RazorpayPaymentFetchResult,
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


def _seed_actors(session_factory, *, suffix: str):
    store = _seed_store(
        session_factory,
        name_en=f"Kirana P72 {suffix}",
        phone_number=f"98766000{suffix}",
    )
    _seed_user(
        session_factory,
        store_id=store.id,
        role="SHOPKEEPER",
        mobile_number=f"+9198766000{suffix}",
        full_name="Owner P72",
        pin="1234",
    )
    _seed_user(
        session_factory,
        store_id=store.id,
        role="CUSTOMER",
        mobile_number=f"+9198766001{suffix}",
        full_name="Cust P72",
        pin="5678",
    )
    prod = _seed_product(
        session_factory, store_id=store.id, reference_price=Decimal("100.00")
    )
    return store, prod


def _assert_reconciled(client, shop_token: str) -> None:
    resp = client.get(
        "/api/v1/shopkeeper/financial-reconciliation",
        headers={"Authorization": f"Bearer {shop_token}"},
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()["data"]
    assert data["is_reconciled"] is True, data
    assert data["issue_count"] == 0, data


def _count_credits(session_factory, *, invoice_id: uuid.UUID) -> int:
    with session_factory() as db:
        return int(
            db.scalar(
                select(func.count(UdhaarLedgerEntry.id)).where(
                    UdhaarLedgerEntry.invoice_id == invoice_id,
                    UdhaarLedgerEntry.entry_type == "PAYMENT_CREDIT",
                )
            )
            or 0
        )


def _count_expenses(session_factory, *, payment_id: uuid.UUID) -> int:
    with session_factory() as db:
        return int(
            db.scalar(
                select(func.count(GatewayExpense.id)).where(
                    GatewayExpense.payment_id == payment_id
                )
            )
            or 0
        )


def _post_webhook(client, payload: dict):
    raw = json.dumps(payload).encode("utf-8")
    sig = _sign_webhook(raw, secret=_TEST_WEBHOOK_SECRET)
    return client.post(
        "/api/v1/webhooks/razorpay",
        content=raw,
        headers={
            "Content-Type": "application/json",
            "X-Razorpay-Signature": sig,
        },
    )


def _create_rzp_order(client, *, invoice_id: str, cust_token: str, amount: str, key: str) -> tuple[uuid.UUID, str]:
    resp = client.post(
        f"/api/v1/customer/invoices/{invoice_id}/payments/razorpay/order",
        headers={
            "Authorization": f"Bearer {cust_token}",
            "Idempotency-Key": key,
        },
        json={"amount": amount},
    )
    assert resp.status_code == 201, resp.text
    data = resp.json()["data"]
    return uuid.UUID(data["payment"]["payment_id"]), data["razorpay_order_id"]


def _verify_checkout(client, *, cust_token: str, order_id: str, payment_id: str):
    sig = _sign_payment(order_id, payment_id, secret=_TEST_KEY_SECRET)
    return client.post(
        "/api/v1/customer/payments/razorpay/verify",
        headers={"Authorization": f"Bearer {cust_token}"},
        json={
            "razorpay_order_id": order_id,
            "razorpay_payment_id": payment_id,
            "razorpay_signature": sig,
        },
    )


def _make_stub_gateway(*, fetch_fn):
    class _StubGateway:
        def create_order(self, **kwargs):
            return MockRazorpayGatewayClient(key_id=_TEST_KEY_ID).create_order(**kwargs)

        def fetch_payment(self, **kwargs):
            return fetch_fn(**kwargs)

    return _StubGateway()


def test_http_gateway_client_fetch_payment_transport_and_secret_redaction(caplog) -> None:
    """Verify real RazorpayHttpGatewayClient GET /v1/payments/{id}, auth, errors, timeout, and redaction."""
    captured_requests: list[httpx.Request] = []

    def handler_ok(request: httpx.Request) -> httpx.Response:
        captured_requests.append(request)
        return httpx.Response(
            200,
            json={
                "id": "pay_live_72001",
                "order_id": "order_live_72001",
                "amount": 35050,
                "currency": "INR",
                "status": "captured",
                "fee": 827,
                "tax": 126,
                "acquirer_data": {"rrn": "RRN72001"},
            },
        )

    client_ok = RazorpayHttpGatewayClient(
        base_url="https://api.razorpay.com",
        key_id=_TEST_KEY_ID,
        key_secret=_TEST_KEY_SECRET,
        timeout_seconds=5.0,
        secrets_to_redact=(_TEST_KEY_SECRET,),
        transport=httpx.MockTransport(handler_ok),
    )
    fetched = client_ok.fetch_payment(razorpay_payment_id="pay_live_72001")
    assert len(captured_requests) == 1
    assert captured_requests[0].method == "GET"
    assert captured_requests[0].url.path == "/v1/payments/pay_live_72001"
    assert "authorization" in {k.lower() for k in captured_requests[0].headers}
    assert fetched.razorpay_payment_id == "pay_live_72001"
    assert fetched.razorpay_order_id == "order_live_72001"
    assert fetched.amount_paise == 35050
    assert fetched.currency == "INR"
    assert fetched.status == "captured"
    assert fetched.fee_paise == 827
    assert fetched.tax_paise == 126
    assert fetched.acquirer_data == {"rrn": "RRN72001"}

    # Path injection rejected before HTTP request
    with pytest.raises(BadRequestException):
        client_ok.fetch_payment(razorpay_payment_id="../orders/hack")

    # Timeout -> 504 RAZORPAY_GATEWAY_TIMEOUT
    def handler_timeout(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout(f"timeout leaking {_TEST_KEY_SECRET}", request=request)

    client_timeout = RazorpayHttpGatewayClient(
        base_url="https://api.razorpay.com",
        key_id=_TEST_KEY_ID,
        key_secret=_TEST_KEY_SECRET,
        timeout_seconds=5.0,
        secrets_to_redact=(_TEST_KEY_SECRET,),
        transport=httpx.MockTransport(handler_timeout),
    )
    with caplog.at_level(logging.WARNING):
        with pytest.raises(AppException) as timeout_exc:
            client_timeout.fetch_payment(razorpay_payment_id="pay_timeout_72")
    assert timeout_exc.value.status_code == 504
    assert timeout_exc.value.error_code == "RAZORPAY_GATEWAY_TIMEOUT"
    assert _TEST_KEY_SECRET not in caplog.text
    assert _TEST_KEY_SECRET not in timeout_exc.value.message

    # Auth 401 -> 502 RAZORPAY_GATEWAY_ERROR with redacted logs
    def handler_401(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, text=f"unauthorized {_TEST_KEY_SECRET}")

    client_401 = RazorpayHttpGatewayClient(
        base_url="https://api.razorpay.com",
        key_id=_TEST_KEY_ID,
        key_secret=_TEST_KEY_SECRET,
        timeout_seconds=5.0,
        secrets_to_redact=(_TEST_KEY_SECRET,),
        transport=httpx.MockTransport(handler_401),
    )
    with caplog.at_level(logging.WARNING):
        with pytest.raises(AppException) as auth_exc:
            client_401.fetch_payment(razorpay_payment_id="pay_authfail_72")
    assert auth_exc.value.status_code == 502
    assert auth_exc.value.error_code == "RAZORPAY_GATEWAY_ERROR"
    assert _TEST_KEY_SECRET not in caplog.text
    assert _TEST_KEY_SECRET not in auth_exc.value.message

    # Gateway 404 -> 404 RAZORPAY_GATEWAY_PAYMENT_NOT_FOUND
    client_404 = RazorpayHttpGatewayClient(
        base_url="https://api.razorpay.com",
        key_id=_TEST_KEY_ID,
        key_secret=_TEST_KEY_SECRET,
        timeout_seconds=5.0,
        secrets_to_redact=(_TEST_KEY_SECRET,),
        transport=httpx.MockTransport(lambda _req: httpx.Response(404, json={"error": {}})),
    )
    with pytest.raises(AppException) as nf_exc:
        client_404.fetch_payment(razorpay_payment_id="pay_missing_72")
    assert nf_exc.value.status_code == 404
    assert nf_exc.value.error_code == "RAZORPAY_GATEWAY_PAYMENT_NOT_FOUND"

    # Malformed JSON -> 502
    client_bad_json = RazorpayHttpGatewayClient(
        base_url="https://api.razorpay.com",
        key_id=_TEST_KEY_ID,
        key_secret=_TEST_KEY_SECRET,
        timeout_seconds=5.0,
        secrets_to_redact=(_TEST_KEY_SECRET,),
        transport=httpx.MockTransport(lambda _req: httpx.Response(200, text="{not-json")),
    )
    with pytest.raises(AppException) as json_exc:
        client_bad_json.fetch_payment(razorpay_payment_id="pay_badjson_72")
    assert json_exc.value.status_code == 502
    assert json_exc.value.error_code == "RAZORPAY_GATEWAY_ERROR"


def test_server_side_verification_rejections_and_happy_path(monkeypatch) -> None:
    """Cover captured, authorized, failed, mismatches, timeout, 401/500, and idempotency."""
    test_settings = _make_razorpay_test_settings()
    with _isolated_migrated_db() as (_engine, session_factory):
        store, prod = _seed_actors(session_factory, suffix="21")
        client = _make_test_client(session_factory, test_settings)
        shop_token = _login_user(
            client, store_id=store.id, mobile_number="+919876600021", pin="1234"
        )
        cust_token = _login_user(
            client, store_id=store.id, mobile_number="+919876600121", pin="5678"
        )
        _ord, inv_id = _create_extra_priced_invoice(
            client,
            store_id=store.id,
            cust_token=cust_token,
            shop_token=shop_token,
            prod_id=prod.id,
            amount_str="500.00",
            key_suffix="p72-rejections",
        )
        pay_id, rzp_order_id = _create_rzp_order(
            client, invoice_id=inv_id, cust_token=cust_token, amount="500.00", key="p72-ord-1"
        )
        rzp_pay_id = "pay_p72_check_001"
        calls = {"count": 0}

        def use_fetch(fetch_fn):
            def resolver(_settings):
                return _make_stub_gateway(fetch_fn=lambda **kw: (calls.__setitem__("count", calls["count"] + 1), fetch_fn(**kw))[1])

            monkeypatch.setattr(razorpay_service, "resolve_razorpay_gateway", resolver)

        # 1. Valid HMAC + payment still authorized -> 409 PAYMENT_NOT_CAPTURED
        use_fetch(
            lambda **kw: RazorpayPaymentFetchResult(
                razorpay_payment_id=rzp_pay_id,
                razorpay_order_id=rzp_order_id,
                amount_paise=50000,
                currency="INR",
                status="authorized",
            )
        )
        r_auth = _verify_checkout(client, cust_token=cust_token, order_id=rzp_order_id, payment_id=rzp_pay_id)
        assert r_auth.status_code == 409 and r_auth.json()["error"]["code"] == "PAYMENT_NOT_CAPTURED"

        # 2. Valid HMAC + payment failed -> 409 PAYMENT_NOT_CAPTURED (does NOT mark local FAILED)
        use_fetch(
            lambda **kw: RazorpayPaymentFetchResult(
                razorpay_payment_id=rzp_pay_id,
                razorpay_order_id=rzp_order_id,
                amount_paise=50000,
                currency="INR",
                status="failed",
            )
        )
        r_fail = _verify_checkout(client, cust_token=cust_token, order_id=rzp_order_id, payment_id=rzp_pay_id)
        assert r_fail.status_code == 409 and r_fail.json()["error"]["code"] == "PAYMENT_NOT_CAPTURED"

        # 3. Valid HMAC + unexpected status ('created')
        use_fetch(
            lambda **kw: RazorpayPaymentFetchResult(
                razorpay_payment_id=rzp_pay_id,
                razorpay_order_id=rzp_order_id,
                amount_paise=50000,
                currency="INR",
                status="created",
            )
        )
        r_created = _verify_checkout(client, cust_token=cust_token, order_id=rzp_order_id, payment_id=rzp_pay_id)
        assert r_created.status_code == 409 and r_created.json()["error"]["code"] == "PAYMENT_NOT_CAPTURED"

        # 4. Wrong Razorpay payment ID
        use_fetch(
            lambda **kw: RazorpayPaymentFetchResult(
                razorpay_payment_id="pay_other_999",
                razorpay_order_id=rzp_order_id,
                amount_paise=50000,
                currency="INR",
                status="captured",
            )
        )
        r_bad_pid = _verify_checkout(client, cust_token=cust_token, order_id=rzp_order_id, payment_id=rzp_pay_id)
        assert r_bad_pid.status_code == 409 and r_bad_pid.json()["error"]["code"] == "RAZORPAY_PAYMENT_ID_MISMATCH"

        # 5. Wrong Razorpay order ID
        use_fetch(
            lambda **kw: RazorpayPaymentFetchResult(
                razorpay_payment_id=rzp_pay_id,
                razorpay_order_id="order_other_999",
                amount_paise=50000,
                currency="INR",
                status="captured",
            )
        )
        r_bad_oid = _verify_checkout(client, cust_token=cust_token, order_id=rzp_order_id, payment_id=rzp_pay_id)
        assert r_bad_oid.status_code == 409 and r_bad_oid.json()["error"]["code"] == "RAZORPAY_ORDER_ID_MISMATCH"

        # 6. Payment not belonging to any order (order_id=None)
        use_fetch(
            lambda **kw: RazorpayPaymentFetchResult(
                razorpay_payment_id=rzp_pay_id,
                razorpay_order_id=None,
                amount_paise=50000,
                currency="INR",
                status="captured",
            )
        )
        r_no_oid = _verify_checkout(client, cust_token=cust_token, order_id=rzp_order_id, payment_id=rzp_pay_id)
        assert r_no_oid.status_code == 409 and r_no_oid.json()["error"]["code"] == "RAZORPAY_ORDER_ID_MISMATCH"

        # 7. Wrong amount (off by 1 paisa)
        use_fetch(
            lambda **kw: RazorpayPaymentFetchResult(
                razorpay_payment_id=rzp_pay_id,
                razorpay_order_id=rzp_order_id,
                amount_paise=49999,
                currency="INR",
                status="captured",
            )
        )
        r_bad_amt = _verify_checkout(client, cust_token=cust_token, order_id=rzp_order_id, payment_id=rzp_pay_id)
        assert r_bad_amt.status_code == 409 and r_bad_amt.json()["error"]["code"] == "RAZORPAY_AMOUNT_MISMATCH"

        # 8. Wrong currency
        use_fetch(
            lambda **kw: RazorpayPaymentFetchResult(
                razorpay_payment_id=rzp_pay_id,
                razorpay_order_id=rzp_order_id,
                amount_paise=50000,
                currency="USD",
                status="captured",
            )
        )
        r_bad_cur = _verify_checkout(client, cust_token=cust_token, order_id=rzp_order_id, payment_id=rzp_pay_id)
        assert r_bad_cur.status_code == 409 and r_bad_cur.json()["error"]["code"] == "RAZORPAY_CURRENCY_MISMATCH"

        # 9. Gateway timeout -> 504, stays PENDING
        def raise_timeout(**kw):
            raise AppException(
                "Payment gateway verification timed out. Please try again.",
                status_code=504,
                error_code="RAZORPAY_GATEWAY_TIMEOUT",
            )

        use_fetch(raise_timeout)
        r_to = _verify_checkout(client, cust_token=cust_token, order_id=rzp_order_id, payment_id=rzp_pay_id)
        assert r_to.status_code == 504 and r_to.json()["error"]["code"] == "RAZORPAY_GATEWAY_TIMEOUT"

        # 10. Gateway HTTP/auth error -> 502, stays PENDING
        def raise_auth(**kw):
            raise AppException(
                "Payment gateway could not verify payment status.",
                status_code=502,
                error_code="RAZORPAY_GATEWAY_ERROR",
            )

        use_fetch(raise_auth)
        r_502 = _verify_checkout(client, cust_token=cust_token, order_id=rzp_order_id, payment_id=rzp_pay_id)
        assert r_502.status_code == 502 and r_502.json()["error"]["code"] == "RAZORPAY_GATEWAY_ERROR"

        # Confirm still PENDING with 0 credits and clean reconciliation
        with session_factory() as db:
            p = db.scalar(select(Payment).where(Payment.id == pay_id))
            assert p is not None and p.verification_status == "PENDING"
        assert _count_credits(session_factory, invoice_id=uuid.UUID(inv_id)) == 0
        assert _count_expenses(session_factory, payment_id=pay_id) == 0
        _assert_reconciled(client, shop_token)

        # 11. Valid HMAC + server-side captured -> 200 VERIFIED + single credit + GatewayExpense
        use_fetch(
            lambda **kw: RazorpayPaymentFetchResult(
                razorpay_payment_id=rzp_pay_id,
                razorpay_order_id=rzp_order_id,
                amount_paise=50000,
                currency="INR",
                status="captured",
                fee_paise=1180,
                tax_paise=180,
                acquirer_data={"rrn": "RRNP72OK"},
            )
        )
        r_ok = _verify_checkout(client, cust_token=cust_token, order_id=rzp_order_id, payment_id=rzp_pay_id)
        assert r_ok.status_code == 200, r_ok.text
        assert r_ok.json()["data"]["already_verified"] is False
        assert r_ok.json()["data"]["payment"]["verification_status"] == "VERIFIED"
        assert _count_credits(session_factory, invoice_id=uuid.UUID(inv_id)) == 1
        assert _count_expenses(session_factory, payment_id=pay_id) == 1
        _assert_reconciled(client, shop_token)

        # 12. Repeated verify is idempotent and does NOT call gateway again
        calls_before_replay = calls["count"]
        r_rep = _verify_checkout(client, cust_token=cust_token, order_id=rzp_order_id, payment_id=rzp_pay_id)
        assert r_rep.status_code == 200 and r_rep.json()["data"]["already_verified"] is True
        assert calls["count"] == calls_before_replay

        # 13. Checkout verify followed by webhook -> duplicate_or_stale, zero duplicate credit/expense
        wh_after = _post_webhook(
            client,
            {
                "event": "payment.captured",
                "payload": {
                    "payment": {
                        "entity": {
                            "id": rzp_pay_id,
                            "order_id": rzp_order_id,
                            "amount": 50000,
                            "currency": "INR",
                            "fee": 1180,
                            "tax": 180,
                        }
                    }
                },
            },
        )
        assert wh_after.status_code == 200, wh_after.text
        assert wh_after.json()["data"]["status"] == "duplicate_or_stale"
        assert wh_after.json()["data"]["gateway_expense_recorded"] is False
        assert _count_credits(session_factory, invoice_id=uuid.UUID(inv_id)) == 1
        assert _count_expenses(session_factory, payment_id=pay_id) == 1
        _assert_reconciled(client, shop_token)


def test_concurrent_verify_and_webhook_ordering_and_late_capture(monkeypatch) -> None:
    """Cover Barrier(2) concurrent verify, webhook-before-verify, expired, and late captures."""
    test_settings = _make_razorpay_test_settings()
    with _isolated_migrated_db() as (_engine, session_factory):
        store, prod = _seed_actors(session_factory, suffix="22")
        client = _make_test_client(session_factory, test_settings)
        shop_token = _login_user(
            client, store_id=store.id, mobile_number="+919876600022", pin="1234"
        )
        cust_token = _login_user(
            client, store_id=store.id, mobile_number="+919876600122", pin="5678"
        )

        # --- A. Concurrent checkout verification (Barrier(2)) ---
        _ord1, inv1 = _create_extra_priced_invoice(
            client,
            store_id=store.id,
            cust_token=cust_token,
            shop_token=shop_token,
            prod_id=prod.id,
            amount_str="400.00",
            key_suffix="p72-race",
        )
        pay1_id, rzp_ord1 = _create_rzp_order(
            client, invoice_id=inv1, cust_token=cust_token, amount="400.00", key="p72-race-1"
        )
        barrier = Barrier(2)

        def race_fetch(**kw):
            barrier.wait(timeout=10)
            return RazorpayPaymentFetchResult(
                razorpay_payment_id="pay_race_72",
                razorpay_order_id=rzp_ord1,
                amount_paise=40000,
                currency="INR",
                status="captured",
                fee_paise=944,
                tax_paise=144,
            )

        monkeypatch.setattr(
            razorpay_service,
            "resolve_razorpay_gateway",
            lambda _s: _make_stub_gateway(fetch_fn=race_fetch),
        )

        with ThreadPoolExecutor(max_workers=2) as pool:
            resps = list(
                pool.map(
                    lambda _i: _verify_checkout(
                        client, cust_token=cust_token, order_id=rzp_ord1, payment_id="pay_race_72"
                    ),
                    (1, 2),
                )
            )
        assert all(r.status_code == 200 for r in resps), [(r.status_code, r.text) for r in resps]
        already_flags = sorted(r.json()["data"]["already_verified"] for r in resps)
        assert already_flags == [False, True]
        assert _count_credits(session_factory, invoice_id=uuid.UUID(inv1)) == 1
        assert _count_expenses(session_factory, payment_id=pay1_id) == 1
        _assert_reconciled(client, shop_token)

        # --- B. Webhook verification followed by checkout verification ---
        _ord2, inv2 = _create_extra_priced_invoice(
            client,
            store_id=store.id,
            cust_token=cust_token,
            shop_token=shop_token,
            prod_id=prod.id,
            amount_str="300.00",
            key_suffix="p72-whfirst",
        )
        pay2_id, rzp_ord2 = _create_rzp_order(
            client, invoice_id=inv2, cust_token=cust_token, amount="300.00", key="p72-whfirst-1"
        )
        wh_ok = _post_webhook(
            client,
            {
                "event": "payment.captured",
                "payload": {
                    "payment": {
                        "entity": {
                            "id": "pay_whfirst_72",
                            "order_id": rzp_ord2,
                            "amount": 30000,
                            "currency": "INR",
                            "fee": 708,
                            "tax": 108,
                        }
                    }
                },
            },
        )
        assert wh_ok.status_code == 200 and wh_ok.json()["data"]["status"] == "processed"

        gw_called_after_wh = {"called": False}

        def should_not_be_called(**kw):
            gw_called_after_wh["called"] = True
            raise AssertionError("Gateway should not be called when already VERIFIED.")

        monkeypatch.setattr(
            razorpay_service,
            "resolve_razorpay_gateway",
            lambda _s: _make_stub_gateway(fetch_fn=should_not_be_called),
        )
        ver_after_wh = _verify_checkout(
            client, cust_token=cust_token, order_id=rzp_ord2, payment_id="pay_whfirst_72"
        )
        assert ver_after_wh.status_code == 200
        assert ver_after_wh.json()["data"]["already_verified"] is True
        assert gw_called_after_wh["called"] is False
        assert _count_credits(session_factory, invoice_id=uuid.UUID(inv2)) == 1
        assert _count_expenses(session_factory, payment_id=pay2_id) == 1
        _assert_reconciled(client, shop_token)

        # --- C. Expired reservation: authorized stays EXPIRED; late captured within balance settles ---
        _ord3, inv3 = _create_extra_priced_invoice(
            client,
            store_id=store.id,
            cust_token=cust_token,
            shop_token=shop_token,
            prod_id=prod.id,
            amount_str="250.00",
            key_suffix="p72-lateok",
        )
        pay3_id, rzp_ord3 = _create_rzp_order(
            client, invoice_id=inv3, cust_token=cust_token, amount="250.00", key="p72-lateok-1"
        )
        with session_factory() as db:
            p3 = db.scalar(select(Payment).where(Payment.id == pay3_id))
            assert p3 is not None
            p3.reservation_expires_at = datetime.now(UTC) - timedelta(minutes=10)
            db.commit()
            assert (
                reconcile_expired_razorpay_reservations(
                    db, store_id=store.id, invoice_id=uuid.UUID(inv3)
                )
                == 1
            )

        monkeypatch.setattr(
            razorpay_service,
            "resolve_razorpay_gateway",
            lambda _s: _make_stub_gateway(
                fetch_fn=lambda **kw: RazorpayPaymentFetchResult(
                    razorpay_payment_id="pay_lateok_72",
                    razorpay_order_id=rzp_ord3,
                    amount_paise=25000,
                    currency="INR",
                    status="authorized",
                )
            ),
        )
        r_exp_auth = _verify_checkout(
            client, cust_token=cust_token, order_id=rzp_ord3, payment_id="pay_lateok_72"
        )
        assert r_exp_auth.status_code == 409
        assert r_exp_auth.json()["error"]["code"] == "PAYMENT_NOT_CAPTURED"
        with session_factory() as db:
            assert db.scalar(select(Payment.verification_status).where(Payment.id == pay3_id)) == "EXPIRED"

        monkeypatch.setattr(
            razorpay_service,
            "resolve_razorpay_gateway",
            lambda _s: _make_stub_gateway(
                fetch_fn=lambda **kw: RazorpayPaymentFetchResult(
                    razorpay_payment_id="pay_lateok_72",
                    razorpay_order_id=rzp_ord3,
                    amount_paise=25000,
                    currency="INR",
                    status="captured",
                )
            ),
        )
        r_late_ok = _verify_checkout(
            client, cust_token=cust_token, order_id=rzp_ord3, payment_id="pay_lateok_72"
        )
        assert r_late_ok.status_code == 200, r_late_ok.text
        assert r_late_ok.json()["data"]["payment"]["verification_status"] == "VERIFIED"
        assert _count_credits(session_factory, invoice_id=uuid.UUID(inv3)) == 1
        _assert_reconciled(client, shop_token)

        # --- D. Late captured exceeding remaining balance after Cash settlement stays EXPIRED ---
        _ord4, inv4 = _create_extra_priced_invoice(
            client,
            store_id=store.id,
            cust_token=cust_token,
            shop_token=shop_token,
            prod_id=prod.id,
            amount_str="200.00",
            key_suffix="p72-latebad",
        )
        pay4_id, rzp_ord4 = _create_rzp_order(
            client, invoice_id=inv4, cust_token=cust_token, amount="200.00", key="p72-latebad-1"
        )
        with session_factory() as db:
            p4 = db.scalar(select(Payment).where(Payment.id == pay4_id))
            assert p4 is not None
            p4.reservation_expires_at = datetime.now(UTC) - timedelta(minutes=10)
            db.commit()
            assert (
                reconcile_expired_razorpay_reservations(
                    db, store_id=store.id, invoice_id=uuid.UUID(inv4)
                )
                == 1
            )
        cash_resp = client.post(
            f"/api/v1/shopkeeper/invoices/{inv4}/payments/cash",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={"amount": "200.00", "notes": "Counter cash"},
        )
        assert cash_resp.status_code == 201, cash_resp.text

        monkeypatch.setattr(
            razorpay_service,
            "resolve_razorpay_gateway",
            lambda _s: _make_stub_gateway(
                fetch_fn=lambda **kw: RazorpayPaymentFetchResult(
                    razorpay_payment_id="pay_latebad_72",
                    razorpay_order_id=rzp_ord4,
                    amount_paise=20000,
                    currency="INR",
                    status="captured",
                )
            ),
        )
        r_late_bad = _verify_checkout(
            client, cust_token=cust_token, order_id=rzp_ord4, payment_id="pay_latebad_72"
        )
        assert r_late_bad.status_code == 409
        assert r_late_bad.json()["error"]["code"] == "LATE_PAYMENT_EXCEEDS_OUTSTANDING"
        with session_factory() as db:
            assert db.scalar(select(Payment.verification_status).where(Payment.id == pay4_id)) == "EXPIRED"
        assert _count_credits(session_factory, invoice_id=uuid.UUID(inv4)) == 1
        _assert_reconciled(client, shop_token)
