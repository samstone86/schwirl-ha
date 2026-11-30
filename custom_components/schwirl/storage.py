"""Persistent atomic storage for the canonical Schwirl dashboard configuration."""

from __future__ import annotations

from copy import deepcopy
from datetime import datetime, timezone
import hashlib
import json
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers.storage import Store

from .const import (
    EVENT_DOORBELL_RING,
    EVENT_INTERCOM_SIGNAL,
    SCHEMA_VERSION,
    STORAGE_KEY,
    STORAGE_VERSION,
)
from .validator import ValidationReport, validate_config


def build_default_config() -> dict[str, Any]:
    """Build a clean, valid starter configuration with Expanded, Medium, and Compact profiles."""
    now_iso = datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    return {
        "schema_version": SCHEMA_VERSION,
        "updated_at": now_iso,
        "poll_interval_seconds": 300,
        "default_profile": "hallway-main",
        "theme": {
            "mode": "adaptive",
            "theme_entity_id": None,
            "brightness_entity_id": None,
            "lux_sensor_entity_id": None,
            "day_start_hour": 7,
            "night_start_hour": 21,
            "day_brightness_percent": 85,
            "night_brightness_percent": 15,
            "night_lux_threshold": 30.0,
            "accent_seed_hex": "#E9A94B",
        },
        "intercom": {
            "enabled": True,
            "signal_event_name": EVENT_INTERCOM_SIGNAL,
            "ring_timeout_seconds": 20,
            "global_dnd_entity_id": None,
            "broadcast_chime_enabled": True,
            "ice_servers": [],
            "peers": [
                {
                    "device_id": "hallway-main",
                    "display_name": "Hallway",
                    "room": "Hallway",
                    "dnd_entity_id": None,
                    "allow_broadcast": True,
                },
                {
                    "device_id": "kitchen-mid",
                    "display_name": "Kitchen",
                    "room": "Kitchen",
                    "dnd_entity_id": None,
                    "allow_broadcast": True,
                },
                {
                    "device_id": "bedroom-mini",
                    "display_name": "Bedroom",
                    "room": "Bedroom",
                    "dnd_entity_id": None,
                    "allow_broadcast": False,
                },
            ],
        },
        "doorbell": {
            "event_name": EVENT_DOORBELL_RING,
            "default_camera_entity_id": None,
            "auto_dismiss_seconds": 60,
        },
        "music_assistant": {
            "enabled": True,
            "config_entry_id": None,
            "default_enqueue": "play",
        },
        "profiles": [
            {
                "device_id": "hallway-main",
                "display_name": "Hallway Panel",
                "form_factor": "expanded",
                "idle_timeout_seconds": 120,
                "idle_strategy": "backlight_zero",
                "cleaning_mode_seconds": 30,
                "dnd_entity_id": None,
                "default_page_id": "home",
                "pages": [
                    {
                        "id": "home",
                        "title": "Home",
                        "icon": "home",
                        "max_columns": 4,
                        "tiles": [
                            {
                                "type": "weather_clock",
                                "id": "clock_home",
                                "label": "Schwirl",
                                "column_span": 2,
                                "use_24h_clock": True,
                            },
                            {
                                "type": "light",
                                "id": "light_hallway",
                                "label": "Hallway Light",
                                "entity_id": "light.hallway",
                                "icon": "lightbulb",
                                "column_span": 1,
                                "supports_dimming": True,
                                "supports_color_temp": True,
                            },
                            {
                                "type": "intercom_shortcut",
                                "id": "intercom_broadcast_all",
                                "label": "Broadcast All",
                                "action": "broadcast",
                                "icon": "campaign",
                                "column_span": 1,
                            },
                        ],
                    }
                ],
            },
            {
                "device_id": "kitchen-mid",
                "display_name": "Kitchen Panel",
                "form_factor": "medium",
                "idle_timeout_seconds": 90,
                "idle_strategy": "backlight_zero",
                "cleaning_mode_seconds": 30,
                "dnd_entity_id": None,
                "default_page_id": "kitchen",
                "pages": [
                    {
                        "id": "kitchen",
                        "title": "Kitchen",
                        "icon": "kitchen",
                        "max_columns": 3,
                        "tiles": [
                            {
                                "type": "weather_clock",
                                "id": "clock_kitchen",
                                "label": "Kitchen",
                                "column_span": 2,
                                "use_24h_clock": True,
                            },
                            {
                                "type": "intercom_shortcut",
                                "id": "call_hallway",
                                "label": "Call Hallway",
                                "action": "call",
                                "target_device_id": "hallway-main",
                                "icon": "call",
                                "column_span": 1,
                            },
                        ],
                    }
                ],
            },
            {
                "device_id": "bedroom-mini",
                "display_name": "Bedroom Mini",
                "form_factor": "compact",
                "idle_timeout_seconds": 60,
                "idle_strategy": "backlight_zero",
                "cleaning_mode_seconds": 30,
                "dnd_entity_id": None,
                "default_page_id": "bedroom",
                "pages": [
                    {
                        "id": "bedroom",
                        "title": "Bedroom",
                        "icon": "bed",
                        "max_columns": 2,
                        "tiles": [
                            {
                                "type": "weather_clock",
                                "id": "clock_bedroom",
                                "label": "Bedroom",
                                "column_span": 2,
                                "use_24h_clock": True,
                            },
                            {
                                "type": "intercom_shortcut",
                                "id": "bedroom_dnd",
                                "label": "Do Not Disturb",
                                "action": "toggle_dnd",
                                "icon": "do_not_disturb_on",
                                "column_span": 2,
                            },
                        ],
                    }
                ],
            },
        ],
    }


