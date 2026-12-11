# SMART KIRANA — POSTGRESQL DATABASE ARCHITECTURE & ENTITY RELATIONSHIP DESIGN

> **Phase:** Phase 5 — Database Architecture & Entity Relationship Design (Part 1)  
> **Status:** Draft for Project Owner Review (`IN PROGRESS` — do not create tables, migrations, or code until approved)  
> **Authoritative Roadmap:** [PROJECT_ROADMAP.md](./PROJECT_ROADMAP.md)  
> **Approved Requirements:** [PHASE_01_REQUIREMENTS.md](./PHASE_01_REQUIREMENTS.md)  
> **Approved Architecture:** [PHASE_02_ARCHITECTURE.md](./PHASE_02_ARCHITECTURE.md)  
> **Progress Tracker:** [DEVELOPMENT_PROGRESS.md](./DEVELOPMENT_PROGRESS.md)

---

## 1. Database Architecture Overview

This document defines the production-oriented **PostgreSQL 19.0** relational schema and Entity Relationship Design for the **Smart Kirana Android App**.

- **Single-Store MVP to Dedicated Shop App Expansion:** The schema starts cleanly for one Kirana store (Single-Store MVP and one-month real-world pilot). Under the approved **Dedicated Shop App Expansion** model, future shops each receive a **separate branded Android APK**, **separate backend deployment/configuration**, and **separate PostgreSQL database**—with zero shared customer marketplace.
- **Root Store Ownership & `store_id` Readiness:** `stores` is the root ownership table (`id` primary key; `stores` does **not** carry a self-referencing `store_id`). Every dependent domain table includes a `NOT NULL` `store_id` foreign key referencing `stores(id)` from Day 1 to enforce clean tenant boundaries and future separation compatibility.
- **Scope Strictness:** The schema excludes product catalog images, customer-visible catalog prices, delivery modules, order/packing/readiness statuses, and pickup-tracking columns.

---

## 2. Database Design Principles

1. **PostgreSQL First-Class Types:** Use `NUMERIC(12, 2)` for all currency amounts (never `FLOAT`/`REAL`), `NUMERIC(10, 3)` for item quantities, `TIMESTAMPTZ` (UTC) for all timestamps, `BOOLEAN` for explicit flags, and `TEXT`/`VARCHAR` with length bounds where appropriate.
2. **ACID Transactional Integrity:** Invoice generation, Credit/Debit Adjustment Notes, Razorpay/Cash/UPI payment verification, gateway fee recording, and Udhaar ledger updates execute inside atomic PostgreSQL transactions using row-level locks (`SELECT ... FOR UPDATE`).
3. **Immutability & Append-Only Financial Auditing:** Original `invoices` and verified `payments` are never deleted or overwritten. Post-invoice mistakes are corrected exclusively via separate `invoice_adjustments` (Credit/Debit Adjustment Notes) with full `invoice_adjustment_audit_logs`.
4. **Strict Entity Separation:**
   - **Official Catalog Products (`products`)** vs. **Customer-Requested Custom Products** (`item_type = 'CUSTOM_REQUEST'` with `product_id IS NULL`).
   - **Registered Mobile-Number Customers** (`is_walkin_cash_generic = FALSE`, compulsory `mobile_number`) vs. **Generic Walk-in Cash Customer** (`is_walkin_cash_generic = TRUE`, `mobile_number IS NULL`, strictly 100% immediate cash sales only, zero Udhaar entries, zero personal history, zero notifications).
5. **No Silent Approval of Unresolved Choices:** Any non-finalized physical/technical detail (e.g., `UUID` vs. `BIGINT` primary keys) is explicitly flagged as `PROPOSED / PENDING APPROVAL` in Section 22.

---

## 3. Entity Identification and Classification

The schema consists of **24 relational tables** (1 root `stores` table + **23 dependent tables**) grouped into 6 cohesive domains:

| Domain | Tables | Purpose |
|---|---|---|
| **1. Store, Identity & Security** | `stores`, `users`, `user_sessions`, `admin_invitation_codes`, `otp_verifications` | Root store record, unified Customer/Shopkeeper auth (Phone + PIN), JWT refresh sessions, Admin Invitation Code shopkeeper activation, WhatsApp/SMS/Mock OTP verification |
| **2. Customer & Bilingual Catalog** | `customers`, `categories`, `products` | Per-mobile-number customer profiles + 1 generic Walk-in Cash Customer per store; 9 seeded + future custom bilingual categories; bilingual image-free catalog |
| **3. Shopping Lists & Wishlists** | `shopping_lists`, `shopping_list_items` | Active carts and named reusable wishlists supporting both catalog items and custom product requests |
| **4. Orders (No Status/Tracking)** | `orders`, `order_items` | App orders with `is_read` & pre-invoice `is_cancelled` flags only, requested vs. fulfilled quantities, availability flags, manual line amounts |
| **5. Billing, Walk-in POS, Adjustments & Udhaar** | `invoices`, `invoice_items`, `ocr_sessions`, `invoice_adjustments`, `invoice_adjustment_audit_logs`, `payments`, `gateway_expenses`, `udhaar_ledger_entries` | Immutable original invoices (app + walk-in POS), backend OCR session tracking (no raw image stored), Credit/Debit Adjustment Notes + audit log, invoice-allocated verified payments, shopkeeper Razorpay fees, append-only Udhaar ledger |
| **6. Notifications & Sharing** | `fcm_device_tokens`, `notifications`, `notification_outbox`, `whatsapp_share_logs` | Android FCM token registry, in-app Notification Center, durable transactional outbox with retries, WhatsApp PDF/summary share tracking |

---

## 4. Complete Entity Relationship Diagram (ERD)

