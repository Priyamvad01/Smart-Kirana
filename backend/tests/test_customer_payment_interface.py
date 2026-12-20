"""Automated integration tests for Phase 50 Customer Payment Interface."""

from decimal import Decimal
import uuid

from pydantic import SecretStr
from sqlalchemy import select

from app.core.config import load_validated_settings
from app.models import (
    Invoice,
    InvoiceAdjustment,
    InvoiceItem,
    Payment,
    UdhaarLedgerEntry,
)
from tests.test_shopkeeper_invoice_generation import (
    _isolated_migrated_db,
    _login_user,
    _make_test_client,
    _seed_product,
    _seed_store,
    _seed_user,
)
from tests.test_shopkeeper_invoice_share import _create_reviewed_priced_invoice


def test_phase50_customer_payment_interface_balances_and_methods() -> None:
    test_settings = load_validated_settings()
    with _isolated_migrated_db() as (_, session_factory):
        store_a = _seed_store(
            session_factory, name_en="Kirana One", phone_number="+919800010001"
        )
        store_b = _seed_store(
            session_factory, name_en="Kirana Two", phone_number="+919800020002"
        )
        shop_a_user, _ = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="SHOPKEEPER",
            mobile_number="+919811100001",
            full_name="Keeper One",
            pin="1234",
        )
        _, cust_a1 = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919811100002",
            full_name="Customer One",
            pin="2345",
        )
        _, cust_a2 = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919811100003",
            full_name="Customer Two",
            pin="3456",
        )
        _, cust_b = _seed_user(
            session_factory,
            store_id=store_b.id,
            role="CUSTOMER",
            mobile_number="+919822200002",
            full_name="Customer Store B",
            pin="4567",
        )
        assert cust_a1 is not None and cust_a2 is not None and cust_b is not None
        prod_a = _seed_product(
            session_factory, store_id=store_a.id, reference_price=Decimal("77.00")
        )

        client = _make_test_client(session_factory, test_settings)
        shop_a_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919811100001", pin="1234"
        )
        cust_a1_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919811100002", pin="2345"
        )
        cust_a2_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919811100003", pin="3456"
        )
        cust_b_token = _login_user(
            client, store_id=store_b.id, mobile_number="+919822200002", pin="4567"
        )

        # Create an issued invoice of Rs 125.50 for cust_a1
        _, invoice_id = _create_reviewed_priced_invoice(
            client,
            store_a=store_a,
            cust_token=cust_a1_token,
            shop_a_token=shop_a_token,
            prod_a=prod_a,
        )

        # Customer A1 sees the invoice in GET /customer/invoices; Customer A2 sees empty list
        list_a1 = client.get(
            "/api/v1/customer/invoices",
            headers={"Authorization": f"Bearer {cust_a1_token}"},
        )
        assert list_a1.status_code == 200, list_a1.text
        list_data = list_a1.json()["data"]
        assert list_data["customer_id"] == str(cust_a1.id)
        assert len(list_data["invoices"]) == 1
        summary = list_data["invoices"][0]
        assert summary["invoice_id"] == invoice_id
        assert summary["original_total"] == "125.50"
        assert summary["net_payable_total"] == "125.50"
        assert summary["paid_amount"] == "0.00"
        assert summary["outstanding_amount"] == "125.50"
        assert summary["payment_summary_reliable"] is True
        assert summary["payment_status"] == "UNPAID"

        list_a2 = client.get(
            "/api/v1/customer/invoices",
            headers={"Authorization": f"Bearer {cust_a2_token}"},
        )
        assert list_a2.status_code == 200
        assert list_a2.json()["data"]["invoices"] == []

        # Default store (no UPI configured, RAZORPAY_ENABLED=False) exposes ONLY Cash
        iface_resp = client.get(
            f"/api/v1/customer/invoices/{invoice_id}/payment-interface",
            headers={"Authorization": f"Bearer {cust_a1_token}"},
        )
        assert iface_resp.status_code == 200, iface_resp.text
        iface = iface_resp.json()["data"]
        assert iface["invoice_id"] == invoice_id
        assert iface["store"]["name_en"] == "Kirana One"
        assert iface["original_total"] == "125.50"
        assert iface["paid_amount"] == "0.00"
        assert iface["outstanding_amount"] == "125.50"
        assert iface["allows_full_payment"] is True
        assert iface["allows_partial_payment"] is True
        assert [m["method_code"] for m in iface["available_payment_methods"]] == ["CASH"]
        assert {
            u["method_code"]: u["reason_code"]
            for u in iface["unavailable_payment_methods"]
        } == {
            "UPI": "STORE_UPI_NOT_CONFIGURED",
            "RAZORPAY": "GATEWAY_NOT_CONFIGURED",
        }
        # Never expose shopkeeper reference prices
        for item in iface["items"]:
            assert "internal_reference_price" not in item

        # Configure store UPI ID + seed verified partial payment, pending attempt, and credit adjustment
        with session_factory() as db:
            st = db.scalar(select(Invoice).where(Invoice.id == uuid.UUID(invoice_id)))
            assert st is not None
            store_row = db.get(type(store_a), store_a.id)
            assert store_row is not None
            store_row.upi_id = "kiranaone@upi"
            store_row.upi_display_name = "Kirana One Store"
            # Credit note Rs 5.50 -> net_payable = 120.00
            db.add(
                InvoiceAdjustment(
                    store_id=store_a.id,
                    invoice_id=uuid.UUID(invoice_id),
                    adjustment_number="ADJ-000001",
                    adjustment_type="CREDIT",
                    amount=Decimal("5.50"),
                    reason="Weight rounding credit",
                    created_by_user_id=shop_a_user.id,
                )
            )
            # Verified payment Rs 50.00 -> outstanding = 70.00
            db.add(
                Payment(
                    store_id=store_a.id,
                    invoice_id=uuid.UUID(invoice_id),
                    customer_id=cust_a1.id,
                    payment_mode="CASH",
                    amount=Decimal("50.00"),
                    verification_status="VERIFIED",
                    recorded_by_user_id=shop_a_user.id,
                    verified_by_user_id=shop_a_user.id,
                )
            )
            # Pending Razorpay claim Rs 70.00 must NOT count as paid!
            db.add(
                Payment(
                    store_id=store_a.id,
                    invoice_id=uuid.UUID(invoice_id),
                    customer_id=cust_a1.id,
                    payment_mode="RAZORPAY",
                    amount=Decimal("70.00"),
                    verification_status="PENDING",
                    recorded_by_user_id=shop_a_user.id,
                )
            )
            db.commit()

        partial_resp = client.get(
            f"/api/v1/customer/invoices/{invoice_id}/payment-interface",
            headers={"Authorization": f"Bearer {cust_a1_token}"},
        )
        assert partial_resp.status_code == 200, partial_resp.text
        partial = partial_resp.json()["data"]
        assert partial["original_total"] == "125.50"
        assert partial["net_payable_total"] == "120.00"
        assert partial["paid_amount"] == "50.00"
        assert partial["pending_payment_amount"] == "70.00"
        assert partial["outstanding_amount"] == "70.00"
        assert partial["payment_status"] == "PARTIALLY_PAID"
        assert [m["method_code"] for m in partial["available_payment_methods"]] == [
            "CASH",
            "UPI",
        ]
        upi_method = partial["available_payment_methods"][1]
        assert upi_method["upi_id"] == "kiranaone@upi"
        assert upi_method["upi_display_name"] == "Kirana One Store"
        assert upi_method["requires_shopkeeper_verification"] is True

        # Settled invoice returns outstanding 0.00 and zero selectable methods
        with session_factory() as db:
            db.add(
                Payment(
                    store_id=store_a.id,
                    invoice_id=uuid.UUID(invoice_id),
                    customer_id=cust_a1.id,
                    payment_mode="UPI",
                    amount=Decimal("70.00"),
                    verification_status="VERIFIED",
                    recorded_by_user_id=shop_a_user.id,
                    verified_by_user_id=shop_a_user.id,
                )
            )
            db.commit()

        settled_resp = client.get(
            f"/api/v1/customer/invoices/{invoice_id}/payment-interface",
            headers={"Authorization": f"Bearer {cust_a1_token}"},
        )
        assert settled_resp.status_code == 200
        settled = settled_resp.json()["data"]
        assert settled["paid_amount"] == "120.00"
        assert settled["outstanding_amount"] == "0.00"
        assert settled["payment_status"] == "PAID"
        assert settled["allows_full_payment"] is False
        assert settled["allows_partial_payment"] is False
        assert settled["available_payment_methods"] == []

        # Security: 401 unauthenticated, 403 shopkeeper role, 404 cross-customer & cross-store
        assert client.get("/api/v1/customer/invoices").status_code == 401
        assert (
            client.get(
                f"/api/v1/customer/invoices/{invoice_id}/payment-interface"
            ).status_code
            == 401
        )
        assert (
            client.get(
                "/api/v1/customer/invoices",
                headers={"Authorization": f"Bearer {shop_a_token}"},
            ).status_code
            == 403
        )
        assert (
            client.get(
                f"/api/v1/customer/invoices/{invoice_id}/payment-interface",
                headers={"Authorization": f"Bearer {shop_a_token}"},
            ).status_code
            == 403
        )
        assert (
            client.get(
                f"/api/v1/customer/invoices/{invoice_id}/payment-interface",
                headers={"Authorization": f"Bearer {cust_a2_token}"},
            ).status_code
            == 404
        )
        assert (
            client.get(
                f"/api/v1/customer/invoices/{invoice_id}/payment-interface",
                headers={"Authorization": f"Bearer {cust_b_token}"},
            ).status_code
            == 404
        )

        # Ensure Phase 50 endpoint calls created zero Udhaar entries and left invoice total immutable
        with session_factory() as db:
            inv_row = db.scalar(
                select(Invoice).where(Invoice.id == uuid.UUID(invoice_id))
            )
            assert inv_row is not None and inv_row.original_total == Decimal("125.50")
            assert len(list(db.scalars(select(InvoiceItem)))) == 2
            # Only the setup invoice generation posted an INVOICE_DEBIT; GET payment-interface posted zero entries
            udhaar_rows = list(db.scalars(select(UdhaarLedgerEntry)))
            assert len(udhaar_rows) == 1
            assert udhaar_rows[0].entry_type == "INVOICE_DEBIT"


