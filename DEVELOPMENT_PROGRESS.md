# SMART KIRANA ANDROID APP — DEVELOPMENT PROGRESS

> **Current Status:** **Phase 1**, **Phase 2**, and **Phase 3** (completed `2026-12-11`) are `COMPLETED` (approved by project owner). **Phase 4 (GitHub Repository & Version Control Setup)** is `IN PROGRESS` — local Git repo, remote `origin`, `.gitignore`, and [GIT_WORKFLOW.md](./GIT_WORKFLOW.md) prepared; awaiting owner approval before syncing with `origin/main` and marking Phase 4 `COMPLETED`.
> **Authoritative Roadmap:** [PROJECT_ROADMAP.md](./PROJECT_ROADMAP.md)
> **Phase 1 Document:** [PHASE_01_REQUIREMENTS.md](./PHASE_01_REQUIREMENTS.md)
> **Phase 2 Document:** [PHASE_02_ARCHITECTURE.md](./PHASE_02_ARCHITECTURE.md)
> **Phase 3 Environment Doc:** [development-environment.md](./development-environment.md)
> **Phase 4 Git Workflow Doc:** [GIT_WORKFLOW.md](./GIT_WORKFLOW.md)

## Summary

- **Total Phases:** 70
- **Completed:** 3 (Phase 1, Phase 2, Phase 3 — Phase 3 approved `2026-12-11`; counts prior to starting Phase 4: `Completed: 3, In Progress: 0, Not Started: 67`)
- **In Progress:** 1 (Phase 4)
- **Not Started:** 66
- **Blocked / Issues:** 0

---

## Decisions Log

