# PHASE 1: FINAL PROJECT REQUIREMENTS & FEATURE DOCUMENTATION

> **Phase:** Phase 1 of 70 (Part 1 — Project Planning & Architecture)  
> **Status:** Synchronized with Owner-Confirmed Decisions (`1–15` & `Q-01`–`Q-08`) (`IN PROGRESS` — awaiting final owner review & approval)  
> **Authoritative Roadmap:** [PROJECT_ROADMAP.md](./PROJECT_ROADMAP.md)  
> **Progress Tracker:** [DEVELOPMENT_PROGRESS.md](./DEVELOPMENT_PROGRESS.md)

---

## 1. Document Purpose & Scope

This document defines the finalized functional requirements, user workflows, role permissions, payment and verification rules, non-functional requirements, scope exclusions, and confirmed project owner decisions (`1–15` and `Q-01`–`Q-08`) for the **Smart Kirana Android App** before beginning Phase 2 (System Architecture Design).

### 1.1 Product Vision & Expansion Architecture

- **Stage 1 — Single-Store MVP:** Build and deploy an Android-only mobile application (React Native + Expo, TypeScript) backed by Python FastAPI and PostgreSQL for one local Kirana store. Initial development uses local FastAPI and PostgreSQL; production hosting provider, domain, server, and database deployment decisions are deferred to Phase 70.
- **Stage 2 — One-Month Real-World Pilot:** Operate the MVP with one real shopkeeper for one month and refine usability and workflows based on actual store feedback.
- **Stage 3 — Dedicated Shop App Expansion:** In the future, expansion follows a dedicated-shop model with:
  - A **separate branded Android app** for each shop.
  - A **separate backend deployment/configuration**.
  - A **separate PostgreSQL database**.
  - **Complete isolation** of each shop's customers, products, orders, invoices, payments, and Udhaar records.
  - **No shared customer marketplace**.
  - Retention of `store_id` across core domain tables from Phase 5 onward for future separation.

### 1.2 Explicit Scope Exclusions (Strictly Out of Scope)

Per [PROJECT_ROADMAP.md](./PROJECT_ROADMAP.md) and owner-confirmed decisions, the following are **strictly excluded**:

