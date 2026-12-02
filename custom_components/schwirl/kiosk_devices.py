"""Persistent registry for paired Schwirl Web/PWA kiosk devices and in-memory pairing codes."""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import inspect
import re
import secrets
import time
from typing import Any
import uuid

from homeassistant.core import CALLBACK_TYPE, HomeAssistant
from homeassistant.helpers.storage import Store

from .const import (
    KIOSK_DEVICES_STORAGE_KEY,
    KIOSK_DEVICES_STORAGE_VERSION,
    KIOSK_PAIRING_ALPHABET,
    KIOSK_PAIRING_CODE_LENGTH,
    KIOSK_PAIRING_MAX_PENDING,
    KIOSK_PAIRING_TTL_SECONDS,
    KIOSK_TOUCH_THROTTLE_SECONDS,
)

RevocationListener = Callable[[str], Any | Awaitable[Any]]

_CODE_STRIP_RE = re.compile(r"[\s-]+")
_MAX_DEVICE_NAME_LENGTH = 80


def _now_utc() -> datetime:
    return datetime.now(timezone.utc).replace(microsecond=0)


def _to_iso_z(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _sha256_hex(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def public_device_dict(record: dict[str, Any]) -> dict[str, Any]:
    """Return a sanitized kiosk device dictionary with token_hash stripped."""
    return {
        "id": record["id"],
        "name": record["name"],
        "profile_device_id": record["profile_device_id"],
        "created_at": record["created_at"],
        "last_seen_at": record.get("last_seen_at"),
    }


@dataclass(slots=True)
class _PendingPairing:
    code_hash: str
    profile_device_id: str
    name: str
    created_by: str | None
    expires_at_mono: float
    expires_at_iso: str


class KioskDeviceRegistry:
    """Manages paired kiosk device tokens, ephemeral pairing codes, and system user ID."""

    def __init__(
        self,
        hass: HomeAssistant,
        time_fn: Callable[[], float] | None = None,
    ) -> None:
        self._hass = hass
        self._store: Store[dict[str, Any]] = Store(
            hass,
            KIOSK_DEVICES_STORAGE_VERSION,
            KIOSK_DEVICES_STORAGE_KEY,
        )
        self._time_fn: Callable[[], float] = time_fn or time.monotonic
        self._kiosk_user_id: str | None = None
        self._devices: list[dict[str, Any]] = []
        self._pending_pairings: list[_PendingPairing] = []
        self._last_touch_persisted: dict[str, float] = {}
        self._revocation_listeners: list[RevocationListener] = []

    async def async_load(self) -> dict[str, Any]:
        """Load persisted kiosk user ID and paired device records from HA Store."""
        raw = await self._store.async_load()
        if isinstance(raw, dict):
            uid = raw.get("kiosk_user_id")
            self._kiosk_user_id = uid.strip() if isinstance(uid, str) and uid.strip() else None
            raw_devices = raw.get("devices")
            loaded_devices: list[dict[str, Any]] = []
            if isinstance(raw_devices, list):
                for item in raw_devices:
                    if not isinstance(item, dict):
                        continue
                    dev_id = item.get("id")
                    name = item.get("name")
                    profile_id = item.get("profile_device_id")
                    token_hash = item.get("token_hash")
                    created_at = item.get("created_at")
                    last_seen_at = item.get("last_seen_at")
                    if (
                        isinstance(dev_id, str)
                        and dev_id.strip()
                        and isinstance(name, str)
                        and isinstance(profile_id, str)
                        and profile_id.strip()
                        and isinstance(token_hash, str)
                        and len(token_hash) == 64
                    ):
                        loaded_devices.append(
                            {
                                "id": dev_id.strip(),
                                "name": name.strip() or profile_id.strip(),
                                "profile_device_id": profile_id.strip(),
                                "token_hash": token_hash,
                                "created_at": created_at
                                if isinstance(created_at, str) and created_at
                                else _to_iso_z(_now_utc()),
                                "last_seen_at": last_seen_at
                                if isinstance(last_seen_at, str) and last_seen_at
                                else None,
                            }
                        )
            self._devices = loaded_devices
        else:
            self._kiosk_user_id = None
            self._devices = []

        return {
            "kiosk_user_id": self._kiosk_user_id,
            "devices": self.list_devices(),
        }

    async def _async_save(self) -> None:
        payload = {
            "kiosk_user_id": self._kiosk_user_id,
            "devices": [dict(d) for d in self._devices],
        }
        await self._store.async_save(payload)

    def get_kiosk_user_id(self) -> str | None:
        """Return the persisted Home Assistant system user ID for kiosks, if set."""
        return self._kiosk_user_id

    async def async_set_kiosk_user_id(self, user_id: str | None) -> None:
        """Persist the Home Assistant system user ID used for kiosk service calls."""
        cleaned = user_id.strip() if isinstance(user_id, str) and user_id.strip() else None
        self._kiosk_user_id = cleaned
        await self._async_save()

    def _purge_expired_pairings(self, now_mono: float) -> None:
        self._pending_pairings = [
            entry for entry in self._pending_pairings if entry.expires_at_mono > now_mono
        ]

    async def async_create_pairing(
        self,
        profile_device_id: str,
        name: str,
        created_by: str | None = None,
    ) -> tuple[str, str]:
        """Create an in-memory single-use pairing code (XXXX-XXXX) and return (code, expires_at)."""
        if not isinstance(profile_device_id, str) or not profile_device_id.strip():
            raise ValueError("profile_device_id must be a non-empty string.")
        clean_profile_id = profile_device_id.strip()

        now_mono = self._time_fn()
        self._purge_expired_pairings(now_mono)
        if len(self._pending_pairings) >= KIOSK_PAIRING_MAX_PENDING:
            raise ValueError(
                f"Maximum of {KIOSK_PAIRING_MAX_PENDING} pending pairing codes reached."
            )

        clean_name = (
            name.strip()[:_MAX_DEVICE_NAME_LENGTH]
            if isinstance(name, str) and name.strip()
            else clean_profile_id
        )
        raw_code = "".join(
            secrets.choice(KIOSK_PAIRING_ALPHABET) for _ in range(KIOSK_PAIRING_CODE_LENGTH)
        )
        formatted_code = f"{raw_code[:4]}-{raw_code[4:]}"
        expires_at_iso = _to_iso_z(
            _now_utc() + timedelta(seconds=KIOSK_PAIRING_TTL_SECONDS)
        )
        self._pending_pairings.append(
            _PendingPairing(
                code_hash=_sha256_hex(raw_code),
                profile_device_id=clean_profile_id,
                name=clean_name,
                created_by=created_by.strip() if isinstance(created_by, str) and created_by.strip() else None,
                expires_at_mono=now_mono + KIOSK_PAIRING_TTL_SECONDS,
                expires_at_iso=expires_at_iso,
            )
        )
        return formatted_code, expires_at_iso

    async def async_redeem_pairing(
        self,
        code: str,
        client_name: str | None = None,
    ) -> tuple[dict[str, Any], str] | None:
        """Redeem a single-use pairing code and return (public_device_dict, plaintext_token)."""
        if not isinstance(code, str):
            return None
        normalized = _CODE_STRIP_RE.sub("", code).upper()
        if len(normalized) != KIOSK_PAIRING_CODE_LENGTH:
            return None
        if any(ch not in KIOSK_PAIRING_ALPHABET for ch in normalized):
            return None

        now_mono = self._time_fn()
        self._purge_expired_pairings(now_mono)
        if not self._pending_pairings:
            return None

        candidate_hash = _sha256_hex(normalized)
        matched_idx: int | None = None
        for idx, entry in enumerate(self._pending_pairings):
            if hmac.compare_digest(entry.code_hash, candidate_hash):
                matched_idx = idx

        if matched_idx is None:
            return None

        matched = self._pending_pairings.pop(matched_idx)
        token = secrets.token_urlsafe(32)
        final_name = (
            client_name.strip()[:_MAX_DEVICE_NAME_LENGTH]
            if isinstance(client_name, str) and client_name.strip()
            else matched.name
        )
        record: dict[str, Any] = {
            "id": uuid.uuid4().hex,
            "name": final_name,
            "profile_device_id": matched.profile_device_id,
            "token_hash": _sha256_hex(token),
            "created_at": _to_iso_z(_now_utc()),
            "last_seen_at": None,
        }
        self._devices.append(record)
        await self._async_save()
        return public_device_dict(record), token

    def authenticate(self, token: str) -> dict[str, Any] | None:
        """Verify a device token against all registered token hashes and return public dict."""
        if not isinstance(token, str) or not token or len(token) > 512:
            return None
        candidate_hash = _sha256_hex(token)
        matched: dict[str, Any] | None = None
        for device in self._devices:
            if hmac.compare_digest(device.get("token_hash", ""), candidate_hash):
                matched = device
        return public_device_dict(matched) if matched is not None else None

    async def async_revoke(self, kiosk_id: str) -> bool:
        """Revoke a paired kiosk device by ID, persist removal, and notify listeners."""
        if not isinstance(kiosk_id, str) or not kiosk_id.strip():
            return False
        target_id = kiosk_id.strip()
        target_idx: int | None = None
        for idx, device in enumerate(self._devices):
            if device["id"] == target_id:
                target_idx = idx
                break
        if target_idx is None:
            return False

        self._devices.pop(target_idx)
        self._last_touch_persisted.pop(target_id, None)
        await self._async_save()

        for listener in list(self._revocation_listeners):
            result = listener(target_id)
            if inspect.isawaitable(result):
                await result

        return True

    async def async_rename(self, kiosk_id: str, name: str) -> dict[str, Any] | None:
        """Rename a paired kiosk device and persist the change."""
        if not isinstance(name, str) or not name.strip():
            raise ValueError("Device name cannot be empty.")
        if not isinstance(kiosk_id, str) or not kiosk_id.strip():
            return None
        target_id = kiosk_id.strip()
        clean_name = name.strip()[:_MAX_DEVICE_NAME_LENGTH]
        for device in self._devices:
            if device["id"] == target_id:
                device["name"] = clean_name
                await self._async_save()
                return public_device_dict(device)
        return None

    def list_devices(self) -> list[dict[str, Any]]:
        """Return sanitized public metadata for all paired kiosk devices."""
        return [public_device_dict(device) for device in self._devices]

    async def async_touch(self, kiosk_id: str) -> None:
        """Update last_seen_at for kiosk_id and persist at most every 10 minutes."""
        if not isinstance(kiosk_id, str) or not kiosk_id.strip():
            return
        target_id = kiosk_id.strip()
        target: dict[str, Any] | None = None
        for device in self._devices:
            if device["id"] == target_id:
                target = device
                break
        if target is None:
            return

        target["last_seen_at"] = _to_iso_z(_now_utc())
        now_mono = self._time_fn()
        last_persisted = self._last_touch_persisted.get(target_id)
        if last_persisted is None or (now_mono - last_persisted) >= KIOSK_TOUCH_THROTTLE_SECONDS:
            self._last_touch_persisted[target_id] = now_mono
            await self._async_save()

    def add_revocation_listener(self, cb: RevocationListener) -> CALLBACK_TYPE:
        """Register a listener invoked with kiosk_id whenever a device is revoked."""
        self._revocation_listeners.append(cb)

        def _remove() -> None:
            if cb in self._revocation_listeners:
                self._revocation_listeners.remove(cb)

        return _remove

    async def async_remove_storage(self) -> None:
        """Clear in-memory state and delete persisted kiosk registry storage."""
        self._kiosk_user_id = None
        self._devices.clear()
        self._pending_pairings.clear()
        self._last_touch_persisted.clear()
        if hasattr(self._store, "async_remove"):
            await self._store.async_remove()
