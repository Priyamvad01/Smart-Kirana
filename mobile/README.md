# Smart Kirana — Mobile App (React Native + Expo + TypeScript)

Android-only **React Native + Expo + TypeScript** mobile application for **Smart Kirana**.

> **Current Stage:** Phase 25 — App Theme, Colors, Typography & Responsive Layout (Centralized semantic colors, bilingual Hindi/English Devanagari-safe typography, spacing/radii/shadows, responsive Android layout utilities, and full integration across components, navigators, and screens, completing Part 4 foundation).

---

## Project Structure

```text
mobile/
  App.tsx                  # Root application entry rendering LaunchScreen
  index.ts                 # Expo root component registration
  app.json                 # Android-only Expo configuration (com.smartkirana.app)
  package.json             # Dependencies & npm scripts
  tsconfig.json            # Strict TypeScript configuration (extends expo/tsconfig.base)
  .env.example             # Non-secret EXPO_PUBLIC_* placeholders only
  .gitignore               # Excludes node_modules, .expo, .env*, keystores, apk/aab, native builds
  README.md                # Mobile setup, run commands & Phase 20 verification notes
  assets/                  # Expo static app icons, splash icon, adaptive Android icon layers
  src/
    assets/                # Module boundary for mobile static assets
      index.ts
    components/            # Phase 23 reusable UI component library
      AppButton.tsx
      AppCard.tsx
      AppTextInput.tsx
      Divider.tsx
      EmptyState.tsx
      ErrorState.tsx
      FeedbackStateBox.tsx
      LoadingIndicator.tsx
      ScreenContainer.tsx
      SectionHeading.tsx
      StatusBadge.tsx
      tokens.ts
      index.ts
    constants/             # Shared non-secret app identity & language constants
      app.ts
      index.ts
    contexts/              # Auth & language React contexts (later phases)
      index.ts
    hooks/                 # Custom React hooks (later phases)
      index.ts
    navigation/            # Phase 22 typed React Navigation modules
      AuthNavigator.tsx
      CustomerNavigator.tsx
      RootNavigator.tsx
      ShopkeeperNavigator.tsx
      screenOptions.ts       # Theme-driven shared Stack & Tab navigation styles
      types.ts
      index.ts
    screens/               # Application screens
      LaunchScreen.tsx           # Initial Launch route wired into RootNavigator
      PlaceholderRouteScreen.tsx # Minimal shared Phase 22 placeholder route view
      index.ts
    services/              # Phase 24 centralized FastAPI client & connectivity layer
      apiClient.ts
      config.ts
      errors.ts
      healthService.ts
      tokenProvider.ts
      index.ts
    theme/                 # Phase 25 centralized colors, typography, spacing & responsive system
      colors.ts
      responsive.ts
      tokens.ts
      typography.ts
      index.ts
    types/                 # Shared foundational TypeScript types (UserRole, SupportedLanguage, ApiEnvelope, PaginationMeta)
      common.ts
      index.ts
    utils/                 # Shared helper utilities (later phases)
      index.ts
  tests/
    api.test.mjs           # Automated Phase 24 API config, token, error, timeout & health tests
    components.test.mjs    # Automated Phase 23 component prop, accessibility & behavior tests
    navigation.test.mjs    # Automated React Navigation StackRouter/TabRouter & role-flow tests
    theme.test.mjs         # Automated Phase 25 theme tokens, Devanagari lineHeight & responsive tests
```

*(Note: Real authentication screens, customer/shopkeeper dashboards, catalog screens, and language-switching workflows belong to Phases 26+ and are intentionally omitted here.)*

---

## TypeScript Configuration & Path Aliases (Phase 21)

Configured in [tsconfig.json](./tsconfig.json) extending `expo/tsconfig.base` (`moduleResolution: "bundler"`, `customConditions: ["react-native"]`):

- **Strictness flags:** `"strict": true`, `"noUncheckedIndexedAccess": true`, `"noImplicitReturns": true`, `"noFallthroughCasesInSwitch": true`, `"noUnusedLocals": true`, `"noUnusedParameters": true`, `"forceConsistentCasingInFileNames": true`, `"isolatedModules": true`.
- **Path Aliases:** `"paths": { "@/*": ["./src/*"] }` (verified cleanly in both `tsc --noEmit` and Metro Android bundling via `@/screens` and `@/constants`).
- **Foundational Types (`src/types/`):** `UserRole` (`"CUSTOMER" | "SHOPKEEPER"`), `SupportedLanguage` (`"en" | "hi"`), `Nullable<T>`, `ApiErrorDetail`, and `ApiEnvelope<TData>`.

---

## Installed Dependencies & Configuration

- **Expo SDK:** `expo` (`~58.1.2`), `expo-status-bar` (`~58.0.6`)
- **React / React Native:** `react` (`19.3.0`), `react-native` (`0.88.2`)
- **Navigation (Phase 22):** `@react-navigation/native` (`^7.5.3`), `@react-navigation/native-stack` (`^7.21.2`), `@react-navigation/bottom-tabs` (`^7.22.1`), `react-native-safe-area-context` (`~5.11.1`), `react-native-screens` (`~4.31.0`)
- **TypeScript:** `typescript` (`~6.0.3`), `@types/react` (`~19.3.0`), `"strict": true`
- **Target Platform:** Android-only (`"platforms": ["android"]`, `android.package`: `com.smartkirana.app`, `orientation`: `portrait`)

---

## Navigation Architecture (Phase 22)

- **Root Container (`src/navigation/RootNavigator.tsx`):** Wraps `<NavigationContainer>` with `RootStackParamList` starting on `initialRouteName="Launch"`, mounting `AuthFlow`, `CustomerFlow`, and `ShopkeeperFlow`.
- **Flow Navigators:**
  - `AuthNavigator` (`AuthStackParamList`: `AuthEntry`, `AuthFlowDetail`)
  - `CustomerNavigator` (`CustomerStackParamList`: `CustomerTabs` [`CustomerHomePlaceholder`, `CustomerCatalogPlaceholder`, `CustomerOrdersPlaceholder`], `CustomerRoutePlaceholder`)
  - `ShopkeeperNavigator` (`ShopkeeperStackParamList`: `ShopkeeperTabs` [`ShopkeeperOrdersPlaceholder`, `ShopkeeperBillingPlaceholder`, `ShopkeeperStorePlaceholder`], `ShopkeeperRoutePlaceholder`)
