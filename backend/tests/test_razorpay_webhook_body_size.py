"""Phase 75 automated tests: bounded streaming Razorpay webhook request body size protection."""

import asyncio
from decimal import Decimal
import json
import uuid

import pytest
from sqlalchemy import func, select
from starlette.requests import Request

import app.api.razorpay_payments as razorpay_api
from app.core.config import load_validated_settings
from app.core.exceptions import AppException
from app.models import Payment, RazorpayWebhookEvent, UdhaarLedgerEntry
from tests.test_payment_verification_integrity import (
    _TEST_WEBHOOK_SECRET,
    _create_extra_priced_invoice,
    _make_razorpay_test_settings,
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


def _make_padded_json(base: dict, *, target_len: int) -> bytes:
    """Build a valid UTF-8 JSON object byte string of exact length ``target_len``."""
    raw = json.dumps(base, separators=(",", ":")).encode("utf-8")
    assert len(raw) <= target_len, f"base JSON ({len(raw)}) exceeds target_len ({target_len})"
    pad_needed = target_len - len(raw)
    if pad_needed == 0:
        return raw
    # Trailing ASCII spaces after closing '}' are valid RFC 8259 JSON whitespace.
    return raw + (b" " * pad_needed)


def _make_streaming_request(
    chunks: list[bytes],
    *,
    headers: list[tuple[bytes, bytes]] | None = None,
) -> tuple[Request, dict[str, int]]:
    """Create a Starlette ASGI Request backed by a deterministic chunk emitter that tracks reads."""
    counter = {"chunks_emitted": 0, "bytes_emitted": 0}
    idx = 0

    async def receive():
        nonlocal idx
        if idx < len(chunks):
            chunk = chunks[idx]
            idx += 1
            counter["chunks_emitted"] += 1
            counter["bytes_emitted"] += len(chunk)
            return {"type": "http.request", "body": chunk, "more_body": idx < len(chunks)}
        return {"type": "http.request", "body": b"", "more_body": False}

    scope = {
        "type": "http",
        "method": "POST",
        "path": "/api/v1/webhooks/razorpay",
        "headers": headers or [],
        "query_string": b"",
    }
    return Request(scope, receive), counter


def test_webhook_max_body_bytes_config_defaults_and_bounds() -> None:
    """Validate default 256 KiB and strict min/max bounds."""
    defaults = load_validated_settings(env_file=None, ENVIRONMENT="testing")
    assert defaults.RAZORPAY_WEBHOOK_MAX_BODY_BYTES == 262_144

    for bad_val in (0, 512, 1023, 10_485_761):
        with pytest.raises(Exception):
            load_validated_settings(
                env_file=None,
                ENVIRONMENT="testing",
                RAZORPAY_WEBHOOK_MAX_BODY_BYTES=bad_val,
            )

    min_ok = load_validated_settings(
        env_file=None, ENVIRONMENT="testing", RAZORPAY_WEBHOOK_MAX_BODY_BYTES=1024
    )
    max_ok = load_validated_settings(
        env_file=None, ENVIRONMENT="testing", RAZORPAY_WEBHOOK_MAX_BODY_BYTES=10_485_760
    )
    assert min_ok.RAZORPAY_WEBHOOK_MAX_BODY_BYTES == 1024
    assert max_ok.RAZORPAY_WEBHOOK_MAX_BODY_BYTES == 10_485_760


def test_bounded_reader_streaming_stops_early_and_ignores_spoofed_headers() -> None:
    """Verify ASGI streaming rejects early without buffering full body and validates headers safely."""
    async def run_cases() -> None:
        max_bytes = 1024

        # 1. Valid Content-Length > max_bytes rejects before reading a single chunk
        req_cl, cnt_cl = _make_streaming_request(
            [b"x" * 2048],
            headers=[(b"content-length", b"2048")],
        )
        with pytest.raises(AppException) as exc_cl:
            await razorpay_api._read_bounded_webhook_body(req_cl, max_bytes=max_bytes)
        assert exc_cl.value.status_code == 413
        assert exc_cl.value.error_code == "WEBHOOK_PAYLOAD_TOO_LARGE"
        assert cnt_cl["chunks_emitted"] == 0

        # 2. Chunked / no Content-Length stops immediately after crossing limit
        req_stream, cnt_stream = _make_streaming_request(
            [b"a" * 512, b"b" * 512, b"c" * 10, b"d" * 5000, b"e" * 5000],
            headers=[],
        )
        with pytest.raises(AppException) as exc_stream:
            await razorpay_api._read_bounded_webhook_body(req_stream, max_bytes=max_bytes)
        assert exc_stream.value.status_code == 413
        # Must stop on chunk 3 (1034 > 1024); chunks 4 & 5 MUST NEVER be read!
        assert cnt_stream["chunks_emitted"] == 3
        assert cnt_stream["bytes_emitted"] == 1034

        # 3. Misleading smaller Content-Length cannot bypass streaming check
        req_spoof, cnt_spoof = _make_streaming_request(
            [b"a" * 600, b"b" * 600, b"c" * 5000],
            headers=[(b"content-length", b"100")],
        )
        with pytest.raises(AppException) as exc_spoof:
            await razorpay_api._read_bounded_webhook_body(req_spoof, max_bytes=max_bytes)
        assert exc_spoof.value.status_code == 413
        assert cnt_spoof["chunks_emitted"] == 2

        # 4. Malformed Content-Length falls through safely to actual byte count
        req_bad_cl_ok, _ = _make_streaming_request(
            [b'{"event":"ping"}'],
            headers=[(b"content-length", b"not-a-number")],
        )
        body_ok = await razorpay_api._read_bounded_webhook_body(req_bad_cl_ok, max_bytes=max_bytes)
        assert body_ok == b'{"event":"ping"}'

        req_bad_cl_over, _ = _make_streaming_request(
            [b"x" * 1025],
            headers=[(b"content-length", b"-5")],
        )
        with pytest.raises(AppException) as exc_bad_cl:
            await razorpay_api._read_bounded_webhook_body(req_bad_cl_over, max_bytes=max_bytes)
        assert exc_bad_cl.value.status_code == 413

    asyncio.run(run_cases())


def test_webhook_endpoint_body_size_enforcement_and_phase74_compatibility(monkeypatch) -> None:
    """Cover exact boundary, +1 byte 413, pre-HMAC/JSON rejection, zero DB writes, and Phase 74 dedup."""
    max_bytes = 1024
    test_settings = _make_razorpay_test_settings(RAZORPAY_WEBHOOK_MAX_BODY_BYTES=max_bytes)

    with _isolated_migrated_db() as (_engine, session_factory):
        store = _seed_store(session_factory, name_en="Kirana Size75", phone_number="9879000075")
        _seed_user(
            session_factory,
            store_id=store.id,
            role="SHOPKEEPER",
            mobile_number="+919879000075",
            full_name="Owner 75",
            pin="1234",
        )
        _seed_user(
            session_factory,
            store_id=store.id,
            role="CUSTOMER",
            mobile_number="+919879000175",
            full_name="Cust 75",
            pin="5678",
        )
        prod = _seed_product(session_factory, store_id=store.id, reference_price=Decimal("100.00"))
        client = _make_test_client(session_factory, test_settings)

        shop_tok = _login_user(client, store_id=store.id, mobile_number="+919879000075", pin="1234")
        cust_tok = _login_user(client, store_id=store.id, mobile_number="+919879000175", pin="5678")
        _ord, inv_id = _create_extra_priced_invoice(
            client,
            store_id=store.id,
            cust_token=cust_tok,
            shop_token=shop_tok,
            prod_id=prod.id,
            amount_str="200.00",
            key_suffix="p75-inv",
        )
        ord_resp = client.post(
            f"/api/v1/customer/invoices/{inv_id}/payments/razorpay/order",
            headers={"Authorization": f"Bearer {cust_tok}", "Idempotency-Key": "p75-ord-1"},
            json={"amount": "200.00"},
        )
        assert ord_resp.status_code == 201, ord_resp.text
        pay_id = uuid.UUID(ord_resp.json()["data"]["payment"]["payment_id"])
        rzp_order_id = ord_resp.json()["data"]["razorpay_order_id"]

        # 1. Oversized (exact max_bytes + 1) rejected BEFORE HMAC verification & JSON parsing
        orig_hmac = razorpay_api.verify_razorpay_webhook_signature
        orig_loads = razorpay_api.json.loads

        def fail_if_hmac(*args, **kwargs):
            raise AssertionError("HMAC verification must NOT run for oversized payload.")

        def fail_if_json(*args, **kwargs):
            raise AssertionError("JSON parsing must NOT run for oversized payload.")

        monkeypatch.setattr(razorpay_api, "verify_razorpay_webhook_signature", fail_if_hmac)
        monkeypatch.setattr(razorpay_api.json, "loads", fail_if_json)

        over_body = _make_padded_json(
            {"event": "payment.captured", "payload": {"payment": {"entity": {"id": "pay_over", "order_id": rzp_order_id, "amount": 20000, "currency": "INR"}}}},
            target_len=max_bytes + 1,
        )
        r_over = client.post(
            "/api/v1/webhooks/razorpay",
            content=over_body,
            headers={
                "Content-Type": "application/json",
                "X-Razorpay-Signature": _sign_webhook(over_body, secret=_TEST_WEBHOOK_SECRET),
                "X-Razorpay-Event-Id": "evt_over_75",
            },
        )
        # Restore HMAC & JSON parsing immediately so r_over.json() uses stdlib json.loads.
        monkeypatch.setattr(razorpay_api, "verify_razorpay_webhook_signature", orig_hmac)
        monkeypatch.setattr(razorpay_api.json, "loads", orig_loads)

        assert r_over.status_code == 413, r_over.text
        assert r_over.json()["error"]["code"] == "WEBHOOK_PAYLOAD_TOO_LARGE"
        assert "pay_over" not in r_over.text

        # Oversized request created ZERO webhook events and ZERO ledger credits
        with session_factory() as db:
            assert int(db.scalar(select(func.count(RazorpayWebhookEvent.id))) or 0) == 0
            assert int(db.scalar(select(func.count(UdhaarLedgerEntry.id)).where(UdhaarLedgerEntry.entry_type == "PAYMENT_CREDIT")) or 0) == 0
            assert db.scalar(select(Payment.verification_status).where(Payment.id == pay_id)) == "PENDING"

        # 2. Invalid signature below limit still returns 403
        small_body = json.dumps({"event": "settlement.processed"}).encode("utf-8")
        r_badsig = client.post(
            "/api/v1/webhooks/razorpay",
            content=small_body,
            headers={
                "Content-Type": "application/json",
                "X-Razorpay-Signature": "0" * 64,
                "X-Razorpay-Event-Id": "evt_badsig_75",
            },
        )
        assert r_badsig.status_code == 403
        assert r_badsig.json()["error"]["code"] == "INVALID_WEBHOOK_SIGNATURE"

        # 3. Valid webhook EXACTLY at max_bytes succeeds and verifies exact raw bytes HMAC
        exact_body = _make_padded_json(
            {
                "event": "payment.captured",
                "payload": {
                    "payment": {
                        "entity": {
                            "id": "pay_exact_75",
                            "order_id": rzp_order_id,
                            "amount": 20000,
                            "currency": "INR",
                            "status": "captured",
                        }
                    }
                },
            },
            target_len=max_bytes,
        )
        assert len(exact_body) == max_bytes
        exact_sig = _sign_webhook(exact_body, secret=_TEST_WEBHOOK_SECRET)
        r_exact = client.post(
            "/api/v1/webhooks/razorpay",
            content=exact_body,
            headers={
                "Content-Type": "application/json",
                "X-Razorpay-Signature": exact_sig,
                "X-Razorpay-Event-Id": "evt_exact_75",
            },
        )
        assert r_exact.status_code == 200, r_exact.text
        assert r_exact.json()["data"]["status"] == "processed"
        assert r_exact.json()["data"]["processing_status"] == "PROCESSED"

        # 4. Duplicate delivery of exact_body preserves Phase 74 dedup
        r_dup = client.post(
            "/api/v1/webhooks/razorpay",
            content=exact_body,
            headers={
                "Content-Type": "application/json",
                "X-Razorpay-Signature": exact_sig,
                "X-Razorpay-Event-Id": "evt_exact_75",
            },
        )
        assert r_dup.status_code == 200
        assert r_dup.json()["data"]["duplicate_event"] is True

        # Reconciliation remains clean
        recon = client.get(
            "/api/v1/shopkeeper/financial-reconciliation",
            headers={"Authorization": f"Bearer {shop_tok}"},
        )
        assert recon.status_code == 200
        assert recon.json()["data"]["is_reconciled"] is True
