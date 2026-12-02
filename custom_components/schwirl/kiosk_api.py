"""Isolated HTTP pairing and WebSocket relay API for Schwirl Web/PWA kiosks."""

from __future__ import annotations

import asyncio
from collections import deque
from collections.abc import Callable
from copy import deepcopy
from datetime import datetime
import inspect
import json
import time
from typing import Any

from aiohttp import web
from homeassistant.components.http import HomeAssistantView
from homeassistant.core import CALLBACK_TYPE, Context, Event, HomeAssistant, callback
from homeassistant.exceptions import (
    HomeAssistantError,
    ServiceNotFound,
    ServiceValidationError,
)
from homeassistant.helpers.event import async_track_state_change_event
import voluptuous as vol

try:
    from homeassistant.components.http.ban import process_wrong_login
except ImportError:  # pragma: no cover - fallback when ban helper is unavailable in minimal stubs

    async def process_wrong_login(request: web.Request) -> None:
        return None


from .const import (
    API_KIOSK_PAIR_PATH,
    API_KIOSK_WS_PATH,
    DOMAIN,
    EVENT_ALERT,
    EVENT_CONFIG_UPDATED,
    EVENT_DOORBELL_RING,
    EVENT_PANEL_HEARTBEAT,
    INTEGRATION_VERSION,
    KIOSK_PAIR_FAIL_MAX_ATTEMPTS,
    KIOSK_PAIR_FAIL_WINDOW_SECONDS,
    KIOSK_WS_AUTH_TIMEOUT_SECONDS,
    KIOSK_WS_MAX_MSG_SIZE,
    KIOSK_WS_RATE_LIMIT_PER_SEC,
    SCHEMA_VERSION,
)
from .http_api import resolve_served_config
from .kiosk_devices import KioskDeviceRegistry
from .scope_policy import ProfileScope, build_profile_scope
from .security import INTERNAL_FIELDS, PinRateLimiter, verify_pin
from .storage import SchwirlConfigStore
from .websocket_api import get_pin_rate_limiter

_NO_STORE_HEADERS = {"Cache-Control": "no-store"}


def _get_runtime(hass: HomeAssistant | None) -> dict[str, Any] | None:
    if hass is None:
        return None
    entries = hass.data.get(DOMAIN)
    if not isinstance(entries, dict) or not entries:
        return None
    return next(iter(entries.values()))


def _iso_or_none(value: Any) -> str | None:
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, str) and value:
        return value
    return None


def _serialize_state(state_obj: Any) -> dict[str, Any] | None:
    if state_obj is None:
        return None
    if hasattr(state_obj, "as_dict"):
        raw = state_obj.as_dict()
        if isinstance(raw, dict):
            return {
                "entity_id": raw.get("entity_id", getattr(state_obj, "entity_id", "")),
                "state": raw.get("state", getattr(state_obj, "state", "")),
                "attributes": dict(raw.get("attributes") or {}),
                "last_changed": _iso_or_none(raw.get("last_changed")),
                "last_updated": _iso_or_none(raw.get("last_updated")),
            }
    attrs = getattr(state_obj, "attributes", None)
    return {
        "entity_id": getattr(state_obj, "entity_id", ""),
        "state": getattr(state_obj, "state", ""),
        "attributes": dict(attrs) if isinstance(attrs, dict) else {},
        "last_changed": _iso_or_none(getattr(state_obj, "last_changed", None)),
        "last_updated": _iso_or_none(getattr(state_obj, "last_updated", None)),
    }


def _find_profile(config: dict[str, Any], device_id: str) -> dict[str, Any] | None:
    profiles = config.get("profiles")
    if not isinstance(profiles, list):
        return None
    for profile in profiles:
        if (
            isinstance(profile, dict)
            and isinstance(profile.get("device_id"), str)
            and profile["device_id"].strip() == device_id
        ):
            return profile
    return None


class _TokenBucket:
    """Simple monotonic token bucket for per-connection WebSocket command rate limiting."""

    def __init__(
        self,
        rate_per_sec: float,
        capacity: float,
        time_fn: Callable[[], float],
    ) -> None:
        self._rate = float(rate_per_sec)
        self._capacity = float(capacity)
        self._tokens = float(capacity)
        self._time_fn = time_fn
        self._last_ts = time_fn()

    def consume(self, amount: float = 1.0) -> bool:
        now = self._time_fn()
        elapsed = max(0.0, now - self._last_ts)
        self._last_ts = now
        self._tokens = min(self._capacity, self._tokens + elapsed * self._rate)
        if self._tokens < amount:
            return False
        self._tokens -= amount
        return True