- **Typed Helper (`src/navigation/types.ts`):** `resolveInitialRoleFlow(role)` maps `null -> "AuthFlow"`, `"CUSTOMER" -> "CustomerFlow"`, and `"SHOPKEEPER" -> "ShopkeeperFlow"`.

---

## Setup & Run Commands

From `mobile/` (with `Node.js v26.15.0`, `ANDROID_HOME`, and Android Platform Tools configured per [development-environment.md](../development-environment.md)):

> **Windows PowerShell Note:** If Windows execution policy blocks `npm.ps1` / `npx.ps1`, invoke `npm.cmd` and `npx.cmd` directly in PowerShell.

```powershell
# 1. Install dependencies (if cloning fresh)
npm.cmd install

# 2. Verify TypeScript, component/navigation tests & Expo configuration
npm.cmd run typecheck
npm.cmd test
npm.cmd run check:expo

# 3. Start Expo Metro bundler
npm.cmd start

# 4. Launch on connected Android device or running AVD (e.g., Medium_Phone_API_37.0)
npm.cmd run android
```

---

---

## Reusable UI Components (Phase 23)

All components live in [src/components/](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/components) and are re-exported from `@/components` (`>= 48dp` minimum Android touch targets, accessible roles/states, zero external UI kit dependencies):

- **`AppButton`:** `primary` | `secondary` | `outline` | `danger` variants, `loading` spinner (`ActivityIndicator`), `disabled` press guard.
- **`AppTextInput`:** Optional label, required indicator (`*`), focus border state, `helperText`, `errorText`, and `editable={false}` disabled state.
- **`AppCard`:** Static or pressable (`onPress`) bordered surface card.
- **`ScreenContainer`:** Safe-area wrapper (`react-native-safe-area-context`) supporting `scrollable`, `centered`, `padded`, and `edges` options.
- **`LoadingIndicator`:** Accessible `progressbar` spinner with optional message and `fullScreen` mode.
- **`EmptyState` & `ErrorState`:** Parameterized state cards built cleanly on shared `FeedbackStateBox` with optional CTA / retry handlers.
- **`SectionHeading`:** Header (`accessibilityRole="header"`), optional subtitle, and inline touch-friendly action link.
- **`Divider`:** Horizontal (optionally labeled) or vertical divider with configurable spacing (`none` | `sm` | `md` | `lg`).
- **`StatusBadge`:** Semantic pill badge (`neutral` | `success` | `warning` | `error` | `info`) with optional status dot.

```tsx
import {
  AppButton,
  AppCard,
  AppTextInput,
  Divider,
  ScreenContainer,
  SectionHeading,
  StatusBadge,
} from "@/components";

<ScreenContainer scrollable>
  <AppCard>
    <StatusBadge label="ANDROID APP" tone="success" />
    <SectionHeading title="Account Details" subtitle="Registered mobile" />
    <Divider />
    <AppTextInput label="Mobile Number" keyboardType="phone-pad" required />
    <AppButton label="Continue" variant="primary" onPress={handleNext} />
  </AppCard>
</ScreenContainer>;
```

---

## API Integration & Backend Connectivity (Phase 24)

### Service Architecture (`mobile/src/services/`)

Zero extra HTTP dependencies are introduced—built directly on React Native / Expo's built-in `fetch` and `AbortController`:

- **`src/services/config.ts`:** Validates `EXPO_PUBLIC_API_BASE_URL` and `EXPO_PUBLIC_API_TIMEOUT_MS` (`resolveApiBaseUrl`, `resolveApiTimeoutMs`, `loadApiEnvironmentConfig`). Defaults to **`http://10.0.2.2:8000/api/v1`** (never `localhost`).
- **`src/services/tokenProvider.ts`:** Defines `TokenProvider` (`getAccessToken()`), `createNullTokenProvider()`, and `createVolatileTokenProvider()`. Persistent tokens are **never** stored in plain `AsyncStorage` (`expo-secure-store` belongs to upcoming auth phases).
- **`src/services/errors.ts`:** Normalized `ApiClientError` capturing `kind` (`HTTP_ERROR` | `NETWORK_ERROR` | `TIMEOUT_ERROR` | `INVALID_RESPONSE_ERROR` | `CONFIG_ERROR`), `statusCode`, `errorCode`, `message`, `details`, `requestId` (`X-Request-ID`), and `isUnauthorized` / `isForbidden` / `isAuthError` / `isTimeout` / `isNetworkError` helpers.
- **`src/services/apiClient.ts`:** Centralized `ApiClient` providing `requestEnvelope<T>()` (aligned with FastAPI `ApiResponse[T]`) and `requestRawJson<T>()`, Bearer token injection via `TokenProvider`, `AbortController` timeouts (`15,000 ms` default), consistent `401`/`403` `onAuthError` notification hook, and safe error/malformed-JSON handling.
- **`src/services/healthService.ts`:** Connects to FastAPI `GET /api/v1/health` (`checkApiHealth`) and `GET /api/v1/health/ready` (`checkApiReadiness`).

### Environment Variables & Android Host Connectivity

See [mobile/.env.example](./.env.example) (copy to `mobile/.env` only when overriding defaults; `.env` files are Git-ignored):

| Variable | Default | Purpose |
|---|---|---|
| `EXPO_PUBLIC_API_BASE_URL` | `http://10.0.2.2:8000/api/v1` | FastAPI v1 base URL (emulator default reaches Windows host port `8000`) |
| `EXPO_PUBLIC_API_TIMEOUT_MS` | `15000` | Request timeout window in milliseconds (`500`–`120000`) |

- **Android Emulator (`Medium_Phone_API_37.0`):** Must use **`http://10.0.2.2:8000/api/v1`** (`localhost` on Android refers to the emulator itself, not Windows).
- **Physical Android Device:** Connect your phone and Windows machine to the same Wi-Fi, set `EXPO_PUBLIC_API_BASE_URL=http://<YOUR_WINDOWS_LAN_IP>:8000/api/v1` in `mobile/.env`, and bind FastAPI with `--host 0.0.0.0`.
- **Production:** Set `EXPO_PUBLIC_API_BASE_URL=https://...` cleanly through environment config without hardcoding secrets.

### Backend Startup Commands (Local Verification)

From `backend/` with `.venv` activated:

```powershell
# For Android Emulator (Windows host reachable via 10.0.2.2:8000):
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000

# For a physical Android phone on the same Wi-Fi LAN:
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

---

## App Theme, Typography & Responsive Layout (Phase 25)

Centralized design system under [src/theme/](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/theme) consumed across all components (`@/components`), navigators (`screenOptions.ts`), and screens (`LaunchScreen`, `PlaceholderRouteScreen`):

- **Semantic Colors (`src/theme/colors.ts`):** `primary` (`#1B6B46`), `secondary` (`#155437`), `background` (`#F6F8F7`), `surface` (`#FFFFFF`), `surfaceMuted`, `text`, `textSecondary`, `textMuted`, `textDisabled`, `border`, `borderStrong`, `success`, `warning`, `error`, `info`, and `colors.status.{neutral,success,warning,error,info}`.
- **Bilingual-Safe Typography (`src/theme/typography.ts`):** Uses platform-native `sans-serif` / `sans-serif-medium` with native Android Devanagari Hindi + Latin English fallback (zero extra font dependencies) and `>= 1.3x–1.5x` line heights across `display`, `h1`, `h2`, `h3`, `subtitle`, `body`, `bodySmall`, `label`, `button`, `caption`, and `badge` so Hindi matras never clip.
- **Spacing, Radii, Shadows & Layout (`src/theme/tokens.ts`):** Consistent spacing (`none`..`xxl`), radii (`none`..`pill`), subtle Android elevations (`shadows.{none,sm,md}`), `touchTargetMinHeight: 48`, `contentMaxWidth: 520`, and viewport breakpoints (`360dp`, `600dp`).
- **Responsive Layout (`src/theme/responsive.ts`):** `getScreenSizeCategory`, `getResponsiveMetrics`, `clampFontSize`, and reactive `useResponsiveLayout()` hook wired into `ScreenContainer` alongside `SafeAreaView` and `KeyboardAvoidingView` (`behavior="height"` on Android).

---

## Customer Dashboard & Store Home Screen (Phases 26–27)

Implemented and refined the main bilingual Customer Home / Dashboard under [src/screens/CustomerDashboardScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/CustomerDashboardScreen.tsx) and connected it cleanly into `CustomerNavigator` (`CustomerHomePlaceholder` tab):

- **Safe Data Boundary & Missing-Field Formatting (`src/services/customerDashboardService.ts`):** Uses `ApiClient.requestEnvelope` against `GET /api/v1/customer/profile`, mapping tokens/responses cleanly into `"ready"`, `"unauthenticated"` (`missing_token` / `unauthorized` / `forbidden`), or `"unavailable"` (`network` / `timeout` / `server` / `invalid_response` / `config`) states without mocking customer identity or store details. `buildStoreInformationDisplay` normalizes blank/missing optional store fields (`name_hi`, `address_line`, `phone_number`, `opening_hours`, `is_active`) to explicit unavailable bilingual messages rather than fabricating defaults.
- **Customer Home Welcome & Verified Store Information:** Displays personalized customer greeting only when authenticated, full bilingual store identity (`name_en`, `name_hi`), address, contact number, opening hours, active/inactive status badge (with inactive store notice), manual refresh action, and clean `LoadingIndicator` / `EmptyState` / `ErrorState` handling with in-flight request deduplication.
- **Logical Customer Navigation Entry Points:** Organizes typed navigation cards within `CustomerNavigator` strictly for Customer features grouped into **Start Shopping** (`Browse Product Catalog`, `Shopping List / Cart`, `Wishlists & Past Lists`) and **Orders & Account** (`My Orders`, `Bills, Payments & Udhaar`), keeping Shopkeeper routes isolated.

---

## Hindi + English Language Support (Phase 28)

Centralized localization architecture supporting instant switching between English (`en`, default) and Hindi (`hi` Devanagari) without restarting the app or resetting navigation state:

- **Organized Translation Files (`src/localization/`):** Typed translation schema (`types.ts`), parity-checked English (`en.ts`) and Hindi (`hi.ts`) catalogs, `resolveTranslation`/`createTranslator` lookup with `{{param}}` interpolation and safe English/key fallback (`translator.ts`), and non-sensitive preference storage (`storage.ts`).
- **Lightweight Preference Persistence:** Installed `@react-native-async-storage/async-storage` (`2.2.0`) for UI language persistence (`smart_kirana.preferences.language`) only—never used for authentication tokens or secrets.
- **Provider, Hook & Selector:** `LanguageProvider` (`src/contexts/LanguageContext.tsx`) wraps `<RootNavigator />` in `App.tsx`, restores saved language asynchronously, exposes `useTranslation()` (`src/hooks/useTranslation.ts`), and powers the reusable accessible `LanguageSelector` component (`src/components/LanguageSelector.tsx`).
- **Translated Surface Coverage:** App branding, buttons/inputs/validation & loading/empty/error states, `AuthNavigator` / `CustomerNavigator` / `ShopkeeperNavigator` headers and tabs, `LaunchScreen`, and `CustomerDashboardScreen` + Store Information labels translate cleanly while preserving user-entered and verified store fields verbatim.

---

## Bilingual Product Catalog, Search & Category Filtering (Phases 29–30)

Implemented the customer-facing text-only bilingual catalog under [src/screens/CustomerCatalogScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/CustomerCatalogScreen.tsx) and connected it to `CustomerNavigator` (`CustomerCatalogPlaceholder` tab):

- **Safe Backend Dependency Boundary (`src/services/customerCatalogService.ts`):** Aligns strictly with `backend/app/models/catalog.py` (`Category` & `Product`), defines all 9 approved categories (`Atta, Rice & Dal`, `Oil & Ghee`, `Spices`, `Snacks & Biscuits`, `Dairy Products`, `Beverages`, `Personal Care`, `Household`, `Others`) with English/Hindi translations, enforces `store_id` isolation, and explicitly strips any price (`internal_reference_price`, `price`) or image URL fields.
- **No Invented Endpoints or Fake Products:** Because `backend/app/api/router.py` does not yet expose a customer catalog endpoint, default `loadCustomerCatalog()` immediately returns `{ status: "unavailable", reason: "api_not_implemented" }` without calling a nonexistent API URL or inventing sample products. Once a backend customer catalog route is introduced later, `loadCustomerCatalog({ client, endpointPath, expectedStoreId })` parses and groups items cleanly.
- **Local Search & Category Filtering (Phase 30):** `normalizeCatalogSearchQuery`, `matchesCatalogProductQuery`, `getLocalizedCatalogFilterOptions`, and `filterAndGroupCatalogProducts` perform purely local filtering (zero repeated API requests) across English (case-insensitive) and Hindi product names with whitespace normalization, combined with `"All Categories"` and the 9 approved categories. Includes clear-search, active-category indicator, reset-filters, empty-search state, and disabled API-pending state when catalog data is unavailable.
- **Zero-Price, Zero-Image Catalog UI:** Displays bilingual product names with missing-translation fallback (`resolveBilingualLabel`), suggested `default_unit`, availability badge (`is_available`), and `LoadingIndicator` / `EmptyState` / retryable `ErrorState` handling with in-flight request deduplication.