All core decisions (`1–15`) and technical clarifications (`Q-01`–`Q-07`) have been confirmed by the project owner in [PHASE_01_REQUIREMENTS.md](./PHASE_01_REQUIREMENTS.md#L33-L66). Production hosting (`Q-08`) is deferred to Phase 70.

| ID | Topic | Status | Target Phase(s) | Confirmed Decision Summary |
|----|-------|--------|-----------------|--------------------------|
| DEC-01 | Razorpay & Final Payment Workflow | CONFIRMED | Phase 1, 50–52, 65 | Manual Cash/UPI + Razorpay online payments. Claims are not verified payments; Razorpay verified securely on backend. Partial & multiple payments allocated to specific invoices; gateway fees borne by shopkeeper as business expenses. |
| DEC-02 | WhatsApp Business Integration Approach | CONFIRMED | Phase 1, 49, 63 | Hybrid: MVP uses Android Share for PDF invoice and short bill summary; Official WhatsApp Business Cloud API may be added later. |
| DEC-03 | Customer & Shopkeeper Login Credentials | CONFIRMED | Phase 1, 13–16 | Phone number + PIN for regular login; OTP for registration verification and PIN recovery. |
| DEC-04 | Customer / Mobile Account Identity | CONFIRMED | Phase 1, 5, 54, 58 | Every registered mobile number has a separate account, history, and Udhaar ledger; generic Walk-in Cash Customer for anonymous full-cash bills (mobile compulsory for Udhaar/partial payment). |
| DEC-05 | Catalog Visibility & Manual Billing Rules | CONFIRMED | Phase 1, 29, 31, 44, 46 | Bilingual Hindi + English catalog, 9 initial categories, 10 standard units + free-form quantities, no images, no customer-visible prices; 100% manual line billing. |
| DEC-06 | MVP Backend & Database Hosting | CONFIRMED (DEFERRED) | Phase 1, 3, 70 | Local FastAPI + PostgreSQL and React Native + Expo for development; production hosting, domain, server, and DB deployment deferred to Phase 70. |
| Q-01 | OTP Delivery Channel | CONFIRMED | Phase 2, 3, 13, 15 | WhatsApp OTP primary, SMS fallback if WhatsApp fails; mock OTP in local dev; real OTP provider in production. |
| Q-02 | Open-Source OCR & Image Retention | CONFIRMED | Phase 2, 3, 59 | Open-source OCR processed via backend; shopkeeper verifies & edits before billing; original OCR images deleted after verification; unregistered walk-in OCR customers get no permanent profile/history. |
| Q-03 | Generic Walk-in Cash Customer | CONFIRMED | Phase 5, 58 | Full cash bills allowed without mobile number via generic Walk-in Cash Customer; mobile number compulsory for Udhaar/partial payment; never linked to registered accounts. |
| Q-04 | Invoice Corrections (Adjustment Notes) | CONFIRMED | Phase 5, 48, 65 | Never delete/overwrite original invoices; use separate Credit/Debit Adjustment Notes (even after partial/full payment) with full audit trail and automatic balance/Udhaar recalculation. |
| Q-05 | Razorpay Partial Payments & Gateway Fees | CONFIRMED | Phase 50, 52, 65 | Partial & multiple Razorpay payments supported per invoice; backend verification required; shopkeeper bears gateway charges (never added at checkout), recorded as shopkeeper business expenses. |
| Q-06 | Authorized Shopkeeper Registration | CONFIRMED | Phase 14 | Requires authorized Admin Invitation Code; random users blocked from activating Shopkeeper role or accessing Shopkeeper dashboard. |
| Q-07 | Initial Categories & Standard Units | CONFIRMED | Phase 29, 31, 43 | 9 initial categories (`Atta, Rice & Dal`, `Oil & Ghee`, `Spices`, `Snacks & Biscuits`, `Dairy Products`, `Beverages`, `Personal Care`, `Household`, `Others`) and 10 standard units (`kg`, `gram`, `litre`, `ml`, `packet`, `piece`, `dozen`, `bottle`, `box`, `bundle`); custom products/categories allowed later. |
| Q-08 | Production Hosting & Deployment | DEFERRED TO PHASE 70 | Phase 70 | Do not select or purchase production hosting now; decide provider, domain, server, and DB deployment in Phase 70. |

---

## Issues, Risks & Pending Items

| ID | Category | Summary | Status | Reference |
|----|----------|---------|--------|-----------|
| ARCH-01 | Proposed Tech Choice | Open-source OCR engine choice (`PaddleOCR` vs. `Tesseract` vs. `EasyOCR`) | PROPOSED / PENDING APPROVAL | [PHASE_02_ARCHITECTURE.md](./PHASE_02_ARCHITECTURE.md#L471) |
| ARCH-02 | Proposed Tech Choice | Production WhatsApp OTP & SMS fallback vendor selection | PROPOSED / PENDING APPROVAL | [PHASE_02_ARCHITECTURE.md](./PHASE_02_ARCHITECTURE.md#L472) |
| ARCH-03 | Proposed Tech Choice | FastAPI ORM & PostgreSQL driver (`SQLAlchemy 2.0` + `Alembic` + `asyncpg`/`psycopg3`) | PROPOSED / PENDING APPROVAL | [PHASE_02_ARCHITECTURE.md](./PHASE_02_ARCHITECTURE.md#L473) |
| ARCH-04 | Proposed Tech Choice | PDF invoice generation (`expo-print` on Android vs. backend PDF generation) | PROPOSED / PENDING APPROVAL | [PHASE_02_ARCHITECTURE.md](./PHASE_02_ARCHITECTURE.md#L474) |
| ARCH-05 | Proposed Tech Choice | React Native navigation & client state stack (`Expo Router`/`React Navigation` + `TanStack Query` + `expo-secure-store`) | PROPOSED / PENDING APPROVAL | [PHASE_02_ARCHITECTURE.md](./PHASE_02_ARCHITECTURE.md#L475) |
| ARCH-06 | Proposed Tech Choice | JWT lifetimes, PIN length (4 vs. 6 digits), and brute-force lockout policy | PROPOSED / PENDING APPROVAL | [PHASE_02_ARCHITECTURE.md](./PHASE_02_ARCHITECTURE.md#L476) |
| Q-08 | Deferred Decision | Production hosting, domain, server, and DB deployment | DEFERRED TO PHASE 70 | [PHASE_02_ARCHITECTURE.md](./PHASE_02_ARCHITECTURE.md#L477) |
| GIT-01 | Git Identity & Sync | Local `user.name`/`user.email` not yet configured; `origin/main` already contains `989055c` (`Initial commit` with `README.md`). Awaiting owner approval to configure Git author and pull/sync `origin/main`. | AWAITING OWNER APPROVAL | [GIT_WORKFLOW.md](./GIT_WORKFLOW.md) |

---

## Phase-by-Phase Tracking

### Part 1 — Project Planning & Architecture

| Phase | Name | Status | Verification Status | Notes |
|-------|------|--------|---------------------|-------|
| Phase 1 | Final Project Requirements & Feature Documentation | COMPLETED | Approved by Project Owner | [PHASE_01_REQUIREMENTS.md](./PHASE_01_REQUIREMENTS.md) finalized and approved (`1–15`, `Q-01`–`Q-08`, Dedicated Shop App Expansion). |
| Phase 2 | Complete System Architecture Design | COMPLETED | Approved by Project Owner | Owner approval received for [PHASE_02_ARCHITECTURE.md](./PHASE_02_ARCHITECTURE.md); `ARCH-01`–`ARCH-06` remain `PROPOSED / PENDING APPROVAL` for Phase 3/implementation phases, and `Q-08` remains deferred to Phase 70. |
| Phase 3 | Technology Stack & Development Environment | COMPLETED | Approved by Project Owner (`2026-12-11`) | Completed `2026-12-11` (`Completed: 3, In Progress: 0, Not Started: 67` at Phase 3 sign-off). All core Windows tools & env vars verified in [development-environment.md](./development-environment.md); `ARCH-01`–`ARCH-06` remain `PROPOSED / PENDING APPROVAL`. |
| Phase 4 | GitHub Repository & Version Control Setup | IN PROGRESS | Local Setup & Remote Inspection Complete — Awaiting Approval | Local Git repo initialized (`main`), `origin` set to `https://github.com/Priyamvad01/Smart-Kirana.git`, `origin/main` fetched & inspected (`989055c` with `README.md`), [.gitignore](./.gitignore) & [GIT_WORKFLOW.md](./GIT_WORKFLOW.md) created; awaiting owner approval to configure Git author, sync `origin/main`, and commit/push docs. |
| Phase 5 | Database Architecture & Entity Relationship Design | NOT STARTED | Pending | — |

### Part 2 — Backend Development

| Phase | Name | Status | Verification Status | Notes |
|-------|------|--------|---------------------|-------|
| Phase 6 | FastAPI Backend Project Setup | NOT STARTED | Pending | — |
| Phase 7 | PostgreSQL Database Connection | NOT STARTED | Pending | — |
| Phase 8 | Database Models & Relationships | NOT STARTED | Pending | — |
| Phase 9 | Database Migrations & Schema Management | NOT STARTED | Pending | — |
| Phase 10 | Environment Variables & Configuration | NOT STARTED | Pending | — |
| Phase 11 | Common API Response & Error Handling | NOT STARTED | Pending | — |
| Phase 12 | Backend Logging & Monitoring Foundation | NOT STARTED | Pending | — |

### Part 3 — Authentication & User Management

| Phase | Name | Status | Verification Status | Notes |
|-------|------|--------|---------------------|-------|
| Phase 13 | Customer Registration API | NOT STARTED | Pending | — |
| Phase 14 | Shopkeeper Registration & Account Setup | NOT STARTED | Pending | — |
| Phase 15 | Login & Logout System | NOT STARTED | Pending | — |
| Phase 16 | JWT Authentication | NOT STARTED | Pending | — |
| Phase 17 | Role-Based Access Control | NOT STARTED | Pending | — |
| Phase 18 | Customer Profile Management | NOT STARTED | Pending | — |
| Phase 19 | Shopkeeper Profile & Store Information | NOT STARTED | Pending | — |

### Part 4 — Android App Foundation

| Phase | Name | Status | Verification Status | Notes |
|-------|------|--------|---------------------|-------|
| Phase 20 | React Native + Expo App Setup | NOT STARTED | Pending | — |
| Phase 21 | TypeScript Configuration & Project Structure | NOT STARTED | Pending | — |
| Phase 22 | Navigation System | NOT STARTED | Pending | — |
| Phase 23 | Reusable UI Components | NOT STARTED | Pending | — |
| Phase 24 | API Integration & Backend Connectivity | NOT STARTED | Pending | — |
| Phase 25 | App Theme, Colors, Typography & Responsive Layout | NOT STARTED | Pending | — |

### Part 5 — Customer Interface

| Phase | Name | Status | Verification Status | Notes |
|-------|------|--------|---------------------|-------|
| Phase 26 | Customer Dashboard | NOT STARTED | Pending | — |
| Phase 27 | Customer Home Screen & Store Information | NOT STARTED | Pending | — |
| Phase 28 | Hindi + English Language Support | NOT STARTED | Pending | — |
| Phase 29 | Bilingual Product Catalog | NOT STARTED | Pending | — |
| Phase 30 | Product Search & Category Filtering | NOT STARTED | Pending | — |

### Part 6 — Product Selection & Wishlist

| Phase | Name | Status | Verification Status | Notes |
|-------|------|--------|---------------------|-------|
| Phase 31 | Manual Quantity Input With Units | NOT STARTED | Pending | — |
| Phase 32 | + Add Product Functionality | NOT STARTED | Pending | — |
| Phase 33 | Customer Shopping List / Cart | NOT STARTED | Pending | — |
| Phase 34 | Edit & Remove Shopping List Items | NOT STARTED | Pending | — |
| Phase 35 | Custom Product Request | NOT STARTED | Pending | — |
| Phase 36 | Save Wishlist & Previous Shopping Lists | NOT STARTED | Pending | — |

### Part 7 — Order Management

| Phase | Name | Status | Verification Status | Notes |
|-------|------|--------|---------------------|-------|
| Phase 37 | Send to Shopkeeper Functionality | NOT STARTED | Pending | — |
| Phase 38 | Order Creation & Database Storage | NOT STARTED | Pending | — |
| Phase 39 | Individual New Order Notifications | NOT STARTED | Pending | — |
| Phase 40 | Shopkeeper Order Dashboard | NOT STARTED | Pending | — |
| Phase 41 | New / Unread Order Management | NOT STARTED | Pending | — |
| Phase 42 | Order Details & Customer Information | NOT STARTED | Pending | — |

### Part 8 — Shopkeeper Product & Billing

| Phase | Name | Status | Verification Status | Notes |
|-------|------|--------|---------------------|-------|
| Phase 43 | Shopkeeper Product Management | NOT STARTED | Pending | — |
| Phase 44 | Add, Edit & Manage Product Prices | NOT STARTED | Pending | — |
| Phase 45 | Order Quantity & Availability Review | NOT STARTED | Pending | — |
| Phase 46 | Manual Price Entry for Each Product | NOT STARTED | Pending | — |
| Phase 47 | Automatic Bill Total Calculation | NOT STARTED | Pending | — |
| Phase 48 | Final Invoice Generation | NOT STARTED | Pending | — |
| Phase 49 | Invoice Sharing With Customer Through WhatsApp | NOT STARTED | Pending | — |

### part 9 — Payments & Udhaar Ledger

| Phase | Name | Status | Verification Status | Notes |
|-------|------|--------|---------------------|-------|
| Phase 50 | Customer Payment Interface | NOT STARTED | Pending | — |
| Phase 51 | Cash & UPI Payment Recording | NOT STARTED | Pending | — |
| Phase 52 | Full & Partial Payment System | NOT STARTED | Pending | — |
| Phase 53 | Automatic Remaining Balance Calculation | NOT STARTED | Pending | — |
| Phase 54 | Customer-Wise Udhaar Ledger | NOT STARTED | Pending | — |
| Phase 55 | Payment History & Outstanding Balance | NOT STARTED | Pending | — |

### Part 10 — Walk-in Customer & Shopkeeper POS

| Phase | Name | Status | Verification Status | Notes |
|-------|------|--------|---------------------|-------|
| Phase 56 | Walk-in Customer Billing Dashboard | NOT STARTED | Pending | — |
| Phase 57 | Existing Customer Selection | NOT STARTED | Pending | — |
| Phase 58 | New Customer Registration During Billing | NOT STARTED | Pending | — |
| Phase 59 | Quick Product & Quantity Entry | NOT STARTED | Pending | — |
| Phase 60 | Walk-in Invoice & Payment Processing | NOT STARTED | Pending | — |

### Part 11 — Notifications, Security & Integration

| Phase | Name | Status | Verification Status | Notes |
|-------|------|--------|---------------------|-------|
| Phase 61 | Firebase Cloud Messaging Integration | NOT STARTED | Pending | — |
| Phase 62 | In-App Notification Center & Unread Badge | NOT STARTED | Pending | — |
| Phase 63 | WhatsApp Notification Integration | NOT STARTED | Pending | — |
| Phase 64 | API Security & Data Validation | NOT STARTED | Pending | — |
| Phase 65 | Payment Verification & Financial Data Integrity | NOT STARTED | Pending | — |

### Part 12 — Testing & Final Deployment

| Phase | Name | Status | Verification Status | Notes |
|-------|------|--------|---------------------|-------|
| Phase 66 | Backend API Testing | NOT STARTED | Pending | — |
| Phase 67 | Android App Functional & UI Testing | NOT STARTED | Pending | — |
| Phase 68 | End-to-End Testing With Realistic Store Scenarios | NOT STARTED | Pending | — |
| Phase 69 | Performance, Bug Fixes & Final Optimization | NOT STARTED | Pending | — |
| Phase 70 | Android APK Build, Installation & MVP Deployment | NOT STARTED | Pending | — |
