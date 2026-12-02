"""Security helpers for Schwirl: PIN hashing, rate limiting, user isolation, and payload sanitizing."""

from __future__ import annotations

from copy import deepcopy
import hashlib
import hmac
import math
import secrets
import time
from typing import Any, Callable, Hashable

from homeassistant.core import HomeAssistant

from .const import (
    PBKDF2_ITERATIONS,
    PIN_LOCKOUT_SECONDS,
    PIN_MAX_ATTEMPTS,
    PIN_MAX_LENGTH,
    PIN_MIN_LENGTH,
)

INTERNAL_FIELDS = frozenset(
    {
        "kiosk_pin_hash",
        "allowed_ha_users",
        "enforce_entity_scope",
        "has_global_pin",
        "has_pin",
    }
)


def validate_pin_format(pin: Any) -> str:
    """Validate that a kiosk PIN has valid length and printable non-whitespace characters."""
    if not isinstance(pin, str):
        raise ValueError("PIN must be a string.")
    if not (PIN_MIN_LENGTH <= len(pin) <= PIN_MAX_LENGTH):
        raise ValueError(
            f"PIN must be between {PIN_MIN_LENGTH} and {PIN_MAX_LENGTH} characters."
        )
    if any((not ch.isprintable()) or ch.isspace() for ch in pin):
        raise ValueError("PIN must contain only printable non-whitespace characters.")
    return pin


def hash_pin(pin: str) -> str:
    """Hash a kiosk PIN using PBKDF2-HMAC-SHA256 with a 16-byte random salt."""
    validated = validate_pin_format(pin)
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac(
        "sha256",
        validated.encode("utf-8"),
        salt,
        PBKDF2_ITERATIONS,
    )
    return f"pbkdf2_sha256${PBKDF2_ITERATIONS}${salt.hex()}${digest.hex()}"


def verify_pin(pin: str, encoded: str) -> bool:
    """Verify a plaintext PIN against an encoded PBKDF2-HMAC-SHA256 hash."""
    if not isinstance(pin, str) or not isinstance(encoded, str):
        return False
    if not pin or len(pin) > 256:
        return False
    parts = encoded.split("$")
    if len(parts) != 4:
        return False
    algo, iter_str, salt_hex, hash_hex = parts
    if algo != "pbkdf2_sha256":
        return False
    try:
        iterations = int(iter_str)
        if iterations <= 0 or iterations > 1_000_000:
            return False
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(hash_hex)
    except ValueError:
        return False
    if not salt or not expected:
        return False
    computed = hashlib.pbkdf2_hmac(
        "sha256",
        pin.encode("utf-8"),
        salt,
        iterations,
    )
    return hmac.compare_digest(computed, expected)


class PinRateLimiter:
    """In-memory rate limiter for PIN verification attempts with per-key lockout."""

    def __init__(
        self,
        max_attempts: int = PIN_MAX_ATTEMPTS,
        lockout_seconds: int = PIN_LOCKOUT_SECONDS,
        time_fn: Callable[[], float] | None = None,
    ) -> None:
        self._max_attempts = max(1, int(max_attempts))
        self._lockout_seconds = max(1, int(lockout_seconds))
        self._time_fn = time_fn or time.monotonic
        self._failures: dict[Hashable, int] = {}
        self._locked_until: dict[Hashable, float] = {}

    def locked_seconds(self, key: Hashable) -> int:
        """Return remaining lockout seconds for key, or 0 if not locked."""
        until = self._locked_until.get(key)
        if until is None:
            return 0
        remaining = until - self._time_fn()
        if remaining <= 0:
            self._locked_until.pop(key, None)
            self._failures.pop(key, None)
            return 0
        return max(1, math.ceil(remaining))

    def is_locked(self, key: Hashable) -> bool:
        """Return True if key is currently locked out."""
        return self.locked_seconds(key) > 0

    def record_failure(self, key: Hashable) -> int:
        """Record a failed PIN attempt and return lockout seconds if now locked."""
        active_lock = self.locked_seconds(key)
        if active_lock > 0:
            return active_lock
        count = self._failures.get(key, 0) + 1
        self._failures[key] = count
        if count >= self._max_attempts:
            self._locked_until[key] = self._time_fn() + self._lockout_seconds
            return self._lockout_seconds
        return 0

    def record_success(self, key: Hashable) -> None:
        """Clear failed attempts and lockout state after a valid PIN."""
        self._failures.pop(key, None)
        self._locked_until.pop(key, None)

    def reset(self, key: Hashable | None = None) -> None:
        """Reset rate-limiter state for one key or all keys."""
        if key is None:
            self._failures.clear()
            self._locked_until.clear()
        else:
            self._failures.pop(key, None)
            self._locked_until.pop(key, None)


