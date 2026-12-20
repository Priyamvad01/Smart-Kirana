# Smart Kirana — MVP Deployment, Database & Android APK Guide (Phase 70)

> **Status (`2026-12-21`):** Application code, database migrations, security hardening, and automated verification (Phases 1–69) are complete. **Live cloud hosting, production domain/HTTPS, release signing keystore, standalone release APK compilation, and live external provider credentials remain pending owner action.** Zero paid services were purchased and zero real transactions were executed.

---

## 1. Environment Strategy (Local / Staging / Production)

| Setting | Local Development | MVP / Staging | Production |
|---|---|---|---|
| `ENVIRONMENT` | `local` | `staging` | `production` |
| `DEBUG` | `true` (optional) | `false` | `false` (enforced) |
| `LOG_LEVEL` | `INFO` / `DEBUG` | `INFO` | `INFO` / `WARNING` (`DEBUG` blocked) |
| `DATABASE_URL` | `postgresql+psycopg://...127.0.0.1:5432/smart_kirana` | Private staging PostgreSQL | Private managed/VPC PostgreSQL (SSL required, port `5432` never public) |
| `JWT_SECRET_KEY` | Local dev key | Strong random 64-hex secret | Persistent strong secret (`python -c "import secrets; print(secrets.token_hex(32))"`) |
| `CORS_ORIGINS` | Dev origins | Exact staging HTTPS origin(s) | Exact production HTTPS origin(s) (no `*`) |
| `ENABLE_HSTS` | `false` | `true` (behind HTTPS proxy) | `true` |
| `RATE_LIMIT_TRUST_PROXY_HEADERS` | `false` | `true` only behind trusted reverse proxy | `true` only behind trusted reverse proxy |
| `OTP_DELIVERY_MODE` | `mock` | `mock` (internal) or `live` | `live` (`mock` blocked by config validator) |
| `RAZORPAY_ENABLED` / `RAZORPAY_MOCK_MODE` | `false` or `true`/`true` | Test keys (`rzp_test_...`), `mock=false` | `true`/`false` (`mock=true` & HTTP URL blocked) |
| `FCM_ENABLED` | `false` (mock) | `true` with staging Firebase | `true` with prod Firebase service account |
| `WHATSAPP_CLOUD_API_ENABLED` | `false` (mock) | Test Meta WABA + approved templates | Live Meta WABA + approved templates |
| Mobile `EXPO_PUBLIC_API_BASE_URL` | `http://10.0.2.2:8000/api/v1` | `https://<staging-domain>/api/v1` | `https://<prod-domain>/api/v1` (never `localhost`/`10.0.2.2`) |

> **Security Rule:** Never embed backend secrets (`DATABASE_URL`, `JWT_SECRET_KEY`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, `FCM_CREDENTIALS_JSON`, `SMS_PROVIDER_API_KEY`) inside `mobile/` or any APK. Never commit `.env`, `google-services.json`, `.jks`, `.keystore`, or service-account JSON files.

---

## 2. Hosting Options Comparison (Zero-Budget-First)

*Pricing and free-tier quotas change frequently; **free tiers are not permanently free** and may sleep on idle or enforce storage/bandwidth caps.*

| Tier | FastAPI Backend Options | PostgreSQL Options | Notes / Trade-offs |
|---|---|---|---|
| **Free-Tier (MVP / Pilot Trial)** | Render Web Service (free), Railway trial, Fly.io free allowances | Neon (free serverless Postgres), Supabase (free Postgres), Aiven free tier | Good for initial validation; expect cold-start sleep on Render free, limited connections/storage, no SLA. |
| **Low-Cost Paid (Recommended for Real Store Pilot)** | Single VPS (Hetzner / DigitalOcean / Linode) or Render Starter + Caddy/Nginx TLS | Managed PostgreSQL (Neon Launch / Supabase Pro / Render Postgres) or same-region private Postgres | Always-on (`0` cold starts), automated backups, predictable ₹400–₹2,000/month baseline infrastructure cost. |
| **Open-Source Self-Hosted** | Ubuntu VPS + Uvicorn (behind Caddy/Nginx HTTPS) + systemd | PostgreSQL 16–19 on private interface + cron `pg_dump` encrypted off-site backups | Full control, ideal for **Dedicated Shop App Expansion** (one isolated DB & backend per store). |