1. **No Website / Web Storefront:** Android mobile application only (one unified Android APK with Customer and Shopkeeper role-based dashboards).
2. **No Product Catalog Images:** The product catalog must not use product images. *(Note: Temporary handwritten shopping-list image capture/upload is permitted strictly inside the Shopkeeper's Walk-in POS backend OCR billing workflow, and the original image must be deleted after verification.)*
3. **No Customer-Visible Catalog Prices:** Catalog products display bilingual Hindi + English names only—no prices are shown to customers. Billing is 100% manual by the shopkeeper.
4. **No Delivery Module:** No delivery rider management, delivery address routing, or delivery fee workflows.
5. **No Pickup Tracking or Order Status Feature:** There is **no** order status, packing status, readiness status, or pickup tracking feature. Customer and shopkeeper coordinate pickup directly by phone. *(Internal flags such as shopkeeper `is_read` unread tracking, pre-invoice cancellation, and invoice link are solely for dashboard unread management and billing integrity—not exposed as order/packing/pickup tracking statuses.)*
6. **No Unapproved Extra Features:** Do not add inventory warehouse accounting, barcode scanner hardware dependencies, loyalty points, or promotional engines unless explicitly approved later.

---

## 2. Confirmed Project Owner Decisions Summary

### 2.1 Core Product & Workflow Decisions (1–15)

| # | Area | Confirmed Decision |
|---|---|---|
| 1 | **Billing** | Fully manual. Shopkeeper enters the final amount for each product line. App calculates the total. |
| 2 | **Quantity Review** | Shopkeeper can adjust fulfilled quantity and mark products unavailable during order review/billing. |
| 3 | **Order Status & Tracking** | No order status, packing status, readiness status, or pickup tracking feature. |
| 4 | **Cancellation & Corrections** | Customer can cancel an order before invoice generation. Shopkeeper can correct post-invoice billing mistakes through a controlled correction process. |
| 5 | **App Structure & Shopkeeper Setup** | One Android APK with Customer and Shopkeeper role-based dashboards. Shopkeeper registration is restricted to authorized setup/invitation. |
| 6 | **Walk-in Handwritten List & QR Payment** | Shopkeeper can capture or upload a handwritten list image; OCR extracts product names and rates/amounts; shopkeeper must verify and edit OCR results before billing; app calculates total; customer pays using shopkeeper's QR code, and payment must be verified before recording it. |
| 7 | **Partial Payments** | Every payment (full or partial) must be allocated to a specific invoice. |
| 8 | **WhatsApp Integration** | Hybrid approach: MVP uses Android Share functionality for PDF invoice and short bill summary. Official WhatsApp Business Cloud API may be added later. |
| 9 | **Store Architecture** | Dedicated Shop App Expansion: separate branded Android app for each shop, separate backend deployment/configuration, separate PostgreSQL database, complete isolation of each shop's customers, products, orders, invoices, payments, and Udhaar, no shared customer marketplace, and retain `store_id` for future separation. |
| 10 | **Notifications** | Shopkeeper receives new-order notifications. Customers receive invoice-generation and payment-recorded notifications. |
| 11 | **Payments & Verification** | Manual Cash/UPI recording plus Razorpay online payments. Razorpay payments must be verified securely on the backend before updating the ledger. Customer payment claims are not equivalent to verified payments. |
| 12 | **Authentication** | Phone number + PIN for regular login; OTP for registration verification and PIN recovery. |
| 13 | **Customer Identity** | Every mobile number has a separate customer account, order history, invoice history, payment history, and Udhaar ledger. |
| 14 | **Catalog** | Bilingual Hindi + English product names, category-wise organization, no product images, and no prices visible to customers. Billing remains fully manual. |
| 15 | **Hosting** | Local backend and PostgreSQL development initially. Production hosting will be decided during Phase 70. |

### 2.2 Confirmed Technical & Operational Decisions (`Q-01` to `Q-08`)

| ID | Topic | Confirmed Decision |
|---|---|---|
| **Q-01** | **OTP Delivery** | WhatsApp OTP is the primary delivery channel, with SMS as fallback if WhatsApp delivery fails. Mock OTP is used during local development; a real OTP provider is used in production. OTP verification is required for registration and PIN recovery. |
| **Q-02** | **OCR Engine, Image Retention & Walk-in Records** | Use an open-source OCR solution and process uploaded handwritten shopping-list images through the backend. Shopkeeper must verify and edit OCR-extracted items/amounts before billing. Delete original OCR images after verification while preserving verified billing/transaction data. New/unregistered walk-in customers bringing only a handwritten list do not receive a permanent customer profile or shopping history; registered regular customers retain full history (lists, orders, invoices, payments, Udhaar) and can reuse previous lists. |
| **Q-03** | **Walk-in Cash Customer** | A walk-in customer can receive a full cash bill without providing a mobile number using a generic **Walk-in Cash Customer** record. Mobile number is compulsory for Udhaar or partial payment. Anonymous walk-in transactions must never be linked to registered customer accounts. |
| **Q-04** | **Invoice Corrections** | Never delete or overwrite an original invoice. Use separate **Credit/Debit Adjustment Notes** for corrections (allowed even after partial or full payment). Maintain an audit trail containing correction reason, amount, date, and action history. Recalculate outstanding balance and Udhaar after adjustments while preserving original invoice and payment history. |
| **Q-05** | **Razorpay Partial Payments & Fees** | Support partial Razorpay invoice payments (customers can pay any chosen valid amount against an invoice) and multiple payments against one invoice; remaining unpaid balance stays in the customer's Udhaar ledger. Razorpay payments must be verified securely by the backend before updating the ledger. Razorpay transaction/gateway charges are borne by the shopkeeper (never added as a separate checkout fee to the customer; shopkeeper may account for operating expenses in prices) and recorded as shopkeeper business expenses. |
| **Q-06** | **Shopkeeper Registration** | Random users must not be able to activate a Shopkeeper account. Shopkeeper registration/activation requires an authorized **Admin Invitation Code**, and only authorized shopkeepers can access the Shopkeeper dashboard. |
| **Q-07** | **Initial Categories & Standard Units** | Seed 9 initial categories (`Atta, Rice & Dal`, `Oil & Ghee`, `Spices`, `Snacks & Biscuits`, `Dairy Products`, `Beverages`, `Personal Care`, `Household`, `Others`) and 10 standard units (`kg`, `gram`, `litre`, `ml`, `packet`, `piece`, `dozen`, `bottle`, `box`, `bundle`). Customers can manually enter free-form quantities (e.g., `5 kg`, `2 litre`, `3 packets`). Shopkeeper can add custom products and categories later. Bilingual Hindi + English names, no images, no customer-visible prices. |
| **Q-08** | **Hosting & Deployment** | Initial development uses local FastAPI and PostgreSQL, with Android development via React Native and Expo. Do not select or purchase production hosting now; production hosting provider, domain, server, and database deployment decisions are deferred to **Phase 70**. |

---

## 3. User Roles & Permissions Matrix (RBAC)

One unified Android APK serves both **Customer** and **Shopkeeper** roles, routing users after login to their respective role-based dashboard.

| Feature / Capability Area | Customer | Shopkeeper | Rules & Constraints |
|---|---|---|---|
| **Registration & Login** | Self-register with Mobile Number + OTP verification (WhatsApp primary / SMS fallback / mock in dev) + set PIN; regular login via Mobile + PIN; PIN recovery via OTP; logout | Registration/activation requires an **authorized Admin Invitation Code** (random users blocked); login via Mobile + PIN; PIN recovery via OTP; logout | Unique mobile number per registered customer per store; JWT authentication |
| **Profile & Store Info** | Manage own name, preferred language (Hindi/English), view store contact details & call store | Manage store profile (store name, owner name, phone for pickup coordination, address, timings, UPI QR details) | Pickup coordination happens directly by phone |
| **Product Catalog** | Browse category-wise bilingual catalog (Hindi + English names), search, filter by category. **No images, no prices shown.** | Add, edit, activate/deactivate official catalog products, add custom categories/products, manage internal reference data (never shown to customers) | Official catalog products strictly separated from customer custom requests |
| **Shopping List & Custom Requests** | Manually enter free-form quantity + unit, tap `+ Add` on catalog products, add free-text **custom product requests** for unlisted items, edit/remove items, save/reuse wishlists & past lists | View submitted order line items (catalog items + custom requests); cannot modify customer's private draft lists or wishlists | Registered customers retain reusable shopping list history; custom requests stay scoped to orders/lists unless shopkeeper creates a catalog item |
| **Order Submission & Cancellation** | Submit shopping list ("Send to Shopkeeper"), cancel own order **only before invoice generation**, view submitted order history | Receive individual notification per new order, view common dashboard with **Unread/Read** state, view order & customer details, mark as read | **No order status, packing status, readiness status, or pickup tracking** |
| **Order Review, Billing & Corrections** | View finalized invoices, line-item breakdown, and any Credit/Debit Adjustment Notes | Adjust fulfilled quantities, mark items unavailable, manually enter final amount for every available line, auto-calculate total, generate immutable original invoice, issue **Credit/Debit Adjustment Notes** (even after partial/full payment) | Original invoices are never deleted or overwritten; full audit trail maintained |
| **Walk-in POS & OCR Billing** | No access | Open Walk-in POS, select registered customer, register new customer (mobile mandatory for Udhaar/partial payment), OR use generic **Walk-in Cash Customer** for full cash bills without mobile; quick-enter items OR upload handwritten list image for backend open-source OCR; verify & edit OCR output before billing | Original OCR image deleted after verification; anonymous walk-in bills never linked to registered accounts |
| **WhatsApp Invoice Sharing** | Receive shared PDF invoice and short summary via WhatsApp | Share generated PDF invoice + short bill summary to customer via Android Share (WhatsApp) in MVP (Cloud API optional later) | Hybrid WhatsApp approach |
| **Payments, Gateway Expenses & Udhaar Ledger** | View own unpaid/partially paid invoices, remaining balances, payment history, total Udhaar; make full, **partial**, or **multiple** Razorpay payments per specific invoice (no extra gateway fee added); pay via shopkeeper QR | Record verified Cash & UPI/QR payments allocated to a **specific invoice** (full/partial), view customer-wise Udhaar ledger, view Razorpay gateway charges recorded as shopkeeper business expenses | Customer payment claims never update the ledger; Razorpay verified securely on backend; gateway charges borne by shopkeeper |
| **Notifications** | Receive FCM & in-app notifications for **invoice generation** and **payment recorded**; view unread badge | Receive individual FCM & in-app notification for **every new order**; view unread badge | Scoped strictly to `store_id` and recipient |

---

## 4. Detailed Functional Requirements

### 4.1 Authentication, Identity & Store Setup (Phases 13–19)

- **FR-01 (Customer Registration with WhatsApp/SMS OTP + PIN):** A new customer registers using their **mobile number**, verifies ownership via **OTP** (WhatsApp OTP primary, SMS fallback if WhatsApp fails; mock OTP in local development, real OTP provider in production), sets a **numeric PIN**, and provides their name.
- **FR-02 (Shopkeeper Authorized Registration via Admin Invitation Code):** Random users must never be able to activate a Shopkeeper account. Shopkeeper registration/activation (Phase 14) strictly requires a valid **Admin Invitation Code** and enforces server-side verification before granting `SHOPKEEPER` role and dashboard access.
- **FR-03 (Login, PIN Recovery & Logout):** Regular login uses **Mobile Number + PIN** and issues secure JWT tokens. **Forgot PIN / PIN Recovery** requires **OTP** verification (WhatsApp primary / SMS fallback) before resetting the PIN. Logout clears client session and invalidates active session/refresh state as designed.
- **FR-04 (Registered Customer Identity vs. Generic Walk-in Cash Customer):**
  - Every registered mobile number has a **separate customer account** with its own saved shopping lists, order history, invoice history, payment history, and Udhaar ledger.
  - If a shopkeeper registers a customer by mobile number during walk-in billing and that customer later registers in-app with the same OTP-verified mobile number, they access that unified account.
  - Unregistered walk-in buyers paying 100% cash without a mobile number use a **generic Walk-in Cash Customer** record—never creating a permanent personal profile/shopping history and never linking to any registered customer account.
- **FR-05 (Role-Based Access Control & Unified APK):** One Android APK routes authenticated users to either the Customer or Shopkeeper dashboard based on verified role claims, with strict backend RBAC on every endpoint.
- **FR-06 (Customer & Store Profiles):** Registered customers manage their name and preferred language (Hindi/English). Authorized shopkeepers manage store profile information (store name, phone number for phone pickup coordination, address/landmark, timings, and UPI QR details).

### 4.2 Customer Interface & Bilingual Text-Only Catalog (Phases 26–30)

- **FR-07 (Customer Dashboard & Home Screen):** Simple, mobile-friendly dashboard displaying store contact info (with tap-to-call for pickup coordination), current Udhaar summary, unread notification badge, and quick navigation to Catalog, Active Shopping List, Saved Wishlists/Past Lists, Invoices, and Payments.
- **FR-08 (Hindi + English Language Support):** Full bilingual support across UI labels and product names.
- **FR-09 (Category-Wise Bilingual Catalog — No Images, No Prices):** Products are organized under categories, starting with 9 initial categories:
  1. `Atta, Rice & Dal`
  2. `Oil & Ghee`
  3. `Spices`
  4. `Snacks & Biscuits`
  5. `Dairy Products`
  6. `Beverages`
  7. `Personal Care`
  8. `Household`
  9. `Others`  
  Products display **Hindi and English names** with **zero product images** and **no customer-visible prices**.
- **FR-10 (Product Search & Category Filtering):** Customers can search official catalog products in English or Hindi and filter by category.

### 4.3 Official Catalog Products vs. Customer-Requested Custom Products (Phases 31–36)

The system strictly distinguishes **Official Catalog Products** from **Customer-Requested Custom Products**:

- **FR-11 (Official Catalog Products & Manual Quantity With Units):** Official catalog products are managed by the shopkeeper under structured categories and standard units (`kg`, `gram`, `litre`, `ml`, `packet`, `piece`, `dozen`, `bottle`, `box`, `bundle`). Customers manually enter free-form quantities with units (e.g., `5 kg`, `2 litre`, `3 packets`) and tap **`+ Add`**.
- **FR-12 (Customer-Requested Custom Products):** Free-text items entered by a customer when an item is missing from the official catalog (free-text product name, quantity, unit, optional note). Stored distinctly as custom requests on that customer's shopping list, wishlist, or order—they never automatically enter the official product catalog.
- **FR-13 (Shopping List / Cart Management):** Customers can view, edit quantities/units, or remove both official catalog items and custom product requests before sending.
- **FR-14 (Save Wishlist & Reuse Previous Shopping Lists):** Registered customers can save named wishlists and reuse both saved wishlists and previous submitted shopping lists/orders into a new editable shopping list.

### 4.4 Order Submission, Cancellation & Shopkeeper Notifications (Phases 37–42)

- **FR-15 (Send to Shopkeeper):** Registered customer submits the active shopping list (catalog items and/or custom requests) to the shopkeeper.
- **FR-16 (No Order Status / No Pickup Tracking):** Orders must **not** include order statuses, packing statuses, readiness statuses, or pickup/delivery tracking. Internally, an order only tracks `is_read` (Unread vs. Read in the shopkeeper dashboard), `is_cancelled` (pre-invoice cancellation), and invoice linkage.
- **FR-17 (Pre-Invoice Cancellation):** Customers may cancel an order **only before an invoice is generated** for it. Once invoiced, customer cancellation is disabled.
- **FR-18 (Individual New-Order Notification & Common Unread Dashboard):** Every new order triggers an **individual push + in-app notification** to the shopkeeper and appears in the common Shopkeeper Order Dashboard with **Unread** status and an unread count badge.
- **FR-19 (Order Details & Customer Info):** Shopkeeper views customer name, mobile number (tap-to-call for pickup coordination), timestamp, official catalog items, and clearly labeled custom product requests.

### 4.5 Shopkeeper Product Management, Billing & Invoice Corrections (Phases 43–49)

- **FR-20 (Shopkeeper Product & Category Management):** Shopkeeper can add, edit, and manage official bilingual products (Hindi + English), add custom products and custom categories in the future, and manage internal shopkeeper pricing notes (never visible to customers; never overriding manual billing).
- **FR-21 (Order Quantity Adjustment & Availability Review):** Shopkeeper can adjust fulfilled quantities and mark unavailable items as **Unavailable** during review before billing.
- **FR-22 (Fully Manual Line Amount Entry & Auto Total):** For each available item (catalog or custom), the shopkeeper manually enters the **final line amount**. The app calculates the bill total automatically, and the backend re-computes and validates the authoritative total server-side.
- **FR-23 (Immutable Original Invoice Generation & Customer Notification):** Shopkeeper generates the final invoice, locking the order against customer cancellation, posting the invoice amount to the customer's Udhaar ledger, and sending an **invoice-generation notification** to the customer. Original invoices are **never deleted or overwritten**.
- **FR-24 (Controlled Post-Invoice Corrections via Credit/Debit Adjustment Notes):**
  - Corrections after invoice generation are handled strictly through separate **Credit/Debit Adjustment Notes** linked to the original invoice—never by deleting or overwriting the original invoice.
  - Adjustments are permitted **even after partial or full payment** has been recorded.
  - Every adjustment records a full audit trail: **correction reason, adjustment type (Credit/Debit), amount, date/timestamp, acting shopkeeper, and action history**.
  - After each adjustment, the system automatically recalculates the invoice's net payable amount, remaining balance, and the customer's Udhaar balance while preserving original invoice and payment history.
- **FR-25 (Hybrid WhatsApp Invoice Sharing):** In MVP, shopkeeper shares a generated **PDF invoice** and a **short bill summary text** via Android Share targeting WhatsApp. Official WhatsApp Business Cloud API remains optional for future phases.

### 4.6 Payments, Verification, Razorpay & Udhaar Ledger (Phases 50–55, 65)

- **FR-26 (Strict Payment Verification — Claims Are Not Verified Payments):**
  - **Customer payment claims are never treated as verified payments** and must never update invoice balances or the Udhaar ledger.
  - **Cash / Direct UPI / Shopkeeper QR:** Payment is recorded only after the **shopkeeper verifies receipt** and explicitly records it against the target invoice.
  - **Razorpay Online Payments:** Client checkout callbacks are unverified claims only. **Razorpay verification must occur securely on the backend** (signature + payment/order verification via secret key/webhooks) before marking the payment `VERIFIED` and updating the ledger.
- **FR-27 (Invoice-Specific Full, Partial & Multiple Payments):**
  - Every payment (Cash, UPI/QR, or Razorpay) **must be allocated to a specific invoice**.
  - Customers can make **partial Razorpay payments** (paying any chosen valid amount `> 0` against an invoice) as well as **multiple payments** against the same invoice.
- **FR-28 (Razorpay Gateway Charges Rule):**
  - Razorpay transaction/gateway charges are **borne by the shopkeeper**, never added as a separate checkout fee to the customer.
  - Customers pay only their chosen invoice payment amount; shopkeepers may factor operating costs into product pricing.
  - Backend records Razorpay gateway fees separately as **shopkeeper business expenses** without reducing the customer's credited invoice payment amount.
- **FR-29 (Automatic Remaining Balance & Customer-Wise Udhaar Ledger):**
  - Each invoice computes its remaining balance dynamically from `Original Invoice Total +/- Credit/Debit Adjustment Notes - Verified Payments Allocated to Invoice`.
  - Any unpaid remainder automatically stays in that registered mobile number customer's **Udhaar ledger**.
  - Verified payments trigger a **payment-recorded notification** to the customer.

### 4.7 Walk-in Customer Billing, POS & Backend Open-Source OCR (Phases 56–60)

- **FR-30 (Walk-in POS Dashboard):** Fast counter billing interface for walk-in customers.
- **FR-31 (Registered Customer vs. Generic Walk-in Cash Customer):**
  - For **Udhaar or partial payment**, a customer **mobile number is compulsory** (selecting an existing customer or registering one on the spot).
  - For a **100% full cash bill** where the buyer does not provide a mobile number, shopkeeper uses a generic **Walk-in Cash Customer** record.
  - Anonymous walk-in transactions must **never** receive a permanent personal profile/shopping history and must **never** be linked to registered customer accounts.
- **FR-32 (Quick Entry & Backend Open-Source Handwritten List OCR):** Shopkeeper can enter items manually or capture/upload a handwritten shopping-list image:
  1. Image is sent to the **FastAPI backend** and processed using an **open-source OCR solution** to extract candidate product names and rates/amounts.
  2. Shopkeeper **must verify and edit** all OCR-extracted items, quantities, and line amounts before generating the invoice.
  3. Immediately after verification/billing, the **original OCR image is deleted** while verified billing and transaction records are preserved.
  4. Unregistered walk-in customers who only bring a handwritten list do not get a permanent customer profile or reusable shopping history.
- **FR-33 (Walk-in Invoice, QR Verification & Sharing):** Generates walk-in invoice, enforces QR/UPI/Cash verification before recording, records full cash or mobile-linked Udhaar/partial payment, and supports WhatsApp PDF + summary sharing.

---

## 5. Major End-to-End Workflows

### Workflow 1: Registration, Login, Shopkeeper Activation & PIN Recovery
1. User opens the unified Android APK and selects Hindi or English.
2. **Customer Registration:** Enters Name + Mobile Number → receives OTP (**WhatsApp OTP primary**, **SMS fallback** if WhatsApp fails; **mock OTP** in local dev) → verifies OTP → sets Login PIN → backend creates/links account for that mobile number (`role = CUSTOMER`) and issues JWT.
3. **Shopkeeper Activation:** Requires entering a valid **Admin Invitation Code** alongside verified registration details; unauthorized users cannot activate `SHOPKEEPER` role.
4. **Regular Login:** Mobile Number + PIN → backend verifies PIN hash → issues JWT + registers FCM device token → routes to Customer or Shopkeeper dashboard.
5. **PIN Recovery:** User taps *Forgot PIN* → verifies OTP (WhatsApp primary / SMS fallback) → sets new PIN.

### Workflow 2: Bilingual Product Catalog & Search (No Images, No Prices)
1. Customer opens **Catalog**.
2. App displays the category-wise list (starting with the 9 initial categories) showing **Hindi + English product names**—no images and no prices.
3. Customer filters by category or searches by English/Hindi text to find official catalog products.

### Workflow 3: Shopping List & Custom Product Requests
1. For an **official catalog product**, customer enters free-form quantity with unit (e.g., `5 kg`, `2 litre`, `3 packets` using standard or entered units) and taps **`+ Add`**.
2. For an unlisted item, customer adds a **Custom Product Request** (free-text name, quantity, unit, optional note), clearly separated from official catalog products.
3. Customer reviews, edits quantities/units, or removes items in the Shopping List.

### Workflow 4: Wishlist & Previous Shopping Lists (Registered Customers)
1. Registered customer saves an active shopping list as a named **Wishlist**.
2. Customer can open **Saved Wishlists & Previous Shopping Lists**, select any saved wishlist or previous order, and load it into a fresh editable shopping list for quick reuse.

### Workflow 5: Order Submission, Cancellation & Shopkeeper Notifications
1. Customer taps **Send to Shopkeeper**.
2. Backend creates the order (`is_read = false`, `is_cancelled = false`, `invoice_id = null`), clears the active draft list, and sends an **individual FCM + in-app notification** to the shopkeeper.
3. Order appears at the top of the Shopkeeper Order Dashboard marked **Unread**.
4. **Cancellation (Pre-Invoice Only):** Customer can cancel the order anytime before the shopkeeper generates an invoice; once invoiced, cancellation is disabled.

### Workflow 6: Order Review, Quantity Adjustment & Availability
1. Shopkeeper opens an unread order (marking it **Read**).
2. View displays customer name, tap-to-call phone number (for phone pickup coordination), official catalog items, and custom requests—with **no order/packing/readiness/pickup status UI**.
3. Shopkeeper adjusts fulfilled quantities and marks out-of-stock items **Unavailable**.

### Workflow 7: Manual Billing, Immutable Invoice & Credit/Debit Adjustment Notes
1. Shopkeeper manually enters the final line amount for every available item; app auto-calculates the total.
2. Shopkeeper taps **Generate Final Invoice**; backend recalculates total server-side in a transaction, stores an **immutable original invoice**, updates customer Udhaar, and sends an **invoice-generation notification** to the customer.
3. **Post-Invoice Correction:** Even after partial or full payment, shopkeeper can issue a separate **Credit/Debit Adjustment Note** with mandatory reason, amount, and date. Original invoice and payment history stay intact, audit history is logged, and invoice/Udhaar balances recalculate automatically.

### Workflow 8: Cash, Shopkeeper QR/UPI, Razorpay Partial Payments & Fees
1. **Cash / Shopkeeper QR UPI:** Customer pays Cash or scans the shopkeeper's UPI QR. Only after the **shopkeeper verifies receipt** does the shopkeeper record the payment against a **specific invoice** (full or partial).
2. **Razorpay Online Payment:** Customer selects a specific invoice, enters any valid chosen amount (full or partial; multiple payments supported per invoice), and pays via Razorpay **without any added gateway fee**. Backend verifies Razorpay signature/status securely before marking `VERIFIED`, crediting the full paid amount to the invoice/Udhaar, and recording Razorpay gateway charges separately as **shopkeeper business expenses**.
3. Backend sends a **payment-recorded notification** to the customer.

### Workflow 9: Customer-Wise Udhaar Ledger
1. Every registered mobile number maintains an isolated Udhaar ledger summarizing original invoices, Credit/Debit Adjustment Notes, verified invoice-allocated payments, and net remaining due.
2. Shopkeeper views customers with outstanding Udhaar and drills into invoice-level balances; registered customers view their own invoices, adjustments, payment history, and remaining Udhaar.

### Workflow 10: Walk-in Customer Billing, Open-Source OCR & Generic Cash Sales
1. Shopkeeper opens **Walk-in POS**:
   - Selects a **registered customer** (or registers a new customer with mobile number—**compulsory for Udhaar or partial payment**), **OR**
   - Selects the generic **Walk-in Cash Customer** for a **100% full cash bill** without a mobile number (never linked to registered accounts, no personal profile/history created).
2. Shopkeeper enters items manually **OR** captures/uploads a handwritten list image → **backend open-source OCR** extracts product names and rates/amounts → shopkeeper **verifies and edits** items/amounts → **original OCR image is deleted after verification**.
3. App calculates total; shopkeeper generates walk-in invoice and records verified Cash/QR payment (or mobile-linked Udhaar/partial payment).

### Workflow 11: Hybrid WhatsApp Invoice Sharing
1. On any finalized invoice, shopkeeper taps **Share on WhatsApp**.
2. MVP generates a **PDF invoice** and **short bill summary text** and opens Android Share targeting WhatsApp.
3. Official WhatsApp Business Cloud API remains deferred/optional for future phases.

---

## 6. Non-Functional Requirements

### 6.1 Security, Privacy & Payment Safety
- **OTP & PIN Security:** Numeric PINs hashed with Argon2id/bcrypt; OTPs rate-limited with short TTL; mock OTP strictly restricted to local development environment (`ENV=local`/`dev`).
- **Admin Invitation Code Security:** Shopkeeper onboarding protected by cryptographically strong, single-use or time-bound Admin Invitation Codes validated server-side; zero public self-elevation to `SHOPKEEPER`.
- **Backend-Only Razorpay Verification:** `RAZORPAY_KEY_SECRET` and webhook secrets live exclusively in backend environment variables. Client callbacks never credit ledgers without backend signature/API verification.
- **Claims vs. Verified Payments:** Customer claims never mutate financial balances.
- **OCR Image Privacy:** Uploaded handwritten list images are deleted automatically once shopkeeper verification completes, retaining only structured verified billing data.
- **Secrets Management:** All credentials (DB, JWT, FCM, WhatsApp/SMS OTP providers, Razorpay) stay in environment variables—never in Git or APK code.

### 6.2 Financial & Data Integrity
- Exact decimal arithmetic (`NUMERIC(12, 2)` in PostgreSQL, `Decimal` in Python—never `float`).
- ACID database transactions with row-level locking for invoices, Credit/Debit Adjustment Notes, invoice-specific partial/multiple payments, gateway expense logging, and Udhaar recalculations.
- **Append-Only Financial Auditability:** Original invoices and verified payments are never deleted or overwritten; corrections use Credit/Debit Adjustment Notes with full audit history (reason, amount, date, action history).
- Strict isolation between registered customer accounts, generic Walk-in Cash Customer transactions, official catalog products, and customer custom product requests.

### 6.3 Usability & Performance
- Clean, beginner-friendly Android UI in Hindi and English with zero catalog images and zero customer-facing prices.
- Fast backend open-source OCR processing with mandatory review/edit confirmation step before billing.

### 6.4 Maintainability & Store Isolation Architecture
- Local FastAPI + PostgreSQL and React Native + Expo for development; production hosting/domain/deployment deferred to **Phase 70**.
- Schema retains `store_id` across core domain tables from Phase 5 onward while remaining cleanly structured for future **Dedicated Shop App Expansion** (separate branded Android app, separate backend deployment/configuration, separate PostgreSQL database, complete data isolation, and no shared customer marketplace).

---

## 7. Deferred & Pending Items

All previously open questions `Q-01` through `Q-07` are now **resolved and confirmed**. Only **Q-08** remains intentionally deferred per owner decision:

| ID | Topic | Status | Target Phase | Notes |
|---|---|---|---|---|
| **Q-08** | **Production Hosting, Domain, Server & DB Deployment** | DEFERRED BY OWNER | Phase 70 | Local FastAPI + PostgreSQL used during development; production hosting decisions deferred to Phase 70. |

---

## 8. Phase 1 Review & Approval Checklist

- [x] Read `PROJECT_ROADMAP.md`, `DEVELOPMENT_PROGRESS.md`, and `PHASE_01_REQUIREMENTS.md`.
- [x] Synchronized all 15 core decisions and all `Q-01`–`Q-08` decisions cleanly without creating duplicate files.
- [x] Documented WhatsApp primary / SMS fallback / local mock OTP rules (`Q-01`).
- [x] Documented backend open-source OCR, mandatory verification/editing, original image deletion, and walk-in vs. registered customer history rules (`Q-02`, `Q-03`).
- [x] Documented immutable original invoices + Credit/Debit Adjustment Notes with full audit trail even post-payment (`Q-04`).
- [x] Documented partial/multiple Razorpay invoice payments with backend verification and shopkeeper-borne gateway fees logged as business expenses (`Q-05`).
- [x] Documented Admin Invitation Code requirement for Shopkeeper activation (`Q-06`).
- [x] Documented exact 9 initial categories, 10 standard units, free-form quantity entry, and future custom categories/products (`Q-07`).
- [x] Deferred production hosting to Phase 70 (`Q-08`).
- [x] Preserved 12 Parts, 70 Phase numbers/names/order, and all exclusions (no website, no catalog images, no customer prices, no delivery/pickup/order status).
- [x] Synchronized expansion model ("Dedicated Shop App Expansion") and per-mobile-number customer account rules across `PROJECT_ROADMAP.md` and `PHASE_01_REQUIREMENTS.md`.
- [ ] Project owner final review and explicit approval to mark Phase 1 `COMPLETED` and start Phase 2.