---

## Manual Quantity Input With Units (Phase 31)

Implemented free-form quantity and unit entry across available catalog items without introducing `+ Add` or shopping cart logic (`Phases 32–33`):

- **Validation & Per-Product Draft State (`src/utils/quantity.ts`):** Defines `APPROVED_STANDARD_UNITS` (`kg`, `gram`, `litre`, `ml`, `packet`, `piece`, `dozen`, `bottle`, `box`, `bundle`), enforces `NUMERIC(10,3)` positive decimal validation + `VARCHAR(30)` unit length validation (`validateProductQuantityDraft`), rejects empty/whitespace-only inputs, preserves customer-entered strings verbatim without silent rewriting/translation, and isolates edits per product ID (`updateProductQuantityDraft`, `getProductQuantityDraft`).
- **Reusable Quantity Component (`src/components/ProductQuantityInput.tsx`):** Provides responsive Android quantity & unit `AppTextInput` controls, accessible `>= 48dp` standard unit suggestion chips, localized English/Hindi validation & accessibility copy (`quantity.*` in `src/localization/`), out-of-stock disablement, and zero prices or images.
- **Catalog Screen Integration (`src/screens/CustomerCatalogScreen.tsx`):** Tracks isolated `quantityDrafts` per product while keeping `API PENDING` and `ErrorState` paths cleanly decoupled.

---

## + Add Product Functionality (Phase 32)

Implemented validated `+ Add` action and shared minimal shopping-list state across available catalog items without introducing full cart/edit screens (`Phases 33–34`):

- **Shopping-List State & Duplicate Guard (`src/utils/shoppingList.ts`):** `addCatalogProductToShoppingList` validates quantity and unit via Phase 31's `validateProductQuantityDraft`, rejects empty/whitespace/invalid or out-of-stock inputs, preserves `productId`, `storeId`, English & Hindi product names (`nameEn`, `nameHi`), and exact entered quantity & unit strings, prevents duplicate cart rows by updating existing entries in place (`outcome: "added" | "updated"`), and never alters unrelated items.
- **Shared Context (`src/contexts/ShoppingListContext.tsx`):** `ShoppingListProvider` wraps `<RootNavigator />` in `App.tsx`, exposes `useShoppingList()` (`src/hooks/index.ts`), and keeps shopping-list items structured for Phase 33–36 expansion.
- **Catalog `+ Add` Integration (`src/screens/CustomerCatalogScreen.tsx`):** Adds accessible `>= 48dp` localized `+ Add` / `+ जोड़ें` buttons on available catalog cards, highlights invalid fields on failed add, displays localized success/update banners & `IN LIST` / header item-count badges, and keeps `API PENDING` / out-of-stock / zero-price / zero-image constraints intact.

---

## Customer Shopping List / Cart (Phase 33)

Implemented the dedicated Shopping List / Cart screen under [src/screens/CustomerShoppingListScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/CustomerShoppingListScreen.tsx), consuming `ShoppingListContext` as the single source of truth without premature edit/remove/send controls (`Phases 34–37`):

- **Store-Isolated Selectors (`src/utils/shoppingList.ts`, `src/contexts/ShoppingListContext.tsx`):** Added `getShoppingListItemsForStore` and `countDistinctShoppingListItems` (`getStoreItems` / `getStoreItemCount`), guaranteeing store-scoped item lists and accurate distinct-product counts.
- **Navigation & Count Badges (`src/navigation/CustomerNavigator.tsx`, `src/navigation/types.ts`):** Added `CustomerShoppingList` tab to `CustomerTabsNavigator` with live numeric `tabBarBadge` and bilingual accessibility labels, linked the Customer Dashboard `"Shopping List / Cart"` card directly to `CustomerShoppingList` with item count badge, and added a direct `"View Shopping List"` button inside `CustomerCatalogScreen`.
- **Empty State & Preserved Quantities:** Displays localized product names (`resolveBilingualLabel`), original customer-entered quantity & unit strings verbatim, distinct item count, clear empty state linking back to the catalog, zero product prices/images, and a clean foundation for Phase 34 item editing and removal.

---

## Edit & Remove Shopping List Items (Phase 34)

Extended [src/screens/CustomerShoppingListScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/CustomerShoppingListScreen.tsx), `ShoppingListContext`, and `CustomerCatalogScreen` with validated editing and confirmed removal:

- **Validated Edit & Confirmed Removal Logic (`src/utils/shoppingList.ts`, `src/contexts/ShoppingListContext.tsx`):** `updateShoppingListItemQuantity` validates edits via Phase 31's `validateProductQuantityDraft` without overwriting saved values on invalid input, preserves `productId`/`storeId`/`nameEn`/`nameHi`, and enforces store isolation. `removeShoppingListItem` deletes only the targeted store-scoped item and bumps `removedRevisionByProduct` cleanly.
- **No Stale Drafts or Edit State:** `CustomerShoppingListScreen` clears `editDrafts`, `editErrorByKey`, `itemSuccessByKey`, `editingItemKey`, and `confirmingRemoveKey` upon cancel/save/removal, while `CustomerCatalogScreen` automatically clears removed items' `quantityDrafts` and `+ Add` feedback banners via `removeKeyFromRecord`.
- **Hindi/English Controls & Empty Fallback:** Uses `ProductQuantityInput`, `Save` / `Cancel` edit controls, `Remove` -> `Confirm Remove` / `Cancel` confirmation UI with `>= 48dp` touch targets, localized confirmation/validation messages (`shoppingList.editRemove.*`, `getShoppingListMutationErrorKey`), immediate navigation badge updates, and empty-list fallback when the final item is removed.

---

## Custom Product Request (Phase 35)

Added customer-facing Custom Product Request support across [src/utils/shoppingList.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/utils/shoppingList.ts), [src/components/CustomProductRequestForm.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/components/CustomProductRequestForm.tsx), [src/screens/CustomerCatalogScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/CustomerCatalogScreen.tsx), and [src/screens/CustomerShoppingListScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/CustomerShoppingListScreen.tsx):

