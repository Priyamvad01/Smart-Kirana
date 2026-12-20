"""Pydantic request and response schemas for Phase 38 customer order creation."""

from datetime import datetime
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Annotated, Literal, Self
import uuid

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

MAX_ORDER_ITEMS = 100
MAX_REQUESTED_QUANTITY = Decimal("9999999.999")
MAX_MANUAL_LINE_AMOUNT = Decimal("9999999999.99")
UNSPECIFIED_CUSTOM_UNIT = "unspecified"


def _parse_positive_quantity(value: object) -> Decimal | None:
    """Validate NUMERIC(10,3) positive quantity values from JSON numbers or strings."""
    if value is None:
        return None
    if isinstance(value, bool):
        raise ValueError("requested_qty must be a positive number.")

    raw_str = str(value).strip() if isinstance(value, (str, int, float, Decimal)) else ""
    if not raw_str:
        raise ValueError("requested_qty cannot be empty.")

    try:
        dec = Decimal(raw_str)
    except InvalidOperation as exc:
        raise ValueError("requested_qty must be a valid decimal number.") from exc

    if not dec.is_finite() or dec <= 0:
        raise ValueError("requested_qty must be greater than zero.")
    if dec > MAX_REQUESTED_QUANTITY:
        raise ValueError("requested_qty exceeds maximum supported value.")

    normalized = dec.normalize()
    exponent = normalized.as_tuple().exponent
    if isinstance(exponent, int) and exponent < -3:
        raise ValueError("requested_qty supports at most 3 decimal places.")

    return dec.quantize(Decimal("0.001"))


def _clean_optional_text(value: object) -> object:
    if value is None:
        return None
    if isinstance(value, str):
        return value if value.strip() else None
    return value


class OrderCatalogLineRequest(BaseModel):
    """Official store catalog line item requested by the authenticated customer."""

    model_config = ConfigDict(extra="forbid")

    item_type: Literal["CATALOG"]
    product_id: uuid.UUID
    # Optional display fields accepted from client payloads, never trusted over DB Product records.
    item_name_en: str | None = Field(default=None, max_length=180)
    item_name_hi: str | None = Field(default=None, max_length=180)
    requested_qty: Decimal
    requested_unit: str = Field(min_length=1, max_length=30)

    @field_validator("requested_qty", mode="before")
    @classmethod
    def validate_requested_qty(cls, value: object) -> Decimal:
        parsed = _parse_positive_quantity(value)
        if parsed is None:
            raise ValueError("requested_qty is required for catalog products.")
        return parsed

    @field_validator("requested_unit", mode="before")
    @classmethod
    def validate_requested_unit(cls, value: object) -> object:
        if isinstance(value, str):
            trimmed = value.strip()
            if not trimmed:
                raise ValueError("requested_unit cannot be empty or whitespace.")
            return value
        return value


class OrderCustomRequestLineRequest(BaseModel):
    """Customer custom product request line item (not linked to official products)."""

    model_config = ConfigDict(extra="forbid")

    item_type: Literal["CUSTOM_REQUEST"]
    product_id: None = None
    custom_product_name: str = Field(min_length=1, max_length=180)
    requested_qty: Decimal | None = None
    requested_unit: str | None = Field(default=None, max_length=30)
    notes: str | None = Field(default=None, max_length=250)

    @field_validator("custom_product_name", mode="before")
    @classmethod
    def validate_custom_name(cls, value: object) -> object:
        if isinstance(value, str):
            if not value.strip():
                raise ValueError("custom_product_name cannot be empty or whitespace.")
            return value
        return value

    @field_validator("requested_qty", mode="before")
    @classmethod
    def validate_optional_qty(cls, value: object) -> Decimal | None:
        if isinstance(value, str) and not value.strip():
            return None
        return _parse_positive_quantity(value)

    @field_validator("requested_unit", "notes", mode="before")
    @classmethod
    def normalize_optional_fields(cls, value: object) -> object:
        return _clean_optional_text(value)

    @model_validator(mode="after")
    def validate_quantity_unit_pairing(self) -> Self:
        has_qty = self.requested_qty is not None
        has_unit = self.requested_unit is not None
        if has_qty != has_unit:
            raise ValueError(
                "Both requested_qty and requested_unit must be provided together or both omitted for custom requests."
            )
        return self


