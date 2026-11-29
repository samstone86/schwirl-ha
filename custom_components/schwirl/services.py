"""Home Assistant service actions exposed by the Schwirl integration."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any
import uuid

import voluptuous as vol
from homeassistant.core import HomeAssistant, ServiceCall

from .const import (
    DOMAIN,
    EVENT_CONFIG_UPDATED,
    EVENT_DOORBELL_RING,
    EVENT_INTERCOM_SIGNAL,
)
from .storage import SchwirlConfigStore

SERVICE_RELOAD_CONFIG = "reload_config"
SERVICE_RING_DOORBELL = "ring_doorbell"
SERVICE_BROADCAST = "broadcast"

SCHEMA_RELOAD_CONFIG = vol.Schema({vol.Optional("device_id"): str})
SCHEMA_RING_DOORBELL = vol.Schema({vol.Optional("camera_entity_id"): str})
SCHEMA_BROADCAST = vol.Schema(
    {
        vol.Optional("target_device_id", default="all"): str,
        vol.Optional("from_display_name", default="Home Assistant"): str,
    }
)


def async_register_services(hass: HomeAssistant) -> None:
    """Register Schwirl domain services once."""
    if hass.services.has_service(DOMAIN, SERVICE_RELOAD_CONFIG):
        return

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

    hass.services.async_register(
        DOMAIN, SERVICE_RELOAD_CONFIG, _handle_reload_config, schema=SCHEMA_RELOAD_CONFIG
    )
    hass.services.async_register(
        DOMAIN, SERVICE_RING_DOORBELL, _handle_ring_doorbell, schema=SCHEMA_RING_DOORBELL
    )
    hass.services.async_register(
        DOMAIN, SERVICE_BROADCAST, _handle_broadcast, schema=SCHEMA_BROADCAST
    )


def async_unregister_services(hass: HomeAssistant) -> None:
    """Remove Schwirl services when the last config entry unloads."""
    for service in (SERVICE_RELOAD_CONFIG, SERVICE_RING_DOORBELL, SERVICE_BROADCAST):
        if hass.services.has_service(DOMAIN, service):
            hass.services.async_remove(DOMAIN, service)
