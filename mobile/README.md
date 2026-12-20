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

## Invoice Sharing With Customer Through WhatsApp (Phase 49)

Implemented on-device PDF invoice generation and Android Share Sheet WhatsApp sharing (`ARCH-04` Option A) across [src/utils/invoicePdf.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/utils/invoicePdf.ts), [src/services/invoiceShareService.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/services/invoiceShareService.ts), [src/services/shopkeeperOrdersService.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/services/shopkeeperOrdersService.ts), [src/screens/ShopkeeperOrderDetailsScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/ShopkeeperOrderDetailsScreen.tsx), and [src/localization/](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/localization/types.ts):

- **Expo SDK 58 Dependencies (`package.json`, `app.json`):** Installed compatible `expo-print` (`~58.0.9`) and `expo-sharing` (`~58.0.24`, with `expo-sharing` config plugin in `app.json`).
- **Receipt HTML PDF & Concise Summary (`src/utils/invoicePdf.ts`):** Builds clean bilingual receipt HTML (`buildInvoicePdfHtml`, Devanagari-safe fonts, HTML escaping via `escapeInvoiceHtml`) and WhatsApp-ready bill summary text (`buildInvoiceSummaryText`) containing store name/contact/address when available, `INV-` number, invoice date, optional order number, customer name/mobile (gracefully omitting missing optional fields and generic walk-in phone numbers without inventing data), itemized EN/HI lines, fulfilled qty/units, line amounts, and INR `original_total`.
- **Android Share & Best-Effort Audit Logging (`src/services/invoiceShareService.ts`, `src/services/shopkeeperOrdersService.ts`):** Implemented `shareInvoicePdfViaAndroidSheet` (`expo-print` `printToFileAsync` -> `expo-sharing` `shareAsync` `application/pdf` chooser for WhatsApp or compatible apps), `previewInvoicePdfDocument` (`expo-print` `printAsync`), `shareInvoiceSummaryTextViaSheet` (React Native `Share.share`), and store-scoped `recordShopkeeperInvoiceShareLog` (`POST /api/v1/shopkeeper/invoices/{id}/share-logs`) recording only truthful share-sheet outcomes without claiming WhatsApp delivery or blocking sharing when offline.
- **Issued Invoice Share Controls (`src/screens/ShopkeeperOrderDetailsScreen.tsx`):** Displays the Short Bill Summary preview, **Share PDF Invoice (WhatsApp)**, **Preview / Print PDF**, and **Share Text Summary** buttons (`>= 48dp`) inside the immutable Final Invoice card with duplicate-tap refs, loading states, cancellation/unavailable/error/retry banners, and full EN/HI copy (`shopkeeperOrderDetails.invoice.share.*`).

---

## Customer Payment Interface (Phase 50)

Implemented a bilingual, decimal-safe Customer Orders/Bills list and Payment Interface workflow across [src/utils/money.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/utils/money.ts), [src/services/customerInvoicesService.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/services/customerInvoicesService.ts), [src/screens/CustomerOrdersInvoicesScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/CustomerOrdersInvoicesScreen.tsx), [src/screens/CustomerPaymentScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/CustomerPaymentScreen.tsx), [src/navigation/CustomerNavigator.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/navigation/CustomerNavigator.tsx), and [src/localization/](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/localization/types.ts):