```mermaid
erDiagram
    STORES ||--o{ USERS : owns
    STORES ||--o{ USER_SESSIONS : owns
    STORES ||--o{ ADMIN_INVITATION_CODES : issues
    STORES ||--o{ OTP_VERIFICATIONS : scopes
    STORES ||--o{ CUSTOMERS : owns
    STORES ||--o{ CATEGORIES : owns
    STORES ||--o{ PRODUCTS : owns
    STORES ||--o{ SHOPPING_LISTS : owns
    STORES ||--o{ SHOPPING_LIST_ITEMS : owns
    STORES ||--o{ ORDERS : owns
    STORES ||--o{ ORDER_ITEMS : owns
    STORES ||--o{ OCR_SESSIONS : owns
    STORES ||--o{ INVOICES : owns
    STORES ||--o{ INVOICE_ITEMS : owns
    STORES ||--o{ INVOICE_ADJUSTMENTS : owns
    STORES ||--o{ INVOICE_ADJUSTMENT_AUDIT_LOGS : owns
    STORES ||--o{ PAYMENTS : owns
    STORES ||--o{ GATEWAY_EXPENSES : owns
    STORES ||--o{ UDHAAR_LEDGER_ENTRIES : owns
    STORES ||--o{ FCM_DEVICE_TOKENS : owns
    STORES ||--o{ NOTIFICATIONS : owns
    STORES ||--o{ NOTIFICATION_OUTBOX : owns
    STORES ||--o{ WHATSAPP_SHARE_LOGS : owns

    USERS ||--o{ USER_SESSIONS : has
    USERS ||--o{ FCM_DEVICE_TOKENS : registers
    USERS ||--o{ ADMIN_INVITATION_CODES : redeems
    USERS ||--o| CUSTOMERS : links_profile
    USERS ||--o{ OCR_SESSIONS : uploads
    USERS ||--o{ INVOICES : generates
    USERS ||--o{ INVOICE_ADJUSTMENTS : creates
    USERS ||--o{ PAYMENTS : records
    USERS ||--o{ NOTIFICATIONS : receives
    USERS ||--o{ WHATSAPP_SHARE_LOGS : shares

    CATEGORIES ||--o{ PRODUCTS : categorizes

    CUSTOMERS ||--o{ SHOPPING_LISTS : owns
    CUSTOMERS ||--o{ ORDERS : places
    CUSTOMERS ||--o{ INVOICES : billed_to
    CUSTOMERS ||--o{ PAYMENTS : makes
    CUSTOMERS ||--o{ UDHAAR_LEDGER_ENTRIES : has_ledger

    SHOPPING_LISTS ||--o{ SHOPPING_LIST_ITEMS : contains
    PRODUCTS ||--o{ SHOPPING_LIST_ITEMS : referenced_in

    ORDERS ||--|{ ORDER_ITEMS : contains
    PRODUCTS ||--o{ ORDER_ITEMS : referenced_in
    ORDERS |o--o| INVOICES : billed_as

    INVOICES ||--|{ INVOICE_ITEMS : contains
    ORDER_ITEMS |o--o| INVOICE_ITEMS : fulfills
    PRODUCTS ||--o{ INVOICE_ITEMS : referenced_in
    OCR_SESSIONS |o--o| INVOICES : produces

    INVOICES ||--o{ INVOICE_ADJUSTMENTS : adjusted_by
    INVOICE_ADJUSTMENTS ||--|{ INVOICE_ADJUSTMENT_AUDIT_LOGS : audited_in
    INVOICES ||--o{ PAYMENTS : settled_by
    PAYMENTS ||--o| GATEWAY_EXPENSES : incurs
    INVOICES ||--o{ UDHAAR_LEDGER_ENTRIES : generates
    INVOICES ||--o{ WHATSAPP_SHARE_LOGS : shared_via

    NOTIFICATIONS ||--|| NOTIFICATION_OUTBOX : queued_in
```

---

## 5. Table-by-Table Schema Design

> **Key Type Note (`DB-01` — `APPROVED`):** Primary and foreign keys below use PostgreSQL `UUID` generated authoritatively via PostgreSQL 19 native `uuidv7()` (`DEFAULT uuidv7()`, approved `2026-12-11`; no Python-side `uuid.uuid4` defaults). See Section 22.

### 5.1 `stores` (Root Ownership Table)
Stores configuration and public contact details for the Kirana store. **Does not contain a `store_id` column.**

| Column | Type | Constraints | Purpose |
|---|---|---|---|
| `id` | `UUID` | `PK` | Root store identifier referenced as `store_id` by all dependent tables |
| `name_en` | `VARCHAR(150)` | `NOT NULL` | Store name in English |
| `name_hi` | `VARCHAR(150)` | `NULL` | Store name in Hindi |
| `owner_name` | `VARCHAR(120)` | `NOT NULL` | Shopkeeper / owner display name |
| `phone_number` | `VARCHAR(20)` | `NOT NULL` | Store phone for customer pickup coordination |
| `address_line` | `TEXT` | `NOT NULL` | Physical shop address / landmark |
| `opening_hours` | `VARCHAR(150)` | `NULL` | Store timings shown on Customer Home screen |
| `upi_id` | `VARCHAR(100)` | `NULL` | Shopkeeper UPI ID for QR/UPI counter payments |
| `upi_display_name` | `VARCHAR(120)` | `NULL` | Payee display label for UPI QR info |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Store active flag |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Creation timestamp |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Last update timestamp |

### 5.2 `users`
Authentication identities for both `CUSTOMER` and `SHOPKEEPER` roles.

| Column | Type | Constraints | Purpose |
|---|---|---|---|
| `id` | `UUID` | `PK` | User primary key |
| `store_id` | `UUID` | `NOT NULL, FK -> stores(id)` | Store ownership scope |
| `role` | `VARCHAR(20)` | `NOT NULL, CHECK (role IN ('CUSTOMER','SHOPKEEPER'))` | RBAC role |
| `mobile_number` | `VARCHAR(20)` | `NOT NULL` | Login mobile number (unique per store) |
| `full_name` | `VARCHAR(120)` | `NOT NULL` | User display name |
| `pin_hash` | `TEXT` | `NOT NULL` | Argon2id/bcrypt hashed login PIN |
| `preferred_language` | `VARCHAR(5)` | `NOT NULL DEFAULT 'en', CHECK (preferred_language IN ('en','hi'))` | UI language preference |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Soft disable flag |
| `failed_pin_attempts` | `INTEGER` | `NOT NULL DEFAULT 0` | Brute-force protection counter |
| `pin_locked_until` | `TIMESTAMPTZ` | `NULL` | Temporary lockout timestamp |
| `last_login_at` | `TIMESTAMPTZ` | `NULL` | Last successful login |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Creation timestamp |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Last update timestamp |

### 5.3 `user_sessions`
Tracks rotatable JWT refresh sessions for logout and PIN-reset revocation.

| Column | Type | Constraints | Purpose |
|---|---|---|---|
| `id` | `UUID` | `PK` | Session ID (`jti` / token family) |
| `store_id` | `UUID` | `NOT NULL, FK -> stores(id)` | Store scope |
| `user_id` | `UUID` | `NOT NULL, FK -> users(id)` | Owning user |
| `refresh_token_hash` | `TEXT` | `NOT NULL, UNIQUE` | SHA-256/bcrypt hash of refresh token |
| `device_label` | `VARCHAR(100)` | `NULL` | Android device descriptor |
| `expires_at` | `TIMESTAMPTZ` | `NOT NULL` | Refresh expiry |
| `revoked_at` | `TIMESTAMPTZ` | `NULL` | Set on logout or PIN recovery |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Creation timestamp |

### 5.4 `admin_invitation_codes`
Authorizes Shopkeeper registration/activation (`Q-06`).

| Column | Type | Constraints | Purpose |
|---|---|---|---|
| `id` | `UUID` | `PK` | Invitation record ID |
| `store_id` | `UUID` | `NOT NULL, FK -> stores(id)` | Target store |
| `code_hash` | `TEXT` | `NOT NULL, UNIQUE` | Hashed Admin Invitation Code |
| `target_role` | `VARCHAR(20)` | `NOT NULL DEFAULT 'SHOPKEEPER', CHECK (target_role = 'SHOPKEEPER')` | Always `SHOPKEEPER` |
| `max_uses` | `INTEGER` | `NOT NULL DEFAULT 1, CHECK (max_uses >= 1)` | Maximum allowed redemptions |
| `used_count` | `INTEGER` | `NOT NULL DEFAULT 0, CHECK (used_count >= 0 AND used_count <= max_uses)` | Redemptions consumed |
| `expires_at` | `TIMESTAMPTZ` | `NOT NULL` | Expiration timestamp |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Manual revocation support |
| `used_by_user_id` | `UUID` | `NULL, FK -> users(id)` | Last user who redeemed code |
| `used_at` | `TIMESTAMPTZ` | `NULL` | Redemption timestamp |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Creation timestamp |

### 5.5 `otp_verifications`
Tracks WhatsApp primary / SMS fallback / local mock OTP codes (`Q-01`).

