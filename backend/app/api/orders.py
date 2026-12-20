"""Authenticated customer order creation and shopkeeper order dashboard endpoints."""

import uuid

from fastapi import APIRouter, Depends, Header, Query, Response, status
from sqlalchemy.orm import Session

from app.api.dependencies import AuthenticatedActor, require_customer, require_shopkeeper
from app.core.database import get_db
from app.schemas.common import ApiResponse
from app.schemas.orders import (
    CustomerOrderCreatedData,
    CustomerOrderCreateRequest,
    ShopkeeperInvoiceData,
    ShopkeeperInvoiceShareLogData,
    ShopkeeperInvoiceShareLogRequest,
    ShopkeeperOrderBillSummaryData,
    ShopkeeperOrderDetailData,
    ShopkeeperOrderListData,
    ShopkeeperOrderManualPricesRequest,
    ShopkeeperOrderReviewRequest,
)
from app.services.orders import (
    calculate_shopkeeper_order_bill_summary,
    create_customer_order,
    generate_shopkeeper_order_invoice,
    get_shopkeeper_order_details,
    get_shopkeeper_order_invoice,
    list_shopkeeper_orders,
    record_shopkeeper_invoice_share_attempt,
    review_shopkeeper_order_items,
    update_shopkeeper_order_manual_prices,
)
from app.utils.responses import created_response, success_response

router = APIRouter(prefix="/customer/orders", tags=["Customer Orders"])
shopkeeper_orders_router = APIRouter(
    prefix="/shopkeeper/orders", tags=["Shopkeeper Orders"]
)
shopkeeper_invoices_router = APIRouter(
    prefix="/shopkeeper/invoices", tags=["Shopkeeper Invoices"]
)


