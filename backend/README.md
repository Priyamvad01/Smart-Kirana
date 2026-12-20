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

## Invoice Sharing & Store Context Logging (Phase 49)

Implemented store receipt context on immutable invoice responses and truthful Android share-attempt audit logging on existing `whatsapp_share_logs` with zero database migrations (`app/schemas/orders.py`, `app/services/orders.py`, `app/api/orders.py`, `app/api/router.py`):

1. **Store Context on `ShopkeeperInvoiceData`:** Added optional `store: ShopkeeperInvoiceStoreData` (`store_id`, `name_en`, `name_hi`, `phone_number`, `address_line`, `opening_hours`) populated from the authenticated `Store` record inside `_build_shopkeeper_invoice_data` for on-device PDF receipt generation (`expo-print`), without modifying `original_total`, `InvoiceItem` snapshots, or financial immutability.
2. **Share Attempt Audit Endpoint (`POST /api/v1/shopkeeper/invoices/{invoice_id}/share-logs`, `201 Created`):**
   - Mounted via `shopkeeper_invoices_router` (`/shopkeeper/invoices`) requiring `require_shopkeeper` and strict `actor.store_id` isolation (`401` unauthenticated, `403` customer role, uniform `404 INVOICE_NOT_FOUND` for missing or cross-store invoices).
   - Accepts strictly `channel: "ANDROID_SHARE"` and truthful share-sheet outcomes (`"SHARE_SHEET_OPENED"`, `"CANCELLED"`, `"UNAVAILABLE"`, `"SHARE_FAILED"`), rejecting assumed WhatsApp delivery claims (`"DELIVERED"`, `"READ"`, `"SENT"`), `"CLOUD_API"`, or extra fields (`422`).
   - Leaves `WhatsappShareLog.recipient_mobile = None` to avoid persisting unnecessary/unverified personal data from Android Share Sheet choices, and never touches `invoices`, `invoice_items`, `payments`, or `udhaar_ledger_entries`.
3. **Verification (`backend/tests/test_shopkeeper_invoice_share.py`):** Verified `ShopkeeperInvoiceData.store` parity, persistence of all 4 truthful `ANDROID_SHARE` outcomes with `recipient_mobile = None`, `422` rejection of `DELIVERED`/`READ`/`SENT`/`CLOUD_API`/extra fields, `401`/`403`/`404` isolation, and zero side effects on invoices/payments/Udhaar (`126 passed` across the complete backend suite).

---

## Customer Payment Interface Read-Only APIs (Phase 50)

Implemented minimum read-only customer invoice and payment-interface endpoints with zero database migrations (`app/schemas/customer_payments.py`, `app/services/customer_payments.py`, `app/api/customer_payments.py`, mounted via `app/api/router.py`):

1. **Endpoints (`require_customer`, strict JWT `actor.store_id` & `actor.customer_id` ownership):**
   - `GET /api/v1/customer/invoices?page=1&page_size=20` (`200 OK`, `CustomerInvoiceListData`): Lists newest-first issued invoices strictly belonging to the authenticated non-walkin customer in their active store, computing authoritative `Decimal` `original_total`, `net_payable_total`, verified `paid_amount`, `outstanding_amount`, `payment_summary_reliable=True`, and `payment_status` (`UNPAID` | `PARTIALLY_PAID` | `PAID`).
   - `GET /api/v1/customer/invoices/{invoice_id}/payment-interface` (`200 OK`, `CustomerInvoicePaymentInterfaceData`): Returns authoritative invoice, store contact info, billed items (without `internal_reference_price`), verified paid & pending verification totals, outstanding balance, `allows_full_payment` / `allows_partial_payment` flags, and `available_payment_methods` derived strictly from DB + `Settings` (`CASH` when outstanding > 0, `UPI` only when `store.upi_id` is configured, `RAZORPAY` only when `RAZORPAY_ENABLED` + credentials are configured with `is_online_execution_ready=False` and zero leaked secrets). Exposes truthful `unavailable_payment_methods` reasons without inventing QR codes, UPI handles, or transaction IDs, returns `404 INVOICE_NOT_FOUND` for missing/cross-customer/cross-store/walk-in invoices, and creates zero `Payment` or `UdhaarLedgerEntry` rows.
2. **Verification (`backend/tests/test_customer_payment_interface.py`):** Verified UNPAID/PARTIALLY_PAID/PAID Decimal balance math across `InvoiceAdjustment` and `VERIFIED` vs. `PENDING` payments, backend-configured method visibility, `401`/`403`/`404` ownership & cross-store isolation, secret non-leakage, and zero ledger/invoice mutations (`128 passed` across the complete backend suite).

---

## Cash & Direct UPI Payment Recording (Phase 51)

Implemented store-isolated Cash recording, Customer Direct Store UPI submission (`PENDING`), and Shopkeeper independent UPI verification (`VERIFIED` / `REJECTED`) using the existing `payments` table and PostgreSQL row locking with zero database migrations (`app/schemas/{customer_payments,shopkeeper_payments}.py`, `app/services/{customer_payments,shopkeeper_payments}.py`, `app/api/{customer_payments,shopkeeper_payments,router}.py`):

1. **Shopkeeper Endpoints (`require_shopkeeper`, strict `actor.store_id` scoping):**
   - `GET /api/v1/shopkeeper/invoices/{invoice_id}/payments` (`200 OK`, `ShopkeeperInvoicePaymentsSummaryData`): Computes authoritative `Decimal` `original_total`, `net_payable_total`, verified `paid_amount`, `pending_payment_amount`, `outstanding_amount`, `payment_status`, and chronological `payments` records (`404 INVOICE_NOT_FOUND` across stores).
   - `POST /api/v1/shopkeeper/invoices/{invoice_id}/payments/cash` (`201 Created`, or `200 OK` on idempotent replay): Acquires `SELECT ... FOR UPDATE` on `Invoice`, enforces `amount > 0` and `amount <= outstanding_amount`, optionally accepts `Idempotency-Key` (`409` on mismatched replay), inserts `Payment(payment_mode='CASH', verification_status='VERIFIED')`, preserves the immutable `Invoice`, and returns the updated summary.
   - `POST /api/v1/shopkeeper/payments/{payment_id}/verify-upi` (`200 OK`, `ShopkeeperVerifyUpiPaymentData`): Locks both `Payment` (`payment_mode='UPI'`, `verification_status='PENDING'`) and `Invoice` (`FOR UPDATE`), verifies store-scoped UTR uniqueness and UTR match as well as `amount <= outstanding_amount` before transitioning to `VERIFIED` (or `REJECTED`), so unverified UPI claims never reduce outstanding balances prematurely.
