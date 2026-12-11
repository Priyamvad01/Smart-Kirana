"""Cryptographic hashing and CSPRNG utilities for PINs and short-lived OTPs."""

import base64
import hashlib
import hmac
import secrets
import uuid

_SCRYPT_N = 16384
_SCRYPT_R = 8
_SCRYPT_P = 1
_SCRYPT_DKLEN = 32
_SCRYPT_SALT_BYTES = 16


def hash_pin(pin: str) -> str:
    """Hash a numeric user PIN using Python stdlib OpenSSL scrypt with a random salt."""
    salt = secrets.token_bytes(_SCRYPT_SALT_BYTES)
    digest = hashlib.scrypt(
        pin.encode("utf-8"),
        salt=salt,
        n=_SCRYPT_N,
        r=_SCRYPT_R,
        p=_SCRYPT_P,
        dklen=_SCRYPT_DKLEN,
    )
    salt_b64 = base64.b64encode(salt).decode("ascii")
    digest_b64 = base64.b64encode(digest).decode("ascii")
    return f"scrypt${_SCRYPT_N}${_SCRYPT_R}${_SCRYPT_P}${salt_b64}${digest_b64}"


def verify_pin(pin: str, stored_hash: str) -> bool:
    """Verify a plaintext PIN against a stored scrypt hash in constant time."""
    parts = stored_hash.split("$")
    if len(parts) != 6 or parts[0] != "scrypt":
        return False
    try:
        n_val = int(parts[1])
        r_val = int(parts[2])
        p_val = int(parts[3])
        salt = base64.b64decode(parts[4].encode("ascii"))
        expected_digest = base64.b64decode(parts[5].encode("ascii"))
    except (ValueError, TypeError):
        return False

    actual_digest = hashlib.scrypt(
        pin.encode("utf-8"),
        salt=salt,
        n=n_val,
        r=r_val,
        p=p_val,
        dklen=len(expected_digest),
    )
    return hmac.compare_digest(actual_digest, expected_digest)


def generate_otp_code(length: int = 6) -> str:
    """Generate a cryptographically random numeric OTP string."""
    upper = 10**length
    return f"{secrets.randbelow(upper):0{length}d}"


def hash_otp_code(otp_code: str) -> str:
    """Hash a short-lived OTP using a per-OTP random salt and SHA-256."""
    salt_hex = secrets.token_bytes(16).hex()
    digest_hex = hashlib.sha256(f"{salt_hex}:{otp_code}".encode("utf-8")).hexdigest()
    return f"sha256${salt_hex}${digest_hex}"


def verify_otp_code(otp_code: str, stored_hash: str) -> bool:
    """Verify a submitted OTP against its stored salted SHA-256 hash in constant time."""
    parts = stored_hash.split("$")
    if len(parts) != 3 or parts[0] != "sha256":
        return False
    salt_hex, expected_hex = parts[1], parts[2]
    actual_hex = hashlib.sha256(f"{salt_hex}:{otp_code}".encode("utf-8")).hexdigest()
    return hmac.compare_digest(actual_hex, expected_hex)


_INVITE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"
_INVITE_HASH_DOMAIN = "smart_kirana_admin_invite_v1"


def normalize_invitation_code(raw_code: str) -> str:
    """Normalize an Admin Invitation Code by trimming spaces and uppercasing."""
    return raw_code.strip().upper()


def generate_invitation_code() -> str:
    """Generate a CSPRNG one-time Admin Invitation Code (80 bits entropy)."""
    groups = [
        "".join(secrets.choice(_INVITE_ALPHABET) for _ in range(4)) for _ in range(4)
    ]
    return f"SK-{'-'.join(groups)}"


def hash_invitation_code(raw_code: str) -> str:
    """Return a deterministic domain-separated SHA-256 hash of a high-entropy invitation code."""
    normalized = normalize_invitation_code(raw_code)
    digest_hex = hashlib.sha256(
        f"{_INVITE_HASH_DOMAIN}:{normalized}".encode("utf-8")
    ).hexdigest()
    return f"sha256${digest_hex}"


def verify_invitation_code(raw_code: str, stored_hash: str) -> bool:
    """Verify an Admin Invitation Code against its stored SHA-256 hash in constant time."""
    return hmac.compare_digest(hash_invitation_code(raw_code), stored_hash)


# Valid static scrypt hash used solely to equalize CPU work when no user row matches.
_DUMMY_PIN_HASH = (
    f"scrypt${_SCRYPT_N}${_SCRYPT_R}${_SCRYPT_P}$"
    f"{base64.b64encode(b'smartkirana_salt').decode('ascii')}$"
    f"{base64.b64encode(b'smartkirana_dummy_digest_32bytes').decode('ascii')}"
)


def validate_numeric_pin(raw_pin: str) -> str:
    """Validate that a login/registration PIN contains strictly 4 to 6 ASCII digits."""
    cleaned = raw_pin.strip()
    if not cleaned.isascii() or not cleaned.isdigit() or not (4 <= len(cleaned) <= 6):
        raise ValueError("PIN must be a 4 to 6 digit numeric code.")
    return cleaned


def run_dummy_pin_verification(pin: str) -> None:
    """Run constant-cost scrypt verification for unknown accounts to mitigate timing leaks."""
    verify_pin(pin, _DUMMY_PIN_HASH)


_REFRESH_TOKEN_PREFIX = "skrt_"
_REFRESH_TOKEN_HASH_DOMAIN = "smart_kirana_refresh_token_v1"


def hash_refresh_token(raw_token: str) -> str:
    """Return deterministic domain-separated SHA-256 hash of a high-entropy refresh token."""
    digest_hex = hashlib.sha256(
        f"{_REFRESH_TOKEN_HASH_DOMAIN}:{raw_token}".encode("utf-8")
    ).hexdigest()
    return f"sha256${digest_hex}"


def generate_refresh_token_pair(session_id: uuid.UUID) -> tuple[str, str]:
    """Generate a session-bound CSPRNG refresh token and its SHA-256 storage hash."""
    secret_part = secrets.token_urlsafe(32)
    raw_token = f"{_REFRESH_TOKEN_PREFIX}{session_id.hex}.{secret_part}"
    return raw_token, hash_refresh_token(raw_token)


def parse_refresh_token_session_id(raw_token: str) -> uuid.UUID | None:
    """Extract and validate the session family UUID from an opaque refresh token."""
    cleaned = raw_token.strip()
    if not cleaned.startswith(_REFRESH_TOKEN_PREFIX):
        return None
    body = cleaned[len(_REFRESH_TOKEN_PREFIX) :]
    if "." not in body:
        return None
    session_hex, secret_part = body.split(".", 1)
    if len(session_hex) != 32 or len(secret_part) < 20:
        return None
    try:
        return uuid.UUID(hex=session_hex)
    except ValueError:
        return None


def verify_refresh_token_hash(raw_token: str, stored_hash: str) -> bool:
    """Verify a submitted refresh token against its stored SHA-256 hash in constant time."""
    if not stored_hash.startswith("sha256$"):
        return False
    return hmac.compare_digest(hash_refresh_token(raw_token), stored_hash)
