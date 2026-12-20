# Smart Kirana — Firebase Cloud Messaging (FCM) Setup Guide

> **Phase:** Phase 61 — Firebase Cloud Messaging (FCM) Integration
> **Android Application Package:** `com.smartkirana.app`
> **Expo SDK:** `58.0.0` (`expo-notifications ~58.1.12`)
> **Backend Integration:** Direct FCM HTTP v1 API via pure-Python `rsa` + `pyasn1` + `httpx2` (Windows Smart App Control compatible)

---

## 1. Security Rules (Mandatory)

- **NEVER commit** `google-services.json`, `*firebase-adminsdk*.json`, `*service-account*.json`, `.env`, or any private key to GitHub.
- Verify [.gitignore](./.gitignore) excludes `google-services.json`, `*firebase-adminsdk*.json`, `*service-account*.json`, `*.pem`, `*.key`, `secrets/`, `.env`, and `.env.*` (only `.env.example` is tracked).
- **NEVER log** complete FCM device tokens, service-account private keys, or OAuth2 access tokens.
- Keep `FCM_ENABLED=false` in local development unless testing with a real Firebase project and an Android Development Build.

---

## 2. Firebase Project & Android App Setup

1. Open the [Firebase Console](https://console.firebase.google.com/) and create (or select) your Smart Kirana Firebase project.
2. Add an **Android app** with exact package name:
   `com.smartkirana.app`
3. Download **`google-services.json`** from Firebase Console.
4. Place `google-services.json` locally at:
   `mobile/google-services.json` *(Git-ignored — never commit this file)*.
5. How [mobile/app.config.js](./mobile/app.config.js) loads it:
   - [mobile/app.json](./mobile/app.json) includes the `"expo-notifications"` plugin.
   - `mobile/app.config.js` dynamically attaches `android.googleServicesFile = "./google-services.json"` **only when `mobile/google-services.json` exists locally**, allowing local development, TypeScript checks, and offline bundle exports to work cleanly without Firebase secrets.

---

## 3. Why an Android Development Build Is Required (Expo Go Limitation)

- Remote Android push notifications via direct FCM and custom `google-services.json` **do not run inside standard Expo Go** on Expo SDK 53–58.
- To test **live end-to-end FCM delivery** on an Android device or emulator:
  1. Ensure `mobile/google-services.json` is present locally.
  2. Build an **Android Development Build** (`npx expo prebuild --platform android` + `npx expo run:android`, or `eas build --profile development --platform android`).
  3. Install and launch the development build on an Android device/emulator with Google Play Services.
- In Expo Go or environments without `google-services.json`, the mobile app degrades gracefully (`firebase_unconfigured` status) without crashing.

---

## 4. Backend Service-Account Setup & Environment Variables

1. In Firebase Console -> **Project Settings** -> **Service Accounts**, click **Generate new private key** to download the Firebase service-account JSON file.
2. Store the file securely outside Git (for example `backend/secrets/firebase-service-account.json` or via environment secret manager).
3. Configure `backend/.env` (see [backend/.env.example](./backend/.env.example)):

```env
# Set to true only when valid Firebase credentials are configured
FCM_ENABLED=false
FCM_PROJECT_ID=your-firebase-project-id
# Provide EITHER FCM_CREDENTIALS_FILE OR FCM_CREDENTIALS_JSON (never both in Git)
FCM_CREDENTIALS_FILE=
FCM_CREDENTIALS_JSON=

# Transactional Outbox Delivery & Retry Tuning
FCM_WORKER_ENABLED=true
FCM_OUTBOX_POLL_INTERVAL_SECONDS=5.0
FCM_MAX_RETRY_COUNT=5
FCM_BASE_RETRY_DELAY_SECONDS=30
```

- When `FCM_ENABLED=false`, `GoogleFcmHttpV1Sender` uses the **explicit local Mock provider** (`delivery_mode="mock"`, `last_error="MOCK_DELIVERED"`), logging only masked token suffixes and never claiming real push delivery.
- When `FCM_ENABLED=true`, `GoogleFcmHttpV1Sender` signs a Google OAuth2 RS256 assertion using pure-Python `rsa` + `pyasn1` (avoiding unsigned compiled `.pyd` binaries under Windows Smart App Control and avoiding `httpx` conflicts with `httpx2`) and sends via FCM HTTP v1 (`https://fcm.googleapis.com/v1/projects/{project_id}/messages:send`).

---

## 5. Device Token API & Lifecycle

Authenticated endpoints (`require_roles("CUSTOMER", "SHOPKEEPER")`, strict `store_id` & `user_id` isolation, never returning raw tokens):

- `POST /api/v1/notifications/device-tokens` — Registers or refreshes `fcm_token` (`previous_fcm_token` deactivated atomically on token rotation; prevents another active user from hijacking a token with `409 FCM_TOKEN_OWNED_BY_OTHER_USER`).
- `POST /api/v1/notifications/device-tokens/unregister` & `DELETE /api/v1/notifications/device-tokens` — Deactivates a token on logout or opt-out (`403 FCM_TOKEN_FORBIDDEN` cross-user, `404 FCM_TOKEN_NOT_FOUND` cross-store).

---

## 6. Approved Notification Events & Outbox Reliability

| Event | Trigger | Recipient | Walk-in / Status Rules | Tap Target |
|---|---|---|---|---|
| `NEW_ORDER` | `create_customer_order` (`orders.py`) | Store `SHOPKEEPER` | Scoped strictly to `order.store_id` | `ShopkeeperOrderDetails` |
| `INVOICE_GENERATED` | `generate_shopkeeper_order_invoice` (`orders.py`) & `create_walkin_invoice` (`walkin_pos.py`) | Registered `CUSTOMER` | Excluded for generic Walk-in Cash Customer (`is_walkin_cash_generic = true`) | `CustomerPayment` |
| `PAYMENT_RECORDED` | `record_shopkeeper_cash_payment`, `verify_shopkeeper_upi_payment` (`VERIFIED` only), & `create_walkin_invoice` (`CASH` only) | Registered `CUSTOMER` | Excluded for `PENDING`/`REJECTED` UPI claims and generic Walk-in Cash Customer | `CustomerPaymentHistory` |

### Outbox, Retry & Invalid-Token Behavior

- Notification + `NotificationOutbox` rows (`PENDING`) are inserted **inside** the business DB transaction; FCM HTTP delivery runs **outside** the transaction via post-commit dispatch and the FastAPI lifespan `FcmOutboxBackgroundWorker` (`SELECT ... FOR UPDATE SKIP LOCKED`).
- Failed FCM delivery **never rolls back** an order, invoice, or payment.
- `INVALID_TOKEN` (`UNREGISTERED` / invalid registration token) immediately sets `FcmDeviceToken.is_active = false`.
- Transient errors (`429`, `5xx`, network timeouts) increment `retry_count` with bounded exponential backoff (`FCM_BASE_RETRY_DELAY_SECONDS * 2^(retry_count - 1)`) until `FCM_MAX_RETRY_COUNT`, then mark `FAILED_PERMANENT`.
- Missing active device tokens (`NO_ACTIVE_DEVICE_TOKENS`) mark `FAILED_PERMANENT` cleanly without spin-retrying.
