# Smart Kirana — Project Master Report (Phases 1–70)

> **Date:** `2026-12-21`
> **Repository:** https://github.com/Priyamvad01/Smart-Kirana
> **Branch:** `main`
> **Roadmap Status:** **12 Parts / 70 Phases — 70 Completed (`0` In Progress, `0` Not Started)**
> **Deployment Status:** Code, database migrations, automated verification, build configuration, and documentation are complete. **Standalone signed APK, cloud HTTPS hosting, live external credentials, and physical-device pilot testing remain pending owner action.**

---

## 1. Project Overview

Smart Kirana is an Android-only local Kirana (grocery) store management application designed for a **Single-Store MVP** pilot followed by **Dedicated Shop App Expansion** (each store receives its own branded Android app, isolated backend configuration, and isolated PostgreSQL database — no shared customer marketplace).

## 2. Final Architecture & Technology Stack

| Layer | Technology / Versions |
|---|---|
| Mobile App | React Native `0.88.2`, Expo SDK `58` (`~58.1.2`), TypeScript `~6.0.3` (strict), React `19.3.0`, React Navigation v7, `AsyncStorage` `2.2.0`, `expo-print` `~58.0.9`, `expo-sharing` `~58.0.24`, `expo-notifications` `~58.1.12` |
| Android Target | Android-only (`platforms: ["android"]`), app name `Smart Kirana`, package `com.smartkirana.app`, `versionCode: 1` |
| Backend API | Python `3.12.10`, FastAPI `0.167.0`, Starlette `1.10.0`, Uvicorn `0.56.0`, Pydantic `2.14.4`, `pydantic-settings` `2.16.4`, `httpx2` `2.18.1` |
| Database | PostgreSQL `19.0`, SQLAlchemy `2.1.10` (pure-Python, `DISABLE_SQLALCHEMY_CEXT=1`), `psycopg` `3.3.10` (pure-Python + signed `libpq.dll`), Alembic `1.20.1` |
| Auth & Crypto | `PyJWT` `2.15.1` (HS256), stdlib OpenSSL `hashlib.scrypt` (PIN hashing), SHA-256 refresh/OTP/invite hashes, `rsa` `4.9.1` + `pyasn1` `0.6.5` (FCM OAuth2 RS256) |
| Testing | Backend `pytest` `9.2.0` (`178` tests); Mobile Node `--test` runner (`137` tests across `38` suites) |

## 3. Complete 12 Parts & 70 Phases

| Part | Phases | Summary | Status |
|---|---|---|---|
| Part 1 — Project Planning & Architecture | 1–5 | Requirements, system architecture, Windows dev environment, Git/GitHub setup, PostgreSQL ERD (24 core tables) | COMPLETED |
| Part 2 — Backend Development | 6–12 | FastAPI skeleton, DB connection, 24 ORM models (`uuidv7()`), Alembic migrations (`pg_trgm`, sequences, triggers), Pydantic Settings, unified API envelopes/errors, structured logging & readiness checks | COMPLETED |
| Part 3 — Authentication & User Management | 13–19 | Customer/Shopkeeper OTP registration (with Admin Invitation Code), Phone+PIN login/logout, JWT + rotating refresh tokens, RBAC, customer/shopkeeper/store profile APIs | COMPLETED |
| Part 4 — Android App Foundation | 20–25 | Expo SDK 58 setup, strict TypeScript + `@/` aliases, React Navigation stacks/tabs, 10 reusable UI components (`48dp`), `fetch` `ApiClient`, Kirana theme + responsive layout | COMPLETED |
| Part 5 — Customer Interface | 26–30 | Customer dashboard, store info, EN/HI i18n (`1,364` keys, `AsyncStorage`), price-free & image-free catalog (9 Q-07 categories), search & filtering | COMPLETED |
| Part 6 — Product Selection & Wishlist | 31–36 | Free-form quantity + 10 standard units, `+ Add`, shopping list, edit/remove, custom product requests, saved wishlists (`AsyncStorage`) | COMPLETED |
| Part 7 — Order Management | 37–42 | Order submission, PostgreSQL order creation (`ORD-`), individual `NEW_ORDER` notifications, shopkeeper dashboard, unread management, order details | COMPLETED |
| Part 8 — Shopkeeper Product & Billing | 43–49 | Bilingual product CRUD, shopkeeper-only reference pricing, qty/availability review, manual line pricing, automatic totals, immutable invoices (`INV-`), on-device PDF + Android Share Sheet | COMPLETED |
| Part 9 — Payments & Udhaar Ledger | 50–55 | Customer payment interface, Cash & Direct Store UPI recording/verification, full & partial payments, Credit/Debit Adjustment Notes (`ADJ-`) + `EXCESS_PAID`, append-only Udhaar ledger, payment history & summaries | COMPLETED |
| Part 10 — Walk-in Customer & Shopkeeper POS | 56–60 | Walk-in billing dashboard, existing customer search, counter OTP registration, quick item/qty entry, walk-in POS invoice & payment processing (anonymous full-cash vs registered partial/Udhaar) | COMPLETED |
| Part 11 — Notifications, Security & Integration | 61–65 | FCM HTTP v1 + device tokens + outbox, In-App Notification Center & unread badges, WhatsApp Business Cloud API + opt-in consent + webhooks, API security/rate limiting/headers/redaction, Razorpay backend + webhooks + `gateway_expenses` + read-only reconciliation | COMPLETED |
| Part 12 — Testing & Final Deployment | 66–70 | Full API audit (`88/88` ops), mobile QA/EN-HI/Android audit, 7 realistic E2E store scenarios (A–G) + mobile E2E, Udhaar `O(1)` & outbox fixes, `eas.json` & `DEPLOYMENT.md` *(external hosting, keystore, signed APK & live creds pending owner action)* | COMPLETED |

