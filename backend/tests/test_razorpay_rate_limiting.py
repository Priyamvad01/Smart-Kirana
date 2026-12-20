"""Phase 73 automated tests: dedicated Razorpay order & verification rate limits."""

from decimal import Decimal
import uuid

import pytest
from sqlalchemy import func, select

from app.core.config import load_validated_settings
from app.core.rate_limit import InMemoryRateLimiter
from app.models import Payment, UdhaarLedgerEntry
import app.services.razorpay_service as razorpay_service
from app.services.razorpay_service import MockRazorpayGatewayClient
from tests.test_payment_verification_integrity import (
    _TEST_KEY_ID,
    _TEST_KEY_SECRET,
    _create_extra_priced_invoice,
    _make_razorpay_test_settings,
    _sign_payment,
)
from tests.test_shopkeeper_invoice_generation import (
    _isolated_migrated_db,
    _login_user,
    _make_test_client,
    _seed_product,
    _seed_store,
    _seed_user,
)


def _seed_store_with_customers(session_factory, *, prefix: str, cust_count: int = 2):
    store = _seed_store(
        session_factory,
        name_en=f"Kirana RL {prefix}",
        phone_number=f"98770{prefix}000",
    )
    shop_mobile = f"+9198770{prefix}000"
    _seed_user(
        session_factory,
        store_id=store.id,
        role="SHOPKEEPER",
        mobile_number=shop_mobile,
        full_name=f"Owner {prefix}",
        pin="1234",
    )
    cust_mobiles: list[str] = []
    for idx in range(1, cust_count + 1):
        mob = f"+9198770{prefix}10{idx}"
        cust_mobiles.append(mob)
        _seed_user(
            session_factory,
            store_id=store.id,
            role="CUSTOMER",
            mobile_number=mob,
            full_name=f"Cust {prefix} {idx}",
            pin="5678",
        )
    prod = _seed_product(
        session_factory, store_id=store.id, reference_price=Decimal("100.00")
    )
    return store, shop_mobile, cust_mobiles, prod


def _assert_429_safe(response, *, sensitive_values: tuple[str, ...] = ()) -> None:
    assert response.status_code == 429, response.text
    retry_after = response.headers.get("retry-after")
    assert retry_after is not None and int(retry_after) >= 1
    body = response.json()
    assert body["success"] is False
    assert body["error"]["code"] == "RATE_LIMITED"
    assert body["error"]["details"] is None
    raw_text = response.text
    for val in sensitive_values:
        assert val not in raw_text


def _count_payments(session_factory, *, invoice_id: uuid.UUID) -> int:
    with session_factory() as db:
        return int(
            db.scalar(
                select(func.count(Payment.id)).where(Payment.invoice_id == invoice_id)
            )
            or 0
        )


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


def test_razorpay_rate_limit_config_validation() -> None:
    """Validate defaults and bounds on all 6 Phase 73 Razorpay rate-limit settings."""
    defaults = load_validated_settings(env_file=None, ENVIRONMENT="testing")
    assert defaults.RATE_LIMIT_RAZORPAY_ORDER_PER_CUSTOMER == 10
    assert defaults.RATE_LIMIT_RAZORPAY_ORDER_PER_STORE == 120
    assert defaults.RATE_LIMIT_RAZORPAY_ORDER_PER_IP == 30
    assert defaults.RATE_LIMIT_RAZORPAY_VERIFY_PER_CUSTOMER == 15
    assert defaults.RATE_LIMIT_RAZORPAY_VERIFY_PER_STORE == 180
    assert defaults.RATE_LIMIT_RAZORPAY_VERIFY_PER_IP == 45

    for setting_name, bad_val in (
        ("RATE_LIMIT_RAZORPAY_ORDER_PER_CUSTOMER", 0),
        ("RATE_LIMIT_RAZORPAY_ORDER_PER_CUSTOMER", 1001),
        ("RATE_LIMIT_RAZORPAY_ORDER_PER_STORE", 0),
        ("RATE_LIMIT_RAZORPAY_ORDER_PER_STORE", 10001),
        ("RATE_LIMIT_RAZORPAY_ORDER_PER_IP", 0),
        ("RATE_LIMIT_RAZORPAY_ORDER_PER_IP", 5001),
        ("RATE_LIMIT_RAZORPAY_VERIFY_PER_CUSTOMER", 0),
        ("RATE_LIMIT_RAZORPAY_VERIFY_PER_CUSTOMER", 1001),
        ("RATE_LIMIT_RAZORPAY_VERIFY_PER_STORE", 0),
        ("RATE_LIMIT_RAZORPAY_VERIFY_PER_STORE", 10001),
        ("RATE_LIMIT_RAZORPAY_VERIFY_PER_IP", 0),
        ("RATE_LIMIT_RAZORPAY_VERIFY_PER_IP", 5001),
    ):
        with pytest.raises(Exception):
            load_validated_settings(
                env_file=None, ENVIRONMENT="testing", **{setting_name: bad_val}
            )


