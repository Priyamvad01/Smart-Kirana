# Smart Kirana — FastAPI Backend

Modular Python **FastAPI** backend for the Smart Kirana Android application.

> **Current Stage:** Phase 40 — Shopkeeper Order Dashboard (`GET /api/v1/shopkeeper/orders` via `require_shopkeeper`, paginated newest-first store-scoped order summaries, building on Phases 6–19 & Phases 38–39).

---

## Project Structure

```text
backend/
  app/
    __init__.py
    main.py          # FastAPI app factory, health/readiness, middleware & exception registration
    core/
      __init__.py
      config.py             # Pydantic Settings configuration, validation & secret redaction
      database.py           # Synchronous SQLAlchemy engine, session factory, get_db, SELECT 1 check
      exceptions.py         # Custom AppException hierarchy (400/401/403/404/409/422/429)
      exception_handlers.py # Centralized FastAPI exception handlers with safe redacted logging
      logging.py            # Structured console/rotating-file logging, ContextVar & redaction filter
      middleware.py         # ASGI X-Request-ID correlation & safe HTTP summary logging
    api/
      __init__.py
      auth.py             # Phase 15–16 login, JWT refresh, logout & /auth/me endpoints
      dependencies.py     # Phase 16–17 get_current_user, require_roles, require_customer & require_shopkeeper
      rbac.py             # Phase 17 role-protected Customer & Shopkeeper RBAC routes
      customer_profile.py   # Phase 18 authenticated customer profile view & self-update endpoints
      customers.py          # Phase 13 customer registration & OTP endpoints
      orders.py             # Phase 38 customer order submission & Phase 40 shopkeeper order dashboard endpoints
      shopkeeper_profile.py # Phase 19 authenticated shopkeeper profile & store management endpoints
      shopkeepers.py        # Phase 14 shopkeeper registration & invitation/OTP endpoints
      router.py       # /api/v1 router
    cli/
      __init__.py
      bootstrap_shopkeeper.py # Strictly local-only CLI for 'Smart Kirana' invitation code bootstrap
    schemas/
      auth.py                    # Login, Refresh, AuthenticatedUser & Logout schemas (Phases 15–16)
      common.py                  # Reusable ApiResponse[T], ErrorResponse, PaginationMeta, ErrorDetail
      customer_profile.py        # Customer profile view, store info & restricted update schemas (Phase 18)
      customer_registration.py   # Customer registration & OTP request/response schemas
      orders.py                  # Order creation & Shopkeeper order dashboard schemas (Phases 38 & 40)
      rbac.py                    # Role-based access & store/customer context schemas (Phase 17)
      shopkeeper_profile.py      # Shopkeeper profile & Store info view/update schemas (Phase 19)
      shopkeeper_registration.py # Shopkeeper registration & invitation/OTP schemas
    services/
      auth.py                    # Phone + PIN login, refresh rotation, reuse revocation & logout
      jwt_service.py             # HS256 JWT signing & strict claim/expiry/issuer/audience verification
      notifications.py           # Individual NEW_ORDER notification & outbox persistence (Phase 39)
      otp_delivery.py            # Shared Q-01 OTP dispatch, row locking, and verification helpers
      rbac.py                    # Store isolation, customer ownership & DB query scoping helpers
      customer_profile.py        # Store-scoped customer profile retrieval & User+Customer update sync
      customer_registration.py   # Store-scoped customer OTP & registration service
      orders.py                  # Order creation, DB-02 numbering, idempotency & shopkeeper listing (Phases 38 & 40)
      shopkeeper_profile.py      # Store-scoped shopkeeper profile & Store info retrieval/update service
      shopkeeper_registration.py # Shopkeeper invitation, OTP & atomic setup service
    models/          # SQLAlchemy 2.x ORM models (24 tables across 6 domains)
    utils/
      phone.py       # Mobile normalization (+91 E.164) and privacy masking
      responses.py   # success_response, created_response, empty_response, error_json_response
      security.py    # Scrypt PIN hashing, SHA-256 OTP/invite & opaque refresh-token helpers
  alembic/
    env.py           # Sync Alembic environment loading Base.metadata & .env DATABASE_URL
    versions/        # Database schema migrations
  alembic.ini        # Alembic config (sqlalchemy.url intentionally blank)
  tests/
    __init__.py
    test_health.py         # Startup, health, OpenAPI, and unhandled 500 redaction tests
    test_config.py         # Environment settings, production validation, and secret redaction tests
    test_error_handling.py     # Standard response envelopes, custom/HTTP/DB/validation exceptions
    test_logging_monitoring.py     # Structured/rotating logs, secret redaction, request IDs & readiness
    test_customer_registration.py   # Customer OTP, registration, concurrency, isolation & rollback tests
    test_shopkeeper_registration.py # Shopkeeper invitation, local bootstrap, OTP, concurrency & safety tests
    test_auth.py                    # Login, JWT issuance/verification, rotation, reuse detection, logout & isolation tests
    test_rbac.py                    # Phase 17 role dependencies, ownership, store isolation & escalation tests
    test_customer_profile.py        # Phase 18 customer profile view, update sync, field guards & isolation tests
    test_orders.py                  # Phase 38 customer order creation, isolation, atomic rollback & idempotency tests
    test_order_notifications.py     # Phase 39 individual new-order notification, recipient isolation & rollback tests
    test_shopkeeper_orders.py       # Phase 40 shopkeeper order dashboard pagination, isolation & RBAC tests
    test_shopkeeper_profile.py      # Phase 19 shopkeeper profile, store updates, protected fields & isolation tests
    test_database.py                # Database configuration, pool, session cleanup, and error-masking tests
    test_models.py     # 24-table ORM metadata, relationship, constraint, and DDL tests
    test_migrations.py # Alembic head/check verification, triggers/sequences, and disposable DB downgrade/re-upgrade tests
  requirements.txt
  .env.example
  README.md
```

---

## Local Setup (Windows PowerShell — Python 3.12)

1. Navigate to the `backend` folder:
   ```powershell
   cd backend
   ```

2. Create a Python **3.12** virtual environment:
   ```powershell
   py -3.12 -m venv .venv
   ```
   *(If `py -3.12` is unavailable in a shell session, use `"C:\Users\priyam\AppData\Local\Programs\Python\Python312\python.exe" -m venv .venv`.)*

3. Activate the virtual environment:
   ```powershell
   .\.venv\Scripts\Activate.ps1
   ```

