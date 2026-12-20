"""Configurable thread-safe sliding-window in-memory rate limiter (Phase 64).

Note: In-memory buckets protect a single FastAPI worker process. Multi-instance
production deployments should pair this with edge throttling or a shared
distributed backend (such as Redis).
"""

from collections import deque
from collections.abc import Callable
import math
from threading import Lock
import time

from fastapi import Depends, Request

from app.core.config import Settings, get_settings
from app.core.exceptions import RateLimitException
from app.core.logging import get_logger

rate_limit_logger = get_logger("rate_limit")

_MAX_TRACKED_KEYS = 10_000


class InMemoryRateLimiter:
    """Thread-safe sliding-window request limiter scoped to one FastAPI app instance."""

    def __init__(self) -> None:
        self._lock = Lock()
        self._buckets: dict[tuple[str, str], deque[float]] = {}
        self._last_prune_monotonic: float = time.monotonic()

    def reset(self) -> None:
        """Clear all recorded rate-limit hits (useful for isolated tests)."""
        with self._lock:
            self._buckets.clear()

    def _prune_stale_locked(self, now: float, window_seconds: int) -> None:
        cutoff = now - float(window_seconds)
        stale_keys: list[tuple[str, str]] = []
        for key, timestamps in self._buckets.items():
            while timestamps and timestamps[0] <= cutoff:
                timestamps.popleft()
            if not timestamps:
                stale_keys.append(key)
        for key in stale_keys:
            del self._buckets[key]
        self._last_prune_monotonic = now

    def check_and_record(
        self,
        *,
        bucket: str,
        client_key: str,
        max_requests: int,
        window_seconds: int,
        now_monotonic: float | None = None,
    ) -> tuple[bool, int]:
        """Record one request hit and return (allowed, retry_after_seconds)."""
        now = time.monotonic() if now_monotonic is None else float(now_monotonic)
        cutoff = now - float(window_seconds)
        key = (bucket, client_key)

        with self._lock:
            if (
                len(self._buckets) >= _MAX_TRACKED_KEYS
                or (now - self._last_prune_monotonic) >= max(window_seconds, 60)
            ):
                self._prune_stale_locked(now, window_seconds)

            timestamps = self._buckets.get(key)
            if timestamps is None:
                timestamps = deque()
                self._buckets[key] = timestamps

            while timestamps and timestamps[0] <= cutoff:
                timestamps.popleft()

            if len(timestamps) >= max_requests:
                oldest = timestamps[0]
                retry_after = max(1, int(math.ceil((oldest + window_seconds) - now)))
                return False, retry_after

            timestamps.append(now)
            return True, 0


def resolve_client_identifier(request: Request, *, settings: Settings) -> str:
    """Resolve client IP safely without trusting spoofed proxy headers by default."""
    if settings.RATE_LIMIT_TRUST_PROXY_HEADERS:
        forwarded = request.headers.get("x-forwarded-for")
        if forwarded:
            first_hop = forwarded.split(",", 1)[0].strip()
            if first_hop:
                return first_hop[:64]

    client = request.client
    if client is not None and client.host:
        return str(client.host)[:64]
    return "unknown"


def _get_app_rate_limiter(request: Request) -> InMemoryRateLimiter:
    limiter = getattr(request.app.state, "rate_limiter", None)
    if isinstance(limiter, InMemoryRateLimiter):
        return limiter
    limiter = InMemoryRateLimiter()
    request.app.state.rate_limiter = limiter
    return limiter


def require_rate_limit(
    bucket: str,
    limit_setting_name: str,
) -> Callable[..., None]:
    """Build a reusable FastAPI dependency enforcing configured per-window rate limits."""

    def _rate_limit_dependency(
        request: Request,
        settings: Settings = Depends(get_settings),
    ) -> None:
        if not settings.RATE_LIMIT_ENABLED:
            return
        max_requests = int(getattr(settings, limit_setting_name))
        window_seconds = int(settings.RATE_LIMIT_WINDOW_SECONDS)
        client_key = resolve_client_identifier(request, settings=settings)
        limiter = _get_app_rate_limiter(request)
        allowed, retry_after = limiter.check_and_record(
            bucket=bucket,
            client_key=client_key,
            max_requests=max_requests,
            window_seconds=window_seconds,
        )
        if not allowed:
            rate_limit_logger.warning(
                "Rate limit exceeded bucket=%s path=%s retry_after=%s",
                bucket,
                request.url.path,
                retry_after,
            )
            raise RateLimitException(
                "Too many requests. Please wait before trying again.",
                error_code="RATE_LIMITED",
                retry_after=retry_after,
            )

    return _rate_limit_dependency
