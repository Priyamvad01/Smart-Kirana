# PHASE 2: COMPLETE SYSTEM ARCHITECTURE DESIGN

> **Phase:** Phase 2 of 70 (Part 1 — Project Planning & Architecture)  
> **Status:** Draft for Owner Review (`IN PROGRESS` — do not proceed to Phase 3 without approval)  
> **Authoritative Roadmap:** [PROJECT_ROADMAP.md](./PROJECT_ROADMAP.md)  
> **Approved Requirements:** [PHASE_01_REQUIREMENTS.md](./PHASE_01_REQUIREMENTS.md)  
> **Progress Tracker:** [DEVELOPMENT_PROGRESS.md](./DEVELOPMENT_PROGRESS.md)

---

## 1. System Architecture Overview

The **Smart Kirana Android App** uses a clean **three-tier client–server architecture** tailored for local Kirana store operations, financial integrity, and future **Dedicated Shop App Expansion**:

1. **Presentation Tier (Single Unified Android App):**
   - Built with **React Native + Expo** and **TypeScript**.
   - Delivered as **one Android APK** supporting both **Customer** and **Shopkeeper** role-based dashboards after authentication.
   - Strictly Android-only (no website), text-only bilingual Hindi + English catalog (no product images, no customer-visible prices), and zero delivery or pickup-tracking modules.
2. **Application & Business Logic Tier (FastAPI Backend):**
   - Built with **Python FastAPI** using a modular layered architecture (Routers → Dependencies/Auth → Services → Repositories/Models).
   - Serves as the **single source of truth** for authentication (PIN + OTP + JWT), RBAC, `store_id` scoping, manual billing totals, immutable invoices, Credit/Debit Adjustment Notes, backend-only Razorpay payment verification, Udhaar ledger calculations, open-source OCR processing (with post-verification image deletion), and Firebase Cloud Messaging (FCM) dispatch.
3. **Data & Integration Tier (PostgreSQL + External Services):**
   - **PostgreSQL** stores all persistent relational and financial data with ACID transactions and `NUMERIC(12, 2)` precision.
   - External integrations connect through dedicated backend adapter interfaces: **WhatsApp/SMS OTP providers** (with local dev mock OTP), **Razorpay** (online payments + webhook/signature verification), **Firebase Cloud Messaging** (push notifications), **Open-Source OCR Engine** (server-side handwritten list extraction), and **Android Native Share** (PDF invoice + summary sharing via WhatsApp in MVP; optional WhatsApp Business Cloud API later).

---

## 2. High-Level Architecture Diagram

```mermaid
flowchart TB
    subgraph AndroidClient["Unified Android APK (React Native + Expo + TypeScript)"]
        AuthUI["Login / OTP Registration / PIN Recovery"]
        CustUI["Customer Role Dashboard & Catalog / Lists / Invoices / Payments"]
        ShopUI["Shopkeeper Role Dashboard / Orders / Billing / POS / Udhaar"]
        LocalShare["Android Native Share (PDF Invoice + Summary to WhatsApp)"]
    end

    subgraph Backend["Python FastAPI Backend (Modular Monolith)"]
        APIGateway["REST API Layer (/api/v1/*) + Pydantic Validation"]
        AuthRBAC["Auth, OTP, PIN Hash, Invite Code & JWT RBAC"]
        CoreServices["Catalog, Lists, Orders, Billing, Adjustment, Udhaar & POS Services"]
        PayVerify["Payment & Razorpay Backend Verification Service"]
        OCRService["Open-Source OCR Processor (Deletes Image After Verification)"]
        NotifService["Notification Dispatcher (FCM + In-App)"]
    end

    subgraph DataLayer["Persistent Data Tier"]
        PG["PostgreSQL Database (stores root + store_id on dependent tables)"]
        TempOCR["Ephemeral OCR Image Buffer / Temp Storage (Purged After Verification)"]
    end

    subgraph ExternalServices["External Services"]
        OTPProvider["WhatsApp OTP (Primary) + SMS Fallback (Mock in Local Dev)"]
        RazorpayAPI["Razorpay Gateway & Webhooks"]
        FCM["Firebase Cloud Messaging (FCM)"]
        WhatsAppApp["Customer / Shopkeeper WhatsApp App (MVP Android Share)"]
    end

    AuthUI --> APIGateway
    CustUI --> APIGateway
    ShopUI --> APIGateway
    ShopUI --> LocalShare
    LocalShare --> WhatsAppApp

    APIGateway --> AuthRBAC
    APIGateway --> CoreServices
    APIGateway --> PayVerify
    APIGateway --> OCRService

    AuthRBAC --> PG
    AuthRBAC --> OTPProvider
    CoreServices --> PG
    CoreServices --> NotifService
    PayVerify --> PG
    PayVerify --> RazorpayAPI
    PayVerify --> NotifService
    OCRService --> TempOCR
    NotifService --> PG
    NotifService --> FCM
    FCM --> AndroidClient
```

---

## 3. React Native + Expo Android App Architecture

### 3.1 Conceptual Module Organization

*(Note: No folders or files are created in Phase 2; this defines the target architecture for Phases 20–25.)*

- **`app/` or `src/navigation/`:** Root navigator splitting unauthenticated flows from authenticated role-based stacks (`CustomerTabs` vs. `ShopkeeperTabs`).
- **`src/screens/`:**
  - `auth/`: Language selection, Login (Mobile + PIN), Customer Registration (Mobile + WhatsApp/SMS OTP + PIN), Shopkeeper Activation (Admin Invitation Code), Forgot PIN (OTP recovery).
  - `customer/`: Home & Store Contact (tap-to-call), Bilingual Text-Only Catalog & Search, Active Shopping List, Custom Product Request modal, Saved Wishlists & Past Orders, Submitted Orders (cancel before billing), Invoices & Credit/Debit Adjustments, Payment & Udhaar History, Notification Center.
  - `shopkeeper/`: Order Dashboard (Unread/Read filter + unread badge), Order Review & Manual Billing (quantity adjustment, unavailable toggle, manual line amounts, auto-total), Invoice View & Credit/Debit Adjustment Note screen, Walk-in POS (Registered Customer / Generic Walk-in Cash Customer / Handwritten List OCR review), Product & Category Management, Customer-Wise Udhaar Ledger, Payment Recording & Razorpay Expense View, Notification Center, Store Profile.