- **Typed Custom Request Model & Validation (`src/utils/shoppingList.ts`, `src/contexts/ShoppingListContext.tsx`):** Defined `ShoppingListCustomRequestItem` (`itemType: "CUSTOM_REQUEST"`, `productId: null`, max `180`-char `customProductName`, optional `quantityValue`/`quantityText`/`unitLabel`, max `250`-char `notes`, `storeId`, `customerId`) alongside `ShoppingListCatalogItem` in the unified `ShoppingListItem` union. `validateCustomProductRequestInput` rejects empty/whitespace names, validates optional quantity/unit via Phase 31 rules whenever either field is provided, preserves customer-entered strings verbatim, and keeps store/customer isolation strict via `getShoppingListItemsForStore(..., expectedStoreId, expectedCustomerId)` without altering official catalog products.
- **Reusable Bilingual Request Form (`src/components/CustomProductRequestForm.tsx`):** Accessible form integrated into `CustomerCatalogScreen` ("Request a Product" / "उत्पाद अनुरोध करें") that stays usable even while the backend catalog endpoint is `API PENDING`, featuring required product name, optional quantity & unit with `>= 48dp` `APPROVED_STANDARD_UNITS` chips, optional notes, localized validation/confirmation feedback (`customRequest.*`), and zero prices or images.
- **Clear List Distinction (`src/screens/CustomerShoppingListScreen.tsx`):** Renders `CUSTOM REQUEST` / `कस्टम अनुरोध` badges distinct from `CATALOG` / `कैटलॉग` badges, displays preserved custom product names, optional `"Quantity not specified"` or quantity/unit rows, optional customer notes, and full Edit/Remove support (including clearing optional quantity/unit) ready for Phase 37 order submission.

---

## Save Wishlist & Previous Shopping Lists (Phase 36)

Implemented saving, persisting, inspecting, and non-destructive reuse of previous shopping lists across [src/utils/savedLists.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/utils/savedLists.ts), [src/services/savedListsStorage.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/services/savedListsStorage.ts), [src/contexts/ShoppingListContext.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/contexts/ShoppingListContext.tsx), [src/screens/CustomerShoppingListScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/CustomerShoppingListScreen.tsx), [src/screens/CustomerSavedListsScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/CustomerSavedListsScreen.tsx), and [src/screens/CustomerDashboardScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/CustomerDashboardScreen.tsx):

- **Immutable Snapshot & Non-Destructive Merge (`src/utils/savedLists.ts`):** `createSavedShoppingListSnapshot` captures all current store/customer catalog items and custom product requests with an optional customer-entered name (`MAX_SAVED_LIST_NAME_LENGTH = 100`) or deterministic localized default (`generateDefaultSavedListName`), without modifying or clearing the active shopping list. `mergeSavedListIntoShoppingList` ("Use This List") merges missing saved items into the active list while preserving existing active items, deduplicating catalog items by `(storeId, customerId, productId)` and custom requests by normalized `(storeId, customerId, customProductName)`, and preserving entered quantities, units, bilingual/custom names, and notes without sending orders to the shopkeeper.
- **Pluggable Safe Persistence (`src/services/savedListsStorage.ts`):** Defines `SavedListsRepository` and `createAsyncStorageSavedListsRepository` (`SAVED_LISTS_STORAGE_KEY = "smart_kirana.customer.saved_lists.v1"`) so future backend Wishlist API sync can replace local persistence cleanly. Rehydration (`parsePersistedSavedListsJson`, `sanitizeSavedShoppingListRecord`) strips unexpected fields, stores zero auth secrets (PINs, OTPs, tokens), and recovers safely from corrupted JSON or storage errors.
- **Dedicated Saved Lists Screen & Entry Points (`src/screens/CustomerSavedListsScreen.tsx`, `src/navigation/CustomerNavigator.tsx`):** Registered `CustomerSavedLists` stack route wired from both `CustomerDashboardScreen` (`Wishlists & Past Lists` card) and `CustomerShoppingListScreen` (`Save Shopping List` panel + `View Saved Lists`), showing saved list names, creation dates, distinct item counts, expandable item inspection distinguishing `CATALOG` vs `CUSTOM REQUEST`, empty states, `>= 48dp` controls, full Hindi/English localization (`savedLists.*`), and zero product prices or images.

---

## Send to Shopkeeper & Backend Order Integration (Phases 37–38)

Implemented the customer review, confirmation, and authenticated FastAPI order-creation integration across [src/services/orderSubmissionService.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/services/orderSubmissionService.ts) and [src/screens/CustomerShoppingListScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/CustomerShoppingListScreen.tsx):

- **Connected Endpoint (`POST /api/v1/customer/orders`):** `buildOrderSubmissionPayload` creates a typed `OrderSubmissionPayload` containing `store_id` plus store/customer-scoped `CATALOG` (`product_id`, `item_name_en`, `item_name_hi`, `requested_qty`, `requested_unit`) and `CUSTOM_REQUEST` (`product_id: null`, `custom_product_name`, `requested_qty`, `requested_unit`, `notes`) line items—omitting prices, images, and any spoofable client `customer_id` override. `submitShoppingListOrder` sends authenticated `POST` requests to `/customer/orders` (`CUSTOMER_ORDERS_ENDPOINT_PATH`) with `Authorization: Bearer ...` and per-attempt `Idempotency-Key` headers, showing success only upon verified persisted backend confirmation (`order_id`, `order_number`, matching `store_id`).
- **Review Before Sending & Duplicate-Tap Protection (`src/screens/CustomerShoppingListScreen.tsx`):** Added a `Send to Shopkeeper` action on non-empty shopping lists that opens an itemized Review & Confirmation panel showing distinct item count, `CATALOG` vs. `CUSTOM REQUEST` badges, localized names, entered quantities/units, optional notes, zero prices/images, and `Confirm & Send` / `Back to Edit List` (`>= 48dp` targets). Synchronous ref locking (`isSubmittingOrderRef`) + disabled loading state prevent duplicate requests, and both active shopping lists and saved lists remain preserved on cancellation, missing auth, or network/validation failures.

---

## Shopkeeper Order Dashboard (Phase 40)

Implemented the authenticated Shopkeeper Order Dashboard across [src/services/shopkeeperOrdersService.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/services/shopkeeperOrdersService.ts), [src/screens/ShopkeeperOrderDashboardScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/ShopkeeperOrderDashboardScreen.tsx), and [src/navigation/ShopkeeperNavigator.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/navigation/ShopkeeperNavigator.tsx):

