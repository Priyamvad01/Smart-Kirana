# Smart Kirana — Open-Source Payment Gateway & Orchestration Research (Phase 51)

**Document Status:** Research Only — No Gateway Integrated or Modified  
**Date:** 2026-12-18  
**Authoritative Roadmap Context:** Phase 51 (Part C / Part D — Zero-Budget-First Open-Source Gateway Research; Phase 65 Razorpay Integration remains untouched and deferred)

---

## 1. Executive Summary

This document evaluates **five open-source payment gateway, payment orchestration, and direct-UPI software repositories on GitHub** for potential future use with **Smart Kirana** (Single-Store MVP → Dedicated Shop App Expansion, Python FastAPI + PostgreSQL + React Native Expo Android).

> **Critical Architectural Finding:**  
> **An open-source codebase alone is NOT a regulated Payment Aggregator (PA) or UPI acquiring bank.**  
> Under India's **Payment and Settlement Systems Act, 2007** and **RBI Payment Aggregator (PA) / NPCI UPI** regulations, automated merchant settlement, escrow/nodal account clearing, and official UPI switch routing must run through a regulated PA/PSP (such as Razorpay, Cashfree, PayU, or a bank-issued merchant switch) or directly between customer and shopkeeper bank accounts via the shopkeeper's registered **Direct UPI ID** (`upi://pay?...`).

### Summary Recommendation
- **For Current Single-Store MVP & 1-Month Pilot (Phase 51):** Keep **Zero-Fee Direct Store UPI + Shopkeeper Bank/App Verification** and **Cash Recording** already built in Phase 51. Cost is **₹0 software licensing** and **₹0 transaction fee**, with zero third-party dependency.
- **For Official Automated Online Checkout (Future Phase 65):** Retain **Razorpay** as the primary licensed Indian Payment Aggregator per the approved Smart Kirana roadmap, pending explicit owner review.
- **If Open-Source Multi-Gateway Orchestration Is Ever Needed (Future Phase 65+):** **Juspay Hyperswitch** (`juspay/hyperswitch`, Apache-2.0) is the strongest production-grade open-source orchestrator with native Razorpay + INR/UPI connector support, while **Velixio Paymux** (`velixio/paymux`, Apache-2.0) is a lighter Go option to monitor once it matures. **Do not integrate any open-source gateway or replace Razorpay without explicit owner approval.**

---

## 2. Repositories Evaluated (Verified Official GitHub Repositories)

1. **Juspay Hyperswitch** — `https://github.com/juspay/hyperswitch`
   - **Category:** Enterprise Open-Source Payment Orchestration Switch
   - **License:** Apache-2.0
   - **Tech Stack:** Rust core, PostgreSQL, Redis (optional Kafka, OpenSearch, Prometheus/Grafana)
   - **Maintenance:** Very active open-source project (~45k–46.9k GitHub stars, 260+ contributors, regular tagged releases through December 2026 including `v1.131.0` / `2026.12.17.0`)
   - **India / INR / UPI Fit:** Native Razorpay connector supporting `INR`, UPI Collect, and Key ID/Secret credentials, plus routing/retries across processors. Not a bank/PA by itself—requires merchant Razorpay/PA accounts.

2. **Velixio Paymux** — `https://github.com/velixio/paymux`
   - **Category:** Lightweight Open-Source Payment Orchestrator (India-Focused)
   - **License:** Apache-2.0
   - **Tech Stack:** Single Go binary (self-hostable via Docker)
   - **Maintenance:** Early-stage community project (single-digit to low double-digit GitHub stars observed; smaller contributor base)
   - **India / INR / UPI Fit:** Built specifically for Indian aggregators (Razorpay, Cashfree, PayU, Stripe, Zoho Payments) with UPI AutoPay and GST invoicing workflows. Still requires merchant PA accounts.

3. **Kill Bill (+ `juspay/hyperswitch-killbill-plugin`)** — `https://github.com/killbill/killbill` & `https://github.com/juspay/hyperswitch-killbill-plugin`
   - **Category:** Open-Source Subscription Billing & Invoicing Platform
   - **License:** Apache-2.0
   - **Tech Stack:** Java + OSGi plugin architecture + MySQL/MariaDB/PostgreSQL
   - **Maintenance:** Mature, actively maintained (~5.9k+ GitHub stars)
   - **India / INR / UPI Fit:** Connects to payment processors via plugins (including Hyperswitch plugin), primarily aimed at recurring SaaS subscription billing rather than Kirana invoice-against-order collection.

