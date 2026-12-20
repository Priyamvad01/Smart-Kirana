"""Comprehensive Phase 55 backend tests for Payment History & Outstanding Balance."""

from datetime import UTC, datetime, timedelta
from decimal import Decimal
import uuid

from sqlalchemy import select

from app.core.config import load_validated_settings
from app.models import Customer, Invoice, Payment, Store, UdhaarLedgerEntry
from app.services.customer_payments import compute_invoice_financials
from app.services.orders import clear_order_idempotency_cache
from tests.test_shopkeeper_invoice_generation import (
    _isolated_migrated_db,
    _login_user,
    _make_test_client,
    _seed_product,
    _seed_store,
    _seed_user,
)
from tests.test_udhaar_ledger import _create_priced_invoice


def test_phase55_payment_history_filters_reconciliation_walkin_and_summaries() -> None:
    """Covers Scenarios 1-16 and 19-22 across customer/shopkeeper history, summaries, and filters."""
    clear_order_idempotency_cache()
    test_settings = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        OTP_DELIVERY_MODE="mock",
        JWT_SECRET_KEY="S" * 48,
    )
    with _isolated_migrated_db() as (_, session_factory):
        store_a = _seed_store(
            session_factory, name_en="Kirana History Mart", phone_number="+919800055001"
        )
        with session_factory() as db:
            st = db.get(Store, store_a.id)
            assert st is not None
            st.upi_id = "kiranahist@upi"
            st.upi_display_name = "Kirana Hist"
            db.commit()

        shop_a, _ = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="SHOPKEEPER",
            mobile_number="+919855010001",
            full_name="Mahesh Keeper",
            pin="1234",
        )
        cust_ravi, _ = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919855010002",
            full_name="Ravi Sharma",
            pin="4321",
        )
        cust_meera, _ = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919855010003",
            full_name="Meera Joshi",
            pin="5678",
        )

        # Seed a 100% cash Walk-in Cash Customer invoice + payment (anonymous)
        with session_factory() as db:
            generic_cust = db.scalar(
                select(Customer).where(
                    Customer.store_id == store_a.id,
                    Customer.is_walkin_cash_generic.is_(True),
                )
            )
            assert generic_cust is not None
            walkin_inv = Invoice(
                store_id=store_a.id,
                order_id=None,
                customer_id=generic_cust.id,
                invoice_number="INV-WALKIN-5501",
                invoice_source="WALKIN_POS",
                is_walkin_cash_generic=True,
                original_total=Decimal("150.00"),
                created_by_user_id=shop_a.id,
            )
            db.add(walkin_inv)
            db.flush()
            walkin_pay = Payment(
                store_id=store_a.id,
                invoice_id=walkin_inv.id,
                customer_id=generic_cust.id,
                payment_mode="CASH",
                amount=Decimal("150.00"),
                verification_status="VERIFIED",
                upi_reference="Walk-in cash desk",
                razorpay_signature_verified=False,
                recorded_by_user_id=shop_a.id,
                verified_by_user_id=shop_a.id,
                verified_at=datetime.now(UTC) - timedelta(days=5),
                created_at=datetime.now(UTC) - timedelta(days=5),
            )
            db.add(walkin_pay)
            db.commit()
            generic_id = generic_cust.id

        with _make_test_client(session_factory, test_settings) as client:
            shop_tok = _login_user(
                client, store_id=store_a.id, mobile_number="+919855010001", pin="1234"
            )
            ravi_tok = _login_user(
                client, store_id=store_a.id, mobile_number="+919855010002", pin="4321"
            )
            meera_tok = _login_user(
                client, store_id=store_a.id, mobile_number="+919855010003", pin="5678"
            )
            prod = _seed_product(session_factory, store_id=store_a.id)

            # Ravi Inv1: 120.00 -> partial Cash 40.00 + verified UPI 30.00 + DEBIT adj 10.00 -> Due 60.00
            inv1 = _create_priced_invoice(
                client,
                store_id=store_a.id,
                cust_token=ravi_tok,
                shop_token=shop_tok,
                product_id=prod.id,
                price="120.00",
                idem_prefix="p55-ravi-1",
            )
            inv1_id = inv1["invoice_id"]

            # Ravi Inv2: 50.00 -> Cash 50.00 verified + CREDIT adj 10.00 -> EXCESS_PAID 10.00 (no negative Udhaar!)
            inv2 = _create_priced_invoice(
                client,
                store_id=store_a.id,
                cust_token=ravi_tok,
                shop_token=shop_tok,
                product_id=prod.id,
                price="50.00",
                idem_prefix="p55-ravi-2",
            )
            inv2_id = inv2["invoice_id"]

            # Meera Inv3: 75.00 -> Cash 75.00 (fully settled)
            inv3 = _create_priced_invoice(
                client,
                store_id=store_a.id,
                cust_token=meera_tok,
                shop_token=shop_tok,
                product_id=prod.id,
                price="75.00",
                idem_prefix="p55-meera-1",
            )
            inv3_id = inv3["invoice_id"]

            assert (
                client.post(
                    f"/api/v1/shopkeeper/invoices/{inv1_id}/payments/cash",
                    headers={"Authorization": f"Bearer {shop_tok}", "Idempotency-Key": "p55-c1"},
                    json={"amount": "40.00", "notes": "Counter cash"},
                ).status_code
                == 201
            )

            upi1 = client.post(
                f"/api/v1/customer/invoices/{inv1_id}/payments/upi-intent",
                headers={"Authorization": f"Bearer {ravi_tok}", "Idempotency-Key": "p55-u1"},
                json={"amount": "30.00", "upi_reference": "UTR55VERIFIED9876"},
            )
            assert upi1.status_code == 201
            upi1_id = upi1.json()["data"]["payment"]["payment_id"]
            assert (
                client.post(
                    f"/api/v1/shopkeeper/payments/{upi1_id}/verify-upi",
                    headers={"Authorization": f"Bearer {shop_tok}"},
                    json={"decision": "VERIFIED", "upi_reference": "UTR55VERIFIED9876"},
                ).status_code
                == 200
            )

            # Pending UPI claim 25.00 + Rejected UPI claim 15.00 + FAILED attempt 12.00 on inv1
            upi_pend = client.post(
                f"/api/v1/customer/invoices/{inv1_id}/payments/upi-intent",
                headers={"Authorization": f"Bearer {ravi_tok}", "Idempotency-Key": "p55-up"},
                json={"amount": "25.00", "upi_reference": "UTR55PENDING1122"},
            )
            assert upi_pend.status_code == 201

            upi_rej = client.post(
                f"/api/v1/customer/invoices/{inv1_id}/payments/upi-intent",
                headers={"Authorization": f"Bearer {ravi_tok}", "Idempotency-Key": "p55-ur"},
                json={"amount": "15.00", "upi_reference": "UTR55REJECT0001"},
            )
            assert upi_rej.status_code == 201
            rej_id = upi_rej.json()["data"]["payment"]["payment_id"]
            assert (
                client.post(
                    f"/api/v1/shopkeeper/payments/{rej_id}/verify-upi",
                    headers={"Authorization": f"Bearer {shop_tok}"},
                    json={"decision": "REJECTED"},
                ).status_code
                == 200
            )

            # Persisted FAILED attempt directly in payments table
            with session_factory() as db:
                db_inv1 = db.get(Invoice, uuid.UUID(inv1_id))
                assert db_inv1 is not None
                failed_pay = Payment(
                    store_id=store_a.id,
                    invoice_id=db_inv1.id,
                    customer_id=db_inv1.customer_id,
                    payment_mode="UPI",
                    amount=Decimal("12.00"),
                    verification_status="FAILED",
                    upi_reference="UTR55FAIL7777",
                    razorpay_signature_verified=False,
                    recorded_by_user_id=cust_ravi.id,
                )
                db.add(failed_pay)
                db.commit()

            # Debit adjustment +10.00 on inv1 -> net payable 130.00, verified paid 70.00, due 60.00
            assert (
                client.post(
                    f"/api/v1/shopkeeper/invoices/{inv1_id}/adjustments",
                    headers={"Authorization": f"Bearer {shop_tok}", "Idempotency-Key": "p55-ad1"},
                    json={"adjustment_type": "DEBIT", "amount": "10.00", "reason": "Delivery"},
                ).status_code
                == 201
            )

            # Settle inv2 (50.00 cash) + Credit adj 10.00 -> excess 10.00
            assert (
                client.post(
                    f"/api/v1/shopkeeper/invoices/{inv2_id}/payments/cash",
                    headers={"Authorization": f"Bearer {shop_tok}", "Idempotency-Key": "p55-c2"},
                    json={"amount": "50.00"},
                ).status_code
                == 201
            )
            assert (
                client.post(
                    f"/api/v1/shopkeeper/invoices/{inv2_id}/adjustments",
                    headers={"Authorization": f"Bearer {shop_tok}", "Idempotency-Key": "p55-ac2"},
                    json={"adjustment_type": "CREDIT", "amount": "10.00", "reason": "Returned pack"},
                ).status_code
                == 201
            )

            # Settle Meera inv3 (75.00 cash)
            assert (
                client.post(
                    f"/api/v1/shopkeeper/invoices/{inv3_id}/payments/cash",
                    headers={"Authorization": f"Bearer {shop_tok}", "Idempotency-Key": "p55-c3"},
                    json={"amount": "75.00"},
                ).status_code
                == 201
            )

            # 1. Check Customer Outstanding Summary (Ravi):
            # Verified: 40.00 cash + 30.00 upi + 50.00 cash = 120.00
            # Pending UPI: 25.00 | Rejected+Failed: 15.00 + 12.00 = 27.00
            # Debit adj: 10.00 | Credit adj: 10.00 | Outstanding: 60.00 | Excess: 10.00
            cust_sum = client.get(
                "/api/v1/customer/outstanding-summary",
                headers={"Authorization": f"Bearer {ravi_tok}"},
            )
            assert cust_sum.status_code == 200, cust_sum.text
            cs = cust_sum.json()["data"]
            assert cs["total_outstanding_udhaar"] == "60.00"
            assert cs["outstanding_invoice_count"] == 1
            assert cs["settled_invoice_count"] == 0  # inv2 has excess_paid so has_excess_payment=True
            assert cs["pending_upi_invoice_count"] == 1
            assert cs["total_invoice_count"] == 2
            assert cs["total_verified_payments"] == "120.00"
            assert cs["total_verified_cash_payments"] == "90.00"
            assert cs["total_verified_upi_payments"] == "30.00"
            assert cs["total_pending_upi_claims"] == "25.00"
            assert cs["total_rejected_or_failed_claims"] == "27.00"
            assert cs["total_debit_adjustments"] == "10.00"
            assert cs["total_credit_adjustments"] == "10.00"
            assert cs["total_excess_credit"] == "10.00"
            assert cs["latest_payment_at"] is not None
            assert cs["latest_activity_at"] is not None
            assert cs["ledger_reconciled"] is True

            # 2. Customer Payment History: 6 payments for Ravi (cash 40, upi ver 30, upi pend 25, upi rej 15, upi fail 12, cash 50)
            c_hist = client.get(
                "/api/v1/customer/payments/history?page=1&page_size=4",
                headers={"Authorization": f"Bearer {ravi_tok}"},
            )
            assert c_hist.status_code == 200, c_hist.text
            ch_json = c_hist.json()
            assert ch_json["meta"]["total_items"] == 6
            assert ch_json["meta"]["has_next"] is True
            assert ch_json["data"]["summary"]["verified_total"] == "120.00"
            assert ch_json["data"]["summary"]["pending_upi_total"] == "25.00"
            assert ch_json["data"]["summary"]["rejected_or_failed_total"] == "27.00"

            # Verify masking on UPI reference + None outstanding_after_payment for PENDING/REJECTED/FAILED
            c_hist_all = client.get(
                "/api/v1/customer/payments/history?page=1&page_size=20",
                headers={"Authorization": f"Bearer {ravi_tok}"},
            ).json()["data"]["payments"]
            for p_item in c_hist_all:
                if p_item["payment_mode"] == "UPI":
                    assert p_item["reference_masked"].startswith("****")
                    assert not p_item["reference_masked"].startswith("UTR")
                if p_item["verification_status"] != "VERIFIED":
                    assert p_item["outstanding_after_payment"] is None
                else:
                    assert p_item["outstanding_after_payment"] is not None

            # Invoice-specific customer history & mode/status/amount/invoice filters
            inv1_hist = client.get(
                f"/api/v1/customer/invoices/{inv1_id}/payments/history?payment_mode=UPI&verification_status=PENDING",
                headers={"Authorization": f"Bearer {ravi_tok}"},
            )
            assert inv1_hist.status_code == 200
            assert inv1_hist.json()["data"]["summary"]["total_matching_count"] == 1
            assert inv1_hist.json()["data"]["payments"][0]["amount"] == "25.00"

            amt_filt = client.get(
                f"/api/v1/customer/payments/history?min_amount=30.00&max_amount=45.00&invoice_number={inv1['invoice_number']}",
                headers={"Authorization": f"Bearer {ravi_tok}"},
            )
            assert amt_filt.status_code == 200
            assert amt_filt.json()["data"]["summary"]["total_matching_count"] == 2

            # Invalid filter range checks -> 422
            assert (
                client.get(
                    "/api/v1/customer/payments/history?date_from=2026-12-20&date_to=2026-12-10",
                    headers={"Authorization": f"Bearer {ravi_tok}"},
                ).status_code
                == 422
            )
            assert (
                client.get(
                    "/api/v1/customer/payments/history?min_amount=100.00&max_amount=20.00",
                    headers={"Authorization": f"Bearer {ravi_tok}"},
                ).status_code
                == 422
            )

            # 3. Shopkeeper Outstanding Summary & Date Range Separation
            today_str = datetime.now(UTC).strftime("%Y-%m-%d")
            sk_sum = client.get(
                f"/api/v1/shopkeeper/outstanding-summary?date_from={today_str}&date_to={today_str}",
                headers={"Authorization": f"Bearer {shop_tok}"},
            )
            assert sk_sum.status_code == 200, sk_sum.text
            ss = sk_sum.json()["data"]
            assert ss["total_outstanding_udhaar"] == "60.00"  # walk-in 150 excluded!
            assert ss["customers_with_outstanding_count"] == 1
            assert ss["fully_paid_customers_count"] == 1  # Meera
            assert ss["customers_with_pending_upi_count"] == 1  # Ravi
            assert ss["total_registered_customers_count"] == 2
            assert ss["outstanding_invoice_count"] == 1
            assert ss["total_verified_cash_payments"] == "315.00"  # 150 walkin + 90 Ravi + 75 Meera
            assert ss["registered_verified_cash_payments"] == "165.00"
            assert ss["walkin_verified_cash_payments"] == "150.00"
            assert ss["total_verified_upi_payments"] == "30.00"
            assert ss["total_pending_upi_claims"] == "25.00"
            assert ss["total_rejected_or_failed_claims"] == "27.00"
            assert ss["total_excess_credit"] == "10.00"
            # Today collections: 165 cash + 30 upi = 195.00 (5-day-old walkin 150 excluded from today range!)
            assert ss["date_range_verified_collections"] == "195.00"
            assert ss["date_range_verified_cash_collections"] == "165.00"
            assert ss["date_range_verified_upi_collections"] == "30.00"

            # 4. Shopkeeper Store-wide Payment History + Walk-in Anonymous Privacy + Search
            sk_hist = client.get(
                "/api/v1/shopkeeper/payments/history?search=INV-WALKIN-5501",
                headers={"Authorization": f"Bearer {shop_tok}"},
            )
            assert sk_hist.status_code == 200, sk_hist.text
            w_items = sk_hist.json()["data"]["payments"]
            assert len(w_items) == 1
            assert w_items[0]["is_walkin_cash_generic"] is True
            assert w_items[0]["customer_name"] == "Walk-in Cash Customer"
            assert w_items[0]["customer_mobile"] is None
            assert w_items[0]["recorded_by_name"] == "Mahesh Keeper"

            # Search by registered customer mobile/name
            sk_meera_hist = client.get(
                "/api/v1/shopkeeper/payments/history?search=9855010003",
                headers={"Authorization": f"Bearer {shop_tok}"},
            )
            assert sk_meera_hist.status_code == 200
            assert len(sk_meera_hist.json()["data"]["payments"]) == 1
            assert sk_meera_hist.json()["data"]["payments"][0]["customer_name"] == "Meera Joshi"

            # 5. Extended Customer Status Filters on /shopkeeper/udhaar + /shopkeeper/outstanding-invoices
            assert (
                len(
                    client.get(
                        "/api/v1/shopkeeper/udhaar?status_filter=FULLY_PAID",
                        headers={"Authorization": f"Bearer {shop_tok}"},
                    ).json()["data"]["customers"]
                )
                == 1
            )
            assert (
                client.get(
                    "/api/v1/shopkeeper/udhaar?status_filter=PENDING_UPI",
                    headers={"Authorization": f"Bearer {shop_tok}"},
                ).json()["data"]["customers"][0]["customer_name"]
                == "Ravi Sharma"
            )
            out_invs = client.get(
                "/api/v1/shopkeeper/outstanding-invoices?only_outstanding=true",
                headers={"Authorization": f"Bearer {shop_tok}"},
            )
            assert out_invs.status_code == 200
            assert len(out_invs.json()["data"]["invoices"]) == 1
            assert out_invs.json()["data"]["invoices"][0]["outstanding_amount"] == "60.00"

            # Generic walk-in customer returns 404 on personal customer history endpoint
            assert (
                client.get(
                    f"/api/v1/shopkeeper/customers/{generic_id}/payments/history",
                    headers={"Authorization": f"Bearer {shop_tok}"},
                ).status_code
                == 404
            )

            # Reconciliation against Phase 53 compute_invoice_financials
            with session_factory() as db:
                for inv_uuid_str in (inv1_id, inv2_id, inv3_id):
                    db_i = db.get(Invoice, uuid.UUID(inv_uuid_str))
                    assert db_i is not None
                    snap = compute_invoice_financials(db, store_id=store_a.id, invoice=db_i)
                    if inv_uuid_str == inv1_id:
                        assert snap.outstanding_amount == Decimal("60.00")
                    elif inv_uuid_str == inv2_id:
                        assert snap.excess_paid_amount == Decimal("10.00")
                    else:
                        assert snap.outstanding_amount == Decimal("0.00")