def _extract_user_identifiers(ha_user: Any) -> tuple[str, str]:
    user_id = str(getattr(ha_user, "id", "") or "").strip()
    user_name = str(getattr(ha_user, "name", "") or "").strip().lower()
    return user_id, user_name


def _normalized_allowed_users(profile: dict[str, Any]) -> list[str]:
    raw = profile.get("allowed_ha_users")
    if not isinstance(raw, list):
        return []
    return [item.strip() for item in raw if isinstance(item, str) and item.strip()]


def _user_matches_list(user_id: str, user_name_lower: str, allowed_users: list[str]) -> bool:
    for entry in allowed_users:
        if user_id and entry == user_id:
            return True
        if user_name_lower and entry.lower() == user_name_lower:
            return True
    return False


def user_has_explicit_restricted_assignment(
    config: dict[str, Any],
    ha_user: Any,
) -> bool:
    """Return True if ha_user is non-admin and explicitly listed in >= 1 restricted profile."""
    if ha_user is None or getattr(ha_user, "is_admin", False) is True:
        return False
    user_id, user_name = _extract_user_identifiers(ha_user)
    if not user_id and not user_name:
        return False
    profiles = config.get("profiles")
    if not isinstance(profiles, list):
        return False
    for profile in profiles:
        if not isinstance(profile, dict):
            continue
        allowed = _normalized_allowed_users(profile)
        if allowed and _user_matches_list(user_id, user_name, allowed):
            return True
    return False


def filter_config_for_user(
    config: dict[str, Any],
    ha_user: Any,
) -> dict[str, Any]:
    """Return a copy of config filtered to profiles accessible by ha_user."""
    filtered = deepcopy(config)
    if ha_user is None or getattr(ha_user, "is_admin", False) is True:
        return filtered

    user_id, user_name = _extract_user_identifiers(ha_user)
    profiles = filtered.get("profiles")
    if not isinstance(profiles, list):
        return filtered

    has_explicit_assignment = user_has_explicit_restricted_assignment(filtered, ha_user)
    kept_profiles: list[dict[str, Any]] = []
    for profile in profiles:
        if not isinstance(profile, dict):
            continue
        allowed = _normalized_allowed_users(profile)
        if has_explicit_assignment:
            # Room isolation: users with an explicit assignment only see their assigned profiles,
            # never unrestricted profiles.
            if allowed and _user_matches_list(user_id, user_name, allowed):
                kept_profiles.append(profile)
        else:
            if not allowed or _user_matches_list(user_id, user_name, allowed):
                kept_profiles.append(profile)

    filtered["profiles"] = kept_profiles
    allowed_device_ids = {
        p.get("device_id").strip()
        for p in kept_profiles
        if isinstance(p.get("device_id"), str) and p.get("device_id").strip()
    }

    default_profile = filtered.get("default_profile")
    if isinstance(default_profile, str):
        if default_profile.strip() not in allowed_device_ids:
            filtered["default_profile"] = None
    elif isinstance(default_profile, dict):
        dp_id = default_profile.get("device_id")
        if not isinstance(dp_id, str) or dp_id.strip() not in allowed_device_ids:
            filtered["default_profile"] = None

    return filtered


def _add_entity_if_valid(target: set[str], value: Any) -> None:
    if isinstance(value, str):
        trimmed = value.strip()
        if trimmed:
            target.add(trimmed)


def profile_allowed_entity_ids(
    profile: dict[str, Any],
    config: dict[str, Any] | None = None,
) -> set[str]:
    """Collect all entity_ids referenced by a profile (plus shared theme sensors)."""
    allowed: set[str] = set()
    if not isinstance(profile, dict):
        return allowed

    _add_entity_if_valid(allowed, profile.get("dnd_entity_id"))

    pages = profile.get("pages")
    if isinstance(pages, list):
        for page in pages:
            if not isinstance(page, dict):
                continue
            tiles = page.get("tiles")
            if not isinstance(tiles, list):
                continue
            for tile in tiles:
                if not isinstance(tile, dict):
                    continue
                for key in ("entity_id", "weather_entity_id", "indoor_temp_entity_id"):
                    _add_entity_if_valid(allowed, tile.get(key))
                group_members = tile.get("group_members")
                if isinstance(group_members, list):
                    for member in group_members:
                        _add_entity_if_valid(allowed, member)
                for list_key in ("calendars", "waste_sensors"):
                    items = tile.get(list_key)
                    if isinstance(items, list):
                        for item in items:
                            if isinstance(item, dict):
                                _add_entity_if_valid(allowed, item.get("entity_id"))

    if isinstance(config, dict):
        theme = config.get("theme")
        if isinstance(theme, dict):
            for key in ("theme_entity_id", "brightness_entity_id", "lux_sensor_entity_id"):
                _add_entity_if_valid(allowed, theme.get(key))

    return allowed