class SchwirlKioskPairView(HomeAssistantView):
    """Unauthenticated HTTP POST view exchanging a single-use pairing code for a kiosk token."""

    url = API_KIOSK_PAIR_PATH
    name = "api:schwirl:kiosk:pair"
    requires_auth = False

    def __init__(
        self,
        hass: HomeAssistant | None = None,
        registry: KioskDeviceRegistry | None = None,
        time_fn: Callable[[], float] | None = None,
    ) -> None:
        self._hass = hass
        self._explicit_registry = registry
        self._time_fn = time_fn or time.monotonic
        self._fail_timestamps: deque[float] = deque()

    def _resolve_registry(self, request: web.Request) -> KioskDeviceRegistry | None:
        if self._explicit_registry is not None:
            return self._explicit_registry
        hass = self._hass
        if hass is None:
            app = getattr(request, "app", None)
            if isinstance(app, dict):
                hass = app.get("hass")
        runtime = _get_runtime(hass)
        return runtime.get("kiosk_registry") if runtime is not None else None

    async def post(self, request: web.Request) -> web.Response:
        """Redeem a pairing code and return a device token + public device record."""
        registry = self._resolve_registry(request)
        if registry is None:
            return web.json_response(
                {"error": "integration_not_loaded"},
                status=503,
                headers=_NO_STORE_HEADERS,
            )

        now = self._time_fn()
        cutoff = now - KIOSK_PAIR_FAIL_WINDOW_SECONDS
        while self._fail_timestamps and self._fail_timestamps[0] <= cutoff:
            self._fail_timestamps.popleft()

        if len(self._fail_timestamps) >= KIOSK_PAIR_FAIL_MAX_ATTEMPTS:
            return web.json_response(
                {"error": "too_many_requests"},
                status=429,
                headers=_NO_STORE_HEADERS,
            )

        try:
            payload = await request.json()
        except Exception:
            payload = None

        code = payload.get("code") if isinstance(payload, dict) else None
        client_name = payload.get("client_name") if isinstance(payload, dict) else None

        redeemed = None
        if isinstance(code, str) and code.strip():
            redeemed = await registry.async_redeem_pairing(
                code,
                client_name=client_name if isinstance(client_name, str) else None,
            )

        if redeemed is None:
            self._fail_timestamps.append(now)
            await process_wrong_login(request)
            return web.json_response(
                {"error": "invalid_pairing_code"},
                status=401,
                headers=_NO_STORE_HEADERS,
            )

        device_dict, token = redeemed
        return web.json_response(
            {"token": token, "device": device_dict},
            status=200,
            headers=_NO_STORE_HEADERS,
        )


