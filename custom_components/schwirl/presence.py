"""Live wall-panel heartbeat & online presence tracker for Schwirl."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any

from homeassistant.core import CALLBACK_TYPE, Event, HomeAssistant, callback
from homeassistant.helpers.event import async_call_later

from .const import DEFAULT_OFFLINE_TIMEOUT_SECONDS, EVENT_PANEL_HEARTBEAT


@dataclass(slots=True)
class PanelPresenceState:
    """Tracked runtime presence metadata for one Schwirl wall panel."""

    device_id: str
    is_online: bool = False
    last_seen_iso: str | None = None
    app_version: str | None = None
    form_factor: str | None = None
    is_device_owner: bool | None = None

    def as_dict(self) -> dict[str, Any]:
        """Serialize presence info for WebSocket UI responses."""
        return {
            "device_id": self.device_id,
            "is_online": self.is_online,
            "last_seen": self.last_seen_iso,
            "app_version": self.app_version,
            "form_factor": self.form_factor,
            "is_device_owner": self.is_device_owner,
        }


class SchwirlPresenceTracker:
    """Listens to `schwirl_panel_heartbeat` events and maintains per-panel online state."""

    def __init__(
        self,
        hass: HomeAssistant,
        offline_timeout_seconds: int = DEFAULT_OFFLINE_TIMEOUT_SECONDS,
    ) -> None:
        self._hass = hass
        self._offline_timeout_seconds = max(15, offline_timeout_seconds)
        self._states: dict[str, PanelPresenceState] = {}
        self._timers: dict[str, CALLBACK_TYPE] = {}
        self._listeners: list[Callable[[str, PanelPresenceState], None]] = []
        self._unsub_event: CALLBACK_TYPE | None = None

    def start(self, initial_device_ids: list[str]) -> None:
        """Start listening for heartbeat events and seed known device IDs."""
        for device_id in initial_device_ids:
            self._states.setdefault(device_id, PanelPresenceState(device_id=device_id))
        if self._unsub_event is None:
            self._unsub_event = self._hass.bus.async_listen(
                EVENT_PANEL_HEARTBEAT,
                self._handle_heartbeat_event,
            )

    def stop(self) -> None:
        """Cancel all active timers and remove the event bus listener."""
        if self._unsub_event is not None:
            self._unsub_event()
            self._unsub_event = None
        for cancel in list(self._timers.values()):
            cancel()
        self._timers.clear()
        self._listeners.clear()

    def register_profiles(self, device_ids: list[str]) -> list[str]:
        """Ensure every configured profile has a state entry; return newly added IDs."""
        added: list[str] = []
        for device_id in device_ids:
            if device_id not in self._states:
                self._states[device_id] = PanelPresenceState(device_id=device_id)
                added.append(device_id)
        return added

    def add_listener(
        self,
        listener: Callable[[str, PanelPresenceState], None],
    ) -> CALLBACK_TYPE:
        """Subscribe to presence updates; returns an unsubscribe callback."""
        self._listeners.append(listener)

        def _remove() -> None:
            if listener in self._listeners:
                self._listeners.remove(listener)

        return _remove

    def get_state(self, device_id: str) -> PanelPresenceState:
        """Return current presence state for device_id (default offline)."""
        return self._states.setdefault(device_id, PanelPresenceState(device_id=device_id))

    def snapshot_all(self) -> dict[str, dict[str, Any]]:
        """Return serializable presence snapshot for all known panels."""
        return {dev_id: state.as_dict() for dev_id, state in self._states.items()}

    @callback
    def _handle_heartbeat_event(self, event: Event) -> None:
        data = event.data or {}
        raw_device_id = data.get("device_id")
        if not isinstance(raw_device_id, str) or not raw_device_id.strip():
            return
        device_id = raw_device_id.strip()
        self.record_heartbeat(
            device_id=device_id,
            app_version=data.get("app_version") if isinstance(data.get("app_version"), str) else None,
            form_factor=data.get("form_factor") if isinstance(data.get("form_factor"), str) else None,
            is_device_owner=(
                data.get("is_device_owner")
                if isinstance(data.get("is_device_owner"), bool)
                else None
            ),
        )

    @callback
    def record_heartbeat(
        self,
        device_id: str,
        app_version: str | None = None,
        form_factor: str | None = None,
        is_device_owner: bool | None = None,
    ) -> PanelPresenceState:
        """Mark panel online and reset its offline watchdog timer."""
        now_iso = datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
        state = self._states.setdefault(device_id, PanelPresenceState(device_id=device_id))
        state.is_online = True
        state.last_seen_iso = now_iso
        if app_version is not None:
            state.app_version = app_version
        if form_factor is not None:
            state.form_factor = form_factor
        if is_device_owner is not None:
            state.is_device_owner = is_device_owner

        existing_timer = self._timers.pop(device_id, None)
        if existing_timer is not None:
            existing_timer()

        @callback
        def _mark_offline(_now: Any) -> None:
            self._timers.pop(device_id, None)
            current = self._states.get(device_id)
            if current is not None and current.is_online:
                current.is_online = False
                self._notify(device_id, current)

        self._timers[device_id] = async_call_later(
            self._hass,
            self._offline_timeout_seconds,
            _mark_offline,
        )
        self._notify(device_id, state)
        return state

    def _notify(self, device_id: str, state: PanelPresenceState) -> None:
        for listener in list(self._listeners):
            listener(device_id, state)