**Variable external costs (not included in hosting):**
- **Razorpay:** Per-transaction MDR + GST (borne by shopkeeper per approved `Q-05`, recorded separately in `gateway_expenses`).
- **Meta WhatsApp Business Cloud API:** Per-conversation/template utility pricing per Meta India rate card.
- **SMS OTP fallback vendor:** Per-SMS Indian DLT/route pricing (DLT registration required in India).
- **Google Play Console (optional, later):** One-time USD \$25 if publishing on Play Store (sideloaded APK pilot = \$0).

---

## 3. PostgreSQL Deployment, Migrations & Backup / Recovery

Current verified schema (`smart_kirana`, PostgreSQL 19.0):
- **Alembic Head:** `a94c2f3e8d10` (`713410bd5b63` → `a94c2f3e8d10`)
- **Objects:** `25` domain tables, `3` sequences (`seq_order_number`, `seq_invoice_number`, `seq_adjustment_number`), `2` extensions (`pg_trgm`, `plpgsql`), `19` triggers (append-only financial/audit immutability + generic walk-in guards).

### Initial Migration Run (Explicit Deployment DB Only)
```bash
cd backend
# Confirm DATABASE_URL points strictly to the target staging/production database
alembic current
alembic upgrade head
alembic check
```

### Startup & Health Verification
```bash
# Single worker MVP (for multi-worker deployments, add Redis/edge rate limiting)
uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers 1
```
Verify:
- `GET https://<domain>/health` → `200 OK` (`{"status": "ok"}`)
- `GET https://<domain>/health/ready` → `200 OK` (`{"checks": {"database": "up"}}`)
- `GET https://<domain>/api/v1/health/ready` → `200 OK`

### Backup & Restore Procedure
```bash
# Daily compressed custom-format backup (store encrypted off-server; never commit *.dump/*.sql)
pg_dump --format=custom --no-owner --no-acl --dbname="$DATABASE_URL" --file="smart_kirana_$(date +%F).dump"

# Verify / restore into a clean target database
pg_restore --clean --if-exists --no-owner --no-acl --dbname="$RESTORE_DATABASE_URL" "smart_kirana_YYYY-MM-DD.dump"
```
**Retention recommendation:** Daily backups kept 30 days + weekly backups kept 12 months. Periodically test restore on a disposable database.

### Shopkeeper Account Bootstrap (Initial Store Only)
For first-time local setup, see `backend/app/cli/bootstrap_shopkeeper.py` (`ENVIRONMENT=local` only). For staging/production, provision the store row and hashed one-time `AdminInvitationCode` securely inside an authorized administrative shell session and redeem via `/api/v1/shopkeepers/register`.

---

## 4. Android Release APK Build & Signing Procedure

Configured in [mobile/eas.json](./mobile/eas.json) for package **`com.smartkirana.app`** (`Smart Kirana`, Expo SDK 58, Android-only).

### Local Machine Status (`2026-12-21`)
- OpenJDK `17.0.21.1` (Temurin) + `keytool`: **Installed**
- Android SDK (`C:\Users\priyam\AppData\Local\Android\Sdk`): `android-37.0`, `build-tools/36.0.0`, AVD `Medium_Phone_API_37.0`
- **Why no release APK was generated automatically in this session:**
  1. No **production/staging HTTPS backend URL** is provisioned yet (release APKs must not use `10.0.2.2` or `localhost`).
  2. No **release signing keystore** (`.jks`/`.keystore`) exists yet (never invent/commit signing keys).
  3. Neither **`eas-cli`** (cloud build) nor the local **Android NDK** is installed on this workstation.

