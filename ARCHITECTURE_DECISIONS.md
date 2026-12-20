# Smart Kirana — Architecture Decisions Register

This register consolidates all approved business rules, confirmed architecture decisions, and pending decisions across Phases 1–70. Detailed source history remains in [PHASE_01_REQUIREMENTS.md](./PHASE_01_REQUIREMENTS.md), [PHASE_02_ARCHITECTURE.md](./PHASE_02_ARCHITECTURE.md), [database-schema.md](./database-schema.md), and [DEVELOPMENT_PROGRESS.md](./DEVELOPMENT_PROGRESS.md).

---

## 1. Approved Product & Business Decisions

| ID | Topic | Status | Decision Summary |
|---|---|---|---|
| DEC-01 | Razorpay & Final Payment Workflow | APPROVED | Manual Cash/Direct UPI + Razorpay online payments. Claims are never auto-verified; Razorpay requires backend verification. Full/partial/multi-installment payments allocated to specific invoices; gateway fees borne by shopkeeper as business expenses (`gateway_expenses`), never added to customer checkout or deducted from customer credit. |
| DEC-02 | WhatsApp Integration | APPROVED | Hybrid: Phase 49 manual PDF invoice + summary sharing via Android native Share Sheet (`expo-print` + `expo-sharing`); Phase 63 optional Meta WhatsApp Business Cloud API with explicit opt-in consent. |
| DEC-03 | Login Credentials | APPROVED | Phone number + 4–6 digit numeric PIN for regular login; OTP for registration verification and future PIN recovery. |
| DEC-04 | Customer Identity & Isolation | APPROVED | Every registered mobile number has its own separate customer account, history, and Udhaar ledger; one generic Walk-in Cash Customer per store strictly for anonymous 100%-cash bills. |
| DEC-05 | Catalog Visibility & Manual Billing | APPROVED | Bilingual Hindi + English catalog, zero product images, zero customer-visible prices; 100% manual final line-amount entry by shopkeeper (`internal_reference_price` never auto-billed). |
| DEC-06 | MVP Hosting Strategy | APPROVED (DEFERRED) | Local FastAPI + PostgreSQL and Expo for development; zero-budget-first production hosting/domain/SSL deferred to owner execution ([DEPLOYMENT.md](./DEPLOYMENT.md)). |
| Q-01 | OTP Delivery Channel | APPROVED | WhatsApp OTP primary, SMS fallback; mock OTP strictly in local development/testing; real provider credentials required in production. |
| Q-02 | Open-Source OCR & Retention | APPROVED | Future backend open-source OCR; shopkeeper reviews/edits before billing; raw images deleted after verification; no permanent profile for unregistered walk-in OCR customers. |
| Q-03 | Generic Walk-in Cash Customer | APPROVED | Anonymous 100%-cash bills allowed without mobile number; mobile compulsory for Udhaar or partial payment; never linked to registered accounts. |
| Q-04 | Invoice Corrections | APPROVED | Never delete/overwrite issued invoices; use immutable Credit/Debit Adjustment Notes (`ADJ-`) with audit logs (`invoice_adjustment_audit_logs`) and automatic recalculation. |
| Q-05 | Razorpay Partial Payments & Fees | APPROVED | Partial & multiple Razorpay payments allowed per invoice; backend HMAC verification required; shopkeeper bears gateway fees separately. |
| Q-06 | Authorized Shopkeeper Registration | APPROVED | Requires valid hashed single-use `AdminInvitationCode` associated with the store; blocks unauthorized self-promotion to `SHOPKEEPER`. |
| Q-07 | Categories & Standard Units | APPROVED | 9 initial categories (`Atta, Rice & Dal`, `Oil & Ghee`, `Spices`, `Snacks & Biscuits`, `Dairy Products`, `Beverages`, `Personal Care`, `Household`, `Others`) and 10 standard units (`kg`, `gram`, `litre`, `ml`, `packet`, `piece`, `dozen`, `bottle`, `box`, `bundle`) alongside free-form quantities. |
| Q-08 | Production Hosting & Deployment | PENDING OWNER ACTION | Do not auto-purchase hosting/domains; select provider from [DEPLOYMENT.md](./DEPLOYMENT.md). |

---

## 2. Approved Technical & Database Decisions

