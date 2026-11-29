"""Binary sensor platform exposing live online presence for every Schwirl wall panel."""

from __future__ import annotations

from typing import Any

from homeassistant.components.binary_sensor import (
    BinarySensorDeviceClass,
    BinarySensorEntity,
)
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import CALLBACK_TYPE, HomeAssistant, callback
from homeassistant.helpers.device_registry import DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .const import DOMAIN, normalize_device_slug
from .presence import PanelPresenceState, SchwirlPresenceTracker
from .storage import SchwirlConfigStore


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Set up Schwirl panel presence binary sensors for all configured profiles."""
    runtime = hass.data[DOMAIN][entry.entry_id]
    store: SchwirlConfigStore = runtime["store"]
    presence: SchwirlPresenceTracker = runtime["presence"]

    created_ids: set[str] = set()

    def _build_entities_for(device_ids: list[str]) -> list[SchwirlPanelOnlineBinarySensor]:
        entities: list[SchwirlPanelOnlineBinarySensor] = []
        for device_id in device_ids:
            if device_id in created_ids:
                continue
            created_ids.add(device_id)
            entities.append(
                SchwirlPanelOnlineBinarySensor(
                    entry_id=entry.entry_id,
                    device_id=device_id,
                    display_name=_resolve_display_name(store, device_id),
                    presence=presence,
                )
            )
        return entities

    initial_entities = _build_entities_for(store.profile_device_ids())
    if initial_entities:
        async_add_entities(initial_entities)

    @callback
    def _ensure_sensors_for_profiles(device_ids: list[str]) -> None:
        new_entities = _build_entities_for(device_ids)
        if new_entities:
            async_add_entities(new_entities)

    runtime["sync_presence_entities"] = _ensure_sensors_for_profiles


def _resolve_display_name(store: SchwirlConfigStore, device_id: str) -> str:
    for profile in store.config.get("profiles", []):
        if isinstance(profile, dict) and profile.get("device_id") == device_id:
            name = profile.get("display_name")
            if isinstance(name, str) and name.strip():
                return name.strip()
    return device_id


class SchwirlPanelOnlineBinarySensor(BinarySensorEntity):
    """Represents whether a Schwirl wall panel is actively connected to Home Assistant."""

    _attr_device_class = BinarySensorDeviceClass.CONNECTIVITY
    _attr_has_entity_name = False
    _attr_should_poll = False

    def __init__(
        self,
        entry_id: str,
        device_id: str,
        display_name: str,
        presence: SchwirlPresenceTracker,
    ) -> None:
        self._device_id = device_id
        self._presence = presence
        self._unsub: CALLBACK_TYPE | None = None

        slug = normalize_device_slug(device_id)
        self._attr_unique_id = f"{entry_id}_{slug}_online"
        self._attr_name = f"Schwirl {display_name} Online"
        self.entity_id = f"binary_sensor.{DOMAIN}_{slug}_online"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, device_id)},
            name=f"Schwirl {display_name}",
            manufacturer="Schwirl",
            model="PoE Wall Panel",
        )

    @property
    def is_on(self) -> bool:
        """Return True while the panel has sent a recent heartbeat."""
        return self._presence.get_state(self._device_id).is_online

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        """Expose panel telemetry received in heartbeats."""
        state = self._presence.get_state(self._device_id)
        return {
            "device_id": self._device_id,
            "last_seen": state.last_seen_iso,
            "app_version": state.app_version,
            "form_factor": state.form_factor,
            "is_device_owner": state.is_device_owner,
        }

    async def async_added_to_hass(self) -> None:
        """Subscribe to live presence changes from SchwirlPresenceTracker."""

        @callback
        def _on_presence_update(updated_id: str, _state: PanelPresenceState) -> None:
            if updated_id == self._device_id:
                self.async_write_ha_state()

        self._unsub = self._presence.add_listener(_on_presence_update)

    async def async_will_remove_from_hass(self) -> None:
        """Cleanly detach listener on entity unload."""
        if self._unsub is not None:
            self._unsub()
            self._unsub = None