2. **Customer Endpoint (`require_customer`, strict `actor.store_id` & `actor.customer_id` ownership):**
   - `POST /api/v1/customer/invoices/{invoice_id}/payments/upi-intent` (`201 Created`, or `200 OK` on idempotent replay): Locks `Invoice`, verifies `store.upi_id` is configured, validates `amount` against outstanding balance and optional UTR format/store-scoped uniqueness, enforces `Idempotency-Key`, and creates strictly `Payment(payment_mode='UPI', verification_status='PENDING')` without reducing balances.
3. **Verification (`backend/tests/test_cash_upi_payments.py`):** Verified atomic rollback on commit failures, 2-thread `Barrier(2)` concurrent Cash overpayment rejection, store-scoped UTR uniqueness and mismatch guards, `Idempotency-Key` replay/`409` conflict handling, `401`/`403`/`404` isolation, and zero `UdhaarLedgerEntry` side effects (`130 passed` across the complete backend suite).

---

## Full & Partial Payment System (Phase 52)

Extended the Phase 50–51 payment modules with zero database schema migrations to support unlimited full and partial payments per invoice, authoritative adjustment-aware balances, and `PENDING_VERIFICATION` state rules (`app/schemas/customer_payments.py`, `app/services/{customer_payments,shopkeeper_payments}.py`, `app/api/shopkeeper_payments.py`, `PHASE_02_ARCHITECTURE.md`):

1. **Authoritative Calculation & Status Transitions (`compute_invoice_financials`):**
   - Computes `Net Payable Amount = max(0.00, Original Total + Sum(DEBIT) - Sum(CREDIT))` and `Verified Outstanding = max(0.00, Net Payable Amount - Sum(VERIFIED Payments))` strictly in `Decimal(0.01)` arithmetic.
   - Invoice status derivation keeps per-transaction `Payment.verification_status` separate and never overwrites verified partial progress: `PAID` (`outstanding == 0.00`), `PARTIALLY_PAID` (`paid > 0.00` and `outstanding > 0.00`, even if `PENDING` UPI claims coexist), `PENDING_VERIFICATION` (`paid == 0.00`, `outstanding > 0.00`, and `pending > 0.00`), and `UNPAID` (`paid == 0.00` and `pending == 0.00`).
2. **Extended Endpoints & Idempotent Verification:**
   - `GET /api/v1/customer/invoices`: Added `pending_payment_amount` alongside `payment_status` (`UNPAID | PARTIALLY_PAID | PAID | PENDING_VERIFICATION`) on `CustomerInvoiceSummaryItemData`.
   - `POST /api/v1/shopkeeper/payments/{payment_id}/verify-upi`: Accepts optional `Idempotency-Key` header validation alongside row-locked (`SELECT ... FOR UPDATE`) deterministic replay/conflict transitions across `VERIFIED` and `REJECTED` decisions without duplicating rows or reducing `Invoice.original_total`.
3. **Verification (`backend/tests/test_full_partial_payments.py`):** Verified all 20 required full/partial/multi-installment, adjustment math, status transition, precision/overpayment, concurrency race, idempotency, RBAC/isolation, rollback, and chronological history scenarios (`133 passed` across the complete backend suite).

---

## Automatic Remaining Balance Calculation & Adjustments (Phase 53)

Unified invoice financial math into `InvoiceFinancialSnapshot` (`compute_invoice_financials`) and added store-isolated post-invoice Credit/Debit Adjustment Notes using existing `invoice_adjustments`, `invoice_adjustment_audit_logs`, and PostgreSQL sequence `seq_adjustment_number` with zero schema migrations (`app/schemas/{customer_payments,shopkeeper_payments}.py`, `app/services/{customer_payments,shopkeeper_payments}.py`, `app/api/shopkeeper_payments.py`):

1. **Authoritative Formula & Excess Handling (`compute_invoice_financials`):**
   - Computes `Net Payable Amount = max(0.00, Original Invoice Total + Debit Adjustments - Credit Adjustments)` and `Verified Outstanding = Net Payable Amount - Verified Paid Amount` in `Decimal(0.01)` arithmetic.
   - Never reports negative balances: if a `CREDIT` adjustment reduces `Net Payable Amount` below existing `Verified Paid Amount`, sets `outstanding_amount = 0.00`, exposes `excess_paid_amount` + `has_excess_payment = True`, preserves all original `Payment` rows without fabricating refunds/wallets, and assigns status `EXCESS_PAID` instead of falsely marking `PAID`.
2. **Shopkeeper Adjustment Endpoint (`POST /api/v1/shopkeeper/invoices/{invoice_id}/adjustments`):**
   - Requires `require_shopkeeper`, acquires `SELECT ... FOR UPDATE` on `Invoice`, rejects cancelled orders (`409 ORDER_CANCELLED`) and credits pushing net payable `< 0.00` (`422 CREDIT_EXCEEDS_NET_PAYABLE`), assigns `ADJ-XXXXXX` via `nextval('seq_adjustment_number')`, writes `InvoiceAdjustment` + `InvoiceAdjustmentAuditLog` atomically, enforces `Idempotency-Key` via JSONB `metadata_json` (`200` replay / `409` conflict), and leaves `udhaar_ledger_entries` (`Phase 54`) untouched.
