# SMART KIRANA — WINDOWS DEVELOPMENT ENVIRONMENT

> **Phase:** Phase 3 — Technology Stack & Development Environment  
> **Audit & Verification Date:** 2026-12-11  
> **Target OS:** Windows (x64)  
> **Status:** Environment configured & verified — awaiting project owner review and approval to mark Phase 3 `COMPLETED`.  
> **Approved Stack Reference:** [PROJECT_ROADMAP.md](./PROJECT_ROADMAP.md) | [PHASE_02_ARCHITECTURE.md](./PHASE_02_ARCHITECTURE.md) | [DEVELOPMENT_PROGRESS.md](./DEVELOPMENT_PROGRESS.md)

---

## 1. Executive Summary

All required Windows development tools and environment variables for the **Smart Kirana Android App** (**React Native + Expo**, **TypeScript**, **Python FastAPI**, **PostgreSQL**, **Firebase Cloud Messaging**, **Razorpay**, **Open-Source OCR**) are now installed, configured, and verified:

- **Python (`3.12.10` primary + `3.15` retained):** `Python 3.12.10` (64-bit) verified for FastAPI backend development; `Python 3.15` (`3.15.3`, 64-bit) retained untouched; Python launcher (`py.exe`) detects both versions.
- **Node.js & npm:** `Node.js v26.15.0` and `npm 11.21.3` installed and on `PATH`.
- **Git:** `Git 2.56.1` (`2.56.1.windows.2`) installed and on `PATH`.
- **PostgreSQL:** `PostgreSQL 19.0` installed with `PATH` configured (`C:\Program Files\PostgreSQL\19\bin`) and `psql --version` verified (`psql (PostgreSQL) 19.0`).
- **Java JDK:** Eclipse Temurin OpenJDK `17` (`17.0.21.1+2`, 64-bit) installed with `JAVA_HOME` configured and `java -version` verified.
- **Android Studio & Android SDK:** Android Studio and Android SDK installed with `ANDROID_HOME` configured (`C:\Users\priyam\AppData\Local\Android\Sdk`), Android Platform Tools `PATH` configured, and `adb version` verified (`1.0.41`, `37.0.3-16887417`).
- **VS Code (Optional):** `1.149.0` (`x64`) installed and on `PATH`.
- **Expo CLI / Tooling:** Project-local `npx expo` will be installed inside the Expo project during **Phase 20** (`eas-cli` remains optional).

---

## 2. Verified Environment & Tool Matrix