- **`src/components/`:** Reusable text-first list rows, bilingual labels, quantity+unit manual input controls, `+ Add` button, invoice line editors, payment allocation modals, unread badges.
- **`src/services/api/`:** Centralized HTTP client (`axios` or `fetch` — `PROPOSED`) with JWT attachment, automatic 401 refresh/logout handling, and request correlation IDs.
- **`src/state/`:** Lightweight auth/session context (`expo-secure-store` for tokens) + server-state caching and local shopping-list draft persistence (`PROPOSED`: React Context + TanStack Query / AsyncStorage — pending Phase 3/21 approval).
- **`src/i18n/`:** Bilingual Hindi (`hi`) and English (`en`) UI string dictionaries; product records themselves carry `name_en` and `name_hi`.

### 3.2 Key Mobile Architecture Rules
- Zero web build target; Expo configured strictly for Android.
- No image components in customer catalog rows; lightweight text rendering ensures high speed on budget Android devices.
- Network-error resilience and idempotency keys on order submission and payment actions to prevent duplicate sends on weak shop/neighborhood connectivity.

---

## 4. Customer and Shopkeeper Role-Based Dashboard Architecture

One unified Android APK enforces role separation at **two layers**:

1. **UI Routing Layer (UX Separation):**
   - After login, the app inspects the authenticated user's verified role (`CUSTOMER` or `SHOPKEEPER`) from `/auth/me` / JWT claims.
   - `CUSTOMER` mounts only the Customer Navigator (Home, Catalog, Shopping List, Wishlists/Past Lists, Orders, Invoices & Udhaar, Notifications, Profile).
   - `SHOPKEEPER` mounts only the Shopkeeper Navigator (Order Dashboard, Walk-in POS, Billing & Adjustments, Udhaar Ledger, Products & Categories, Notifications, Store Profile).
   - Customer screens never render shopkeeper routes; shopkeeper registration is never shown on regular customer onboarding without the Admin Invitation Code flow.
2. **Backend Enforcement Layer (Security Boundary):**
   - UI routing is never trusted as security. Every FastAPI route declares an explicit role dependency (`require_customer` or `require_shopkeeper`), plus `store_id` ownership checks (`customer_id == current_user.id` for customer endpoints).

---

## 5. FastAPI Backend Architecture

### 5.1 Layered Modular Structure

The backend follows a **modular monolith** pattern separated cleanly by domain and responsibility:

1. **API Router Layer (`api/v1/routers/`):** HTTP routing, dependency injection, Pydantic request/response serialization, HTTP status mapping. No business logic or raw SQL inside routers.
2. **Auth & Security Dependencies (`core/security.py`, `api/deps.py`):** JWT signature/expiry validation, role enforcement (`CUSTOMER` vs. `SHOPKEEPER`), `store_id` resolution, Admin Invitation Code validation.
3. **Service Layer (`services/`):** Pure business workflows and transactional boundaries:
   - `auth_service`: OTP lifecycle, PIN hashing/verification, JWT issuance/revocation, account claiming for pre-created walk-in registered mobile numbers.
   - `catalog_service`: Bilingual categories/products, search, availability flags.
   - `list_service`: Shopping list drafts, custom product requests, wishlists, past-order cloning.
   - `order_service`: Order creation, `is_read` dashboard state, pre-invoice cancellation guard, shopkeeper notifications.
   - `billing_service`: Fulfilled quantity/unavailable review, server-side invoice total calculation, immutable invoice generation.
   - `adjustment_service`: Credit/Debit Adjustment Notes, audit history logging, balance recalculation.
   - `payment_service`: Cash/UPI recording, Razorpay order creation, cryptographic signature/webhook verification, invoice allocation, gateway fee expense logging.
   - `udhaar_service`: Customer-wise balance computation and ledger views.
   - `pos_service`: Walk-in POS flows (registered customer vs. generic Walk-in Cash Customer).
   - `ocr_service`: Open-source OCR extraction + immediate image deletion post-verification.
   - `notification_service`: In-app notification persistence + FCM delivery.
4. **Repository / ORM Layer (`models/`, `repositories/`):** Database models, indexed queries, and explicit row-level locking (`SELECT ... FOR UPDATE`) during financial mutations.
5. **Infrastructure & Cross-Cutting (`core/config.py`, `core/logging.py`, `core/errors.py`):** Typed environment settings, structured JSON logging (masking PINs/OTPs/tokens/secrets), and unified error envelope.

---

## 6. PostgreSQL Database Architecture

*(High-level table architecture here; exact columns, constraints, and ER diagram will be finalized in Phase 5.)*

### 6.1 Core Architectural Principles
- **Root Ownership & `store_id` Readiness:** `stores` is the **root ownership entity** (`id` primary key; `stores` does **not** reference itself via `store_id`). Every **dependent domain table** (`users`, `admin_invitation_codes`, `otp_verifications`, `fcm_device_tokens`, `customers`, `categories`, `products`, `wishlists`, `orders`, `invoices`, `invoice_adjustments`, `payments`, `udhaar_ledger_entries`, `gateway_expenses`, `notifications`, `notification_outbox`) carries a non-null `store_id` foreign key referencing `stores(id)` from Day 1, supporting Single-Store MVP cleanly and future separation under Dedicated Shop App Expansion.
- **Exact Currency Types:** All monetary fields use `NUMERIC(12, 2)`—never `FLOAT` or `REAL`.
- **Strict Entity Separation:**
  - `products` (Official Catalog Products) vs. `order_items` / `shopping_list_items` with nullable `product_id` + explicit `item_type` (`CATALOG` vs. `CUSTOM_REQUEST`).
  - `customers` (registered mobile-number accounts) vs. dedicated `is_walkin_cash_generic` record (`Walk-in Cash Customer`) strictly for 100% immediate cash walk-in bills (never mixed with registered accounts, never creates Udhaar entries or personal history).
  - `invoices` (immutable original invoices) vs. `invoice_adjustments` (Credit/Debit Adjustment Notes) vs. `payments` (invoice-allocated verified payments) vs. `gateway_expenses` (shopkeeper Razorpay charges).