| Column | Type | Constraints | Purpose |
|---|---|---|---|
| `id` | `UUID` | `PK` | OTP record ID |
| `store_id` | `UUID` | `NOT NULL, FK -> stores(id)` | Store scope |
| `mobile_number` | `VARCHAR(20)` | `NOT NULL` | Target phone number |
| `purpose` | `VARCHAR(30)` | `NOT NULL, CHECK (purpose IN ('REGISTER','PIN_RESET','SHOPKEEPER_ACTIVATE'))` | Allowed OTP flow |
| `otp_hash` | `TEXT` | `NOT NULL` | Hashed OTP (never stored plaintext) |
| `delivery_channel_used` | `VARCHAR(20)` | `NOT NULL, CHECK (delivery_channel_used IN ('WHATSAPP','SMS','MOCK'))` | Actual channel used |
| `delivery_status` | `VARCHAR(20)` | `NOT NULL, CHECK (delivery_status IN ('SENT','FALLBACK_SENT','FAILED'))` | Provider dispatch status |
| `attempt_count` | `INTEGER` | `NOT NULL DEFAULT 0, CHECK (attempt_count >= 0)` | Verification attempts made |
| `max_attempts` | `INTEGER` | `NOT NULL DEFAULT 5` | Lockout threshold |
| `expires_at` | `TIMESTAMPTZ` | `NOT NULL` | Short TTL expiry |
| `verified_at` | `TIMESTAMPTZ` | `NULL` | Timestamp when consumed |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Creation timestamp |

### 5.6 `customers`
Represents registered mobile-number customer accounts and the single store-level generic **Walk-in Cash Customer** (`Q-03`).

| Column | Type | Constraints | Purpose |
|---|---|---|---|
| `id` | `UUID` | `PK` | Customer primary key |
| `store_id` | `UUID` | `NOT NULL, FK -> stores(id)` | Store scope |
| `user_id` | `UUID` | `NULL, UNIQUE, FK -> users(id)` | Linked app user (nullable if registered by shopkeeper in walk-in POS prior to app signup; null for generic walk-in) |
| `full_name` | `VARCHAR(120)` | `NOT NULL` | Customer name (`"Walk-in Cash Customer"` for generic row) |
| `mobile_number` | `VARCHAR(20)` | `NULL` | Unique per store for registered customers; `NULL` strictly for generic walk-in row |
| `is_walkin_cash_generic` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | `TRUE` only for the anonymous 100% cash counter record |
| `identification_note` | `VARCHAR(200)` | `NULL` | Optional landmark/note for shopkeeper identification (not delivery) |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Active flag |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Creation timestamp |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Last update timestamp |

### 5.7 `categories`
Bilingual product categories (`Q-07`: 9 initial categories + custom future categories).

| Column | Type | Constraints | Purpose |
|---|---|---|---|
| `id` | `UUID` | `PK` | Category ID |
| `store_id` | `UUID` | `NOT NULL, FK -> stores(id)` | Store scope |
| `name_en` | `VARCHAR(100)` | `NOT NULL` | English category name |
| `name_hi` | `VARCHAR(100)` | `NOT NULL` | Hindi category name |
| `sort_order` | `INTEGER` | `NOT NULL DEFAULT 0` | Display ordering |
| `is_system_seeded` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | Identifies initial 9 categories |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Soft hide/archive flag |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Creation timestamp |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Last update timestamp |

### 5.8 `products`
Official store catalog items. **Contains no image URL columns, and internal reference price is never exposed to customers.**

| Column | Type | Constraints | Purpose |
|---|---|---|---|
| `id` | `UUID` | `PK` | Official catalog product ID |
| `store_id` | `UUID` | `NOT NULL, FK -> stores(id)` | Store scope |
| `category_id` | `UUID` | `NOT NULL, FK -> categories(id)` | Parent category |
| `name_en` | `VARCHAR(150)` | `NOT NULL` | English product name |
| `name_hi` | `VARCHAR(150)` | `NOT NULL` | Hindi product name |
| `default_unit` | `VARCHAR(30)` | `NOT NULL` | Suggested standard unit (`kg`, `gram`, `litre`, `ml`, `packet`, `piece`, `dozen`, `bottle`, `box`, `bundle`, etc.) |
| `internal_reference_price` | `NUMERIC(12, 2)` | `NULL, CHECK (internal_reference_price IS NULL OR internal_reference_price >= 0)` | Shopkeeper-only internal price note (Phase 44); **never** sent in Customer API responses |
| `is_available` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Stock availability indicator |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Soft archive flag |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Creation timestamp |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Last update timestamp |

### 5.9 `shopping_lists`
Stores active shopping lists (`ACTIVE_CART`) and saved reusable `WISHLIST` lists for registered customers.

| Column | Type | Constraints | Purpose |
|---|---|---|---|
| `id` | `UUID` | `PK` | Shopping list ID |
| `store_id` | `UUID` | `NOT NULL, FK -> stores(id)` | Store scope |
| `customer_id` | `UUID` | `NOT NULL, FK -> customers(id)` | Registered customer owner |
| `list_type` | `VARCHAR(20)` | `NOT NULL, CHECK (list_type IN ('ACTIVE_CART','WISHLIST'))` | Active cart vs. saved wishlist |
| `name` | `VARCHAR(100)` | `NULL` | Required for `WISHLIST` (e.g., "Monthly Ration") |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Creation timestamp |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Last update timestamp |

### 5.10 `shopping_list_items`
Items inside a customer's active shopping list or wishlist (official catalog or custom request).

| Column | Type | Constraints | Purpose |
|---|---|---|---|
| `id` | `UUID` | `PK` | Line item ID |
| `store_id` | `UUID` | `NOT NULL, FK -> stores(id)` | Store scope |
| `shopping_list_id` | `UUID` | `NOT NULL, FK -> shopping_lists(id) ON DELETE CASCADE` | Parent list |
| `item_type` | `VARCHAR(20)` | `NOT NULL, CHECK (item_type IN ('CATALOG','CUSTOM_REQUEST'))` | Distinguishes catalog vs. custom request |
| `product_id` | `UUID` | `NULL, FK -> products(id)` | Populated iff `item_type = 'CATALOG'` |
| `custom_product_name` | `VARCHAR(180)` | `NULL` | Populated iff `item_type = 'CUSTOM_REQUEST'` |
| `quantity_value` | `NUMERIC(10, 3)` | `NOT NULL, CHECK (quantity_value > 0)` | Customer-entered quantity |
| `unit_label` | `VARCHAR(30)` | `NOT NULL` | Standard or free-form unit |
| `notes` | `VARCHAR(250)` | `NULL` | Optional item note |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Creation timestamp |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Last update timestamp |

### 5.11 `orders`
App-submitted orders. **Explicitly contains no order status, packing status, readiness status, or pickup tracking columns.**

| Column | Type | Constraints | Purpose |
|---|---|---|---|
| `id` | `UUID` | `PK` | Order primary key |
| `store_id` | `UUID` | `NOT NULL, FK -> stores(id)` | Store scope |
| `customer_id` | `UUID` | `NOT NULL, FK -> customers(id)` | Registered customer who placed the order |
| `order_number` | `VARCHAR(40)` | `NOT NULL` | Human-readable store order reference (unique per store) |
| `is_read` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | Shopkeeper dashboard unread indicator (Req. 11) |
| `read_at` | `TIMESTAMPTZ` | `NULL` | Timestamp first opened by shopkeeper |
| `is_cancelled` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | Pre-invoice customer cancellation flag |
| `cancelled_at` | `TIMESTAMPTZ` | `NULL` | Cancellation timestamp |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Order submission timestamp |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Last update timestamp |

### 5.12 `order_items`
Immutable snapshot of requested items plus shopkeeper availability/quantity review and manual line amounts.