4. **Frappe Payments** — `https://github.com/frappe/payments`
   - **Category:** ERP / Framework Payment Adapter App
   - **License:** MIT
   - **Tech Stack:** Python (tightly coupled to Frappe Framework / ERPNext, MariaDB/PostgreSQL)
   - **Maintenance:** Actively maintained (~185+ GitHub stars) as part of the Frappe ecosystem
   - **India / INR / UPI Fit:** Includes Python adapters for Razorpay, Paytm, Stripe, PayPal, and Braintree, but assumes Frappe ORM/Doctypes rather than FastAPI + SQLAlchemy.

5. **Community Direct-UPI Self-Hosted Tools (`pawan941394/payflow-upi-payment-gateway` & `DKUMARGUPTA/ZeroPaye`)**
   - **Repositories:** `https://github.com/pawan941394/payflow-upi-payment-gateway` (FastAPI/Django + Next.js, ~3–5 stars; no standard OSS license file verified in repo overview) and `https://github.com/DKUMARGUPTA/ZeroPaye` (TypeScript/Next.js/Prisma, AGPL-3.0, ~4 stars)
   - **Category:** Self-Hosted Direct-UPI QR / Payment Tracking Apps
   - **Maintenance:** Very small individual repositories with minimal community traction
   - **India / INR / UPI Fit:** Generate merchant `upi://pay` links/QR codes and rely on manual customer UTR entry or fragile notification/IMAP/SMS scraping. Cannot legally operate as an RBI-licensed PA or provide bank-grade automated webhook settlement.

---

## 3. Side-by-Side Comparison Matrix

| Evaluation Criterion | 1. Juspay Hyperswitch (`juspay/hyperswitch`) | 2. Velixio Paymux (`velixio/paymux`) | 3. Kill Bill (`killbill/killbill`) | 4. Frappe Payments (`frappe/payments`) | 5. Community Direct-UPI (`payflow` / `ZeroPaye`) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Role** | Payment Switch / Orchestrator | Lightweight Indian Payment Orchestrator | Subscription Billing + Plugin Engine | Framework Payment Adapter | Direct Merchant UPI QR/UTR Wrapper |
| **License** | Apache-2.0 | Apache-2.0 | Apache-2.0 | MIT | Unclear (`payflow`) / AGPL-3.0 (`ZeroPaye`) |
| **Maintenance & Community** | Very High (~45k+ stars, 260+ contributors, Dec 2026 releases) | Early Stage (small star/contributor base) | Mature (~5.9k+ stars, active) | Active in Frappe ecosystem (~185+ stars) | Very Low (~3–5 stars; individual projects) |
| **India / INR / UPI Compatibility** | High via Razorpay & global PSP connectors (UPI Collect, INR) | High (Razorpay, Cashfree, PayU, UPI AutoPay, GST focus) | Indirect via plugins (Hyperswitch/PSP plugins) | High via Razorpay/Paytm adapters (inside Frappe) | Direct store VPA `upi://pay` links + manual UTR / scraping |
| **Self-Hosting Complexity** | **High** (Rust services, Docker/K8s, PostgreSQL, Redis) | **Low–Medium** (Go binary / Docker) | **High** (JVM + OSGi plugins + DB) | **High** (requires full Frappe Bench runtime) | **Low** (basic Node/Python + DB) |
| **FastAPI / PostgreSQL Fit** | Separate sidecar/microservice over REST API | Separate sidecar/microservice over REST API | Heavyweight JVM sidecar | Poor (tightly coupled to Frappe framework) | Native concepts overlap with Smart Kirana Phase 51 |
| **Security & Reliability Risks** | Strong core architecture, but requires managing PCI/infra & key vaults | Newer codebase; smaller security review & audit footprint | Proven JVM stability, oversized ops overhead | Adds Frappe dependency risk | Fragile SMS/email scraping; AGPL copyleft (`ZeroPaye`); missing webhooks |
| **Zero-Budget MVP Fit** | Overkill infra cost for 1 local Kirana store | Unnecessary until multiple paid PAs are active | Overkill (built for subscription SaaS) | Incompatible architecture | Redundant with Smart Kirana's stricter Phase 51 workflow |
| **RBI PA / NPCI Reality** | Software orchestrator only; merchant still needs licensed PA (Razorpay) | Software orchestrator only; merchant still needs licensed PA | Billing engine only; requires licensed PA plugin | Adapter only; requires Razorpay/Paytm merchant account | Customer-to-merchant VPA only; cannot aggregate third-party settlements |

---

## 4. Architectural Distinction & Regulatory Reality (India)