### 6.2 Logical Table Groups
- **Root Store & Identity:** `stores` (root table, no self-referencing `store_id`), `users` (PIN hash, role, `store_id`), `admin_invitation_codes`, `otp_verifications`, `fcm_device_tokens`.
- **Customer & Catalog:** `customers` (unique `(store_id, mobile_number)` for registered customers, plus one isolated generic Walk-in Cash Customer record per store), `categories` (9 seeded + future custom), `products` (`name_en`, `name_hi`, `category_id`, `default_unit`, `is_available`, optional shopkeeper-internal price never exposed in customer DTOs).
- **Lists & Orders:** `wishlists`, `wishlist_items`, `orders` (`store_id`, `customer_id`, `is_read`, `is_cancelled`, `invoice_id`, `created_at` — **no order/packing/pickup status columns**), `order_items` (`item_type`, `product_id`, `custom_name`, `requested_qty`, `requested_unit`, `fulfilled_qty`, `is_available`, `line_amount`).
- **Billing, Adjustments & Udhaar:** `invoices` (immutable `original_total`, `store_id`, `customer_id`, `order_id` nullable for walk-ins, `is_walkin_cash_generic`), `invoice_adjustments` (`adjustment_type` CREDIT/DEBIT, `amount`, `reason`, `created_by`, `created_at`), `payments` (`invoice_id`, `customer_id`, `mode` CASH/UPI/RAZORPAY, `amount`, `verification_status`, `razorpay_order_id`, `razorpay_payment_id`, `verified_by`, `verified_at`), `udhaar_ledger_entries` (append-only credit/debit audit log for registered mobile-number customers only—never populated for generic walk-in cash bills), `gateway_expenses` (Razorpay fees borne by shopkeeper).
- **Notifications & Durable Outbox:** `notifications` (`store_id`, `recipient_user_id`, `type`, `reference_id`, `is_read`, `created_at`), `notification_outbox` (`store_id`, `notification_id`, `event_type`, `payload_json`, `delivery_status`, `retry_count`, `next_retry_at`, `last_error`, `created_at`).

---

## 7. Authentication, JWT, PIN and OTP Architecture

### 7.1 Dual-Credential Model
- **Regular Login:** `mobile_number` + numeric `PIN` (e.g., 4–6 digits, hashed via Argon2id or bcrypt).
- **Registration & PIN Recovery:** Requires **OTP verification** before setting/resetting a PIN.
- **Shopkeeper Onboarding:** Requires valid **Admin Invitation Code** (stored hashed in backend, single-use/expiring, bound to `store_id`) + Mobile + OTP + PIN. Random users cannot elevate to `SHOPKEEPER`.

### 7.2 OTP Delivery Pipeline (`Q-01`)
1. Backend generates cryptographically random OTP, stores **hashed OTP** with short expiry (e.g., 5 minutes) and max attempt counter (e.g., 5 tries) + per-number rate limit.
2. **Delivery Strategy:**
   - **Local Development (`ENV=local`):** Mock OTP adapter logs/returns test OTP safely only in dev mode (`DEBUG_MOCK_OTP`).
   - **Production:** Primary dispatch via **WhatsApp OTP provider**; if WhatsApp delivery fails or errors, automatic fallback to **SMS OTP provider** (exact production vendor `PENDING APPROVAL` — see Section 23).

### 7.3 JWT Lifecycle (Approved `ARCH-06` Specs — Phase 16)
- **Access Token:** Short-lived **15-minute** JWT signed with HS256 containing `sub` (`user_id`), `sid` (`user_sessions.id`), `role` (`CUSTOMER` | `SHOPKEEPER`), `store_id`, `type` (`"access"`), `iss`, `aud`, `jti`, `iat`, `nbf`, `exp`.
- **Refresh Token:** Longer-lived **30-day** opaque rotatable refresh token (`skrt_<session_id>.<secret>`) stored hashed in DB (`user_sessions`) with **mandatory rotation on every refresh** and **reuse detection** (revoking the affected session/token family upon stale-token replay), so **Logout**, **Token Reuse**, and **PIN Reset** immediately revoke active sessions.

---

## 8. Product Catalog and Shopping List Flow

1. **Catalog Browsing (Customer):**
   - Backend returns active categories (`Atta, Rice & Dal`, `Oil & Ghee`, `Spices`, `Snacks & Biscuits`, `Dairy Products`, `Beverages`, `Personal Care`, `Household`, `Others`, plus any custom categories added by shopkeeper) and bilingual products (`name_en`, `name_hi`, available units).
   - **API Projection Guarantee:** Customer catalog serializers strictly **omit** any internal shopkeeper price fields and **never** contain image URLs.
2. **Adding Catalog Items vs. Custom Requests:**
   - Catalog items: Customer enters free-form quantity + selects/enters unit (`kg`, `gram`, `litre`, `ml`, `packet`, `piece`, `dozen`, `bottle`, `box`, `bundle`, or custom text) and taps `+ Add`.
   - Missing items: Customer submits a **Custom Product Request** (`item_type = CUSTOM_REQUEST`, `product_id = NULL`, free-text name + quantity + unit). Custom items never auto-insert into `products`.
3. **Persistence Rules:**
   - Registered customers can save Shopping Lists as named **Wishlists** and one-tap copy items from Wishlists or past Orders back into an active Shopping List.

---

## 9. Order Creation and Notification Flow

