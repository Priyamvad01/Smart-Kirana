export { ApiClient, createApiClient } from "./apiClient";
export type {
  ApiClientConfig,
  ApiEnvelopeResult,
  ApiRawResult,
  ApiRequestOptions,
  HttpMethod,
} from "./apiClient";

export {
  DEFAULT_ANDROID_EMULATOR_API_BASE_URL,
  DEFAULT_API_TIMEOUT_MS,
  loadApiEnvironmentConfig,
  resolveApiBaseUrl,
  resolveApiTimeoutMs,
} from "./config";
export type { ApiEnvironmentConfig } from "./config";

export {
  APPROVED_CATALOG_CATEGORIES,
  CUSTOMER_CATALOG_ENDPOINT_PATH,
  filterAndGroupCatalogProducts,
  getLocalizedApprovedCategoryList,
  getLocalizedCatalogFilterOptions,
  groupCatalogProductsByCategory,
  loadCustomerCatalog,
  matchApprovedCategoryKey,
  matchesCatalogProductQuery,
  normalizeCatalogSearchQuery,
  resolveBilingualLabel,
  sanitizeCatalogCategory,
  sanitizeCatalogProduct,
} from "./customerCatalogService";
export type {
  ApprovedCategoryKey,
  ApprovedCategorySpec,
  BilingualDisplayText,
  CatalogCategory,
  CatalogCategoryFilter,
  CatalogCategoryFilterOption,
  CatalogCategorySection,
  CatalogFilterOptions,
  CatalogProduct,
  CatalogProductDisplayItem,
  CustomerCatalogLoadResult,
  CustomerCatalogUnavailableReason,
  FilteredCatalogResult,
  LoadCustomerCatalogOptions,
} from "./customerCatalogService";

export {
  buildStoreInformationDisplay,
  loadCustomerDashboardProfile,
} from "./customerDashboardService";
export type {
  CustomerDashboardLoadResult,
  CustomerDashboardProfile,
  CustomerStoreSummary,
  CustomerUnavailableKind,
  CustomerUnauthenticatedReason,
  LoadCustomerDashboardOptions,
  StoreInformationDisplay,
} from "./customerDashboardService";

export { ApiClientError } from "./errors";
export type { ApiClientErrorOptions, ApiErrorKind } from "./errors";

export { checkApiHealth, checkApiReadiness } from "./healthService";
export type { ApiV1HealthData, ApiV1ReadinessData } from "./healthService";

export {
  CUSTOMER_ORDERS_ENDPOINT_PATH,
  buildOrderSubmissionPayload,
  submitShoppingListOrder,
} from "./orderSubmissionService";
export type {
  AuthenticatedCustomerContext,
  BuildOrderPayloadOptions,
  BuildOrderPayloadResult,
  OrderSubmissionCatalogLinePayload,
  OrderSubmissionCustomRequestLinePayload,
  OrderSubmissionLinePayload,
  OrderSubmissionPayload,
  OrderSubmissionResult,
  OrderSubmissionUnavailableReason,
  SubmitShoppingListOrderOptions,
} from "./orderSubmissionService";

export {
  SAVED_LISTS_STORAGE_KEY,
  createAsyncStorageSavedListsAdapter,
  createAsyncStorageSavedListsRepository,
  createMemorySavedListsStorage,
  parsePersistedSavedListsJson,
  serializeSavedListsEnvelope,
} from "./savedListsStorage";
export type {
  SavedListsRepository,
  SavedListsStorageAdapter,
} from "./savedListsStorage";

export {
  DEFAULT_SHOPKEEPER_PRODUCTS_PAGE_SIZE,
  MAX_PRODUCT_NAME_LENGTH,
  MAX_PRODUCT_PRICE,
  MAX_PRODUCT_UNIT_LENGTH,
  SHOPKEEPER_CATEGORIES_ENDPOINT_PATH,
  SHOPKEEPER_PRODUCTS_ENDPOINT_PATH,
  buildShopkeeperProductActivatePath,
  buildShopkeeperProductDeactivatePath,
  buildShopkeeperProductPath,
  buildShopkeeperProductPricePath,
  createShopkeeperProduct,
  filterShopkeeperProducts,
  formatMonetaryPriceValue,
  loadShopkeeperProducts,
  mergePaginatedShopkeeperProducts,
  sanitizeShopkeeperProduct,
  toggleShopkeeperProductActiveState,
  updateShopkeeperProduct,
  updateShopkeeperProductPrice,
  validateProductPriceInput,
  validateShopkeeperProductForm,
} from "./shopkeeperCatalogService";
export type {
  CreateShopkeeperProductOptions,
  LoadShopkeeperProductsOptions,
  ShopkeeperPriceValidationErrorKey,
  ShopkeeperPriceValidationResult,
  ShopkeeperProductFormInput,
  ShopkeeperProductFormValidationErrorKey,
  ShopkeeperProductFormValidationResult,
  ShopkeeperProductMutationResult,
  ShopkeeperProductStatusFilter,
  ShopkeeperProductSummary,
  ShopkeeperProductsLoadResult,
  ToggleShopkeeperProductActiveOptions,
  UpdateShopkeeperProductOptions,
  UpdateShopkeeperProductPriceOptions,
} from "./shopkeeperCatalogService";