| Column | Type | Constraints | Purpose |
|---|---|---|---|
| `id` | `UUID` | `PK` | Order line item ID |
| `store_id` | `UUID` | `NOT NULL, FK -> stores(id)` | Store scope |
| `order_id` | `UUID` | `NOT NULL, FK -> orders(id)` | Parent order |
| `item_type` | `VARCHAR(20)` | `NOT NULL, CHECK (item_type IN ('CATALOG','CUSTOM_REQUEST'))` | Official catalog vs. customer custom request |
| `product_id` | `UUID` | `NULL, FK -> products(id)` | Official product reference when `CATALOG` |
| `item_name_en_snapshot` | `VARCHAR(180)` | `NOT NULL` | Snapshot name in English (or custom text) |
| `item_name_hi_snapshot` | `VARCHAR(180)` | `NULL` | Snapshot name in Hindi (for catalog items) |
| `requested_qty` | `NUMERIC(10, 3)` | `NOT NULL, CHECK (requested_qty > 0)` | Customer-requested quantity |
| `requested_unit` | `VARCHAR(30)` | `NOT NULL` | Customer-requested unit |
| `fulfilled_qty` | `NUMERIC(10, 3)` | `NULL, CHECK (fulfilled_qty IS NULL OR fulfilled_qty >= 0)` | Shopkeeper-adjusted fulfilled quantity |
| `fulfilled_unit` | `VARCHAR(30)` | `NULL` | Fulfilled unit |
| `is_available` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | `FALSE` when marked Unavailable during review |
| `manual_line_amount` | `NUMERIC(12, 2)` | `NULL, CHECK (manual_line_amount IS NULL OR manual_line_amount >= 0)` | Shopkeeper-entered final amount for this line |
| `notes` | `VARCHAR(250)` | `NULL` | Customer/shopkeeper line note |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Creation timestamp |

### 5.13 `ocr_sessions`
Tracks backend open-source OCR extraction and enforces deletion auditability of original handwritten-list images (`Q-02`) **without storing image binaries in PostgreSQL**.

| Column | Type | Constraints | Purpose |
|---|---|---|---|
| `id` | `UUID` | `PK` | OCR session ID |
| `store_id` | `UUID` | `NOT NULL, FK -> stores(id)` | Store scope |
| `created_by_user_id` | `UUID` | `NOT NULL, FK -> users(id)` | Shopkeeper user who uploaded image |
| `status` | `VARCHAR(20)` | `NOT NULL, CHECK (status IN ('EXTRACTED','VERIFIED_BILLED','DISCARDED','EXPIRED'))` | Verification lifecycle state |
| `extracted_payload_json` | `JSONB` | `NOT NULL` | Candidate extracted product names/quantities/amounts prior to edit |
| `image_deleted_at` | `TIMESTAMPTZ` | `NULL` | Timestamp confirming original OCR image file deletion |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Upload/extraction timestamp |

### 5.14 `invoices`
Immutable original invoices for both app-submitted orders and Walk-in POS sales (`Q-04`).

| Column | Type | Constraints | Purpose |
|---|---|---|---|
| `id` | `UUID` | `PK` | Invoice primary key |
| `store_id` | `UUID` | `NOT NULL, FK -> stores(id)` | Store scope |
| `customer_id` | `UUID` | `NOT NULL, FK -> customers(id)` | Registered customer or store's generic Walk-in Cash Customer |
| `order_id` | `UUID` | `NULL, UNIQUE, FK -> orders(id)` | Linked app order (`NULL` for Walk-in POS invoices) |
| `ocr_session_id` | `UUID` | `NULL, UNIQUE, FK -> ocr_sessions(id)` | Linked OCR session if Walk-in handwritten list used |
| `invoice_number` | `VARCHAR(40)` | `NOT NULL` | Sequential invoice number unique per store |
| `invoice_source` | `VARCHAR(20)` | `NOT NULL, CHECK (invoice_source IN ('APP_ORDER','WALKIN_POS'))` | Origin workflow |
| `is_walkin_cash_generic` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | `TRUE` only for anonymous 100% immediate cash walk-in bills |
| `original_total` | `NUMERIC(12, 2)` | `NOT NULL, CHECK (original_total >= 0)` | Immutable server-calculated total at generation |
| `created_by_user_id` | `UUID` | `NOT NULL, FK -> users(id)` | Shopkeeper who generated invoice |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Invoice generation timestamp |

### 5.15 `invoice_items`
Immutable line items captured on the finalized original invoice.

| Column | Type | Constraints | Purpose |
|---|---|---|---|
| `id` | `UUID` | `PK` | Invoice line ID |
| `store_id` | `UUID` | `NOT NULL, FK -> stores(id)` | Store scope |
| `invoice_id` | `UUID` | `NOT NULL, FK -> invoices(id)` | Parent invoice |
| `order_item_id` | `UUID` | `NULL, FK -> order_items(id)` | Optional link to source app order item |
| `item_type` | `VARCHAR(20)` | `NOT NULL, CHECK (item_type IN ('CATALOG','CUSTOM_REQUEST','WALKIN_ADHOC'))` | Source item classification |
| `product_id` | `UUID` | `NULL, FK -> products(id)` | Official product ID if `CATALOG` |
| `description_en` | `VARCHAR(180)` | `NOT NULL` | English / primary item description |
| `description_hi` | `VARCHAR(180)` | `NULL` | Hindi item description |
| `fulfilled_qty` | `NUMERIC(10, 3)` | `NOT NULL, CHECK (fulfilled_qty > 0)` | Billed quantity |
| `unit_label` | `VARCHAR(30)` | `NOT NULL` | Billed unit |
| `line_amount` | `NUMERIC(12, 2)` | `NOT NULL, CHECK (line_amount >= 0)` | Shopkeeper-entered final amount for this line |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Creation timestamp |

### 5.16 `invoice_adjustments`
Separate Credit/Debit Adjustment Notes for post-invoice billing corrections (`Q-04`).

| Column | Type | Constraints | Purpose |
|---|---|---|---|
| `id` | `UUID` | `PK` | Adjustment note ID |
| `store_id` | `UUID` | `NOT NULL, FK -> stores(id)` | Store scope |
| `invoice_id` | `UUID` | `NOT NULL, FK -> invoices(id)` | Target invoice |
| `adjustment_number` | `VARCHAR(40)` | `NOT NULL` | Human-readable note number unique per store |
| `adjustment_type` | `VARCHAR(10)` | `NOT NULL, CHECK (adjustment_type IN ('CREDIT','DEBIT'))` | `CREDIT` decreases payable; `DEBIT` increases payable |
| `amount` | `NUMERIC(12, 2)` | `NOT NULL, CHECK (amount > 0)` | Positive adjustment amount |
| `reason` | `TEXT` | `NOT NULL` | Mandatory explanation for billing correction |
| `is_walkin_cash_generic` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | Mirrors target invoice flag; if `TRUE`, skips `udhaar_ledger_entries` & customer notifications |
| `created_by_user_id` | `UUID` | `NOT NULL, FK -> users(id)` | Acting shopkeeper |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Adjustment timestamp |

### 5.17 `invoice_adjustment_audit_logs`
Immutable audit history for every invoice correction (`Q-04`).