def test_phase50_razorpay_method_visibility_respects_config_without_secret_leakage() -> None:
    base_settings = load_validated_settings()
    rzp_settings = base_settings.model_copy(
        update={
            "RAZORPAY_ENABLED": True,
            "RAZORPAY_KEY_ID": "rzp_test_kirana123",
            "RAZORPAY_KEY_SECRET": SecretStr("rzp_secret_must_never_leak"),
            "RAZORPAY_WEBHOOK_SECRET": SecretStr("rzp_wh_secret_must_never_leak"),
        }
    )
    with _isolated_migrated_db() as (_, session_factory):
        store_a = _seed_store(
            session_factory, name_en="Kirana Config", phone_number="+919800030003"
        )
        _seed_user(
            session_factory,
            store_id=store_a.id,
            role="SHOPKEEPER",
            mobile_number="+919833300001",
            full_name="Keeper Config",
            pin="1111",
        )
        _, cust_a = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919833300002",
            full_name="Customer Config",
            pin="2222",
        )
        assert cust_a is not None
        prod_a = _seed_product(session_factory, store_id=store_a.id)

        client = _make_test_client(session_factory, rzp_settings)
        shop_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919833300001", pin="1111"
        )
        cust_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919833300002", pin="2222"
        )
        _, invoice_id = _create_reviewed_priced_invoice(
            client,
            store_a=store_a,
            cust_token=cust_token,
            shop_a_token=shop_token,
            prod_a=prod_a,
        )

        # Even if a customer tries to spoof query parameters, only JWT ownership applies
        resp = client.get(
            f"/api/v1/customer/invoices/{invoice_id}/payment-interface?customer_id={uuid.uuid4()}",
            headers={"Authorization": f"Bearer {cust_token}"},
        )
        assert resp.status_code == 200
        body_text = resp.text
        assert "rzp_secret_must_never_leak" not in body_text
        assert "rzp_wh_secret_must_never_leak" not in body_text
        data = resp.json()["data"]
        methods = {m["method_code"]: m for m in data["available_payment_methods"]}
        assert "CASH" in methods
        assert "RAZORPAY" in methods
        assert methods["RAZORPAY"]["is_online_execution_ready"] is False
