"""Automated integration tests for Phase 49 Invoice Sharing & Store Context."""

from decimal import Decimal
import uuid

from sqlalchemy import select

from app.core.config import load_validated_settings
from app.models import (
    Invoice,
    InvoiceItem,
    Payment,
    UdhaarLedgerEntry,
    WhatsappShareLog,
)
from tests.test_shopkeeper_invoice_generation import (
    _isolated_migrated_db,
    _login_user,
    _make_test_client,
    _seed_product,
    _seed_store,
    _seed_user,
)


def _create_reviewed_priced_invoice(
    client,
    *,
    store_a,
    cust_token: str,
    shop_a_token: str,
    prod_a,
) -> tuple[str, str]:
    order_resp = client.post(
        "/api/v1/customer/orders",
        headers={
            "Authorization": f"Bearer {cust_token}",
            "Idempotency-Key": "phase49-order-1",
        },
        json={
            "store_id": str(store_a.id),
            "items": [
                {
                    "item_type": "CATALOG",
                    "product_id": str(prod_a.id),
                    "requested_qty": 2,
                    "requested_unit": "kg",
                },
                {
                    "item_type": "CUSTOM_REQUEST",
                    "custom_product_name": "धनिया पत्ती <Fresh>",
                    "requested_qty": 1,
                    "requested_unit": "bundle",
                },
            ],
        },
    )
    assert order_resp.status_code == 201, order_resp.text
    order_id = order_resp.json()["data"]["order_id"]

    detail_resp = client.get(
        f"/api/v1/shopkeeper/orders/{order_id}",
        headers={"Authorization": f"Bearer {shop_a_token}"},
    )
    assert detail_resp.status_code == 200, detail_resp.text
    items = detail_resp.json()["data"]["items"]

    rev_resp = client.patch(
        f"/api/v1/shopkeeper/orders/{order_id}/review",
        headers={"Authorization": f"Bearer {shop_a_token}"},
        json={
            "items": [
                {
                    "order_item_id": item["order_item_id"],
                    "is_available": True,
                    "fulfilled_qty": "2" if item["item_type"] == "CATALOG" else "1",
                    "fulfilled_unit": "kg" if item["item_type"] == "CATALOG" else "bundle",
                }
                for item in items
            ]
        },
    )
    assert rev_resp.status_code == 200, rev_resp.text

    price_resp = client.patch(
        f"/api/v1/shopkeeper/orders/{order_id}/manual-prices",
        headers={"Authorization": f"Bearer {shop_a_token}"},
        json={
            "items": [
                {
                    "order_item_id": items[0]["order_item_id"],
                    "manual_line_amount": "110.00",
                },
                {
                    "order_item_id": items[1]["order_item_id"],
                    "manual_line_amount": "15.50",
                },
            ]
        },
    )
    assert price_resp.status_code == 200, price_resp.text

    inv_resp = client.post(
        f"/api/v1/shopkeeper/orders/{order_id}/invoice",
        headers={"Authorization": f"Bearer {shop_a_token}"},
    )
    assert inv_resp.status_code == 201, inv_resp.text
    return order_id, inv_resp.json()["data"]["invoice_id"]