3. **Extended Customer & Shopkeeper Responses:** Both customer (`/customer/invoices*`) and shopkeeper (`/shopkeeper/invoices/*/payments*`) endpoints expose `debit_adjustment_total`, `credit_adjustment_total`, `excess_paid_amount`, `has_excess_payment`, and chronological `adjustments`.
4. **Verification (`backend/tests/test_automatic_remaining_balance.py`):** Verified all 20 required calculation, adjustment, excess credit, concurrency race, idempotency, RBAC/isolation, rollback, status transition, and Decimal scenarios (`136 passed` across the complete backend suite).

---

## Customer-Wise Udhaar Ledger (Phase 54)

Activated append-only customer-wise Udhaar ledger posting and query APIs reusing `udhaar_ledger_entries`, PostgreSQL immutability/walk-in triggers, and `UNIQUE (reference_type, reference_id, entry_type)` with zero schema migrations (`app/schemas/udhaar.py`, `app/services/udhaar.py`, `app/api/{customer_udhaar,shopkeeper_udhaar,router}.py`):

1. **In-Transaction Append-Only Posting (`orders.py`, `shopkeeper_payments.py`, `udhaar.py`):**
   - `record_invoice_debit_entry`: Posts `INVOICE_DEBIT` inside `generate_shopkeeper_order_invoice` before commit for registered positive invoices (skips `original_total == 0.00` and walk-in invoices).
   - `record_payment_credit_entry`: Posts `PAYMENT_CREDIT` on verified Cash payments and `VERIFIED` UPI verifications (`PENDING` and `REJECTED` UPI claims post zero ledger rows).
   - `record_adjustment_ledger_entry`: Posts `ADJUSTMENT_CREDIT` / `ADJUSTMENT_DEBIT` inside `create_shopkeeper_invoice_adjustment` for registered customers while keeping walk-in adjustments excluded (`trg_udhaar_ledger_entries_reject_generic_walkin`).
2. **Customer & Shopkeeper Endpoints:**
   - **Customer (`require_customer`):** `GET /api/v1/customer/udhaar`, `GET /api/v1/customer/udhaar/entries` (paginated), and `GET /api/v1/customer/udhaar/invoices` (paginated invoice-wise breakdown with `ledger_reconciled` verification and `total_excess_credit` separated from non-negative Udhaar).
   - **Shopkeeper (`require_shopkeeper`):** `GET /api/v1/shopkeeper/udhaar` (`search`, `only_outstanding`, paginated registered customer list), `GET /api/v1/shopkeeper/udhaar/customers/{customer_id}`, `GET /api/v1/shopkeeper/udhaar/customers/{customer_id}/entries`, and `GET /api/v1/shopkeeper/udhaar/customers/{customer_id}/invoices` (`404` on walk-in or cross-store IDs).
3. **Verification (`backend/tests/test_udhaar_ledger.py`):** Verified end-to-end posting, `PENDING`/`REJECTED` UPI exclusion, zero-rupee and walk-in exclusion, DB append-only immutability triggers, commit rollback atomicity, `Barrier(2)` concurrent payment + adjustment reconciliation, pagination, and `401`/`403`/`404` isolation (`139 passed` across the complete backend suite).

---

## Payment History & Outstanding Balance (Phase 55)

Implemented comprehensive paginated & filtered payment history and authoritative outstanding balance summaries with zero database migrations (`app/schemas/payment_history.py`, `app/services/{customer_payments,udhaar,payment_history}.py`, `app/api/{customer_payments,shopkeeper_payments,shopkeeper_udhaar,router}.py`):

1. **Shared Batched Financial Engine (`customer_payments.py`):** Extracted `derive_invoice_financial_snapshot` and `compute_batch_invoice_financials` (2 batched SQL queries, zero N+1) used by both Udhaar and Payment History summaries so every calculation reconciles 1:1 with Phase 53 `compute_invoice_financials` (`Decimal(0.01)` arithmetic).
2. **Customer & Shopkeeper Endpoints:**
   - **Customer (`require_customer`):** `GET /api/v1/customer/payments/history`, `GET /api/v1/customer/invoices/{invoice_id}/payments/history`, and `GET /api/v1/customer/outstanding-summary` (shows verified Cash/UPI totals, pending UPI claims, rejected/failed claims, Debit/Credit adjustment totals, excess credit, latest payment/activity timestamps, masked UPI refs `****XXXX`, `outstanding_after_payment` strictly on `VERIFIED` rows, and `ledger_reconciled`).
   - **Shopkeeper (`require_shopkeeper`):** `GET /api/v1/shopkeeper/payments/history` (store-wide including anonymous Walk-in Cash with `customer_mobile = None`), `GET /api/v1/shopkeeper/invoices/{invoice_id}/payments/history`, `GET /api/v1/shopkeeper/customers/{customer_id}/payments/history` (`404` on walk-in/foreign IDs), `GET /api/v1/shopkeeper/outstanding-summary` (separating `walkin_verified_cash_payments` from registered Udhaar + `date_range_verified_collections`), `GET /api/v1/shopkeeper/outstanding-invoices`, and extended `status_filter` (`ALL|OUTSTANDING|FULLY_PAID|PENDING_UPI`) on `GET /api/v1/shopkeeper/udhaar`.
   - **Filters & Pagination:** `date_from`, `date_to`, `payment_mode`, `verification_status`, `invoice_number`, `search` (customer name/mobile/invoice), `min_amount`, `max_amount` (with strict `422` range/format validation), SQL aggregate summary, and deterministic `created_at DESC, id DESC` pagination.
3. **Verification (`backend/tests/test_payment_history.py`):** Verified all 22 payment history, summary, filter, date/amount validation, walk-in privacy, ledger reconciliation, and cross-store/cross-customer isolation scenarios (`141 passed` in `117.65s`, `0` warnings across the complete backend suite).

---

## Walk-in POS — Existing Customer Lookup (Phase 57)

Implemented store-isolated read-only customer lookup endpoints for Walk-in Billing Existing Customer Selection with zero database migrations (`app/schemas/shopkeeper_customers.py`, `app/services/shopkeeper_customers.py`, `app/api/shopkeeper_customers.py`, mounted in `app/api/router.py`):