1. Registered customer taps **Send to Shopkeeper** (with idempotency key).
2. Backend validates non-empty items and inside a single ACID transaction:
   - Creates `orders` row (`is_read = FALSE`, `is_cancelled = FALSE`, `invoice_id = NULL`) and `order_items` snapshots.
   - Inserts a `notifications` row for the shopkeeper (`type = NEW_ORDER`, `order_id`) and a durable `notification_outbox` record (`delivery_status = PENDING`).
3. Immediately post-commit (with background durable retry on failure), the outbox dispatcher delivers an **individual FCM push notification** to the shopkeeper's active device tokens.
4. Shopkeeper's common Order Dashboard displays all non-cancelled orders sorted newest-first with prominent **Unread** indicators and unread count badge.
5. **Pre-Invoice Cancellation:** If `invoice_id IS NULL` and `is_cancelled == FALSE`, the customer may cancel the order (`is_cancelled = TRUE`). Once billed, cancellation returns `409 Conflict`.
6. **Zero Status / Tracking Architecture:** No packing status, readiness status, or pickup tracking fields or endpoints exist anywhere in the system. Pickup coordination happens directly via tap-to-call phone numbers.

---

## 10. Manual Billing and Invoice Generation Flow

1. Shopkeeper opens an order (backend sets `is_read = TRUE`), sees customer name & phone (tap-to-call), official catalog items, and custom requests.
2. Shopkeeper reviews availability:
   - Updates `fulfilled_qty` / `fulfilled_unit` if partial stock is supplied.
   - Marks out-of-stock lines `is_available = FALSE` (locked to `0.00`).
3. For every available line (`is_available = TRUE`), shopkeeper manually enters `line_amount` (`>= 0.00`).
4. Android app computes live preview sum; on **Generate Final Invoice**, backend executes inside a single ACID transaction:
   - Locks the `orders` row (`SELECT ... FOR UPDATE`), verifies `!is_cancelled` and `invoice_id IS NULL`.
   - Re-calculates `original_total = SUM(available line_amounts)` server-side using `Decimal`.
   - Inserts an **immutable** `invoices` row (`invoice_number`, `original_total`, `store_id`, `customer_id`, `order_id`).
   - Links `orders.invoice_id = invoice.id`.
   - Appends an `INVOICE_CREATED` debit entry to `udhaar_ledger_entries` (for registered mobile-number customers).
   - Inserts customer `notifications` + durable `notification_outbox` (`INVOICE_GENERATED`) so the outbox worker delivers the FCM push reliably.
5. **Generic Walk-in Cash Invoice Exception:** When generating a walk-in POS invoice for the **Generic Walk-in Cash Customer** (100% immediate cash settlement only), backend enforces `cash_paid == original_total` in the same transaction and explicitly **skips** creating personal `udhaar_ledger_entries`, registered customer history, or customer FCM notifications.

---

## 11. Cash, UPI and Razorpay Payment Architecture

### 11.1 Core Trust Principle: Claims Are Never Verified Payments
- Customer assertions ("I paid via QR", client-side Razorpay SDK success callback, or screenshot claims) **never** alter `invoices`, `payments`, or `udhaar_ledger_entries`.

### 11.2 Payment Channels & Verification Paths
1. **Manual Cash (`CASH`):**
   - Customer hands cash to shopkeeper at counter/pickup.
   - Shopkeeper verifies cash receipt, opens the **specific invoice**, and records the payment (`verification_status = VERIFIED`, `verified_by = shopkeeper_user_id`).
2. **Shopkeeper UPI QR (`UPI`):**
   - Customer scans shopkeeper's UPI QR code and pays externally.
   - Shopkeeper verifies funds received in their UPI/bank app, then opens the **specific invoice** and records the UPI payment (`mode = UPI`, optional UPI ref/UTR, `verification_status = VERIFIED`).
3. **Razorpay Online (`RAZORPAY`):**
   - Customer selects a **specific invoice** and enters any valid chosen amount (`0 < amount <= invoice_remaining_due`, no extra gateway fee added).
   - Backend calls Razorpay Orders API (`amount` in paise) and creates a `PENDING` payment attempt.
   - Customer completes Razorpay checkout on Android.
   - Android sends `(razorpay_order_id, razorpay_payment_id, razorpay_signature)` to backend `/payments/razorpay/verify`, **and** Razorpay webhook (`payment.captured`) also hits `/webhooks/razorpay` (with webhook signature verification).
   - **Backend-Only Verification:** Using `RAZORPAY_KEY_SECRET` (HMAC-SHA256 signature verification + Razorpay Payment Fetch check), backend confirms `status == captured` and `amount` matches before atomically updating payment status to `VERIFIED` and crediting the invoice/Udhaar.
   - **Shopkeeper Business Expense Recording:** Backend fetches/computes Razorpay gateway fee + GST (from Razorpay payment/settlement details) and logs it in `gateway_expenses` as a **shopkeeper business expense**, leaving 100% of the customer's paid amount credited to their invoice.

---

## 12. Partial Payments and Udhaar Ledger Architecture

1. **Invoice-Allocated Payments:** Every verified payment references a specific `invoice_id` (`NOT NULL`). Multiple payments (e.g., ₹200 Cash + ₹300 Razorpay + ₹150 UPI) are supported against a single invoice.
2. **Dynamic Invoice Balance Formula:**
   $$\text{Net Invoice Payable} = \text{Original Invoice Total} + \sum \text{Debit Adjustments} - \sum \text{Credit Adjustments}$$
   $$\text{Invoice Remaining Due} = \text{Net Invoice Payable} - \sum \text{Verified Payments on Invoice}$$