def test_phase49_invoice_store_context_and_share_attempt_logging() -> None:
    test_settings = load_validated_settings()
    with _isolated_migrated_db() as (_, session_factory):
        store_a = _seed_store(
            session_factory, name_en="Smart Kirana A", phone_number="+919800001001"
        )
        store_b = _seed_store(
            session_factory, name_en="Smart Kirana B", phone_number="+919800002002"
        )
        shop_a_user, _ = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="SHOPKEEPER",
            mobile_number="+919811110001",
            full_name="Shopkeeper A",
            pin="1234",
        )
        _seed_user(
            session_factory,
            store_id=store_b.id,
            role="SHOPKEEPER",
            mobile_number="+919822220002",
            full_name="Shopkeeper B",
            pin="2345",
        )
        _, cust_a = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919833330003",
            full_name="Asha Devi",
            pin="3456",
        )
        assert cust_a is not None
        prod_a = _seed_product(
            session_factory, store_id=store_a.id, reference_price=Decimal("60.00")
        )

        client = _make_test_client(session_factory, test_settings)
        shop_a_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919811110001", pin="1234"
        )
        shop_b_token = _login_user(
            client, store_id=store_b.id, mobile_number="+919822220002", pin="2345"
        )
        cust_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919833330003", pin="3456"
        )

        order_id, invoice_id = _create_reviewed_priced_invoice(
            client,
            store_a=store_a,
            cust_token=cust_token,
            shop_a_token=shop_a_token,
            prod_a=prod_a,
        )

        # GET invoice exposes truthful Store metadata alongside immutable snapshot.
        get_inv = client.get(
            f"/api/v1/shopkeeper/orders/{order_id}/invoice",
            headers={"Authorization": f"Bearer {shop_a_token}"},
        )
        assert get_inv.status_code == 200, get_inv.text
        inv_data = get_inv.json()["data"]
        assert inv_data["invoice_id"] == invoice_id
        assert inv_data["original_total"] == "125.50"
        assert inv_data["store"] == {
            "store_id": str(store_a.id),
            "name_en": "Smart Kirana A",
            "name_hi": "स्मार्ट किराना",
            "phone_number": "+919800001001",
            "address_line": "Market Road",
            "opening_hours": "07:00 AM - 09:00 PM",
        }

        # Truthful share outcomes are accepted and stored in whatsapp_share_logs.
        for outcome in ("SHARE_SHEET_OPENED", "CANCELLED", "UNAVAILABLE", "SHARE_FAILED"):
            log_resp = client.post(
                f"/api/v1/shopkeeper/invoices/{invoice_id}/share-logs",
                headers={"Authorization": f"Bearer {shop_a_token}"},
                json={"channel": "ANDROID_SHARE", "share_outcome": outcome},
            )
            assert log_resp.status_code == 201, log_resp.text
            log_data = log_resp.json()["data"]
            assert log_data["store_id"] == str(store_a.id)
            assert log_data["invoice_id"] == invoice_id
            assert log_data["channel"] == "ANDROID_SHARE"
            assert log_data["share_outcome"] == outcome
            assert log_data["shared_by_user_id"] == str(shop_a_user.id)

        with session_factory() as db:
            logs = list(
                db.scalars(
                    select(WhatsappShareLog)
                    .where(WhatsappShareLog.invoice_id == uuid.UUID(invoice_id))
                    .order_by(WhatsappShareLog.created_at.asc())
                )
            )
            assert len(logs) == 4
            assert [row.delivery_status for row in logs] == [
                "SHARE_SHEET_OPENED",
                "CANCELLED",
                "UNAVAILABLE",
                "SHARE_FAILED",
            ]
            # Avoid storing unnecessary/unverified recipient_mobile on Android Share Sheet logs.
            assert all(row.recipient_mobile is None for row in logs)
            assert all(row.store_id == store_a.id for row in logs)
            assert all(row.shared_by_user_id == shop_a_user.id for row in logs)

            # Invoice snapshot, payments, and Udhaar remain untouched.
            inv_row = db.scalar(
                select(Invoice).where(Invoice.id == uuid.UUID(invoice_id))
            )
            assert inv_row is not None
            assert inv_row.original_total == Decimal("125.50")
            assert (
                len(
                    list(
                        db.scalars(
                            select(InvoiceItem).where(
                                InvoiceItem.invoice_id == uuid.UUID(invoice_id)
                            )
                        )
                    )
                )
                == 2
            )
            assert db.scalar(select(Payment)) is None
            udhaar_rows = list(db.scalars(select(UdhaarLedgerEntry)))
            assert len(udhaar_rows) == 1
            assert udhaar_rows[0].entry_type == "INVOICE_DEBIT"