def test_atomic_multi_scope_limiter_prevents_quota_bleed() -> None:
    """When per-customer limit rejects, shared store and IP buckets are not incremented."""
    limiter = InMemoryRateLimiter()
    checks_a = [
        ("rzp_order_customer", "store:s1:user:u1", 1),
        ("rzp_order_store", "store:s1", 2),
        ("rzp_order_ip", "ip:1.1.1.1", 2),
    ]
    checks_b = [
        ("rzp_order_customer", "store:s1:user:u2", 1),
        ("rzp_order_store", "store:s1", 2),
        ("rzp_order_ip", "ip:1.1.1.1", 2),
    ]
    ok1, _, _ = limiter.check_and_record_many(checks=checks_a, window_seconds=60, now_monotonic=10.0)
    ok2, retry2, blk2 = limiter.check_and_record_many(checks=checks_a, window_seconds=60, now_monotonic=15.0)
    # Customer B must STILL succeed because A's rejected call did NOT consume store/IP quota.
    ok_b, _, _ = limiter.check_and_record_many(checks=checks_b, window_seconds=60, now_monotonic=16.0)
    assert ok1 is True
    assert ok2 is False and blk2 == "rzp_order_customer" and retry2 == 55
    assert ok_b is True


def test_order_and_verify_limits_isolation_idempotency_and_gateway_protection(monkeypatch) -> None:
    """Cover per-customer/store/IP quotas, spoofed XFF, idempotency, zero side effects, and webhook."""
    test_settings = _make_razorpay_test_settings(
        RATE_LIMIT_ENABLED=True,
        RATE_LIMIT_TRUST_PROXY_HEADERS=False,
        RATE_LIMIT_WINDOW_SECONDS=60,
        RATE_LIMIT_RAZORPAY_ORDER_PER_CUSTOMER=2,
        RATE_LIMIT_RAZORPAY_ORDER_PER_STORE=10,
        RATE_LIMIT_RAZORPAY_ORDER_PER_IP=20,
        RATE_LIMIT_RAZORPAY_VERIFY_PER_CUSTOMER=2,
        RATE_LIMIT_RAZORPAY_VERIFY_PER_STORE=10,
        RATE_LIMIT_RAZORPAY_VERIFY_PER_IP=20,
        RATE_LIMIT_WEBHOOK_PER_MINUTE=2,
    )
    gw_calls = {"create": 0, "fetch": 0}
    orig_create = MockRazorpayGatewayClient.create_order
    orig_fetch = MockRazorpayGatewayClient.fetch_payment

    def tracked_create(self, **kw):
        gw_calls["create"] += 1
        return orig_create(self, **kw)

    def tracked_fetch(self, **kw):
        gw_calls["fetch"] += 1
        return orig_fetch(self, **kw)

    monkeypatch.setattr(MockRazorpayGatewayClient, "create_order", tracked_create)
    monkeypatch.setattr(MockRazorpayGatewayClient, "fetch_payment", tracked_fetch)

    with _isolated_migrated_db() as (_engine, session_factory):
        store_a, shop_a_mob, [cust_a1_mob, cust_a2_mob], prod_a = _seed_store_with_customers(
            session_factory, prefix="01", cust_count=2
        )
        client = _make_test_client(session_factory, test_settings)
        shop_a_tok = _login_user(client, store_id=store_a.id, mobile_number=shop_a_mob, pin="1234")
        cust_a1_tok = _login_user(client, store_id=store_a.id, mobile_number=cust_a1_mob, pin="5678")
        cust_a2_tok = _login_user(client, store_id=store_a.id, mobile_number=cust_a2_mob, pin="5678")

        _o1, inv_a1 = _create_extra_priced_invoice(
            client,
            store_id=store_a.id,
            cust_token=cust_a1_tok,
            shop_token=shop_a_tok,
            prod_id=prod_a.id,
            amount_str="500.00",
            key_suffix="p73-a1",
        )
        _o2, inv_a2 = _create_extra_priced_invoice(
            client,
            store_id=store_a.id,
            cust_token=cust_a2_tok,
            shop_token=shop_a_tok,
            prod_id=prod_a.id,
            amount_str="500.00",
            key_suffix="p73-a2",
        )

        # 1. Customer A1 makes 1st order (201) + idempotent replay (200) -> fills quota (2/2), only 1 DB row & 1 GW call
        r1 = client.post(
            f"/api/v1/customer/invoices/{inv_a1}/payments/razorpay/order",
            headers={
                "Authorization": f"Bearer {cust_a1_tok}",
                "Idempotency-Key": "p73-idem-1",
                "X-Forwarded-For": "10.0.0.1",
            },
            json={"amount": "100.00"},
        )
        assert r1.status_code == 201, r1.text
        rzp_order_a1 = r1.json()["data"]["razorpay_order_id"]

        r2_replay = client.post(
            f"/api/v1/customer/invoices/{inv_a1}/payments/razorpay/order",
            headers={
                "Authorization": f"Bearer {cust_a1_tok}",
                "Idempotency-Key": "p73-idem-1",
                "X-Forwarded-For": "10.0.0.2",  # spoofed XFF must NOT bypass limit
            },
            json={"amount": "100.00"},
        )
        assert r2_replay.status_code == 200
        assert r2_replay.json()["data"]["razorpay_order_id"] == rzp_order_a1
        assert gw_calls["create"] == 1

        # 2. 3rd order request from A1 (even with spoofed XFF and new/same key) -> 429, no DB row, no GW call
        r3_blocked = client.post(
            f"/api/v1/customer/invoices/{inv_a1}/payments/razorpay/order",
            headers={
                "Authorization": f"Bearer {cust_a1_tok}",
                "Idempotency-Key": "p73-idem-2",
                "X-Forwarded-For": "10.0.0.99",
            },
            json={"amount": "100.00"},
        )
        _assert_429_safe(r3_blocked, sensitive_values=(str(store_a.id), _TEST_KEY_SECRET, _TEST_KEY_ID))
        assert gw_calls["create"] == 1
        assert _count_payments(session_factory, invoice_id=uuid.UUID(inv_a1)) == 1

        # 3. Separate customer A2 has an independent order quota -> succeeds!
        ra2 = client.post(
            f"/api/v1/customer/invoices/{inv_a2}/payments/razorpay/order",
            headers={"Authorization": f"Bearer {cust_a2_tok}"},
            json={"amount": "100.00"},
        )
        assert ra2.status_code == 201, ra2.text

        # 4. Verification limit is INDEPENDENT of order creation limit: A1 can still verify!
        bad_sig = "0" * 64
        v1 = client.post(
            "/api/v1/customer/payments/razorpay/verify",
            headers={
                "Authorization": f"Bearer {cust_a1_tok}",
                "X-Forwarded-For": "192.0.2.1",
            },
            json={
                "razorpay_order_id": rzp_order_a1,
                "razorpay_payment_id": "pay_p73_001",
                "razorpay_signature": bad_sig,
            },
        )
        assert v1.status_code == 403

        valid_sig = _sign_payment(rzp_order_a1, "pay_p73_001", secret=_TEST_KEY_SECRET)
        v2 = client.post(
            "/api/v1/customer/payments/razorpay/verify",
            headers={
                "Authorization": f"Bearer {cust_a1_tok}",
                "X-Forwarded-For": "192.0.2.2",
            },
            json={
                "razorpay_order_id": rzp_order_a1,
                "razorpay_payment_id": "pay_p73_001",
                "razorpay_signature": valid_sig,
            },
        )
        assert v2.status_code == 200, v2.text
        assert v2.json()["data"]["payment"]["verification_status"] == "VERIFIED"
        assert gw_calls["fetch"] == 1

        # 3rd verify call hits 429 WITHOUT calling Razorpay API or mutating payment/Udhaar
        v3_blocked = client.post(
            "/api/v1/customer/payments/razorpay/verify",
            headers={
                "Authorization": f"Bearer {cust_a1_tok}",
                "X-Forwarded-For": "192.0.2.3",
            },
            json={
                "razorpay_order_id": rzp_order_a1,
                "razorpay_payment_id": "pay_p73_001",
                "razorpay_signature": valid_sig,
            },
        )
        _assert_429_safe(v3_blocked, sensitive_values=(str(store_a.id), _TEST_KEY_SECRET))
        assert gw_calls["fetch"] == 1
        assert _count_credits(session_factory, invoice_id=uuid.UUID(inv_a1)) == 1

        # Reset limiter -> idempotent order replay returns exact original order without creating new one
        client.app.state.rate_limiter.reset()
        r_after_reset = client.post(
            f"/api/v1/customer/invoices/{inv_a1}/payments/razorpay/order",
            headers={
                "Authorization": f"Bearer {cust_a1_tok}",
                "Idempotency-Key": "p73-idem-1",
            },
            json={"amount": "100.00"},
        )
        assert r_after_reset.status_code == 200
        assert r_after_reset.json()["data"]["razorpay_order_id"] == rzp_order_a1
        assert _count_payments(session_factory, invoice_id=uuid.UUID(inv_a1)) == 1

        # Existing webhook rate limiter remains functional
        w1 = client.post("/api/v1/webhooks/razorpay", content=b"{}", headers={"Content-Type": "application/json"})
        w2 = client.post("/api/v1/webhooks/razorpay", content=b"{}", headers={"Content-Type": "application/json"})
        w3 = client.post("/api/v1/webhooks/razorpay", content=b"{}", headers={"Content-Type": "application/json"})
        assert w1.status_code == 403 and w2.status_code == 403
        _assert_429_safe(w3)

        # Financial reconciliation stays clean
        recon = client.get(
            "/api/v1/shopkeeper/financial-reconciliation",
            headers={"Authorization": f"Bearer {shop_a_tok}"},
        )
        assert recon.status_code == 200
        assert recon.json()["data"]["is_reconciled"] is True


