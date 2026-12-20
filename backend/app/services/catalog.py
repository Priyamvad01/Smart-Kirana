"""Service layer for Phase 43 Shopkeeper Product Management & Customer Catalog Read API."""

from dataclasses import dataclass
import uuid

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from app.core.exceptions import ConflictException, ForbiddenException, NotFoundException
from app.core.logging import get_logger
from app.models.catalog import Category, Product
from app.schemas.catalog import (
    CustomerCatalogCategoryData,
    CustomerCatalogData,
    CustomerCatalogProductData,
    ShopkeeperCategoryData,
    ShopkeeperCategoryListData,
    ShopkeeperProductCreateRequest,
    ShopkeeperProductData,
    ShopkeeperProductListData,
    ShopkeeperProductPriceUpdateRequest,
    ShopkeeperProductUpdateRequest,
)
from app.schemas.common import PaginationMeta
from app.services.payment_history import _escape_like
from app.services.rbac import (
    ActorIdentity,
    apply_store_scope,
    get_store_scoped_customer,
    get_store_scoped_shopkeeper_context,
)

catalog_logger = get_logger("catalog")


@dataclass(frozen=True)
class ApprovedCategorySpec:
    """Canonical Q-07 bilingual category definition."""

    name_en: str
    name_hi: str
    sort_order: int


APPROVED_CATEGORIES_Q07: tuple[ApprovedCategorySpec, ...] = (
    ApprovedCategorySpec("Atta, Rice & Dal", "आटा, चावल और दाल", 1),
    ApprovedCategorySpec("Oil & Ghee", "तेल और घी", 2),
    ApprovedCategorySpec("Spices", "मसाले", 3),
    ApprovedCategorySpec("Snacks & Biscuits", "नाश्ता और बिस्कुट", 4),
    ApprovedCategorySpec("Dairy Products", "डेयरी उत्पाद", 5),
    ApprovedCategorySpec("Beverages", "पेय पदार्थ", 6),
    ApprovedCategorySpec("Personal Care", "व्यक्तिगत देखभाल", 7),
    ApprovedCategorySpec("Household", "घरेलू सामान", 8),
    ApprovedCategorySpec("Others", "अन्य", 9),
)

APPROVED_CATEGORY_NAMES_EN: frozenset[str] = frozenset(
    spec.name_en for spec in APPROVED_CATEGORIES_Q07
)


def ensure_store_approved_categories(
    db: Session,
    *,
    store_id: uuid.UUID,
) -> list[Category]:
    """Idempotently ensure the 9 approved Q-07 categories exist for ``store_id``."""
    existing_rows = list(
        db.scalars(
            apply_store_scope(select(Category), Category, store_id=store_id).where(
                Category.name_en.in_(APPROVED_CATEGORY_NAMES_EN)
            )
        )
    )
    existing_names = {row.name_en for row in existing_rows}
    missing_values = [
        {
            "store_id": store_id,
            "name_en": spec.name_en,
            "name_hi": spec.name_hi,
            "sort_order": spec.sort_order,
            "is_system_seeded": True,
            "is_active": True,
        }
        for spec in APPROVED_CATEGORIES_Q07
        if spec.name_en not in existing_names
    ]

    if missing_values:
        stmt = (
            pg_insert(Category)
            .values(missing_values)
            .on_conflict_do_nothing(constraint="uq_categories_store_id_name_en")
        )
        db.execute(stmt)
        db.commit()

    return list(
        db.scalars(
            apply_store_scope(select(Category), Category, store_id=store_id)
            .where(Category.name_en.in_(APPROVED_CATEGORY_NAMES_EN))
            .order_by(Category.sort_order.asc(), Category.name_en.asc())
        )
    )


def _to_shopkeeper_category_data(category: Category) -> ShopkeeperCategoryData:
    return ShopkeeperCategoryData(
        id=category.id,
        store_id=category.store_id,
        name_en=category.name_en,
        name_hi=category.name_hi,
        sort_order=category.sort_order,
        is_system_seeded=category.is_system_seeded,
        is_active=category.is_active,
    )