### Option A — Recommended: EAS Cloud Build (Zero Local NDK Setup)
```powershell
cd mobile
npm.cmd install -g eas-cli
eas login
# Replace placeholder URL in mobile/eas.json (or set via EAS Secrets/env) with your HTTPS backend URL
# Optionally place mobile/google-services.json locally (Git-ignored) for real FCM push notifications
eas build --platform android --profile production
```
EAS generates and safely manages your Android release keystore in the cloud (download and back up the keystore credentials offline — **losing the signing key blocks future app updates**).

### Option B — Local Release Keystore & Gradle Build
```powershell
# 1. Generate a persistent release keystore OUTSIDE the repository
keytool -genkeypair -v -storetype PKCS12 `
  -keystore "$HOME\smart-kirana-release.keystore" `
  -alias smart-kirana-key -keyalg RSA -keysize 2048 -validity 10000

# 2. Generate native android/ project (Git-ignored) & install Android NDK matching RN 0.88 / Expo 58
cd mobile
$env:EXPO_PUBLIC_APP_ENV = "production"
$env:EXPO_PUBLIC_API_BASE_URL = "https://YOUR-API-DOMAIN/api/v1"
npx.cmd expo prebuild --platform android --clean

# 3. Configure signing in android/gradle.properties (DO NOT COMMIT) and build APK
cd android
.\gradlew.bat assembleRelease
# Output: mobile/android/app/build/outputs/apk/release/app-release.apk
```

### APK Installation & Startup Verification (Emulator / Device)
```powershell
# Verify APK signature & package name
& "$env:ANDROID_HOME\build-tools\36.0.0\apksigner.bat" verify --verbose path\to\app-release.apk
& "$env:ANDROID_HOME\build-tools\36.0.0\aapt.exe" dump badging path\to\app-release.apk | Select-String "package:"

# Install on booted emulator or USB-debugging Android phone
adb devices
adb install -r path\to\app-release.apk
adb shell monkey -p com.smartkirana.app -c android.intent.category.LAUNCHER 1
```

---

## 5. External Services Onboarding Checklist (Pending Owner Credentials)

See dedicated setup guides:
- **Firebase Cloud Messaging (FCM):** [FIREBASE_SETUP.md](./FIREBASE_SETUP.md) — create project, add Android app `com.smartkirana.app`, download `mobile/google-services.json`, set backend `FCM_ENABLED=true` + service account JSON.
- **Meta WhatsApp Business Cloud API:** [WHATSAPP_SETUP.md](./WHATSAPP_SETUP.md) — configure WABA, approve EN/HI utility templates, set `WHATSAPP_APPROVED_TEMPLATES`, configure HTTPS webhook `https://<domain>/api/v1/webhooks/whatsapp`.
- **OTP / SMS Fallback Vendor (`Q-01` / `ARCH-02`):** Select vendor, complete Indian DLT registration if using SMS, set `OTP_DELIVERY_MODE=live` and provider secrets.
- **Razorpay Live Payments (`Q-05`):** Complete KYC, switch from `rzp_test_...` to `rzp_live_...`, set `RAZORPAY_ENABLED=true`, `RAZORPAY_MOCK_MODE=false`, configure HTTPS webhook `https://<domain>/api/v1/webhooks/razorpay` for `payment.captured`, `order.paid`, and `payment.failed`.

---

## 6. Remaining Owner Actions Before Live Store Pilot

1. Provision staging/production FastAPI host + private PostgreSQL 16–19 database + custom domain with HTTPS.
2. Set production secrets in hosting provider secret manager and run `alembic upgrade head`.
3. Provision external credentials (FCM, Meta WhatsApp, SMS OTP vendor, Razorpay KYC).
4. Replace `REPLACE_WITH_*` domain placeholders in [mobile/eas.json](./mobile/eas.json) (or supply via EAS env), build signed APK (`com.smartkirana.app`), and install on physical Android device(s).
5. Build out final live mobile Login / OTP Registration screens on top of existing `AuthNavigator` placeholders (currently `PlaceholderRouteScreen`) and run the one-month real-world pilot with one store.
6. For multi-worker backend scaling, replace in-memory rate limiting (`app/core/rate_limit.py`) with Redis/edge throttling.