- **Store-Scoped Order Dashboard Service (`src/services/shopkeeperOrdersService.ts`):** Connects `loadShopkeeperOrders` to `GET /api/v1/shopkeeper/orders` (`page`, `page_size`) using Bearer JWT authentication (`ShopkeeperOrderSummary` with `order_id`, `order_number`, `store_id`, `customer_display_name`, `item_count`, `created_at`), validates `store_id` isolation, deduplicates incremental pages (`mergePaginatedShopkeeperOrders`), formats cross-platform timestamps (`formatOrderTimestampLabel`), and handles `unauthenticated` / `empty` / `unavailable` states without fabricating orders.
- **Dashboard Screen & Navigation (`src/screens/ShopkeeperOrderDashboardScreen.tsx`, `src/navigation/ShopkeeperNavigator.tsx`):** Mounted on the `ShopkeeperOrdersPlaceholder` tab inside `ShopkeeperNavigator`, rendering newest-first order cards (`order_number`, customer name, formatted timestamp, item count), loading/empty/error/unauthenticated states, manual refresh with in-flight deduplication, `Load More Orders` pagination, `>= 48dp` `Open Order` navigation to `ShopkeeperRoutePlaceholder` (ready for Phase 42 Order Details), and full Hindi/English localization (`shopkeeperOrders.*`).

---

## New / Unread Order Management (Phase 41)

Extended the Shopkeeper Order Dashboard across [src/services/shopkeeperApiHelpers.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/services/shopkeeperApiHelpers.ts), [src/services/shopkeeperNotificationsService.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/services/shopkeeperNotificationsService.ts), [src/screens/ShopkeeperOrderDashboardScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/ShopkeeperOrderDashboardScreen.tsx), and [src/localization/](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/localization/types.ts) using Phase 39 `notifications` without duplicating unread state locally:

- **Notifications Service (`src/services/shopkeeperNotificationsService.ts`):** Added `loadShopkeeperNotifications` (`GET /api/v1/shopkeeper/notifications?unread_only=true`), `markShopkeeperNotificationRead` (`POST /api/v1/shopkeeper/notifications/{id}/read`), `markAllShopkeeperNotificationsRead` (`POST /api/v1/shopkeeper/notifications/read-all`), `sanitizeShopkeeperNotification`, and `indexUnreadOrderNotifications` with strict `store_id` validation and shared error/pagination helpers in `shopkeeperApiHelpers.ts`.
- **Unread Badges, Filter & Read Actions (`src/screens/ShopkeeperOrderDashboardScreen.tsx`):** Shows live header unread count badge (`{{count}} UNREAD` / `ALL READ`), highlights matching orders with `NEW / UNREAD` badges, supports `All Orders` vs. `Unread Only` filtering (`EmptyState` fallback when none are unread), and provides `>= 48dp` `AppButton` actions for per-card `Mark as Read` and header `Mark All as Read` synced strictly from backend responses (preserving unread state on API errors), localized in English and Hindi (`shopkeeperOrders.unread.*`).

---

## Order Details & Customer Information (Phase 42)

Implemented dedicated read-only Shopkeeper Order Details across [src/services/shopkeeperOrdersService.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/services/shopkeeperOrdersService.ts), [src/screens/ShopkeeperOrderDetailsScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/ShopkeeperOrderDetailsScreen.tsx), [src/screens/ShopkeeperOrderDashboardScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/ShopkeeperOrderDashboardScreen.tsx), [src/navigation/ShopkeeperNavigator.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/navigation/ShopkeeperNavigator.tsx), and [src/localization/](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/localization/types.ts):

- **Order Details Service (`src/services/shopkeeperOrdersService.ts`):** Connects `loadShopkeeperOrderDetails` to `GET /api/v1/shopkeeper/orders/{order_id}` (`buildShopkeeperOrderDetailsPath`), enforces store isolation (`expectedStoreId` check), maps `404` to `not_found`, formats positive quantities without trailing decimal zeros (`formatRequestedQuantityValue`), distinguishes `CATALOG` vs. `CUSTOM_REQUEST` (`sanitizeShopkeeperOrderItemDetail`, `sanitizeShopkeeperOrderDetail`), handles empty item lists & walk-in/missing customer safely, and strips any unexpected fields.
- **Dedicated Order Details Screen & Dashboard Wiring (`src/screens/ShopkeeperOrderDetailsScreen.tsx`, `src/navigation/ShopkeeperNavigator.tsx`):** Registered `ShopkeeperOrderDetails` inside `ShopkeeperStackParamList` and wired `ShopkeeperOrderDashboardScreen`'s `Open Order` action (`>= 48dp`) to pass `{ orderId, orderNumber, expectedStoreId }`. Displays order number, timestamp, item count, customer name & available mobile number, distinct `CATALOG` vs. `CUSTOM REQUEST` cards, requested quantity/unit (or `"Quantity not specified"`), optional notes, Hindi/English localization (`shopkeeperOrderDetails.*`), `>= 48dp` Refresh/Retry/Back buttons, loading/error/not-found/unauthenticated states, zero prices, and zero images.

---

## Shopkeeper Product Management & Live Customer Catalog (Phase 43)

Implemented shopkeeper bilingual product management and connected the customer catalog to FastAPI across [src/services/shopkeeperCatalogService.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/services/shopkeeperCatalogService.ts), [src/services/customerCatalogService.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/services/customerCatalogService.ts), [src/screens/ShopkeeperProductManagementScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/ShopkeeperProductManagementScreen.tsx), [src/screens/ShopkeeperOrderDashboardScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/ShopkeeperOrderDashboardScreen.tsx), [src/navigation/ShopkeeperNavigator.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/navigation/ShopkeeperNavigator.tsx), and [src/localization/](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/localization/types.ts):