def _to_shopkeeper_product_data(
    product: Product, category: Category
) -> ShopkeeperProductData:
    return ShopkeeperProductData(
        id=product.id,
        store_id=product.store_id,
        category_id=product.category_id,
        category_name_en=category.name_en,
        category_name_hi=category.name_hi,
        name_en=product.name_en,
        name_hi=product.name_hi,
        default_unit=product.default_unit,
        internal_reference_price=product.internal_reference_price,
        is_active=product.is_active,
        is_available=product.is_available,
        created_at=product.created_at,
        updated_at=product.updated_at,
    )


def _load_approved_store_category(
    db: Session,
    *,
    store_id: uuid.UUID,
    category_id: uuid.UUID,
) -> Category:
    """Resolve an active, approved Q-07 Category scoped strictly to ``store_id``."""
    category = db.scalar(
        apply_store_scope(select(Category), Category, store_id=store_id).where(
            Category.id == category_id,
            Category.name_en.in_(APPROVED_CATEGORY_NAMES_EN),
            Category.is_active.is_(True),
        )
    )
    if category is None:
        raise NotFoundException(
            "Selected product category was not found in this store.",
            error_code="CATEGORY_NOT_FOUND",
        )
    return category


def _ensure_unique_product_names(
    db: Session,
    *,
    store_id: uuid.UUID,
    name_en: str,
    name_hi: str,
    exclude_product_id: uuid.UUID | None = None,
) -> None:
    """Prevent duplicate bilingual product names within the same store (case-insensitive EN)."""
    duplicate_en_stmt = apply_store_scope(
        select(Product.id), Product, store_id=store_id
    ).where(func.lower(func.btrim(Product.name_en)) == name_en.lower())
    duplicate_hi_stmt = apply_store_scope(
        select(Product.id), Product, store_id=store_id
    ).where(func.btrim(Product.name_hi) == name_hi)

    if exclude_product_id is not None:
        duplicate_en_stmt = duplicate_en_stmt.where(Product.id != exclude_product_id)
        duplicate_hi_stmt = duplicate_hi_stmt.where(Product.id != exclude_product_id)

    if db.scalar(duplicate_en_stmt) is not None:
        raise ConflictException(
            "A product with this English name already exists in your store.",
            error_code="DUPLICATE_PRODUCT",
        )
    if db.scalar(duplicate_hi_stmt) is not None:
        raise ConflictException(
            "A product with this Hindi name already exists in your store.",
            error_code="DUPLICATE_PRODUCT",
        )


def list_shopkeeper_categories(
    db: Session,
    *,
    actor: ActorIdentity,
) -> ShopkeeperCategoryListData:
    """Return the store's 9 approved Q-07 bilingual categories in canonical order."""
    if actor.role != "SHOPKEEPER":
        raise ForbiddenException(
            "Shopkeeper role access is required.",
            error_code="INSUFFICIENT_ROLE",
        )
    store, _ = get_store_scoped_shopkeeper_context(db, actor=actor)
    categories = ensure_store_approved_categories(db, store_id=store.id)
    return ShopkeeperCategoryListData(
        store_id=store.id,
        categories=[_to_shopkeeper_category_data(cat) for cat in categories],
    )