- **Integer-Paise Monetary Math (`src/utils/money.ts`):** Validates full and custom partial payment inputs using strict `BigInt` paise parsing and subtraction (`validateCustomerPaymentAmountInput`, `parseMonetaryStringToPaise`, `formatCustomerInrCurrency`) without JS float arithmetic, rejecting `0`, negative, `NaN`, `Infinity`, scientific notation, `> 2` decimal places, and over-balance amounts.
- **Read-Only Invoice & Payment Service (`src/services/customerInvoicesService.ts`):** Connects `loadCustomerInvoices` (`GET /api/v1/customer/invoices`) and `loadCustomerInvoicePaymentInterface` (`GET /api/v1/customer/invoices/{invoice_id}/payment-interface`) with strict `store_id`/`customer_id` validation, `payment_summary_reliable` gating, and backend-configured payment-method parsing.
- **Customer Bills & Payment Screens (`src/screens/CustomerOrdersInvoicesScreen.tsx`, `src/screens/CustomerPaymentScreen.tsx`, `src/navigation/CustomerNavigator.tsx`):** Mounted the real Orders & Bills screen on the `CustomerOrdersPlaceholder` tab routing into `CustomerPayment` (`>= 48dp` targets), showing invoice number/date, store contact info, verified paid/outstanding amounts, Full vs. custom Partial amount selection, available-only payment method cards (`Cash`, configured `Direct Store UPI`, and future `Razorpay`), unavailable/unreliable/already-settled states, pre-proceed Payment Summary review, and honest verification instructions without recording fake payments (`Phases 51–53` & `65`) or exposing shopkeeper prices.

---

## Cash & Direct UPI Payment Workflows (Phase 51)

Integrated real Cash recording, Customer Direct Store UPI submission (`PENDING`), and Shopkeeper independent verification into [src/utils/money.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/utils/money.ts), [src/services/customerInvoicesService.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/services/customerInvoicesService.ts), [src/services/shopkeeperOrdersService.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/services/shopkeeperOrdersService.ts), [src/screens/CustomerPaymentScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/CustomerPaymentScreen.tsx), [src/screens/ShopkeeperOrderDetailsScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/ShopkeeperOrderDetailsScreen.tsx), and [src/localization/](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/localization/types.ts):

- **Direct UPI Launcher & Validation (`src/utils/money.ts`, `src/services/customerInvoicesService.ts`):** Added `validateUpiReferenceInput` (`6–64` chars containing `>= 1` digit), `buildDirectStoreUpiUri` (`upi://pay?...` built solely from backend-configured `store.upi_id`), and `submitCustomerDirectUpiPayment` with `Idempotency-Key` header forwarding.
- **Customer Payment Screen (`src/screens/CustomerPaymentScreen.tsx`):** Added `Open UPI App (If Installed)` via `Linking`, honest manual-transfer fallback when no UPI app is available, optional UTR entry, `Submit UPI Claim for Shopkeeper Check`, duplicate-submit locking, `PENDING` verification banner, and chronological `Invoice Payment History` without falsely marking unpaid balances as settled.
- **Shopkeeper Payment & Verification Controls (`src/services/shopkeeperOrdersService.ts`, `src/screens/ShopkeeperOrderDetailsScreen.tsx`):** Connected `loadShopkeeperInvoicePayments`, `recordShopkeeperCashPayment` (`Idempotency-Key` + `Full Remaining` shortcut + confirmation prompt), and `verifyShopkeeperUpiPayment` (`Review & Verify UPI`, `Verify Received UPI`, `Reject Claim`) inside the issued Final Invoice section, updating verified paid, pending UPI verification, and outstanding totals in both English and Hindi.

---

## Full & Partial Payment System (Phase 52)

Extended [src/services/customerInvoicesService.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/services/customerInvoicesService.ts), [src/services/shopkeeperOrdersService.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/services/shopkeeperOrdersService.ts), [src/screens/CustomerOrdersInvoicesScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/CustomerOrdersInvoicesScreen.tsx), [src/screens/CustomerPaymentScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/CustomerPaymentScreen.tsx), [src/screens/ShopkeeperOrderDetailsScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/ShopkeeperOrderDetailsScreen.tsx), and [src/localization/](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/localization/types.ts) for seamless full, partial, and multi-installment invoice settlement in English and Hindi:

- **Invoice Payment States & Pending Clarity:** Supported `UNPAID`, `PARTIALLY_PAID`, `PENDING_VERIFICATION`, and `PAID` status badges across Customer Bills, Customer Payment Screen, and Shopkeeper Order Details, displaying `pending_payment_amount` separately whenever pending UPI claims exist alongside `PARTIALLY_PAID` balances.
- **Customer Multi-Installment Payment Flow (`CustomerOrdersInvoicesScreen.tsx`, `CustomerPaymentScreen.tsx`):** Displays Original Invoice Total, Net Payable Amount, Previously Verified Paid, Pending Verification, and Remaining Balance, with BigInt integer-paise validation for Full Payment and custom Partial installments, multi-payment guidance, duplicate-submit locking, and chronological invoice history.
- **Shopkeeper Multi-Payment & Settlement Flow (`ShopkeeperOrderDetailsScreen.tsx`):** Displays Original Invoice Total alongside Net Payable Amount, verified/pending/outstanding totals, Full Remaining shortcut and custom partial Cash recording, pending UPI verification/rejection across multiple installments, and a clear `Invoice Fully Paid` settlement banner when remaining balance reaches `₹0.00`.

---

## Automatic Remaining Balance & Adjustments (Phase 53)

Extended [src/services/customerInvoicesService.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/services/customerInvoicesService.ts), [src/services/shopkeeperOrdersService.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/services/shopkeeperOrdersService.ts), [src/screens/CustomerOrdersInvoicesScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/CustomerOrdersInvoicesScreen.tsx), [src/screens/CustomerPaymentScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/CustomerPaymentScreen.tsx), [src/screens/ShopkeeperOrderDetailsScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/ShopkeeperOrderDetailsScreen.tsx), and [src/localization/](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/localization/types.ts) for real-time balance recalculation and adjustment transparency in English and Hindi:

- **Adjustment Totals & Excess Payment Alerts:** Displays `+ Debit Adjustments`, `− Credit Adjustments`, `Net Payable Amount`, `Excess Verified Payment (Credit Due)`, chronological `Invoice Adjustments` lists (`ADJ-` numbers, type badges, reasons, timestamps), and distinct `EXCESS PAID` banners across Customer and Shopkeeper views without showing negative balances or false settlement.
- **Shopkeeper Adjustment Note Form (`ShopkeeperOrderDetailsScreen.tsx`):** Added `Issue Credit / Debit Note` (`createShopkeeperInvoiceAdjustment` with `Idempotency-Key`, BigInt paise validation blocking credits `> net_payable_total`, mandatory reason, confirmation step, duplicate-tap lock, and immediate recalculation).

---

## Customer-Wise Udhaar Ledger (Phase 54)

Implemented customer and shopkeeper Udhaar ledger interfaces across [src/services/udhaarService.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/services/udhaarService.ts), [src/screens/CustomerUdhaarScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/CustomerUdhaarScreen.tsx), [src/screens/ShopkeeperUdhaarDashboardScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/ShopkeeperUdhaarDashboardScreen.tsx), [src/screens/ShopkeeperCustomerUdhaarDetailScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/ShopkeeperCustomerUdhaarDetailScreen.tsx), [src/navigation/](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/navigation/types.ts), and [src/localization/](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/localization/types.ts):

- **Store-Isolated Udhaar Service (`src/services/udhaarService.ts`):** Connects all Customer (`GET /customer/udhaar*`) and Shopkeeper (`GET /shopkeeper/udhaar*`) endpoints with strict monetary sanitization, `expectedStoreId`/`expectedCustomerId` guards, search/filter query serialization, `404` mapping, and pagination merge helpers.
- **Customer & Shopkeeper Screens:** Wired `CustomerUdhaar` from the Customer Home dashboard & Orders/Bills screen (showing total outstanding Udhaar, debits/credits/verified payments totals, reconciliation badge, excess credit / pending UPI notices, Invoices & Ledger Statement tabs, Pay Outstanding shortcut, and Load More pagination) and wired `ShopkeeperUdhaar` + `ShopkeeperCustomerUdhaarDetail` from Shopkeeper Orders, Billing, & Store navigation (search, `All Customers` vs `Outstanding Only`, registered customer exclusion notice for walk-in cash customers, and per-customer invoices/statement views) in English and Hindi.

---

## Payment History & Outstanding Balance (Phase 55)

