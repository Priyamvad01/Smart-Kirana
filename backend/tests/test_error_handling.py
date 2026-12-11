"""Tests for common API responses, custom exceptions, validation, DB errors, and redaction."""

import logging
from types import SimpleNamespace
import uuid

from fastapi import HTTPException, status
from fastapi.testclient import TestClient
from pydantic import BaseModel, Field
import pytest
from sqlalchemy.exc import IntegrityError

from app.core.exceptions import (
    AppException,
    BadRequestException,
    BusinessRuleException,
    ConflictException,
    ForbiddenException,
    NotFoundException,
    RateLimitException,
    UnauthorizedException,
)
from app.main import create_app
from app.schemas import ApiResponse, PaginationMeta
from app.utils import created_response, empty_response, error_json_response, success_response


class _ItemPayload(BaseModel):
    name: str
    qty: int = Field(gt=0)


class _NestedPayload(BaseModel):
    pin: str = Field(min_length=4, max_length=6)
    items: list[_ItemPayload]


def _build_test_app_with_routes():
    """Attach isolated dummy routes onto create_app() to test handlers end-to-end."""
    app = create_app()

    @app.get("/_test/ok")
    def route_ok():
        meta = PaginationMeta(
            page=1,
            page_size=20,
            total_items=1,
            total_pages=1,
            has_next=False,
            has_previous=False,
        )
        return success_response(
            data={"item_id": uuid.UUID("019535d9-3df7-79fb-b466-fa907fa17f9e")},
            message="Fetched successfully.",
            meta=meta,
        )

    @app.post("/_test/created")
    def route_created():
        return created_response(data={"id": 42}, message="Created item.")

    @app.delete("/_test/empty-204")
    def route_empty_204():
        return empty_response()

    @app.post("/_test/empty-200")
    def route_empty_200():
        return empty_response(status_code=status.HTTP_200_OK, message="Cleared.")

    @app.get("/_test/no-body-error")
    def route_no_body_error():
        return error_json_response(
            status_code=status.HTTP_204_NO_CONTENT,
            error_code="SHOULD_NOT_EMIT",
            message="ignored",
        )

    @app.get("/_test/app-exc/{kind}")
    def route_app_exc(kind: str):
        mapping = {
            "bad": BadRequestException("Bad query parameter."),
            "unauth": UnauthorizedException("Missing bearer token."),
            "forbidden": ForbiddenException("Shopkeeper role required."),
            "notfound": NotFoundException("Order was not found."),
            "conflict": ConflictException("Mobile number already registered."),
            "rule": BusinessRuleException("Walk-in cash orders must be paid 100% in cash."),
            "ratelimit": RateLimitException("Slow down.", retry_after=45),
            "internal": AppException(
                "Service unavailable.",
                status_code=500,
                error_code="STORAGE_ERROR",
                internal_detail="Credential leaked postgresql+psycopg://u:TOP_SECRET_99@host/db",
            ),
        }
        raise mapping[kind]

    @app.get("/_test/http-exc/{code}")
    def route_http_exc(code: int):
        if code == 500:
            raise HTTPException(
                status_code=500,
                detail="Secret DSN postgresql+psycopg://postgres:MY_DB_PW_55@host/db",
            )
        if code == 204:
            raise HTTPException(status_code=204)
        raise HTTPException(status_code=code, detail="Custom HTTP detail.")

    @app.post("/_test/validate")
    def route_validate(payload: _NestedPayload):
        return ApiResponse(data=payload.model_dump())

    @app.get("/_test/integrity/{sqlstate}")
    def route_integrity(sqlstate: str):
        orig = SimpleNamespace(sqlstate=sqlstate)
        raise IntegrityError(
            "INSERT INTO users (mobile_number, pin_hash) VALUES ('9999999999', 'SENSITIVE_HASH')",
            {"mobile": "9999999999"},
            orig,  # type: ignore[arg-type]
        )

    @app.get("/_test/unhandled")
    def route_unhandled():
        raise RuntimeError(
            "Crash with DSN postgresql+psycopg://postgres:SUPER_SECRET_PW_77@127.0.0.1:5432/db"
        )

    return app


