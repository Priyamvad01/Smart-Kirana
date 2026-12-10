# SMART KIRANA ANDROID APP — MASTER PROJECT ROADMAP

> **Authoritative Master Roadmap**
> Do not modify, add, remove, rename, or rearrange any Part or Phase without explicit user approval.

## 1. Project Overview

We are building a simple, user-friendly Android application for local Kirana (grocery) stores.

The application will initially be developed for one store (Single-Store MVP). After completing the MVP, we will conduct a one-month real-world pilot with one shopkeeper. Later, we plan to expand through a **Dedicated Shop App Expansion** model (a separate branded Android app, separate backend deployment/configuration, and separate PostgreSQL database for each shop, with complete data isolation and no shared customer marketplace).

## 2. Technology Stack

- **Mobile application:** React Native + Expo
- **Programming language:** TypeScript
- **Backend:** Python FastAPI
- **Database:** PostgreSQL
- **Authentication:** JWT
- **Push notifications:** Firebase Cloud Messaging
- **Payments:** Razorpay integration, subject to final payment workflow decisions
- **WhatsApp:** WhatsApp Business integration

## 3. Complete 70-Phase Development Roadmap

### Part 1 — Project Planning & Architecture

- Phase 1: Final Project Requirements & Feature Documentation
- Phase 2: Complete System Architecture Design [COMPLETED]
- Phase 3: Technology Stack & Development Environment
- Phase 4: GitHub Repository & Version Control Setup
- Phase 5: Database Architecture & Entity Relationship Design

### Part 2 — Backend Development

- Phase 6: FastAPI Backend Project Setup
- Phase 7: PostgreSQL Database Connection
- Phase 8: Database Models & Relationships
- Phase 9: Database Migrations & Schema Management
- Phase 10: Environment Variables & Configuration
- Phase 11: Common API Response & Error Handling
- Phase 12: Backend Logging & Monitoring Foundation

### Part 3 — Authentication & User Management

- Phase 13: Customer Registration API
- Phase 14: Shopkeeper Registration & Account Setup
- Phase 15: Login & Logout System
- Phase 16: JWT Authentication
- Phase 17: Role-Based Access Control
- Phase 18: Customer Profile Management
- Phase 19: Shopkeeper Profile & Store Information

### Part 4 — Android App Foundation

- Phase 20: React Native + Expo App Setup
- Phase 21: TypeScript Configuration & Project Structure
- Phase 22: Navigation System
- Phase 23: Reusable UI Components
- Phase 24: API Integration & Backend Connectivity
- Phase 25: App Theme, Colors, Typography & Responsive Layout

### Part 5 — Customer Interface

- Phase 26: Customer Dashboard
- Phase 27: Customer Home Screen & Store Information
- Phase 28: Hindi + English Language Support
- Phase 29: Bilingual Product Catalog
- Phase 30: Product Search & Category Filtering

### Part 6 — Product Selection & Wishlist

- Phase 31: Manual Quantity Input With Units
- Phase 32: + Add Product Functionality
- Phase 33: Customer Shopping List / Cart
- Phase 34: Edit & Remove Shopping List Items
- Phase 35: Custom Product Request
- Phase 36: Save Wishlist & Previous Shopping Lists

### Part 7 — Order Management

- Phase 37: Send to Shopkeeper Functionality
- Phase 38: Order Creation & Database Storage
- Phase 39: Individual New Order Notifications
- Phase 40: Shopkeeper Order Dashboard
- Phase 41: New / Unread Order Management
- Phase 42: Order Details & Customer Information

### Part 8 — Shopkeeper Product & Billing

- Phase 43: Shopkeeper Product Management
- Phase 44: Add, Edit & Manage Product Prices
- Phase 45: Order Quantity & Availability Review
- Phase 46: Manual Price Entry for Each Product
- Phase 47: Automatic Bill Total Calculation
- Phase 48: Final Invoice Generation
- Phase 49: Invoice Sharing With Customer Through WhatsApp

### part 9 — Payments & Udhaar Ledger

- Phase 50: Customer Payment Interface
- Phase 51: Cash & UPI Payment Recording
- Phase 52: Full & Partial Payment System
- Phase 53: Automatic Remaining Balance Calculation
- Phase 54: Customer-Wise Udhaar Ledger
- Phase 55: Payment History & Outstanding Balance

### Part 10 — Walk-in Customer & Shopkeeper POS

- Phase 56: Walk-in Customer Billing Dashboard
- Phase 57: Existing Customer Selection
- Phase 58: New Customer Registration During Billing
- Phase 59: Quick Product & Quantity Entry
- Phase 60: Walk-in Invoice & Payment Processing

### Part 11 — Notifications, Security & Integration