## 4. Database Architecture

- **Database Engine:** PostgreSQL `19.0`, local DB `smart_kirana`, Alembic head **`a94c2f3e8d10`** (`713410bd5b63` → `a94c2f3e8d10`).
- **Schema Audit (`2026-12-21`):**
  - **`25`** domain tables (`24` core + `whatsapp_notification_deliveries`)
  - **`3`** PostgreSQL sequences: `seq_order_number`, `seq_invoice_number`, `seq_adjustment_number`
  - **`2`** extensions: `pg_trgm` (bilingual GIN search indexes), `plpgsql`
  - **`19`** triggers enforcing append-only financial/audit immutability and generic walk-in customer guards
- **Primary Keys:** PostgreSQL 19 native `uuidv7()` (`server_default=text("uuidv7()")`).
- **Tenant Isolation:** Root `stores` table; every domain table carries `store_id` (`ON DELETE RESTRICT`).

## 5. API Architecture

- **`88` OpenAPI HTTP operations** across Customer, Shopkeeper, Auth, Health, Notification, Razorpay webhook, and WhatsApp webhook routers.
- **`0`** missing OpenAPI summaries, **`0`** unexpectedly unsecured endpoints, **`88/88`** referenced in `backend/tests/*.py`.
- Consistent `ApiResponse[T]` / `ErrorResponse` JSON envelopes with `X-Request-ID` correlation.
- Customer shopping lists and saved wishlists remain Android-local (`AsyncStorage`); orders enter the backend via `POST /api/v1/customer/orders`.

## 6. Android Application Architecture

- **`23` screens** (`LaunchScreen`, `PlaceholderRouteScreen`, `9` Customer screens, `12` Shopkeeper screens).
- **`1,364` EN & HI translation keys** (`0` missing in HI, `0` extra, `0` empty, `0` `{{placeholder}}` mismatches, `0` missing literal `t()` calls).
- Zero `<Image` elements in catalog screens, zero customer-visible `internal_reference_price` leaks, `48dp` minimum touch targets, TalkBack `accessibilityState={{ selected }}`, Android `KeyboardAvoidingView` (`behavior="height"`), zero iOS-only APIs.
- Build profiles configured in [mobile/eas.json](./mobile/eas.json) (`development`, `preview`, `production` APK, `production-aab`).

## 7. Authentication & Security

- Phone + PIN login (`scrypt`), persistent lockout (`5` failed attempts / `15` min).
- `ARCH-06`: `15`-min HS256 JWT access tokens + `30`-day opaque rotating refresh tokens (SHA-256 hashed in `user_sessions`) with reuse detection & family/session revocation + server-side logout revocation.
- RBAC (`require_customer`, `require_shopkeeper`), `store_id` SQL scoping, `extra="forbid"` schemas with control-char rejection, sliding-window rate limiting, explicit CORS allowlist, `SecurityHeadersMiddleware`, and expanded `redact_sensitive_text` (URL credentials, Bearer, JWTs, sensitive KV fields).
- Production config validator strictly blocks `OTP_DELIVERY_MODE=mock`, `RAZORPAY_MOCK_MODE=true`, `DEBUG=true`, `LOG_LEVEL=DEBUG`, and non-HTTPS Razorpay endpoints.

## 8. Billing, Invoices, Payments, Udhaar & Reconciliation

- **Manual Billing & Invoices:** Shopkeeper enters final line amounts manually (`Decimal(0.01)`); `internal_reference_price` is never auto-billed. Original `Invoice` and `InvoiceItem` snapshots are immutable.
- **Cash & Direct Store UPI:** `SELECT ... FOR UPDATE` row locking, `Idempotency-Key` replay/`409` conflict guard, store-scoped UTR uniqueness, `PENDING` claims never reduce balances prematurely, `VERIFIED` posts `PAYMENT_CREDIT` atomically.
- **Razorpay (Phase 65 foundation):** Order creation outside DB locks, integer-paise conversion, constant-time HMAC-SHA256 checkout & webhook verification, monotonic transitions (`payment.captured`, `order.paid`, `payment.failed`), separate shopkeeper-borne `gateway_expenses`. *(Six pending hardening findings tracked in [KNOWN_ISSUES.md](./KNOWN_ISSUES.md).)*
- **Adjustments & Udhaar:** `CREDIT` / `DEBIT` Adjustment Notes (`ADJ-`) with audit logs, `EXCESS_PAID` separation (never negative outstanding), append-only `udhaar_ledger_entries` (excluding generic Walk-in Cash Customer), and read-only `GET /api/v1/shopkeeper/financial-reconciliation`.

