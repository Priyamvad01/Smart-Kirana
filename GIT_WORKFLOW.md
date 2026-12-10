# GIT REPOSITORY & VERSION CONTROL WORKFLOW

> **Phase:** Phase 4 — GitHub Repository & Version Control Setup  
> **Remote Repository:** `https://github.com/Priyamvad01/Smart-Kirana.git`  
> **Default Branch:** `main`  
> **Status:** Local repository initialized and remote inspected; awaiting owner approval before synchronizing with `origin/main` and pushing initial documentation.

---

## 1. Repository & Remote Inspection Summary

- **Local Git Initialization:** Initialized in `c:\Users\priyam\Desktop\Smart-Kirana` on branch `main` (currently unborn — `0` local commits).
- **Configured Remote:** `origin` → `https://github.com/Priyamvad01/Smart-Kirana.git` (fetch & push).
- **Remote State (`origin/main`):** Not empty — contains 1 commit:
  - **Commit:** `989055c60e50d2482486036ad75a5f49949a2953` (`Initial commit`, `2026-12-11 01:14:07 +0530`)
  - **Author:** `Priyamvad01 <166433116+Priyamvad01@users.noreply.github.com>`
  - **Tracked File:** `README.md` (14 bytes: `# Smart-Kirana`)
- **Conflicts Detected:** None (`README.md` does not collide with any local documentation file). Per Phase 4 safety rules, synchronization (`git pull origin main`) has been held until owner review.

---

## 2. Branching & Commit Workflow

1. **Protected Main Branch (`main`):**
   - Always reflects reviewed, verified phase deliverables only.
   - Never force-push (`git push --force`) or rewrite shared history on `main`.
2. **Short-Lived Work Branches (Recommended from Phase 5 Onward):**
   - `docs/<topic>` — Architecture, roadmap, or specification updates.
   - `feat/phase-<NN>-<short-name>` — Phase-scoped backend or Android feature implementation.
   - `fix/<short-description>` — Bug fixes or verification corrections.
3. **Commit Message Convention:**
   - Format: `<type>(phase-<NN>): <concise imperative summary>`
   - Examples:
     - `docs(phase-04): add .gitignore, git workflow, and project planning docs`
     - `feat(phase-06): initialize FastAPI project skeleton`
4. **One-Phase-at-a-Time Rule:**
   - Never commit or push unreviewed, broken, or future-phase code prematurely.

---

## 3. Secret Protection Checklist (Before Every Commit)

Run `git status` and `git diff --cached` before every commit and confirm **none** of the following are staged:
- `.env` or `.env.*` files (only sanitized `.env.example` templates may be committed)
- PostgreSQL passwords, JWT signing secrets, Admin Invitation Codes
- Firebase Admin SDK JSON files (`*firebase-adminsdk*.json`, `google-services.json` if sensitive)
- Razorpay `KEY_SECRET` or webhook secrets
- WhatsApp / SMS OTP API keys
- Android release keystores (`*.jks`, `*.keystore`, `*.p12`) or temporary OCR images

---

## 4. Safe Synchronization Plan (Pending Owner Approval)

1. Confirm local/global Git author identity (`git config user.name` and `git config user.email` — currently unset in local/system config).
2. Fast-forward unborn local `main` to `origin/main` (`git pull --ff-only origin main`) to bring down `README.md` cleanly without overwriting any local documentation files.
3. Stage approved documentation & `.gitignore` (`PROJECT_ROADMAP.md`, `PHASE_01_REQUIREMENTS.md`, `PHASE_02_ARCHITECTURE.md`, `development-environment.md`, `DEVELOPMENT_PROGRESS.md`, `GIT_WORKFLOW.md`, `.gitignore`), verify `git status` & `git diff --cached` (confirming zero secrets), commit, and push to `origin/main`.
