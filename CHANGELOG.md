# Changelog — Smart Kirana

Notable milestones across the approved 12-Part, 70-Phase roadmap. For complete per-phase logs and verification counts, see [DEVELOPMENT_PROGRESS.md](./DEVELOPMENT_PROGRESS.md).

## `2026-12-21` — Phase 70 & Final GitHub Synchronization
- **Added:** `mobile/eas.json` (Android APK/AAB build profiles for `com.smartkirana.app`), `DEPLOYMENT.md`, `PROJECT_MASTER_REPORT.md`, `ARCHITECTURE_DECISIONS.md`, `KNOWN_ISSUES.md`, `CHANGELOG.md`, `ANTIGRAVITY_HANDOFF.md`.
- **Updated:** `PROJECT_ROADMAP.md` (final status tags for all 70 phases), `DEVELOPMENT_PROGRESS.md` (`70/70` completed), `README.md`, `backend/README.md`, `mobile/README.md`.
- **Verified:** Live `smart_kirana` PostgreSQL 19 (`a94c2f3e8d10`, `alembic check` clean, `25` tables, `3` sequences, `2` extensions, `19` triggers); backend `178 passed in 210.71s`; mobile `tsc --noEmit` `0` errors & `137/137` passed (`31.43s`); Expo checks passed; `0` secrets found. *(External hosting, release keystore, signed APK, live creds pending owner action.)*

## `2026-12-20` — Phases 63–69
- **Phase 69 (Performance & Fixes):** Eliminated Udhaar dashboard N+1 bottleneck (`36` → `11` SQL queries, `60.3ms` → `42.3ms`, constant `O(1)`) in `backend/app/services/udhaar.py`; fixed `TypeError: unhashable type: 'Settings'` in `fcm_outbox.py:258` and `whatsapp_outbox.py:540`; added `test_performance_optimizations.py` (`178` backend / `137` mobile passing; `1028`-module `3.2MB` Hermes bundle).
- **Phase 68 (E2E Store Scenarios):** Added `backend/tests/test_e2e_store_scenarios.py` (Scenarios A–G) and `mobile/tests/e2eStoreScenarios.test.mjs` (`176` backend / `137` mobile passing).
- **Phase 67 (Android App QA):** Audited `23` screens, `1,364` EN/HI keys (`0` mismatches), Android-only hygiene, and zero-price/zero-image catalog rules; added TalkBack `accessibilityState={{ selected }}` in `ShopkeeperWalkinQuickEntryScreen.tsx` and `mobile/tests/phase67AppQa.test.mjs` (`134/134` mobile passing).
- **Phase 66 (Backend API Testing):** Audited all `88` OpenAPI operations (`88/88` referenced); added `test_backend_api_integration.py` (contract, dynamic RBAC matrix, unified notifications, full lifecycle); fixed HTTP `500 TypeError` in `walkin_pos.py:163` (`preferred_language="en"` removed from `Customer(...)`) (`169` backend passing).
- **Phase 65 (Payment Verification & Financial Integrity):** Added Razorpay order creation, HMAC-SHA256 verification, signed idempotent webhooks, separate `gateway_expenses`, mock-mode production guard, and read-only `GET /api/v1/shopkeeper/financial-reconciliation` (`test_payment_verification_integrity.py`, `165` backend passing).
- **Phase 64 (API Security & Data Validation):** Added `extra="forbid"` + control-char checks on auth/registration schemas, sliding-window `InMemoryRateLimiter`, hardened CORS, `SecurityHeadersMiddleware`, and expanded Bearer/JWT/KV secret redaction (`test_api_security.py`, `160` backend passing).
- **Phase 63 (WhatsApp Business Cloud API):** Added Alembic revision `a94c2f3e8d10` (`users.whatsapp_notifications_enabled`, `whatsapp_notification_deliveries`), EN/HI templates, `MockWhatsappSender` / `MetaWhatsappCloudApiSender`, retry worker, and HMAC-signed Meta webhooks (`WHATSAPP_SETUP.md`, `155` backend passing).

## `2026-12-19` — Phases 54–62
- **Phase 62:** In-App Notification Center & synchronized unread badges for Customer & Shopkeeper (`150` backend / `129` mobile passing).
- **Phase 61:** Firebase Cloud Messaging (FCM HTTP v1 pure-Python OAuth2 RS256 + mock fallback), device-token APIs, `expo-notifications`, `FIREBASE_SETUP.md` (`149` backend / `123` mobile passing).
- **Phases 56–60 (Part 10 — Walk-in POS):** Walk-in dashboard, customer lookup APIs & debounced search, in-counter OTP customer registration, quick product/quantity entry, and POS invoice/payment processing (`146` backend / `119` mobile passing).
- **Phases 54–55:** Append-only Customer-Wise Udhaar Ledger, batched financial engine, Payment History & Outstanding Balance summaries (`141` backend / `105` mobile passing).

## `2026-12-17` to `2026-12-18` — Phases 49–53
- **Phase 53:** Automatic remaining balance recalculation & immutable Credit/Debit Adjustment Notes (`ADJ-`) with `EXCESS_PAID` separation.
- **Phase 52:** Full, partial & multi-installment payment system (`PENDING_VERIFICATION`).
- **Phase 51:** Cash recording, Direct Store UPI pending claims/verification, and `PAYMENT_GATEWAY_RESEARCH.md`.
- **Phase 50:** Customer invoice & payment-interface read-only APIs and `BigInt` paise mobile UI.
- **Phase 49:** Approved `ARCH-04` Option A (`expo-print` + `expo-sharing`) on-device PDF invoice generation, Android Share Sheet sharing, and truthful `ANDROID_SHARE` share-log API.

## `2026-12-11` (and Prior Commit `feaeda6`) — Phases 1–48
- **Phases 46–48 (`feaeda6`):** Manual line-amount pricing, automatic bill total calculation, and immutable final invoice generation (`INV-`).
- **Phases 43–45:** Bilingual shopkeeper product CRUD, reference-price management, and order quantity/availability review.
- **Phases 37–42:** Order submission, PostgreSQL persistence (`ORD-`), `NEW_ORDER` notifications, shopkeeper order dashboard, unread management, and order details.
- **Phases 20–36:** Expo SDK 58 mobile foundation, React Navigation, 10 UI components, `ApiClient`, Kirana theme, EN/HI i18n, bilingual catalog/search, manual quantity entry, shopping list, custom requests, and saved wishlists (`AsyncStorage`).
- **Phases 6–19:** FastAPI backend, pure-Python `SQLAlchemy 2.1.10` + `psycopg 3.3.10`, 24 `uuidv7()` ORM models, initial Alembic migration `713410bd5b63`, centralized config/errors/logging, Customer & Shopkeeper registration, Phone+PIN login, `ARCH-06` JWT + refresh rotation, RBAC, and profile/store APIs.
- **Phases 1–5 (`f239582`, `c27224a`):** Requirements, architecture, Windows dev environment, GitHub repository setup, and PostgreSQL ERD (`database-schema.md`).