def test_success_created_and_empty_responses() -> None:
    """Verify standard 200, 201, 204 (body-free), and empty 200 response structures."""
    client = TestClient(_build_test_app_with_routes())

    res_ok = client.get("/_test/ok")
    assert res_ok.status_code == 200
    assert res_ok.json() == {
        "success": True,
        "message": "Fetched successfully.",
        "data": {"item_id": "019535d9-3df7-79fb-b466-fa907fa17f9e"},
        "error": None,
        "meta": {
            "page": 1,
            "page_size": 20,
            "total_items": 1,
            "total_pages": 1,
            "has_next": False,
            "has_previous": False,
        },
    }

    res_created = client.post("/_test/created")
    assert res_created.status_code == 201
    assert res_created.json() == {
        "success": True,
        "message": "Created item.",
        "data": {"id": 42},
        "error": None,
        "meta": None,
    }

    res_204 = client.delete("/_test/empty-204")
    assert res_204.status_code == 204
    assert res_204.content == b""

    res_empty_err = client.get("/_test/no-body-error")
    assert res_empty_err.status_code == 204
    assert res_empty_err.content == b""

    res_200_empty = client.post("/_test/empty-200")
    assert res_200_empty.status_code == 200
    assert res_200_empty.json() == {
        "success": True,
        "message": "Cleared.",
        "data": None,
        "error": None,
        "meta": None,
    }


@pytest.mark.parametrize(
    ("kind", "expected_status", "expected_code", "expected_header"),
    [
        ("bad", 400, "BAD_REQUEST", None),
        ("unauth", 401, "UNAUTHORIZED", ("www-authenticate", "Bearer")),
        ("forbidden", 403, "FORBIDDEN", None),
        ("notfound", 404, "NOT_FOUND", None),
        ("conflict", 409, "CONFLICT", None),
        ("rule", 422, "BUSINESS_RULE_VIOLATION", None),
        ("ratelimit", 429, "RATE_LIMITED", ("retry-after", "45")),
    ],
)
def test_custom_application_exceptions(
    kind: str,
    expected_status: int,
    expected_code: str,
    expected_header: tuple[str, str] | None,
) -> None:
    """Verify all custom AppException subclasses map cleanly to status codes and envelopes."""
    client = TestClient(_build_test_app_with_routes())
    res = client.get(f"/_test/app-exc/{kind}")
    assert res.status_code == expected_status
    body = res.json()
    assert body["success"] is False
    assert body["data"] is None
    assert body["error"]["code"] == expected_code
    assert body["meta"] is None
    if expected_header is not None:
        header_name, header_val = expected_header
        assert res.headers[header_name] == header_val


def test_http_exception_and_built_in_routing_errors(caplog: pytest.LogCaptureFixture) -> None:
    """Verify explicit HTTPException, 404/405 routing errors, 204 no-body, and 500 hiding."""
    client = TestClient(_build_test_app_with_routes())

    res_403 = client.get("/_test/http-exc/403")
    assert res_403.status_code == 403
    assert res_403.json()["error"]["code"] == "FORBIDDEN"
    assert res_403.json()["message"] == "Custom HTTP detail."

    res_missing = client.get("/does-not-exist")
    assert res_missing.status_code == 404
    assert res_missing.json()["error"]["code"] == "NOT_FOUND"

    res_method = client.post("/health")
    assert res_method.status_code == 405
    assert res_method.json()["error"]["code"] == "METHOD_NOT_ALLOWED"

    res_204 = client.get("/_test/http-exc/204")
    assert res_204.status_code == 204
    assert res_204.content == b""

    caplog.clear()
    with caplog.at_level(logging.ERROR, logger="smart_kirana.errors"):
        res_500 = client.get("/_test/http-exc/500")
    assert res_500.status_code == 500
    assert res_500.json()["message"] == "Internal server error."
    assert "MY_DB_PW_55" not in res_500.text
    error_records = [r for r in caplog.records if r.name == "smart_kirana.errors"]
    assert len(error_records) == 1
    assert "MY_DB_PW_55" not in error_records[0].getMessage()