- **Shopkeeper Catalog Service (`src/services/shopkeeperCatalogService.ts`):** Connects `loadShopkeeperProducts`, `createShopkeeperProduct`, `updateShopkeeperProduct`, and `toggleShopkeeperProductActiveState` to `/shopkeeper/products*` (`GET`, `POST`, `PATCH`, `POST .../activate`, `POST .../deactivate`) with `validateShopkeeperProductForm`, `filterShopkeeperProducts`, strict `expectedStoreId` checks, duplicate/409 handling, and zero prices or images.
- **Shopkeeper Product Management Screen & Navigation (`src/screens/ShopkeeperProductManagementScreen.tsx`, `src/navigation/ShopkeeperNavigator.tsx`):** Registered `ShopkeeperProducts` inside `ShopkeeperStackParamList` (accessible via `>= 48dp` `Manage Products` actions on both `ShopkeeperOrderDashboardScreen` and `ShopkeeperStoreTabPlaceholder`). Supports English/Hindi UI (`shopkeeperProducts.*`), search, 9 approved Q-07 category chips (`>= 48dp`), active/inactive status filtering, Add/Edit bilingual product forms with `APPROVED_STANDARD_UNITS` suggestion chips, duplicate-tap/save locking, server-confirmed activate/deactivate controls, pagination, and loading/empty/unauthenticated/error states.
- **Connected Customer Catalog (`src/services/customerCatalogService.ts`):** Switched `loadCustomerCatalog` from the pre-backend `api_not_implemented` fallback to authenticated `GET /api/v1/customer/catalog` with Bearer JWT, store isolation checks, and price/image sanitization (`sanitizeCatalogProduct`), powering `CustomerCatalogScreen` with live store data.

---

## Add, Edit & Manage Product Prices (Phase 44)

Integrated shopkeeper-only reference price management into [src/services/shopkeeperCatalogService.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/services/shopkeeperCatalogService.ts), [src/screens/ShopkeeperProductManagementScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/ShopkeeperProductManagementScreen.tsx), and [src/localization/](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/localization/types.ts):

- **Price Service & Validation (`src/services/shopkeeperCatalogService.ts`):** Added `formatMonetaryPriceValue`, `validateProductPriceInput`, and `updateShopkeeperProductPrice` (`PATCH /api/v1/shopkeeper/products/{id}/price`), supporting optional reference prices in Add/Edit product payloads, rejecting negative values / `> 2` decimals / invalid text / overflow (`MAX_PRODUCT_PRICE = 9999999999.99`), and enforcing `expectedStoreId` isolation.
- **Shopkeeper-Only UI & Customer Privacy (`src/screens/ShopkeeperProductManagementScreen.tsx`):** Displays `Ref. Price: ₹{{price}} / {{unit}}` (or `Ref. Price: Not set`) on shopkeeper product cards with `>= 48dp` `Set Price` / `Edit Price`, inline decimal editor, `Save Price`, `Clear Price`, and `Cancel` buttons plus optional Reference Price input in Add/Edit product forms, localized in English and Hindi (`shopkeeperProducts.price.*`) with explicit manual-billing boundary notes. Customer catalog screens and services never display or expose product prices.

---

## Order Quantity & Availability Review (Phase 45)

Extended [src/services/shopkeeperOrdersService.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/services/shopkeeperOrdersService.ts), [src/screens/ShopkeeperOrderDetailsScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/ShopkeeperOrderDetailsScreen.tsx), and [src/localization/](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/localization/types.ts) with shopkeeper order review controls while keeping requested quantities intact and omitting billing/status features:

- **Review Service & Validation (`src/services/shopkeeperOrdersService.ts`):** Extended `ShopkeeperOrderItemDetail` (`is_available`, `fulfilled_qty`, `fulfilled_unit`) and `ShopkeeperOrderDetail` (`is_cancelled`, `has_invoice`), and added `validateOrderItemReviewInput` and `saveShopkeeperOrderItemReviews` (`PATCH /api/v1/shopkeeper/orders/{id}/review`) with store-isolation validation and conflict/error mapping.
- **Order Review Controls (`src/screens/ShopkeeperOrderDetailsScreen.tsx`):** Displays preserved customer requested quantity alongside item availability badges (`AVAILABLE` / `UNAVAILABLE`) and fulfilled quantity status (`Review Qty / Availability`), inline `Available` vs. `Mark Unavailable` toggles, decimal `Fulfilled Quantity` & `Fulfilled Unit` inputs with `APPROVED_STANDARD_UNITS` `>= 48dp` chips, validation feedback, `Save Review` / `Cancel` actions, cancelled/invoiced lock notices, and bilingual English/Hindi copy (`shopkeeperOrderDetails.review.*`).

---

## Manual Price Entry for Each Product (Phase 46)

Extended [src/services/shopkeeperOrdersService.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/services/shopkeeperOrdersService.ts), [src/screens/ShopkeeperOrderDetailsScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/ShopkeeperOrderDetailsScreen.tsx), and [src/localization/](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/localization/types.ts) with shopkeeper manual line price entry controls without auto-calculating bill totals (`Phase 47`) or creating invoices (`Phase 48`):

- **Manual Price Service & Validation (`src/services/shopkeeperOrdersService.ts`):** Extended `ShopkeeperOrderItemDetail` (`manual_line_amount`), extracted shared `_patchShopkeeperOrderDetail`, and added `buildShopkeeperOrderManualPricesPath`, `isOrderItemEligibleForManualPrice`, `countManualPriceProgress` (item count progress only), `validateManualLineAmountInput` (reusing `formatMonetaryPriceValue`), and `saveShopkeeperOrderManualPrices` (`PATCH /api/v1/shopkeeper/orders/{id}/manual-prices`).
- **Manual Price Entry Controls (`src/screens/ShopkeeperOrderDetailsScreen.tsx`):** Displays distinct `PRICE SAVED` (`₹{{amount}}`), `PRICE PENDING`, and `NOT BILLABLE` status badges alongside Phase 45 fulfilled quantities, `{{priced}} / {{eligible}} PRICED` count progress badge, inline `>= 48dp` `Enter Amount` / `Edit Amount` / `Save Amount` / `Clear Amount` / `Cancel` controls on eligible fulfilled items, helper notices on unreviewed items, validation/loading/success/error states, and bilingual English/Hindi copy (`shopkeeperOrderDetails.manualPrice.*`).

---

## Automatic Bill Total Calculation (Phase 47)

Integrated the real backend bill-summary API into [src/services/shopkeeperOrdersService.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/services/shopkeeperOrdersService.ts), [src/screens/ShopkeeperOrderDetailsScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/ShopkeeperOrderDetailsScreen.tsx), and [src/localization/](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/localization/types.ts) without premature invoice generation (`Phase 48`) or payment interfaces (`Phase 50+`):