| Column | Type | Constraints | Purpose |
|---|---|---|---|
| `id` | `UUID` | `PK` | Audit log ID |
| `store_id` | `UUID` | `NOT NULL, FK -> stores(id)` | Store scope |
| `invoice_id` | `UUID` | `NOT NULL, FK -> invoices(id)` | Target invoice |
| `adjustment_id` | `UUID` | `NOT NULL, FK -> invoice_adjustments(id)` | Related adjustment note |
| `action` | `VARCHAR(40)` | `NOT NULL DEFAULT 'ADJUSTMENT_CREATED'` | Audit action label |
| `actor_user_id` | `UUID` | `NOT NULL, FK -> users(id)` | Acting user |
| `previous_net_payable` | `NUMERIC(12, 2)` | `NOT NULL` | Invoice net payable before adjustment |
| `new_net_payable` | `NUMERIC(12, 2)` | `NOT NULL` | Invoice net payable after adjustment |
| `adjustment_amount` | `NUMERIC(12, 2)` | `NOT NULL` | Signed or magnitude snapshot |
| `reason_snapshot` | `TEXT` | `NOT NULL` | Immutable copy of correction reason |
| `metadata_json` | `JSONB` | `NOT NULL DEFAULT '{}'` | Contextual snapshot metadata |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Audit event timestamp |

### 5.18 `payments`
Records all Cash, Shopkeeper QR/UPI, and Razorpay payments—each strictly allocated to a single `invoice_id` (`Q-05`, Decision 7).

| Column | Type | Constraints | Purpose |
|---|---|---|---|
| `id` | `UUID` | `PK` | Payment ID |
| `store_id` | `UUID` | `NOT NULL, FK -> stores(id)` | Store scope |
| `invoice_id` | `UUID` | `NOT NULL, FK -> invoices(id)` | Target invoice (every payment allocates to a specific invoice) |
| `customer_id` | `UUID` | `NOT NULL, FK -> customers(id)` | Paying customer (or generic Walk-in Cash Customer for 100% cash walk-in) |
| `payment_mode` | `VARCHAR(20)` | `NOT NULL, CHECK (payment_mode IN ('CASH','UPI','RAZORPAY'))` | Payment channel |
| `amount` | `NUMERIC(12, 2)` | `NOT NULL, CHECK (amount > 0)` | Full or partial payment amount |
| `verification_status` | `VARCHAR(20)` | `NOT NULL, CHECK (verification_status IN ('PENDING','VERIFIED','FAILED','REJECTED'))` | Only `VERIFIED` payments reduce invoice balance/Udhaar |
| `upi_reference` | `VARCHAR(100)` | `NULL` | Optional UTR/reference entered by shopkeeper for UPI/QR |
| `razorpay_order_id` | `VARCHAR(100)` | `NULL, UNIQUE` | Razorpay order reference |
| `razorpay_payment_id` | `VARCHAR(100)` | `NULL, UNIQUE` | Razorpay payment reference (prevents duplicate processing) |
| `razorpay_signature_verified` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | True only after backend HMAC-SHA256 + API/webhook check |
| `idempotency_key` | `VARCHAR(100)` | `NULL` | Client retry idempotency key |
| `recorded_by_user_id` | `UUID` | `NOT NULL, FK -> users(id)` | Initiating or recording user |
| `verified_by_user_id` | `UUID` | `NULL, FK -> users(id)` | Shopkeeper user who verified Cash/UPI (`NULL` for backend-verified Razorpay) |
| `verified_at` | `TIMESTAMPTZ` | `NULL` | Timestamp marked `VERIFIED` |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Creation timestamp |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Last update timestamp |

### 5.19 `gateway_expenses`
Records Razorpay transaction/gateway charges borne by the shopkeeper as business expenses (`Q-05`).