## 9. Notifications

- **In-App:** Role/store/recipient-isolated Notification Center + unread badges (`0` hidden, `99+` cap) for `NEW_ORDER`, `INVOICE_GENERATED`, and `VERIFIED`-only `PAYMENT_RECORDED`.
- **FCM (Phase 61):** Device-token registry, pure-Python OAuth2 RS256 HTTP v1 sender, explicit mock fallback when `FCM_ENABLED=false`, post-commit async outbox (`FOR UPDATE SKIP LOCKED`, exponential backoff, `INVALID_TOKEN` deactivation).
- **WhatsApp Cloud API (Phase 63):** Explicit opt-in consent (`users.whatsapp_notifications_enabled`), bilingual EN/HI templates, `MockWhatsappSender` / `MetaWhatsappCloudApiSender`, and `X-Hub-Signature-256` webhooks. Kept separate from Phase 49 manual Android Share Sheet PDF sharing.

## 10. Performance Improvements (Phase 69)

- **Udhaar Dashboard N+1 Eliminated (`backend/app/services/udhaar.py`):** Batched `_compute_batch_customer_udhaar_metrics()` dropped `GET /api/v1/shopkeeper/udhaar` (5 customers, 10 invoices) from **`36` SQL queries (`60.3 ms`)** to **`11` SQL queries (`42.3 ms`)** — **−69.4% SQL queries (`3.27×` fewer)**, **−29.9% latency**, strictly `O(1)` (identical `11` queries for `2` and `8` customers).
- **Outbox Dispatch Crash Fixed (`fcm_outbox.py:258`, `whatsapp_outbox.py:540`):** Removed stray `settings` argument passed to zero-arg `@lru_cache`d `get_session_factory()`.
- **Walk-in Bug Fixed (Phase 66, `walkin_pos.py:163`):** Removed invalid `preferred_language="en"` passed to `Customer(...)` during lazy creation of the generic Walk-in Cash Customer on fresh stores.
- **Accessibility Fix (Phase 67, `ShopkeeperWalkinQuickEntryScreen.tsx`):** Added `accessibilityState={{ selected }}` on category filter chips.

## 11. Final Verified Test Results (`2026-12-21`)

| Check | Result |
|---|---|
| Backend `alembic check` | `No new upgrade operations detected.` (`a94c2f3e8d10`) |
| PostgreSQL `smart_kirana` audit | `25` domain tables, `3` sequences, `2` extensions, `19` triggers |
| Backend `pytest -q` | **`178 passed in 210.71s (0:03:30)`** (`0` failed, `0` skipped, `0` warnings) |
| Mobile `npm.cmd run typecheck` | **`0`** errors |
| Mobile `npm.cmd test` | **`137/137` passed** (`31.43s`, `38` suites, `0` failed, `0` skipped) |
| Expo config (`npm.cmd run check:expo`) | Passed (exit `0`, `com.smartkirana.app`, `sdkVersion: "58.0.0"`) |
| Expo deps (`expo install --check`) | `Dependencies are up to date` |
| Android JS/Hermes bundle (Phase 69 verified) | `1028` modules, `3.2MB` (`index-647cec71c9f503c483fd6ded7837485b.hbc`) |
| Secret hygiene scan | `0` secret files, `0` hardcoded live keys |

## 12. Deployment Readiness, Limitations & Future Work

- **Not yet completed (external prerequisites):** Signed standalone `.apk` build, cloud FastAPI + PostgreSQL hosting, custom domain/HTTPS, physical-device installation verification, live Razorpay/Meta WhatsApp/FCM/SMS credentials, and live mobile Login/OTP screens (`AuthNavigator` placeholders).
- **Pending hardening work:** Six Razorpay audit findings documented in [KNOWN_ISSUES.md](./KNOWN_ISSUES.md), multi-worker Redis rate limiting, and `pytest-cov` line coverage setup.
- **Deployment & handoff references:** [DEPLOYMENT.md](./DEPLOYMENT.md), [ARCHITECTURE_DECISIONS.md](./ARCHITECTURE_DECISIONS.md), [KNOWN_ISSUES.md](./KNOWN_ISSUES.md), [CHANGELOG.md](./CHANGELOG.md), and [ANTIGRAVITY_HANDOFF.md](./ANTIGRAVITY_HANDOFF.md).
