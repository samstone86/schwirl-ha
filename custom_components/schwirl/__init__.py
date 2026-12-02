"""Schwirl Home Assistant custom integration entry point."""

from __future__ import annotations

from pathlib import Path

from homeassistant.components import frontend, panel_custom
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant

try:
    from homeassistant.auth.const import GROUP_ID_USER
except ImportError:  # pragma: no cover - fallback when auth.const is unavailable
    GROUP_ID_USER = "system-users"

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
    KIOSK_SYSTEM_USER_NAME,
    NAME,
    PANEL_ICON,
    PANEL_URL_PATH,
    PANEL_WEBCOMPONENT,
    STATIC_FRONTEND_URL,
    VERSION,
)
from .http_api import SchwirlConfigView, get_active_music_assistant_entries
from .kiosk_api import SchwirlKioskPairView, SchwirlKioskWsView
from .kiosk_devices import KioskDeviceRegistry
from .presence import SchwirlPresenceTracker
from .services import async_register_services, async_unregister_services
from .storage import SchwirlConfigStore
from .websocket_api import async_register_websocket_commands

PLATFORMS: list[Platform] = [Platform.BINARY_SENSOR]


async def _async_ensure_kiosk_system_user(
    hass: HomeAssistant,
    kiosk_registry: KioskDeviceRegistry,
) -> str | None:
    """Ensure the dedicated non-admin 'Schwirl Kiosk' system user exists and persist its ID."""
    auth = getattr(hass, "auth", None)
    if auth is None:
        return None

    saved_uid = kiosk_registry.get_kiosk_user_id()
    if saved_uid and hasattr(auth, "async_get_user"):
        existing = await auth.async_get_user(saved_uid)
        if existing is not None and getattr(existing, "is_active", True):
            return saved_uid

    if not hasattr(auth, "async_create_system_user"):
        return saved_uid

    user = await auth.async_create_system_user(
        KIOSK_SYSTEM_USER_NAME,
        group_ids=[GROUP_ID_USER],
    )
    user_id = getattr(user, "id", None) if user is not None else None
    if isinstance(user_id, str) and user_id.strip():
        await kiosk_registry.async_set_kiosk_user_id(user_id.strip())
        return user_id.strip()
    return None


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Set up Schwirl from a config entry."""
    store = SchwirlConfigStore(hass)
    await store.async_load()

    kiosk_registry = KioskDeviceRegistry(hass)
    await kiosk_registry.async_load()
    await _async_ensure_kiosk_system_user(hass, kiosk_registry)

    offline_timeout = int(
        entry.options.get(CONF_OFFLINE_TIMEOUT_SECONDS, DEFAULT_OFFLINE_TIMEOUT_SECONDS)
    )
    presence = SchwirlPresenceTracker(hass, offline_timeout_seconds=offline_timeout)
    presence.start(store.profile_device_ids())

    hass.data.setdefault(DOMAIN, {})
    hass.data[DOMAIN][entry.entry_id] = {
        "store": store,
        "presence": presence,
        "kiosk_registry": kiosk_registry,
        "kiosk_sessions": set(),
        "panel_registered": False,
        "dashboard_panel_registered": False,
    }

    if not hass.data.get(f"{DOMAIN}_http_registered"):
        hass.http.register_view(SchwirlConfigView(store, hass))
        hass.http.register_view(SchwirlKioskPairView(hass))
        hass.http.register_view(SchwirlKioskWsView(hass))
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
        for session in list(runtime.get("kiosk_sessions") or ()):
            await session.close(code=1001, reason="Integration unloading")
        presence: SchwirlPresenceTracker = runtime["presence"]
        presence.stop()
        if runtime.get("panel_registered"):
            frontend.async_remove_panel(hass, PANEL_URL_PATH)
        if runtime.get("dashboard_panel_registered"):
            frontend.async_remove_panel(hass, DASHBOARD_PANEL_URL_PATH)

    if not hass.data.get(DOMAIN):
        async_unregister_services(hass)

    return unload_ok


async def async_remove_entry(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Delete the 'Schwirl Kiosk' system user and kiosk storage when entry is removed."""
    runtime = hass.data.get(DOMAIN, {}).get(entry.entry_id)
    kiosk_registry: KioskDeviceRegistry | None = (
        runtime.get("kiosk_registry") if isinstance(runtime, dict) else None
    )
    if isinstance(runtime, dict):
        for session in list(runtime.get("kiosk_sessions") or ()):
            await session.close(code=1001, reason="Integration removed")

    if kiosk_registry is None:
        kiosk_registry = KioskDeviceRegistry(hass)
        await kiosk_registry.async_load()

    kiosk_user_id = kiosk_registry.get_kiosk_user_id()
    auth = getattr(hass, "auth", None)
    if (
        kiosk_user_id
        and auth is not None
        and hasattr(auth, "async_get_user")
        and hasattr(auth, "async_remove_user")
    ):
        user = await auth.async_get_user(kiosk_user_id)
        if user is not None:
            await auth.async_remove_user(user)

    await kiosk_registry.async_remove_storage()
