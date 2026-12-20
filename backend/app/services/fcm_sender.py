"""Direct FCM HTTP v1 sending service & local mock provider (Phase 61)."""

import base64
from dataclasses import dataclass
import json
from pathlib import Path
from threading import Lock
import time
from typing import Literal, Protocol
from urllib.parse import quote

import httpx2 as httpx
from pyasn1.codec.der.decoder import decode as der_decode
import rsa

from app.core.config import Settings
from app.core.logging import get_logger
from app.schemas.fcm import mask_fcm_token

fcm_sender_logger = get_logger("fcm_sender")

_FCM_OAUTH_SCOPE = "https://www.googleapis.com/auth/firebase.messaging"
_DEFAULT_TOKEN_URI = "https://oauth2.googleapis.com/token"

FcmSendOutcome = Literal[
    "SENT",
    "INVALID_TOKEN",
    "TRANSIENT_FAILURE",
    "PERMANENT_FAILURE",
]


@dataclass(frozen=True)
class FcmMessagePayload:
    """Safe, credential-free push notification payload sent to one Android device."""

    fcm_token: str
    title: str
    body: str
    data: dict[str, str]


@dataclass(frozen=True)
class FcmSendResult:
    """Normalized delivery outcome separating mock local behavior from live FCM HTTP v1."""

    outcome: FcmSendOutcome
    delivery_mode: Literal["live", "mock"]
    provider_message_id: str | None = None
    error_code: str | None = None
    error_message: str | None = None


@dataclass(frozen=True)
class FcmServiceAccountCredentials:
    """Validated Google service-account fields for direct FCM HTTP v1 OAuth2 signing."""

    project_id: str
    client_email: str
    private_key_pem: str
    token_uri: str


class FcmSenderProtocol(Protocol):
    """Protocol allowing clean deterministic test doubles in unit/integration tests."""

    def send(self, message: FcmMessagePayload) -> FcmSendResult: ...


class FcmConfigurationError(RuntimeError):
    """Raised when live FCM is enabled with missing or invalid Firebase credentials."""


def _base64url_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _load_rsa_private_key_from_pem(pem_text: str) -> rsa.PrivateKey:
    """Load either PKCS#8 ('PRIVATE KEY') or PKCS#1 ('RSA PRIVATE KEY') purely in Python."""
    stripped = pem_text.replace("\\n", "\n").strip()
    if "-----BEGIN PRIVATE KEY-----" in stripped:
        der_bytes = rsa.pem.load_pem(stripped.encode("utf-8"), "PRIVATE KEY")
        decoded, _ = der_decode(der_bytes)
        # PKCS#8 PrivateKeyInfo SEQUENCE: [version, algorithmIdentifier, privateKey OCTET STRING]
        pkcs1_bytes = bytes(decoded[2])
        return rsa.PrivateKey.load_pkcs1(pkcs1_bytes, "DER")
    if "-----BEGIN RSA PRIVATE KEY-----" in stripped:
        return rsa.PrivateKey.load_pkcs1(stripped.encode("utf-8"), "PEM")
    raise FcmConfigurationError(
        "FCM service-account private_key must be a valid PEM private key."
    )


def load_fcm_service_account(settings: Settings) -> FcmServiceAccountCredentials:
    """Load and validate Firebase service-account JSON from env string or file path."""
    raw_json: str | None = None
    if settings.FCM_CREDENTIALS_JSON is not None:
        raw_json = settings.FCM_CREDENTIALS_JSON.get_secret_value()
    elif settings.FCM_CREDENTIALS_FILE:
        cred_path = Path(settings.FCM_CREDENTIALS_FILE)
        if not cred_path.is_file():
            raise FcmConfigurationError("Configured FCM_CREDENTIALS_FILE was not found.")
        try:
            raw_json = cred_path.read_text(encoding="utf-8")
        except OSError as exc:
            raise FcmConfigurationError(
                "Unable to read configured FCM_CREDENTIALS_FILE."
            ) from exc

    if not raw_json or not raw_json.strip():
        raise FcmConfigurationError(
            "Firebase credentials are missing (set FCM_CREDENTIALS_FILE or FCM_CREDENTIALS_JSON)."
        )

    try:
        parsed = json.loads(raw_json)
    except json.JSONDecodeError as exc:
        raise FcmConfigurationError(
            "Firebase credentials must contain valid JSON."
        ) from exc

    if not isinstance(parsed, dict):
        raise FcmConfigurationError("Firebase credentials JSON must be an object.")

    project_id = (
        str(settings.FCM_PROJECT_ID or parsed.get("project_id") or "").strip()
    )
    client_email = str(parsed.get("client_email") or "").strip()
    private_key = str(parsed.get("private_key") or "").strip()
    token_uri = str(parsed.get("token_uri") or _DEFAULT_TOKEN_URI).strip()

    if not project_id or not client_email or not private_key:
        raise FcmConfigurationError(
            "Firebase service-account JSON must include project_id, client_email, and private_key."
        )

    # Validate key parses cleanly before sending requests.
    try:
        _load_rsa_private_key_from_pem(private_key)
    except Exception as exc:
        if isinstance(exc, FcmConfigurationError):
            raise
        raise FcmConfigurationError("Firebase service-account private_key is invalid.") from exc

    return FcmServiceAccountCredentials(
        project_id=project_id,
        client_email=client_email,
        private_key_pem=private_key,
        token_uri=token_uri or _DEFAULT_TOKEN_URI,
    )


