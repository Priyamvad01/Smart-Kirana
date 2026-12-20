# Smart Kirana — WhatsApp Business Cloud API Setup Guide

> **Phase:** Phase 63 — WhatsApp Notification Integration
> **Scope Boundary:** Automated WhatsApp Business Cloud API notifications supplement Phase 61 FCM Push & Phase 62 In-App Notification Centers without modifying Phase 49 Android Share Sheet invoice PDF/text sharing.
> **Backend Stack:** Python FastAPI + `httpx2` + PostgreSQL 19 + Alembic (`a94c2f3e8d10`)

---

## 1. Security & Privacy Rules (Mandatory)

- **NEVER commit** `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, `.env`, or any Meta Business credentials to GitHub.
- All credentials live exclusively in `backend/.env` or runtime secret managers (`SecretStr` in `app/core/config.py`).
- Access tokens are never stored in PostgreSQL, never included in HTTP responses, and automatically redacted from logs and error messages via `SecretRedactingFilter` / `redact_sensitive_text`.
- Recipient mobile numbers are normalized to E.164 (`normalize_mobile_number`), masked in all diagnostic logs (`mask_mobile_number`, e.g., `+91******3210`), and never sent to anonymous Walk-in Cash Customers.
- Outbound business templates strictly exclude PINs, OTPs, passwords, authentication tokens, and internal database identifiers.

---

## 2. Architecture Overview

1. **Unified Event Creation (`backend/app/services/notifications.py`):**
   - Business events (`NEW_ORDER`, `INVOICE_GENERATED`, `PAYMENT_RECORDED`) persist **one** `Notification`, **one** FCM `NotificationOutbox` row, and **one** `WhatsappNotificationDelivery` tracking row inside the originating DB transaction (with `notification_id` unique constraint guaranteeing zero duplicate sends).
   - `PAYMENT_RECORDED` is queued **strictly after** Cash or UPI payment verification (`verification_status == 'VERIFIED'`). Pending/rejected UPI claims and anonymous Walk-in Cash transactions never trigger WhatsApp notifications.
2. **Explicit User Consent (`users.whatsapp_notifications_enabled`):**
   - Defaults to `false` for all users (possessing a mobile number does not auto-enable WhatsApp messages).
   - Customers and Shopkeepers opt in or opt out explicitly through `PATCH /api/v1/customer/profile` or `PATCH /api/v1/shopkeeper/profile` (`whatsapp_notifications_enabled`).
   - Opted-out recipients cleanly record `SKIPPED` (`CONSENT_NOT_GRANTED`) in `whatsapp_notification_deliveries`, keeping in-app notification history & FCM independent.
3. **Asynchronous Post-Commit Delivery (`backend/app/services/whatsapp_outbox.py`):**
   - `trigger_whatsapp_outbox_dispatch_async` and `WhatsappOutboxBackgroundWorker` claim due rows using `SELECT ... FOR UPDATE SKIP LOCKED` strictly after transaction commit, preventing blocking of order creation, invoicing, or payment endpoints.
4. **Delivery State Lifecycle:**
   - `PENDING` -> `PROCESSING` -> `ACCEPTED` (provider accepted API call and returned `provider_message_id` `wamid.*`) -> `DELIVERED` (via verified Meta webhook) -> `READ` (via verified Meta webhook)
   - Retryable failures (`TRANSIENT_NETWORK`, `TRANSIENT_TIMEOUT`, `RATE_LIMITED` / `Retry-After`, `PROVIDER_UNAVAILABLE`) -> `FAILED_RETRYABLE` with bounded exponential backoff up to `WHATSAPP_MAX_RETRY_COUNT`
   - Non-retryable or exhausted failures (`INVALID_RECIPIENT`, `TEMPLATE_UNAPPROVED`, `INVALID_CREDENTIALS`, `INVALID_CONFIGURATION`) -> `FAILED_PERMANENT`
   - Disabled channel or absent opt-in / walk-in -> `SKIPPED`
   - **Important:** `ACCEPTED` from Meta `messages` API is never marked `DELIVERED` until an authentic Meta webhook `delivered` callback confirms it.

---

## 3. Environment Variables (`backend/.env.example`)

Configure using placeholders locally (mock mode) or genuine Meta credentials in staging/production:

```env
WHATSAPP_ENABLED=true
WHATSAPP_PROVIDER=auto            # auto | mock | meta
WHATSAPP_CLOUD_API_ENABLED=false  # true enables official Meta Graph API when provider is auto/meta
WHATSAPP_BUSINESS_API_URL=https://graph.facebook.com
WHATSAPP_BUSINESS_ACCOUNT_ID=
WHATSAPP_PHONE_NUMBER_ID=
WHATSAPP_GRAPH_API_VERSION=v21.0
WHATSAPP_ACCESS_TOKEN=
WHATSAPP_WEBHOOK_VERIFY_TOKEN=
WHATSAPP_APP_SECRET=
WHATSAPP_API_TIMEOUT_SECONDS=10.0
WHATSAPP_WORKER_ENABLED=true
WHATSAPP_OUTBOX_POLL_INTERVAL_SECONDS=5.0
WHATSAPP_MAX_RETRY_COUNT=5
WHATSAPP_BASE_RETRY_DELAY_SECONDS=30
WHATSAPP_APPROVED_TEMPLATES=
```

---

## 4. Required Meta Business Manager Templates

Create and obtain **Meta approval** for all three Utility templates in **English (`en`)** and **Hindi (`hi`)** inside WhatsApp Business Manager **before** enabling `WHATSAPP_CLOUD_API_ENABLED=true` in production, then list the approved names in `WHATSAPP_APPROVED_TEMPLATES`:

| Event Type | Template Name | Recipient Role | Ordered Variables | Suggested Body (EN / HI) |
|---|---|---|---|---|
| `NEW_ORDER` | `smart_kirana_new_order_v1` | `SHOPKEEPER` | `{{1}}` Store Name, `{{2}}` Order Number, `{{3}}` Item Count | EN: `New customer order {{2}} ({{3}} item(s)) received at {{1}}. Open Smart Kirana to review.`<br>HI: `{{1}} पर {{3}} आइटम वाला नया ग्राहक ऑर्डर {{2}} प्राप्त हुआ है। समीक्षा के लिए स्मार्ट किराना ऐप खोलें।` |
| `INVOICE_GENERATED` | `smart_kirana_invoice_ready_v1` | `CUSTOMER` | `{{1}}` Store Name, `{{2}}` Invoice Number, `{{3}}` Invoice Amount (`INR X.XX`) | EN: `Your invoice {{2}} for {{3}} is ready from {{1}}. Open Smart Kirana to view details.`<br>HI: `{{1}} से आपका इनवॉइस {{2}} ({{3}}) तैयार है। विवरण देखने के लिए स्मार्ट किराना ऐप खोलें।` |
| `PAYMENT_RECORDED` | `smart_kirana_payment_confirmed_v1` | `CUSTOMER` | `{{1}}` Store Name, `{{2}}` Amount (`INR X.XX`), `{{3}}` Invoice Number, `{{4}}` Payment Mode | EN: `Payment of {{2}} ({{4}}) for invoice {{3}} at {{1}} is confirmed.`<br>HI: `{{1}} के इनवॉइस {{3}} के लिए {{2}} ({{4}}) का भुगतान सफलतापूर्वक दर्ज किया गया है।` |

**Fail-safe behavior:** If `WHATSAPP_PROVIDER=meta` (or `WHATSAPP_CLOUD_API_ENABLED=true`) runs without listing a template in `WHATSAPP_APPROVED_TEMPLATES`, `MetaWhatsappCloudApiSender` fails explicitly with `TEMPLATE_UNAPPROVED` (`PERMANENT_FAILURE`) instead of pretending the message was delivered.

---

## 5. Meta Webhook Configuration

1. Expose your public HTTPS endpoint to Meta App Dashboard -> WhatsApp -> Configuration -> **Webhook**:
   - **Callback URL:** `https://<your-api-domain>/api/v1/webhooks/whatsapp`
   - **Verify Token:** Same secret value stored in `WHATSAPP_WEBHOOK_VERIFY_TOKEN`
   - **Subscribed Field:** `messages`
2. Configure `WHATSAPP_APP_SECRET` (your Meta App Secret) in `backend/.env` so `POST /api/v1/webhooks/whatsapp` enforces constant-time `X-Hub-Signature-256` HMAC-SHA256 validation on every callback payload.
3. Duplicate, out-of-order, and unknown-`wamid` callbacks are handled idempotently and **never** alter invoices, payments, orders, or Udhaar ledger balances.

---

## 6. Local Mock Testing & Production Readiness Notice

- **Local Development:** Leave `WHATSAPP_CLOUD_API_ENABLED=false` and `WHATSAPP_PROVIDER=auto` (or `mock`). `MockWhatsappSender` accepts opted-in business notifications asynchronously and assigns synthetic `wamid.mock.*` IDs clearly flagged `simulated_only=true` (`last_error_category='MOCK_ACCEPTED'`) without claiming real Meta delivery.
- **Production Status & Known Limitations:** Real WhatsApp Business Cloud API delivery and live Meta webhook verification remain **unverified against Meta servers** until production credentials (`WHATSAPP_BUSINESS_ACCOUNT_ID`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`), HTTPS webhook hosting, and Meta-approved bilingual templates are provisioned in Phase 70.