class KioskSession:
    """Transport-agnostic isolated kiosk WebSocket session scoped to one DeviceProfile."""

    def __init__(
        self,
        hass: HomeAssistant,
        store: SchwirlConfigStore,
        registry: KioskDeviceRegistry,
        transport: Any,
        *,
        request: web.Request | None = None,
        sessions: set[KioskSession] | None = None,
        time_fn: Callable[[], float] | None = None,
        auth_timeout_seconds: float = KIOSK_WS_AUTH_TIMEOUT_SECONDS,
        pin_rate_limiter: PinRateLimiter | None = None,
    ) -> None:
        self._hass = hass
        self._store = store
        self._registry = registry
        self._transport = transport
        self._request = request
        self._sessions = sessions
        self._time_fn = time_fn or time.monotonic
        self._auth_timeout_seconds = float(auth_timeout_seconds)
        self._pin_rate_limiter = pin_rate_limiter

        self._authenticated = False
        self._closed = False
        self._device: dict[str, Any] | None = None
        self._rate_bucket = _TokenBucket(
            KIOSK_WS_RATE_LIMIT_PER_SEC,
            KIOSK_WS_RATE_LIMIT_PER_SEC,
            self._time_fn,
        )

        self._auth_timeout_task: asyncio.Task[None] | None = None
        self._bg_tasks: set[asyncio.Task[Any]] = set()
        self._unsub_revocation: CALLBACK_TYPE | None = None
        self._unsub_state: CALLBACK_TYPE | None = None
        self._unsub_bus: list[CALLBACK_TYPE] = []

    @property
    def authenticated(self) -> bool:
        return self._authenticated

    @property
    def closed(self) -> bool:
        return self._closed

    @property
    def device(self) -> dict[str, Any] | None:
        return dict(self._device) if self._device is not None else None

    async def start(self) -> None:
        """Send auth_required greeting and start the auth timeout guard."""
        if self._closed:
            return
        await self._safe_send_json({"type": "auth_required", "ha_version": "schwirl-kiosk"})
        if not self._closed and self._auth_timeout_task is None:
            self._auth_timeout_task = asyncio.create_task(self._auth_timeout_loop())

    async def _auth_timeout_loop(self) -> None:
        try:
            await asyncio.sleep(self._auth_timeout_seconds)
            if not self._authenticated and not self._closed:
                if self._request is not None:
                    await process_wrong_login(self._request)
                await self._safe_send_json(
                    {"type": "auth_invalid", "message": "Invalid device token"}
                )
                await self.close(code=4401, reason="Authentication timeout")
        except asyncio.CancelledError:
            return

    def _cancel_auth_timeout(self) -> None:
        task = self._auth_timeout_task
        self._auth_timeout_task = None
        if task is not None and not task.done():
            try:
                current = asyncio.current_task()
            except RuntimeError:
                current = None
            if task is not current:
                task.cancel()

    def _spawn_task(self, coro: Any) -> None:
        try:
            task = asyncio.create_task(coro)
        except RuntimeError:
            return
        self._bg_tasks.add(task)
        task.add_done_callback(self._bg_tasks.discard)

    async def _safe_send_json(self, payload: dict[str, Any]) -> None:
        if self._closed or self._transport is None:
            return
        if getattr(self._transport, "closed", False):
            return
        try:
            res = self._transport.send_json(payload)
            if inspect.isawaitable(res):
                await res
        except Exception:
            return

    async def _send_result(self, msg_id: int, result: Any) -> None:
        await self._safe_send_json(
            {"id": msg_id, "type": "result", "success": True, "result": result}
        )

    async def _send_error(self, msg_id: int, code: str, message: str) -> None:
        await self._safe_send_json(
            {
                "id": msg_id,
                "type": "result",
                "success": False,
                "error": {"code": code, "message": message},
            }
        )

    def _clear_subscriptions(self) -> None:
        if self._unsub_state is not None:
            self._unsub_state()
            self._unsub_state = None
        for unsub in self._unsub_bus:
            unsub()
        self._unsub_bus.clear()

    async def _handle_revocation(self, kiosk_id: str) -> None:
        if self._device is not None and kiosk_id == self._device.get("id"):
            await self.close(code=4401, reason="Device revoked")

    async def close(self, code: int = 1000, reason: str = "") -> None:
        """Close the session and clean up all HA listeners, timers, and registry callbacks."""
        if self._closed:
            return
        self._closed = True
        self._cancel_auth_timeout()
        self._clear_subscriptions()
        if self._unsub_revocation is not None:
            self._unsub_revocation()
            self._unsub_revocation = None
        if self._sessions is not None:
            self._sessions.discard(self)

        try:
            current = asyncio.current_task()
        except RuntimeError:
            current = None
        for task in list(self._bg_tasks):
            if not task.done() and task is not current:
                task.cancel()
        self._bg_tasks.clear()

        if self._transport is not None and hasattr(self._transport, "close"):
            if not getattr(self._transport, "closed", False):
                try:
                    res = self._transport.close(code=code, message=reason.encode("utf-8"))
                    if inspect.isawaitable(res):
                        await res
                except Exception:
                    pass

    def _resolve_profile_and_scope(
        self,
    ) -> tuple[dict[str, Any], dict[str, Any] | None, ProfileScope | None]:
        raw_config = self._store.config
        profile_id = self._device["profile_device_id"] if self._device else ""
        profile = _find_profile(raw_config, profile_id) if profile_id else None
        if profile is None:
            return raw_config, None, None
        scope = build_profile_scope(profile, raw_config, self._hass)
        return raw_config, profile, scope

    async def handle_message(self, msg: Any) -> None:
        """Process one decoded JSON message from the kiosk WebSocket transport."""
        if self._closed:
            return

        if not self._authenticated:
            self._cancel_auth_timeout()
            token = (
                msg.get("token")
                if isinstance(msg, dict) and msg.get("type") == "auth"
                else None
            )
            device = self._registry.authenticate(token) if isinstance(token, str) else None
            if device is None:
                if self._request is not None:
                    await process_wrong_login(self._request)
                await self._safe_send_json(
                    {"type": "auth_invalid", "message": "Invalid device token"}
                )
                await self.close(code=4401, reason="Invalid device token")
                return

            self._authenticated = True
            self._device = device
            if self._sessions is not None:
                self._sessions.add(self)
            self._unsub_revocation = self._registry.add_revocation_listener(
                self._handle_revocation
            )
            await self._safe_send_json({"type": "auth_ok", "device": dict(device)})
            self._hass.bus.async_fire(
                EVENT_PANEL_HEARTBEAT,
                {
                    "device_id": device["profile_device_id"],
                    "source": "web_kiosk",
                },
            )
            return

        if not isinstance(msg, dict):
            await self._send_error(0, "invalid_format", "Message must be a JSON object.")
            return

        msg_id = msg.get("id")
        msg_type = msg.get("type")
        if (
            not isinstance(msg_id, int)
            or isinstance(msg_id, bool)
            or not isinstance(msg_type, str)
            or not msg_type
        ):
            safe_id = msg_id if isinstance(msg_id, int) and not isinstance(msg_id, bool) else 0
            await self._send_error(
                safe_id,
                "invalid_format",
                "Command must include an integer 'id' and non-empty string 'type'.",
            )
            return

        if not self._rate_bucket.consume(1.0):
            await self._send_error(msg_id, "rate_limited", "Command rate limit exceeded.")
            return

        if msg_type == "bootstrap":
            await self._cmd_bootstrap(msg_id)
        elif msg_type == "get_states":
            await self._cmd_get_states(msg_id)
        elif msg_type == "subscribe":
            await self._cmd_subscribe(msg_id)
        elif msg_type == "call_service":
            await self._cmd_call_service(msg_id, msg)
        elif msg_type == "camera_stream":
            await self._cmd_camera_stream(msg_id, msg)
        elif msg_type == "verify_pin":
            await self._cmd_verify_pin(msg_id, msg)
        elif msg_type == "heartbeat":
            await self._cmd_heartbeat(msg_id, msg)
        else:
            await self._send_error(msg_id, "unknown_command", f"Unknown command '{msg_type}'.")

    async def _cmd_bootstrap(self, msg_id: int) -> None:
        assert self._device is not None
        profile_id = self._device["profile_device_id"]
        resolved = resolve_served_config(self._store.config, self._hass, strip_internal=False)
        raw_profile = _find_profile(resolved, profile_id)
        if raw_profile is None:
            await self._send_error(
                msg_id,
                "profile_not_found",
                f"Assigned profile '{profile_id}' no longer exists.",
            )
            await self.close(code=4404, reason="Profile not found")
            return

        raw_global_hash = resolved.get("kiosk_pin_hash")
        has_global_pin = isinstance(raw_global_hash, str) and bool(raw_global_hash.strip())

        sanitized_profile = deepcopy(raw_profile)
        raw_prof_hash = sanitized_profile.pop("kiosk_pin_hash", None)
        has_pin = isinstance(raw_prof_hash, str) and bool(raw_prof_hash.strip())
        for field in INTERNAL_FIELDS:
            sanitized_profile.pop(field, None)
        sanitized_profile["has_pin"] = has_pin

        raw_intercom = resolved.get("intercom")
        intercom_dict = raw_intercom if isinstance(raw_intercom, dict) else {}
        sanitized_peers: list[dict[str, Any]] = []
        raw_peers = intercom_dict.get("peers")
        if isinstance(raw_peers, list):
            for peer in raw_peers:
                if not isinstance(peer, dict):
                    continue
                sanitized_peers.append(
                    {
                        "device_id": peer.get("device_id"),
                        "display_name": peer.get("display_name"),
                        "room": peer.get("room"),
                        "allow_broadcast": bool(peer.get("allow_broadcast", False)),
                    }
                )

        intercom_payload = {
            "enabled": bool(intercom_dict.get("enabled", True)),
            "broadcast_chime_enabled": bool(intercom_dict.get("broadcast_chime_enabled", True)),
            "peers": sanitized_peers,
        }

        config_payload = {
            "schema_version": resolved.get("schema_version", SCHEMA_VERSION),
            "updated_at": resolved.get("updated_at"),
            "poll_interval_seconds": resolved.get("poll_interval_seconds", 300),
            "theme": resolved.get("theme", {}),
            "doorbell": resolved.get("doorbell", {}),
            "music_assistant": resolved.get("music_assistant"),
            "intercom": intercom_payload,
            "default_profile": None,
            "profiles": [sanitized_profile],
            "has_global_pin": has_global_pin,
        }

        await self._send_result(
            msg_id,
            {
                "config": config_payload,
                "has_global_pin": has_global_pin,
                "integration_version": INTEGRATION_VERSION,
                "kiosk": True,
                "device": dict(self._device),
            },
        )

    async def _cmd_get_states(self, msg_id: int) -> None:
        _, profile, scope = self._resolve_profile_and_scope()
        if profile is None or scope is None:
            await self._send_error(msg_id, "profile_not_found", "Assigned profile not found.")
            await self.close(code=4404, reason="Profile not found")
            return

        states_out: list[dict[str, Any]] = []
        for entity_id in sorted(scope.readable_entities):
            state_obj = self._hass.states.get(entity_id)
            serialized = _serialize_state(state_obj)
            if serialized is not None:
                states_out.append(serialized)
        await self._send_result(msg_id, states_out)

    async def _cmd_subscribe(self, msg_id: int) -> None:
        _, profile, scope = self._resolve_profile_and_scope()
        if profile is None or scope is None:
            await self._send_error(msg_id, "profile_not_found", "Assigned profile not found.")
            await self.close(code=4404, reason="Profile not found")
            return

        self._clear_subscriptions()
        self._unsub_state = async_track_state_change_event(
            self._hass,
            sorted(scope.readable_entities),
            self._on_state_change_event,
        )
        self._unsub_bus.append(
            self._hass.bus.async_listen(EVENT_DOORBELL_RING, self._on_targeted_event)
        )
        self._unsub_bus.append(
            self._hass.bus.async_listen(EVENT_ALERT, self._on_targeted_event)
        )
        self._unsub_bus.append(
            self._hass.bus.async_listen(EVENT_CONFIG_UPDATED, self._on_config_updated_event)
        )
        await self._send_result(msg_id, {"subscribed": True})

    @callback
    def _on_state_change_event(self, event: Event) -> None:
        if self._closed:
            return
        data = event.data or {}
        entity_id = data.get("entity_id")
        if not isinstance(entity_id, str) or not entity_id:
            return
        payload = {
            "type": "event",
            "event": {
                "event_type": "state_changed",
                "data": {
                    "entity_id": entity_id,
                    "new_state": _serialize_state(data.get("new_state")),
                    "old_state": _serialize_state(data.get("old_state")),
                },
            },
        }
        self._spawn_task(self._safe_send_json(payload))

    @callback
    def _on_targeted_event(self, event: Event) -> None:
        if self._closed or self._device is None:
            return
        data = dict(event.data or {})
        raw_target = data.get("target_device_id")
        target = raw_target.strip() if isinstance(raw_target, str) else ""
        own_profile_id = self._device["profile_device_id"]
        if target and target != "all" and target != own_profile_id:
            return
        payload = {
            "type": "event",
            "event": {
                "event_type": event.event_type,
                "data": data,
            },
        }
        self._spawn_task(self._safe_send_json(payload))

    @callback
    def _on_config_updated_event(self, event: Event) -> None:
        if self._closed or self._device is None:
            return
        own_profile_id = self._device["profile_device_id"]
        _, profile, scope = self._resolve_profile_and_scope()
        if profile is None or scope is None:
            self._spawn_task(self._handle_profile_removed())
            return

        if self._unsub_state is not None:
            self._unsub_state()
            self._unsub_state = None
        self._unsub_state = async_track_state_change_event(
            self._hass,
            sorted(scope.readable_entities),
            self._on_state_change_event,
        )

        data = event.data or {}
        raw_target = data.get("device_id")
        target = raw_target.strip() if isinstance(raw_target, str) else ""
        if not target or target == "all" or target == own_profile_id:
            payload = {
                "type": "event",
                "event": {
                    "event_type": EVENT_CONFIG_UPDATED,
                    "data": {
                        "etag": data.get("etag"),
                        "updated_at": data.get("updated_at"),
                        "device_id": own_profile_id,
                    },
                },
            }
            self._spawn_task(self._safe_send_json(payload))

    async def _handle_profile_removed(self) -> None:
        if self._closed:
            return
        await self._safe_send_json(
            {
                "type": "event",
                "event": {"event_type": "profile_removed", "data": {}},
            }
        )
        await self.close(code=4404, reason="Profile removed")

    async def _cmd_call_service(self, msg_id: int, msg: dict[str, Any]) -> None:
        _, profile, scope = self._resolve_profile_and_scope()
        if profile is None or scope is None:
            await self._send_error(msg_id, "profile_not_found", "Assigned profile not found.")
            await self.close(code=4404, reason="Profile not found")
            return

        domain = msg.get("domain")
        service = msg.get("service")
        raw_service_data = msg.get("service_data")
        raw_target = msg.get("target")

        service_data = dict(raw_service_data) if isinstance(raw_service_data, dict) else raw_service_data
        target = dict(raw_target) if isinstance(raw_target, dict) else raw_target

        error_reason = scope.check_call(domain, service, service_data, target)
        if error_reason is not None:
            await self._send_error(msg_id, "unauthorized", error_reason)
            return

        norm_domain = domain.strip().lower()
        norm_service = service.strip().lower()
        kiosk_user_id = self._registry.get_kiosk_user_id()
        context = Context(user_id=kiosk_user_id)

        try:
            result = await self._hass.services.async_call(
                norm_domain,
                norm_service,
                service_data if isinstance(service_data, dict) else {},
                target=(target or None) if isinstance(target, dict) else None,
                blocking=True,
                context=context,
                return_response=bool(msg.get("return_response", False)),
            )
        except ServiceNotFound:
            await self._send_error(
                msg_id,
                "service_call_failed",
                f"Service '{norm_domain}.{norm_service}' was not found.",
            )
            return
        except (ServiceValidationError, vol.Invalid):
            await self._send_error(
                msg_id,
                "service_validation_error",
                "Invalid service call parameters.",
            )
            return
        except HomeAssistantError:
            await self._send_error(msg_id, "service_call_failed", "Service call failed.")
            return
        except Exception:
            await self._send_error(msg_id, "service_call_failed", "Service call failed.")
            return

        await self._send_result(msg_id, {"response": result})

    async def _cmd_camera_stream(self, msg_id: int, msg: dict[str, Any]) -> None:
        _, profile, scope = self._resolve_profile_and_scope()
        if profile is None or scope is None:
            await self._send_error(msg_id, "profile_not_found", "Assigned profile not found.")
            await self.close(code=4404, reason="Profile not found")
            return

        raw_entity = msg.get("entity_id")
        entity_id = raw_entity.strip() if isinstance(raw_entity, str) else ""
        if not entity_id:
            await self._send_error(msg_id, "invalid_format", "entity_id must be a non-empty string.")
            return

        if entity_id not in scope.camera_entities:
            await self._send_error(
                msg_id,
                "unauthorized",
                f"Camera '{entity_id}' is not authorized for this kiosk profile.",
            )
            return

        try:
            from homeassistant.components.camera import async_request_stream

            url = await async_request_stream(self._hass, entity_id, "hls")
        except HomeAssistantError:
            await self._send_error(msg_id, "service_call_failed", "Unable to start camera stream.")
            return
        except Exception:
            await self._send_error(msg_id, "service_call_failed", "Unable to start camera stream.")
            return

        await self._send_result(msg_id, {"url": url})

    async def _cmd_verify_pin(self, msg_id: int, msg: dict[str, Any]) -> None:
        assert self._device is not None
        pin = msg.get("pin")
        if not isinstance(pin, str):
            await self._send_error(msg_id, "invalid_format", "pin must be a string.")
            return

        profile_id = self._device["profile_device_id"]
        raw_config = self._store.config
        profile = _find_profile(raw_config, profile_id)

        target_hash: str | None = None
        rate_key: tuple[str, ...] = ("global",)
        if profile is not None:
            p_hash = profile.get("kiosk_pin_hash")
            if isinstance(p_hash, str) and p_hash.strip():
                target_hash = p_hash
                rate_key = ("profile", profile_id)

        if target_hash is None:
            g_hash = raw_config.get("kiosk_pin_hash")
            if isinstance(g_hash, str) and g_hash.strip():
                target_hash = g_hash
                rate_key = ("global",)

        if target_hash is None:
            await self._send_result(
                msg_id,
                {"valid": False, "locked_seconds": 0, "configured": False},
            )
            return

        limiter = self._pin_rate_limiter or get_pin_rate_limiter()
        locked = limiter.locked_seconds(rate_key)
        if locked > 0:
            await self._send_result(
                msg_id,
                {"valid": False, "locked_seconds": locked, "configured": True},
            )
            return

        verified = await self._hass.async_add_executor_job(verify_pin, pin, target_hash)
        if verified:
            limiter.record_success(rate_key)
            await self._send_result(
                msg_id,
                {"valid": True, "locked_seconds": 0, "configured": True},
            )
            return

        locked_now = limiter.record_failure(rate_key)
        await self._send_result(
            msg_id,
            {"valid": False, "locked_seconds": locked_now, "configured": True},
        )

    async def _cmd_heartbeat(self, msg_id: int, msg: dict[str, Any]) -> None:
        assert self._device is not None
        profile_id = self._device["profile_device_id"]
        event_data: dict[str, Any] = {}
        meta = msg.get("metadata")
        if isinstance(meta, dict):
            for key in ("app_version", "form_factor", "is_device_owner"):
                if key in meta:
                    event_data[key] = meta[key]
        event_data["device_id"] = profile_id
        event_data["source"] = "web_kiosk"
        self._hass.bus.async_fire(EVENT_PANEL_HEARTBEAT, event_data)
        await self._registry.async_touch(self._device["id"])
        await self._send_result(msg_id, {"ok": True})

    async def run(self, ws: web.WebSocketResponse) -> None:
        """Drive the WebSocket receive loop until closed."""
        await self.start()
        try:
            async for raw_msg in ws:
                if self._closed:
                    break
                if raw_msg.type == web.WSMsgType.TEXT:
                    try:
                        decoded = json.loads(raw_msg.data)
                    except (ValueError, TypeError):
                        if not self._authenticated:
                            if self._request is not None:
                                await process_wrong_login(self._request)
                            await self._safe_send_json(
                                {"type": "auth_invalid", "message": "Invalid device token"}
                            )
                            await self.close(code=4401, reason="Invalid message")
                            break
                        await self._send_error(0, "invalid_json", "Invalid JSON payload.")
                        continue
                    await self.handle_message(decoded)
                elif raw_msg.type in (web.WSMsgType.CLOSE, web.WSMsgType.CLOSING, web.WSMsgType.CLOSED):
                    break
                elif raw_msg.type == web.WSMsgType.ERROR:
                    break
        finally:
            await self.close()


