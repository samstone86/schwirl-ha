"""Home Assistant WebSocket API commands powering the Schwirl sidebar editor."""

from __future__ import annotations

from typing import Any

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback

from .const import (
    API_CONFIG_PATH,
    DOMAIN,
    EVENT_CONFIG_UPDATED,
    EVENT_DOORBELL_RING,
    INTEGRATION_VERSION,
    presence_entity_id_for_device,
)
from .http_api import get_active_music_assistant_entries
from .presence import SchwirlPresenceTracker
from .storage import SchwirlConfigStore, build_default_config
from .validator import validate_config


def async_register_websocket_commands(hass: HomeAssistant) -> None:
    """Register all Schwirl WebSocket commands once per Home Assistant process."""
    if hass.data.get(f"{DOMAIN}_ws_registered"):
        return
    websocket_api.async_register_command(hass, ws_config_get)
    websocket_api.async_register_command(hass, ws_config_validate)
    websocket_api.async_register_command(hass, ws_config_save)
    websocket_api.async_register_command(hass, ws_config_reset)
    websocket_api.async_register_command(hass, ws_panels_list)
    websocket_api.async_register_command(hass, ws_test_doorbell)
    websocket_api.async_register_command(hass, ws_test_reload)
    hass.data[f"{DOMAIN}_ws_registered"] = True


def _get_runtime(hass: HomeAssistant) -> dict[str, Any] | None:
    entries = hass.data.get(DOMAIN)
    if not isinstance(entries, dict) or not entries:
        return None
    return next(iter(entries.values()))


def _known_entity_ids(hass: HomeAssistant) -> set[str]:
    return {state.entity_id for state in hass.states.async_all()}


