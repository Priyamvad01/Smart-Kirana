# Smart Kirana — Android Store Management App & Backend

An Android-only Kirana (grocery) store application built with **React Native + Expo SDK 58 (TypeScript)** and **Python 3.12 + FastAPI + PostgreSQL 19 (SQLAlchemy 2.x + Alembic)**, following the approved 12-Part, 70-Phase roadmap.

> **Project Status (`2026-12-21`):** All **70 roadmap phases** are completed in codebase, database migrations, automated verification, build configuration, and documentation. Live cloud hosting, production domain/HTTPS, release signing keystore, signed standalone APK compilation, and live external provider credentials remain pending owner action — see [DEPLOYMENT.md](./DEPLOYMENT.md).

## Key Features
- **Bilingual Customer App (EN/HI):** Store info, price-free & image-free product catalog, search & 9 approved Q-07 categories, manual free-form quantities & 10 standard units, shopping list, custom product requests, saved wishlists (`AsyncStorage`), order submission, invoices, payment interface, payment history, Udhaar ledger, and in-app notification center.
- **Shopkeeper App & Walk-in POS:** Order dashboard with unread badges, order details, availability/quantity review, manual line-amount billing, automatic bill totals, immutable invoices, on-device PDF invoice sharing via Android native Share Sheet (`expo-print` + `expo-sharing`), catalog & reference-price management, Cash / Direct Store UPI verification, Credit/Debit Adjustment Notes, customer-wise Udhaar ledger, payment history, Walk-in POS (anonymous full-cash + registered partial/Udhaar), and notification center.
- **Backend & Security:** `88` OpenAPI HTTP operations, JWT access + rotating refresh tokens with reuse detection, RBAC (`CUSTOMER` / `SHOPKEEPER`), strict `store_id` isolation, `extra="forbid"` validation, sliding-window rate limiting, security headers, secret redaction, Razorpay HMAC-SHA256 verification + signed webhooks + separate `gateway_expenses`, FCM push notifications, WhatsApp Business Cloud API with explicit opt-in consent, and read-only financial reconciliation.

## Repository Structure
- `backend/` — FastAPI + SQLAlchemy + Alembic + PostgreSQL 19 backend (`178` passing tests)
- `mobile/` — React Native + Expo SDK 58 + TypeScript Android app (`137` passing tests, `eas.json`)
- `DEPLOYMENT.md` — Hosting comparison, staging/prod configuration, DB backup/restore, APK build & signing guide
- `PROJECT_ROADMAP.md` — Authoritative 12-Part, 70-Phase roadmap with final status
- `DEVELOPMENT_PROGRESS.md` — Detailed phase-by-phase progress & verification log
- `database-schema.md` — Approved PostgreSQL architecture & ERD
- `FIREBASE_SETUP.md` — FCM Android setup guide
- `WHATSAPP_SETUP.md` — Meta WhatsApp Business Cloud API setup guide
- `PAYMENT_GATEWAY_RESEARCH.md` — Open-source payment gateway research
- `PHASE_01_REQUIREMENTS.md` & `PHASE_02_ARCHITECTURE.md` — Approved requirements & system architecture
- `development-environment.md` & `GIT_WORKFLOW.md` — Local tooling & Git workflow

## Quick Start (Local)
- **Backend:** See [backend/README.md](./backend/README.md) (`uvicorn app.main:app --reload --host 127.0.0.1 --port 8000`)
- **Mobile:** See [mobile/README.md](./mobile/README.md) (`npm.cmd run start` / `npm.cmd run typecheck` / `npm.cmd test`)
- **Deployment & Release APK:** See [DEPLOYMENT.md](./DEPLOYMENT.md)

## Final Automated Verification (`2026-12-21`)
- Backend: `alembic check` clean (`a94c2f3e8d10`); `pytest -q`: **`178 passed in 210.71s (0:03:30)`**
- Mobile: `tsc --noEmit`: **`0` errors**; `npm.cmd test`: **`137/137` passed (`31.43s`)**; `expo config --type public`: exit `0`; `expo install --check`: up to date
- Android Hermes bundle export (Phase 69): `1028` modules (`3.2MB`)
- Secret hygiene: `0` tracked secret files, `0` hardcoded live keys