def test_phase49_share_logging_security_and_validation() -> None:
    test_settings = load_validated_settings()
    with _isolated_migrated_db() as (_, session_factory):
        store_a = _seed_store(
            session_factory, name_en="Store Alpha", phone_number="+919800003003"
        )
        store_b = _seed_store(
            session_factory, name_en="Store Beta", phone_number="+919800004004"
        )
        _seed_user(
            session_factory,
            store_id=store_a.id,
            role="SHOPKEEPER",
            mobile_number="+919844440001",
            full_name="Keeper Alpha",
            pin="1111",
        )
        _seed_user(
            session_factory,
            store_id=store_b.id,
            role="SHOPKEEPER",
            mobile_number="+919855550002",
            full_name="Keeper Beta",
            pin="2222",
        )
        _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919866660003",
            full_name="Cust Alpha",
            pin="3333",
        )
        prod_a = _seed_product(session_factory, store_id=store_a.id)

        client = _make_test_client(session_factory, test_settings)
        shop_a_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919844440001", pin="1111"
        )
        shop_b_token = _login_user(
            client, store_id=store_b.id, mobile_number="+919855550002", pin="2222"
        )
        cust_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919866660003", pin="3333"
        )

        _, invoice_id = _create_reviewed_priced_invoice(
            client,
            store_a=store_a,
            cust_token=cust_token,
            shop_a_token=shop_a_token,
            prod_a=prod_a,
        )

        # Unauthenticated -> 401
        assert (
            client.post(
                f"/api/v1/shopkeeper/invoices/{invoice_id}/share-logs",
                json={"channel": "ANDROID_SHARE", "share_outcome": "SHARE_SHEET_OPENED"},
            ).status_code
            == 401
        )
        # Customer role -> 403
        assert (
            client.post(
                f"/api/v1/shopkeeper/invoices/{invoice_id}/share-logs",
                headers={"Authorization": f"Bearer {cust_token}"},
                json={"channel": "ANDROID_SHARE", "share_outcome": "SHARE_SHEET_OPENED"},
            ).status_code
            == 403
        )
        # Cross-store shopkeeper -> 404 without data leakage
        cross_resp = client.post(
            f"/api/v1/shopkeeper/invoices/{invoice_id}/share-logs",
            headers={"Authorization": f"Bearer {shop_b_token}"},
            json={"channel": "ANDROID_SHARE", "share_outcome": "SHARE_SHEET_OPENED"},
        )
        assert cross_resp.status_code == 404
        assert cross_resp.json()["error"]["code"] == "INVOICE_NOT_FOUND"

        # Missing invoice -> 404
        missing_resp = client.post(
            f"/api/v1/shopkeeper/invoices/{uuid.uuid4()}/share-logs",
            headers={"Authorization": f"Bearer {shop_a_token}"},
            json={"channel": "ANDROID_SHARE", "share_outcome": "SHARE_SHEET_OPENED"},
        )
        assert missing_resp.status_code == 404

        # Assumed WhatsApp delivery statuses, CLOUD_API, and spoofed fields -> 422
        for bad_payload in (
            {"channel": "ANDROID_SHARE", "share_outcome": "DELIVERED"},
            {"channel": "ANDROID_SHARE", "share_outcome": "READ"},
            {"channel": "ANDROID_SHARE", "share_outcome": "SENT"},
            {"channel": "CLOUD_API", "share_outcome": "SHARE_SHEET_OPENED"},
            {
                "channel": "ANDROID_SHARE",
                "share_outcome": "SHARE_SHEET_OPENED",
                "recipient_mobile": "+919866660003",
            },
            {
                "channel": "ANDROID_SHARE",
                "share_outcome": "SHARE_SHEET_OPENED",
                "store_id": str(store_b.id),
            },
        ):
            bad_resp = client.post(
                f"/api/v1/shopkeeper/invoices/{invoice_id}/share-logs",
                headers={"Authorization": f"Bearer {shop_a_token}"},
                json=bad_payload,
            )
            assert bad_resp.status_code == 422, bad_payload
