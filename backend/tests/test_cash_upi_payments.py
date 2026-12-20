"""Automated integration tests for Phase 51 Cash & Direct UPI Payment Recording."""

from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from threading import Barrier
from types import SimpleNamespace
import uuid

import pytest
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError

from app.core.config import load_validated_settings
from app.models import Invoice, Order, Payment, Store
from app.schemas.shopkeeper_payments import ShopkeeperCashPaymentCreateRequest
from app.services.shopkeeper_payments import record_shopkeeper_cash_payment
from tests.test_shopkeeper_invoice_generation import (
    _isolated_migrated_db,
    _login_user,
    _make_test_client,
    _seed_product,
    _seed_store,
    _seed_user,
)
from tests.test_shopkeeper_invoice_share import _create_reviewed_priced_invoice


def test_phase51_cash_and_upi_recording_verification_and_balances() -> None:
    test_settings = load_validated_settings()
    with _isolated_migrated_db() as (_, session_factory):
        store_a = _seed_store(
            session_factory, name_en="Store A", phone_number="+919800050001"
        )
        store_b = _seed_store(
            session_factory, name_en="Store B", phone_number="+919800050002"
        )
        shop_a, _ = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="SHOPKEEPER",
            mobile_number="+919851100001",
            full_name="Keeper A",
            pin="1234",
        )
        _seed_user(
            session_factory,
            store_id=store_b.id,
            role="SHOPKEEPER",
            mobile_number="+919851200001",
            full_name="Keeper B",
            pin="2345",
        )
        _, cust_a1 = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919851100002",
            full_name="Cust A1",
            pin="3456",
        )
        _, cust_a2 = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919851100003",
            full_name="Cust A2",
            pin="4567",
        )
        assert cust_a1 is not None and cust_a2 is not None
        prod_a = _seed_product(session_factory, store_id=store_a.id)

        client = _make_test_client(session_factory, test_settings)
        shop_a_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919851100001", pin="1234"
        )
        shop_b_token = _login_user(
            client, store_id=store_b.id, mobile_number="+919851200001", pin="2345"
        )
        cust_a1_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919851100002", pin="3456"
        )
        cust_a2_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919851100003", pin="4567"
        )

        _, invoice_id = _create_reviewed_priced_invoice(
            client,
            store_a=store_a,
            cust_token=cust_a1_token,
            shop_a_token=shop_a_token,
            prod_a=prod_a,
        )

        # Unconfigured Store UPI rejects customer UPI claim cleanly (422)
        no_upi_resp = client.post(
            f"/api/v1/customer/invoices/{invoice_id}/payments/upi-intent",
            headers={"Authorization": f"Bearer {cust_a1_token}"},
            json={"amount": "50.00", "upi_reference": "UTR4351000001"},
        )
        assert no_upi_resp.status_code == 422
        assert no_upi_resp.json()["error"]["code"] == "STORE_UPI_NOT_CONFIGURED"

        # Configure store_a UPI handle
        with session_factory() as db:
            st = db.get(Store, store_a.id)
            assert st is not None
            st.upi_id = "storea@okaxis"
            st.upi_display_name = "Store A Kirana"
            db.commit()

        # 1. Partial Cash payment Rs 45.50 on Rs 125.50 invoice (plus Idempotency replay)
        cash_resp = client.post(
            f"/api/v1/shopkeeper/invoices/{invoice_id}/payments/cash",
            headers={
                "Authorization": f"Bearer {shop_a_token}",
                "Idempotency-Key": "cash-key-1",
            },
            json={"amount": "45.50", "notes": "Counter cash"},
        )
        assert cash_resp.status_code == 201, cash_resp.text
        cash_data = cash_resp.json()["data"]
        assert cash_data["recorded_payment"]["payment_mode"] == "CASH"
        assert cash_data["recorded_payment"]["verification_status"] == "VERIFIED"
        assert cash_data["recorded_payment"]["verified_by_user_id"] == str(shop_a.id)
        assert cash_data["recorded_payment"]["verified_at"] is not None
        assert cash_data["summary"]["paid_amount"] == "45.50"
        assert cash_data["summary"]["outstanding_amount"] == "80.00"
        assert cash_data["summary"]["payment_status"] == "PARTIALLY_PAID"

        # Replay with same key returns 200 OK without duplicate payment
        cash_replay = client.post(
            f"/api/v1/shopkeeper/invoices/{invoice_id}/payments/cash",
            headers={
                "Authorization": f"Bearer {shop_a_token}",
                "Idempotency-Key": "cash-key-1",
            },
            json={"amount": "45.50", "notes": "Counter cash"},
        )
        assert cash_replay.status_code == 200
        assert len(cash_replay.json()["data"]["summary"]["payments"]) == 1

        # Same Idempotency-Key with different payload -> 409 conflict
        cash_conflict = client.post(
            f"/api/v1/shopkeeper/invoices/{invoice_id}/payments/cash",
            headers={
                "Authorization": f"Bearer {shop_a_token}",
                "Idempotency-Key": "cash-key-1",
            },
            json={"amount": "10.00"},
        )
        assert cash_conflict.status_code == 409
        assert cash_conflict.json()["error"]["code"] == "IDEMPOTENCY_KEY_REUSE_CONFLICT"

        # 2. Customer submits PENDING Direct UPI claim Rs 50.00 (must NOT reduce verified outstanding!)
        upi_resp = client.post(
            f"/api/v1/customer/invoices/{invoice_id}/payments/upi-intent",
            headers={
                "Authorization": f"Bearer {cust_a1_token}",
                "Idempotency-Key": "upi-key-1",
            },
            json={"amount": "50.00", "upi_reference": "UTR4351990011"},
        )
        assert upi_resp.status_code == 201, upi_resp.text
        upi_data = upi_resp.json()["data"]
        upi_payment_id = upi_data["payment"]["payment_id"]
        assert upi_data["payment"]["verification_status"] == "PENDING"
        assert upi_data["payment"]["verified_at"] is None
        assert upi_data["payment_interface"]["paid_amount"] == "45.50"
        assert upi_data["payment_interface"]["pending_payment_amount"] == "50.00"
        assert upi_data["payment_interface"]["outstanding_amount"] == "80.00"

        # Replay of customer UPI with same key -> 200 OK
        upi_replay = client.post(
            f"/api/v1/customer/invoices/{invoice_id}/payments/upi-intent",
            headers={
                "Authorization": f"Bearer {cust_a1_token}",
                "Idempotency-Key": "upi-key-1",
            },
            json={"amount": "50.00", "upi_reference": "UTR4351990011"},
        )
        assert upi_replay.status_code == 200

        # Duplicate UTR reference from another claim -> 409 DUPLICATE_UPI_REFERENCE
        dup_utr = client.post(
            f"/api/v1/customer/invoices/{invoice_id}/payments/upi-intent",
            headers={
                "Authorization": f"Bearer {cust_a1_token}",
                "Idempotency-Key": "upi-key-dup",
            },
            json={"amount": "30.00", "upi_reference": "utr4351990011"},
        )
        assert dup_utr.status_code == 409
        assert dup_utr.json()["error"]["code"] == "DUPLICATE_UPI_REFERENCE"

        # Invalid UPI reference formats rejected -> 422
        for bad_ref in ("abc", "nopdigits", "has space 123", "bad@char#123"):
            bad_ref_resp = client.post(
                f"/api/v1/customer/invoices/{invoice_id}/payments/upi-intent",
                headers={"Authorization": f"Bearer {cust_a1_token}"},
                json={"amount": "10.00", "upi_reference": bad_ref},
            )
            assert bad_ref_resp.status_code == 422, bad_ref

        # Shopkeeper verifying with mismatched reference rejected -> 422
        mismatch_verify = client.post(
            f"/api/v1/shopkeeper/payments/{upi_payment_id}/verify-upi",
            headers={"Authorization": f"Bearer {shop_a_token}"},
            json={"decision": "VERIFIED", "upi_reference": "UTR9999999999"},
        )
        assert mismatch_verify.status_code == 422
        assert mismatch_verify.json()["error"]["code"] == "UPI_REFERENCE_MISMATCH"

        # Shopkeeper verifies UPI payment -> outstanding becomes 30.00, verified_at & verified_by set
        verify_ok = client.post(
            f"/api/v1/shopkeeper/payments/{upi_payment_id}/verify-upi",
            headers={"Authorization": f"Bearer {shop_a_token}"},
            json={"decision": "VERIFIED", "upi_reference": "UTR4351990011"},
        )
        assert verify_ok.status_code == 200, verify_ok.text
        v_data = verify_ok.json()["data"]
        assert v_data["payment"]["verification_status"] == "VERIFIED"
        assert v_data["payment"]["verified_by_user_id"] == str(shop_a.id)
        assert v_data["payment"]["verified_at"] is not None
        assert v_data["summary"]["paid_amount"] == "95.50"
        assert v_data["summary"]["pending_payment_amount"] == "0.00"
        assert v_data["summary"]["outstanding_amount"] == "30.00"

        # Cannot verify Cash payment via verify-upi (422) or reject verified UPI (409)
        cash_id = cash_data["recorded_payment"]["payment_id"]
        assert (
            client.post(
                f"/api/v1/shopkeeper/payments/{cash_id}/verify-upi",
                headers={"Authorization": f"Bearer {shop_a_token}"},
                json={"decision": "VERIFIED"},
            ).status_code
            == 422
        )
        assert (
            client.post(
                f"/api/v1/shopkeeper/payments/{upi_payment_id}/verify-upi",
                headers={"Authorization": f"Bearer {shop_a_token}"},
                json={"decision": "REJECTED"},
            ).status_code
            == 409
        )

        # Customer submits a second bogus UPI claim without UTR, then shopkeeper rejects it
        upi2 = client.post(
            f"/api/v1/customer/invoices/{invoice_id}/payments/upi-intent",
            headers={"Authorization": f"Bearer {cust_a1_token}"},
            json={"amount": "30.00"},
        )
        assert upi2.status_code == 201
        upi2_id = upi2.json()["data"]["payment"]["payment_id"]
        # Cannot verify without UTR
        no_utr_verify = client.post(
            f"/api/v1/shopkeeper/payments/{upi2_id}/verify-upi",
            headers={"Authorization": f"Bearer {shop_a_token}"},
            json={"decision": "VERIFIED"},
        )
        assert no_utr_verify.status_code == 422
        assert no_utr_verify.json()["error"]["code"] == "UPI_REFERENCE_REQUIRED"

        reject_ok = client.post(
            f"/api/v1/shopkeeper/payments/{upi2_id}/verify-upi",
            headers={"Authorization": f"Bearer {shop_a_token}"},
            json={"decision": "REJECTED"},
        )
        assert reject_ok.status_code == 200
        assert reject_ok.json()["data"]["payment"]["verification_status"] == "REJECTED"
        assert reject_ok.json()["data"]["summary"]["outstanding_amount"] == "30.00"

        # Invalid amounts (0, negative, > 2 decimals, malformed, over-balance 30.01) -> 422
        for bad_amt in ("0", "0.00", "-5.00", "10.123", "abc", "30.01"):
            assert (
                client.post(
                    f"/api/v1/shopkeeper/invoices/{invoice_id}/payments/cash",
                    headers={"Authorization": f"Bearer {shop_a_token}"},
                    json={"amount": bad_amt},
                ).status_code
                == 422
            ), bad_amt
            assert (
                client.post(
                    f"/api/v1/customer/invoices/{invoice_id}/payments/upi-intent",
                    headers={"Authorization": f"Bearer {cust_a1_token}"},
                    json={"amount": bad_amt},
                ).status_code
                == 422
            ), bad_amt

        # Final remaining Rs 30.00 Cash settles invoice completely -> PAID, outstanding 0.00
        final_cash = client.post(
            f"/api/v1/shopkeeper/invoices/{invoice_id}/payments/cash",
            headers={"Authorization": f"Bearer {shop_a_token}"},
            json={"amount": "30.00"},
        )
        assert final_cash.status_code == 201
        assert final_cash.json()["data"]["summary"]["outstanding_amount"] == "0.00"
        assert final_cash.json()["data"]["summary"]["payment_status"] == "PAID"

        # Further payment on settled invoice -> 409 INVOICE_ALREADY_SETTLED
        settled_fail = client.post(
            f"/api/v1/shopkeeper/invoices/{invoice_id}/payments/cash",
            headers={"Authorization": f"Bearer {shop_a_token}"},
            json={"amount": "1.00"},
        )
        assert settled_fail.status_code == 409
        assert settled_fail.json()["error"]["code"] == "INVOICE_ALREADY_SETTLED"

        # Security: 401/403/404 cross-store and cross-customer isolation
        assert (
            client.get(
                f"/api/v1/shopkeeper/invoices/{invoice_id}/payments",
                headers={"Authorization": f"Bearer {cust_a1_token}"},
            ).status_code
            == 403
        )
        assert (
            client.post(
                f"/api/v1/shopkeeper/invoices/{invoice_id}/payments/cash",
                headers={"Authorization": f"Bearer {cust_a1_token}"},
                json={"amount": "1.00"},
            ).status_code
            == 403
        )
        assert (
            client.post(
                f"/api/v1/customer/invoices/{invoice_id}/payments/upi-intent",
                headers={"Authorization": f"Bearer {shop_a_token}"},
                json={"amount": "1.00"},
            ).status_code
            == 403
        )
        assert (
            client.get(
                f"/api/v1/shopkeeper/invoices/{invoice_id}/payments",
                headers={"Authorization": f"Bearer {shop_b_token}"},
            ).status_code
            == 404
        )
        assert (
            client.post(
                f"/api/v1/shopkeeper/payments/{upi_payment_id}/verify-upi",
                headers={"Authorization": f"Bearer {shop_b_token}"},
                json={"decision": "VERIFIED"},
            ).status_code
            == 404
        )
        assert (
            client.post(
                f"/api/v1/customer/invoices/{invoice_id}/payments/upi-intent",
                headers={"Authorization": f"Bearer {cust_a2_token}"},
                json={"amount": "1.00"},
            ).status_code
            == 404
        )

        # Immutable original invoice preserved
        with session_factory() as db:
            inv_row = db.scalar(
                select(Invoice).where(Invoice.id == uuid.UUID(invoice_id))
            )
            assert inv_row is not None and inv_row.original_total == Decimal("125.50")