def test_request_validation_and_malformed_json_omit_submitted_secrets() -> None:
    """Verify field-level validation errors and malformed JSON never echo submitted values."""
    client = TestClient(_build_test_app_with_routes())

    # Invalid PIN length and invalid quantity; sensitive submitted PIN must never echo back
    res_invalid = client.post(
        "/_test/validate",
        json={"pin": "12", "items": [{"name": "Atta", "qty": -3}]},
    )
    assert res_invalid.status_code == 422
    body = res_invalid.json()
    assert body["success"] is False
    assert body["message"] == "Request validation failed."
    assert body["error"]["code"] == "VALIDATION_ERROR"
    fields = {item["field"] for item in body["error"]["details"]}
    assert fields == {"pin", "items.0.qty"}
    assert '"12"' not in res_invalid.text
    assert "-3" not in res_invalid.text

    # Malformed JSON body must be safely handled without leaking raw payload text
    res_malformed = client.post(
        "/_test/validate",
        content='{"pin": "SECRET_PIN_999"',
        headers={"Content-Type": "application/json"},
    )
    assert res_malformed.status_code == 422
    malformed_body = res_malformed.json()
    assert malformed_body["message"] == "Malformed JSON request body."
    assert malformed_body["error"]["code"] == "VALIDATION_ERROR"
    assert malformed_body["error"]["details"][0]["field"] == "body"
    assert "SECRET_PIN_999" not in res_malformed.text


@pytest.mark.parametrize(
    ("sqlstate", "expected_status", "expected_code"),
    [
        ("23505", 409, "CONFLICT"),
        ("23503", 409, "FOREIGN_KEY_VIOLATION"),
        ("23514", 422, "CONSTRAINT_VIOLATION"),
        ("23502", 422, "NOT_NULL_VIOLATION"),
        ("99999", 409, "INTEGRITY_ERROR"),
    ],
)
def test_database_integrity_errors_redacted_and_safe(
    sqlstate: str,
    expected_status: int,
    expected_code: str,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify SQLAlchemy IntegrityError never leaks SQL statements/values and logs safely once."""
    client = TestClient(_build_test_app_with_routes())
    with caplog.at_level(logging.ERROR, logger="smart_kirana.errors"):
        res = client.get(f"/_test/integrity/{sqlstate}")

    assert res.status_code == expected_status
    body = res.json()
    assert body["success"] is False
    assert body["error"]["code"] == expected_code
    assert "INSERT INTO" not in res.text
    assert "SENSITIVE_HASH" not in res.text
    assert len(caplog.records) == 1


def test_unexpected_exception_and_internal_app_error_logged_once_redacted(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify unhandled exceptions log redacted diagnostics once and never leak tracebacks or secrets."""
    client = TestClient(_build_test_app_with_routes(), raise_server_exceptions=False)

    with caplog.at_level(logging.ERROR, logger="smart_kirana.errors"):
        res_unhandled = client.get("/_test/unhandled")
    assert res_unhandled.status_code == 500
    assert res_unhandled.json()["error"]["code"] == "INTERNAL_SERVER_ERROR"
    assert "SUPER_SECRET_PW_77" not in res_unhandled.text
    assert "Traceback" not in res_unhandled.text
    assert len(caplog.records) == 1
    log_msg = caplog.records[0].getMessage()
    assert "SUPER_SECRET_PW_77" not in log_msg
    assert "postgresql+psycopg://postgres:***@127.0.0.1:5432/db" in log_msg

    caplog.clear()
    with caplog.at_level(logging.ERROR, logger="smart_kirana.errors"):
        res_internal = client.get("/_test/app-exc/internal")
    assert res_internal.status_code == 500
    assert res_internal.json()["error"]["code"] == "STORAGE_ERROR"
    assert "TOP_SECRET_99" not in res_internal.text
    assert len(caplog.records) == 1
    assert "TOP_SECRET_99" not in caplog.records[0].getMessage()