1. **Shopkeeper Customer Search (`GET /api/v1/shopkeeper/customers`):** Requires `require_shopkeeper` (`401`/`403` RBAC), enforces `store_id` isolation (`get_store_scoped_shopkeeper_context`), validates and normalizes mobile-number queries (`+91`, `0`-prefixed, spaced/hyphenated, or partial digits) and English/Hindi customer-name queries (`INVALID_SEARCH_QUERY` `400` on invalid input), filters active registered customers only (`is_walkin_cash_generic = false`, `is_active = true`), paginates safely (`page`, `page_size` `1..50`), and attaches live `total_outstanding_udhaar` / `outstanding_invoice_count` in batches via `compute_batch_invoice_financials` (zero N+1, zero sensitive auth fields, `mobile_number_masked` included).
2. **Shopkeeper Customer Lookup (`GET /api/v1/shopkeeper/customers/{customer_id}`):** Returns store-scoped active registered customer details and returns uniform `404 CUSTOMER_NOT_FOUND` for generic walk-in accounts, inactive customers, or other stores' customers without cross-store leakage.
3. **Verification (`backend/tests/test_shopkeeper_customer_selection.py`):** Verified normalization, Udhaar balances, walk-in/inactive exclusion, search validation, RBAC, store isolation, and zero premature DB writes (`142 passed in 143.68s`, `0` warnings across the complete backend suite).

---

## Walk-in POS — New Customer Registration During Billing (Phase 58)

Extended `app/api/shopkeeper_customers.py`, `app/services/shopkeeper_customers.py`, and `app/schemas/shopkeeper_customers.py` (reusing Phase 13 `dispatch_customer_registration_otp` and `register_customer_with_otp` in `app/services/customer_registration.py` with zero DB migrations) for shopkeeper-authorized customer onboarding during walk-in billing:

1. **Shopkeeper OTP Request (`POST /api/v1/shopkeeper/customers/register/request-otp`):** Requires `require_shopkeeper` and enforces `store_id` isolation (`403 CROSS_STORE_ACCESS_FORBIDDEN` cross-store), blocks already-registered mobile numbers (`409 CONFLICT` without overwriting existing customer details), enforces per-window OTP dispatch rate limiting (`429 OTP_RATE_LIMIT_EXCEEDED`), dispatches via Q-01 WhatsApp primary / SMS fallback / MOCK channel, and limits `dev_mock_otp` strictly to `ENVIRONMENT=local` + `mock` mode (never logged, `None` in `testing`/`production`).
2. **Shopkeeper Customer Registration (`POST /api/v1/shopkeeper/customers/register`):** Validates name, normalized mobile, 6-digit OTP, 4–6 digit numeric PIN + matching `confirm_pin`, and `preferred_language` (`en`/`hi`); enforces existing OTP expiry (`OTP_EXPIRED`) & attempt limits (`INVALID_OTP` / `OTP_MAX_ATTEMPTS_EXCEEDED`); hashes PIN with OpenSSL scrypt; atomically creates `User` + `Customer` (or links OTP-verified unlinked POS customer without touching generic Walk-in Cash Customer); creates zero invoices, payments, or Udhaar entries; and returns safe `ShopkeeperCustomerRegistrationData` for immediate POS selection.
3. **Verification (`backend/tests/test_shopkeeper_customer_registration.py`):** Verified validation, Q-01 OTP dispatch, attempt/expiry limits, rate limiting, duplicate rejection, PIN hashing, store isolation, RBAC, zero financial writes, and Phase 13/57 regressions (`143 passed in 145.92s`, `0` warnings across the complete backend suite).

---

## Walk-in POS — Quick Product Lookup Hardening (Phase 59)

Reused existing `GET /api/v1/shopkeeper/products` (`include_inactive=false`, `category_id`, bilingual EN/HI `search`, `page`/`page_size`) in `app/api/catalog.py` with zero schema changes or new routes, adding `_escape_like` (`escape="\\"`) SQL LIKE wildcard escaping in `app/services/catalog.py` and a literal `%` search assertion in `tests/test_shopkeeper_catalog.py` (`143 passed in 153.00s`, `0` warnings).

---

## Walk-in POS — Invoice & Payment Processing (Phase 60)

Implemented shopkeeper-only walk-in POS invoice generation and payment processing with zero database migrations across `app/schemas/walkin_pos.py`, `app/services/walkin_pos.py`, `app/api/shopkeeper_walkin.py`, `app/api/router.py`, and `app/services/shopkeeper_payments.py`:

1. **Walk-in Invoice Generation (`POST /api/v1/shopkeeper/walkin/invoices` & `GET /api/v1/shopkeeper/walkin/invoices/{invoice_id}`):** Requires `require_shopkeeper` and enforces strict `store_id` isolation (`401`/`403`/`404`). Validates catalog products (`is_active = true`, never reading `internal_reference_price`) alongside ad-hoc walk-in items (`WALKIN_ADHOC`), computes authoritative `original_total` strictly by summing manually entered `Decimal(0.01)` `line_amount` values, assigns sequential store `INV-XXXXXX` numbers via PostgreSQL `seq_invoice_number`, supports thread-safe `Idempotency-Key` replay (`200` on replay, `409` on payload mismatch), and lazily provisions/reuses the store's Generic Walk-in Cash Customer for `ANONYMOUS_WALKIN` bills. Enforces 100% immediate Cash only for anonymous bills (`WALKIN_FULL_CASH_REQUIRED` / `WALKIN_UPI_NOT_ALLOWED`, zero `udhaar_ledger_entries`), while registered customer bills support full/partial Cash, `PENDING` Direct UPI claim, or unpaid Udhaar with atomic `INVOICE_DEBIT` and `PAYMENT_CREDIT` posting.
2. **Counter Direct UPI Claim & Cash Guards (`POST /api/v1/shopkeeper/invoices/{invoice_id}/payments/upi-claim` & `shopkeeper_payments.py`):** Allows shopkeepers to initiate `PENDING` Direct UPI claims on open registered invoices (requiring `store.upi_id` configured and blocking generic walk-in bills), reuses Phase 51 `POST /api/v1/shopkeeper/payments/{payment_id}/verify-upi` to mark claims `VERIFIED` or `REJECTED`, and blocks partial Cash payments on generic walk-in invoices.
3. **Verification (`backend/tests/test_walkin_pos_billing.py`):** Verified anonymous 100% Cash rules, manual Decimal totaling ignoring reference prices, registered partial Cash/UPI claim/verification/rejection/Udhaar posting, idempotency replay & conflict checks, `Barrier(2)` concurrent sequential invoice numbering, and cross-store/cross-role isolation (`146 passed in 289.12s`, `0` warnings across the complete backend suite).