def test_phase55_rbac_cross_store_and_cross_customer_isolation() -> None:
    """Covers Scenarios 17 and 18: strict 401/403/404 isolation across stores & sibling customers."""
    clear_order_idempotency_cache()
    test_settings = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        OTP_DELIVERY_MODE="mock",
        JWT_SECRET_KEY="S" * 48,
    )
    with _isolated_migrated_db() as (_, session_factory):
        store_a = _seed_store(
            session_factory, name_en="Store A55", phone_number="+919800055010"
        )
        store_b = _seed_store(
            session_factory, name_en="Store B55", phone_number="+919800055011"
        )
        _seed_user(
            session_factory,
            store_id=store_a.id,
            role="SHOPKEEPER",
            mobile_number="+919855110001",
            full_name="Keeper A55",
            pin="1234",
        )
        _seed_user(
            session_factory,
            store_id=store_b.id,
            role="SHOPKEEPER",
            mobile_number="+919855110002",
            full_name="Keeper B55",
            pin="1234",
        )
        _, cust_a1 = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919855110003",
            full_name="Cust A1",
            pin="4321",
        )
        _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919855110004",
            full_name="Cust A2",
            pin="4321",
        )
        assert cust_a1 is not None

        with _make_test_client(session_factory, test_settings) as client:
            shop_a = _login_user(
                client, store_id=store_a.id, mobile_number="+919855110001", pin="1234"
            )
            shop_b = _login_user(
                client, store_id=store_b.id, mobile_number="+919855110002", pin="1234"
            )
            c_a1 = _login_user(
                client, store_id=store_a.id, mobile_number="+919855110003", pin="4321"
            )
            c_a2 = _login_user(
                client, store_id=store_a.id, mobile_number="+919855110004", pin="4321"
            )
            prod_a = _seed_product(session_factory, store_id=store_a.id)
            inv_a1 = _create_priced_invoice(
                client,
                store_id=store_a.id,
                cust_token=c_a1,
                shop_token=shop_a,
                product_id=prod_a.id,
                price="85.00",
                idem_prefix="p55-iso-1",
            )
            inv_a1_id = inv_a1["invoice_id"]

            # 401 unauthenticated checks
            assert client.get("/api/v1/customer/payments/history").status_code == 401
            assert client.get("/api/v1/customer/outstanding-summary").status_code == 401
            assert client.get("/api/v1/shopkeeper/payments/history").status_code == 401
            assert client.get("/api/v1/shopkeeper/outstanding-summary").status_code == 401
            assert client.get("/api/v1/shopkeeper/outstanding-invoices").status_code == 401

            # 403 wrong role checks
            assert (
                client.get(
                    "/api/v1/customer/payments/history",
                    headers={"Authorization": f"Bearer {shop_a}"},
                ).status_code
                == 403
            )
            assert (
                client.get(
                    "/api/v1/shopkeeper/payments/history",
                    headers={"Authorization": f"Bearer {c_a1}"},
                ).status_code
                == 403
            )

            # Cross-customer isolation inside same store
            assert (
                client.get(
                    f"/api/v1/customer/invoices/{inv_a1_id}/payments/history",
                    headers={"Authorization": f"Bearer {c_a2}"},
                ).status_code
                == 404
            )

            # Cross-store isolation for Shopkeeper B
            assert (
                client.get(
                    f"/api/v1/shopkeeper/invoices/{inv_a1_id}/payments/history",
                    headers={"Authorization": f"Bearer {shop_b}"},
                ).status_code
                == 404
            )
            assert (
                client.get(
                    f"/api/v1/shopkeeper/customers/{cust_a1.id}/payments/history",
                    headers={"Authorization": f"Bearer {shop_b}"},
                ).status_code
                == 404
            )
            assert (
                client.get(
                    "/api/v1/shopkeeper/outstanding-summary",
                    headers={"Authorization": f"Bearer {shop_b}"},
                ).json()["data"]["total_outstanding_udhaar"]
                == "0.00"
            )