Understanding the separation of responsibilities prevents unsafe assumptions and wasted infrastructure cost:

1. **Direct Merchant UPI (`upi://pay`, Phase 51):** Money flows directly from Customer's bank/UPI app to the Shopkeeper's own bank account (`store.upi_id`). Because the app does **not** hold or settle funds and no PSP API is involved, there is **no automated bank webhook**—Smart Kirana correctly enforces **`PENDING` status** until the shopkeeper independently verifies receipt in their bank/UPI app.
2. **Licensed RBI Payment Aggregator (e.g., Razorpay — Phase 65):** Holds RBI PA authorization and nodal/escrow settlement accounts, processes UPI/cards/netbanking via official NPCI PSP rails, signs cryptographic webhooks, and settles T+1/T+2 to each shopkeeper's merchant account. Standard transaction fees (MDR/platform fee) apply.
3. **Open-Source Payment Orchestrator (e.g., Hyperswitch, Paymux):** Sits **between** FastAPI and one or more licensed PAs to provide unified APIs, routing, retries, and unified ledger/reconciliation across multiple processors. It **never replaces** the underlying bank/PA relationship or eliminates PA transaction fees.

---

## 5. Cost, Hosting & Operational Analysis for Single-Store MVP vs Dedicated Shop Expansion

| Architecture Option | Software License Cost | Hosting Overhead (1 Store MVP) | Per-Transaction Fees | Operational Effort |
| :--- | :--- | :--- | :--- | :--- |
| **Direct Store UPI + Cash (Phase 51)** | ₹0 | ₹0 extra (runs inside existing FastAPI + Postgres) | ₹0 | Very low (shopkeeper checks bank/UPI app & clicks Verify) |
| **Self-Hosted Hyperswitch + Razorpay** | ₹0 (Apache-2.0) | Extra Rust + Redis + Postgres containers (~₹1,500–₹4,000+/mo per stack) | Standard PA fees (e.g. Razorpay) | High (infra upgrades, observability, key management) |
| **Direct FastAPI → Razorpay (Phase 65)** | ₹0 (official Python SDK / REST) | ₹0 extra (uses existing FastAPI backend) | Standard PA fees when used | Low (single signed-webhook integration) |

For **Dedicated Shop App Expansion** (separate app, backend, and PostgreSQL per shop), deploying Hyperswitch alongside every individual shop's backend would multiply infrastructure cost and maintenance work unnecessarily unless a large multi-gateway merchant explicitly needs routing/failover.

---

## 6. Key Limitations & Security Warnings

1. **Never Trust Client-Side Payment Claims or Fragile SMS Scraping:** Community self-hosted UPI tools often parse SMS/email alerts or trust UTR strings blindly. Bank SMS formats change across banks, fail on dual-SIM/battery-restricted Android devices, and create security/privacy exposure (`READ_SMS` Play Store restrictions). Smart Kirana's **Shopkeeper Bank Verification Gate** avoids both risk and Play Store policy violations.
2. **Copyleft License Caution:** Repositories under **AGPL-3.0** (such as `ZeroPaye`) impose strong network copyleft obligations if modified/linked and are generally unsuitable to vendor into proprietary or multi-shop SaaS deployments without legal review.
3. **RBI Compliance Boundary:** Smart Kirana must never pool customer payments into a central developer account and redistribute to shops without an RBI Payment Aggregator license. Each dedicated shop must settle directly to its own merchant VPA or its own verified Razorpay/PA merchant account.

---

## 7. Decisions Requiring Owner Approval (Pending)

No gateway package has been installed, and **Phase 65 (Razorpay Integration)** remains unchanged on the roadmap. Please confirm your decision on the following before Phase 65 begins:

| Decision ID | Decision Topic | Recommended Option | Status |
| :--- | :--- | :--- | :--- |
| **PG-01** | Primary MVP / 1-Month Pilot Payment Workflow | Keep **Zero-Fee Cash + Direct Store UPI (`PENDING` → Shopkeeper Verify)** from Phase 51 | **PENDING OWNER REVIEW** |
| **PG-02** | Automated Online Payment Gateway (Phase 65) | Retain **Direct FastAPI → Razorpay** integration per `PROJECT_ROADMAP.md` (Phase 65) | **PENDING OWNER REVIEW** |
| **PG-03** | Open-Source Orchestrator (Hyperswitch / Paymux) | **Do not deploy for MVP**; revisit **Juspay Hyperswitch** (Apache-2.0) only after multi-PA routing demand is proven | **PENDING OWNER REVIEW** |