class SchwirlConfigStore:
    """Manages atomic persistence, validation, and ETag computation for Schwirl config."""

    def __init__(self, hass: HomeAssistant) -> None:
        self._hass = hass
        self._store: Store[dict[str, Any]] = Store(hass, STORAGE_VERSION, STORAGE_KEY)
        self._config: dict[str, Any] = build_default_config()
        self._etag: str = self._compute_etag(self._config)

    @property
    def hass(self) -> HomeAssistant:
        """Return the Home Assistant instance backing this store."""
        return self._hass

    @property
    def config(self) -> dict[str, Any]:
        """Return a defensive copy of the currently active configuration."""
        return deepcopy(self._config)

    @property
    def etag(self) -> str:
        """Return the quoted strong ETag of the active configuration."""
        return self._etag

    def profile_device_ids(self) -> list[str]:
        """Return all configured panel device_ids in declaration order."""
        profiles = self._config.get("profiles", [])
        return [
            p["device_id"]
            for p in profiles
            if isinstance(p, dict) and isinstance(p.get("device_id"), str) and p["device_id"].strip()
        ]

    async def async_load(self) -> dict[str, Any]:
        """Load persisted configuration from `.storage/schwirl.config` or seed defaults."""
        stored = await self._store.async_load()
        if isinstance(stored, dict):
            report = validate_config(stored)
            if report.is_valid:
                self._config = stored
                self._etag = self._compute_etag(stored)
                return self.config
        self._config = build_default_config()
        self._etag = self._compute_etag(self._config)
        await self._store.async_save(self._config)
        return self.config

    async def async_save(
        self,
        new_config: dict[str, Any],
        known_entity_ids: set[str] | None = None,
    ) -> ValidationReport:
        """Validate and atomically persist a new configuration."""
        candidate = deepcopy(new_config)
        report = validate_config(candidate, known_entity_ids=known_entity_ids)
        if not report.is_valid:
            return report

        candidate["updated_at"] = (
            datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
        )
        await self._store.async_save(candidate)
        self._config = candidate
        self._etag = self._compute_etag(candidate)
        return report

    def serialize_json(self) -> str:
        """Return canonical UTF-8 JSON for HTTP delivery to Android panels."""
        return self.serialize_config_json(self._config)

    @staticmethod
    def serialize_config_json(config: dict[str, Any]) -> str:
        """Serialize any Schwirl config dictionary to canonical UTF-8 JSON."""
        return json.dumps(config, ensure_ascii=False, indent=2)

    @staticmethod
    def compute_etag(config: dict[str, Any]) -> str:
        """Compute a quoted strong ETag for a Schwirl configuration dictionary."""
        canonical = json.dumps(config, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
        digest = hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:16]
        return f'"{digest}"'

    @staticmethod
    def _compute_etag(config: dict[str, Any]) -> str:
        return SchwirlConfigStore.compute_etag(config)