Implemented customer and shopkeeper Payment History screens, filter controls, and extended Outstanding Balance dashboards across [src/services/paymentHistoryService.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/services/paymentHistoryService.ts), [src/services/udhaarService.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/services/udhaarService.ts), [src/screens/CustomerPaymentHistoryScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/CustomerPaymentHistoryScreen.tsx), [src/screens/ShopkeeperPaymentHistoryScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/ShopkeeperPaymentHistoryScreen.tsx), [src/screens/ShopkeeperUdhaarDashboardScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/ShopkeeperUdhaarDashboardScreen.tsx), [src/navigation/](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/navigation/types.ts), and [src/localization/](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/localization/types.ts):

- **Payment History & Summary Service (`src/services/paymentHistoryService.ts`):** Connects all Customer and Shopkeeper `/payments/history`, `/outstanding-summary`, and `/outstanding-invoices` APIs with client-side date/monetary filter validation (`validatePaymentHistoryFilters`), masked reference parsing, `expectedStoreId`/`expectedCustomerId` checks, and pagination merge helpers.
- **Bilingual History & Extended Udhaar UI:**
  - `CustomerPaymentHistoryScreen`: Outstanding Balance summary card, method (`All|Cash|UPI`), status (`All|Verified|Pending|Rejected|Failed`), invoice #, date range, and amount filters, post-payment balance tracking (pending/rejected claims explicitly labeled without reducing balance), Load More pagination, and direct Pay/View Invoice routing.
  - `ShopkeeperPaymentHistoryScreen` & extended `ShopkeeperUdhaarDashboardScreen`: Store Financial Overview (separating registered customer cash vs anonymous Walk-in Cash), customer search, date/method/status/amount filters, recorded/verified shopkeeper names, customer status filters (`All|Outstanding|Fully Paid|Pending UPI|Invoices Due`), and Load More pagination in English and Hindi.

---

## Walk-in Customer Billing Dashboard (Phase 56)

Replaced the Shopkeeper Billing tab placeholder with the dedicated bilingual Walk-in Billing Dashboard and initial bill-entry screen across [src/services/walkinBillingService.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/services/walkinBillingService.ts), [src/screens/ShopkeeperWalkinBillingDashboardScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/ShopkeeperWalkinBillingDashboardScreen.tsx), [src/screens/ShopkeeperWalkinBillEntryScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/ShopkeeperWalkinBillEntryScreen.tsx), [src/navigation/](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/navigation/ShopkeeperNavigator.tsx), and [src/localization/](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/localization/types.ts):

- **Read-Only Store Context (`src/services/walkinBillingService.ts`):** Reuses existing `GET /api/v1/shopkeeper/store` (`loadShopkeeperStoreContext`) without introducing new backend APIs, DB migrations, or premature records (`ShopkeeperWalkinBillEntryScreen` strictly creates zero customer, invoice, payment, or Udhaar records).
- **Dashboard & Approved Rules UI:** Mounts `ShopkeeperWalkinBillingDashboardScreen` on `ShopkeeperBillingPlaceholder` (with shortcuts from `ShopkeeperOrderDashboardScreen` and `ShopkeeperStoreTabPlaceholder`) featuring store active/UPI status, **Start New Walk-in Bill** -> `ShopkeeperWalkinBillEntry`, 4-step counter instructions, approved Anonymous Walk-in Cash vs. Registered Mobile Udhaar/Partial/UPI rules, shortcuts to Udhaar Ledger, Payment History, Manage Products, and Back to Orders Dashboard, and full English/Hindi localization. Phases 57–60 (customer selection, billing-time registration, quick item/quantity entry, and walk-in invoice/payment execution) remain deferred to their target phases.

---

## Walk-in Customer Selection (Phase 57)

Extended the Phase 56 Walk-in Billing workflow with existing registered customer search/selection and anonymous walk-in preservation across [src/services/walkinBillingService.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/services/walkinBillingService.ts), [src/contexts/WalkinBillingContext.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/contexts/WalkinBillingContext.tsx), [src/screens/ShopkeeperWalkinBillEntryScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/ShopkeeperWalkinBillEntryScreen.tsx), [src/screens/ShopkeeperWalkinBillingDashboardScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/ShopkeeperWalkinBillingDashboardScreen.tsx), [src/navigation/ShopkeeperNavigator.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/navigation/ShopkeeperNavigator.tsx), and [src/localization/](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/localization/types.ts):