def list_shopkeeper_products(
    db: Session,
    *,
    actor: ActorIdentity,
    search: str | None = None,
    category_id: uuid.UUID | None = None,
    include_inactive: bool = True,
    page: int = 1,
    page_size: int = 50,
) -> tuple[ShopkeeperProductListData, PaginationMeta]:
    """List store-scoped catalog products and approved categories for the authenticated shopkeeper."""
    if actor.role != "SHOPKEEPER":
        raise ForbiddenException(
            "Shopkeeper role access is required.",
            error_code="INSUFFICIENT_ROLE",
        )
    store, _ = get_store_scoped_shopkeeper_context(db, actor=actor)
    categories = ensure_store_approved_categories(db, store_id=store.id)

    filters = [
        Category.store_id == store.id,
        Category.name_en.in_(APPROVED_CATEGORY_NAMES_EN),
    ]
    if not include_inactive:
        filters.append(Product.is_active.is_(True))
    if category_id is not None:
        _load_approved_store_category(db, store_id=store.id, category_id=category_id)
        filters.append(Product.category_id == category_id)
    normalized_search = (search or "").strip()
    if normalized_search:
        pattern = f"%{_escape_like(normalized_search)}%"
        filters.append(
            Product.name_en.ilike(pattern, escape="\\")
            | Product.name_hi.ilike(pattern, escape="\\")
        )

    total_items = int(
        db.scalar(
            apply_store_scope(select(func.count(Product.id)), Product, store_id=store.id)
            .join(Category, Category.id == Product.category_id)
            .where(*filters)
        )
        or 0
    )
    total_pages = (total_items + page_size - 1) // page_size if total_items > 0 else 0
    offset = (page - 1) * page_size

    rows = db.execute(
        apply_store_scope(select(Product, Category), Product, store_id=store.id)
        .join(Category, Category.id == Product.category_id)
        .where(*filters)
        .order_by(Category.sort_order.asc(), Product.name_en.asc(), Product.id.asc())
        .offset(offset)
        .limit(page_size)
    ).all()

    meta = PaginationMeta(
        page=page,
        page_size=page_size,
        total_items=total_items,
        total_pages=total_pages,
        has_next=page < total_pages,
        has_previous=page > 1 and total_items > 0,
    )
    return (
        ShopkeeperProductListData(
            store_id=store.id,
            categories=[_to_shopkeeper_category_data(cat) for cat in categories],
            products=[_to_shopkeeper_product_data(prod, cat) for prod, cat in rows],
        ),
        meta,
    )


def create_shopkeeper_product(
    db: Session,
    *,
    actor: ActorIdentity,
    payload: ShopkeeperProductCreateRequest,
) -> ShopkeeperProductData:
    """Create a bilingual catalog product strictly scoped to ``actor.store_id``."""
    if actor.role != "SHOPKEEPER":
        raise ForbiddenException(
            "Shopkeeper role access is required.",
            error_code="INSUFFICIENT_ROLE",
        )
    store, _ = get_store_scoped_shopkeeper_context(db, actor=actor)
    ensure_store_approved_categories(db, store_id=store.id)

    category = _load_approved_store_category(
        db, store_id=store.id, category_id=payload.category_id
    )
    _ensure_unique_product_names(
        db,
        store_id=store.id,
        name_en=payload.name_en,
        name_hi=payload.name_hi,
    )

    product = Product(
        store_id=store.id,
        category_id=category.id,
        name_en=payload.name_en,
        name_hi=payload.name_hi,
        default_unit=payload.default_unit,
        internal_reference_price=payload.internal_reference_price,
        is_active=payload.is_active,
        is_available=True,
    )
    db.add(product)
    db.commit()
    db.refresh(product)

    catalog_logger.info(
        "Created store product product_id=%s store=%s category_id=%s",
        product.id,
        store.id,
        category.id,
    )
    return _to_shopkeeper_product_data(product, category)


