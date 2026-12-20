# Smart Kirana — Antigravity Account Handoff Guide

> **INSTRUCTION FOR THE NEXT ANTIGRAVITY SESSION:**
> Before making **any** code, schema, dependency, or deployment change, read this file **plus** [PROJECT_MASTER_REPORT.md](./PROJECT_MASTER_REPORT.md), [ARCHITECTURE_DECISIONS.md](./ARCHITECTURE_DECISIONS.md), [KNOWN_ISSUES.md](./KNOWN_ISSUES.md), [DEVELOPMENT_PROGRESS.md](./DEVELOPMENT_PROGRESS.md), and [DEPLOYMENT.md](./DEPLOYMENT.md).

---

## 1. Project Identity & Repository

- **Project:** Smart Kirana (Android-only Kirana store management app + FastAPI backend)
- **GitHub Repository:** `https://github.com/Priyamvad01/Smart-Kirana` (`https://github.com/Priyamvad01/Smart-Kirana.git`)
- **Local Workspace:** `C:\Users\priyam\Desktop\Smart-Kirana`
- **Branch:** `main`
- **Baseline Before Final Sync:** `feaeda6b425228ba9b8c013b72462542ff347b90` *(check `git log -n 10 --oneline` for the exact latest synchronized commit hashes — this handoff file intentionally does not embed its own future commit hash)*
- **Roadmap Status:** **12 Parts / 70 Phases — 70/70 Completed** (`0` In Progress, `0` Not Started) *(original roadmap unchanged)*
- **Post-Roadmap Hardening:** **Phases 71–76 — 6/6 Razorpay Audit Findings Resolved & Verified Locally** *(held in working tree pending combined GitHub sync)*
- **External Deployment Status:** **NOT deployed live**; signed standalone APK not yet built; real Razorpay production transactions not yet performed; live external credentials pending owner action.

---

## 2. Current Architecture & Stack

- **Mobile (`mobile/`):** React Native `0.88.2`, Expo SDK `58`, TypeScript `~6.0.3` (strict), React Navigation v7, `AsyncStorage`, `expo-print`, `expo-sharing`, `expo-notifications`, package `com.smartkirana.app`, `eas.json` configured (`development`, `preview`, `production`, `production-aab`). `23` screens, `1,364` EN/HI translation keys.
- **Backend (`backend/`):** Python `3.12.10`, FastAPI `0.167.0`, SQLAlchemy `2.1.10` (**pure-Python**, `DISABLE_SQLALCHEMY_CEXT=1`), `psycopg` `3.3.10` (**pure-Python** with signed PostgreSQL 19 `libpq.dll`), Alembic `1.20.1`, Pydantic v2, `httpx2` `2.18.1`, `PyJWT` `2.15.1`, `rsa` `4.9.1`, `pyasn1` `0.6.5`. `93` OpenAPI HTTP operations.
- **Database:** Local PostgreSQL `19.0` (`smart_kirana`), Alembic head **`e5a9c32d7f44`** (`713410bd5b63` → `a94c2f3e8d10` → `c3e7a19b4d22` → `d4f8b21c6e33` → `e5a9c32d7f44`), `28` domain tables, `3` sequences (`seq_order_number`, `seq_invoice_number`, `seq_adjustment_number`), `2` extensions (`pg_trgm`, `plpgsql`), `11` distinct trigger objects (`19` trigger-event rows in `information_schema.triggers`).

---

## 3. Non-Negotiable Business & Security Rules

1. **Android-only app.** No website.
2. **Zero product images** and **zero customer-visible catalog prices**.
3. **100% manual final line-amount billing** (`internal_reference_price` never auto-billed).
4. **No delivery/pickup tracking module** — pickup coordinated by phone.
5. **Decimal / `BigInt` paise math only** — never floats for money.
6. **Immutable invoices, invoice items, and verified payment records** — use Credit/Debit Adjustment Notes (`ADJ-`) for corrections.
7. **Strict `store_id` isolation** across every query and endpoint (ready for Dedicated Shop App Expansion: separate app, backend, and DB per shop).
8. **Generic Walk-in Cash Customer** strictly for anonymous 100%-cash bills; excluded from Udhaar.
9. **Gateway fees borne by shopkeeper** (`gateway_expenses`), never added at checkout or deducted from customer credit.
10. **Never commit or print secrets:** `.env`, `google-services.json`, `.jks`, `.keystore`, `.pem`, `.key`, service-account JSON, DB passwords, JWT/Razorpay/WhatsApp/OTP secrets.
11. **Windows Smart App Control:** Keep pure-Python `SQLAlchemy` (`DISABLE_SQLALCHEMY_CEXT=1`) and pure-Python `psycopg` (`psycopg.pq.__impl__ == "python"`). Use `httpx2` (not `httpx`).
12. **Do not rewrite Git history or force push.** Do not commit/push unless the owner asks.

---

## 4. Completed Hardening & Exact Pending Work

