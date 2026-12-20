# Smart Kirana — Known Issues & Pending Work

> **Honesty Rule:** Every item listed below is **OPEN / PENDING** — none are claimed fixed. Do not silently close any item until implemented and verified with automated tests (and live credentials where applicable).

---

## 1. Pending Razorpay Backend Audit Findings (6 Items — To Fix in Dedicated Follow-Up Phase)

These six findings were supplied by the project owner after Phase 65–70 synchronization and are **NOT yet implemented**:

1. **Multiple pending gateway orders and outstanding amount reservation:** Prevent concurrent/multiple `PENDING` Razorpay orders from collectively exceeding an invoice's outstanding balance (consider explicit reservation accounting or single active-order policy without weakening Cash/UPI concurrency locks).
2. **Independent server-side payment status verification through Razorpay API:** After checkout callback HMAC verification (and/or during reconciliation/webhook recovery), independently fetch payment status/amount/currency from Razorpay's server API (`GET /v1/payments/{id}`) to confirm `captured` status rather than relying solely on client-supplied callback payloads.
3. **Dedicated rate limiting for order creation and payment verification:** Add explicit rate-limit buckets (`require_rate_limit`) on `POST /api/v1/customer/invoices/{invoice_id}/payments/razorpay/order` and `POST /api/v1/customer/payments/razorpay/verify` (currently only `POST /api/v1/webhooks/razorpay` is rate-limited).
4. **Unique webhook event ID storage and event processing history:** Persist processed Razorpay webhook event IDs (`X-Razorpay-Event-Id` / event payload ID) with a unique constraint and processing audit history rather than relying solely on payment-status idempotency.
5. **Webhook request body size protection:** Enforce a strict maximum raw-body byte limit on `POST /api/v1/webhooks/razorpay` (and review `POST /api/v1/webhooks/whatsapp`) before reading full body bytes into memory / parsing JSON to defend against oversized payload DoS.
6. **Refund and chargeback management with correct financial and Udhaar accounting:** Design and implement immutable refund/chargeback records (never mutating historical verified payments or original invoices), webhook/API handling, Credit/Debit/Udhaar accounting rules, and reconciliation support.

---

## 2. Release, APK & Deployment Prerequisites (Pending Owner Action)

- **Standalone Signed Android APK not yet built:** No release `.jks`/`.keystore` exists, `eas-cli` is not installed, local Android NDK/Gradle are not installed, and no production HTTPS `EXPO_PUBLIC_API_BASE_URL` is provisioned. Placeholder domains remain in [mobile/eas.json](./mobile/eas.json).
- **Cloud hosting & HTTPS not yet deployed:** FastAPI backend and managed/private PostgreSQL are verified locally only; no live cloud host, domain, or TLS certificate has been provisioned ([DEPLOYMENT.md](./DEPLOYMENT.md)).
- **Physical-device & emulator APK installation not yet verified:** No booted Android device/emulator was attached during Phase 70 finalization; live APK install/launch testing awaits a signed APK and target device.
- **Live external service credentials pending:**
  - **Razorpay:** Live KYC keys (`rzp_live_...`) & live webhook secret.
  - **Firebase (FCM):** `mobile/google-services.json` + backend service account JSON ([FIREBASE_SETUP.md](./FIREBASE_SETUP.md)). Remote Android push requires an Android Development Build / APK, not Expo Go.
  - **Meta WhatsApp Business Cloud API:** WABA credentials, webhook secret, and approved EN/HI templates ([WHATSAPP_SETUP.md](./WHATSAPP_SETUP.md)).
  - **SMS OTP fallback (`Q-01` / `ARCH-02`):** Vendor selection + Indian DLT registration.

---

## 3. Application & Operational Limitations

- **Mobile Auth UI placeholders:** `mobile/src/navigation/AuthNavigator.tsx` currently renders `PlaceholderRouteScreen`. Real mobile Login, Customer OTP Registration, Shopkeeper Onboarding, and secure token persistence (`expo-secure-store`) remain deferred before the live store pilot.
- **Single-worker rate limiter:** `backend/app/core/rate_limit.py` uses an in-memory sliding-window limiter (`InMemoryRateLimiter`). Multi-worker or multi-instance production deployments require Redis or edge throttling behind a trusted reverse proxy (`RATE_LIMIT_TRUST_PROXY_HEADERS=true` only behind a trusted proxy).
- **Backend coverage %:** `pytest-cov` is not installed in `backend/.venv`, so line/branch coverage percentage is not currently measured.
- **Customer shopping lists / wishlists:** Persisted locally on Android via `AsyncStorage`; there is no cross-device backend sync by design (orders persist server-side upon submission).
- **OCR engine & endpoint:** `ocr_sessions` schema exists (`DB-05`), but the OCR file-upload endpoint and engine choice (`ARCH-01`: `PaddleOCR` vs `Tesseract` vs `EasyOCR`) are not yet implemented.
- **PowerShell script policy on Windows:** Local workstation requires `npm.cmd` / `npx.cmd` instead of `npm` / `npx`.
- **Previously known bugs already fixed (for reference only):**
  - `walkin_pos.py:163` (`preferred_language="en"` on `Customer(...)`, fixed in Phase 66).
  - `ShopkeeperWalkinQuickEntryScreen.tsx` TalkBack `accessibilityState={{ selected }}` on category chips (fixed in Phase 67).
  - `udhaar.py` N+1 dashboard queries (`36` → `11`, `O(1)`, fixed in Phase 69).
  - `fcm_outbox.py:258` / `whatsapp_outbox.py:540` `get_session_factory(settings)` crash (fixed in Phase 69).