---

## Firebase Cloud Messaging (FCM) Integration (Phase 61)

Integrated direct Android push notifications via FCM HTTP v1 and the existing Domain 6 transactional outbox tables (`fcm_device_tokens`, `notifications`, `notification_outbox` — zero migrations) across `app/schemas/fcm.py`, `app/services/{fcm_tokens,fcm_sender,fcm_outbox,notifications}.py`, `app/api/{notifications,router}.py`, and `app/main.py` (see [FIREBASE_SETUP.md](../FIREBASE_SETUP.md)):

1. **Device Token Registry (`POST /api/v1/notifications/device-tokens`, `POST .../unregister`, `DELETE ...`):** Authenticated Customer and Shopkeeper endpoints deriving `user_id` & `store_id` from JWT, supporting multi-device accounts and token rotation (`previous_fcm_token`), blocking cross-user hijacking (`409`) and cross-user/cross-store deletion (`403`/`404`), and masking raw tokens in responses and logs (`mask_fcm_token`).
2. **Pure-Python FCM HTTP v1 Sender & Mock Mode (`app/services/fcm_sender.py`):** Uses `rsa==4.9.1` + `pyasn1==0.6.5` + `httpx2` (Windows Smart App Control safe, avoiding `httpx` conflicts) for official Google OAuth2 RS256 FCM HTTP v1 delivery when `FCM_ENABLED=true`, and uses an explicit local Mock provider (`delivery_mode="mock"`) when `FCM_ENABLED=false` without falsely reporting real push delivery.
3. **Transactional Events & Outbox Worker (`app/services/fcm_outbox.py`):** Dispatches queued `NEW_ORDER` (`orders.py`), `INVOICE_GENERATED` (`orders.py`, `walkin_pos.py`), and `PAYMENT_RECORDED` (`shopkeeper_payments.py`, `walkin_pos.py` — strictly on `VERIFIED` payments and excluding generic Walk-in Cash Customer) notifications outside DB transactions via `FOR UPDATE SKIP LOCKED`, FastAPI `lifespan` worker polling, bounded exponential backoff retries, and automatic `INVALID_TOKEN` deactivation.
4. **Verification (`backend/tests/test_fcm_notifications.py`):** Verified token lifecycle, isolation, mock/misconfigured/live OAuth2 HTTP v1 message building, retry/backoff, `INVALID_TOKEN` deactivation, duplicate prevention, and event targeting (`149 passed in 227.68s`, `0` warnings across the complete backend suite).

---

## In-App Notification Center & Unread Count (Phase 62)

Extended the existing `notifications` table, Phase 39/41/61 schemas, and notification services with zero database migrations (`app/schemas/notifications.py`, `app/services/notifications.py`, `app/api/{notifications,router}.py`):

1. **Unified Actor & Role Endpoints (`app/api/notifications.py`):** Added `GET /api/v1/shopkeeper/notifications/unread-count`, `read_status` (`ALL|UNREAD|READ`) filtering across list APIs, customer notification center endpoints (`GET /api/v1/customer/notifications`, `GET /api/v1/customer/notifications/unread-count`, `POST /api/v1/customer/notifications/{notification_id}/read`, `POST /api/v1/customer/notifications/read-all`), and unified role-aware actor routes (`GET /api/v1/notifications`, `GET /api/v1/notifications/unread-count`, `POST /api/v1/notifications/{notification_id}/read`, `POST /api/v1/notifications/read-all`) mounted safely alongside existing device-token routes.
2. **Store/User Isolation & Reference Batching (`app/services/notifications.py`):** Enforces JWT `store_id` and `recipient_user_id` isolation across `CUSTOMER` (`INVOICE_GENERATED`, `PAYMENT_RECORDED`) and `SHOPKEEPER` (`NEW_ORDER`) notifications, batch-loads optional `order_id`, `invoice_id`, and `invoice_number` metadata without N+1 queries, preserves original `read_at` under `SELECT ... FOR UPDATE` on idempotent mark-read calls (syncing `orders.is_read` for `NEW_ORDER`), and returns `404 NOTIFICATION_NOT_FOUND` on cross-user/cross-store IDs.
3. **Verification (`backend/tests/test_notification_center.py`):** Verified Customer & Shopkeeper feeds, `ALL`/`UNREAD`/`READ` filters, unread counts, pagination, idempotent single/bulk read marking, `Order.is_read` sync, and `401`/`403`/`404` isolation (`150 passed in 191.17s` across the complete backend suite).

---

## WhatsApp Business Cloud API Notifications (Phase 63)

Integrated automated template-based WhatsApp Business Cloud API notifications alongside Phase 61 FCM push & Phase 62 In-App Notification Centers without disturbing Phase 49 Android Share Sheet sharing (`alembic/versions/a94c2f3e8d10_add_whatsapp_consent_and_deliveries.py`, `app/models/{store_auth,notification}.py`, `app/services/{whatsapp_templates,whatsapp_sender,whatsapp_outbox,notifications,fcm_outbox,customer_profile,shopkeeper_profile}.py`, `app/api/{whatsapp_webhooks,router}.py`, `app/main.py`; see [WHATSAPP_SETUP.md](../WHATSAPP_SETUP.md)):