- **Store-Isolated Search & Validation (`src/services/walkinBillingService.ts`):** Connects `GET /api/v1/shopkeeper/customers` (`searchShopkeeperCustomers`, `loadShopkeeperRegisteredCustomerDetail`) strictly in read-only mode with client validation (`validateCustomerSearchInput`), `expectedStoreId` + per-row `store_id` isolation checks, `buildRegisteredCustomerSelection`, `buildAnonymousWalkinSelection`, and pagination merge helpers.
- **Debounced POS Customer Selection & Session Preservation:** `ShopkeeperWalkinBillEntryScreen.tsx` supports `350ms` debounced mobile/name search, loading/unauthenticated/error+retry/empty/ready+pagination states, customer cards showing name, masked mobile (`mobile_number_masked`), and Udhaar due badges, Selected Customer Summary (registered mobile, masked mobile, outstanding Udhaar balance, unpaid invoice count), **Change Customer**, and **Select Anonymous Walk-in Cash** (100% immediate cash only). `WalkinBillingProvider` in `ShopkeeperNavigator.tsx` preserves the selected customer when moving between Dashboard and Bill Entry without creating any duplicate customer, invoice, payment, or Udhaar ledger rows (`Phases 58–60` deferred).

---

## Walk-in Customer Registration During Billing (Phase 58)

Extended the Walk-in Billing workflow with in-counter new customer onboarding across [src/services/walkinBillingService.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/services/walkinBillingService.ts), [src/screens/ShopkeeperWalkinCustomerRegisterScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/ShopkeeperWalkinCustomerRegisterScreen.tsx), [src/screens/ShopkeeperWalkinBillEntryScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/ShopkeeperWalkinBillEntryScreen.tsx), [src/navigation/](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/navigation/ShopkeeperNavigator.tsx), and [src/localization/](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/localization/types.ts):

- **Authenticated Registration & Duplicate Prevention (`src/services/walkinBillingService.ts`):** Connects `POST /api/v1/shopkeeper/customers/register/request-otp` and `POST /api/v1/shopkeeper/customers/register` with client name/mobile/OTP/PIN validators (`validateWalkinRegistrationName`, `normalizeAndValidateIndianMobileInput`, `validateWalkinOtpInput`, `validateWalkinPinInput`), `expectedStoreId` checks, structured OTP/duplicate failure mapping, and zero raw OTP/PIN logging.
- **Registration Form & Automatic Selection (`ShopkeeperWalkinCustomerRegisterScreen.tsx`):** Accessible via **Register New Customer** from customer search (with numeric search prefill and never auto-creating customers on empty search), supports Full Name, Mobile Number, Hindi/English preferred language selection, OTP dispatch (with optional local-dev mock hint strictly when provided by backend), OTP + PIN + Confirm PIN verification, duplicate-account redirect back to Phase 57 Customer Search without modifying existing accounts, and immediate automatic customer selection in `WalkinBillingContext` upon `201 Created` without creating any invoice, payment, or Udhaar entry (`Phases 59–60` deferred).

---

## Walk-in Quick Product & Quantity Entry (Phase 59)

Built the bilingual counter item-entry workflow reusing `loadShopkeeperProducts` (`GET /api/v1/shopkeeper/products?include_inactive=false`) across [src/utils/walkinBillItems.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/utils/walkinBillItems.ts), [src/contexts/WalkinBillingContext.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/contexts/WalkinBillingContext.tsx), [src/screens/ShopkeeperWalkinQuickEntryScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/ShopkeeperWalkinQuickEntryScreen.tsx), [src/screens/ShopkeeperWalkinBillEntryScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/ShopkeeperWalkinBillEntryScreen.tsx), [src/screens/ShopkeeperWalkinBillingDashboardScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/ShopkeeperWalkinBillingDashboardScreen.tsx), [src/navigation/](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/navigation/ShopkeeperNavigator.tsx), and [src/localization/](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/localization/types.ts):