export {
  DEFAULT_SHOPKEEPER_NOTIFICATIONS_PAGE_SIZE,
  SHOPKEEPER_NOTIFICATIONS_ENDPOINT_PATH,
  SHOPKEEPER_NOTIFICATIONS_READ_ALL_PATH,
  buildMarkShopkeeperNotificationReadPath,
  indexUnreadOrderNotifications,
  loadShopkeeperNotifications,
  markAllShopkeeperNotificationsRead,
  markShopkeeperNotificationRead,
  sanitizeShopkeeperNotification,
} from "./shopkeeperNotificationsService";
export type {
  LoadShopkeeperNotificationsOptions,
  MarkAllShopkeeperNotificationsReadOptions,
  MarkAllShopkeeperNotificationsReadResult,
  MarkShopkeeperNotificationReadOptions,
  MarkShopkeeperNotificationReadResult,
  ShopkeeperNotificationSummary,
  ShopkeeperNotificationsLoadResult,
} from "./shopkeeperNotificationsService";

export {
  DEFAULT_SHOPKEEPER_ORDERS_PAGE_SIZE,
  SHOPKEEPER_ORDERS_ENDPOINT_PATH,
  buildShopkeeperOrderBillSummaryPath,
  buildShopkeeperOrderDetailsPath,
  buildShopkeeperOrderInvoicePath,
  buildShopkeeperOrderManualPricesPath,
  buildShopkeeperOrderReviewPath,
  countManualPriceProgress,
  formatInrCurrency,
  formatOrderTimestampLabel,
  formatRequestedQuantityValue,
  generateShopkeeperOrderInvoice,
  isOrderItemEligibleForManualPrice,
  loadShopkeeperOrderBillSummary,
  loadShopkeeperOrderDetails,
  loadShopkeeperOrderInvoice,
  loadShopkeeperOrders,
  mergePaginatedShopkeeperOrders,
  sanitizeShopkeeperInvoice,
  sanitizeShopkeeperOrderBillSummary,
  sanitizeShopkeeperOrderDetail,
  sanitizeShopkeeperOrderItemDetail,
  sanitizeShopkeeperOrderSummary,
  saveShopkeeperOrderItemReviews,
  saveShopkeeperOrderManualPrices,
  validateManualLineAmountInput,
  validateOrderItemReviewInput,
} from "./shopkeeperOrdersService";
export type {
  LoadShopkeeperOrderBillSummaryOptions,
  LoadShopkeeperOrderDetailsOptions,
  LoadShopkeeperOrdersOptions,
  ManualLineAmountValidationErrorKey,
  ManualLineAmountValidationResult,
  ManualPriceProgressCounts,
  OrderItemManualPriceUpdatePayload,
  OrderItemReviewUpdatePayload,
  OrderItemReviewValidationErrorKey,
  OrderItemReviewValidationResult,
  SaveShopkeeperOrderManualPricesOptions,
  SaveShopkeeperOrderReviewOptions,
  ShopkeeperBillableItemLine,
  ShopkeeperInvoice,
  ShopkeeperInvoiceItem,
  ShopkeeperOrderBillSummary,
  ShopkeeperOrderBillSummaryLoadResult,
  ShopkeeperOrderCustomerDetail,
  ShopkeeperOrderDetail,
  ShopkeeperOrderDetailLoadResult,
  ShopkeeperOrderDetailSaveResult,
  ShopkeeperOrderInvoiceGenerateResult,
  ShopkeeperOrderInvoiceLoadResult,
  ShopkeeperOrderInvoiceOptions,
  ShopkeeperOrderItemDetail,
  ShopkeeperOrderPricingStatus,
  ShopkeeperOrderSummary,
  ShopkeeperOrdersLoadResult,
  ShopkeeperOrdersUnavailableKind,
  ShopkeeperPendingPriceItem,
  ShopkeeperUnfulfilledItem,
} from "./shopkeeperOrdersService";

export { createNullTokenProvider, createVolatileTokenProvider } from "./tokenProvider";
export type { TokenProvider } from "./tokenProvider";
