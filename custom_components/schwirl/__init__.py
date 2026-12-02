"""Schwirl Home Assistant custom integration entry point."""

from __future__ import annotations

from pathlib import Path

from homeassistant.components import frontend, panel_custom
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant

from .const import (
    CONF_OFFLINE_TIMEOUT_SECONDS,
    CONF_SHOW_DASHBOARD_PANEL,
    CONF_SHOW_SIDEBAR_PANEL,
    DASHBOARD_PANEL_ICON,
    DASHBOARD_PANEL_TITLE,
    DASHBOARD_PANEL_URL_PATH,
    DASHBOARD_PANEL_WEBCOMPONENT,
    DEFAULT_OFFLINE_TIMEOUT_SECONDS,
    DEFAULT_SHOW_DASHBOARD_PANEL,
    DEFAULT_SHOW_SIDEBAR_PANEL,
    DOMAIN,
    NAME,
    PANEL_ICON,
    PANEL_URL_PATH,
    PANEL_WEBCOMPONENT,
    STATIC_FRONTEND_URL,
    VERSION,
)
from .http_api import SchwirlConfigView, get_active_music_assistant_entries
from .presence import SchwirlPresenceTracker
from .services import async_register_services, async_unregister_services
from .storage import SchwirlConfigStore
from .websocket_api import async_register_websocket_commands

PLATFORMS: list[Platform] = [Platform.BINARY_SENSOR]


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Set up Schwirl from a config entry."""
    store = SchwirlConfigStore(hass)
    await store.async_load()

    offline_timeout = int(
        entry.options.get(CONF_OFFLINE_TIMEOUT_SECONDS, DEFAULT_OFFLINE_TIMEOUT_SECONDS)
    )
    presence = SchwirlPresenceTracker(hass, offline_timeout_seconds=offline_timeout)
    presence.start(store.profile_device_ids())

    hass.data.setdefault(DOMAIN, {})
    hass.data[DOMAIN][entry.entry_id] = {
        "store": store,
        "presence": presence,
        "panel_registered": False,
        "dashboard_panel_registered": False,
    }

    if not hass.data.get(f"{DOMAIN}_http_registered"):
        hass.http.register_view(SchwirlConfigView(store, hass))
        frontend_dir = Path(__file__).parent / "frontend"
        await hass.http.async_register_static_paths(
            [
                StaticPathConfig(
                    url_path=STATIC_FRONTEND_URL,
                    path=str(frontend_dir),
                    cache_headers=False,
                )
            ]
        )
        hass.data[f"{DOMAIN}_http_registered"] = True

    async_register_websocket_commands(hass)
    async_register_services(hass)

    show_sidebar = bool(entry.options.get(CONF_SHOW_SIDEBAR_PANEL, DEFAULT_SHOW_SIDEBAR_PANEL))
    if show_sidebar:
        await panel_custom.async_register_panel(
            hass,
            frontend_url_path=PANEL_URL_PATH,
            webcomponent_name=PANEL_WEBCOMPONENT,
            sidebar_title=NAME,
            sidebar_icon=PANEL_ICON,
            module_url=f"{STATIC_FRONTEND_URL}/schwirl-panel.js?v={VERSION}",
            require_admin=True,
            config={"version": VERSION},
        )
        hass.data[DOMAIN][entry.entry_id]["panel_registered"] = True

    show_dashboard = bool(
        entry.options.get(CONF_SHOW_DASHBOARD_PANEL, DEFAULT_SHOW_DASHBOARD_PANEL)
    )
    if show_dashboard:
        await panel_custom.async_register_panel(
            hass,
            frontend_url_path=DASHBOARD_PANEL_URL_PATH,
            webcomponent_name=DASHBOARD_PANEL_WEBCOMPONENT,
            sidebar_title=DASHBOARD_PANEL_TITLE,
            sidebar_icon=DASHBOARD_PANEL_ICON,
            module_url=f"{STATIC_FRONTEND_URL}/dashboard/schwirl-dashboard.js?v={VERSION}",
            require_admin=False,
            config={"version": VERSION},
        )
        hass.data[DOMAIN][entry.entry_id]["dashboard_panel_registered"] = True

    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    entry.async_on_unload(entry.add_update_listener(_async_reload_entry))
    return True


async def _async_reload_entry(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Reload Schwirl when options change."""
    await hass.config_entries.async_reload(entry.entry_id)


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Unload a Schwirl config entry cleanly."""
    unload_ok = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    runtime = hass.data.get(DOMAIN, {}).pop(entry.entry_id, None)
    if runtime is not None:
        presence: SchwirlPresenceTracker = runtime["presence"]
        presence.stop()
        if runtime.get("panel_registered"):
            frontend.async_remove_panel(hass, PANEL_URL_PATH)
        if runtime.get("dashboard_panel_registered"):
            frontend.async_remove_panel(hass, DASHBOARD_PANEL_URL_PATH)

    if not hass.data.get(DOMAIN):
        async_unregister_services(hass)

    return unload_ok