class SchwirlKioskWsView(HomeAssistantView):
    """Unauthenticated WebSocket relay endpoint at `/api/schwirl/kiosk/ws`."""

    url = API_KIOSK_WS_PATH
    name = "api:schwirl:kiosk:ws"
    requires_auth = False

    def __init__(self, hass: HomeAssistant | None = None) -> None:
        self._hass = hass

    async def get(self, request: web.Request) -> web.WebSocketResponse:
        """Upgrade to a WebSocket and bind an isolated KioskSession."""
        ws = web.WebSocketResponse(heartbeat=30, max_msg_size=KIOSK_WS_MAX_MSG_SIZE)
        await ws.prepare(request)

        hass = self._hass
        if hass is None:
            app = getattr(request, "app", None)
            if isinstance(app, dict):
                hass = app.get("hass")

        runtime = _get_runtime(hass)
        if (
            hass is None
            or runtime is None
            or "store" not in runtime
            or "kiosk_registry" not in runtime
        ):
            await ws.close(code=4503, message=b"Schwirl integration is not loaded")
            return ws

        sessions = runtime.setdefault("kiosk_sessions", set())
        session = KioskSession(
            hass=hass,
            store=runtime["store"],
            registry=runtime["kiosk_registry"],
            transport=ws,
            request=request,
            sessions=sessions,
        )
        await session.run(ws)
        return ws