- Phase 61: Firebase Cloud Messaging Integration
- Phase 62: In-App Notification Center & Unread Badge
- Phase 63: WhatsApp Notification Integration
- Phase 64: API Security & Data Validation
- Phase 65: Payment Verification & Financial Data Integrity

### Part 12 — Testing & Final Deployment

- Phase 66: Backend API Testing
- Phase 67: Android App Functional & UI Testing
- Phase 68: End-to-End Testing With Realistic Store Scenarios
- Phase 69: Performance, Bug Fixes & Final Optimization
- Phase 70: Android APK Build, Installation & MVP Deployment

## 4. Mandatory Project Requirements

1. Android mobile application only. Do not build a website.
2. Maintain a very simple and mobile-friendly UI.
3. Support Hindi and English product names.
4. Product catalog must not use product images.
5. Customers manually enter quantities such as 5 kg, 2 litre, or 3 packets.
6. Each product has a + Add button.
7. Customers can create a shopping list and send it to the shopkeeper.
8. Customers can request products missing from the catalog.
9. Customers can save and reuse previous shopping lists.
10. Every new order must generate an individual notification for the shopkeeper.
11. Orders must also appear in a common shopkeeper dashboard with unread status.
12. Shopkeeper manually enters the amount for each product line.
13. The app automatically calculates the invoice total.
14. Customers can make full or partial payments.
15. Remaining unpaid amounts must automatically appear in the same customer's Udhaar ledger.
16. Walk-in customers must also be supported through a quick billing workflow.
17. No delivery module or pickup tracking/status module.
18. Customer and shopkeeper coordinate pickup themselves by phone.
19. Database architecture must retain `store_id` from the beginning for future separation under Dedicated Shop App Expansion.
20. Every mobile number has its own separate customer account and Udhaar ledger.

## 5. Development Rules

- Follow exactly the approved 70 phases in their given order.
- Work on only ONE phase at a time.
- Never start the next phase without explicit user approval.
- Do not skip any phase.
- Do not create unnecessary features outside the approved scope.
- Do not delete or overwrite existing files without user permission.
- Never expose passwords, API keys, or secret credentials.
- Use secure coding practices and validate financial transactions.
- Explain important commands before executing risky operations.
- Keep the architecture clean, modular, maintainable, and suitable for future Dedicated Shop App Expansion.
- Verify each phase with appropriate tests and documentation.
- Maintain a record of completed phases, pending phases, decisions, and issues.
- Ask the user before making any major architectural change.

## 6. Future Expansion Plan

- **Stage 1: Single-Store MVP** — Complete and deploy the application for one Kirana store.
- **Stage 2: One-Month Real-World Pilot** — Test the application with one real shopkeeper and improve it using actual feedback.
- **Stage 3: Dedicated Shop App Expansion** — Expand by providing each shop with:
  - A separate branded Android app for each shop.
  - A separate backend deployment/configuration.
  - A separate PostgreSQL database.
  - Complete isolation of each shop's customers, products, orders, invoices, payments, and Udhaar records.
  - No shared customer marketplace.
  - Retention of `store_id` in the database architecture for future separation.

## 7. Resolved & Deferred Decisions Reference

All foundational product, authentication, catalog, billing, payment, OCR, and expansion decisions (`1–15` and `Q-01`–`Q-07`) have been finalized by the project owner in [PHASE_01_REQUIREMENTS.md](./PHASE_01_REQUIREMENTS.md) and tracked in [DEVELOPMENT_PROGRESS.md](./DEVELOPMENT_PROGRESS.md):

1. **Payments & Razorpay Workflow:** Manual Cash/UPI recording plus partial and multiple Razorpay payments per specific invoice; backend verification mandatory before ledger update; gateway charges borne by the shopkeeper as business expenses.
2. **WhatsApp Integration Approach:** Hybrid approach — Android Share for PDF invoice and short bill summary in MVP, with Official WhatsApp Business Cloud API optional later.
3. **Authentication & Shopkeeper Setup:** Phone number + PIN for login; WhatsApp OTP primary (SMS fallback, mock OTP in local dev) for registration and PIN recovery; shopkeeper registration restricted via Admin Invitation Code.
4. **Customer Account & Walk-in Rules:** Every registered mobile number has its own separate customer account and Udhaar ledger; generic Walk-in Cash Customer allowed only for full cash bills without a mobile number (mobile compulsory for Udhaar/partial payment).
5. **Catalog & Units:** 9 initial bilingual (Hindi + English) categories, 10 standard units plus free-form quantities, no product images, and no customer-visible prices; manual line-amount billing by shopkeeper.
6. **Hosting & Deployment (`Q-08` — Deferred):** Local FastAPI + PostgreSQL and React Native + Expo for initial development; production hosting, domain, server, and database deployment decisions are deferred to **Phase 70**.