def build_google_oauth_jwt_assertion(
    creds: FcmServiceAccountCredentials,
    *,
    now_epoch: int | None = None,
) -> str:
    """Create a Google OAuth2 RS256 signed JWT assertion using pure-Python RSA."""
    issued_at = int(time.time()) if now_epoch is None else int(now_epoch)
    expires_at = issued_at + 3600
    header = {"alg": "RS256", "typ": "JWT"}
    claims = {
        "iss": creds.client_email,
        "scope": _FCM_OAUTH_SCOPE,
        "aud": creds.token_uri,
        "iat": issued_at,
        "exp": expires_at,
    }
    header_b64 = _base64url_encode(
        json.dumps(header, separators=(",", ":"), sort_keys=True).encode("utf-8")
    )
    claims_b64 = _base64url_encode(
        json.dumps(claims, separators=(",", ":"), sort_keys=True).encode("utf-8")
    )
    signing_input = f"{header_b64}.{claims_b64}".encode("ascii")
    private_key = _load_rsa_private_key_from_pem(creds.private_key_pem)
    signature = rsa.sign(signing_input, private_key, "SHA-256")
    return f"{header_b64}.{claims_b64}.{_base64url_encode(signature)}"


class GoogleFcmHttpV1Sender:
    """Official direct Firebase Cloud Messaging HTTP v1 sender + local mock mode."""

    def __init__(
        self,
        settings: Settings,
        *,
        http_client: httpx.Client | None = None,
    ) -> None:
        self._settings = settings
        self._http_client = http_client
        self._token_lock = Lock()
        self._cached_access_token: str | None = None
        self._cached_expires_at: float = 0.0

    def _get_oauth_access_token(self, creds: FcmServiceAccountCredentials) -> str:
        now = time.time()
        with self._token_lock:
            if (
                self._cached_access_token is not None
                and now < self._cached_expires_at - 300.0
            ):
                return self._cached_access_token

        assertion = build_google_oauth_jwt_assertion(creds, now_epoch=int(now))
        client_owned = self._http_client is None
        client = self._http_client or httpx.Client(timeout=10.0)
        try:
            resp = client.post(
                creds.token_uri,
                data={
                    "grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer",
                    "assertion": assertion,
                },
                headers={"Content-Type": "application/x-www-form-urlencoded"},
            )
        finally:
            if client_owned:
                client.close()

        if resp.status_code != 200:
            raise FcmConfigurationError(
                f"OAuth2 token exchange failed with status {resp.status_code}."
            )
        body = resp.json()
        access_token = str(body.get("access_token") or "").strip()
        expires_in = int(body.get("expires_in") or 3600)
        if not access_token:
            raise FcmConfigurationError("OAuth2 response did not include access_token.")

        with self._token_lock:
            self._cached_access_token = access_token
            self._cached_expires_at = now + max(60, expires_in)
        return access_token

    @staticmethod
    def _classify_fcm_http_error(
        status_code: int,
        response_text: str,
    ) -> tuple[FcmSendOutcome, str, str]:
        fcm_error_code = ""
        error_msg = f"FCM HTTP {status_code}"
        try:
            parsed = json.loads(response_text)
            if isinstance(parsed, dict) and isinstance(parsed.get("error"), dict):
                err_obj = parsed["error"]
                error_msg = str(err_obj.get("message") or error_msg)[:300]
                details = err_obj.get("details")
                if isinstance(details, list):
                    for detail in details:
                        if isinstance(detail, dict) and detail.get("errorCode"):
                            fcm_error_code = str(detail["errorCode"]).strip()
                            break
                if not fcm_error_code and err_obj.get("status"):
                    fcm_error_code = str(err_obj["status"]).strip()
        except Exception:
            pass

        upper_code = fcm_error_code.upper()
        lower_msg = error_msg.lower()
        if upper_code == "UNREGISTERED" or (
            status_code == 404 and "requested entity was not found" in lower_msg
        ):
            return ("INVALID_TOKEN", upper_code or "UNREGISTERED", error_msg)
        if upper_code == "INVALID_ARGUMENT" and "registration token" in lower_msg:
            return ("INVALID_TOKEN", "INVALID_REGISTRATION_TOKEN", error_msg)
        if status_code in (429, 500, 502, 503, 504) or upper_code in (
            "QUOTA_EXCEEDED",
            "UNAVAILABLE",
            "INTERNAL",
        ):
            return ("TRANSIENT_FAILURE", upper_code or f"HTTP_{status_code}", error_msg)
        return ("PERMANENT_FAILURE", upper_code or f"HTTP_{status_code}", error_msg)

    def send(self, message: FcmMessagePayload) -> FcmSendResult:
        masked_token = mask_fcm_token(message.fcm_token)
        if not self._settings.FCM_ENABLED:
            # Explicit mock notification provider for local development / testing without live keys.
            fcm_sender_logger.info(
                "Mock FCM push (not sent to real device) token=%s event=%s",
                masked_token,
                message.data.get("event_type", "UNKNOWN"),
            )
            return FcmSendResult(
                outcome="SENT",
                delivery_mode="mock",
                provider_message_id=f"mock-fcm-{int(time.time() * 1000)}",
                error_code=None,
                error_message="Mock FCM provider used because FCM_ENABLED is false.",
            )

        try:
            creds = load_fcm_service_account(self._settings)
            access_token = self._get_oauth_access_token(creds)
        except FcmConfigurationError as exc:
            fcm_sender_logger.error("FCM configuration failure: %s", str(exc))
            return FcmSendResult(
                outcome="PERMANENT_FAILURE",
                delivery_mode="live",
                error_code="FCM_CONFIG_INVALID",
                error_message=str(exc),
            )
        except httpx.HTTPError as exc:
            fcm_sender_logger.warning("Transient OAuth2 network error: %s", type(exc).__name__)
            return FcmSendResult(
                outcome="TRANSIENT_FAILURE",
                delivery_mode="live",
                error_code="OAUTH_NETWORK_ERROR",
                error_message="Transient network failure reaching Google OAuth2.",
            )

        endpoint = (
            f"https://fcm.googleapis.com/v1/projects/{quote(creds.project_id, safe='')}/messages:send"
        )
        safe_data = {str(k): str(v) for k, v in message.data.items()}
        request_body = {
            "message": {
                "token": message.fcm_token,
                "notification": {
                    "title": message.title[:200],
                    "body": message.body[:500],
                },
                "data": safe_data,
                "android": {
                    "priority": "HIGH",
                    "notification": {
                        "channel_id": "smart_kirana_default",
                    },
                },
            }
        }

        client_owned = self._http_client is None
        client = self._http_client or httpx.Client(timeout=10.0)
        try:
            resp = client.post(
                endpoint,
                json=request_body,
                headers={
                    "Authorization": f"Bearer {access_token}",
                    "Content-Type": "application/json; charset=utf-8",
                },
            )
        except httpx.HTTPError as exc:
            fcm_sender_logger.warning(
                "Transient FCM network error token=%s error=%s",
                masked_token,
                type(exc).__name__,
            )
            return FcmSendResult(
                outcome="TRANSIENT_FAILURE",
                delivery_mode="live",
                error_code="FCM_NETWORK_ERROR",
                error_message="Transient network failure communicating with FCM.",
            )
        finally:
            if client_owned:
                client.close()

        if resp.status_code == 200:
            msg_name = None
            try:
                parsed = resp.json()
                if isinstance(parsed, dict) and parsed.get("name"):
                    msg_name = str(parsed["name"])
            except Exception:
                pass
            fcm_sender_logger.info(
                "Delivered live FCM push token=%s event=%s provider_msg=%s",
                masked_token,
                safe_data.get("event_type", "UNKNOWN"),
                msg_name or "ok",
            )
            return FcmSendResult(
                outcome="SENT",
                delivery_mode="live",
                provider_message_id=msg_name,
            )

        outcome, err_code, err_msg = self._classify_fcm_http_error(
            resp.status_code, resp.text
        )
        fcm_sender_logger.warning(
            "FCM HTTP failure token=%s outcome=%s code=%s",
            masked_token,
            outcome,
            err_code,
        )
        return FcmSendResult(
            outcome=outcome,
            delivery_mode="live",
            error_code=err_code,
            error_message=err_msg,
        )