3. **Customer-Wise Udhaar Ledger & Generic Walk-in Exception (Phase 54):**
   - Every registered mobile number (`customer_id`) has an isolated Udhaar ledger aggregated per invoice (`max(0.00, Net Payable - Verified Paid)`) and corroborated by append-only `udhaar_ledger_entries` rows (`INVOICE_DEBIT`, `PAYMENT_CREDIT`, `ADJUSTMENT_DEBIT`, `ADJUSTMENT_CREDIT`) posted inside the exact ACID transactions that finalize an invoice, record/verify Cash or UPI payments, or create Credit/Debit adjustments.
   - Zero-rupee invoices and `PENDING`/`REJECTED` UPI claims never post ledger rows; `CREDIT` adjustments reducing `Net Payable` below verified paid preserve non-negative Udhaar (`0.00`) while tracking `total_excess_credit` separately (`ledger_reconciled` verifies statement consistency against invoice snapshots).
   - **Generic Walk-in Cash Exception:** Invoices billed to the generic **Walk-in Cash Customer** (`is_walkin_cash_generic = TRUE`) are settled 100% in cash immediately (`remaining_due == 0.00`), cannot accept QR/UPI, partial payments, or Udhaar, and **never create personal `udhaar_ledger_entries` or registered customer history** (enforced by both service guards and PostgreSQL triggers).
   - Overpayment guard: Payment entry validates `amount <= current Invoice Remaining Due` (or if a subsequent Credit Adjustment creates a credit balance after full payment, the net balance clearly shows credit/advance on that customer's ledger without corrupting history or turning Udhaar negative).
4. **Notification:** Every verified payment for a registered customer writes `notifications` + `notification_outbox` (`PAYMENT_RECORDED`) in the commit transaction for durable FCM delivery.
5. **Invoice Payment Status Derivation & Excess Credit Handling (Phases 52–53):** Derived authoritatively from `Net Invoice Payable`, `Verified Payments`, and `Pending UPI Claims` (while keeping per-transaction `Payment.verification_status` separate as `PENDING | VERIFIED | REJECTED | FAILED`):
   - `EXCESS_PAID` when `Verified Paid > Net Invoice Payable`: `Outstanding Balance` is clamped to `0.00` (never negative), `Excess Verified Payment = Verified Paid - Net Invoice Payable` is reported separately (`has_excess_payment = TRUE`), original payment rows stay preserved without automatic refunds or an unapproved wallet, and the invoice is **not** marked `PAID`.
   - `PAID` when `Verified Paid == Net Invoice Payable` (`Outstanding Balance == 0.00`, `Excess == 0.00`).
   - `PARTIALLY_PAID` when `Verified Paid > 0.00` and `Outstanding Balance > 0.00` (preserved even if additional `PENDING` UPI claims exist; pending totals are shown separately).
   - `PENDING_VERIFICATION` when `Verified Paid == 0.00`, `Outstanding Balance > 0.00`, and `Pending UPI > 0.00`.
   - `UNPAID` when `Verified Paid == 0.00`, `Pending UPI == 0.00`, and `Outstanding Balance > 0.00`.
   - **Automatic Recalculation Triggers:** Every verified Cash recording, UPI `VERIFIED` or `REJECTED` decision, and approved `CREDIT` or `DEBIT` `InvoiceAdjustment` runs under `SELECT ... FOR UPDATE` row locking and recomputes directly from `invoices`, `invoice_adjustments`, and `payments`.

---

## 13. Credit/Debit Adjustment Note Architecture

1. **Immutability Guarantee:** Original `invoices` rows and `payments` rows are **never deleted or updated** to fix billing mistakes.
2. **Adjustment Note Flow (`Q-04`):**
   - Shopkeeper selects any finalized invoice (even if **partially paid or fully paid**) and creates an `invoice_adjustments` record:
     - `adjustment_type`: `DEBIT` (increases bill, e.g., missed item/undercharged) or `CREDIT` (reduces bill, e.g., overcharged/returned item).
     - `amount`: Positive `NUMERIC(12, 2)` value.
     - `reason`: Mandatory text explanation.
     - `created_by`, `created_at`, and immutable audit metadata (`action_history`).
   - Backend prevents a `CREDIT` adjustment from making `Net Invoice Payable < 0.00`.
   - For **registered mobile-number customers**, inside the same ACID transaction, backend appends an `ADJUSTMENT_CREDIT` / `ADJUSTMENT_DEBIT` entry to `udhaar_ledger_entries` and recalculates the invoice's remaining due and customer's Udhaar balance.
3. **Generic Walk-in Cash Customer Exception:**
   - Credit/Debit Adjustment Notes are still supported for **generic walk-in cash invoices** (`is_walkin_cash_generic = TRUE`), preserving the immutable original invoice, original cash payment record, and full audit trail (`reason`, `amount`, `date`, `created_by`, and `action_history`).
   - Adjustments on generic walk-in cash invoices **must never** create personal `udhaar_ledger_entries`, registered customer history, or customer notifications (`notifications` / `notification_outbox`).
   - Backend recalculates the adjusted invoice's net payable and balance (`Net Invoice Payable` vs. walk-in cash settlement/refund recorded at counter) strictly within that walk-in invoice record **without converting the Generic Walk-in Cash Customer into a credit/Udhaar account**.
4. **Customer Visibility:** Registered customers see original invoice totals, itemized Credit/Debit Adjustment Notes (with reason & date), payments made, and updated net balance.

---

## 14. Walk-in POS Billing and OCR Architecture

```mermaid
flowchart LR
    PosStart["Shopkeeper Opens Walk-in POS"] --> CustType{"Customer Type?"}
    CustType -->|"100% Immediate Cash Only, No Mobile"| GenericWalkin["Select Generic Walk-in Cash Customer (100% Cash Only, No History/Udhaar)"]
    CustType -->|"QR/UPI, Partial Pay, Udhaar, or Registered"| RegCust["Select Existing or Register Mobile Number (Compulsory for QR/UPI, Partial Pay & Udhaar)"]
    GenericWalkin --> EntryMode{"Entry Mode?"}
    RegCust --> EntryMode
    EntryMode -->|"Quick Manual"| ManualItems["Pick Catalog / Type Items + Enter Amounts"]
    EntryMode -->|"Handwritten List Photo"| UploadImg["Upload Image to FastAPI Backend"]
    UploadImg --> OCREngine["Open-Source OCR Extracts Candidate Items & Rates"]
    OCREngine --> VerifyUI["Shopkeeper Verifies & Edits All Items/Amounts"]
    VerifyUI --> DeleteImg["Backend Deletes Original OCR Image Immediately"]
    DeleteImg --> GenBill["Generate Walk-in Invoice (100% Cash for Generic; Cash/QR-UPI/Partial/Udhaar for Registered)"]
    ManualItems --> GenBill
```

### Key Architectural Rules for Walk-in POS & OCR
1. **Backend Open-Source OCR:** Handwritten list images are uploaded via `multipart/form-data` to FastAPI, processed by an **open-source OCR engine** (`PROPOSED`: PaddleOCR or Tesseract/EasyOCR — pending Phase 3/59 benchmark for Hindi/English handwriting), and returned as structured draft line items (`name`, `qty`, `amount`, `confidence`).
2. **Mandatory Shopkeeper Verification:** OCR output is purely a draft preview in UI state—it cannot directly create an invoice without shopkeeper review/edit and explicit **Generate Invoice** confirmation.
3. **Immediate Image Deletion:** Once shopkeeper confirms/verifies the billed items (or cancels/abandons the OCR session via TTL cleanup job), the backend deletes the original image file from temporary storage; only verified invoice data is persisted.
4. **Strict Customer Isolation & Payment Eligibility:**
   - **Generic Walk-in Cash Customer:** Strictly allowed **only for 100% immediate cash payment** (`mode = CASH`, `paid == invoice_total`). **QR/UPI payments, partial payments, and Udhaar are strictly prohibited** without a registered mobile-number customer. Generic walk-in cash invoices create **no personal Udhaar ledger entries, no personal profile, and no registered customer history**, and never link to any registered customer.
   - **Mobile-Number Customers:** A registered mobile number is **compulsory for QR/UPI payments, partial payments, and Udhaar**; all invoices, verified payments, and Udhaar entries tie strictly to that mobile number's account.

---

## 15. WhatsApp Invoice Sharing Architecture

1. **MVP Hybrid Approach (Android Share):**
   - Upon invoice finalization (or anytime from invoice detail), shopkeeper taps **Share via WhatsApp**.
   - App generates/fetches a clean **PDF Invoice** (showing Store details, Invoice #, Date, Itemized lines + amounts, Credit/Debit Adjustment Notes if any, Total, Paid, Remaining Balance) plus a concise **short text summary**.
   - Android Native Share Sheet (`expo-sharing` / Android `Intent.ACTION_SEND`) passes the PDF + summary text directly into WhatsApp/WhatsApp Business on the shopkeeper's phone for one-tap sending to the customer.
2. **Future Cloud API Extensibility (Phase 63 / Post-MVP):**
   - Backend defines a `WhatsAppNotifier` adapter interface (`MVP: disabled / manual Android share`, `Future: WhatsApp Business Cloud API` templates) so automated server-side WhatsApp notifications can be plugged in later without rewriting billing or order services.

---

## 16. Firebase Push Notification Architecture

1. **Device Token Lifecycle:**
   - On Android login/app launch, Expo/FCM retrieves the device's FCM registration token and registers it with FastAPI (`POST /notifications/devices`) tagged with `user_id`, `role`, and `store_id`. On logout, the token is deactivated.
2. **Notification Triggers:**
   - **To Shopkeeper (`NEW_ORDER`):** Every submitted customer order triggers an individual FCM notification + persisted in-app `notifications` row.
   - **To Registered Customer (`INVOICE_GENERATED`, `PAYMENT_RECORDED`):** Finalizing an invoice or verifying a payment triggers an FCM push + in-app `notifications` row.
3. **Transactional Outbox & Durable Retry Reliability:**
   - **Atomic Outbox Persistence:** Inside the **same ACID PostgreSQL transaction** that commits a new order, finalized invoice (registered customer), or verified payment (registered customer), FastAPI writes both the in-app `notifications` row and a `notification_outbox` row (`delivery_status = PENDING`, `retry_count = 0`).
   - **Zero Event Loss:** Because the domain mutation and outbox event commit together, a committed order, invoice, or payment **cannot permanently lose its notification event** if the app server restarts or FCM is temporarily unreachable.
   - **Durable Retry Worker:** A background dispatcher claims `PENDING` and retry-due `FAILED` outbox rows (`next_retry_at <= NOW()`), sends the FCM payload, marks `SENT` on acknowledgment, or increments `retry_count` with **exponential backoff** on transient FCM errors (moving to `FAILED_PERMANENT` with error alerting only after max retries, while the In-App Notification Center + unread badge remain permanently available from PostgreSQL).
   - **Generic Walk-in Cash Exception:** Generic Walk-in Cash Customer bills are anonymous counter cash sales and do not emit customer push notifications or outbox events.

---

## 17. Security and Financial Data Integrity

| Risk Area | Architectural Control |
|---|---|
| **Unauthorized Shopkeeper Access** | Shopkeeper signup requires server-validated **Admin Invitation Code**; RBAC middleware blocks `CUSTOMER` tokens from all `/shopkeeper/*` routes. |
| **PIN & OTP Abuse** | Argon2id/bcrypt PIN hashing; hashed OTPs with 5-min TTL; max 5 verification attempts; IP + mobile rate limiting on OTP send/login; mock OTP strictly guarded by `ENV=local`. |
| **Client Tampering on Billing** | Client only displays preview total; FastAPI recalculates invoice totals, adjustment impacts, and remaining dues from DB records inside ACID transactions. |
| **Fake Payment Claims** | Customer payment claims never mutate balances. Razorpay requires HMAC signature + server-side status check; Cash/UPI/QR requires authenticated shopkeeper confirmation. |
| **Double-Spend / Race Conditions** | `SELECT ... FOR UPDATE` row locking on `invoices` during payment verification and adjustment creation; unique constraint on `razorpay_payment_id` + API idempotency keys. |
| **Invoice Tampering** | Original `invoices` rows are immutable; corrections allowed solely via append-only `invoice_adjustments` (Credit/Debit Notes) with mandatory reason and audit log. |
| **OCR Image Leakage** | Uploaded images stored only in non-public temp directory, never served over HTTP, and deleted immediately upon verification (plus automated TTL cleanup for abandoned uploads). |
| **Secret Exposure** | `.env` excluded from Git; secrets never embedded in Expo client bundle (`EXPO_PUBLIC_*` restricted strictly to non-secret config like API base URL and Razorpay public key ID). |

---

## 18. API Communication Architecture

- **Protocol & Versioning:** REST over JSON (`HTTPS` in pilot/prod; local HTTP/LAN IP during local dev), prefixed under `/api/v1/`. Multipart `form-data` used only for OCR image upload (`POST /pos/ocr-extract`).
- **Standard Response & Error Envelope (`Phase 11`):**
  - Success: `{ "success": true, "data": ..., "message": "...", "request_id": "..." }`
  - Error: `{ "success": false, "error": { "code": "ERROR_CODE", "message": "...", "details": ... }, "request_id": "..." }`
- **Endpoint Domains:**
  - `/api/v1/auth/*` (OTP send/verify, customer register, shopkeeper activate via invite code, login, refresh, logout, PIN reset)
  - `/api/v1/customer/*` (store info, catalog, lists, wishlists, custom requests, orders, cancel order, invoices, Razorpay initiate/verify, Udhaar/payments, notifications)
  - `/api/v1/shopkeeper/*` (store profile, catalog & custom category CRUD, order dashboard & unread actions, billing & invoice generation, Credit/Debit adjustment notes, Cash/UPI recording, Udhaar ledger, gateway expenses, Walk-in POS & OCR extract/verify, notifications)
  - `/api/v1/webhooks/razorpay` (verified server-to-server Razorpay webhook)
- **Idempotency:** `Idempotency-Key` header supported on order submission, invoice generation, adjustment notes, and payment recording.

---

## 19. Local Development and Environment Architecture

- **Backend:** Local Python FastAPI (`uvicorn`) connecting to a local **PostgreSQL** instance; configuration managed via `.env` (with `.env.example` template committed, secrets never committed).
- **Mobile:** React Native + Expo running on Android Emulator or physical Android device (Expo Go / development build) over local LAN / `adb reverse` pointing to local FastAPI.
- **Local Dev Adapters:**
  - **OTP:** Mock OTP mode (`OTP_PROVIDER=mock`) logs OTP to local backend console for frictionless testing.
  - **Razorpay:** Razorpay **Test Mode** keys (`rzp_test_*`) for local payment and webhook verification testing.
  - **OCR:** Local open-source OCR engine running inside the FastAPI Python environment.
- **Hosting Deferral (`Q-08`):** No production server, domain, or cloud database is provisioned now; production deployment architecture is deferred to **Phase 70**.

---

## 20. Future Dedicated Shop App Expansion Architecture

```mermaid
flowchart LR
    subgraph ShopA["Shop A Dedicated Instance"]
        AppA["Branded Android App A (Shop A Config & Branding)"]
        ApiA["FastAPI Deployment A (store_id = A)"]
        DbA["PostgreSQL DB A (Shop A Data Only)"]
        AppA --> ApiA --> DbA
    end

    subgraph ShopB["Shop B Dedicated Instance"]
        AppB["Branded Android App B (Shop B Config & Branding)"]
        ApiB["FastAPI Deployment B (store_id = B)"]
        DbB["PostgreSQL DB B (Shop B Data Only)"]
        AppB --> ApiB --> DbB
    end
```

1. **White-Label Build Configurability:** Expo `app.config.ts` parameterizes app name, package ID (`applicationId`), icon, splash, and `API_BASE_URL` per shop so each shop receives its own **separate branded Android APK**.
2. **Infrastructure & Database Isolation:** Each shop runs its own **separate FastAPI backend deployment/configuration** and **separate PostgreSQL database**, guaranteeing 100% isolation of customers, products, orders, invoices, payments, and Udhaar records.
3. **No Shared Marketplace:** Customers interact strictly with that shop's dedicated app and backend—there is zero cross-shop customer marketplace or shared customer directory.
4. **Why `store_id` Is Retained:** Retaining `store_id` on every **dependent** domain table (referencing root `stores(id)`) and API service boundary keeps domain invariants clean, supports explicit store-level configuration, and preserves optional migration/separation flexibility without refactoring schemas later.

---

## 21. Data Flow Diagrams

### 21.1 Customer Order → Manual Billing → Invoice → Adjustment → Payment → Udhaar

```mermaid
sequenceDiagram
    participant C as Customer (Android App)
    participant API as FastAPI Backend
    participant DB as PostgreSQL
    participant FCM as Firebase FCM
    participant S as Shopkeeper (Android App)

    C->>API: POST /orders (catalog items + custom requests)
    API->>DB: Commit order + notifications + notification_outbox (PENDING)
    API->>FCM: Outbox worker pushes NEW_ORDER (durable retry on failure)
    FCM-->>S: Individual New Order Alert

    S->>API: GET /shopkeeper/orders/{id}
    API->>DB: Mark order is_read=true
    S->>API: POST /shopkeeper/orders/{id}/invoice (qty edits, unavailable flags, manual line amounts)
    API->>DB: Lock order, compute total, insert immutable Invoice + Udhaar debit + outbox (PENDING)
    API->>FCM: Outbox worker pushes INVOICE_GENERATED (durable retry on failure)

    opt Post-Invoice Mistake Correction
        S->>API: POST /shopkeeper/invoices/{id}/adjustments (CREDIT/DEBIT + reason + amount)
        API->>DB: Insert Adjustment Note + audit trail + update Udhaar balance
    end

    alt Customer Pays via Razorpay (Full or Partial)
        C->>API: POST /customer/invoices/{id}/razorpay/order (chosen amount)
        C->>API: POST /customer/payments/razorpay/verify (order_id, payment_id, signature)
        API->>API: Verify HMAC signature & Razorpay API status
        API->>DB: Insert VERIFIED payment + gateway_expenses + Udhaar credit + outbox (PENDING)
        API->>FCM: Outbox worker pushes PAYMENT_RECORDED (durable retry on failure)
    else Customer Pays Cash / Shopkeeper UPI QR
        S->>API: POST /shopkeeper/invoices/{id}/payments (CASH/UPI, amount)
        API->>DB: Insert VERIFIED payment + Udhaar credit + outbox (PENDING)
        API->>FCM: Outbox worker pushes PAYMENT_RECORDED (durable retry on failure)
    end
```

---

## 22. Important Architecture Decisions and Trade-offs

| Decision | Trade-off & Rationale |
|---|---|
| **Modular Monolith (FastAPI) over Microservices** | Faster development, single ACID transaction boundary for billing/payments/Udhaar, trivial local dev, and straightforward per-shop deployment in Dedicated Shop App Expansion. |
| **Single Unified APK with Role Routing over Two Separate APKs** | Cuts Android build, maintenance, and Expo upgrade effort in half while preserving clean Customer vs. Shopkeeper UX and strict backend RBAC. |
| **Backend Open-Source OCR over Client-Only OCR or Paid Cloud OCR** | Keeps OCR logic centralized, avoids per-scan cloud API bills during pilot, protects raw handwritten images by deleting them server-side post-verification, and enforces shopkeeper verification before billing. |
| **Immutable Invoices + Credit/Debit Adjustment Notes over Mutable Invoices** | Slightly more complex invoice balance query, but eliminates financial tampering/audit gaps and cleanly handles post-payment corrections. |
| **Android Share (MVP) + Pluggable Cloud API Interface for WhatsApp** | Zero Meta verification delays or per-message charges during MVP & 1-month pilot while keeping future Cloud API integration clean. |
| **Retaining `store_id` in Dedicated-DB Architecture** | Minimal column/index overhead now, while ensuring every query and future shop separation/migration stays cleanly scoped. |

---

## 23. Unresolved Technical Choices / Items Requiring Approval

Per Phase 2 rules, no unresolved technical choices have been silently finalized. All items below are **PROPOSED / PENDING APPROVAL** for **Phase 3 (Technology Stack & Development Environment)** or their respective implementation phases:

| ID | Technical Choice | Proposed Options | Status | Needed By |
|---|---|---|---|---|
| **ARCH-01** | **Open-Source OCR Engine** | **Proposed:** `PaddleOCR` (strong Hindi + English support) or `Tesseract OCR` (`pytesseract` + `hin+eng` traineddata) or `EasyOCR`. Compare RAM/CPU footprint vs. Hindi/English handwriting accuracy in local environment. | `PROPOSED / PENDING APPROVAL` | Phase 3 / Phase 59 |
| **ARCH-02** | **Production WhatsApp OTP & SMS Fallback Providers** | **Proposed:** Official WhatsApp Cloud API / BSP (e.g., Interakt / Gupshup / Meta Cloud API) for WhatsApp OTP + DLT-registered Indian SMS provider (e.g., MSG91 / Fast2SMS / Twilio) for SMS fallback; local dev uses mock OTP. | `PROPOSED / PENDING APPROVAL` | Phase 13 / Phase 70 |
| **ARCH-03** | **FastAPI ORM & PostgreSQL Driver Stack** | **Proposed:** `SQLAlchemy 2.0` (async with `asyncpg` or sync with `psycopg3`) + `Alembic` for schema migrations. | `PROPOSED / PENDING APPROVAL` | Phase 3 / Phase 6–9 |
| **ARCH-04** | **PDF Invoice Generation Mechanism** | **Approved Option A (Phase 49):** On-device PDF generation with `expo-print` from HTML receipt template + Android native Share Sheet via `expo-sharing` (no backend PDF generation). | `APPROVED (2026-12-17)` | Phase 48–49 |
| **ARCH-05** | **React Native Navigation & Client State Stack** | **Proposed:** `Expo Router` (or `React Navigation`) + `TanStack Query` (server cache) + `React Context` (auth/language) + `expo-secure-store` (JWT storage). | `PROPOSED / PENDING APPROVAL` | Phase 3 / Phase 20–24 |
| **ARCH-06** | **JWT Access/Refresh Token Lifetimes & PIN Rules** | **Approved:** 4–6 digit numeric PIN; **15-minute** JWT access token + **30-day** rotatable refresh token with mandatory rotation, reuse detection, and family/session revocation + server-side logout revocation; max **5** wrong PIN attempts before **15-minute** temporary lockout. | `APPROVED (2026-12-11)` | Phase 13–16 |
| **ARCH-07** | **Production Hosting, Domain, Server & DB Deployment (`Q-08`)** | Intentionally deferred per owner decision. | `DEFERRED TO PHASE 70` | Phase 70 |

---

## 24. Phase 2 Review & Approval Checklist

- [x] Read `PROJECT_ROADMAP.md`, `PHASE_01_REQUIREMENTS.md`, and `DEVELOPMENT_PROGRESS.md`.
- [x] Covered all 23 required architecture sections.
- [x] Included High-Level Architecture Diagram, Walk-in POS/OCR Flow, Dedicated Shop App Expansion Diagram, and End-to-End Sequence Diagram.
- [x] Enforced all critical Phase 1 rules (unified APK, per-mobile customer account, generic Walk-in Cash Customer, immutable invoices + Adjustment Notes, backend Razorpay verification, shopkeeper-borne gateway fees, OCR image deletion post-verification, no delivery/pickup/order status, Dedicated Shop App Expansion + `store_id`).
- [x] Marked all unresolved technical choices clearly as `PROPOSED / PENDING APPROVAL` or `DEFERRED TO PHASE 70`.
- [x] Zero application code created, zero packages installed, zero databases initialized, zero folders created.
- [ ] Project owner review and explicit approval to mark Phase 2 `COMPLETED` and proceed to Phase 3.