| ID | Topic | Status | Decision Summary |
|---|---|---|---|
| DB-01 | UUID Primary Keys | APPROVED | PostgreSQL 19 native `uuidv7()` (`server_default=text("uuidv7()")`) across all ORM models; no Python `uuid.uuid4` defaults. |
| DB-02 | Per-Store Numbering | APPROVED | PostgreSQL sequences (`seq_order_number`, `seq_invoice_number`, `seq_adjustment_number`) + service-layer `ORD-`/`INV-`/`ADJ-` formatting (harmless rollback gaps accepted, no extra counter table). |
| DB-03 | DB Integrity Triggers | APPROVED | Append-only financial/audit enforcement and generic walk-in guards enforced via PostgreSQL triggers (`19` triggers in live `smart_kirana`) plus FastAPI validation. |
| DB-04 | Bilingual Search Indexing | APPROVED | Ownership-aware `pg_trgm` extension + GIN trigram indexes on `products(name_en, name_hi)`. |
| DB-05 | Lightweight OCR Metadata | APPROVED | Retain `ocr_sessions` metadata table (`image_deleted_at`, zero image bytes) and `invoices.ocr_session_id` FK. |
| DB-06 | Sync SQLAlchemy Stack | APPROVED | Synchronous `SQLAlchemy 2.1.10` + pure-Python `psycopg 3.3.10` on PostgreSQL `19.0` with Alembic `1.20.1` (`DISABLE_SQLALCHEMY_CEXT=1` for Windows Smart App Control compatibility). |
| ARCH-03 | ORM & Driver | APPROVED | Aligned with `DB-06` (`SQLAlchemy 2.1.10` + `psycopg 3.3.10` + `Alembic 1.20.1`). |
| ARCH-04 | On-Device PDF & Sharing | APPROVED | Option A: `expo-print` on-device PDF generation + `expo-sharing` Android native Share Sheet (`2026-12-17`). |
| ARCH-06 | JWT & Lockout Policy | APPROVED | `15`-min HS256 JWT access token + `30`-day rotatable refresh token (SHA-256 hash in `user_sessions`), mandatory rotation, reuse detection & session revocation, server-side logout revocation, `5`-attempt / `15`-min PIN lockout (`2026-12-11`). |
| ARCH-07 | Razorpay Pending-Order Reservation & Expiry | APPROVED (Phase 71) | Active `PENDING` Razorpay orders reserve `amount` against `available_for_razorpay_amount = max(0, outstanding - active_reserved)` without counting as verified payments or Udhaar credits. Expiry persists `verification_status = 'EXPIRED'` (`reservation_expires_at`, `RAZORPAY_ORDER_RESERVATION_MINUTES`, default `30`). Late captured payments settle cleanly (`EXPIRED -> VERIFIED`) when `amount <= outstanding_amount`, otherwise stay `EXPIRED` (`409 LATE_PAYMENT_EXCEEDS_OUTSTANDING`) pending Issue #6 refund handling. Gateway HTTP calls remain strictly outside DB write locks. |
| ARCH-08 | Razorpay Persistent Webhook Event Ledger | APPROVED (Phase 74) | Persist verified Razorpay webhooks in `razorpay_webhook_events` (`UNIQUE(provider_event_id)` from `X-Razorpay-Event-Id` header with `body_sha256:` raw-body fallback, minimal non-PII summary JSONB, nullable `store_id` strictly for unassigned events, `ON DELETE RESTRICT`). Atomic `FOR UPDATE` claiming prevents duplicate concurrent execution; bounded retries (`FAILED_RETRYABLE` → `503` vs `FAILED_PERMANENT` → `409`/`400`) and stale-`PROCESSING` recovery protect reliability without introducing a separate worker framework. |
| ARCH-09 | Razorpay Refund & Chargeback Accounting | APPROVED (Phase 76) | Completed refunds (`status='PROCESSED'`) append `REFUND_DEBIT` reducing net verified paid amount (re-opening Udhaar outstanding); shopkeeper explicitly adds a `CREDIT` Adjustment Note (`ADJ-`) when goods are returned or bill value drops. Confirmed lost disputes (`payment.dispute.lost`) append `CHARGEBACK_DEBIT` (re-opening Udhaar outstanding); pending/unknown disputes and `won` post zero ledger reversal. Original `gateway_expenses` remain immutable. Default refund speed is `normal`; disputes are webhook/read-tracked only (manual evidence submission in Razorpay Dashboard). |
| Phase 14 Option B | Shopkeeper Bootstrap | APPROVED | Pre-create `Smart Kirana` `Store` shell in local-only bootstrap CLI with hashed one-time invitation code; create `SHOPKEEPER` `User` only after OTP + invite verification. |
| Dedicated Shop Expansion | Multi-Store Architecture | APPROVED | Retain `store_id` on every domain table for future separate branded app + separate backend + separate PostgreSQL DB per shop; zero shared customer marketplace. |
| No Delivery Module | Pickup Coordination | APPROVED | No delivery/pickup tracking module; customer and shopkeeper coordinate pickup by phone. |

---

## 3. Pending Decisions (Not Yet Approved)

| ID | Topic | Status | Notes |
|---|---|---|---|
| ARCH-01 | Open-Source OCR Engine | PROPOSED / PENDING | `PaddleOCR` vs `Tesseract` vs `EasyOCR` (no OCR upload endpoint implemented yet). |
| ARCH-02 | Production OTP & SMS Vendor | PROPOSED / PENDING | Production WhatsApp OTP + SMS fallback vendor (with Indian DLT registration for SMS). |
| ARCH-05 | Client Token Storage & Query Library | PROPOSED / PENDING | React Navigation is already implemented; evaluate `expo-secure-store` & `TanStack Query` when wiring live mobile Login/OTP screens. |
| PG-01 / PG-02 / PG-03 | Open-Source Payment Gateway Options | PENDING OWNER APPROVAL | Documented in [PAYMENT_GATEWAY_RESEARCH.md](./PAYMENT_GATEWAY_RESEARCH.md); Razorpay remains the active approved gateway unless owner decides otherwise. |
| Q-08 | Production Hosting Provider & Domain | PENDING OWNER ACTION | See [DEPLOYMENT.md](./DEPLOYMENT.md) comparison (free-tier vs low-cost paid vs self-hosted). |