def _strip_fields_from_obj(obj: Any, fields: frozenset[str]) -> None:
    if isinstance(obj, dict):
        for key in fields:
            obj.pop(key, None)


def strip_internal_fields_for_android(config: dict[str, Any]) -> dict[str, Any]:
    """Deep-copy config and strip internal web/security fields for Schwirl Android."""
    cleaned = deepcopy(config)
    _strip_fields_from_obj(cleaned, INTERNAL_FIELDS)
    profiles = cleaned.get("profiles")
    if isinstance(profiles, list):
        for profile in profiles:
            _strip_fields_from_obj(profile, INTERNAL_FIELDS)
    default_profile = cleaned.get("default_profile")
    if isinstance(default_profile, dict):
        _strip_fields_from_obj(default_profile, INTERNAL_FIELDS)
    return cleaned


def replace_pin_hashes_with_flags(config: dict[str, Any]) -> dict[str, Any]:
    """Return a deep copy with kiosk_pin_hash replaced by has_global_pin / has_pin booleans."""
    sanitized = deepcopy(config)
    global_hash = sanitized.pop("kiosk_pin_hash", None)
    sanitized["has_global_pin"] = isinstance(global_hash, str) and bool(global_hash.strip())

    profiles = sanitized.get("profiles")
    if isinstance(profiles, list):
        for profile in profiles:
            if isinstance(profile, dict):
                pin_hash = profile.pop("kiosk_pin_hash", None)
                profile["has_pin"] = isinstance(pin_hash, str) and bool(pin_hash.strip())

    default_profile = sanitized.get("default_profile")
    if isinstance(default_profile, dict):
        dp_hash = default_profile.pop("kiosk_pin_hash", None)
        default_profile["has_pin"] = isinstance(dp_hash, str) and bool(dp_hash.strip())

    return sanitized


def merge_preserved_pin_hashes(
    candidate: dict[str, Any],
    stored: dict[str, Any],
) -> dict[str, Any]:
    """Strip read-only PIN flags from candidate and preserve stored kiosk_pin_hash values."""
    merged = deepcopy(candidate)
    merged.pop("has_global_pin", None)

    stored_global_hash = stored.get("kiosk_pin_hash") if isinstance(stored, dict) else None
    cand_global_hash = merged.get("kiosk_pin_hash")
    if (
        (not isinstance(cand_global_hash, str) or not cand_global_hash.strip())
        and isinstance(stored_global_hash, str)
        and stored_global_hash.strip()
    ):
        merged["kiosk_pin_hash"] = stored_global_hash
    elif not isinstance(cand_global_hash, str) or not cand_global_hash.strip():
        merged.pop("kiosk_pin_hash", None)

    stored_profile_hashes: dict[str, str] = {}
    if isinstance(stored, dict) and isinstance(stored.get("profiles"), list):
        for s_prof in stored["profiles"]:
            if not isinstance(s_prof, dict):
                continue
            dev_id = s_prof.get("device_id")
            p_hash = s_prof.get("kiosk_pin_hash")
            if isinstance(dev_id, str) and dev_id.strip() and isinstance(p_hash, str) and p_hash.strip():
                stored_profile_hashes[dev_id.strip()] = p_hash

    profiles = merged.get("profiles")
    if isinstance(profiles, list):
        for profile in profiles:
            if not isinstance(profile, dict):
                continue
            profile.pop("has_pin", None)
            cand_hash = profile.get("kiosk_pin_hash")
            dev_id = profile.get("device_id")
            key = dev_id.strip() if isinstance(dev_id, str) else ""
            if (
                (not isinstance(cand_hash, str) or not cand_hash.strip())
                and key in stored_profile_hashes
            ):
                profile["kiosk_pin_hash"] = stored_profile_hashes[key]
            elif not isinstance(cand_hash, str) or not cand_hash.strip():
                profile.pop("kiosk_pin_hash", None)

    return merged


def prepare_bootstrap_payload(
    config: dict[str, Any],
    ha_user: Any,
    hass: HomeAssistant | None,
) -> dict[str, Any]:
    """Filter, normalize, and sanitize Schwirl config for the Web Dashboard bootstrap."""
    from .http_api import resolve_served_config

    filtered = filter_config_for_user(config, ha_user)
    normalized = resolve_served_config(filtered, hass, strip_internal=False)
    return replace_pin_hashes_with_flags(normalized)
