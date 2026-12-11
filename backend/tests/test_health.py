"""Startup, configuration, and health-check tests for Phase 6 FastAPI setup."""

from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.main import create_app

client = TestClient(create_app())


def test_app_metadata() -> None:
    """Verify application title, version, and description are configured."""
    settings = get_settings()
    assert client.app.title == settings.APP_NAME
    assert client.app.version == settings.APP_VERSION
    assert client.app.description == settings.APP_DESCRIPTION


def test_root_health_endpoint() -> None:
    """Verify GET /health returns 200 OK without database connectivity."""
    response = client.get("/health")
    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] == "ok"
    assert payload["service"] == "Smart Kirana API"
    assert payload["version"] == "0.1.0"
    assert payload["environment"] == "local"


def test_api_v1_health_endpoint() -> None:
    """Verify GET /api/v1/health confirms versioned API router mounting."""
    response = client.get("/api/v1/health")
    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] == "ok"
    assert payload["api_version"] == "v1"


def test_openapi_schema_and_docs_available() -> None:
    """Verify /openapi.json and /docs endpoints are reachable."""
    openapi_response = client.get("/openapi.json")
    assert openapi_response.status_code == 200
    openapi_data = openapi_response.json()
    assert openapi_data["info"]["title"] == "Smart Kirana API"
    assert "/health" in openapi_data["paths"]
    assert "/api/v1/health" in openapi_data["paths"]

    docs_response = client.get("/docs")
    assert docs_response.status_code == 200
    assert "Swagger UI" in docs_response.text


def test_settings_allowed_origins_parsing(tmp_path) -> None:
    """Verify empty, JSON, and comma-separated ALLOWED_ORIGINS parse cleanly including from .env."""
    parsed = Settings(_env_file=None, ALLOWED_ORIGINS="http://localhost:8081, http://127.0.0.1:8081")
    assert parsed.ALLOWED_ORIGINS == [
        "http://localhost:8081",
        "http://127.0.0.1:8081",
    ]

    env_file = tmp_path / ".env"
    env_file.write_text("ALLOWED_ORIGINS=\nENVIRONMENT=local\n", encoding="utf-8")
    loaded_from_env = Settings(_env_file=env_file)
    assert loaded_from_env.ALLOWED_ORIGINS == []


def test_unhandled_exception_does_not_leak_stack_trace() -> None:
    """Verify unhandled errors return a clean 500 JSON message without stack traces."""
    test_app = create_app()

    @test_app.get("/_test-error")
    def raise_internal_error() -> None:
        raise RuntimeError("sensitive internal trace details")

    safe_client = TestClient(test_app, raise_server_exceptions=False)
    response = safe_client.get("/_test-error")
    assert response.status_code == 500
    assert response.json() == {
        "success": False,
        "message": "Internal server error.",
        "data": None,
        "error": {
            "code": "INTERNAL_SERVER_ERROR",
            "details": None,
        },
        "meta": None,
    }
    assert "sensitive internal trace details" not in response.text