OrderSubmissionLineRequest = Annotated[
    OrderCatalogLineRequest | OrderCustomRequestLineRequest,
    Field(discriminator="item_type"),
]


class CustomerOrderCreateRequest(BaseModel):
    """Request body for POST /api/v1/customer/orders (no customer_id field allowed)."""

    model_config = ConfigDict(extra="forbid")

    store_id: uuid.UUID
    items: list[OrderSubmissionLineRequest] = Field(
        min_length=1, max_length=MAX_ORDER_ITEMS
    )


class OrderCreatedItemData(BaseModel):
    """Persisted order line item snapshot returned on order confirmation (no prices/images)."""

    item_id: uuid.UUID
    item_type: Literal["CATALOG", "CUSTOM_REQUEST"]
    product_id: uuid.UUID | None
    item_name_en: str
    item_name_hi: str | None
    requested_qty: Decimal
    requested_unit: str
    is_quantity_specified: bool
    notes: str | None


class CustomerOrderCreatedData(BaseModel):
    """Order confirmation returned after atomic PostgreSQL persistence."""

    order_id: uuid.UUID
    order_number: str
    store_id: uuid.UUID
    customer_id: uuid.UUID
    item_count: int
    items: list[OrderCreatedItemData]
    created_at: datetime


class ShopkeeperOrderSummaryData(BaseModel):
    """Essential order overview row returned on the Shopkeeper Order Dashboard."""

    order_id: uuid.UUID
    order_number: str
    store_id: uuid.UUID
    customer_display_name: str
    item_count: int = Field(ge=0)
    created_at: datetime


class ShopkeeperOrderListData(BaseModel):
    """Store-scoped paginated customer order list for the authenticated shopkeeper."""

    store_id: uuid.UUID
    orders: list[ShopkeeperOrderSummaryData]


class ShopkeeperOrderCustomerDetailData(BaseModel):
    """Relevant store-scoped customer info exposed on read-only order details."""

    customer_id: uuid.UUID | None = None
    display_name: str
    mobile_number: str | None = None
    is_walkin_cash_generic: bool = False
    is_customer_available: bool = True


class ShopkeeperOrderItemDetailData(BaseModel):
    """Individual order item detail distinguishing trusted catalog items from custom requests."""

    order_item_id: uuid.UUID
    item_type: Literal["CATALOG", "CUSTOM_REQUEST"]
    product_id: uuid.UUID | None = None
    item_name_en: str
    item_name_hi: str | None = None
    requested_qty: Decimal
    requested_unit: str
    is_quantity_specified: bool
    is_available: bool = True
    fulfilled_qty: Decimal | None = None
    fulfilled_unit: str | None = None
    manual_line_amount: Decimal | None = None
    notes: str | None = None


class ShopkeeperOrderDetailData(BaseModel):
    """Complete store-scoped order detail payload including shopkeeper review state."""

    order_id: uuid.UUID
    order_number: str
    store_id: uuid.UUID
    created_at: datetime
    is_cancelled: bool = False
    has_invoice: bool = False
    item_count: int = Field(ge=0)
    customer: ShopkeeperOrderCustomerDetailData
    items: list[ShopkeeperOrderItemDetailData]


class ShopkeeperOrderItemReviewUpdateRequest(BaseModel):
    """Shopkeeper quantity & availability review payload for one order line item."""

    model_config = ConfigDict(extra="forbid")

    order_item_id: uuid.UUID
    is_available: bool
    fulfilled_qty: Decimal | None = None
    fulfilled_unit: str | None = Field(default=None, max_length=30)

    @field_validator("fulfilled_unit", mode="before")
    @classmethod
    def normalize_fulfilled_unit(cls, value: object) -> object:
        if value is None:
            return None
        if isinstance(value, str):
            trimmed = value.strip()
            if not trimmed:
                raise ValueError("fulfilled_unit cannot be empty or whitespace.")
            return trimmed
        return value

    @field_validator("fulfilled_qty", mode="before")
    @classmethod
    def validate_fulfilled_qty(cls, value: object) -> object:
        if value is None:
            return None
        if isinstance(value, bool):
            raise ValueError("fulfilled_qty must be numeric.")
        try:
            dec = Decimal(str(value)) if not isinstance(value, Decimal) else value
        except Exception as exc:
            raise ValueError("fulfilled_qty must be a valid decimal number.") from exc
        if not dec.is_finite():
            raise ValueError("fulfilled_qty must be finite.")
        if dec < Decimal("0"):
            raise ValueError("fulfilled_qty cannot be negative.")
        if dec > MAX_REQUESTED_QUANTITY:
            raise ValueError("fulfilled_qty exceeds maximum supported quantity.")
        normalized = dec.normalize()
        exponent = normalized.as_tuple().exponent
        if isinstance(exponent, int) and exponent < -3:
            raise ValueError("fulfilled_qty supports up to 3 decimal places.")
        return dec.quantize(Decimal("0.001"))

    @model_validator(mode="after")
    def validate_review_combination(
        self,
    ) -> "ShopkeeperOrderItemReviewUpdateRequest":
        if not self.is_available:
            if self.fulfilled_qty is not None and self.fulfilled_qty > Decimal("0"):
                raise ValueError(
                    "Unavailable items cannot have a positive fulfilled_qty."
                )
            return self
        if self.fulfilled_qty is not None and self.fulfilled_qty <= Decimal("0"):
            raise ValueError(
                "Available items with fulfilled_qty must be greater than zero."
            )
        return self