def update_shopkeeper_product(
    db: Session,
    *,
    actor: ActorIdentity,
    product_id: uuid.UUID,
    payload: ShopkeeperProductUpdateRequest,
) -> ShopkeeperProductData:
    """Edit permitted product fields (`category_id`, `name_en`, `name_hi`, `default_unit`, `is_active`)."""
    if actor.role != "SHOPKEEPER":
        raise ForbiddenException(
            "Shopkeeper role access is required.",
            error_code="INSUFFICIENT_ROLE",
        )
    store, _ = get_store_scoped_shopkeeper_context(db, actor=actor)
    ensure_store_approved_categories(db, store_id=store.id)

    product = db.scalar(
        apply_store_scope(select(Product), Product, store_id=store.id)
        .where(Product.id == product_id)
        .with_for_update()
    )
    if product is None:
        raise NotFoundException(
            "Product was not found in your store.",
            error_code="PRODUCT_NOT_FOUND",
        )

    target_category_id = payload.category_id or product.category_id
    category = _load_approved_store_category(
        db, store_id=store.id, category_id=target_category_id
    )

    next_name_en = payload.name_en if payload.name_en is not None else product.name_en
    next_name_hi = payload.name_hi if payload.name_hi is not None else product.name_hi
    _ensure_unique_product_names(
        db,
        store_id=store.id,
        name_en=next_name_en,
        name_hi=next_name_hi,
        exclude_product_id=product.id,
    )

    product.category_id = category.id
    product.name_en = next_name_en
    product.name_hi = next_name_hi
    if payload.default_unit is not None:
        product.default_unit = payload.default_unit
    if "internal_reference_price" in payload.model_fields_set:
        product.internal_reference_price = payload.internal_reference_price
    if payload.is_active is not None:
        product.is_active = payload.is_active

    db.commit()
    db.refresh(product)

    catalog_logger.info(
        "Updated store product product_id=%s store=%s active=%s",
        product.id,
        store.id,
        product.is_active,
    )
    return _to_shopkeeper_product_data(product, category)


def set_shopkeeper_product_active_state(
    db: Session,
    *,
    actor: ActorIdentity,
    product_id: uuid.UUID,
    is_active: bool,
) -> ShopkeeperProductData:
    """Idempotently activate or deactivate a store-owned product."""
    return update_shopkeeper_product(
        db,
        actor=actor,
        product_id=product_id,
        payload=ShopkeeperProductUpdateRequest(is_active=is_active),
    )


def update_shopkeeper_product_price(
    db: Session,
    *,
    actor: ActorIdentity,
    product_id: uuid.UUID,
    payload: ShopkeeperProductPriceUpdateRequest,
) -> ShopkeeperProductData:
    """Set, update, or clear the shopkeeper-only internal_reference_price strictly within store."""
    return update_shopkeeper_product(
        db,
        actor=actor,
        product_id=product_id,
        payload=ShopkeeperProductUpdateRequest(
            internal_reference_price=payload.internal_reference_price
        ),
    )


def get_customer_catalog(
    db: Session,
    *,
    actor: ActorIdentity,
) -> CustomerCatalogData:
    """Return active bilingual categories and active products strictly scoped to customer's store.

    Deliberately excludes inactive items, shopkeeper prices, internal notes, and image URLs.
    """
    if actor.role != "CUSTOMER":
        raise ForbiddenException(
            "Customer role access is required.",
            error_code="INSUFFICIENT_ROLE",
        )
    customer = get_store_scoped_customer(db, actor=actor)
    categories = ensure_store_approved_categories(db, store_id=customer.store_id)
    active_categories = [cat for cat in categories if cat.is_active]

    rows = db.execute(
        apply_store_scope(select(Product, Category), Product, store_id=customer.store_id)
        .join(Category, Category.id == Product.category_id)
        .where(
            Category.store_id == customer.store_id,
            Category.name_en.in_(APPROVED_CATEGORY_NAMES_EN),
            Category.is_active.is_(True),
            Product.is_active.is_(True),
        )
        .order_by(Category.sort_order.asc(), Product.name_en.asc(), Product.id.asc())
    ).all()

    return CustomerCatalogData(
        store_id=customer.store_id,
        categories=[
            CustomerCatalogCategoryData(
                id=cat.id,
                store_id=cat.store_id,
                name_en=cat.name_en,
                name_hi=cat.name_hi,
                sort_order=cat.sort_order,
                is_system_seeded=cat.is_system_seeded,
                is_active=cat.is_active,
            )
            for cat in active_categories
        ],
        products=[
            CustomerCatalogProductData(
                id=prod.id,
                store_id=prod.store_id,
                category_id=prod.category_id,
                name_en=prod.name_en,
                name_hi=prod.name_hi,
                default_unit=prod.default_unit,
                is_available=prod.is_available,
                is_active=prod.is_active,
            )
            for prod, _cat in rows
        ],
    )
