"""Authenticated Home Assistant HTTP API serving Schwirl wall-panel configurations."""

from __future__ import annotations

from copy import deepcopy
from typing import Any

from aiohttp import web
from homeassistant.components.http import HomeAssistantView
from homeassistant.core import HomeAssistant

from .const import API_CONFIG_PATH, MUSIC_ASSISTANT_DOMAIN
from .security import filter_config_for_user, strip_internal_fields_for_android
from .storage import SchwirlConfigStore


def get_active_music_assistant_entries(hass: HomeAssistant | None) -> list[dict[str, str]]:
    """Discover active (non-disabled) Music Assistant config entries in Home Assistant."""
    if hass is None:
        return []
    config_entries = getattr(hass, "config_entries", None)
    if config_entries is None or not hasattr(config_entries, "async_entries"):
        return []

    active: list[dict[str, str]] = []
    for entry in config_entries.async_entries(MUSIC_ASSISTANT_DOMAIN):
        if getattr(entry, "disabled_by", None) is not None:
            continue
        entry_id = getattr(entry, "entry_id", None)
        if not isinstance(entry_id, str) or not entry_id.strip():
            continue
        title = getattr(entry, "title", None)
        active.append(
            {
                "entry_id": entry_id,
                "title": title if isinstance(title, str) and title.strip() else entry_id,
            }
        )
    return active


OPTIONAL_NULLABLE_STRING_KEYS = frozenset(
    {
        "theme_entity_id",
        "brightness_entity_id",
        "lux_sensor_entity_id",
        "global_dnd_entity_id",
        "dnd_entity_id",
        "default_camera_entity_id",
        "weather_entity_id",
        "indoor_temp_entity_id",
        "target_device_id",
        "icon",
        "live_stream_url",
        "mjpeg_fallback_url",
        "accent_seed_hex",
    }
)


def _normalize_optional_strings(obj: dict[str, Any]) -> None:
    """Convert blank optional string fields to None for strict Android deserialization."""
    for key in OPTIONAL_NULLABLE_STRING_KEYS:
        if key in obj and isinstance(obj[key], str) and not obj[key].strip():
            obj[key] = None


def _normalize_profile_for_android(profile: dict[str, Any]) -> None:
    """Normalize a DeviceProfile dict in-place to match Schwirl Android ConfigModels.kt."""
    _normalize_optional_strings(profile)
    pages = profile.get("pages")
    if not isinstance(pages, list):
        return
    for page in pages:
        if not isinstance(page, dict):
            continue
        max_cols = page.get("max_columns", 3)
        max_allowed_span = min(2, max_cols) if isinstance(max_cols, int) and max_cols >= 1 else 2
        tiles = page.get("tiles")
        if not isinstance(tiles, list):
            continue
        for tile in tiles:
            if not isinstance(tile, dict):
                continue
            _normalize_optional_strings(tile)
            raw_span = tile.pop("span", None)
            if "column_span" not in tile and isinstance(raw_span, int) and not isinstance(raw_span, bool):
                tile["column_span"] = max(1, min(max_allowed_span, raw_span))
            elif isinstance(tile.get("column_span"), int) and not isinstance(tile.get("column_span"), bool):
                tile["column_span"] = max(1, min(max_allowed_span, tile["column_span"]))

            if tile.get("type") == "light":
                raw_brightness = tile.pop("supports_brightness", None)
                if "supports_dimming" not in tile and isinstance(raw_brightness, bool):
                    tile["supports_dimming"] = raw_brightness
            elif tile.get("type") == "calendar":
                calendars = tile.get("calendars")
                if isinstance(calendars, list):
                    for cal in calendars:
                        if not isinstance(cal, dict):
                            continue
                        if isinstance(cal.get("entity_id"), str):
                            cal["entity_id"] = cal["entity_id"].strip()
                        for opt_key in ("label", "color_hex"):
                            if (
                                opt_key in cal
                                and isinstance(cal[opt_key], str)
                                and not cal[opt_key].strip()
                            ):
                                cal[opt_key] = None
                waste_sensors = tile.get("waste_sensors")
                if isinstance(waste_sensors, list):
                    for sensor in waste_sensors:
                        if not isinstance(sensor, dict):
                            continue
                        if isinstance(sensor.get("entity_id"), str):
                            sensor["entity_id"] = sensor["entity_id"].strip()
                        for opt_key in ("label", "color_hex", "icon"):
                            if (
                                opt_key in sensor
                                and isinstance(sensor[opt_key], str)
                                and not sensor[opt_key].strip()
                            ):
                                sensor[opt_key] = None


