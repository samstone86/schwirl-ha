"""Authenticated Home Assistant HTTP API serving Schwirl wall-panel configurations."""

from __future__ import annotations

from copy import deepcopy
from typing import Any

from aiohttp import web
from homeassistant.components.http import HomeAssistantView
from homeassistant.core import HomeAssistant

from .const import API_CONFIG_PATH, MUSIC_ASSISTANT_DOMAIN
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


def resolve_served_config(
    config: dict[str, Any],
    hass: HomeAssistant | None,
) -> dict[str, Any]:
    """Return a served copy of config with zero-config Music Assistant entry auto-injection.

    Never mutates the input dictionary. Auto-injects `config_entry_id` only when:
    - `music_assistant.enabled` is True (or `music_assistant` is omitted),
    - `music_assistant.config_entry_id` is None or blank, and
    - exactly 1 active `music_assistant` config entry exists in Home Assistant.
    """
    resolved = deepcopy(config)
    ma = resolved.get("music_assistant")
    if ma is not None and not isinstance(ma, dict):
        return resolved

    enabled = True if ma is None else ma.get("enabled", True)
    configured_id = None if ma is None else ma.get("config_entry_id")
    is_empty_id = configured_id is None or (
        isinstance(configured_id, str) and not configured_id.strip()
    )

    if enabled is not True or not is_empty_id:
        return resolved

    entries = get_active_music_assistant_entries(hass)
    if len(entries) != 1:
        return resolved

    entry_id = entries[0]["entry_id"]
    if ma is None:
        resolved["music_assistant"] = {
            "enabled": True,
            "config_entry_id": entry_id,
            "default_enqueue": "play",
        }
    else:
        ma["config_entry_id"] = entry_id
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

        served_config = resolve_served_config(self._store.config, hass)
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
