"""Phone number normalization and masking utilities for Smart Kirana."""

import re

_NON_DIGIT_KEEP_PLUS_RE = re.compile(r"[^\d+]")
_INDIAN_MOBILE_RE = re.compile(r"^[6-9]\d{9}$")
_E164_RE = re.compile(r"^\+[1-9]\d{7,14}$")


def normalize_mobile_number(raw_number: str) -> str:
    """Validate and normalize mobile numbers to canonical E.164 format (+91XXXXXXXXXX for India)."""
    if not isinstance(raw_number, str):
        raise ValueError("Mobile number must be a string.")

    trimmed = raw_number.strip()
    if not trimmed:
        raise ValueError("Mobile number is required.")

    cleaned = re.sub(r"[\s\-()]+", "", trimmed)
    if _NON_DIGIT_KEEP_PLUS_RE.search(cleaned):
        raise ValueError("Mobile number contains invalid characters.")

    if cleaned.count("+") > 1 or ("+" in cleaned and not cleaned.startswith("+")):
        raise ValueError("Invalid '+' placement in mobile number.")

    digits_only = cleaned[1:] if cleaned.startswith("+") else cleaned
    if not digits_only.isdigit():
        raise ValueError("Mobile number must contain digits only.")

    # Normalize common Indian mobile inputs (10-digit, 0-prefixed 11-digit, 91-prefixed 12-digit)
    if not cleaned.startswith("+"):
        if len(digits_only) == 10:
            if not _INDIAN_MOBILE_RE.match(digits_only):
                raise ValueError("Enter a valid 10-digit Indian mobile number starting with 6-9.")
            return f"+91{digits_only}"
        if len(digits_only) == 11 and digits_only.startswith("0"):
            national = digits_only[1:]
            if not _INDIAN_MOBILE_RE.match(national):
                raise ValueError("Enter a valid 10-digit Indian mobile number starting with 6-9.")
            return f"+91{national}"
        if len(digits_only) == 12 and digits_only.startswith("91"):
            national = digits_only[2:]
            if not _INDIAN_MOBILE_RE.match(national):
                raise ValueError("Enter a valid 10-digit Indian mobile number starting with 6-9.")
            return f"+91{national}"
        raise ValueError(
            "Mobile number without country code must be a valid 10-digit Indian mobile number."
        )

    # '+' prefixed input: enforce Indian 10-digit mobile validity when country code is +91
    if cleaned.startswith("+91"):
        national = cleaned[3:]
        if not _INDIAN_MOBILE_RE.match(national):
            raise ValueError("Enter a valid +91 mobile number with 10 digits starting with 6-9.")
        return f"+91{national}"

    if not _E164_RE.match(cleaned):
        raise ValueError("Mobile number must be a valid E.164 phone number.")
    return cleaned


def mask_mobile_number(normalized_number: str) -> str:
    """Return a privacy-safe masked phone number (e.g. +91******3210)."""
    if len(normalized_number) <= 4:
        return "****"
    prefix_len = 3 if normalized_number.startswith("+91") and len(normalized_number) > 7 else 2
    visible_tail = normalized_number[-4:]
    masked_count = max(len(normalized_number) - prefix_len - 4, 2)
    return f"{normalized_number[:prefix_len]}{'*' * masked_count}{visible_tail}"
