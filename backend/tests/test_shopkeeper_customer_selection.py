"""Comprehensive Phase 57 backend tests for Shopkeeper Existing Customer Search & Selection."""

import uuid

from sqlalchemy import func, select

from app.core.config import load_validated_settings
from app.models import Customer, Invoice, Payment, UdhaarLedgerEntry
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


def test_shopkeeper_customer_search_normalization_balances_isolation_and_rbac() -> None:
    """Verify search normalization, Udhaar balances, walk-in/inactive exclusion, RBAC, and store isolation."""
    clear_order_idempotency_cache()
    test_settings = load_validated_settings()
    with _isolated_migrated_db() as (_, factory):
        store_a = _seed_store(factory, name_en="Kirana Alpha", phone_number="+919800000001")
        store_b = _seed_store(factory, name_en="Kirana Beta", phone_number="+919800000002")

        _seed_user(
            factory,
            store_id=store_a.id,
            role="SHOPKEEPER",
            mobile_number="+919800000011",
            full_name="Owner A",
            pin="1234",
        )
        _seed_user(
            factory,
            store_id=store_b.id,
            role="SHOPKEEPER",
            mobile_number="+919800000022",
            full_name="Owner B",
            pin="1234",
        )

        _, cust_a1 = _seed_user(
            factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919811112222",
            full_name="Ramesh Verma",
            pin="1234",
        )
        _, cust_a2 = _seed_user(
            factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919833334444",
            full_name="सुनीता शर्मा",
            pin="1234",
        )
        _, cust_b1 = _seed_user(
            factory,
            store_id=store_b.id,
            role="CUSTOMER",
            mobile_number="+919899990000",
            full_name="Store B Customer",
            pin="1234",
        )
        assert cust_a1 is not None and cust_a2 is not None and cust_b1 is not None

        with factory() as db:
            pos_only_a = Customer(
                store_id=store_a.id,
                user_id=None,
                full_name="Anil Walkin Pos",
                mobile_number="+919855556666",
                is_walkin_cash_generic=False,
                is_active=True,
            )
            inactive_a = Customer(
                store_id=store_a.id,
                user_id=None,
                full_name="Inactive Customer",
                mobile_number="+919877778888",
                is_walkin_cash_generic=False,
                is_active=False,
            )
            db.add_all([pos_only_a, inactive_a])
            db.commit()
            db.refresh(pos_only_a)
            db.refresh(inactive_a)
            generic_walkin_a = db.scalar(
                select(Customer).where(
                    Customer.store_id == store_a.id,
                    Customer.is_walkin_cash_generic.is_(True),
                )
            )
            assert generic_walkin_a is not None

        prod_a = _seed_product(factory, store_id=store_a.id)

        client = _make_test_client(factory, test_settings)
        shop_a_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919800000011", pin="1234"
        )
        shop_b_token = _login_user(
            client, store_id=store_b.id, mobile_number="+919800000022", pin="1234"
        )
        cust_a_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919811112222", pin="1234"
        )

        # Create an invoice for cust_a1 (250.00 total) and pay 100.00 verified cash -> 150.00 due
        inv = _create_priced_invoice(
            client,
            store_id=store_a.id,
            cust_token=cust_a_token,
            shop_token=shop_a_token,
            product_id=prod_a.id,
            price="250.00",
            idem_prefix="p57-inv",
        )
        pay_resp = client.post(
            f"/api/v1/shopkeeper/invoices/{inv['invoice_id']}/payments/cash",
            headers={"Authorization": f"Bearer {shop_a_token}"},
            json={"amount": "100.00", "notes": "Partial cash"},
        )
        assert pay_resp.status_code == 201, pay_resp.text

        with factory() as db:
            before_customers = db.scalar(select(func.count()).select_from(Customer))
            before_invoices = db.scalar(select(func.count()).select_from(Invoice))
            before_payments = db.scalar(select(func.count()).select_from(Payment))
            before_ledger = db.scalar(select(func.count()).select_from(UdhaarLedgerEntry))

        # 1. RBAC checks: unauthenticated -> 401, customer role -> 403
        assert client.get("/api/v1/shopkeeper/customers").status_code == 401
        assert (
            client.get(
                "/api/v1/shopkeeper/customers",
                headers={"Authorization": f"Bearer {cust_a_token}"},
            ).status_code
            == 403
        )

        # 2. Paginated list returns active registered store A customers only (excludes generic & inactive & store B)
        list_resp = client.get(
            "/api/v1/shopkeeper/customers?page=1&page_size=2",
            headers={"Authorization": f"Bearer {shop_a_token}"},
        )
        assert list_resp.status_code == 200, list_resp.text
        body = list_resp.json()
        assert body["data"]["store_id"] == str(store_a.id)
        assert body["meta"]["total_items"] == 3
        assert body["meta"]["has_next"] is True
        returned_ids_p1 = {c["customer_id"] for c in body["data"]["customers"]}
        assert str(generic_walkin_a.id) not in returned_ids_p1
        assert str(inactive_a.id) not in returned_ids_p1
        assert str(cust_b1.id) not in returned_ids_p1

        page2_resp = client.get(
            "/api/v1/shopkeeper/customers?page=2&page_size=2",
            headers={"Authorization": f"Bearer {shop_a_token}"},
        )
        assert page2_resp.status_code == 200
        assert page2_resp.json()["meta"]["has_next"] is False
        assert len(page2_resp.json()["data"]["customers"]) == 1

        # 3. Mobile number normalization formats & zero sensitive auth exposure
        for raw_query in ("9811112222", "09811112222", "+91 98111 12222", "919811112222"):
            r = client.get(
                "/api/v1/shopkeeper/customers",
                params={"search": raw_query},
                headers={"Authorization": f"Bearer {shop_a_token}"},
            )
            assert r.status_code == 200, (raw_query, r.text)
            payload = r.json()["data"]
            assert payload["normalized_mobile"] == "+919811112222"
            assert len(payload["customers"]) == 1
            item = payload["customers"][0]
            assert item["customer_id"] == str(cust_a1.id)
            assert item["customer_name"] == "Ramesh Verma"
            assert item["mobile_number"] == "+919811112222"
            assert item["mobile_number_masked"] == "+91******2222"
            assert item["total_outstanding_udhaar"] == "150.00"
            assert item["outstanding_invoice_count"] == 1
            for forbidden_key in ("pin_hash", "user_id", "failed_pin_attempts", "pin_locked_until"):
                assert forbidden_key not in item

        # 4. Partial digits & name search (English + Hindi)
        partial_r = client.get(
            "/api/v1/shopkeeper/customers",
            params={"search": "5566"},
            headers={"Authorization": f"Bearer {shop_a_token}"},
        )
        assert partial_r.status_code == 200
        assert [c["customer_id"] for c in partial_r.json()["data"]["customers"]] == [
            str(pos_only_a.id)
        ]

        hindi_r = client.get(
            "/api/v1/shopkeeper/customers",
            params={"search": "सुनीता"},
            headers={"Authorization": f"Bearer {shop_a_token}"},
        )
        assert hindi_r.status_code == 200
        assert [c["customer_id"] for c in hindi_r.json()["data"]["customers"]] == [
            str(cust_a2.id)
        ]
        assert hindi_r.json()["data"]["customers"][0]["total_outstanding_udhaar"] == "0.00"

        # 5. Search input validation errors
        for invalid_q in ("a", "!@#", "1234567890", "98+76", "+"):
            bad_r = client.get(
                "/api/v1/shopkeeper/customers",
                params={"search": invalid_q},
                headers={"Authorization": f"Bearer {shop_a_token}"},
            )
            assert bad_r.status_code == 400, (invalid_q, bad_r.text)
            assert bad_r.json()["error"]["code"] == "INVALID_SEARCH_QUERY"

        # 6. Direct customer detail lookup + store/walkin/inactive isolation
        detail_ok = client.get(
            f"/api/v1/shopkeeper/customers/{cust_a1.id}",
            headers={"Authorization": f"Bearer {shop_a_token}"},
        )
        assert detail_ok.status_code == 200
        assert detail_ok.json()["data"]["total_outstanding_udhaar"] == "150.00"

        # Cross-store customer, generic walkin, inactive, and nonexistent return 404 without leakage
        for blocked_id in (cust_b1.id, generic_walkin_a.id, inactive_a.id, uuid.uuid4()):
            blocked = client.get(
                f"/api/v1/shopkeeper/customers/{blocked_id}",
                headers={"Authorization": f"Bearer {shop_a_token}"},
            )
            assert blocked.status_code == 404
            assert blocked.json()["error"]["code"] == "CUSTOMER_NOT_FOUND"

        # Store B shopkeeper sees only Store B customer
        store_b_res = client.get(
            "/api/v1/shopkeeper/customers",
            headers={"Authorization": f"Bearer {shop_b_token}"},
        )
        assert store_b_res.status_code == 200
        assert [c["customer_id"] for c in store_b_res.json()["data"]["customers"]] == [
            str(cust_b1.id)
        ]

        # 7. Searching/selecting created zero DB rows
        with factory() as db:
            assert db.scalar(select(func.count()).select_from(Customer)) == before_customers
            assert db.scalar(select(func.count()).select_from(Invoice)) == before_invoices
            assert db.scalar(select(func.count()).select_from(Payment)) == before_payments
            assert db.scalar(select(func.count()).select_from(UdhaarLedgerEntry)) == before_ledger