class ShopkeeperOrderReviewRequest(BaseModel):
    """Atomic shopkeeper order review update request for one or more line items."""

    model_config = ConfigDict(extra="forbid")

    items: list[ShopkeeperOrderItemReviewUpdateRequest] = Field(
        min_length=1, max_length=100
    )


def _parse_optional_manual_line_amount(value: object) -> Decimal | None:
    """Validate optional NUMERIC(12,2) non-negative manual amount for a fulfilled item."""
    if value is None:
        return None
    if isinstance(value, bool):
        raise ValueError("manual_line_amount must be a valid non-negative monetary amount.")
    if isinstance(value, str):
        trimmed = value.strip()
        if not trimmed:
            raise ValueError(
                "manual_line_amount cannot be empty or whitespace; use null to clear."
            )
        try:
            dec = Decimal(trimmed)
        except InvalidOperation as exc:
            raise ValueError(
                "manual_line_amount must be a valid decimal monetary amount."
            ) from exc
    elif isinstance(value, (int, float, Decimal)):
        try:
            dec = value if isinstance(value, Decimal) else Decimal(str(value))
        except InvalidOperation as exc:
            raise ValueError(
                "manual_line_amount must be a valid decimal monetary amount."
            ) from exc
    else:
        raise ValueError("manual_line_amount must be a numeric or decimal string value.")

    if not dec.is_finite():
        raise ValueError("manual_line_amount must be a finite number.")
    if dec < Decimal("0"):
        raise ValueError("manual_line_amount cannot be negative.")
    if dec > MAX_MANUAL_LINE_AMOUNT:
        raise ValueError("manual_line_amount exceeds maximum supported amount.")

    exponent = dec.as_tuple().exponent
    if isinstance(exponent, int) and exponent < -2:
        raise ValueError("manual_line_amount supports at most 2 decimal places.")

    return dec.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


class ShopkeeperOrderItemManualPriceUpdateRequest(BaseModel):
    """Shopkeeper manual line amount update payload for one eligible order item."""

    model_config = ConfigDict(extra="forbid")

    order_item_id: uuid.UUID
    manual_line_amount: Decimal | None

    @field_validator("manual_line_amount", mode="before")
    @classmethod
    def validate_manual_line_amount(cls, value: object) -> Decimal | None:
        return _parse_optional_manual_line_amount(value)


class ShopkeeperOrderManualPricesRequest(BaseModel):
    """Atomic shopkeeper manual line price update request for one or more order items."""

    model_config = ConfigDict(extra="forbid")

    items: list[ShopkeeperOrderItemManualPriceUpdateRequest] = Field(
        min_length=1, max_length=100
    )


class ShopkeeperBillableItemLineData(BaseModel):
    """Eligible fulfilled order item included in automatic bill subtotal calculation."""

    order_item_id: uuid.UUID
    item_type: Literal["CATALOG", "CUSTOM_REQUEST"]
    item_name_en: str
    item_name_hi: str | None = None
    fulfilled_qty: Decimal
    fulfilled_unit: str
    manual_line_amount: Decimal


class ShopkeeperPendingPriceItemData(BaseModel):
    """Available, fulfilled order item still missing its shopkeeper-entered manual amount."""

    order_item_id: uuid.UUID
    item_type: Literal["CATALOG", "CUSTOM_REQUEST"]
    item_name_en: str
    item_name_hi: str | None = None
    fulfilled_qty: Decimal
    fulfilled_unit: str


