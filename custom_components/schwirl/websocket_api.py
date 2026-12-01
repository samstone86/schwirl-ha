"""Home Assistant WebSocket API commands powering the Schwirl sidebar editor."""

from __future__ import annotations

import re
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


_CALENDAR_WASTE_RE = re.compile(
    r"(?:waste|abfall|muell|müll|tonne|recycling|garbage|(?:^|[^a-z])bins?(?:$|[^a-z]))",
    re.IGNORECASE,
)
_WASTE_SENSOR_NAME_RE = re.compile(
    r"(?:waste|abfall|muell|müll|tonne|restmull|restmüll|biomull|biomüll|gelber|papier|recycling|garbage)",
    re.IGNORECASE,
)
_ISO_DATE_KEY_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _known_entity_ids(hass: HomeAssistant) -> set[str]:
    return {state.entity_id for state in hass.states.async_all()}


def _extract_friendly_name(state_obj: Any, entity_id: str) -> str:
    attrs = getattr(state_obj, "attributes", None)
    if isinstance(attrs, dict):
        friendly = attrs.get("friendly_name")
        if isinstance(friendly, str) and friendly.strip():
            return friendly.strip()
    name = getattr(state_obj, "name", None)
    if isinstance(name, str) and name.strip():
        return name.strip()
    return entity_id


def _parse_int_or_none(value: Any) -> int | None:
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        return int(value)
    if isinstance(value, str):
        trimmed = value.strip()
        if trimmed and (trimmed.isdigit() or (trimmed.startswith("-") and trimmed[1:].isdigit())):
            return int(trimmed)
    return None


def _extract_waste_next_date(attrs: dict[str, Any]) -> str | None:
    for key in ("next_date", "date", "next_collection", "next_pickup"):
        val = attrs.get(key)
        if isinstance(val, str) and val.strip():
            return val.strip()
    iso_keys = [
        key for key in attrs.keys() if isinstance(key, str) and _ISO_DATE_KEY_RE.match(key)
    ]
    if iso_keys:
        return min(iso_keys)
    return None


def discover_calendar_entities(hass: HomeAssistant) -> list[dict[str, Any]]:
    """Return all Home Assistant `calendar.*` entities with waste-calendar heuristic."""
    results: list[dict[str, Any]] = []
    for state_obj in hass.states.async_all():
        entity_id = getattr(state_obj, "entity_id", "")
        if not isinstance(entity_id, str) or not entity_id.startswith("calendar."):
            continue
        name = _extract_friendly_name(state_obj, entity_id)
        is_waste = bool(_CALENDAR_WASTE_RE.search(f"{entity_id} {name}"))
        results.append(
            {
                "entity_id": entity_id,
                "name": name,
                "is_waste_candidate": is_waste,
            }
        )
    results.sort(key=lambda item: item["entity_id"])
    return results


def discover_waste_sensor_candidates(hass: HomeAssistant) -> list[dict[str, Any]]:
    """Return `sensor.*` entities that resemble Waste Collection Schedule sensors."""
    results: list[dict[str, Any]] = []
    for state_obj in hass.states.async_all():
        entity_id = getattr(state_obj, "entity_id", "")
        if not isinstance(entity_id, str) or not entity_id.startswith("sensor."):
            continue
        attrs = getattr(state_obj, "attributes", None)
        attr_dict = attrs if isinstance(attrs, dict) else {}
        name = _extract_friendly_name(state_obj, entity_id)
        has_waste_attr = any(
            key in attr_dict and attr_dict[key] is not None
            for key in ("daysTo", "days", "days_to", "types")
        )
        matches_name = bool(_WASTE_SENSOR_NAME_RE.search(f"{entity_id} {name}"))
        if not (has_waste_attr or matches_name):
            continue

        raw_days = (
            attr_dict.get("daysTo")
            if "daysTo" in attr_dict
            else attr_dict.get("days")
            if "days" in attr_dict
            else attr_dict.get("days_to")
        )
        raw_state = getattr(state_obj, "state", None)
        results.append(
            {
                "entity_id": entity_id,
                "name": name,
                "state": "" if raw_state is None else str(raw_state),
                "days_to": _parse_int_or_none(raw_days),
                "next_date": _extract_waste_next_date(attr_dict),
            }
        )
    results.sort(key=lambda item: item["entity_id"])
    return results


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
            "calendar_entities": discover_calendar_entities(hass),
            "waste_sensor_candidates": discover_waste_sensor_candidates(hass),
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