1. **Opt-In Consent & Delivery Tracking (`a94c2f3e8d10`):** Added explicit opt-in consent fields `users.whatsapp_notifications_enabled` (`false` default) and `users.whatsapp_consent_updated_at` (managed via `GET`/`PATCH /api/v1/customer/profile` and `/api/v1/shopkeeper/profile`), plus `whatsapp_notification_deliveries` (`notification_id` unique constraint preventing duplicate sends, `provider_message_id` `wamid.*` index, delivery states `PENDING|PROCESSING|ACCEPTED|DELIVERED|READ|FAILED_RETRYABLE|FAILED_PERMANENT|SKIPPED`, retry counters, error categories, and safe metadata without storing tokens or duplicating `Notification` rows).
2. **Templates, Official Meta Cloud API & Mock Provider (`whatsapp_templates.py`, `whatsapp_sender.py`):** Supports EN/HI utility templates (`smart_kirana_new_order_v1`, `smart_kirana_invoice_ready_v1`, `smart_kirana_payment_confirmed_v1`) mapped cleanly to `NEW_ORDER`, `INVOICE_GENERATED`, and verified `PAYMENT_RECORDED` (excluding pending/rejected UPI and anonymous walk-in bills), selects `MockWhatsappSender` (`wamid.mock.*`, clearly flagged `simulated_only=true`) or `MetaWhatsappCloudApiSender` (`httpx2`), requires explicit approval in `WHATSAPP_APPROVED_TEMPLATES` before live Meta sends, and masks all tokens & mobile numbers in logs.
3. **Async Retry Worker & Signed Webhooks (`whatsapp_outbox.py`, `whatsapp_webhooks.py`):** Dispatches eligible opted-in deliveries post-commit via `SKIP LOCKED` + bounded exponential backoff / `Retry-After` handling, exposes Meta `GET /api/v1/webhooks/whatsapp` challenge verification and `X-Hub-Signature-256` HMAC-verified `POST /api/v1/webhooks/whatsapp` idempotent status updates (`ACCEPTED`->`DELIVERED`->`READ` / `FAILED_PERMANENT`), and leaves financial/order/Udhaar tables untouched.
4. **Verification (`backend/tests/test_whatsapp_notifications.py`):** Verified mock/live provider selection, template approval gating, bilingual EN/HI parameterization, consent opt-in/opt-out & `SKIPPED` isolation, pending UPI & walk-in exclusion, transient retry/backoff, permanent errors, duplicate prevention, challenge + HMAC webhook idempotency, token/phone masking, and Alembic `upgrade`/`downgrade`/`re-upgrade` (`155 passed in 171.69s` across the complete backend suite). Live Meta delivery remains pending Meta Business verification & template approval.

---

## API Security & Data Validation (Phase 64)

Strengthened backend security, abuse protection, HTTP defenses, and input validation with zero database schema changes or financial-logic changes (`app/core/{rate_limit,middleware,config}.py`, `app/main.py`, `app/schemas/{auth,customer_registration,shopkeeper_registration}.py`, `app/api/{auth,customers,shopkeepers,shopkeeper_customers,notifications,whatsapp_webhooks}.py`, `.env.example`):