| Column | Type | Constraints | Purpose |
|---|---|---|---|
| `id` | `UUID` | `PK` | Expense entry ID |
| `store_id` | `UUID` | `NOT NULL, FK -> stores(id)` | Store scope |
| `payment_id` | `UUID` | `NOT NULL, UNIQUE, FK -> payments(id)` | Verified Razorpay payment that incurred the fee |
| `provider` | `VARCHAR(30)` | `NOT NULL DEFAULT 'RAZORPAY'` | Payment gateway name |
| `gross_payment_amount` | `NUMERIC(12, 2)` | `NOT NULL, CHECK (gross_payment_amount > 0)` | Customer's verified payment credited 100% to invoice |
| `gateway_fee_amount` | `NUMERIC(12, 2)` | `NOT NULL, CHECK (gateway_fee_amount >= 0)` | Razorpay base fee |
| `tax_amount` | `NUMERIC(12, 2)` | `NOT NULL, CHECK (tax_amount >= 0)` | GST/tax on gateway fee |
| `total_charge_amount` | `NUMERIC(12, 2)` | `NOT NULL, CHECK (total_charge_amount = gateway_fee_amount + tax_amount)` | Total expense borne by shopkeeper |
| `settlement_reference` | `VARCHAR(100)` | `NULL` | Razorpay settlement/fee reference |
| `recorded_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Recording timestamp |

### 5.20 `udhaar_ledger_entries`
Append-only chronological credit/debit statement for **registered mobile-number customers only** (never populated for generic Walk-in Cash Customer bills).

| Column | Type | Constraints | Purpose |
|---|---|---|---|
| `id` | `UUID` | `PK` | Ledger entry ID |
| `store_id` | `UUID` | `NOT NULL, FK -> stores(id)` | Store scope |
| `customer_id` | `UUID` | `NOT NULL, FK -> customers(id)` | Registered customer account (`is_walkin_cash_generic = FALSE`) |
| `invoice_id` | `UUID` | `NOT NULL, FK -> invoices(id)` | Related invoice |
| `entry_type` | `VARCHAR(30)` | `NOT NULL, CHECK (entry_type IN ('INVOICE_DEBIT','PAYMENT_CREDIT','ADJUSTMENT_DEBIT','ADJUSTMENT_CREDIT'))` | Financial event type |
| `reference_type` | `VARCHAR(20)` | `NOT NULL, CHECK (reference_type IN ('INVOICE','PAYMENT','ADJUSTMENT'))` | Source table category |
| `reference_id` | `UUID` | `NOT NULL` | Source row ID (`invoices.id`, `payments.id`, or `invoice_adjustments.id`) |
| `debit_amount` | `NUMERIC(12, 2)` | `NOT NULL DEFAULT 0, CHECK (debit_amount >= 0)` | Increases customer Udhaar |
| `credit_amount` | `NUMERIC(12, 2)` | `NOT NULL DEFAULT 0, CHECK (credit_amount >= 0)` | Reduces customer Udhaar |
| `created_by_user_id` | `UUID` | `NULL, FK -> users(id)` | Acting user (null for system webhook verification) |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Immutable ledger entry timestamp |

### 5.21 Notifications, Outbox & WhatsApp Share Tables

- **`fcm_device_tokens`:** `id` (`PK`), `store_id` (`FK -> stores`), `user_id` (`FK -> users`), `fcm_token` (`TEXT NOT NULL`), `is_active` (`BOOLEAN NOT NULL DEFAULT TRUE`), `last_seen_at` (`TIMESTAMPTZ`), `created_at`, `updated_at`.
- **`notifications`:** `id` (`PK`), `store_id` (`FK -> stores`), `recipient_user_id` (`FK -> users`), `notification_type` (`NEW_ORDER` | `INVOICE_GENERATED` | `PAYMENT_RECORDED`), `reference_type` (`ORDER` | `INVOICE` | `PAYMENT`), `reference_id` (`UUID`), `title_en`, `title_hi`, `body_en`, `body_hi`, `is_read` (`BOOLEAN DEFAULT FALSE`), `read_at`, `created_at`.
- **`notification_outbox`:** `id` (`PK`), `store_id` (`FK -> stores`), `notification_id` (`UUID UNIQUE FK -> notifications`), `event_type`, `payload_json` (`JSONB`), `delivery_status` (`PENDING` | `SENT` | `FAILED` | `FAILED_PERMANENT`), `retry_count` (`INTEGER DEFAULT 0`), `next_retry_at` (`TIMESTAMPTZ`), `last_error` (`TEXT`), `sent_at` (`TIMESTAMPTZ`), `created_at`.
- **`whatsapp_share_logs`:** `id` (`PK`), `store_id` (`FK -> stores`), `invoice_id` (`FK -> invoices`), `channel` (`ANDROID_SHARE` | `CLOUD_API`), `recipient_mobile` (`VARCHAR(20)`), `shared_by_user_id` (`FK -> users`), `delivery_status` (`VARCHAR(20)`), `created_at`.

---

## 6. Primary Keys and Foreign Keys

- **Primary Keys:** Single-column surrogate `PK` on every table (`PROPOSED`: `UUID` — see `DB-01` in Section 22).
- **Root Foreign Key Ownership:** `stores` has no parent FK. All other 23 dependent tables carry `store_id NOT NULL REFERENCES stores(id) ON DELETE RESTRICT`.
- **Delete Behavior (`ON DELETE RESTRICT` by default):** Financial, order, customer, and audit tables strictly forbid `CASCADE` deletes (`ON DELETE RESTRICT`) so invoices, payments, adjustments, and Udhaar entries can never be silently wiped. Only transient draft children (`shopping_list_items -> shopping_lists`) allow `ON DELETE CASCADE`.
- **No Circular FKs:** `invoices.order_id` (nullable `UNIQUE FK -> orders(id)`) establishes the `1:0..1` order-to-invoice relationship cleanly without circular foreign keys.

---

## 7. Relationships and Cardinality

| Parent Entity | Child Entity | Cardinality | Business Meaning |
|---|---|---|---|
| `stores` | All 23 dependent tables | `1 : N` | Root shop ownership scope |
| `users` | `customers` | `1 : 0..1` | Registered customer user links to 1 customer account; shopkeeper has 0 customer account; POS-created mobile customer can exist before app signup (`user_id IS NULL`) |
| `categories` | `products` | `1 : N` | Every official catalog item belongs to one category |
| `customers` | `shopping_lists` | `1 : N` | Registered customer has up to 1 active cart + many named wishlists |
| `shopping_lists` | `shopping_list_items` | `1 : N` | Items in cart/wishlist (`CATALOG` or `CUSTOM_REQUEST`) |
| `customers` | `orders` | `1 : N` | Registered customer submits many orders (never generic walk-in) |
| `orders` | `order_items` | `1 : N` (`1+`) | Order contains one or more catalog/custom items |
| `orders` | `invoices` | `1 : 0..1` | Submitted order yields at most one original invoice; walk-in invoices have `order_id IS NULL` |
| `ocr_sessions` | `invoices` | `1 : 0..1` | Verified handwritten OCR session produces at most one walk-in invoice |
| `invoices` | `invoice_items` | `1 : N` (`1+`) | Finalized invoice line items |
| `invoices` | `invoice_adjustments` | `1 : N` | Zero or more Credit/Debit Adjustment Notes per invoice |
| `invoice_adjustments` | `invoice_adjustment_audit_logs` | `1 : N` | Immutable audit entry per adjustment |
| `invoices` | `payments` | `1 : N` | Multiple full/partial payments allocated to one specific invoice |
| `payments` | `gateway_expenses` | `1 : 0..1` | Verified Razorpay payment records 1 shopkeeper gateway expense row |
| `customers` | `udhaar_ledger_entries` | `1 : N` | Registered mobile-number customer Udhaar statement (0 for generic walk-in) |
| `notifications` | `notification_outbox` | `1 : 1` | Durable FCM dispatch record committed atomically with in-app notification |

---

## 8. Column Data Types and Constraints

- **Monetary Fields:** `NUMERIC(12, 2)` across `internal_reference_price`, `manual_line_amount`, `original_total`, `line_amount`, `invoice_adjustments.amount`, `payments.amount`, `gateway_expenses.*`, and `udhaar_ledger_entries.(debit_amount, credit_amount)`.
- **Quantities:** `NUMERIC(10, 3)` supports integer counts (`3.000 packets`) and fractional weights/volumes (`0.500 kg`, `1.250 litre`).
- **Text & Bilingual Columns:** UTF-8 (`UTF8` encoding in PostgreSQL) supporting Devanagari Hindi + English in `name_hi`, `name_en`, `custom_product_name`, `reason`, and notification text.
- **Timestamps:** `TIMESTAMPTZ` everywhere to avoid timezone ambiguity across mobile clients and backend servers.

---

## 9. Unique Constraints and Check Constraints

### 9.1 Critical Unique Constraints
- `users`: `UNIQUE (store_id, mobile_number)`
- `customers`:
  - Partial unique index `uq_customers_store_mobile`: `UNIQUE (store_id, mobile_number) WHERE is_walkin_cash_generic = FALSE`
  - Partial unique index `uq_customers_generic_walkin`: `UNIQUE (store_id) WHERE is_walkin_cash_generic = TRUE`
- `categories`: `UNIQUE (store_id, name_en)`
- `shopping_lists`: Partial unique index `UNIQUE (store_id, customer_id) WHERE list_type = 'ACTIVE_CART'`
- `orders`: `UNIQUE (store_id, order_number)`
- `invoices`: `UNIQUE (store_id, invoice_number)`, `UNIQUE (order_id)` (non-null), `UNIQUE (ocr_session_id)` (non-null)
- `invoice_adjustments`: `UNIQUE (store_id, adjustment_number)`
- `payments`: `UNIQUE (razorpay_order_id)`, `UNIQUE (razorpay_payment_id)`, partial unique index `UNIQUE (store_id, idempotency_key) WHERE idempotency_key IS NOT NULL`
- `udhaar_ledger_entries`: `UNIQUE (reference_type, reference_id, entry_type)` (prevents duplicate ledger postings for the same invoice/payment/adjustment!)
- `fcm_device_tokens`: `UNIQUE (store_id, fcm_token)`

### 9.2 Critical Check Constraints
- `customers`: `CHECK ((is_walkin_cash_generic = TRUE AND mobile_number IS NULL AND user_id IS NULL) OR (is_walkin_cash_generic = FALSE AND mobile_number IS NOT NULL))`
- `shopping_list_items`: `CHECK ((item_type = 'CATALOG' AND product_id IS NOT NULL AND custom_product_name IS NULL) OR (item_type = 'CUSTOM_REQUEST' AND product_id IS NULL AND custom_product_name IS NOT NULL))`
- `order_items`: `CHECK ((item_type = 'CATALOG' AND product_id IS NOT NULL) OR (item_type = 'CUSTOM_REQUEST' AND product_id IS NULL))`
- `invoices`: `CHECK ((invoice_source = 'APP_ORDER' AND order_id IS NOT NULL AND is_walkin_cash_generic = FALSE) OR (invoice_source = 'WALKIN_POS' AND order_id IS NULL))`
- `invoice_items`: `CHECK ((item_type = 'CATALOG' AND product_id IS NOT NULL) OR (item_type IN ('CUSTOM_REQUEST','WALKIN_ADHOC') AND product_id IS NULL))`
- `payments`: `CHECK (amount > 0)`, `CHECK (payment_mode IN ('CASH','UPI','RAZORPAY'))`, `CHECK (verification_status IN ('PENDING','VERIFIED','FAILED','REJECTED'))`, `CHECK (payment_mode = 'RAZORPAY' OR razorpay_signature_verified = FALSE)` — plus DB trigger/service guard ensuring `invoices.is_walkin_cash_generic = TRUE` permits `payment_mode = 'CASH'` and `verification_status = 'VERIFIED'` only!
- `udhaar_ledger_entries`: `CHECK ((debit_amount > 0 AND credit_amount = 0) OR (credit_amount > 0 AND debit_amount = 0))` (every row is strictly either a debit or a credit, never both zero or both positive).

---

## 10. Indexing Strategy

1. **Tenant & Lookup Indexes:** Composite indexes leading with `store_id` on every operational query path:
   - `products (store_id, category_id, is_active, is_available)`
   - `customers (store_id, mobile_number)` and `customers (store_id, full_name)`
   - `orders (store_id, is_read, is_cancelled, created_at DESC)` (Shopkeeper Unread Dashboard)
   - `orders (store_id, customer_id, created_at DESC)` (Customer Order History & Past-List Reuse)
2. **Bilingual Text Search (`pg_trgm` GIN or prefix B-tree — `PROPOSED`):**
   - GIN trigram indexes (`gin_trgm_ops`) on `products(name_en)` and `products(name_hi)` for fast partial-word Hindi & English catalog search.
3. **Financial & Udhaar Query Indexes:**
   - `invoices (store_id, customer_id, created_at DESC)`
   - `invoice_adjustments (store_id, invoice_id, created_at)`
   - `payments (store_id, invoice_id, verification_status)` and `(store_id, customer_id, created_at DESC)`
   - `udhaar_ledger_entries (store_id, customer_id, created_at ASC)`
4. **Outbox Worker Partial Index:**
   - `notification_outbox (next_retry_at) WHERE delivery_status IN ('PENDING', 'FAILED')` (keeps outbox polling fast even after millions of historical sent rows).

---

## 11. Customer and Shopkeeper Data Isolation

- **Role Separation:** `users.role` strictly distinguishes `CUSTOMER` from `SHOPKEEPER`; shopkeepers cannot be created without redeeming an active `admin_invitation_codes` row.
- **Per-Mobile-Number Customer Isolation:** Every registered customer has a unique `(store_id, mobile_number)` pair in both `users` and `customers`. If a shopkeeper registers a mobile-number customer in Walk-in POS first (`customers.user_id IS NULL`), when that mobile number later completes OTP registration, `auth_service` atomically binds `customers.user_id = users.id` so prior walk-in invoices and Udhaar remain unified under that mobile number.
- **Generic Walk-in Isolation:** The single store-level generic `Walk-in Cash Customer` (`is_walkin_cash_generic = TRUE`) has `mobile_number = NULL`, `user_id = NULL`, zero `shopping_lists`, zero `orders`, zero `udhaar_ledger_entries`, and zero `notifications`.

---

## 12. Order and Shopping List Data Structure

- `shopping_lists` separates `ACTIVE_CART` from named `WISHLIST` templates. Reusing a wishlist or a past `orders` record clones items into the customer's `ACTIVE_CART` (`shopping_list_items`).
- Official catalog items link `product_id -> products(id)` while custom requests use `item_type = 'CUSTOM_REQUEST'` + `custom_product_name` with `product_id = NULL`.
- `orders` tracks **only** `is_read` / `read_at` (for shopkeeper unread badge/dashboard), `is_cancelled` / `cancelled_at` (allowed only when `invoices` has no row for `order_id`), and creation metadata—**zero status/packing/readiness/pickup-tracking columns**.

---

## 13. Invoice and Billing Data Structure

- **App Order Billing:** Shopkeeper updates `order_items` (`fulfilled_qty`, `is_available`, `manual_line_amount`). On invoice generation, backend locks `orders` (`SELECT ... FOR UPDATE`), verifies `!is_cancelled` and no existing `invoices` row for `order_id`, computes `original_total = SUM(manual_line_amount)` for available lines, writes immutable `invoices` + `invoice_items`, appends `INVOICE_DEBIT` to `udhaar_ledger_entries`, and writes `notifications` + `notification_outbox`.
- **Walk-in POS Billing:** Inserts `invoices` (`invoice_source = 'WALKIN_POS'`, `order_id = NULL`, optional `ocr_session_id`) + `invoice_items`.
- **Generic Walk-in Cash Exception:** When `invoices.is_walkin_cash_generic = TRUE`, the backend requires an immediate verified `CASH` payment equal to `original_total` in the same transaction and **skips** `udhaar_ledger_entries`, registered customer history, and customer `notifications` / `notification_outbox`.

---

## 14. Payment and Udhaar Ledger Architecture

1. **Invoice-Level Allocation:** Every payment row has `invoice_id NOT NULL`, supporting full, partial, and multiple payments per invoice (`CASH`, `UPI`, `RAZORPAY`).
2. **Authoritative Balance Formulas (Computed Inside Locked Transactions):**
   $$\text{Net Payable}(\text{invoice}) = \text{original\_total} + \sum_{\text{DEBIT}} \text{adjustments} - \sum_{\text{CREDIT}} \text{adjustments}$$
   $$\text{Remaining Due}(\text{invoice}) = \text{Net Payable}(\text{invoice}) - \sum_{\text{VERIFIED}} \text{payments}$$
   $$\text{Customer Udhaar} = \sum_{\text{customer invoices}} \text{Remaining Due}(\text{invoice}) = \sum (\text{debit\_amount} - \text{credit\_amount}) \text{ in } \texttt{udhaar\_ledger\_entries}$$
3. **Verification Gate:** Unverified (`PENDING` / `FAILED` / `REJECTED`) payments never create `udhaar_ledger_entries` and never reduce `Remaining Due`. Only backend-verified Razorpay payments (`razorpay_signature_verified = TRUE`) or shopkeeper-verified Cash/UPI payments (`verification_status = 'VERIFIED'`) post `PAYMENT_CREDIT` entries.
4. **Razorpay Expenses:** Every verified Razorpay payment inserts a `1:1` row in `gateway_expenses`, keeping the customer's `payments.amount` 100% intact while recording gateway + GST fees separately as shopkeeper business expenses.

---

## 15. Credit/Debit Adjustment and Audit Trail Design

- Original `invoices` rows are **never modified or deleted**.
- Shopkeeper creates a row in `invoice_adjustments` (`CREDIT` or `DEBIT`, positive `amount`, mandatory `reason`)—permitted even after partial or full payment—and backend simultaneously writes an immutable `invoice_adjustment_audit_logs` row capturing `previous_net_payable`, `new_net_payable`, `reason_snapshot`, `actor_user_id`, and `created_at`.
- **Registered Customers:** Backend appends `ADJUSTMENT_DEBIT` or `ADJUSTMENT_CREDIT` to `udhaar_ledger_entries` and recalculates remaining due / Udhaar.
- **Generic Walk-in Cash Exception:** Credit/Debit Adjustment Notes remain supported on generic walk-in cash invoices (`is_walkin_cash_generic = TRUE`) with full `invoice_adjustment_audit_logs`, recalculating the invoice's adjusted net payable / counter cash settlement **without** creating `udhaar_ledger_entries`, registered customer history, or customer notifications.

---

## 16. Walk-in Customer and POS Data Structure

- **Two Distinct Walk-in Customer Paths:**
  1. **Registered / Mobile-Number Walk-in (`is_walkin_cash_generic = FALSE`):** Mobile number compulsory for QR/UPI, partial payment, or Udhaar; full invoice, payment, and Udhaar history saved to that mobile number's account.
  2. **Generic Walk-in Cash Customer (`is_walkin_cash_generic = TRUE`):** Strictly 100% immediate `CASH` payment (`payment_mode = 'CASH'`, `amount == original_total`); QR/UPI, partial payment, and Udhaar blocked; no personal profile or reusable list history created.
- **OCR Session Lifecycle (`ocr_sessions`):** Stores only extracted JSON candidate items and `image_deleted_at` timestamp (never image bytes). After shopkeeper verification/editing and billing (or cancel/TTL cleanup), the backend deletes the original image file and marks `image_deleted_at = NOW()`.

---

## 17. Authentication, OTP and Invitation Code Data Structure

- `users` stores `pin_hash`, `failed_pin_attempts`, and `pin_locked_until`.
- `otp_verifications` stores `otp_hash`, `delivery_channel_used` (`WHATSAPP`, `SMS`, `MOCK`), `attempt_count`, and `expires_at`.
- `admin_invitation_codes` stores `code_hash`, `max_uses`, `used_count`, `expires_at`, and redemption metadata so random app users cannot activate `SHOPKEEPER` accounts.
- `user_sessions` stores hashed refresh tokens so logout and OTP-verified PIN resets immediately invalidate active sessions.

---

## 18. Notification Data Structure

- `fcm_device_tokens` maps active Android device tokens to `(store_id, user_id)`.
- `notifications` persists bilingual in-app notifications (`NEW_ORDER` for shopkeeper; `INVOICE_GENERATED` and `PAYMENT_RECORDED` for registered customers) and drives unread badge counts (`WHERE recipient_user_id = :uid AND is_read = FALSE`).
- `notification_outbox` implements the **transactional outbox** pattern inside the exact PostgreSQL commit that creates the order, invoice, or verified payment—ensuring zero lost notification events on server restarts or transient FCM failures.
- `whatsapp_share_logs` records MVP Android Share events (PDF + summary) and future Cloud API dispatches.

---

## 19. Data Integrity and Financial Consistency Rules

1. **Row-Level Locking:** Lock the target `invoices` row (`SELECT ... FOR UPDATE`) before validating `amount <= remaining_due` for any payment or before applying `CREDIT` adjustments (`new_net_payable >= 0.00`).
2. **Idempotency & Replay Prevention:** `UNIQUE (razorpay_payment_id)`, `UNIQUE (razorpay_order_id)`, `UNIQUE (reference_type, reference_id, entry_type)` on `udhaar_ledger_entries`, and `idempotency_key` prevent duplicate payments or double-ledger entries across client retries and Razorpay webhook + verify races.
3. **Database-Level Guardrails (Recommended Triggers in Phase 8/9):**
   - Prevent `UPDATE`/`DELETE` on `invoices.original_total`, `invoice_items`, `invoice_adjustments`, `invoice_adjustment_audit_logs`, and `udhaar_ledger_entries` (append-only enforcement).
   - Reject any `udhaar_ledger_entries` insert referencing a customer where `is_walkin_cash_generic = TRUE`.
   - Reject any `payments` row on a generic walk-in cash invoice where `payment_mode <> 'CASH'` or `verification_status <> 'VERIFIED'`.

---

## 20. Database Security and Sensitive Data Protection

- **Zero Plaintext Secrets in DB:** PINs, OTPs, refresh tokens, and Admin Invitation Codes are always stored as cryptographic hashes (`pin_hash`, `otp_hash`, `refresh_token_hash`, `code_hash`). Razorpay secrets, JWT keys, and OTP/FCM keys live solely in backend `.env`, never in DB tables.
- **No Raw OCR Images in DB:** `ocr_sessions` stores only extracted structured text metadata and `image_deleted_at`; image files are ephemeral and deleted post-verification.
- **Least-Privilege DB Role:** Backend connects using a dedicated PostgreSQL application role scoped to the store database (never `postgres` superuser in runtime `.env` for pilot/prod).
- **Strict DTO Projection:** Customer queries never select `products.internal_reference_price`.

---

## 21. Future Scalability Considerations

- **Dedicated Shop App Expansion:** Every future shop receives its own dedicated Android APK, FastAPI deployment, and isolated PostgreSQL database (`store_id` retained on all 23 dependent tables referencing root `stores(id)`).
- **Zero Cross-Shop Contamination:** Separate databases + `store_id` foreign keys guarantee complete isolation of customers, catalog, orders, invoices, payments, adjustments, and Udhaar ledgers.
- **Query Longevity:** Partial indexes on `notification_outbox` and `is_read` dashboard queries, plus composite `(store_id, customer_id, created_at DESC)` indexes, keep queries fast as store transaction history grows over years.

---

## 22. Database Technical Decisions (Approved History)

All six database technical items (`DB-01` through `DB-06`) have been reviewed and approved by the project owner:

| ID | Topic | Approved Decision | Status |
|---|---|---|---|
| **DB-01** | **Primary Key Strategy (`UUID` vs. `BIGINT`)** | **Approved:** PostgreSQL 19 native `uuidv7()` as the single authoritative UUID generator (`DEFAULT uuidv7()` / `server_default=text("uuidv7()")` across all 24 models; Python-side `uuid.uuid4` defaults removed); all PKs and FKs use PostgreSQL `UUID`. | `APPROVED (2026-12-11)` |
| **DB-02** | **Human-Readable Order / Invoice / Adjustment Numbering** | **Approved:** PostgreSQL sequences + service-layer formatting (`ORD-`, `INV-`, `ADJ-`) independently per dedicated shop database, keeping strictly 24 tables (no 25th table), accepting harmless sequence gaps on transaction rollbacks, and preserving concurrency safety, uniqueness (`UNIQUE (store_id, <number>)`), and Dedicated Shop App isolation (implemented in Phase 9 / service phases). | `APPROVED (2026-12-11)` |
| **DB-03** | **Immutability & Generic Walk-in DB Triggers** | **Approved:** Enforce append-only `invoices`, `invoice_items`, `invoice_adjustments`, `invoice_adjustment_audit_logs`, and `udhaar_ledger_entries`, plus generic-walkin restrictions (`shopping_lists`, `orders`, `invoices`, `invoice_adjustments`, `payments`, `udhaar_ledger_entries`) via PostgreSQL triggers (implemented in Phase 9 revision `713410bd5b63`) in addition to FastAPI service checks. | `APPROVED (2026-12-11)` |
| **DB-04** | **Bilingual Search Indexing (`pg_trgm`)** | **Approved:** Enable PostgreSQL `pg_trgm` extension with GIN trigram indexes (`gin_trgm_ops`) on `products(name_en, name_hi)` for fast Hindi/English partial matching. | `APPROVED (2026-12-11)` |
| **DB-05** | **OCR Deletion Audit Metadata (`ocr_sessions`)** | **Approved:** Retain lightweight `ocr_sessions` metadata table (`image_deleted_at`, no image bytes) and `invoices.ocr_session_id` FK, keeping the 24-table design intact. | `APPROVED (2026-12-11)` |
| **DB-06** | **PostgreSQL 19 Driver (`ARCH-03` Follow-up)** | **Approved Stack:** Synchronous `SQLAlchemy 2.1.10` + `psycopg[binary] 3.3.10` against `PostgreSQL 19.0` + `alembic 1.20.1` (Phase 9 initial revision `713410bd5b63`). *(Note: pure-Python `psycopg 3.3.10` + signed `libpq.dll` used on Windows host for Smart App Control compatibility.)* | `APPROVED (2026-12-11)` |
