"""Pydantic response schemas for Phase 17 Role-Based Access Control endpoints."""

from typing import Literal
import uuid

from pydantic import BaseModel


class CustomerAccessContextData(BaseModel):
    """Verified Customer RBAC scope and ownership metadata."""

    user_id: uuid.UUID
    customer_id: uuid.UUID
    store_id: uuid.UUID
    store_name_en: str
    role: Literal["CUSTOMER"] = "CUSTOMER"
    access_scope: Literal["OWN_CUSTOMER_RESOURCES"] = "OWN_CUSTOMER_RESOURCES"
    is_active: bool


class ShopkeeperAccessContextData(BaseModel):
    """Verified Shopkeeper RBAC scope and store isolation metadata."""

    user_id: uuid.UUID
    store_id: uuid.UUID
    store_name_en: str
    role: Literal["SHOPKEEPER"] = "SHOPKEEPER"
    access_scope: Literal["OWN_STORE_RESOURCES"] = "OWN_STORE_RESOURCES"
    is_active: bool


class ScopedCustomerAccessCheckData(BaseModel):
    """Minimal store-scoped customer verification returned to an authorized Shopkeeper."""

    store_id: uuid.UUID
    customer_id: uuid.UUID
    is_active: bool
    authorized: Literal[True] = True