### Completed Post-Roadmap Razorpay Hardening (Phases 71–76 — Local Working Tree Pending Combined Sync)
All **6 Razorpay audit findings** from [KNOWN_ISSUES.md](./KNOWN_ISSUES.md) are **implemented and verified locally** (`203 passed in 219.43s (0:03:39)`, `alembic check` clean at `e5a9c32d7f44`, mobile `tsc --noEmit` `0` errors):
1. **Phase 71 / Issue #1 (`ARCH-07`):** Pending-order balance reservations, persisted `EXPIRED` status (`c3e7a19b4d22`), idempotent expiry, and explicit late-capture conflict handling.
2. **Phase 72 / Issue #2:** 3-phase lock-free checkout verification with independent server-side `GET /v1/payments/{id}` status verification (`status == "captured"`).
3. **Phase 73 / Issue #3:** Dedicated independent multi-scope rate limits (`customer`/`store`/`IP`, single-worker in-memory) on order creation and verification.
4. **Phase 74 / Issue #4 (`ARCH-08`):** Persistent `razorpay_webhook_events` deduplication/audit/retry/stale-recovery ledger (`d4f8b21c6e33`) and shopkeeper-only `/webhook-events` endpoint.
5. **Phase 75 / Issue #5:** Streaming `413` body-size protection on `POST /api/v1/webhooks/razorpay` (`256 KiB` default, pre-HMAC/JSON/DB).
6. **Phase 76 / Issue #6 (`ARCH-09`):** Full/partial `normal`-speed refunds (`razorpay_refunds`, `REFUND_DEBIT`, explicit `ADJ-` CREDIT for returned goods) and read/webhook-tracked disputes (`razorpay_disputes`, `CHARGEBACK_DEBIT` on `lost` only, `e5a9c32d7f44`), immutable `gateway_expenses`.

### Remaining Pending Owner Prerequisites & Limitations
- Provision staging/production FastAPI host + private PostgreSQL + HTTPS domain ([DEPLOYMENT.md](./DEPLOYMENT.md)).
- Configure release signing keystore + `eas-cli` (or local Android NDK) and build signed `com.smartkirana.app` `.apk`.
- Supply live Firebase (`google-services.json` + service account), Meta WhatsApp, SMS OTP vendor (DLT), and Razorpay live KYC keys (no live Razorpay production transactions executed yet).
- Implement live mobile Login / OTP Registration screens on top of `AuthNavigator.tsx` placeholders (evaluate `expo-secure-store`) and add `"EXPIRED"` badge support in mobile payment sanitizers/UI.
- Replace single-worker `InMemoryRateLimiter` with Redis/edge throttling for multi-instance production.
- Add bounded streaming body-size protection to `POST /api/v1/webhooks/whatsapp` in a follow-up.
- Refund timeouts lacking `razorpay_refund_id` remain `UNKNOWN` pending webhook match or Razorpay Dashboard reconciliation; disputes remain manual-evidence in Razorpay Dashboard (`ARCH-09`); no bundled background webhook retry scheduler.

---

## 5. Development Environment & Windows PowerShell 5.1 Commands

> PowerShell 5.1 note: use `;` (not `&&`), `npm.cmd`/`npx.cmd` (execution policy blocks `.ps1`), and `Select-String` (not `rg`).

### Backend Setup & Verification (`backend/`)
```powershell
cd C:\Users\priyam\Desktop\Smart-Kirana\backend
# Check DB migration state
.\.venv\Scripts\python.exe -m alembic current
.\.venv\Scripts\python.exe -m alembic check
# Run full backend pytest suite (latest verified: 203 passed in 219.43s (0:03:39))
.\.venv\Scripts\python.exe -m pytest -q
# Run local FastAPI server
.\.venv\Scripts\uvicorn.exe app.main:app --reload --host 127.0.0.1 --port 8000
```

### Mobile Setup & Verification (`mobile/`)
```powershell
cd C:\Users\priyam\Desktop\Smart-Kirana\mobile
# TypeScript strict check (latest verified: 0 errors)
npm.cmd run typecheck
# Full mobile automated test suite (latest verified: 137/137 passed across 38 suites)
npm.cmd test
# Expo config & native plugin checks
npm.cmd run check:expo
npx.cmd expo install --check expo-print expo-sharing expo-notifications
# Hermes Android bundle export verification (latest verified: 1028 modules, 3.2MB)
$tmp = Join-Path $env:TEMP "sk_expo_check"
npx.cmd expo export --platform android --output-dir $tmp --clear
Remove-Item -Recurse -Force $tmp
```

### Local Workstation Tooling Verified (`2026-12-21`)
- OpenJDK `17.0.21.1` (Temurin) + `keytool`
- Android SDK `C:\Users\priyam\AppData\Local\Android\Sdk` (`platforms/android-37.0`, `build-tools/36.0.0`, AVD `Medium_Phone_API_37.0`; no NDK installed)
- PostgreSQL `19.0` on `127.0.0.1:5432`, local database `smart_kirana` (local `backend/.env` exists locally and is Git-ignored)
- Note: `eas-cli` and `pytest-cov` are not currently installed.

---

## 6. Key Files Quick Map

- **Docs:** `README.md`, `PROJECT_ROADMAP.md`, `DEVELOPMENT_PROGRESS.md`, `PROJECT_MASTER_REPORT.md`, `ARCHITECTURE_DECISIONS.md`, `KNOWN_ISSUES.md`, `CHANGELOG.md`, `DEPLOYMENT.md`, `FIREBASE_SETUP.md`, `WHATSAPP_SETUP.md`, `PAYMENT_GATEWAY_RESEARCH.md`
- **Backend Core:** `backend/app/main.py`, `backend/app/core/{config,database,rate_limit,middleware,logging,exceptions}.py`, `backend/app/api/router.py`, `backend/alembic/versions/`
- **Financial & Payments:** `backend/app/services/{customer_payments,shopkeeper_payments,udhaar,payment_history,walkin_pos,razorpay_service,razorpay_refunds,financial_reconciliation}.py`
- **Notifications:** `backend/app/services/{notifications,fcm_tokens,fcm_sender,fcm_outbox,whatsapp_templates,whatsapp_sender,whatsapp_outbox}.py`
- **Mobile Core:** `mobile/App.tsx`, `mobile/app.json`, `mobile/app.config.js`, `mobile/eas.json`, `mobile/src/{screens,components,services,navigation,localization,utils,theme,contexts}/`