def test_phase51_concurrent_cash_overpayment_and_atomic_rollback_protection() -> None:
    test_settings = load_validated_settings()
    with _isolated_migrated_db() as (_, session_factory):
        store_a = _seed_store(
            session_factory, name_en="Concurrent Store", phone_number="+919800060001"
        )
        shop_a, _ = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="SHOPKEEPER",
            mobile_number="+919861100001",
            full_name="Keeper Race",
            pin="1234",
        )
        _, cust_a = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919861100002",
            full_name="Cust Race",
            pin="2345",
        )
        assert cust_a is not None
        prod_a = _seed_product(session_factory, store_id=store_a.id)

        client = _make_test_client(session_factory, test_settings)
        shop_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919861100001", pin="1234"
        )
        cust_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919861100002", pin="2345"
        )
        order_id, invoice_id = _create_reviewed_priced_invoice(
            client,
            store_a=store_a,
            cust_token=cust_token,
            shop_a_token=shop_token,
            prod_a=prod_a,
        )
        inv_uuid = uuid.UUID(invoice_id)

        actor_shop = SimpleNamespace(
            user_id=shop_a.id,
            store_id=store_a.id,
            role="SHOPKEEPER",
            customer_id=None,
            session_id=uuid.uuid4(),
        )

        # 1. Atomic rollback on simulated SQLAlchemyError during commit
        with session_factory() as fail_db:
            orig_commit = fail_db.commit

            def failing_commit() -> None:
                raise SQLAlchemyError("Simulated commit failure")

            fail_db.commit = failing_commit  # type: ignore[method-assign]
            with pytest.raises(SQLAlchemyError):
                record_shopkeeper_cash_payment(
                    fail_db,
                    actor=actor_shop,
                    invoice_id=inv_uuid,
                    payload=ShopkeeperCashPaymentCreateRequest(amount=Decimal("50.00")),
                )
            fail_db.commit = orig_commit  # type: ignore[method-assign]

        with session_factory() as verify_db:
            assert (
                verify_db.scalar(
                    select(Payment).where(Payment.invoice_id == inv_uuid)
                )
                is None
            )

        # 2. Two concurrent threads trying to pay Rs 80.00 each against Rs 125.50 invoice:
        # strictly ONE succeeds (201) and ONE fails with PAYMENT_EXCEEDS_OUTSTANDING!
        barrier = Barrier(2)

        def worker(idx: int) -> str:
            with session_factory() as db:
                barrier.wait(timeout=10)
                try:
                    data, _ = record_shopkeeper_cash_payment(
                        db,
                        actor=actor_shop,
                        invoice_id=inv_uuid,
                        payload=ShopkeeperCashPaymentCreateRequest(
                            amount=Decimal("80.00"), notes=f"Thread {idx}"
                        ),
                    )
                    return f"OK:{data.summary.outstanding_amount}"
                except Exception as exc:
                    return f"ERR:{getattr(exc, 'error_code', type(exc).__name__)}"

        with ThreadPoolExecutor(max_workers=2) as pool:
            futures = [pool.submit(worker, i) for i in range(2)]
            outcomes = sorted(f.result() for f in futures)

        assert outcomes == ["ERR:PAYMENT_EXCEEDS_OUTSTANDING", "OK:45.50"]

        # 3. Cancelled order safety guard -> 409 ORDER_CANCELLED
        with session_factory() as db:
            ord_row = db.scalar(select(Order).where(Order.id == uuid.UUID(order_id)))
            assert ord_row is not None
            ord_row.is_cancelled = True
            db.commit()

        cancelled_cash = client.post(
            f"/api/v1/shopkeeper/invoices/{invoice_id}/payments/cash",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={"amount": "10.00"},
        )
        assert cancelled_cash.status_code == 409
        assert cancelled_cash.json()["error"]["code"] == "ORDER_CANCELLED"