| # | Tool / Component | Classification | Status | Verified Version & Path / Environment Variable |
|---|---|---|---|---|
| 1 | **Python (Primary Backend)** | **REQUIRED** | **VERIFIED** | **`Python 3.12.10` (64-bit)** — `C:\Users\priyam\AppData\Local\Programs\Python\Python312\python.exe` (`pip 25.0.1` via `python -m pip`); prioritized in `USER_PATH`. Use for FastAPI development & `.venv`. |
| 1b | **Python (Secondary)** | **RETAINED** | **VERIFIED** | **`Python 3.15` (64-bit)** (`3.15.3`) — `C:\Users\priyam\AppData\Local\Programs\Python\Python315\python.exe`. Retained; do not uninstall. Host `py.exe` detects both versions. |
| 2 | **Node.js & npm** | **REQUIRED** | **VERIFIED** | **`Node.js v26.15.0`** & **`npm 11.21.3`** — `C:\Program Files\nodejs\` (in Machine `PATH`). |
| 3 | **Git** | **REQUIRED** | **VERIFIED** | **`Git 2.56.1`** (`git version 2.56.1.windows.2`) — `C:\Program Files\Git\cmd\git.exe` (in Machine `PATH`). |
| 4 | **PostgreSQL** | **REQUIRED** | **VERIFIED** | **`PostgreSQL 19.0`** — `C:\Program Files\PostgreSQL\19\bin` configured in `USER_PATH`; `psql --version` verified (`psql (PostgreSQL) 19.0`). |
| 5 | **Java JDK** | **REQUIRED** *(local Android builds)* | **VERIFIED** | **`Eclipse Temurin OpenJDK 17.0.21.1+2` (64-bit)** — `JAVA_HOME=C:\Users\priyam\AppData\Local\Programs\Eclipse Adoptium\jdk-17.0.21.10002-hotspot` (`bin` in `USER_PATH`); `java -version` verified. |
| 6 | **Android Studio & Android SDK** | **REQUIRED** *(emulator & native builds)* | **VERIFIED** | Android Studio (`C:\Program Files\Android\Android Studio\bin\studio64.exe`); `ANDROID_HOME=C:\Users\priyam\AppData\Local\Android\Sdk` (`android-37.0`, `build-tools`, `cmdline-tools`, `emulator`, `system-images`). |
| 7 | **Android Platform Tools (`adb`)** | **REQUIRED** | **VERIFIED** | `C:\Users\priyam\AppData\Local\Android\Sdk\platform-tools` configured in `USER_PATH`; `adb version` verified (`1.0.41`, `Version 37.0.3-16887417`). |
| 8 | **Visual Studio Code** | **OPTIONAL** | **VERIFIED** | **`1.149.0`** (`fd90a6deb021003d28f232fd2199a70348aa3d28`, `x64`) — `C:\Users\priyam\AppData\Local\Programs\Microsoft VS Code\Code.exe` (`bin` in `USER_PATH`). |
| 9 | **Expo CLI / Tooling** | **REQUIRED** *(project-local)* | **READY FOR PHASE 20** | Uses project-local `npx expo` (installed with the Expo app in Phase 20); `eas-cli` optional for cloud builds. |

---

## 3. Configured Windows Environment Variables

### 3.1 User Environment Variables
- **`JAVA_HOME`:** `C:\Users\priyam\AppData\Local\Programs\Eclipse Adoptium\jdk-17.0.21.10002-hotspot`
- **`ANDROID_HOME`:** `C:\Users\priyam\AppData\Local\Android\Sdk`
- **`Path` (User) includes:**
  - `C:\Users\priyam\AppData\Local\Programs\Python\Python312\Scripts\`
  - `C:\Users\priyam\AppData\Local\Programs\Python\Python312\`
  - `C:\Users\priyam\AppData\Local\Programs\Eclipse Adoptium\jdk-17.0.21.10002-hotspot\bin`
  - `C:\Users\priyam\AppData\Local\Programs\Microsoft VS Code\bin`
  - `C:\Program Files\PostgreSQL\19\bin`
  - `C:\Users\priyam\AppData\Local\Android\Sdk\platform-tools`
  - `C:\Users\priyam\AppData\Roaming\npm`

### 3.2 Machine `Path` (System) includes:
- `C:\Program Files\nodejs\`
- `C:\Program Files\Git\cmd`
- `C:\Users\priyam\AppData\Local\Programs\Python\Python315\Scripts\`
- `C:\Users\priyam\AppData\Local\Programs\Python\Python315\`

---

## 4. Required vs. Optional Tool Classification

- **Required Tools (All Installed & Configured):** Python `3.12.10` (`pip` + `venv`), Node.js `v26.15.0` + npm `11.21.3`, Git `2.56.1`, PostgreSQL `19.0` (`psql`), Eclipse Temurin JDK `17` (`JAVA_HOME`), Android Studio + Android SDK (`ANDROID_HOME`) + Platform Tools (`adb`), and project-local `npx expo` (initialized in Phase 20).
- **Optional Tools:** Python `3.15` (retained per owner instruction; not used for backend `.venv`), Visual Studio Code `1.149.0` (installed), `eas-cli`, pgAdmin 4 / DBeaver, Watchman (not needed on Windows).

---

## 5. Compatibility & Verification Notes

1. **FastAPI Virtual Environment Rule:** Always create the backend virtual environment using **Python `3.12.10`** (`py -3.12 -m venv .venv` on host PowerShell) so FastAPI, `pydantic-core`, PostgreSQL drivers, and open-source OCR libraries resolve binary wheels cleanly, while keeping Python `3.15` untouched. *(Note: inside the agent sandbox shell, `py -0p` surfaced only 3.15 due to sandbox registry isolation, while direct execution verified `3.12.10 (64-bit)` and `USER_PATH` order.)*
2. **Version Watch Items:** `Node.js v26.15.0` and `PostgreSQL 19.0` are newer than older LTS lines; verify Expo SDK compatibility in Phase 20 and SQLAlchemy/PostgreSQL driver (`psycopg3`/`asyncpg`) compatibility in Phase 7.
3. **Strict Phase Guardrails:** No application source code was created, no project packages were installed, no PostgreSQL database/schema was initialized, and [PROJECT_ROADMAP.md](./PROJECT_ROADMAP.md), [PHASE_01_REQUIREMENTS.md](./PHASE_01_REQUIREMENTS.md), and [PHASE_02_ARCHITECTURE.md](./PHASE_02_ARCHITECTURE.md) remain unmodified.
4. **Pending Owner Approval:** Phase 3 remains `IN PROGRESS` pending your review and explicit approval (including pending stack choices `ARCH-01`–`ARCH-06` tracked in [DEVELOPMENT_PROGRESS.md](./DEVELOPMENT_PROGRESS.md)).
