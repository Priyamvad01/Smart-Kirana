"""Automated integration tests for Phase 62 In-App Notification Center & Unread Count APIs."""

import uuid

from sqlalchemy import func, select

from app.core.config import load_validated_settings
from app.models import Notification
from app.services.walkin_pos import clear_walkin_idempotency_cache
from tests.test_shopkeeper_invoice_generation import (
    _isolated_migrated_db,
    _login_user,
    _make_test_client,
    _seed_product,
    _seed_store,
    _seed_user,
)
from tests.test_shopkeeper_invoice_share import _create_reviewed_priced_invoice


def test_phase62_customer_and_shopkeeper_notification_center_lifecycle() -> None:
    clear_walkin_idempotency_cache()
    test_settings = load_validated_settings()
    with _isolated_migrated_db() as (_, session_factory):
        store_a = _seed_store(
            session_factory, name_en="Store Alpha", phone_number="+919800062001"
        )
        store_b = _seed_store(
            session_factory, name_en="Store Beta", phone_number="+919800062002"
        )
        _seed_user(
            session_factory,
            store_id=store_a.id,
            role="SHOPKEEPER",
            mobile_number="+919862000001",
            full_name="Keeper A",
            pin="1234",
        )
        _seed_user(
            session_factory,
            store_id=store_b.id,
            role="SHOPKEEPER",
            mobile_number="+919862000002",
            full_name="Keeper B",
            pin="2345",
        )
        _, cust_a1 = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919862000003",
            full_name="Customer A1",
            pin="3456",
        )
        _, cust_a2 = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919862000004",
            full_name="Customer A2",
            pin="4567",
        )
        assert cust_a1 is not None and cust_a2 is not None
        prod_a = _seed_product(session_factory, store_id=store_a.id)

        client = _make_test_client(session_factory, test_settings)
        shop_a_tok = _login_user(
            client, store_id=store_a.id, mobile_number="+919862000001", pin="1234"
        )
        shop_b_tok = _login_user(
            client, store_id=store_b.id, mobile_number="+919862000002", pin="2345"
        )
        cust_a1_tok = _login_user(
            client, store_id=store_a.id, mobile_number="+919862000003", pin="3456"
        )
        cust_a2_tok = _login_user(
            client, store_id=store_a.id, mobile_number="+919862000004", pin="4567"
        )

        # 1. Unauthorized checks
        assert client.get("/api/v1/customer/notifications").status_code == 401
        assert client.get("/api/v1/customer/notifications/unread-count").status_code == 401
        assert client.get("/api/v1/shopkeeper/notifications/unread-count").status_code == 401
        assert client.get("/api/v1/notifications").status_code == 401

        # 2. Generate order -> invoice -> 2 verified cash payments for Customer A1
        # (Creates: 1 NEW_ORDER for Keeper A; 1 INVOICE_GENERATED + 2 PAYMENT_RECORDED for Customer A1)
        _, inv1_id = _create_reviewed_priced_invoice(
            client,
            store_a=store_a,
            cust_token=cust_a1_tok,
            shop_a_token=shop_a_tok,
            prod_a=prod_a,
        )
        assert (
            client.post(
                f"/api/v1/shopkeeper/invoices/{inv1_id}/payments/cash",
                headers={"Authorization": f"Bearer {shop_a_tok}"},
                json={"amount": "50.00", "notes": "First part"},
            ).status_code
            == 201
        )
        assert (
            client.post(
                f"/api/v1/shopkeeper/invoices/{inv1_id}/payments/cash",
                headers={"Authorization": f"Bearer {shop_a_tok}"},
                json={"amount": "75.50", "notes": "Final part"},
            ).status_code
            == 201
        )

        # Also create 1 walk-in registered invoice for Customer A2 (so A2 has isolated notifications)
        assert (
            client.post(
                "/api/v1/shopkeeper/walkin/invoices",
                headers={"Authorization": f"Bearer {shop_a_tok}"},
                json={
                    "customer_mode": "REGISTERED",
                    "customer_id": str(cust_a2.id),
                    "items": [
                        {
                            "item_type": "WALKIN_ADHOC",
                            "description_en": "A2 Bread",
                            "fulfilled_qty": "1.000",
                            "unit_label": "pack",
                            "line_amount": "40.00",
                        }
                    ],
                    "initial_payment": {"mode": "NONE"},
                },
            ).status_code
            == 201
        )

        # Anonymous walk-in Cash invoice MUST NOT create any notifications
        assert (
            client.post(
                "/api/v1/shopkeeper/walkin/invoices",
                headers={"Authorization": f"Bearer {shop_a_tok}"},
                json={
                    "customer_mode": "ANONYMOUS_WALKIN",
                    "items": [
                        {
                            "item_type": "WALKIN_ADHOC",
                            "description_en": "Cash Soda",
                            "fulfilled_qty": "1.000",
                            "unit_label": "bottle",
                            "line_amount": "20.00",
                        }
                    ],
                    "initial_payment": {"mode": "CASH", "cash_amount": "20.00"},
                },
            ).status_code
            == 201
        )

        # 3. Verify unread counts cleanly
        c1_unread = client.get(
            "/api/v1/customer/notifications/unread-count",
            headers={"Authorization": f"Bearer {cust_a1_tok}"},
        )
        assert c1_unread.status_code == 200
        assert c1_unread.json()["data"]["unread_count"] == 3

        c2_unread = client.get(
            "/api/v1/customer/notifications/unread-count",
            headers={"Authorization": f"Bearer {cust_a2_tok}"},
        )
        assert c2_unread.status_code == 200
        assert c2_unread.json()["data"]["unread_count"] == 1

        shop_a_unread = client.get(
            "/api/v1/shopkeeper/notifications/unread-count",
            headers={"Authorization": f"Bearer {shop_a_tok}"},
        )
        assert shop_a_unread.status_code == 200
        assert shop_a_unread.json()["data"]["unread_count"] == 1

        shop_b_unread = client.get(
            "/api/v1/shopkeeper/notifications/unread-count",
            headers={"Authorization": f"Bearer {shop_b_tok}"},
        )
        assert shop_b_unread.status_code == 200
        assert shop_b_unread.json()["data"]["unread_count"] == 0

        # 4. Customer pagination (page_size=2 -> 2 pages: [2, 1], newest-first)
        p1 = client.get(
            "/api/v1/customer/notifications?page=1&page_size=2",
            headers={"Authorization": f"Bearer {cust_a1_tok}"},
        )
        assert p1.status_code == 200
        p1_body = p1.json()
        assert len(p1_body["data"]["notifications"]) == 2
        assert p1_body["data"]["unread_count"] == 3
        assert p1_body["meta"]["total_items"] == 3
        assert p1_body["meta"]["has_next"] is True
        # First notification (newest) is PAYMENT_RECORDED with resolved invoice_id & invoice_number
        first_notif = p1_body["data"]["notifications"][0]
        assert first_notif["notification_type"] == "PAYMENT_RECORDED"
        assert first_notif["invoice_id"] == inv1_id
        assert first_notif["invoice_number"] is not None

        p2 = client.get(
            "/api/v1/customer/notifications?page=2&page_size=2",
            headers={"Authorization": f"Bearer {cust_a1_tok}"},
        )
        assert p2.status_code == 200
        p2_items = p2.json()["data"]["notifications"]
        assert len(p2_items) == 1
        assert p2_items[0]["notification_type"] == "INVOICE_GENERATED"
        assert p2.json()["meta"]["has_next"] is False

        # Invalid pagination rejected (422)
        assert (
            client.get(
                "/api/v1/customer/notifications?page=0",
                headers={"Authorization": f"Bearer {cust_a1_tok}"},
            ).status_code
            == 422
        )

        # 5. Mark individual notification as read (idempotent) + cross-customer & cross-store IDOR guard
        target_notif_id = first_notif["notification_id"]
        assert (
            client.post(
                f"/api/v1/customer/notifications/{target_notif_id}/read",
                headers={"Authorization": f"Bearer {cust_a2_tok}"},
            ).status_code
            == 403
        )
        assert (
            client.post(
                f"/api/v1/notifications/{target_notif_id}/read",
                headers={"Authorization": f"Bearer {shop_b_tok}"},
            ).status_code
            == 403
        )
        assert (
            client.post(
                f"/api/v1/customer/notifications/{uuid.uuid4()}/read",
                headers={"Authorization": f"Bearer {cust_a1_tok}"},
            ).status_code
            == 404
        )
        assert (
            client.post(
                "/api/v1/customer/notifications/not-a-uuid/read",
                headers={"Authorization": f"Bearer {cust_a1_tok}"},
            ).status_code
            == 422
        )

        mark1 = client.post(
            f"/api/v1/customer/notifications/{target_notif_id}/read",
            headers={"Authorization": f"Bearer {cust_a1_tok}"},
        )
        assert mark1.status_code == 200
        assert mark1.json()["data"]["is_read"] is True
        assert mark1.json()["data"]["unread_count"] == 2

        # Repeated read call is idempotent
        mark1_repeat = client.post(
            f"/api/v1/customer/notifications/{target_notif_id}/read",
            headers={"Authorization": f"Bearer {cust_a1_tok}"},
        )
        assert mark1_repeat.status_code == 200
        assert mark1_repeat.json()["data"]["unread_count"] == 2

        # 6. Read/unread filtering via unified /api/v1/notifications & /customer/notifications
        read_only = client.get(
            "/api/v1/notifications?read_status=READ",
            headers={"Authorization": f"Bearer {cust_a1_tok}"},
        )
        assert read_only.status_code == 200
        assert len(read_only.json()["data"]["notifications"]) == 1
        assert read_only.json()["data"]["notifications"][0]["notification_id"] == target_notif_id

        unread_only = client.get(
            "/api/v1/customer/notifications?read_status=UNREAD",
            headers={"Authorization": f"Bearer {cust_a1_tok}"},
        )
        assert unread_only.status_code == 200
        assert len(unread_only.json()["data"]["notifications"]) == 2

        # 7. Role RBAC separation: Customer blocked from /shopkeeper/notifications, Shopkeeper blocked from /customer/notifications
        assert (
            client.get(
                "/api/v1/shopkeeper/notifications",
                headers={"Authorization": f"Bearer {cust_a1_tok}"},
            ).status_code
            == 403
        )
        assert (
            client.get(
                "/api/v1/customer/notifications",
                headers={"Authorization": f"Bearer {shop_a_tok}"},
            ).status_code
            == 403
        )

        # 8. Mark all notifications as read for Customer A1 leaves Customer A2 & Keeper A untouched
        mark_all_c1 = client.post(
            "/api/v1/customer/notifications/read-all",
            headers={"Authorization": f"Bearer {cust_a1_tok}"},
        )
        assert mark_all_c1.status_code == 200
        assert mark_all_c1.json()["data"]["marked_count"] == 2
        assert mark_all_c1.json()["data"]["unread_count"] == 0

        assert (
            client.get(
                "/api/v1/customer/notifications/unread-count",
                headers={"Authorization": f"Bearer {cust_a2_tok}"},
            ).json()["data"]["unread_count"]
            == 1
        )
        assert (
            client.get(
                "/api/v1/shopkeeper/notifications/unread-count",
                headers={"Authorization": f"Bearer {shop_a_tok}"},
            ).json()["data"]["unread_count"]
            == 1
        )

        with session_factory() as db:
            # Verify anonymous walk-in created zero notifications (total rows = 1 NEW_ORDER + 3 A1 + 1 A2 = 5)
            assert int(db.scalar(select(func.count(Notification.id))) or 0) == 5