def test_store_and_ip_rate_limits_across_two_stores() -> None:
    """Store limit isolates Store A from Store B; IP limit throttles across stores sharing IP."""
    store_settings = _make_razorpay_test_settings(
        RATE_LIMIT_ENABLED=True,
        RATE_LIMIT_TRUST_PROXY_HEADERS=False,
        RATE_LIMIT_RAZORPAY_ORDER_PER_CUSTOMER=10,
        RATE_LIMIT_RAZORPAY_ORDER_PER_STORE=1,
        RATE_LIMIT_RAZORPAY_ORDER_PER_IP=10,
    )
    with _isolated_migrated_db() as (_engine, session_factory):
        store_a, shop_a_mob, [cust_a1_mob, cust_a2_mob], prod_a = _seed_store_with_customers(
            session_factory, prefix="11", cust_count=2
        )
        store_b, shop_b_mob, [cust_b1_mob], prod_b = _seed_store_with_customers(
            session_factory, prefix="12", cust_count=1
        )
        client = _make_test_client(session_factory, store_settings)
        shop_a_tok = _login_user(client, store_id=store_a.id, mobile_number=shop_a_mob, pin="1234")
        cust_a1_tok = _login_user(client, store_id=store_a.id, mobile_number=cust_a1_mob, pin="5678")
        cust_a2_tok = _login_user(client, store_id=store_a.id, mobile_number=cust_a2_mob, pin="5678")
        shop_b_tok = _login_user(client, store_id=store_b.id, mobile_number=shop_b_mob, pin="1234")
        cust_b1_tok = _login_user(client, store_id=store_b.id, mobile_number=cust_b1_mob, pin="5678")

        _, inv_a1 = _create_extra_priced_invoice(
            client, store_id=store_a.id, cust_token=cust_a1_tok, shop_token=shop_a_tok, prod_id=prod_a.id, amount_str="200.00", key_suffix="p73-sa1"
        )
        _, inv_a2 = _create_extra_priced_invoice(
            client, store_id=store_a.id, cust_token=cust_a2_tok, shop_token=shop_a_tok, prod_id=prod_a.id, amount_str="200.00", key_suffix="p73-sa2"
        )
        _, inv_b1 = _create_extra_priced_invoice(
            client, store_id=store_b.id, cust_token=cust_b1_tok, shop_token=shop_b_tok, prod_id=prod_b.id, amount_str="200.00", key_suffix="p73-sb1"
        )

        # Store A hits per-store limit=1 via A1; A2 in Store A gets 429; B1 in Store B succeeds!
        ra1 = client.post(
            f"/api/v1/customer/invoices/{inv_a1}/payments/razorpay/order",
            headers={"Authorization": f"Bearer {cust_a1_tok}"},
            json={"amount": "100.00"},
        )
        assert ra1.status_code == 201
        ra2 = client.post(
            f"/api/v1/customer/invoices/{inv_a2}/payments/razorpay/order",
            headers={"Authorization": f"Bearer {cust_a2_tok}"},
            json={"amount": "100.00"},
        )
        _assert_429_safe(ra2)
        rb1 = client.post(
            f"/api/v1/customer/invoices/{inv_b1}/payments/razorpay/order",
            headers={"Authorization": f"Bearer {cust_b1_tok}"},
            json={"amount": "100.00"},
        )
        assert rb1.status_code == 201

        # Now verify IP-based throttling across stores sharing client IP
        ip_settings = _make_razorpay_test_settings(
            RATE_LIMIT_ENABLED=True,
            RATE_LIMIT_TRUST_PROXY_HEADERS=False,
            RATE_LIMIT_RAZORPAY_ORDER_PER_CUSTOMER=10,
            RATE_LIMIT_RAZORPAY_ORDER_PER_STORE=10,
            RATE_LIMIT_RAZORPAY_ORDER_PER_IP=1,
        )
        ip_client = _make_test_client(session_factory, ip_settings)
        ip_a = ip_client.post(
            f"/api/v1/customer/invoices/{inv_a1}/payments/razorpay/order",
            headers={"Authorization": f"Bearer {cust_a1_tok}", "X-Forwarded-For": "203.0.113.1"},
            json={"amount": "50.00"},
        )
        ip_b = ip_client.post(
            f"/api/v1/customer/invoices/{inv_b1}/payments/razorpay/order",
            headers={"Authorization": f"Bearer {cust_b1_tok}", "X-Forwarded-For": "203.0.113.2"},
            json={"amount": "50.00"},
        )
        assert ip_a.status_code == 201
        _assert_429_safe(ip_b)