- **Catalog Search, Categories & Free-form Quantity (`src/utils/walkinBillItems.ts`):** Supports EN/HI product search and Q-07 category chips strictly over active store products (`is_active === true`, zero inactive or foreign-store rows, zero images, and zero reference-price display/multiplication), free-form manual quantities (`validateWalkinQuantityText`: e.g. `5 kg`, `2 litre`, `500 gram`, `half dozen`, whitespace trimmed, rejecting empty/zero/negative/>50-char entries), Q-07 standard unit helper chips (`applyStandardUnitToQuantityText`), in-place duplicate updates, distinguishable custom counter items (`productId: null` without touching official catalog), inline quantity editing/removal, and confirmed clear-all.
- **Session State Preservation (`WalkinBillingContext.tsx`):** Maintains `billItems` alongside `selectedCustomer` across Walk-in Billing screens, explicitly preserving `billItems` when switching or clearing customers without creating any invoice, payment, or Udhaar entries (`Phase 60` deferred).

---

## Walk-in Invoice & Payment Processing (Phase 60)

Completed Part 10 Walk-in Customer Billing with manual line pricing, immutable POS invoice generation, payment processing, and Phase 49 PDF/WhatsApp sharing across [src/utils/walkinBillReview.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/utils/walkinBillReview.ts), [src/services/walkinPosService.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/services/walkinPosService.ts), [src/contexts/WalkinBillingContext.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/contexts/WalkinBillingContext.tsx), [src/screens/ShopkeeperWalkinBillReviewScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/ShopkeeperWalkinBillReviewScreen.tsx), [src/screens/ShopkeeperWalkinQuickEntryScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/ShopkeeperWalkinQuickEntryScreen.tsx), [src/screens/ShopkeeperWalkinBillEntryScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/ShopkeeperWalkinBillEntryScreen.tsx), [src/navigation/](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/navigation/ShopkeeperNavigator.tsx), and [src/localization/](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/localization/types.ts):

- **Manual Line Amounts & Paise Calculation (`src/utils/walkinBillReview.ts`):** Converts free-form quantities via `parseWalkinQuantityForInvoice`, validates per-item manual `line_amount` drafts strictly in `BigInt` paise (never multiplying stored reference prices), computes live bill totals cleanly without JS floating-point drift, builds `upi://pay?...` URIs via `buildWalkinUpiUri`, and enforces Anonymous Walk-in Cash-only vs. Registered Cash/Direct UPI/Udhaar selection rules prior to submission.
- **Invoice Generation, Payment Processing & Sharing (`ShopkeeperWalkinBillReviewScreen.tsx`, `src/services/walkinPosService.ts`):** Submits idempotent `POST /api/v1/shopkeeper/walkin/invoices` payloads (`expectedStoreId`-guarded), locks anonymous walk-in customers to 100% immediate Cash settlement, lets registered customers settle with full/partial Cash, `PENDING` Direct UPI claim (verified/rejected via existing `verifyShopkeeperUpiPayment` with UTR entry), or Udhaar balance credit, collects subsequent Cash/UPI installments, reuses Phase 49 `shareInvoicePdfViaAndroidSheet`, `previewInvoicePdfDocument`, and `shareInvoiceSummaryTextViaSheet` for Android PDF/WhatsApp bill sharing, and resets session cleanly on **Start New Walk-in Bill**.

---

## Firebase Cloud Messaging (FCM) Integration (Phase 61)

Integrated Expo SDK 58 Android FCM notifications (`expo-notifications ~58.1.12`) across [app.json](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/app.json), [app.config.js](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/app.config.js), [src/utils/fcmNotifications.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/utils/fcmNotifications.ts), [src/services/fcmNotificationService.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/services/fcmNotificationService.ts), [src/components/NotificationPermissionBanner.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/components/NotificationPermissionBanner.tsx), [src/navigation/RootNavigator.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/navigation/RootNavigator.tsx), `CustomerDashboardScreen.tsx`, `ShopkeeperOrderDashboardScreen.tsx`, and [src/localization/](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/localization/types.ts) (see [FIREBASE_SETUP.md](../FIREBASE_SETUP.md)):