def _inject_music_assistant_entry(
    resolved: dict[str, Any],
    hass: HomeAssistant | None,
) -> None:
    """Auto-inject single active Music Assistant config_entry_id into served copy."""
    ma = resolved.get("music_assistant")
    if ma is not None and not isinstance(ma, dict):
        return

    enabled = True if ma is None else ma.get("enabled", True)
    configured_id = None if ma is None else ma.get("config_entry_id")
    is_empty_id = configured_id is None or (
        isinstance(configured_id, str) and not configured_id.strip()
    )

    if enabled is not True or not is_empty_id:
        return

    entries = get_active_music_assistant_entries(hass)
    if len(entries) != 1:
        return

    entry_id = entries[0]["entry_id"]
    if ma is None:
        resolved["music_assistant"] = {
            "enabled": True,
            "config_entry_id": entry_id,
            "default_enqueue": "play",
        }
    else:
        ma["config_entry_id"] = entry_id


def resolve_served_config(
    config: dict[str, Any],
    hass: HomeAssistant | None,
    *,
    strip_internal: bool = True,
) -> dict[str, Any]:
    """Return a served copy of config normalized for Schwirl Android panels.

    Never mutates the input dictionary. Performs:
    - Android schema normalization (`span` -> `column_span`, `supports_brightness` ->
      `supports_dimming`, blank optional entity/string fields -> `None`).
    - Resolves string `default_profile` (`device_id`) into the matching `DeviceProfile`
      object expected by Schwirl Android `DashboardConfig.defaultProfile`.
    - Zero-config `music_assistant.config_entry_id` auto-injection when enabled, blank,
      and exactly 1 active `music_assistant` config entry exists in Home Assistant.
    - Strips internal web/security fields (`kiosk_pin_hash`, `allowed_ha_users`,
      `enforce_entity_scope`) when `strip_internal` is True.
    """
    resolved = deepcopy(config)

    for section_key in ("theme", "intercom", "doorbell"):
        section = resolved.get(section_key)
        if isinstance(section, dict):
            _normalize_optional_strings(section)
    intercom = resolved.get("intercom")
    if isinstance(intercom, dict):
        if isinstance(intercom.get("peers"), list):
            for peer in intercom["peers"]:
                if isinstance(peer, dict):
                    _normalize_optional_strings(peer)
        if isinstance(intercom.get("ice_servers"), list):
            for server in intercom["ice_servers"]:
                if isinstance(server, dict):
                    urls = server.get("urls")
                    if isinstance(urls, list):
                        server["urls"] = [
                            u.strip() if isinstance(u, str) else u for u in urls
                        ]
                    for cred_key in ("username", "credential"):
                        if (
                            cred_key in server
                            and isinstance(server[cred_key], str)
                            and not server[cred_key].strip()
                        ):
                            server[cred_key] = None

    profiles = resolved.get("profiles")
    profiles_by_id: dict[str, dict[str, Any]] = {}
    if isinstance(profiles, list):
        for profile in profiles:
            if isinstance(profile, dict):
                _normalize_profile_for_android(profile)
                dev_id = profile.get("device_id")
                if isinstance(dev_id, str) and dev_id.strip():
                    profiles_by_id[dev_id.strip()] = profile

    default_profile = resolved.get("default_profile")
    if isinstance(default_profile, str):
        key = default_profile.strip()
        if key and key in profiles_by_id:
            resolved["default_profile"] = deepcopy(profiles_by_id[key])
        else:
            resolved["default_profile"] = None
    elif isinstance(default_profile, dict):
        _normalize_profile_for_android(default_profile)

    _inject_music_assistant_entry(resolved, hass)
    if strip_internal:
        return strip_internal_fields_for_android(resolved)
    return resolved


class SchwirlConfigView(HomeAssistantView):
    """Serve the active Schwirl configuration at `/api/schwirl/config` with Bearer auth."""

    url = API_CONFIG_PATH
    name = "api:schwirl:config"
    requires_auth = True

    def __init__(
        self,
        store: SchwirlConfigStore,
        hass: HomeAssistant | None = None,
    ) -> None:
        self._store = store
        self._hass = hass if hass is not None else getattr(store, "hass", None)

    async def get(self, request: web.Request) -> web.Response:
        """Return canonical Schwirl JSON config with strong ETag caching support."""
        hass = self._hass
        if hass is None:
            app = getattr(request, "app", None)
            if isinstance(app, dict):
                hass = app.get("hass")

        hass_user = (
            request.get("hass_user")
            if hasattr(request, "get") and callable(request.get)
            else getattr(request, "hass_user", None)
        )
        source_config = self._store.config
        if hass_user is not None:
            source_config = filter_config_for_user(source_config, hass_user)

        served_config = resolve_served_config(source_config, hass)
        current_etag = SchwirlConfigStore.compute_etag(served_config)
        client_etag = request.headers.get("If-None-Match")
        if client_etag and client_etag.strip() == current_etag:
            return web.Response(
                status=304,
                headers={
                    "ETag": current_etag,
                    "Cache-Control": "no-cache",
                },
            )

        body = SchwirlConfigStore.serialize_config_json(served_config)
        return web.Response(
            status=200,
            text=body,
            content_type="application/json",
            headers={
                "ETag": current_etag,
                "Cache-Control": "no-cache",
            },
        )
