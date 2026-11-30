"""Home Assistant service actions exposed by the Schwirl integration."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any
import uuid

import voluptuous as vol
from homeassistant.core import HomeAssistant, ServiceCall

from .const import (
    DOMAIN,
    EVENT_ALERT,
    EVENT_CONFIG_UPDATED,
    EVENT_DOORBELL_RING,
    EVENT_INTERCOM_SIGNAL,
    VALID_ALERT_CATEGORIES,
    VALID_ALERT_PRIORITIES,
)
from .storage import SchwirlConfigStore

SERVICE_RELOAD_CONFIG = "reload_config"
SERVICE_RING_DOORBELL = "ring_doorbell"
SERVICE_BROADCAST = "broadcast"
SERVICE_SEND_ALERT = "send_alert"


def _non_empty_str(value: Any) -> str:
    """Validate that a service string field is non-empty after stripping whitespace."""
    if not isinstance(value, str) or not value.strip():
        raise vol.Invalid("Value must be a non-empty string.")
    return value.strip()


SCHEMA_RELOAD_CONFIG = vol.Schema({vol.Optional("device_id"): str})
SCHEMA_RING_DOORBELL = vol.Schema({vol.Optional("camera_entity_id"): str})
SCHEMA_BROADCAST = vol.Schema(
    {
        vol.Optional("target_device_id", default="all"): str,
        vol.Optional("from_display_name", default="Home Assistant"): str,
    }
)
SCHEMA_SEND_ALERT = vol.Schema(
    {
        vol.Optional("title", default="Schwirl Alert"): str,
        vol.Required("message"): vol.All(str, _non_empty_str),
        vol.Optional("category", default="alert"): vol.In(sorted(VALID_ALERT_CATEGORIES)),
        vol.Optional("camera_entity_id"): str,
        vol.Optional("target_device_id", default="all"): str,
        vol.Optional("priority", default="high"): vol.In(sorted(VALID_ALERT_PRIORITIES)),
    }
)


def async_register_services(hass: HomeAssistant) -> None:
    """Register Schwirl domain services once."""
    async def _handle_reload_config(call: ServiceCall) -> None:
        entries = hass.data.get(DOMAIN, {})
        etag = None
        updated_at = None
        if entries:
            store: SchwirlConfigStore = next(iter(entries.values()))["store"]
            etag = store.etag
            updated_at = store.config.get("updated_at")
        hass.bus.async_fire(
            EVENT_CONFIG_UPDATED,
            {
                "device_id": call.data.get("device_id"),
                "etag": etag,
                "updated_at": updated_at,
            },
        )

    async def _handle_ring_doorbell(call: ServiceCall) -> None:
        payload: dict[str, Any] = {"source": "schwirl_service"}
        camera_entity_id = call.data.get("camera_entity_id")
        if camera_entity_id:
            payload["camera_entity_id"] = camera_entity_id
        hass.bus.async_fire(EVENT_DOORBELL_RING, payload)

    async def _handle_broadcast(call: ServiceCall) -> None:
        now_ms = int(datetime.now(timezone.utc).timestamp() * 1000)
        hass.bus.async_fire(
            EVENT_INTERCOM_SIGNAL,
            {
                "type": "broadcast",
                "call_id": f"ha-bc-{uuid.uuid4().hex[:10]}",
                "from_device_id": "home_assistant",
                "to_device_id": call.data.get("target_device_id", "all"),
                "from_display_name": call.data.get("from_display_name", "Home Assistant"),
                "timestamp_epoch_ms": now_ms,
            },
        )

    async def _handle_send_alert(call: ServiceCall) -> None:
        now_ms = int(datetime.now(timezone.utc).timestamp() * 1000)
        message = _non_empty_str(call.data.get("message"))

        raw_title = call.data.get("title")
        title = (
            raw_title.strip()
            if isinstance(raw_title, str) and raw_title.strip()
            else "Schwirl Alert"
        )

        category = call.data.get("category", "alert")
        if category not in VALID_ALERT_CATEGORIES:
            raise vol.Invalid(
                f"category must be one of {sorted(VALID_ALERT_CATEGORIES)}, got '{category}'."
            )

        priority = call.data.get("priority", "high")
        if priority not in VALID_ALERT_PRIORITIES:
            raise vol.Invalid(
                f"priority must be one of {sorted(VALID_ALERT_PRIORITIES)}, got '{priority}'."
            )

        raw_target = call.data.get("target_device_id")
        target_device_id = (
            raw_target.strip()
            if isinstance(raw_target, str) and raw_target.strip()
            else "all"
        )

        payload: dict[str, Any] = {
            "title": title,
            "message": message,
            "category": category,
            "target_device_id": target_device_id,
            "priority": priority,
            "timestamp_epoch_ms": now_ms,
        }
        raw_camera = call.data.get("camera_entity_id")
        if isinstance(raw_camera, str) and raw_camera.strip():
            payload["camera_entity_id"] = raw_camera.strip()

        hass.bus.async_fire(EVENT_ALERT, payload)

    registrations = (
        (SERVICE_RELOAD_CONFIG, _handle_reload_config, SCHEMA_RELOAD_CONFIG),
        (SERVICE_RING_DOORBELL, _handle_ring_doorbell, SCHEMA_RING_DOORBELL),
        (SERVICE_BROADCAST, _handle_broadcast, SCHEMA_BROADCAST),
        (SERVICE_SEND_ALERT, _handle_send_alert, SCHEMA_SEND_ALERT),
    )
    for service_name, handler, schema in registrations:
        if not hass.services.has_service(DOMAIN, service_name):
            hass.services.async_register(DOMAIN, service_name, handler, schema=schema)


def async_unregister_services(hass: HomeAssistant) -> None:
    """Remove Schwirl services when the last config entry unloads."""
    for service in (
        SERVICE_RELOAD_CONFIG,
        SERVICE_RING_DOORBELL,
        SERVICE_BROADCAST,
        SERVICE_SEND_ALERT,
    ):
        if hass.services.has_service(DOMAIN, service):
            hass.services.async_remove(DOMAIN, service)