4. Install dependencies (for Windows Smart App Control compatibility, install SQLAlchemy pure-Python from source without C-extensions and use pure-Python `psycopg` with PostgreSQL 19's signed `libpq.dll`):
   ```powershell
   $env:DISABLE_SQLALCHEMY_CEXT = "1"
   python -m pip install --no-binary sqlalchemy -r requirements.txt
   ```

---

## Local PostgreSQL 19 Connection Setup (Phase 7)

1. Ensure the Windows PostgreSQL service (`postgresql-x64-19`) is running:
   ```powershell
   pg_isready -h 127.0.0.1 -p 5432
   ```

2. Create the local development database (`smart_kirana`) if it does not exist yet (enter your local PostgreSQL password when prompted):
   ```powershell
   psql -h 127.0.0.1 -p 5432 -U postgres -c "CREATE DATABASE smart_kirana;"
   ```

3. Copy `.env.example` to `.env` locally (never commit `.env`) and set your real `DATABASE_URL` credentials:
   ```powershell
   Copy-Item .env.example .env
   ```
   Example format inside `backend/.env`:
   ```env
   DATABASE_URL=postgresql+psycopg://postgres:YOUR_LOCAL_PASSWORD@localhost:5432/smart_kirana
   ```

4. Verify live SQLAlchemy connectivity (`SELECT 1`) from `backend/`:
   ```powershell
   python -c "from app.core.database import check_database_connection; print('DB OK:', check_database_connection())"
   ```

---

## Environment Variables & Secret Management (Phase 10)

All application settings live in one centralized Pydantic Settings class in `app/core/config.py` (`Settings`, `get_settings()`, `load_validated_settings()`). Local development reads from git-ignored `backend/.env` copied from `backend/.env.example`.

### Environment Variable Reference

| Group | Variables | Requirement | Notes |
|---|---|---|---|
| **App & Logging** | `APP_NAME`, `APP_VERSION`, `APP_DESCRIPTION`, `ENVIRONMENT` (`local`/`development`/`testing`/`staging`/`production`), `DEBUG`, `LOG_LEVEL`, `API_V1_PREFIX`, `HOST`, `PORT`, `ALLOWED_ORIGINS` | Required defaults provided | Production enforces `DEBUG=false` and forbids `*` in `ALLOWED_ORIGINS`. |
| **PostgreSQL** | `DATABASE_URL` (`SecretStr`), `DB_POOL_SIZE`, `DB_MAX_OVERFLOW`, `DB_POOL_TIMEOUT`, `DB_POOL_RECYCLE`, `DB_ECHO` | Required for DB/Prod | Must use `postgresql+psycopg://...`; non-placeholder password required and `DB_ECHO=false` in production. |
| **JWT Auth** | `JWT_SECRET_KEY` (`SecretStr`), `JWT_ALGORITHM`, `JWT_ACCESS_TOKEN_EXPIRE_MINUTES`, `JWT_REFRESH_TOKEN_EXPIRE_DAYS` | Required in Prod | Production requires non-placeholder key >= 32 chars. |
| **OTP Provider** | `OTP_DELIVERY_MODE` (`mock`/`live`), `OTP_PRIMARY_CHANNEL`, `OTP_FALLBACK_CHANNEL`, `OTP_EXPIRE_MINUTES`, `OTP_MAX_ATTEMPTS`, `SMS_PROVIDER_NAME`, `SMS_PROVIDER_API_KEY` (`SecretStr`), `SMS_SENDER_ID` | Required in Prod (`live`) | Local dev uses `mock`. Production requires `live` mode plus credentials for configured WhatsApp/SMS channels. |
| **WhatsApp Business** | `WHATSAPP_CLOUD_API_ENABLED`, `WHATSAPP_BUSINESS_API_URL`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN` (`SecretStr`), `WHATSAPP_WEBHOOK_VERIFY_TOKEN` (`SecretStr`) | Optional in MVP (`false`) | When `true`, `WHATSAPP_PHONE_NUMBER_ID` and `WHATSAPP_ACCESS_TOKEN` are required. |
| **Firebase FCM** | `FCM_ENABLED`, `FCM_PROJECT_ID`, `FCM_CREDENTIALS_FILE`, `FCM_CREDENTIALS_JSON` (`SecretStr`) | Optional when disabled | When `true`, requires `FCM_PROJECT_ID` and either `FCM_CREDENTIALS_FILE` or `FCM_CREDENTIALS_JSON`. |
| **Razorpay** | `RAZORPAY_ENABLED`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` (`SecretStr`), `RAZORPAY_WEBHOOK_SECRET` (`SecretStr`) | Optional when disabled | When `true`, all three keys are required (non-placeholder in production). |

### Production Secret-Management Guidance
- Keep `backend/.env` strictly local and never commit `.env`, `*.pem`, `*.key`, or `*firebase-adminsdk*.json` (all excluded in root `.gitignore`).
- In production deployments (decided per store in Phase 70), inject secrets via environment variables or a host secret manager rather than committing `.env` files to source control.
- Use `settings.safe_summary()` for safe non-secret diagnostics; secret fields use `SecretStr` and `redact_sensitive_text()` strips credentials from errors/logs.

### Validate Local Configuration
Run from `backend/`:

```powershell
python -c "from app.core.config import load_validated_settings; print(load_validated_settings().safe_summary())"
```

---

## Database Migrations (Alembic — Phase 9)

Run migrations from `backend/` (credentials are read securely from `backend/.env`; `alembic.ini` stores no URL or password):

```powershell
# Apply migrations to head
.\.venv\Scripts\alembic.exe upgrade head

# Inspect current applied revision
.\.venv\Scripts\alembic.exe current

# Verify live PostgreSQL schema matches SQLAlchemy Base.metadata (zero drift)
.\.venv\Scripts\alembic.exe check
```

---

## Common API Response & Error Handling (Phase 11)

All standard API endpoints use one predictable 5-field JSON envelope (`app/schemas/common.py` + `app/utils/responses.py`), except statuses where HTTP forbids a response body (`204`, `205`, `304`, and `1xx`).

### Standard Success Response (`200 OK` / `201 Created`)

```json
{
  "success": true,
  "message": "Fetched successfully.",
  "data": { "id": "019535d9-3df7-79fb-b466-fa907fa17f9e" },
  "error": null,
  "meta": {
    "page": 1,
    "page_size": 20,
    "total_items": 1,
    "total_pages": 1,
    "has_next": false,
    "has_previous": false
  }
}
```

- Use `ApiResponse[MySchema]` as a route `response_model` or build responses with `success_response(...)`, `created_response(...)`, and `empty_response()` (emits an empty body for `204 No Content`).

### Standard Error Response

```json
{
  "success": false,
  "message": "Request validation failed.",
  "data": null,
  "error": {
    "code": "VALIDATION_ERROR",
    "details": [
      {
        "field": "pin",
        "message": "String should have at least 4 characters",
        "code": "string_too_short"
      }
    ]
  },
  "meta": null
}
```

- Submitted client input values (PINs, OTPs, passwords) are never echoed inside validation `details`.

### HTTP Status-Code & Exception Conventions

| Status | Error Code | Raised Exception / Source |
|---|---|---|
| `400` | `BAD_REQUEST` | `BadRequestException` |
| `401` | `UNAUTHORIZED` | `UnauthorizedException` (sets `WWW-Authenticate: Bearer`) |
| `403` | `FORBIDDEN` | `ForbiddenException` |
| `404` | `NOT_FOUND` | `NotFoundException` or unmatched route |
| `405` | `METHOD_NOT_ALLOWED` | FastAPI/Starlette method mismatch |
| `409` | `CONFLICT` / `FOREIGN_KEY_VIOLATION` | `ConflictException` or SQLAlchemy `IntegrityError` (`23505`/`23503`) |
| `422` | `VALIDATION_ERROR` / `BUSINESS_RULE_VIOLATION` | `RequestValidationError`, malformed JSON, or `BusinessRuleException` |
| `429` | `RATE_LIMITED` | `RateLimitException` (supports `Retry-After` header) |
| `500` | `INTERNAL_SERVER_ERROR` | Unexpected exceptions (client receives generic message only) |

### Using Reusable Schemas & Custom Exceptions

```python
from app.core.exceptions import NotFoundException
from app.schemas import ApiResponse
from app.utils import created_response, empty_response

# Raising domain errors cleanly from services/routes:
raise NotFoundException("Order not found.")

# Returning structured responses:
return created_response(data=order_dto, message="Order created.")
return empty_response()  # 204 No Content with no body
```

### Safe Error Logging
- Handled `4xx` validation/domain errors return structured envelopes cleanly without noisy tracebacks.
- `5xx` errors, `IntegrityError`, and unhandled exceptions are logged **once** on `smart_kirana.errors` after running `redact_sensitive_text()` over exception strings and formatted tracebacks so DSN passwords, JWT secrets, and gateway tokens never reach logs or HTTP responses.

---

## Logging & Monitoring Foundation (Phase 12)

### Logging Architecture (`app/core/logging.py`)
- Centralized `smart_kirana` logger namespace using Python's standard `logging` module with `configure_logging()` (idempotent across repeated app creations — no duplicate handlers).
- **Outputs:** Console (`stdout`) + `RotatingFileHandler` (`logs/smart_kirana.log` locally; excluded from Git via `.gitignore`).
- **Format (`LOG_FORMAT`):** `text` (readable single-line local dev format) or `json` (single-line structured JSON with `timestamp`, `level`, `logger`, `request_id`, `message`, plus safe HTTP fields).
- **Redaction:** `SecretRedactingFilter` and `StructuredFormatter.formatException()` mask URL passwords and configured `SecretStr` values (`***`) across console, file logs, and tracebacks.

### Logging Configuration Variables
- `LOG_LEVEL` (`CRITICAL` / `ERROR` / `WARNING` / `INFO` / `DEBUG`, default `INFO`; `DEBUG` is blocked in `production`)
- `LOG_FORMAT` (`text` or `json`, default `text`)
- `LOG_TO_FILE` (`true` / `false`, default `true`)
- `LOG_FILE_PATH` (default `logs/smart_kirana.log`)
- `LOG_MAX_BYTES` (default `5242880` = 5 MB)
- `LOG_BACKUP_COUNT` (default `5`)

### Request ID & HTTP Access Logging (`app/core/middleware.py`)
- Every HTTP request accepts a safe incoming `X-Request-ID` (`[A-Za-z0-9._-]{1,64}`) or generates a fresh UUID4.
- The correlation ID is bound to `request_id_ctx` and `request.state.request_id`, included in application/error logs, and returned in the `X-Request-ID` response header.
- HTTP logs record only `method`, `path`, `status_code`, `duration_ms`, and `request_id` — request bodies, PINs, OTPs, `Authorization` headers, and cookies are never logged.

### Liveness vs. Database Readiness Endpoints
- **Liveness (`/health`, `/api/v1/health`):** Confirms the FastAPI process is up (`200 OK`) without touching PostgreSQL.
- **Readiness (`/health/ready`, `/api/v1/health/ready`):** Executes `check_database_connection()` (`SELECT 1`). Returns `200 OK` (`checks.database: "up"`) when ready or `503 Service Unavailable` (`SERVICE_NOT_READY`, `checks.database: "down"`) when PostgreSQL is unavailable — never crashing or leaking credentials.

### Safe Troubleshooting
1. Inspect `X-Request-ID` from the failing client response and search `backend/logs/smart_kirana.log` for that correlation ID.
2. Check `/health/ready` (`503` indicates PostgreSQL connectivity or configuration issues; verify `postgresql-x64-19` service and local `backend/.env` without printing credentials).

---

## Customer Registration API (Phase 13)

### Workflow & Endpoints
1. **`POST /api/v1/customers/register/request-otp`** (`200 OK`)
   - Validates and canonicalizes `mobile_number` (Indian 10-digit / `0`-prefixed / `91`-prefixed -> `+91XXXXXXXXXX`, or valid E.164).
   - Resolves an active store (`store_id` optional when exactly 1 active store exists; required if multiple active stores exist).
   - Rejects already-registered `(store_id, mobile_number)` accounts (`409 CONFLICT`), while preserving eligibility for unlinked Walk-in POS mobile profiles (`user_id IS NULL`).
   - Generates a CSPRNG 6-digit OTP, stores a salted SHA-256 hash in `otp_verifications` (`purpose='REGISTER'`, `expires_at`, `max_attempts`), supersedes prior active registration OTPs, and returns safe delivery metadata (never returning or logging plaintext OTPs).
2. **`POST /api/v1/customers/register`** (`201 Created`)
   - Locks the latest `REGISTER` OTP row (`SELECT ... FOR UPDATE`), enforces expiry, `verified_at IS NULL`, `attempt_count < max_attempts` (persisting failed attempt counts before raising `400 INVALID_OTP` / `429 OTP_MAX_ATTEMPTS_EXCEEDED`), and verifies the OTP in constant time.
   - Atomically creates `users` (`role='CUSTOMER'`, `scrypt` hashed numeric PIN `4-6` digits, `preferred_language` `'en'`/`'hi'`) and `customers` (`is_walkin_cash_generic=False`), or binds `user_id` to an existing POS mobile-number `Customer` row. Never modifies the store's generic `Walk-in Cash Customer`.
   - Returns `201 Created` without exposing PINs, hashes, OTPs, or JWT tokens (JWT issuance belongs to Phases 15–16).

### Example Payloads

```json
// POST /api/v1/customers/register/request-otp -> 200 OK
{ "mobile_number": "9876543210" }

// Response:
{
  "success": true,
  "message": "Registration OTP dispatched successfully.",
  "data": {
    "store_id": "019535d9-3df7-79fb-b466-fa907fa17f9e",
    "mobile_number_masked": "+91******3210",
    "delivery_channel": "MOCK",
    "delivery_status": "SENT",
    "expires_in_seconds": 300
  },
  "error": null,
  "meta": null
}
```

### Live OTP Delivery Limitation (`ARCH-02`)
- Local development uses `OTP_DELIVERY_MODE=mock` (no plaintext OTP logged or returned in HTTP responses).
- `OtpDeliveryService` implements the `Q-01` WhatsApp primary -> SMS fallback abstraction, while real live vendor HTTP transports remain pending `ARCH-02` vendor selection; unconfigured live delivery fails explicitly with `503 OTP_DELIVERY_UNAVAILABLE` rather than faking delivery.

### Running Customer Registration Tests Locally
Tests spin up an isolated disposable PostgreSQL 19 database (leaving primary `smart_kirana` clean) and run all scenarios via:

```powershell
python -m pytest tests/test_customer_registration.py -v
```

---

## Shopkeeper Registration & Account Setup (Phase 14)

### Workflow & Approved Store Identity
Per **Q-06**, random users cannot self-register as a `SHOPKEEPER`. Activation preserves the existing 24-table schema (`store_id NOT NULL` on `admin_invitation_codes` and `otp_verifications`) and the authoritative original store name **`Smart Kirana`**:

1. **Local Bootstrap (`ENVIRONMENT=local` only):**
   Run from `backend/`:
   ```powershell
   .\.venv\Scripts\python.exe -m app.cli.bootstrap_shopkeeper
   ```
   - Idempotently creates the `Smart Kirana` store record (never duplicates `Store` when repeated; uses `[DEV PLACEHOLDER]` markers for pending owner/address/hours and `+910000000000` placeholder phone—zero personal phone numbers hardcoded and zero invented GST/legal details).
   - Generates a one-time CSPRNG Admin Invitation Code (`SK-XXXX-XXXX-XXXX-XXXX`), stores only its SHA-256 hash (`admin_invitation_codes`), and prints the plaintext code **once** in your local terminal (never logged to files).
   - Fails cleanly outside `ENVIRONMENT=local` (blocked in `development`, `testing`, `staging`, and `production`), and no HTTP endpoint exists to mint invitation codes.

2. **`POST /api/v1/shopkeepers/register/request-otp` (`200 OK`):**
   - **Required fields:** `store_id` (UUID), `invitation_code`, `mobile_number`.
   - Validates active store, active/unexpired/unconsumed invitation code, ensures mobile number is not already registered as a `SHOPKEEPER` or `CUSTOMER` (`409` prevents converting Customer accounts), and dispatches `SHOPKEEPER_ACTIVATE` OTP via `Q-01`.
   - **Local Dev OTP Convenience:** Strictly when `ENVIRONMENT=local` and `OTP_DELIVERY_MODE=mock`, `data.dev_mock_otp` includes the 6-digit OTP so you can complete local Swagger/mobile testing manually. In `testing`, `staging`, and `production`, `dev_mock_otp` is always `null`, and OTPs are never written to logs. Real WhatsApp/SMS delivery awaits `ARCH-02` vendor integration (unconfigured live transport raises `503 OTP_DELIVERY_UNAVAILABLE`).

3. **`POST /api/v1/shopkeepers/register` (`201 Created`):**
   - **Required fields:** `store_id`, `invitation_code`, `mobile_number`, `otp_code`, `full_name`, `pin` (4–6 numeric digits).
   - **Optional fields:** `preferred_language` (`en`/`hi`, default `en`), `store_address_line`, `store_opening_hours`, `upi_id`, `upi_display_name`.
   - Row-locks `stores`, `admin_invitation_codes`, and `otp_verifications` (`SELECT ... FOR UPDATE`), validates OTP (single use, expiry, attempt limit), creates `User(role="SHOPKEEPER", scrypt pin_hash)`, consumes the invitation code (`used_count = 1`), and updates owner/contact/setup fields while **preserving `store.name_en = "Smart Kirana"`**. Returns `201 Created` without issuing JWTs (deferred to Phases 15–16).

### Testing With Your Own Mobile Number Locally
1. Ensure `backend/.env` has `ENVIRONMENT=local` and `OTP_DELIVERY_MODE=mock`.
2. Run `.\.venv\Scripts\python.exe -m app.cli.bootstrap_shopkeeper` to get your `Store ID` and one-time `Invitation Code`.
3. Start the server (`uvicorn app.main:app --reload`) and open `http://127.0.0.1:8000/docs`.
4. Call `POST /api/v1/shopkeepers/register/request-otp` entering that `store_id`, `invitation_code`, and **your own mobile number**. Copy `dev_mock_otp` from the response.
5. Call `POST /api/v1/shopkeepers/register` with `store_id`, `invitation_code`, your mobile number, `otp_code`, `full_name`, and chosen numeric `pin`.

### Development vs. Production Data & Security Rules
- Local development `[DEV PLACEHOLDER]` addresses are rejected in `ENVIRONMENT=production` (`422 PRODUCTION_STORE_DETAILS_REQUIRED`) unless real business details are supplied through authorized setup.
- Production cannot run `bootstrap_shopkeeper` or `OTP_DELIVERY_MODE=mock`.
- Real shopkeeper deployment requires authorized production provisioning and genuine business/store details.

---

## Login, JWT Authentication & Logout (Phases 15–16 / Approved `ARCH-06`)

Approved **ARCH-06** defaults enforced across authentication:
- **Access token TTL:** **15 minutes** (`JWT_ACCESS_TOKEN_EXPIRE_MINUTES=15`), signed via `HS256` (`PyJWT`) with `sub`, `sid`, `store_id`, `role`, `type="access"`, `iss`, `aud`, `jti`, `iat`, `nbf`, and `exp`.
- **Refresh token TTL:** **30 days** (`JWT_REFRESH_TOKEN_EXPIRE_DAYS=30`), stored **only as domain-separated SHA-256 hashes** (`user_sessions.refresh_token_hash`).
- **Mandatory rotation & reuse detection:** Every successful refresh atomically replaces `refresh_token_hash` inside `SELECT ... FOR UPDATE`; presenting a previously rotated refresh token revokes `user_sessions.revoked_at` for the entire session family (`401 REFRESH_TOKEN_REUSE_DETECTED`).
- **Server-side logout:** Immediately sets `user_sessions.revoked_at` so both access JWTs (`sid`) and refresh tokens stop working (`401 SESSION_REVOKED`).
- **PIN lockout:** **5** failed PIN attempts (`LOGIN_MAX_FAILED_PIN_ATTEMPTS=5`) lock login for **15 minutes** (`LOGIN_PIN_LOCKOUT_MINUTES=15`).
- **Secret handling:** `production` and `staging` require configured non-placeholder `JWT_SECRET_KEY` (`>= 32` chars); `local`/`development`/`testing` generate an ephemeral per-process CSPRNG key when `JWT_SECRET_KEY` is omitted so no secret is ever hardcoded.

### Endpoints

1. **`POST /api/v1/auth/login` (`200 OK`):**
   - Accepts `mobile_number`, `pin` (4–6 numeric digits), optional `store_id`, and optional `device_label`.
   - Verifies scrypt PIN hash + account status (`401 INVALID_CREDENTIALS` on unknown/wrong credentials, post-PIN `403 ACCOUNT_INACTIVE`, `429 PIN_TEMPORARILY_LOCKED`), creates a `UserSession`, and returns `Bearer` `access_token`, `refresh_token`, `expires_in` (`900`), `refresh_expires_in` (`2592000`), and `session_id`.

2. **`POST /api/v1/auth/refresh` (`200 OK`):**
   - Accepts `refresh_token` and optional `store_id` isolation guard.
   - Atomically rotates the refresh token, detects stale replay (`401 REFRESH_TOKEN_REUSE_DETECTED`), checks expiry/revocation/inactive status, and issues a fresh access + refresh pair.

3. **`POST /api/v1/auth/logout` (`200 OK`, Bearer JWT required):**
   - Authenticates via `get_current_user` and revokes the active PostgreSQL `UserSession` (`revoked_at`) immediately.

4. **`GET /api/v1/auth/me` (`200 OK`, Bearer JWT required):**
   - Protected endpoint verifying JWT signature, expiry, `iss`, `aud`, unrevoked `UserSession`, active `User`/`Store`/`Customer`, and store isolation via `get_current_user`.

---

## Role-Based Access Control (Phase 17)

Built directly on `get_current_user` / `AuthenticatedActor` (`app/api/dependencies.py`) and reusable isolation helpers (`app/services/rbac.py`):

- **Role Dependencies:**
  - `require_customer` — permits only active `CUSTOMER` accounts linked to an active non-generic `Customer` profile (`401` on missing/invalid auth, `403 INSUFFICIENT_ROLE` for `SHOPKEEPER`, `403 ACCOUNT_INACTIVE` for inactive accounts/stores).
  - `require_shopkeeper` — permits only active `SHOPKEEPER` accounts (`401` on missing/invalid auth, `403 INSUFFICIENT_ROLE` for `CUSTOMER`).
  - `require_roles(*allowed_roles)` — shared parameterized role dependency helper.
- **Authorization & DB-Query Isolation Helpers:** `ensure_store_scope`, `ensure_customer_ownership`, `apply_store_scope`, `get_store_scoped_customer`, and `get_store_scoped_shopkeeper_context`.
- **RBAC Verification Routes:**
  - `GET /api/v1/customer/rbac-context` (`require_customer`)
  - `GET /api/v1/shopkeeper/rbac-context` (`require_shopkeeper`)
  - `GET /api/v1/shopkeeper/rbac-context/customers/{customer_id}` (`require_shopkeeper`)

---

## Customer Profile Management (Phase 18)

Authenticated customers manage their own profile strictly through `Depends(require_customer)` with DB-level `store_id` and ownership isolation:

1. **`GET /api/v1/customer/profile` (`200 OK`, `require_customer`):**
   - Returns `user_id`, `customer_id`, `store_id`, `role="CUSTOMER"`, `full_name`, registered `mobile_number`, `preferred_language` (`en` / `hi`), `is_active`, timestamps, and linked store contact/display info (`store`: `store_id`, `name_en`, `name_hi`, `phone_number`, `address_line`, `opening_hours`, `is_active`).

2. **`PATCH /api/v1/customer/profile` (`200 OK`, `require_customer`):**
   - Updates **only** `full_name` (automatically synchronized across both `users` and `customers`) and/or `preferred_language` (`en` or `hi`).
   - Uses `ConfigDict(extra="forbid")` so attempts to modify `mobile_number`, `role`, `user_id`, `customer_id`, `store_id`, `is_active`, or `pin` return `422 VALIDATION_ERROR`.

---

## Shopkeeper Profile & Store Information (Phase 19)

Authenticated shopkeepers manage their own profile and store details strictly through `Depends(require_shopkeeper)` with DB-level `store_id` isolation:

1. **`GET /api/v1/shopkeeper/profile` (`200 OK`, `require_shopkeeper`):**
   - Returns `user_id`, `store_id`, `role="SHOPKEEPER"`, `full_name`, registered `mobile_number`, `preferred_language` (`en` / `hi`), `is_active`, timestamps, and nested `store` details (`email` is omitted as it is not part of the approved `User` schema).

2. **`PATCH /api/v1/shopkeeper/profile` (`200 OK`, `require_shopkeeper`):**
   - Updates **only** `full_name` and/or `preferred_language` (`en` or `hi`); rejects `mobile_number`, `role`, `user_id`, `store_id`, `is_active`, `pin`, and extra keys (`422 VALIDATION_ERROR`).

3. **`GET /api/v1/shopkeeper/store` (`200 OK`, `require_shopkeeper`):**
   - Returns `store_id`, `name_en`, `name_hi`, `owner_name`, `phone_number`, `address_line`, `opening_hours`, `upi_id`, `upi_display_name`, `is_active`, `created_at`, and `updated_at` for the shopkeeper's bound store.

4. **`PATCH /api/v1/shopkeeper/store` (`200 OK`, `require_shopkeeper`):**
   - Updates permitted store fields (`name_en`, `name_hi`, `phone_number`, `address_line`, `opening_hours`, `upi_id`, `upi_display_name`). Rejects `owner_name`, `store_id`, `id`, `is_active`, and invalid inputs (`422 VALIDATION_ERROR`).

---

## Customer Order Creation & Database Storage (Phase 38)

Authenticated customers submit reviewed shopping lists strictly through `Depends(require_customer)` with PostgreSQL row locking, DB-level `store_id` isolation, atomic multi-row persistence, and zero schema changes (`app/schemas/orders.py`, `app/services/orders.py`, `app/api/orders.py`):

1. **Endpoint:** `POST /api/v1/customer/orders` (`201 Created`, or `200 OK` on identical idempotent replay)
   - **Authentication & Isolation:** Requires valid `CUSTOMER` Bearer JWT (`require_customer`). Derives `customer_id` exclusively from the authenticated `Customer` row (locks customer row with `SELECT ... FOR UPDATE`), rejects extra client fields including `customer_id` overrides (`ConfigDict(extra="forbid")`), and enforces `store_id == actor.store_id` (`403 CROSS_STORE_ACCESS_FORBIDDEN`).
   - **Request Structure (`CustomerOrderCreateRequest`):**
     - `store_id`: `UUID` matching authenticated store.
     - `items`: `1..100` items (`CATALOG` or `CUSTOM_REQUEST`).
     - `CATALOG` items require `product_id`, positive `requested_qty` (`NUMERIC(10,3)`, max 3 decimal places), and `requested_unit` (`1..30` chars). Backend resolves and snapshots `name_en`/`name_hi` strictly from PostgreSQL `products`, rejecting cross-store products (`403`), missing products (`404`), duplicate `product_id` lines (`422`), and inactive/unavailable products (`422`).
     - `CUSTOM_REQUEST` items require non-whitespace `custom_product_name` (`1..180` chars), `product_id: null`, optional paired `requested_qty` + `requested_unit` (persisted safely under existing NOT NULL `order_items` constraints as `1.000` / `"unspecified"` with `is_quantity_specified: false` when omitted), and optional `notes` (`<= 250` chars). Never inserts custom requests into `products`.
   - **Atomic Persistence & Numbering:** Wraps `Order` + `OrderItem` creation in a single database transaction using PostgreSQL sequence `seq_order_number` (`ORD-000001`, ...), rolling back completely if any item fails validation or DB persistence.
   - **Retry Idempotency:** Optional `Idempotency-Key` header (`<= 100` chars) replays matching orders cleanly (`200 OK`) and rejects mismatched payload reuse (`409 IDEMPOTENCY_CONFLICT`) without altering database schema.
   - **Strict Scope Boundaries:** No product prices, invoices, or order/delivery/pickup statuses are created or exposed; notification creation executes atomically with Phase 38 persistence (Phase 39).
   - **Verification (`backend/tests/test_orders.py`):** Verified schema validation, catalog-only, custom-only, mixed orders, trusted DB name enforcement, auth/RBAC/cross-store checks, atomic rollback, and idempotency against disposable PostgreSQL 19 DBs.

---

## Individual New Order Notifications (Phase 39)

Integrated atomic individual shopkeeper notification persistence into customer order creation (`app/services/notifications.py`, `app/services/orders.py`):

1. **Store-Scoped Recipient Resolution (`resolve_store_shopkeeper_recipient`):**
   - Queries `users` scoped strictly to `Order.store_id` where `role = 'SHOPKEEPER'` and `is_active = TRUE` (ordered deterministically). Fails with `422 SHOPKEEPER_UNAVAILABLE` and rolls back the order atomically if no active shopkeeper exists for that store.
2. **In-Transaction Persistence (`create_new_order_notification`):**
   - Called inside `create_customer_order` prior to `db.commit()`, writing one `notifications` record (`notification_type='NEW_ORDER'`, `reference_type='ORDER'`, `reference_id=order.id`, bilingual `title_en`/`title_hi`/`body_en`/`body_hi` referencing `order.order_number` and item count without exposing customer mobile numbers or secrets) and one paired `notification_outbox` record (`event_type='NEW_ORDER'`, `delivery_status='PENDING'`, `retry_count=0`).
   - Failed orders or failed notification creation roll back atomically together; idempotent order replays return the existing order without duplicating `notifications` or `notification_outbox` rows.
3. **Strict Scope Boundaries:** Direct FCM delivery (`Phase 61`), notification center endpoints/unread badges (`Phase 62`), WhatsApp dispatch (`Phase 63`), and shopkeeper order dashboard APIs (`Phase 40`) remain deferred to their target phases.
4. **Verification (`backend/tests/test_order_notifications.py`):** Verified 1:1 order-to-notification persistence, distinct notifications per order, active-shopkeeper & store isolation, idempotent replay deduplication, zero orphan notifications on failures/auth errors/missing shopkeeper rollbacks, and notification integrity.

---

## Shopkeeper Order Dashboard (Phase 40)

Authenticated shopkeepers retrieve their store's customer orders strictly through `Depends(require_shopkeeper)` with DB-level `store_id` isolation and pagination (`app/schemas/orders.py`, `app/services/orders.py`, `app/api/orders.py`):

1. **Endpoint:** `GET /api/v1/shopkeeper/orders?page=1&page_size=20` (`200 OK`)
   - **Authentication & Isolation:** Requires valid `SHOPKEEPER` Bearer JWT (`require_shopkeeper`). Verifies active `User` + `Store` strictly from `actor.store_id` and never trusts client-supplied `store_id` or `shopkeeper_id` query params (`401` on invalid/missing auth, `403` for `CUSTOMER` role or inactive accounts).
   - **Query & Projection:** Joins `Customer` strictly on `(Customer.id == Order.customer_id AND Customer.store_id == actor.store_id)` and aggregates `OrderItem` counts scoped by `OrderItem.store_id == actor.store_id`. Orders deterministically newest-first (`created_at DESC, id DESC`), returning `order_id`, `order_number`, `store_id`, `customer_display_name`, `item_count`, and `created_at` alongside `PaginationMeta` (`page`, `page_size` `1..100`, `total_items`, `total_pages`, `has_next`, `has_previous`).
   - **Strict Scope Boundaries:** Exposes zero customer mobile numbers, balances, prices, unread/read status flags (`Phase 41`), or detailed item lines (`Phase 42`).
   - **Verification (`backend/tests/test_shopkeeper_orders.py`):** Verified shopkeeper access, cross-store isolation (including spoofed `store_id` query rejection), `CUSTOMER` `403` rejection, `401` rejection, empty state, deterministic newest-first ordering, and multi-page pagination against disposable PostgreSQL 19 DBs.

---

## New / Unread Order Management (Phase 41)

Reuses existing Phase 39 `notifications` rows (`notification_type = 'NEW_ORDER'`, `reference_type = 'ORDER'`) to provide store- and recipient-scoped unread order tracking (`app/schemas/notifications.py`, `app/services/notifications.py`, `app/api/notifications.py`):

1. **Endpoints:**
   - `GET /api/v1/shopkeeper/notifications?page=1&page_size=20&unread_only=false` (`200 OK`): Returns newest-first `NEW_ORDER` notifications scoped strictly by `actor.store_id` AND `actor.user_id` (plus joined `order_number` and live `unread_count`), deterministic `created_at DESC, id DESC` sorting, and `PaginationMeta`. Ignores non-`NEW_ORDER` notification types cleanly.
   - `POST /api/v1/shopkeeper/notifications/{notification_id}/read` (`200 OK`): Row-locks and marks the targeted `NEW_ORDER` notification as read (`is_read = True`, `read_at`), keeps paired `orders.is_read` / `orders.read_at` synchronized, remains idempotent when already read (preserving original `read_at`), and returns the refreshed `unread_count`. Rejects cross-store or cross-recipient IDs with `403 CROSS_STORE_ACCESS_FORBIDDEN` and unknown IDs with `404 NOTIFICATION_NOT_FOUND`.
   - `POST /api/v1/shopkeeper/notifications/read-all` (`200 OK`): Atomically marks all unread `NEW_ORDER` notifications for `(actor.store_id, actor.user_id)` as read (`UPDATE ... RETURNING`), syncs paired `orders`, and returns `marked_count` plus `unread_count = 0`.
2. **Strict Scope Boundaries:** Uses `notifications` without adding tables or schema migrations, leaving Phase 42 Order Details, Phase 61 FCM push dispatch, and Phase 62 full Notification Center out of scope.
3. **Verification (`backend/tests/test_shopkeeper_notifications.py`):** Verified notification listing, `unread_only` filtering, newest-first pagination, single-read idempotency, atomic `read-all`, `Order` read-flag sync, non-`NEW_ORDER` exclusion, `401`/`403` RBAC, cross-store/cross-recipient isolation, and `404` handling.

---

## Order Details & Customer Information (Phase 42)

Authenticated shopkeepers inspect an individual customer order read-only with complete item lines and store-scoped customer contact details (`app/schemas/orders.py`, `app/services/orders.py`, `app/api/orders.py`):

1. **Endpoint:** `GET /api/v1/shopkeeper/orders/{order_id}` (`200 OK`)
   - **Authentication & Store Isolation:** Requires valid `SHOPKEEPER` Bearer JWT (`require_shopkeeper`), validates active `Store` + `User` scoped to `actor.store_id`, and queries `Order`, `Customer`, `OrderItem`, and `Product` strictly within `actor.store_id`. Returns uniform `404 ORDER_NOT_FOUND` for both unknown UUIDs and orders belonging to other stores (zero cross-store existence leakage).
   - **Response Structure (`ShopkeeperOrderDetailData`):**
     - Order metadata: `order_id`, `order_number`, `store_id`, `created_at`, `item_count`.
     - Customer summary (`ShopkeeperOrderCustomerDetailData`): `customer_id`, `display_name`, `mobile_number` (when available for registered store customers; `null` for generic walk-in or absent mobile), `is_walkin_cash_generic`, `is_customer_available`. Omits PINs, hashes, OTPs, JWTs, notes, and Udhaar balances.
     - Complete item list (`items: list[ShopkeeperOrderItemDetailData]`): Ordered deterministically (`created_at ASC, id ASC`), cleanly distinguishing `CATALOG` (resolving trusted `name_en` / `name_hi` from DB `products` with snapshot fallback) from `CUSTOM_REQUEST` (`product_id: null`, preserved custom name, `is_quantity_specified`, and optional `notes`). Safely returns `item_count: 0`, `items: []` if an order has no line rows.
   - **Strict Scope Boundaries:** Strictly read-only; exposes no product prices, manual line amounts, invoices, payment records, or order/pickup status fields, and does not alter Phase 41 notification/order read flags.
   - **Verification (`backend/tests/test_shopkeeper_order_details.py`):** Verified complete catalog + custom-request fidelity, trusted DB catalog resolution, Phase 41 unread-flag preservation, empty-items & blank-customer-name safety, `401`/`403` RBAC, and identical `404` non-leakage on cross-store access.

---

## Shopkeeper Product Management & Customer Catalog (Phase 43)

Implemented bilingual store-scoped product management (`app/schemas/catalog.py`, `app/services/catalog.py`, `app/api/catalog.py`, mounted via `app/api/router.py`) alongside the public customer catalog read endpoint without schema migrations or price scope creep:

1. **Approved 9 Q-07 Categories (`ensure_store_approved_categories`):**
   - Idempotently seeds all 9 bilingual Q-07 categories (`Atta, Rice & Dal`, `Oil & Ghee`, `Spices`, `Snacks & Biscuits`, `Dairy Products`, `Beverages`, `Personal Care`, `Household`, `Others`) scoped strictly per `store_id` via PostgreSQL `ON CONFLICT DO NOTHING`.
2. **Shopkeeper Product Management Endpoints (`require_shopkeeper`):**
   - `GET /api/v1/shopkeeper/categories` (`200 OK`): Returns the authenticated shopkeeper's store categories in canonical `sort_order`.
   - `GET /api/v1/shopkeeper/products` (`200 OK`): Supports bilingual `search` (`ilike`), `category_id` filter, `include_inactive`, and pagination (`page`, `page_size`) strictly scoped to `actor.store_id`.
   - `POST /api/v1/shopkeeper/products` (`201 Created`): Validates `category_id`, trimmed `name_en` (`1..150`), trimmed `name_hi` (`1..150`), trimmed `default_unit` (`1..30`), and `is_active`, rejects unknown/extra fields (`ConfigDict(extra="forbid")`), enforces case-insensitive English and Hindi duplicate prevention (`409 DUPLICATE_PRODUCT`) within the store, and rejects foreign categories (`404 CATEGORY_NOT_FOUND`).
   - `PATCH /api/v1/shopkeeper/products/{product_id}` (`200 OK`): Row-locks and updates editable bilingual product fields strictly in `actor.store_id` (`404 PRODUCT_NOT_FOUND` outside store).
   - `POST /api/v1/shopkeeper/products/{product_id}/activate` & `POST /api/v1/shopkeeper/products/{product_id}/deactivate` (`200 OK`): Idempotent store-scoped active-state toggles.
3. **Customer Catalog Read Endpoint (`require_customer`):**
   - `GET /api/v1/customer/catalog` (`200 OK`): Resolves `store_id` exclusively from the authenticated `Customer` session, returns only active Q-07 categories and active products (`is_active = True`), and deliberately excludes `internal_reference_price`, costs, inactive items, and image URLs.
4. **Strict Scope Boundaries:** No order quantity/availability review (`Phase 45`), manual billing/invoices (`Phases 46–48`), images, or status tracking.
5. **Verification (`backend/tests/test_shopkeeper_catalog.py`):** Verified Q-07 category seeding, create/edit/search/activate/deactivate, duplicate EN/HI prevention (`409`), extra-field rejection (`422`), customer price/inactive exclusion, and cross-store/cross-role isolation.

---

## Add, Edit & Manage Product Prices (Phase 44)

Implemented shopkeeper-only monetary reference price management (`app/schemas/catalog.py`, `app/services/catalog.py`, `app/api/catalog.py`) reusing `products.internal_reference_price` (`Numeric(12, 2)`, check constraint `>= 0`) without schema migrations:

1. **Endpoints & Monetary Validation (`require_shopkeeper`):**
   - `PATCH /api/v1/shopkeeper/products/{product_id}/price` (`200 OK`, `ShopkeeperProductPriceUpdateRequest`): Validates non-negative finite decimals (`0.00 .. 9999999999.99`, max `2` decimal places) or `null` to clear, quantizing saved amounts to `2` decimal places strictly within `actor.store_id` (`404 PRODUCT_NOT_FOUND` outside store).
   - `POST /api/v1/shopkeeper/products` & `PATCH /api/v1/shopkeeper/products/{product_id}` also support optional `internal_reference_price` (preserving existing saved price when omitted from `PATCH`, and clearing cleanly when explicitly `null`), returning `internal_reference_price` on `ShopkeeperProductData`.
2. **Customer Privacy & Billing Isolation Guarantees:**
   - `GET /api/v1/customer/catalog` (`CustomerCatalogProductData`), `POST /api/v1/customer/orders`, and `GET /api/v1/shopkeeper/orders/{order_id}` never expose or copy `internal_reference_price`. Creating customer orders leaves `OrderItem.manual_line_amount` `NULL` for manual shopkeeper entry during billing (`Phase 46`).
3. **Verification (`backend/tests/test_shopkeeper_catalog_prices.py`):** Verified valid/zero/negative/3-decimal/overflow validation, clearing to `null`, price preservation across unrelated `PATCH` edits, customer catalog privacy, zero billing auto-population, `401`/`403` RBAC, and cross-store `404` isolation.

---

## Order Quantity & Availability Review (Phase 45)

Implemented shopkeeper quantity & availability review on existing `orders` and `order_items` columns (`is_available`, `fulfilled_qty`, `fulfilled_unit`) without schema migrations (`app/schemas/orders.py`, `app/services/orders.py`, `app/api/orders.py`):

1. **Endpoint:** `PATCH /api/v1/shopkeeper/orders/{order_id}/review` (`200 OK`, `ShopkeeperOrderReviewRequest` -> `ShopkeeperOrderDetailData`)
   - **Authentication & Isolation:** Enforces `require_shopkeeper` and strict `actor.store_id` locking (`SELECT ... FOR UPDATE` on `Order` and `OrderItem`), returning `404 ORDER_NOT_FOUND` for orders outside `actor.store_id` and `404 ORDER_ITEM_NOT_FOUND` for foreign item IDs.
   - **Order Integrity & Billing Locks:** Blocks reviews on cancelled orders (`409 ORDER_CANCELLED`) or orders with an existing invoice (`409 ORDER_ALREADY_INVOICED`), rejects duplicate `order_item_id` entries (`422`), verifies `CATALOG` product ownership in `actor.store_id`, keeps `CUSTOM_REQUEST` rows separate (`product_id IS NULL`), and preserves original `requested_qty`, `requested_unit`, `notes`, and `manual_line_amount = NULL` verbatim.
   - **Availability & Quantity Rules:** Marking `is_available = false` rejects positive `fulfilled_qty` (`422`) and persists `fulfilled_qty = NULL, fulfilled_unit = NULL`; marking `is_available = true` accepts positive decimal quantities (`> 0`, up to `3` decimals) with unit (`1..30` chars, rejecting `"unspecified"` for unspecified custom requests).
2. **Verification (`backend/tests/test_shopkeeper_order_review.py`):** Verified catalog quantity adjustment, custom-request availability & unit validation, original quantity preservation, zero pricing/manual-amount auto-fill, `401`/`403`/`404` isolation, and cancelled/invoiced `409` locks (`118 passed` across the complete backend suite).

---

## Manual Price Entry for Each Product (Phase 46)

Implemented manual line-item pricing on `order_items.manual_line_amount` (`Numeric(12, 2)`, check constraint `>= 0`) without schema migrations (`app/schemas/orders.py`, `app/services/orders.py`, `app/api/orders.py`):

1. **Endpoint:** `PATCH /api/v1/shopkeeper/orders/{order_id}/manual-prices` (`200 OK`, `ShopkeeperOrderManualPricesRequest` -> `ShopkeeperOrderDetailData`)
   - **Authentication & Locking:** Reuses shared `_lock_editable_order_and_items` (`require_shopkeeper`, `actor.store_id` scoping with `SELECT ... FOR UPDATE`, `404 ORDER_NOT_FOUND`, `404 ORDER_ITEM_NOT_FOUND`, `409 ORDER_CANCELLED`, and `409 ORDER_ALREADY_INVOICED`).
   - **Eligibility & Financial Integrity:** Rejects unavailable items (`422 ITEM_UNAVAILABLE_FOR_PRICING`), rejects items without a positive Phase 45 fulfilled quantity/unit (`422 ITEM_NOT_FULFILLED`), validates finite non-negative decimals (`0.00..9999999999.99`, max `2` decimal places) or explicit `null` to clear, rejects blank strings/duplicates/extra fields (`422`), clears `manual_line_amount = NULL` if Phase 45 `/review` later marks an item unavailable or clears `fulfilled_qty`, never copies or exposes `products.internal_reference_price`, preserves `requested_qty`/`fulfilled_qty`, and creates zero totals or invoices (`Phases 47–48`).
2. **Verification (`backend/tests/test_shopkeeper_order_manual_prices.py`):** Verified eligible catalog & custom-request amount entry, editing, clearing, invalid values, unavailable/unfulfilled rejection, reference-price independence, `401`/`403`/`404` isolation, and cancelled/invoiced `409` guards (`120 passed` across the complete backend suite).

---

## Automatic Bill Total Calculation (Phase 47)

Implemented server-side Decimal bill total calculation without creating invoices, payments, or Udhaar ledger entries (`app/schemas/orders.py`, `app/services/orders.py`, `app/api/orders.py`):

1. **Endpoint:** `GET /api/v1/shopkeeper/orders/{order_id}/bill-summary` (`200 OK`, optional `require_complete: bool = false`, returns `ShopkeeperOrderBillSummaryData`)
   - **Authentication & Isolation:** Enforces `require_shopkeeper` and strict `actor.store_id` scoping (`404 ORDER_NOT_FOUND` outside store, `401`/`403` RBAC, `422` invalid UUID).
   - **Calculation Rules:** Uses pure `Decimal` arithmetic (`0.01`), including only available items with valid `fulfilled_qty > 0`, valid non-unspecified `fulfilled_unit`, and `manual_line_amount IS NOT NULL`. Never multiplies `manual_line_amount` by quantity, never reads `products.internal_reference_price`, treats explicit `0.00` as priced, returns `subtotal = None` when zero items have entered amounts (never silently treating missing prices as `0.00`), reports `pricing_status`, `eligible_item_count`, `priced_item_count`, `pending_price_item_count`, `missing_price_items`, `unfulfilled_items`, and `unavailable_item_count`, and rejects incomplete/cancelled orders with `422`/`409` when `require_complete=true`.
2. **Verification (`backend/tests/test_shopkeeper_order_bill_summary.py`):** Verified Decimal summation, zero qty/reference-price multiplication, explicit zero vs. missing vs. cleared prices, unavailable/unfulfilled exclusion, RBAC/cross-store `404`/cancelled `409` guards, and zero invoice/payment/Udhaar creation (`122 passed` across the complete backend suite).

---

## Final Invoice Generation (Phase 48)

Implemented atomic, duplicate-safe immutable invoice generation and snapshot retrieval on existing `invoices` / `invoice_items` tables and PostgreSQL sequence `seq_invoice_number` (`app/schemas/orders.py`, `app/services/orders.py`, `app/api/orders.py`):

1. **Endpoints (`require_shopkeeper`, strict `actor.store_id` isolation):**
   - `POST /api/v1/shopkeeper/orders/{order_id}/invoice` (`201 Created`, `ShopkeeperInvoiceData`): Acquires `SELECT ... FOR UPDATE` row locks on `Order` and `OrderItem`, blocks cancelled (`409 ORDER_CANCELLED`) and duplicate/concurrent requests (`409 ORDER_ALREADY_INVOICED`), reuses Phase 47 `_compute_bill_summary_from_rows(require_complete=True)` to validate completion and compute authoritative `Decimal` `original_total`, assigns sequential `INV-XXXXXX` via `nextval('seq_invoice_number')`, and inserts `Invoice` (`invoice_source='APP_ORDER'`) plus immutable `InvoiceItem` snapshots in one ACID transaction. Never uses `internal_reference_price` and creates zero payments or Udhaar entries (`Phases 50+`).
   - `GET /api/v1/shopkeeper/orders/{order_id}/invoice` (`200 OK`, `ShopkeeperInvoiceData`): Returns persisted immutable `Invoice` and `InvoiceItem` snapshots (`404 INVOICE_NOT_FOUND` if not issued yet, `404 ORDER_NOT_FOUND` outside store).
2. **Verification (`backend/tests/test_shopkeeper_invoice_generation.py`):** Verified Phase 47 total parity, catalog + custom + zero-line + unavailable filtering, incomplete/cancelled/empty gates, `INV-000001`/`INV-000002` sequential numbering, snapshot immutability after product edits, post-invoice `/review` & `/manual-prices` `409` locks, atomic rollback on `InvoiceItem` failure, concurrent multi-thread single-invoice safety, `401`/`403`/`404` isolation, and zero payment/Udhaar creation (`124 passed` across the complete backend suite).

---

## Running Locally

Start the development server from `backend/`:

```powershell
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Verify endpoints in your browser or PowerShell:
- Root liveness check: `http://127.0.0.1:8000/health`
- API v1 liveness check: `http://127.0.0.1:8000/api/v1/health`
- Root DB readiness check: `http://127.0.0.1:8000/health/ready`
- API v1 DB readiness check: `http://127.0.0.1:8000/api/v1/health/ready`
- Swagger UI docs: `http://127.0.0.1:8000/docs`
- OpenAPI JSON schema: `http://127.0.0.1:8000/openapi.json`

---

## Running Automated Tests

From `backend/` with `.venv` activated:

```powershell
python -m pytest -v
```