1. **Mass-Assignment & Input Validation (`extra="forbid"`):** Added `ConfigDict(extra="forbid")` and control-character rejection across Phase 13–16 request schemas (`LoginRequest`, `RefreshTokenRequest`, `LogoutRequest`, `CustomerRegistrationOtpRequest`, `CustomerRegistrationRequest`, `ShopkeeperRegistrationOtpRequest`, `ShopkeeperRegistrationRequest`) so injected privileged fields (`role`, `is_active`, `pin_hash`, `user_id`) fail strictly with `422 VALIDATION_ERROR` while preserving bilingual/Hindi names. Verified all SQLAlchemy `text()` calls are static sequences/`SELECT 1` and all `ilike` searches escape wildcards (`escape="\\"`).
2. **Sliding-Window Rate Limiting (`app/core/rate_limit.py`):** Added per-app-instance thread-safe `InMemoryRateLimiter` (`RATE_LIMIT_ENABLED`, `RATE_LIMIT_TRUST_PROXY_HEADERS=false` default, `RATE_LIMIT_WINDOW_SECONDS=60`, `RATE_LIMIT_LOGIN_PER_MINUTE=20`, `RATE_LIMIT_REFRESH_PER_MINUTE=30`, `RATE_LIMIT_OTP_REQUEST_PER_MINUTE=10`, `RATE_LIMIT_SHOPKEEPER_OTP_PER_MINUTE=30`, `RATE_LIMIT_REGISTER_PER_MINUTE=15`, `RATE_LIMIT_SEARCH_PER_MINUTE=60`, `RATE_LIMIT_DEVICE_TOKEN_PER_MINUTE=30`, `RATE_LIMIT_WEBHOOK_PER_MINUTE=120`) returning `429 RATE_LIMITED` + `Retry-After` on login, refresh, OTP/registration, customer search, FCM device-token registration, and WhatsApp webhook POST. *Note: in-memory state protects a single worker process; multi-instance production requires a shared distributed limiter (e.g. Redis) or edge throttling.*
3. **CORS, Security Headers & Secret Redaction (`middleware.py`, `main.py`, `config.py`):** Restricted `CORSMiddleware` to explicit methods/headers and disables `allow_credentials` if `"*"` is configured in non-prod; added `SecurityHeadersMiddleware` (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Cache-Control: no-store`/`Pragma: no-cache` on sensitive API paths, and production-only `ENABLE_HSTS`); expanded `redact_sensitive_text` to scrub `Bearer` headers, 3-segment JWTs, and sensitive JSON/KV fields (`pin`, `otp_code`, `refresh_token`, `access_token`, `password`, etc.).
4. **Verification (`backend/tests/test_api_security.py`):** Verified mass-assignment rejection, control-char rejection, secret/JWT redaction, security headers & CORS, sliding-window & `429` enforcement ignoring spoofed `X-Forwarded-For`, JWT tampering/expiry/revocation, cross-customer/cross-store IDOR isolation, SQLi search safety, and no stack-trace/SQL leakage (`160 passed in 144.98s` across the complete backend suite). No OCR file-upload endpoint exists yet; approved temporary-image deletion rules remain documented for future OCR implementation.

---

## Payment Verification & Financial Data Integrity (Phase 65)

Audited and strengthened Cash, Direct Store UPI, Udhaar ledger, walk-in POS, and Razorpay online payment verification with zero database migrations (reusing existing `payments` Razorpay columns, unique indexes, `gateway_expenses`, and append-only `udhaar_ledger_entries` constraints/triggers across `app/core/config.py`, `app/schemas/razorpay_payments.py`, `app/services/{razorpay_service,financial_reconciliation,customer_payments}.py`, `app/api/{razorpay_payments,router}.py`, and `.env.example`):

1. **Razorpay Order Creation & Server-Side Verification:**
   - `POST /api/v1/customer/invoices/{invoice_id}/payments/razorpay/order` (`require_customer`, `Idempotency-Key`): Validates invoice eligibility and balance before calling Razorpay (`httpx2` `RazorpayHttpGatewayClient` or local/testing-only `MockRazorpayGatewayClient`) strictly outside DB write locks, converts INR `Decimal` to exact integer paise (zero floats), re-locks `Invoice` (`SELECT ... FOR UPDATE`), re-validates idempotency & outstanding balance, and stores `Payment(payment_mode='RAZORPAY', verification_status='PENDING', razorpay_signature_verified=False)`. Rejects `RAZORPAY_MOCK_MODE=true` in production and non-HTTPS live endpoints.
   - `POST /api/v1/customer/payments/razorpay/verify` (`require_customer`): Performs constant-time HMAC-SHA256 verification over `razorpay_order_id|razorpay_payment_id`, enforces customer/store ownership (`404` non-leakage), blocks duplicate `razorpay_payment_id` reuse (`409`), handles idempotent replay, atomically marks `VERIFIED` (`razorpay_signature_verified=True`) + posts `UdhaarLedgerEntry(PAYMENT_CREDIT)` + queues `PAYMENT_RECORDED`, and dispatches outbox notifications post-commit.
2. **Signed Idempotent Webhooks & Gateway Expenses (`POST /api/v1/webhooks/razorpay`):**
   - Rate-limited (`RATE_LIMIT_WEBHOOK_PER_MINUTE`) and verified via constant-time HMAC-SHA256 `X-Razorpay-Signature` over raw request bytes (`403` on missing/invalid signature).
   - Processes `payment.captured`, `order.paid`, and `payment.failed` with exact integer paise amount & INR currency matching, strictly monotonic transitions (never regressing `VERIFIED` on late `payment.failed`), and separate shopkeeper-borne `GatewayExpense` recording (`gross_payment_amount`, `gateway_fee_amount`, `tax_amount`, `total_charge_amount = fee + tax`) without ever deducting gateway fees from customer payment credit.
3. **Read-Only Financial Reconciliation (`GET /api/v1/shopkeeper/financial-reconciliation`):**
   - Store-scoped (`require_shopkeeper`) batch audit checking invoices, payments, adjustments, `udhaar_ledger_entries`, and `gateway_expenses` (`compute_batch_invoice_financials`, zero mutations) for missing debit/credit/adjustment entries, unexpected non-verified credits, ledger balance mismatches, duplicate active UPI references, ownership mismatches, gateway expense mismatches, and negative net payables.
4. **Verification (`backend/tests/test_payment_verification_integrity.py`):** Verified paise precision, config guards, `httpx2` mock transport & secret redaction, end-to-end Razorpay order/verify/replay/isolation, signed webhook lifecycle & `GatewayExpense`, `Barrier(2)` concurrent Cash overpayment prevention, and read-only reconciliation anomaly detection (`165 passed in 196.15s` across the complete backend suite). Live Razorpay verification remains pending real merchant test/live credentials.

---

## Backend API Testing (Phase 66)

Audited the full FastAPI OpenAPI surface (`88` HTTP operations across `39` test modules, zero missing summaries, zero unexpectedly unsecured routes) and added cross-module integration testing (`backend/tests/test_backend_api_integration.py`) with zero database migrations:

1. **Bug Discovered & Fixed (`app/services/walkin_pos.py`):** `_resolve_or_create_generic_walkin_customer()` passed invalid keyword argument `preferred_language="en"` to `Customer(...)` (the column exists only on `User`), which crashed the first anonymous Walk-in Cash invoice on any fresh store with HTTP `500 TypeError`. Removed the stray argument; verified via both the full lifecycle test and `test_walkin_pos_billing.py`.
2. **Cross-Module Integration Coverage (`backend/tests/test_backend_api_integration.py`):**
   - `test_openapi_contract_health_and_error_envelopes`: Verifies all `88` OpenAPI operations, `/health` & `/api/v1/health`, JSON `404` for unknown routes, and clean `422` JSON envelopes for malformed UUID path parameters and out-of-range query parameters.
   - `test_rbac_auth_matrix_across_all_protected_routes`: Dynamically invokes every protected OpenAPI endpoint verifying `401` when unauthenticated and `403` when accessed by the opposite role (`CUSTOMER` vs `SHOPKEEPER`).
   - `test_unified_notifications_endpoints_and_isolation`: Covers the unified `GET /api/v1/notifications/unread-count` and `POST /api/v1/notifications/read-all` endpoints alongside list and single mark-read (`403` cross-store, `404` missing ID, idempotent `marked_count`).
   - `test_full_store_lifecycle_integration_end_to_end`: Runs shopkeeper invite+OTP registration, profile/store UPI & WhatsApp opt-in, bilingual catalog CRUD, customer OTP registration (confirming `dev_mock_otp` is absent), order -> review -> manual pricing -> immutable invoice -> `ANDROID_SHARE` log, partial Cash + rejected/verified Direct UPI + Credit/Debit Adjustment Notes + Razorpay HMAC verify & signed webhook `GatewayExpense` + final Cash settlement, fresh-store anonymous Walk-in Cash invoice, Udhaar/outstanding/reconciliation checks, unified notifications `read-all`, refresh-token rotation/reuse revocation, and logout revocation.
3. **Scope Notes & Verification:**
   - Full backend suite: **`169 passed in 154.48s (0:02:34)`** (`0` failed, `0` skipped, `0` warnings; `88/88` OpenAPI HTTP operations referenced across `backend/tests/*.py`).
   - Customer shopping lists and saved wishlists remain Android-local (`AsyncStorage`) per approved architecture (no backend CRUD routes).
   - `pytest-cov` is not installed in `backend/.venv`, so line/branch coverage percentage is not reported (no extra packages were added).
   - External Razorpay, Meta WhatsApp Cloud API, FCM, and live SMS/OTP providers remain mocked in tests; live verification awaits production credentials.

---

## End-to-End Store Scenarios (Phase 68)

Added `backend/tests/test_e2e_store_scenarios.py` (7 standalone PostgreSQL 19 scenario tests, zero production code changes, zero DB migrations, deterministic mocks for Razorpay/FCM/WhatsApp/SMS):

- **Scenario A:** Bilingual catalog browse (no prices), order with catalog + unavailable item + custom Hindi request, partial fulfillment review, manual line pricing, immutable invoice excluding unavailable item, duplicate invoice `409`, `NEW_ORDER` & `INVOICE_GENERATED` notifications.
- **Scenario B:** Partial Cash + pending Direct UPI (no balance drop) + rejected UPI (zero credit/notification) + verified UPI + final Cash (`PAID 0.00`), payment history, Udhaar `PAYMENT_CREDIT` counts, and reconciliation.
- **Scenario C:** Razorpay mock order integer-paise conversion, invalid/valid HMAC checkout verify, signed webhook `payment.captured` + duplicate `order.paid` + late `payment.failed` monotonic check, separate `GatewayExpense` without reducing customer credit, genuine second-order failure, and reconciliation.
- **Scenario D:** `CREDIT` note causing `EXCESS_PAID` (`30.00`, never negative) followed by `DEBIT` note restoring `PARTIALLY_PAID` (`20.00`), immutable original invoice (`300.00`), adjustment audit logs, and Udhaar reconciliation.
- **Scenario E:** Anonymous walk-in Cash-only enforcement (zero registered `User`, zero Udhaar) and registered customer search + counter POS partial Cash + Udhaar balance.
- **Scenario F:** Notification targeting, pending-UPI exclusion, unread/read-all, and WhatsApp outbox consent gating (`SKIPPED`/`CONSENT_NOT_GRANTED` for opt-out vs `ACCEPTED` `MOCK` for opt-in).
- **Scenario G:** Two-store isolation across products, orders, invoices, customer search, payments, Udhaar, and store-scoped reconciliation (`404` non-leakage).

**Verification:** **`176 passed in 208.71s (0:03:28)`** (`0` failed, `0` skipped, `0` warnings). Live external provider transactions remain deferred until after Phase 70.

---

## Performance, Bug Fixes & Final Optimization (Phase 69)

Profiled `15` core API endpoints against isolated PostgreSQL 19 (5 registered customers, 10 invoices, 10 payments) and reviewed dependency/security hygiene with zero DB migrations:

1. **Udhaar Dashboard N+1 Elimination (`app/services/udhaar.py`):** Replaced the per-customer `_compute_customer_udhaar_metrics` loop in `list_shopkeeper_udhaar_customers` with batched `_compute_batch_customer_udhaar_metrics` (`compute_batch_invoice_financials` + grouped `UdhaarLedgerEntry` and `Payment` aggregates, deriving latest invoice timestamp in memory):
   - **Before:** `36` SQL queries (`60.3 ms`) for 5 customers (`O(N)`, +6 queries/customer)
   - **After:** **`11` SQL queries (`42.3 ms`)** — **−69.4% SQL queries (`3.27×` fewer)**, **−29.9% latency**, strictly **`O(1)`** (`11` queries verified identically for 2 and 8 customers)
2. **Background Outbox Dispatch Fix (`app/services/fcm_outbox.py:258`, `app/services/whatsapp_outbox.py:540`):** Removed the stray `settings` argument passed to zero-arg `@lru_cache`d `get_session_factory()`, which previously raised `TypeError: unhashable type: 'Settings'` inside async post-commit dispatch threads.
3. **Regression Tests & Verification:**
   - Added `backend/tests/test_performance_optimizations.py` (`2/2` passed in `6.23s`).
   - Full backend suite: **`178 passed in 209.74s (0:03:29)`** (`0` failed, `0` skipped, `0` warnings).
   - Remaining operational note: in-memory rate limiting (`app/core/rate_limit.py`) covers a single worker process; multi-instance production deployments should use Redis or edge throttling.

---

## MVP Deployment Readiness (Phase 70)

Prepared backend deployment documentation and completed the final pre-deployment audit — see [DEPLOYMENT.md](../DEPLOYMENT.md):

- **Live Local DB Verified:** `smart_kirana` (`PostgreSQL 19.0`) connected (`DB_READY=True`), Alembic head `a94c2f3e8d10` (`alembic check`: `No new upgrade operations detected.`), `25` domain tables, `3` sequences (`seq_order_number`, `seq_invoice_number`, `seq_adjustment_number`), `2` extensions (`pg_trgm`, `plpgsql`), `19` triggers.
- **Production Config Guards Verified:** Confirmed `ENVIRONMENT=production` rejects `OTP_DELIVERY_MODE=mock`, `RAZORPAY_MOCK_MODE=true`, `DEBUG=true`, and non-HTTPS `RAZORPAY_API_BASE_URL`, while starting cleanly with optional integrations disabled (`RAZORPAY_ENABLED=false`, `FCM_ENABLED=false`).
- **Final Verification (`2026-12-21`):** **`178 passed in 210.71s (0:03:30)`** (`0` failed, `0` skipped, `0` warnings). Live cloud hosting, HTTPS domain, and external provider credentials remain pending owner action.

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