@websocket_api.websocket_command({vol.Required("type"): "schwirl/config/get"})
@callback
def ws_config_get(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Return active Schwirl configuration, validation status, ETag, and panel presence."""
    runtime = _get_runtime(hass)
    if runtime is None:
        connection.send_error(msg["id"], "not_loaded", "Schwirl integration is not loaded.")
        return

    store: SchwirlConfigStore = runtime["store"]
    presence: SchwirlPresenceTracker = runtime["presence"]
    config = store.config
    report = validate_config(config, known_entity_ids=_known_entity_ids(hass))
    connection.send_result(
        msg["id"],
        {
            "integration_version": INTEGRATION_VERSION,
            "config": config,
            "etag": store.etag,
            "api_config_path": API_CONFIG_PATH,
            "validation": report.as_dict(),
            "presence": presence.snapshot_all(),
            "music_assistant_entries": get_active_music_assistant_entries(hass),
        },
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): "schwirl/config/validate",
        vol.Required("config"): dict,
    }
)
@callback
def ws_config_validate(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Validate a candidate Schwirl config live against schema rules and HA states."""
    report = validate_config(msg["config"], known_entity_ids=_known_entity_ids(hass))
    connection.send_result(msg["id"], report.as_dict())


@websocket_api.websocket_command(
    {
        vol.Required("type"): "schwirl/config/save",
        vol.Required("config"): dict,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_config_save(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Validate, atomically save config, sync presence entities, and push live reload."""
    runtime = _get_runtime(hass)
    if runtime is None:
        connection.send_error(msg["id"], "not_loaded", "Schwirl integration is not loaded.")
        return

    store: SchwirlConfigStore = runtime["store"]
    presence: SchwirlPresenceTracker = runtime["presence"]

    report = await store.async_save(
        msg["config"],
        known_entity_ids=_known_entity_ids(hass),
    )
    if not report.is_valid:
        connection.send_result(
            msg["id"],
            {
                "saved": False,
                "validation": report.as_dict(),
            },
        )
        return

    device_ids = store.profile_device_ids()
    presence.register_profiles(device_ids)
    sync_entities = runtime.get("sync_presence_entities")
    if callable(sync_entities):
        sync_entities(device_ids)

    hass.bus.async_fire(
        EVENT_CONFIG_UPDATED,
        {
            "etag": store.etag,
            "updated_at": store.config.get("updated_at"),
            "device_id": None,
        },
    )

    connection.send_result(
        msg["id"],
        {
            "saved": True,
            "config": store.config,
            "etag": store.etag,
            "validation": report.as_dict(),
        },
    )


@websocket_api.websocket_command({vol.Required("type"): "schwirl/config/reset"})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_config_reset(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Reset Schwirl config to clean built-in starter defaults."""
    runtime = _get_runtime(hass)
    if runtime is None:
        connection.send_error(msg["id"], "not_loaded", "Schwirl integration is not loaded.")
        return

    store: SchwirlConfigStore = runtime["store"]
    default_cfg = build_default_config()
    report = await store.async_save(default_cfg, known_entity_ids=_known_entity_ids(hass))
    hass.bus.async_fire(
        EVENT_CONFIG_UPDATED,
        {"etag": store.etag, "updated_at": store.config.get("updated_at"), "device_id": None},
    )
    connection.send_result(
        msg["id"],
        {
            "saved": report.is_valid,
            "config": store.config,
            "etag": store.etag,
            "validation": report.as_dict(),
        },
    )


@websocket_api.websocket_command({vol.Required("type"): "schwirl/panels/list"})
@callback
def ws_panels_list(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Return configured panels merged with live presence status."""
    runtime = _get_runtime(hass)
    if runtime is None:
        connection.send_error(msg["id"], "not_loaded", "Schwirl integration is not loaded.")
        return

    store: SchwirlConfigStore = runtime["store"]
    presence: SchwirlPresenceTracker = runtime["presence"]
    panels: list[dict[str, Any]] = []
    for profile in store.config.get("profiles", []):
        dev_id = profile.get("device_id", "")
        state = presence.get_state(dev_id)
        panels.append(
            {
                "device_id": dev_id,
                "display_name": profile.get("display_name", dev_id),
                "form_factor": profile.get("form_factor", "expanded"),
                "presence_entity_id": presence_entity_id_for_device(dev_id),
                **state.as_dict(),
            }
        )
    connection.send_result(msg["id"], {"panels": panels})


@websocket_api.websocket_command(
    {
        vol.Required("type"): "schwirl/test/doorbell",
        vol.Optional("camera_entity_id"): str,
    }
)
@websocket_api.require_admin
@callback
def ws_test_doorbell(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Fire a test `kiosk_doorbell_ring` event so all panels preview the doorbell modal."""
    runtime = _get_runtime(hass)
    default_cam = None
    if runtime is not None:
        store: SchwirlConfigStore = runtime["store"]
        default_cam = store.config.get("doorbell", {}).get("default_camera_entity_id")

    camera_id = msg.get("camera_entity_id") or default_cam
    payload: dict[str, Any] = {"source": "schwirl_admin_test"}
    if camera_id:
        payload["camera_entity_id"] = camera_id

    hass.bus.async_fire(EVENT_DOORBELL_RING, payload)
    connection.send_result(msg["id"], {"triggered": True, "payload": payload})


@websocket_api.websocket_command(
    {
        vol.Required("type"): "schwirl/test/reload",
        vol.Optional("device_id"): str,
    }
)
@websocket_api.require_admin
@callback
def ws_test_reload(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Push an immediate `schwirl_config_updated` reload signal to all or one panel."""
    runtime = _get_runtime(hass)
    if runtime is None:
        connection.send_error(msg["id"], "not_loaded", "Schwirl integration is not loaded.")
        return

    store: SchwirlConfigStore = runtime["store"]
    payload = {
        "etag": store.etag,
        "updated_at": store.config.get("updated_at"),
        "device_id": msg.get("device_id") or None,
    }
    hass.bus.async_fire(EVENT_CONFIG_UPDATED, payload)
    connection.send_result(msg["id"], {"pushed": True, "payload": payload})