- **Bill Summary Service (`src/services/shopkeeperOrdersService.ts`):** Added `buildShopkeeperOrderBillSummaryPath`, `formatInrCurrency`, `sanitizeShopkeeperOrderBillSummary`, and `loadShopkeeperOrderBillSummary` (`GET /api/v1/shopkeeper/orders/{id}/bill-summary`) with strict `store_id` verification and zero client-side price summation overrides.
- **Live Order Bill Summary Card (`src/screens/ShopkeeperOrderDetailsScreen.tsx`):** Displays server-calculated INR subtotal (`₹{{amount}}`), pricing completion status badge (`COMPLETE` / `INCOMPLETE_PRICES` / `PENDING_QUANTITY_REVIEW` / `NO_BILLABLE_ITEMS` / `CANCELLED`), eligible/priced/pending/unavailable counts, list of items still needing manual pricing or quantity review, loading/error/retry/refresh controls (`Recalculate Summary`), automatic recalculation after every review or manual price save/edit/clear, and complete English/Hindi translations (`shopkeeperOrderDetails.billSummary.*`).

---

## Final Invoice Generation (Phase 48)

Integrated server-backed immutable invoice generation and display into [src/services/shopkeeperOrdersService.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/services/shopkeeperOrdersService.ts), [src/screens/ShopkeeperOrderDetailsScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/ShopkeeperOrderDetailsScreen.tsx), and [src/localization/](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/localization/types.ts) without WhatsApp sharing (`Phase 49`) or customer payments/Udhaar (`Phases 50+`):

- **Invoice Service (`src/services/shopkeeperOrdersService.ts`):** Added `buildShopkeeperOrderInvoicePath`, `sanitizeShopkeeperInvoice`, `loadShopkeeperOrderInvoice` (`GET /api/v1/shopkeeper/orders/{id}/invoice`), and `generateShopkeeperOrderInvoice` (`POST /api/v1/shopkeeper/orders/{id}/invoice`) with strict `store_id` validation, `409 ORDER_ALREADY_INVOICED` / `422` rejection mapping, and snapshot item sanitization.
- **Invoice Generation & Read-Only Display (`src/screens/ShopkeeperOrderDetailsScreen.tsx`):** Shows `Generate Final Invoice` (`>= 48dp`) only when the backend bill summary confirms `is_ready_for_billing`, adds a clear confirmation step with immutable-lock warning, prevents duplicate taps with synchronous ref + loading locks, displays the issued `Final Invoice` card (`INVOICE ISSUED • READ-ONLY`, `INV-` number, date, customer, bilingual snapshot items/quantities/amounts, final `original_total` in INR, and adjustment-note notice), locks review/manual-price controls post-issuance, and supports full English and Hindi copy (`shopkeeperOrderDetails.invoice.*`).

---

## Android Verification Results (Phases 20–48)

- **TypeScript (`npm.cmd run typecheck` -> `tsc --noEmit`):** Passed with `0` errors across `src/utils/`, `src/localization/`, `src/contexts/`, `src/hooks/`, `src/theme/`, `src/components/`, `src/navigation/`, `src/screens/`, and `src/services/`.
- **Mobile Automated Tests (`npm.cmd test` -> `node --test tests/navigation.test.mjs tests/components.test.mjs tests/api.test.mjs tests/theme.test.mjs tests/customerDashboard.test.mjs tests/localization.test.mjs tests/customerCatalog.test.mjs tests/quantityInput.test.mjs tests/addProduct.test.mjs tests/shoppingListScreen.test.mjs tests/customRequest.test.mjs tests/savedLists.test.mjs tests/sendOrder.test.mjs tests/shopkeeperOrders.test.mjs tests/shopkeeperUnreadOrders.test.mjs tests/shopkeeperOrderDetails.test.mjs tests/shopkeeperOrderReview.test.mjs tests/shopkeeperOrderManualPrices.test.mjs tests/shopkeeperOrderBillSummary.test.mjs tests/shopkeeperInvoiceGeneration.test.mjs tests/shopkeeperProductManagement.test.mjs tests/shopkeeperProductPrices.test.mjs`):** **`81/81` tests passed** (`2` final invoice generation tests + `2` automatic bill total calculation tests + `2` manual order price entry tests + `2` order quantity/availability review tests + `2` product price tests + `2` shopkeeper product management tests + `3` order details tests + `3` unread order management tests + `2` shopkeeper order dashboard tests + `3` send-to-shopkeeper / Phase 38 tests + `4` saved-lists tests + `4` custom product request tests + `6` shopping-list tests + `3` `+ Add` tests + `5` quantity-input tests + `7` catalog/search/filter tests + `4` localization tests + `8` customer home/store tests + `3` theme tests + `5` API tests + `5` component tests + `4` navigation tests).
- **Expo config (`npm.cmd run check:expo` -> `expo config --type public`):** Exited `0` (`Smart Kirana`, `android`, `sdkVersion: "58.0.0"`).
- **Dependency alignment (`npx.cmd expo install --check`):** `Dependencies are up to date`.
- **Android bundle export (`npx.cmd expo export --platform android --clear`):** Bundled `924` modules cleanly into `_expo/static/js/android/index-2a881a6781d8d20873c416af2b776d11.hbc` (`2.4MB`).
- **Backend Complete Test Suite (`python -m pytest`):** **`124 passed`** across all backend test modules including `test_shopkeeper_invoice_generation.py`, `test_shopkeeper_order_bill_summary.py`, `test_shopkeeper_order_manual_prices.py`, `test_shopkeeper_order_review.py`, `test_shopkeeper_catalog_prices.py`, `test_shopkeeper_catalog.py`, `test_shopkeeper_order_details.py`, `test_shopkeeper_notifications.py`, `test_shopkeeper_orders.py`, and `test_orders.py`.

---

## Current Limitations

- **PowerShell script shim:** Restricted PowerShell execution policies block `npm.ps1`/`npx.ps1`, requiring `npm.cmd`/`npx.cmd` (or Command Prompt).
- **Standalone APK / native Gradle build:** Verified via Expo Go on the Android emulator rather than generating a signed `.apk`/`.aab` with `eas-cli` or `expo prebuild` (native Gradle artifacts remain ignored in `.gitignore`).
- **Backend wishlist endpoint dependency:** `backend/app/api/router.py` mounts `GET /api/v1/customer/catalog` (Phase 43), `POST /api/v1/customer/orders` (Phase 38), `GET/POST/PATCH /api/v1/shopkeeper/categories|products*` (Phases 43 & 44), `GET/POST/PATCH /api/v1/shopkeeper/orders*` (Phases 40, 42, & 45–48), and `/api/v1/shopkeeper/notifications*` (Phase 41) alongside auth/profile routes, while saved-lists persistence remains local (`AsyncStorage`).
- **Scope boundary:** `Phases 49+` (WhatsApp invoice sharing, payments/Udhaar, and notifications center/FCM) remain future phases.