class ShopkeeperUnfulfilledItemData(BaseModel):
    """Available order item whose fulfilled quantity/unit has not yet been reviewed."""

    order_item_id: uuid.UUID
    item_type: Literal["CATALOG", "CUSTOM_REQUEST"]
    item_name_en: str
    item_name_hi: str | None = None
    requested_qty: Decimal
    requested_unit: str
    is_quantity_specified: bool


class ShopkeeperOrderBillSummaryData(BaseModel):
    """Server-computed Phase 47 bill total summary from manual_line_amount (Decimal-only, no invoice created)."""

    order_id: uuid.UUID
    order_number: str
    store_id: uuid.UUID
    currency: Literal["INR"] = "INR"
    is_cancelled: bool = False
    has_invoice: bool = False
    total_item_count: int = Field(ge=0)
    eligible_item_count: int = Field(ge=0)
    priced_item_count: int = Field(ge=0)
    pending_price_item_count: int = Field(ge=0)
    unfulfilled_item_count: int = Field(ge=0)
    unavailable_item_count: int = Field(ge=0)
    is_pricing_complete: bool
    is_ready_for_billing: bool
    pricing_status: Literal[
        "COMPLETE",
        "INCOMPLETE_PRICES",
        "PENDING_QUANTITY_REVIEW",
        "NO_BILLABLE_ITEMS",
        "CANCELLED",
    ]
    subtotal: Decimal | None = None
    billable_items: list[ShopkeeperBillableItemLineData]
    missing_price_items: list[ShopkeeperPendingPriceItemData]
    unfulfilled_items: list[ShopkeeperUnfulfilledItemData]


class ShopkeeperInvoiceStoreData(BaseModel):
    """Store header and contact metadata exposed for invoice receipt rendering."""

    store_id: uuid.UUID
    name_en: str
    name_hi: str | None = None
    phone_number: str | None = None
    address_line: str | None = None
    opening_hours: str | None = None


class ShopkeeperInvoiceItemData(BaseModel):
    """Immutable invoice line-item snapshot persisted upon final invoice generation."""

    invoice_item_id: uuid.UUID
    order_item_id: uuid.UUID | None = None
    item_type: Literal["CATALOG", "CUSTOM_REQUEST", "WALKIN_ADHOC"]
    product_id: uuid.UUID | None = None
    description_en: str
    description_hi: str | None = None
    fulfilled_qty: Decimal
    unit_label: str
    line_amount: Decimal


class ShopkeeperInvoiceData(BaseModel):
    """Immutable original invoice returned by Phase 48 generation and retrieval endpoints."""

    invoice_id: uuid.UUID
    invoice_number: str
    invoice_source: Literal["APP_ORDER", "WALKIN_POS"]
    store_id: uuid.UUID
    store: ShopkeeperInvoiceStoreData | None = None
    order_id: uuid.UUID | None = None
    order_number: str | None = None
    customer: ShopkeeperOrderCustomerDetailData
    currency: Literal["INR"] = "INR"
    is_walkin_cash_generic: bool = False
    original_total: Decimal
    is_immutable: bool = True
    item_count: int = Field(ge=0)
    items: list[ShopkeeperInvoiceItemData]
    created_at: datetime


ShopkeeperAndroidShareOutcome = Literal[
    "SHARE_SHEET_OPENED",
    "CANCELLED",
    "UNAVAILABLE",
    "SHARE_FAILED",
]


class ShopkeeperInvoiceShareLogRequest(BaseModel):
    """Truthful Android native Share Sheet attempt log payload for an issued invoice."""

    model_config = ConfigDict(extra="forbid")

    channel: Literal["ANDROID_SHARE"] = "ANDROID_SHARE"
    share_outcome: ShopkeeperAndroidShareOutcome


class ShopkeeperInvoiceShareLogData(BaseModel):
    """Persisted share-attempt audit entry in whatsapp_share_logs (never assumes WhatsApp delivery)."""

    share_log_id: uuid.UUID
    store_id: uuid.UUID
    invoice_id: uuid.UUID
    channel: Literal["ANDROID_SHARE", "CLOUD_API"]
    share_outcome: str
    shared_by_user_id: uuid.UUID
    created_at: datetime
