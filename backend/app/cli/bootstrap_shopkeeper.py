"""Local-only CLI to bootstrap 'Smart Kirana' store and issue a one-time Admin Invitation Code."""

import argparse
import sys

from app.core.config import ConfigurationError, load_validated_settings
from app.core.database import get_session_factory
from app.services.shopkeeper_registration import bootstrap_local_store_invitation


def run_cli(argv: list[str] | None = None) -> int:
    """Execute the strictly local-only store & invitation bootstrap CLI."""
    parser = argparse.ArgumentParser(
        description="Bootstrap local 'Smart Kirana' store shell and print a one-time Admin Invitation Code."
    )
    parser.add_argument(
        "--expires-hours",
        type=int,
        default=24,
        help="Invitation validity window in hours (1-168, default: 24).",
    )
    args = parser.parse_args(argv)

    try:
        settings = load_validated_settings()
        if settings.ENVIRONMENT != "local":
            raise ConfigurationError(
                "Local shopkeeper invitation bootstrap is strictly permitted only when ENVIRONMENT=local."
            )
    except ConfigurationError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    session_factory = get_session_factory()
    db = session_factory()
    try:
        result = bootstrap_local_store_invitation(
            db,
            settings=settings,
            expires_hours=args.expires_hours,
        )
    except Exception as exc:
        db.rollback()
        print(f"ERROR: Bootstrap failed: {exc}", file=sys.stderr)
        return 1
    finally:
        db.close()

    # Display generated one-time invitation code once to local terminal only (never logged to file).
    print("=== Smart Kirana Local Shopkeeper Invitation ===")
    print(f"Store ID        : {result.store_id}")
    print(f"Store Name      : {result.store_name_en}")
    print(f"Store Created   : {'Yes (new local store shell)' if result.store_created else 'No (reused existing store)'}")
    print(f"Invitation Code : {result.plaintext_invitation_code}")
    print(f"Expires At (UTC): {result.expires_at.isoformat()}")
    print("Note: Save this one-time code now. It is stored hashed and will not be shown again.")
    return 0


if __name__ == "__main__":
    raise SystemExit(run_cli())