- **Expo Configuration & Credentials Protection:** Configures `"expo-notifications"` in `app.json` while `app.config.js` attaches `android.googleServicesFile = "./google-services.json"` (`com.smartkirana.app`) only when `mobile/google-services.json` is present locally, keeping secrets out of Git and local development usable without production Firebase credentials. Note: live Android FCM delivery requires an Android Development Build (`eas build` / `npx expo run:android`) rather than Expo Go.
- **Token Management, Permissions & Safe Navigation:** Requests Android notification permissions strictly from authenticated dashboards (`NotificationPermissionBanner` without nagging users who deny permissions, plus **Open Android Settings** guidance when OS-blocked), obtains native FCM tokens via `getDevicePushTokenAsync()`, avoids duplicate registrations, handles rotation & logout deactivation (`POST /api/v1/notifications/device-tokens*`), renders a bilingual foreground toast, and validates `store_id` & user role before navigating taps (`NEW_ORDER` -> `ShopkeeperOrderDetails`, `INVOICE_GENERATED` -> `CustomerPayment`, `PAYMENT_RECORDED` -> `CustomerPaymentHistory`) with safe fallback routes if a referenced ID is unavailable.

---

## In-App Notification Center & Unread Badge (Phase 62)

Built the bilingual Customer and Shopkeeper In-App Notification Centers and synchronized unread badge system across [src/utils/notificationCenter.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/utils/notificationCenter.ts), [src/services/notificationsCenterService.ts](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/services/notificationsCenterService.ts), [src/contexts/NotificationCenterContext.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/contexts/NotificationCenterContext.tsx), [src/components/UnreadNotificationBadge.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/components/UnreadNotificationBadge.tsx), [src/components/NotificationCenterView.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/components/NotificationCenterView.tsx), [src/screens/CustomerNotificationCenterScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/CustomerNotificationCenterScreen.tsx), [src/screens/ShopkeeperNotificationCenterScreen.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/screens/ShopkeeperNotificationCenterScreen.tsx), [src/navigation/](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/navigation/RootNavigator.tsx), `CustomerDashboardScreen.tsx`, `ShopkeeperOrderDashboardScreen.tsx`, [App.tsx](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/App.tsx), and [src/localization/](file:///c:/Users/priyam/Desktop/Smart-Kirana/mobile/src/localization/types.ts):

- **Shared Unread Count & Badge UI (`NotificationCenterContext.tsx`, `UnreadNotificationBadge.tsx`):** Hides the count pill cleanly at `0`, renders exact counts `1–99` and caps overflow as `99+`, syncs unread totals across `CustomerDashboardScreen`, `ShopkeeperOrderDashboardScreen`, and both Notification Center screens, refreshes unread counts on foreground FCM delivery (`RootNavigator.tsx`) without inserting duplicate local notification rows, and resets cleanly when returning to Launch/Auth.
- **Role-Isolated Feeds, Filters & Safe Navigation (`NotificationCenterView.tsx`, `notificationsCenterService.ts`):** Connects `/customer/notifications*` and `/shopkeeper/notifications*` with strict `expectedStoreId` validation, `ALL`/`UNREAD`/`READ` filter chips, distinct unread/read visual cards, paginated `Load More` deduplication, per-card double-tap mark-read protection, bulk `Mark All Read`, loading/empty/unread-empty/error+retry states, EN/HI notification copy (`title_en`/`title_hi`, `body_en`/`body_hi`), and safe tap routing into order/payment/history targets with fallback overviews on missing references.

---

## Android Verification Results (Phases 20–70)

- **TypeScript (`npm.cmd run typecheck` -> `tsc --noEmit`):** Passed with `0` errors across `src/utils/`, `src/localization/`, `src/contexts/`, `src/hooks/`, `src/theme/`, `src/components/`, `src/navigation/`, `src/screens/`, and `src/services/`.
- **Mobile Automated Tests (`npm.cmd test`):** **`137/137` tests passed** (`0` failed, `0` skipped, `31.43s`) across `38` test suites.
- **Expo config (`npm.cmd run check:expo` -> `expo config --type public`):** Exited `0` (`Smart Kirana`, `android`, `com.smartkirana.app`, `sdkVersion: "58.0.0"`, `plugins: ["expo-sharing", "expo-notifications"]`).
- **Dependency alignment (`npx.cmd expo install --check expo-print expo-sharing expo-notifications`):** `Dependencies are up to date`.
- **EAS Release Build Config:** Added [eas.json](./eas.json) defining `development`, `preview`, `production` (APK), and `production-aab` build profiles for `com.smartkirana.app` (no secrets embedded).
- **Android bundle export (Phase 69):** Bundled `1028` modules cleanly into `_expo/static/js/android/index-647cec71c9f503c483fd6ded7837485b.hbc` (`3.2MB`, temp output removed).
- **Backend Complete Regression Suite (Phase 70):** **`178 passed in 210.71s (0:03:30)`** (`0` failed, `0` skipped, `0` warnings; `alembic check` clean at `a94c2f3e8d10`).

---

## Current Limitations

- **PowerShell script shim:** Restricted PowerShell execution policies block `npm.ps1`/`npx.ps1`, requiring `npm.cmd`/`npx.cmd` (or Command Prompt).
- **Live Firebase push delivery / Development Build:** Real FCM push notifications require adding local Firebase `google-services.json` + service-account credentials and building a custom Android Development Build (Expo Go does not support remote Android FCM on SDK 58); local development runs safely with the explicit backend Mock provider.
- **Standalone APK / native Gradle build:** Verified via Expo bundle export and Expo Go compatibility checks rather than generating a signed `.apk`/`.aab` with `eas-cli` or `expo prebuild` (native Gradle artifacts remain ignored in `.gitignore`).
- **Backend endpoint surface:** `backend/app/api/router.py` mounts `/api/v1/notifications*` (device tokens & unified notification center in Phases 61–62), `GET /api/v1/customer/catalog` (Phase 43), `POST /api/v1/customer/orders` (Phase 38), `GET /api/v1/customer/invoices*`, `POST /api/v1/customer/invoices/{invoice_id}/payments/upi-intent`, `GET /api/v1/customer/payments/history`, `GET /api/v1/customer/outstanding-summary`, & `/api/v1/customer/notifications*` (Phases 50–55, 62), `GET /api/v1/customer/udhaar*` (Phase 54), `GET /api/v1/shopkeeper/store` (Phase 19), `GET/POST /api/v1/shopkeeper/customers*` (Phases 57–58), `GET/POST/PATCH /api/v1/shopkeeper/categories|products*` (Phases 43 & 44), `GET/POST/PATCH /api/v1/shopkeeper/orders*` (Phases 40, 42, & 45–48), `POST/GET /api/v1/shopkeeper/walkin/invoices*` (Phase 60), `POST /api/v1/shopkeeper/invoices/{invoice_id}/share-logs` (Phase 49), `GET/POST /api/v1/shopkeeper/invoices/{invoice_id}/payments*`, `POST /api/v1/shopkeeper/invoices/{invoice_id}/adjustments`, `POST /api/v1/shopkeeper/payments/{payment_id}/verify-upi`, `GET /api/v1/shopkeeper/payments/history`, `GET /api/v1/shopkeeper/customers/{customer_id}/payments/history`, `GET /api/v1/shopkeeper/outstanding-summary`, & `GET /api/v1/shopkeeper/outstanding-invoices` (Phases 51–55), `GET /api/v1/shopkeeper/udhaar*` (Phases 54–55), and `/api/v1/shopkeeper/notifications*` (Phases 41 & 62) alongside auth/profile routes, while saved-lists persistence remains local (`AsyncStorage`).
- **Release APK & Deployment Status:** All 70 roadmap phases are complete in code/config/docs. Standalone signed `.apk` compilation, release keystore creation, cloud HTTPS backend hosting, live external credentials (FCM, Meta WhatsApp, SMS OTP, Razorpay), live `AuthNavigator` Login/Registration UI screens, and physical-device pilot testing remain pending owner action — see [DEPLOYMENT.md](../DEPLOYMENT.md).
