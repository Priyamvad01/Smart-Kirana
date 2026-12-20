"""Pure ASGI request correlation and safe HTTP access logging middleware."""

import time

from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.core.logging import (
    get_logger,
    reset_request_id,
    resolve_or_generate_request_id,
    set_request_id,
)

REQUEST_ID_HEADER = "X-Request-ID"
_REQUEST_ID_HEADER_BYTES = b"x-request-id"

http_logger = get_logger("http")


def _extract_header(scope: Scope, target_name: bytes) -> str | None:
    """Read a header value from ASGI scope without mutating or logging other headers."""
    for name, value in scope.get("headers", ()):
        if name.lower() == target_name:
            return value.decode("latin-1")
    return None


class RequestCorrelationLoggingMiddleware:
    """Assigns X-Request-ID, propagates request context, and logs non-sensitive HTTP summaries."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        incoming_id = _extract_header(scope, _REQUEST_ID_HEADER_BYTES)
        request_id = resolve_or_generate_request_id(incoming_id)
        scope.setdefault("state", {})["request_id"] = request_id

        token = set_request_id(request_id)
        start_time = time.perf_counter()
        captured_status: int | None = None

        async def send_with_request_id(message: Message) -> None:
            nonlocal captured_status
            if message["type"] == "http.response.start":
                captured_status = int(message["status"])
                raw_headers: list[tuple[bytes, bytes]] = list(message.get("headers", ()))
                filtered_headers = [
                    (k, v) for k, v in raw_headers if k.lower() != _REQUEST_ID_HEADER_BYTES
                ]
                filtered_headers.append(
                    (_REQUEST_ID_HEADER_BYTES, request_id.encode("ascii"))
                )
                message = {**message, "headers": filtered_headers}
            await send(message)

        try:
            await self.app(scope, receive, send_with_request_id)
        finally:
            duration_ms = round((time.perf_counter() - start_time) * 1000.0, 2)
            status_code = captured_status if captured_status is not None else 500
            method = str(scope.get("method", "-"))
            path = str(scope.get("path", "-"))
            http_logger.info(
                "%s %s -> %s",
                method,
                path,
                status_code,
                extra={
                    "method": method,
                    "path": path,
                    "status_code": status_code,
                    "duration_ms": duration_ms,
                },
            )
            reset_request_id(token)


_SENSITIVE_NO_STORE_PREFIXES: tuple[str, ...] = (
    "/api/v1/auth",
    "/api/v1/customer",
    "/api/v1/customers",
    "/api/v1/shopkeeper",
    "/api/v1/shopkeepers",
    "/api/v1/notifications",
)

_STATIC_SECURITY_HEADERS: tuple[tuple[bytes, bytes], ...] = (
    (b"x-content-type-options", b"nosniff"),
    (b"x-frame-options", b"DENY"),
    (b"referrer-policy", b"strict-origin-when-cross-origin"),
    (b"permissions-policy", b"camera=(), microphone=(), geolocation=()"),
)


class SecurityHeadersMiddleware:
    """Apply conservative HTTP security headers without breaking Android clients or local HTTP."""

    def __init__(self, app: ASGIApp, *, enable_hsts: bool = False) -> None:
        self.app = app
        self._enable_hsts = enable_hsts

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        path = str(scope.get("path", ""))
        apply_no_store = any(
            path == prefix or path.startswith(f"{prefix}/")
            for prefix in _SENSITIVE_NO_STORE_PREFIXES
        )

        async def send_with_security_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                raw_headers: list[tuple[bytes, bytes]] = list(message.get("headers", ()))
                existing_names = {k.lower() for k, _ in raw_headers}

                for name, value in _STATIC_SECURITY_HEADERS:
                    if name not in existing_names:
                        raw_headers.append((name, value))

                if apply_no_store:
                    if b"cache-control" not in existing_names:
                        raw_headers.append((b"cache-control", b"no-store"))
                    if b"pragma" not in existing_names:
                        raw_headers.append((b"pragma", b"no-cache"))

                if self._enable_hsts and b"strict-transport-security" not in existing_names:
                    raw_headers.append(
                        (
                            b"strict-transport-security",
                            b"max-age=31536000; includeSubDomains",
                        )
                    )

                message = {**message, "headers": raw_headers}
            await send(message)

        await self.app(scope, receive, send_with_security_headers)