@router.post(
    "",
    response_model=ApiResponse[CustomerOrderCreatedData],
    status_code=status.HTTP_201_CREATED,
    summary="Submit a customer shopping list as a new store order",
)
def create_customer_order_endpoint(
    payload: CustomerOrderCreateRequest,
    actor: AuthenticatedActor = Depends(require_customer),
    db: Session = Depends(get_db),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> Response:
    """Validate and persist a customer's shopping list atomically as an Order + OrderItems."""
    order_data, is_replay = create_customer_order(
        db,
        actor=actor,
        payload=payload,
        idempotency_key=idempotency_key,
    )
    if is_replay:
        return success_response(
            data=order_data,
            message="Order already submitted.",
            status_code=status.HTTP_200_OK,
        )
    return created_response(
        data=order_data,
        message="Order submitted to shopkeeper successfully.",
    )


@shopkeeper_orders_router.get(
    "",
    response_model=ApiResponse[ShopkeeperOrderListData],
    status_code=status.HTTP_200_OK,
    summary="List received customer orders for the authenticated shopkeeper's store",
)
def list_shopkeeper_orders_endpoint(
    page: int = Query(default=1, ge=1, le=10000),
    page_size: int = Query(default=20, ge=1, le=100),
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Return newest-first paginated orders strictly scoped to actor.store_id."""
    data, meta = list_shopkeeper_orders(
        db,
        actor=actor,
        page=page,
        page_size=page_size,
    )
    return success_response(
        data=data,
        meta=meta,
        message="Shopkeeper orders retrieved successfully.",
    )


@shopkeeper_orders_router.get(
    "/{order_id}",
    response_model=ApiResponse[ShopkeeperOrderDetailData],
    status_code=status.HTTP_200_OK,
    summary="Retrieve complete read-only details for an order in the shopkeeper's store",
)
def get_shopkeeper_order_details_endpoint(
    order_id: uuid.UUID,
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Return store-scoped order details, items, and safe customer info (404 outside store)."""
    data = get_shopkeeper_order_details(db, actor=actor, order_id=order_id)
    return success_response(
        data=data,
        message="Shopkeeper order details retrieved successfully.",
    )


@shopkeeper_orders_router.patch(
    "/{order_id}/review",
    response_model=ApiResponse[ShopkeeperOrderDetailData],
    status_code=status.HTTP_200_OK,
    summary="Update fulfilled quantities and item availability for an order in the shopkeeper's store",
)
def review_shopkeeper_order_items_endpoint(
    order_id: uuid.UUID,
    payload: ShopkeeperOrderReviewRequest,
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Persist shopkeeper quantity/availability reviews strictly within actor.store_id."""
    data = review_shopkeeper_order_items(
        db,
        actor=actor,
        order_id=order_id,
        payload=payload,
    )
    return success_response(
        data=data,
        message="Order item review saved successfully.",
    )


@shopkeeper_orders_router.patch(
    "/{order_id}/manual-prices",
    response_model=ApiResponse[ShopkeeperOrderDetailData],
    status_code=status.HTTP_200_OK,
    summary="Enter or update shopkeeper manual line amounts for fulfilled order items",
)
def update_shopkeeper_order_manual_prices_endpoint(
    order_id: uuid.UUID,
    payload: ShopkeeperOrderManualPricesRequest,
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Persist shopkeeper manual_line_amount values strictly within actor.store_id."""
    data = update_shopkeeper_order_manual_prices(
        db,
        actor=actor,
        order_id=order_id,
        payload=payload,
    )
    return success_response(
        data=data,
        message="Order manual line prices saved successfully.",
    )


@shopkeeper_orders_router.get(
    "/{order_id}/bill-summary",
    response_model=ApiResponse[ShopkeeperOrderBillSummaryData],
    status_code=status.HTTP_200_OK,
    summary="Calculate automatic Decimal bill summary from manually entered order line amounts",
)
def get_shopkeeper_order_bill_summary_endpoint(
    order_id: uuid.UUID,
    require_complete: bool = Query(default=False),
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Return store-scoped bill summary summing manual_line_amount without creating invoices."""
    data = calculate_shopkeeper_order_bill_summary(
        db,
        actor=actor,
        order_id=order_id,
        require_complete=require_complete,
    )
    return success_response(
        data=data,
        message="Order bill summary calculated successfully.",
    )


@shopkeeper_orders_router.post(
    "/{order_id}/invoice",
    response_model=ApiResponse[ShopkeeperInvoiceData],
    status_code=status.HTTP_201_CREATED,
    summary="Generate an immutable final invoice for a reviewed and completely priced order",
)
def generate_shopkeeper_order_invoice_endpoint(
    order_id: uuid.UUID,
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Atomically issue an immutable invoice and invoice-item snapshots within actor.store_id."""
    data = generate_shopkeeper_order_invoice(
        db,
        actor=actor,
        order_id=order_id,
    )
    return created_response(
        data=data,
        message="Final invoice generated successfully.",
    )


@shopkeeper_orders_router.get(
    "/{order_id}/invoice",
    response_model=ApiResponse[ShopkeeperInvoiceData],
    status_code=status.HTTP_200_OK,
    summary="Retrieve the immutable generated invoice for an order in the shopkeeper's store",
)
def get_shopkeeper_order_invoice_endpoint(
    order_id: uuid.UUID,
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Return store-scoped immutable invoice details for an invoiced order."""
    data = get_shopkeeper_order_invoice(
        db,
        actor=actor,
        order_id=order_id,
    )
    return success_response(
        data=data,
        message="Order invoice retrieved successfully.",
    )


@shopkeeper_invoices_router.post(
    "/{invoice_id}/share-logs",
    response_model=ApiResponse[ShopkeeperInvoiceShareLogData],
    status_code=status.HTTP_201_CREATED,
    summary="Record a truthful Android share-sheet attempt log for a store-scoped invoice",
)
def create_shopkeeper_invoice_share_log_endpoint(
    invoice_id: uuid.UUID,
    payload: ShopkeeperInvoiceShareLogRequest,
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Persist an Android Share Sheet attempt record strictly within actor.store_id."""
    data = record_shopkeeper_invoice_share_attempt(
        db,
        actor=actor,
        invoice_id=invoice_id,
        payload=payload,
    )
    return created_response(
        data=data,
        message="Invoice share attempt logged successfully.",
    )
