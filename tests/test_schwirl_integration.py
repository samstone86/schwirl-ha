"""Unit tests for the Schwirl Home Assistant Marketplace integration."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
import re
import sys
import types
import unittest

REPO_ROOT = Path(__file__).resolve().parents[1]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))


def _install_ha_stubs() -> None:
    """Install lightweight Home Assistant module stubs so tests run locally on any OS."""
    if "homeassistant" in sys.modules:
        return

    ha = types.ModuleType("homeassistant")
    ha_core = types.ModuleType("homeassistant.core")
    ha_helpers = types.ModuleType("homeassistant.helpers")
    ha_storage = types.ModuleType("homeassistant.helpers.storage")
    ha_event = types.ModuleType("homeassistant.helpers.event")
    ha_components = types.ModuleType("homeassistant.components")
    ha_http = types.ModuleType("homeassistant.components.http")
    ha_ws = types.ModuleType("homeassistant.components.websocket_api")
    aiohttp_mod = types.ModuleType("aiohttp")
    web_mod = types.ModuleType("aiohttp.web")

    class FakeBus:
        def __init__(self) -> None:
            self.listeners: dict[str, list] = {}
            self.fired: list[tuple[str, dict]] = []

        def async_listen(self, event_type: str, listener):
            self.listeners.setdefault(event_type, []).append(listener)

            def _unsub() -> None:
                if listener in self.listeners.get(event_type, []):
                    self.listeners[event_type].remove(listener)

            return _unsub

        def async_fire(self, event_type: str, event_data: dict | None = None) -> None:
            data = event_data or {}
            self.fired.append((event_type, data))
            evt = types.SimpleNamespace(event_type=event_type, data=data)
            for fn in list(self.listeners.get(event_type, [])):
                fn(evt)

    class FakeConfigEntries:
        def __init__(self) -> None:
            self._entries_by_domain: dict[str, list] = {}
            self.forwarded_setups: list[tuple[object, list]] = []
            self.unloaded_platforms: list[tuple[object, list]] = []

        def set_entries(self, domain: str, entries: list) -> None:
            self._entries_by_domain[domain] = list(entries)

        def async_entries(self, domain: str | None = None) -> list:
            if domain is None:
                return [e for lst in self._entries_by_domain.values() for e in lst]
            return list(self._entries_by_domain.get(domain, []))

        async def async_forward_entry_setups(self, entry, platforms: list) -> None:
            self.forwarded_setups.append((entry, list(platforms)))

        async def async_unload_platforms(self, entry, platforms: list) -> bool:
            self.unloaded_platforms.append((entry, list(platforms)))
            return True

        async def async_reload(self, entry_id: str) -> None:
            return None

    class FakeServices:
        def __init__(self) -> None:
            self._handlers: dict[tuple[str, str], tuple[object, object | None]] = {}
            self.calls: list[dict] = []
            self.next_response: object = None

        def has_service(self, domain: str, service: str) -> bool:
            return (domain, service) in self._handlers

        def async_register(self, domain: str, service: str, handler, schema=None) -> None:
            self._handlers[(domain, service)] = (handler, schema)

        def async_remove(self, domain: str, service: str) -> None:
            self._handlers.pop((domain, service), None)

        async def async_call(
            self,
            domain: str,
            service: str,
            service_data: dict | None = None,
            *,
            target: dict | None = None,
            blocking: bool = False,
            context=None,
            return_response: bool = False,
        ):
            self.calls.append(
                {
                    "domain": domain,
                    "service": service,
                    "service_data": dict(service_data or {}),
                    "target": target,
                    "blocking": blocking,
                    "context": context,
                    "return_response": return_response,
                }
            )
            if (domain, service) in self._handlers:
                handler, schema = self._handlers[(domain, service)]
                data = dict(service_data or {})
                if callable(schema):
                    data = schema(data)
                call = types.SimpleNamespace(domain=domain, service=service, data=data)
                await handler(call)
            return self.next_response if return_response else None

    class FakeStates:
        def __init__(self) -> None:
            self._states: list = []

        def set_entity_ids(self, entity_ids: list[str]) -> None:
            self._states = [
                types.SimpleNamespace(
                    entity_id=eid,
                    state="on",
                    attributes={},
                    last_changed=None,
                    last_updated=None,
                )
                for eid in entity_ids
            ]

        def set_states(self, states: list) -> None:
            self._states = list(states)

        def get(self, entity_id: str):
            for st in self._states:
                if getattr(st, "entity_id", None) == entity_id:
                    return st
            return None

        def async_all(self) -> list:
            return list(self._states)

    class FakeHttp:
        def __init__(self) -> None:
            self.views: list = []
            self.static_paths: list = []

        def register_view(self, view) -> None:
            self.views.append(view)

        async def async_register_static_paths(self, configs: list) -> None:
            self.static_paths.extend(configs)

    class FakeAuth:
        def __init__(self) -> None:
            self._users: list = []
            self._next_sys_id = 1
            self.removed_user_ids: list[str] = []

        def set_users(self, users: list) -> None:
            self._users = list(users)

        async def async_get_users(self) -> list:
            return list(self._users)

        async def async_get_user(self, user_id: str):
            for user in self._users:
                if getattr(user, "id", None) == user_id:
                    return user
            return None

        async def async_create_system_user(
            self,
            name: str,
            *,
            group_ids: list[str] | None = None,
            local_only: bool | None = None,
        ):
            uid = f"sys_user_{self._next_sys_id}"
            self._next_sys_id += 1
            groups = list(group_ids or [])
            user = types.SimpleNamespace(
                id=uid,
                name=name,
                is_admin=("system-admin" in groups),
                is_active=True,
                system_generated=True,
                group_ids=groups,
                local_only=local_only,
            )
            self._users.append(user)
            return user

        async def async_remove_user(self, user) -> None:
            uid = getattr(user, "id", user)
            self.removed_user_ids.append(uid)
            self._users = [u for u in self._users if getattr(u, "id", None) != uid]

    class FakeHass:
        def __init__(self) -> None:
            self.bus = FakeBus()
            self.config_entries = FakeConfigEntries()
            self.services = FakeServices()
            self.states = FakeStates()
            self.http = FakeHttp()
            self.auth = FakeAuth()
            self.data: dict = {}
            self._saved_stores: dict[str, object] = {}
            self._scheduled_callbacks: list[tuple[int, object]] = []
            self.registered_panels: list[dict] = []
            self.removed_panels: list[str] = []
            self.executor_calls: list[tuple[object, tuple[object, ...]]] = []

        async def async_add_executor_job(self, target, *args):
            self.executor_calls.append((target, args))
            return target(*args)

    class FakeStore:
        def __init__(self, hass, version: int, key: str) -> None:
            self._hass = hass
            self._key = key

        async def async_load(self):
            return self._hass._saved_stores.get(self._key)

        async def async_save(self, data) -> None:
            self._hass._saved_stores[self._key] = data

        async def async_remove(self) -> None:
            self._hass._saved_stores.pop(self._key, None)

    def fake_async_call_later(hass, delay: int, action):
        entry = (delay, action)
        hass._scheduled_callbacks.append(entry)

        def _cancel() -> None:
            if entry in hass._scheduled_callbacks:
                hass._scheduled_callbacks.remove(entry)

        return _cancel

    def fake_async_track_state_change_event(hass, entity_ids, action):
        watched = set(entity_ids)

        def _listener(event) -> None:
            eid = (event.data or {}).get("entity_id")
            if eid in watched:
                action(event)

        return hass.bus.async_listen("state_changed", _listener)

    class FakeHomeAssistantView:
        url = ""
        name = ""
        requires_auth = True

    class FakeResponse:
        def __init__(
            self,
            status: int = 200,
            text: str | None = None,
            content_type: str | None = None,
            headers: dict[str, str] | None = None,
        ) -> None:
            self.status = status
            self.text = text
            self.content_type = content_type
            self.headers = headers or {}

    class FakeWSMsgType:
        TEXT = 1
        CLOSE = 8
        CLOSING = 9
        CLOSED = 10
        ERROR = 256

    class FakeWebSocketResponse:
        def __init__(self, *, heartbeat: int = 30, max_msg_size: int = 65536) -> None:
            self.heartbeat = heartbeat
            self.max_msg_size = max_msg_size
            self.prepared = False
            self.closed = False
            self.close_code: int | None = None
            self.close_message: bytes = b""
            self.sent: list[dict] = []
            self.incoming: list = []

        async def prepare(self, request) -> None:
            self.prepared = True

        async def send_json(self, data: dict) -> None:
            self.sent.append(data)

        async def close(self, *, code: int = 1000, message: bytes = b"") -> bool:
            self.closed = True
            self.close_code = code
            self.close_message = message
            return True

        def __aiter__(self):
            self._iter_idx = 0
            return self

        async def __anext__(self):
            if self._iter_idx >= len(self.incoming):
                raise StopAsyncIteration
            item = self.incoming[self._iter_idx]
            self._iter_idx += 1
            return item

    def fake_json_response(
        data,
        *,
        status: int = 200,
        headers: dict[str, str] | None = None,
    ) -> FakeResponse:
        return FakeResponse(
            status=status,
            text=json.dumps(data),
            content_type="application/json",
            headers=headers,
        )

    class FakeContext:
        def __init__(
            self,
            user_id: str | None = None,
            parent_id: str | None = None,
            id: str | None = None,
        ) -> None:
            self.user_id = user_id
            self.parent_id = parent_id
            self.id = id

    class FakeHomeAssistantError(Exception):
        pass

    class FakeServiceNotFound(FakeHomeAssistantError):
        pass

    class FakeServiceValidationError(FakeHomeAssistantError):
        pass

    ha_const = types.ModuleType("homeassistant.const")
    ha_config_entries = types.ModuleType("homeassistant.config_entries")
    ha_frontend = types.ModuleType("homeassistant.components.frontend")
    ha_panel_custom = types.ModuleType("homeassistant.components.panel_custom")
    ha_auth = types.ModuleType("homeassistant.auth")
    ha_auth_const = types.ModuleType("homeassistant.auth.const")
    ha_exceptions = types.ModuleType("homeassistant.exceptions")
    ha_http_ban = types.ModuleType("homeassistant.components.http.ban")
    ha_camera = types.ModuleType("homeassistant.components.camera")

    async def fake_process_wrong_login(request) -> None:
        fake_process_wrong_login.calls.append(request)

    fake_process_wrong_login.calls = []  # type: ignore[attr-defined]

    async def fake_async_request_stream(hass, entity_id: str, fmt: str = "hls") -> str:
        fake_async_request_stream.calls.append((entity_id, fmt))
        return f"/api/hls/{entity_id.replace('.', '_')}/master_playlist.m3u8"

    fake_async_request_stream.calls = []  # type: ignore[attr-defined]

    class FakePlatform:
        BINARY_SENSOR = "binary_sensor"

    class FakeStaticPathConfig:
        def __init__(self, url_path: str, path: str, cache_headers: bool = True) -> None:
            self.url_path = url_path
            self.path = path
            self.cache_headers = cache_headers

    class FakeConfigEntry:
        def __init__(self, entry_id: str = "entry_1", options: dict | None = None, data: dict | None = None) -> None:
            self.entry_id = entry_id
            self.options = dict(options or {})
            self.data = dict(data or {})
            self._on_unload: list = []
            self._update_listeners: list = []

        def async_on_unload(self, func) -> None:
            self._on_unload.append(func)

        def add_update_listener(self, func):
            self._update_listeners.append(func)
            return func

    class FakeConfigFlow:
        def __init_subclass__(cls, domain: str | None = None, **kwargs) -> None:
            cls.domain = domain

        async def async_set_unique_id(self, unique_id: str) -> None:
            self._unique_id = unique_id

        def _abort_if_unique_id_configured(self) -> None:
            return None

        def async_create_entry(self, *, title: str, data: dict, options: dict | None = None) -> dict:
            return {"type": "create_entry", "title": title, "data": data, "options": options or {}}

        def async_show_form(self, *, step_id: str, data_schema=None) -> dict:
            return {"type": "form", "step_id": step_id, "data_schema": data_schema}

    class FakeOptionsFlow:
        def async_create_entry(self, *, title: str, data: dict) -> dict:
            return {"type": "create_entry", "title": title, "data": data}

        def async_show_form(self, *, step_id: str, data_schema=None) -> dict:
            return {"type": "form", "step_id": step_id, "data_schema": data_schema}

    async def fake_async_register_panel(hass, **kwargs) -> None:
        hass.registered_panels.append(dict(kwargs))

    def fake_async_remove_panel(hass, url_path: str) -> None:
        hass.removed_panels.append(url_path)

    ha_core.HomeAssistant = FakeHass
    ha_core.ServiceCall = types.SimpleNamespace
    ha_core.Event = types.SimpleNamespace
    ha_core.Context = FakeContext
    ha_core.CALLBACK_TYPE = object
    ha_core.callback = lambda fn: fn

    ha_const.Platform = FakePlatform
    ha_auth_const.GROUP_ID_USER = "system-users"
    ha_auth.const = ha_auth_const
    ha_exceptions.HomeAssistantError = FakeHomeAssistantError
    ha_exceptions.ServiceNotFound = FakeServiceNotFound
    ha_exceptions.ServiceValidationError = FakeServiceValidationError
    ha_config_entries.ConfigEntry = FakeConfigEntry
    ha_config_entries.ConfigFlow = FakeConfigFlow
    ha_config_entries.ConfigFlowResult = dict
    ha_config_entries.OptionsFlow = FakeOptionsFlow

    ha_storage.Store = FakeStore
    ha_event.async_call_later = fake_async_call_later
    ha_event.async_track_state_change_event = fake_async_track_state_change_event
    ha_http.HomeAssistantView = FakeHomeAssistantView
    ha_http.StaticPathConfig = FakeStaticPathConfig
    ha_http_ban.process_wrong_login = fake_process_wrong_login
    ha_http.ban = ha_http_ban
    ha_camera.async_request_stream = fake_async_request_stream
    ha_frontend.async_remove_panel = fake_async_remove_panel
    ha_panel_custom.async_register_panel = fake_async_register_panel
    ha_ws.ActiveConnection = object
    ha_ws.async_register_command = lambda hass, cmd: None
    ha_ws.websocket_command = lambda schema: (lambda fn: fn)
    ha_ws.require_admin = lambda fn: fn
    ha_ws.async_response = lambda fn: fn
    ha_components.websocket_api = ha_ws
    ha_components.frontend = ha_frontend
    ha_components.panel_custom = ha_panel_custom
    ha_components.camera = ha_camera
    web_mod.Response = FakeResponse
    web_mod.Request = types.SimpleNamespace
    web_mod.WebSocketResponse = FakeWebSocketResponse
    web_mod.WSMsgType = FakeWSMsgType
    web_mod.json_response = fake_json_response
    aiohttp_mod.web = web_mod
    aiohttp_mod.WSMsgType = FakeWSMsgType

    sys.modules["homeassistant"] = ha
    sys.modules["homeassistant.core"] = ha_core
    sys.modules["homeassistant.const"] = ha_const
    sys.modules["homeassistant.auth"] = ha_auth
    sys.modules["homeassistant.auth.const"] = ha_auth_const
    sys.modules["homeassistant.exceptions"] = ha_exceptions
    sys.modules["homeassistant.config_entries"] = ha_config_entries
    sys.modules["homeassistant.helpers"] = ha_helpers
    sys.modules["homeassistant.helpers.storage"] = ha_storage
    sys.modules["homeassistant.helpers.event"] = ha_event
    sys.modules["homeassistant.components"] = ha_components
    sys.modules["homeassistant.components.http"] = ha_http
    sys.modules["homeassistant.components.http.ban"] = ha_http_ban
    sys.modules["homeassistant.components.camera"] = ha_camera
    sys.modules["homeassistant.components.frontend"] = ha_frontend
    sys.modules["homeassistant.components.panel_custom"] = ha_panel_custom
    sys.modules["homeassistant.components.websocket_api"] = ha_ws
    sys.modules["aiohttp"] = aiohttp_mod
    sys.modules["aiohttp.web"] = web_mod

    if "voluptuous" not in sys.modules:
        vol_mod = types.ModuleType("voluptuous")
        _UNDEFINED = object()

        class Invalid(Exception):
            pass

        class _Marker:
            def __init__(self, key: str, default=_UNDEFINED, required: bool = False) -> None:
                self.schema = key
                self.default = default
                self.required = required

        def _optional(key: str, default=_UNDEFINED):
            return _Marker(key, default=default, required=False)

        def _required(key: str, default=_UNDEFINED):
            return _Marker(key, default=default, required=True)

        def _all(*validators):
            def _validate(val):
                cur = val
                for fn in validators:
                    if fn is str:
                        if not isinstance(cur, str):
                            raise Invalid("Expected string")
                    else:
                        cur = fn(cur)
                return cur

            return _validate

        def _in(options):
            allowed = set(options)

            def _validate(val):
                if val not in allowed:
                    raise Invalid(f"Value '{val}' not in {sorted(allowed)}")
                return val

            return _validate

        def _coerce(target_type):
            def _validate(val):
                try:
                    return target_type(val)
                except (TypeError, ValueError) as err:
                    raise Invalid(str(err)) from err

            return _validate

        def _range(min=None, max=None):
            def _validate(val):
                if min is not None and val < min:
                    raise Invalid(f"Value {val} < {min}")
                if max is not None and val > max:
                    raise Invalid(f"Value {val} > {max}")
                return val

            return _validate

        class _Schema:
            def __init__(self, spec: dict) -> None:
                self._spec = spec

            def __call__(self, data: dict) -> dict:
                if not isinstance(data, dict):
                    raise Invalid("Expected dictionary")
                out: dict = {}
                allowed_keys: set[str] = set()
                for marker, validator_fn in self._spec.items():
                    key = marker.schema if isinstance(marker, _Marker) else marker
                    allowed_keys.add(key)
                    if key in data:
                        val = data[key]
                        if validator_fn is str:
                            if not isinstance(val, str):
                                raise Invalid(f"Field '{key}' must be str")
                            out[key] = val
                        elif validator_fn is bool:
                            if not isinstance(val, bool):
                                raise Invalid(f"Field '{key}' must be bool")
                            out[key] = val
                        elif callable(validator_fn):
                            out[key] = validator_fn(val)
                        else:
                            out[key] = val
                    elif isinstance(marker, _Marker) and marker.default is not _UNDEFINED:
                        out[key] = marker.default
                    elif isinstance(marker, _Marker) and marker.required:
                        raise Invalid(f"Missing required field '{key}'")
                extra = set(data.keys()) - allowed_keys
                if extra:
                    raise Invalid(f"Extra keys not allowed: {sorted(extra)}")
                return out

        vol_mod.Invalid = Invalid
        vol_mod.Optional = _optional
        vol_mod.Required = _required
        vol_mod.All = _all
        vol_mod.In = _in
        vol_mod.Coerce = _coerce
        vol_mod.Range = _range
        vol_mod.Schema = _Schema
        sys.modules["voluptuous"] = vol_mod


_install_ha_stubs()

# Import submodules cleanly without triggering __init__.py full HA platform imports
import importlib.util  # noqa: E402


def _load_pkg_stub() -> None:
    pkg = types.ModuleType("custom_components")
    pkg.__path__ = [str(REPO_ROOT / "custom_components")]
    sys.modules["custom_components"] = pkg
    sub = types.ModuleType("custom_components.schwirl")
    sub.__path__ = [str(REPO_ROOT / "custom_components" / "schwirl")]
    sys.modules["custom_components.schwirl"] = sub


_load_pkg_stub()

from custom_components.schwirl import (  # noqa: E402
    config_flow,
    const,
    http_api,
    kiosk_api,
    kiosk_devices,
    presence,
    scope_policy,
    security,
    services,
    storage,
    validator,
    websocket_api,
)

_INIT_SPEC = importlib.util.spec_from_file_location(
    "custom_components.schwirl._init_module",
    REPO_ROOT / "custom_components" / "schwirl" / "__init__.py",
    submodule_search_locations=[str(REPO_ROOT / "custom_components" / "schwirl")],
)
assert _INIT_SPEC is not None and _INIT_SPEC.loader is not None
schwirl_init = importlib.util.module_from_spec(_INIT_SPEC)
schwirl_init.__package__ = "custom_components.schwirl"
sys.modules["custom_components.schwirl._init_module"] = schwirl_init
_INIT_SPEC.loader.exec_module(schwirl_init)
from homeassistant.core import HomeAssistant  # noqa: E402
import voluptuous as vol  # noqa: E402


class TestSchwirlValidator(unittest.TestCase):
    def test_default_config_is_strictly_valid(self) -> None:
        cfg = storage.build_default_config()
        report = validator.validate_config(cfg)
        self.assertTrue(report.is_valid, f"Unexpected errors: {report.errors}")
        self.assertEqual([], report.errors)

    def test_rejects_bad_schema_duplicate_profiles_and_bad_entities(self) -> None:
        bad = storage.build_default_config()
        bad["schema_version"] = 99
        bad["theme"]["accent_seed_hex"] = "not-a-color"
        bad["profiles"][0]["pages"][0]["tiles"][1]["entity_id"] = "INVALID_ENTITY"
        bad["profiles"].append(dict(bad["profiles"][0]))
        report = validator.validate_config(bad)
        self.assertFalse(report.is_valid)
        self.assertTrue(any("schema_version" in e for e in report.errors))
        self.assertTrue(any("accent_seed_hex" in e for e in report.errors))
        self.assertTrue(any("entity_id" in e for e in report.errors))
        self.assertTrue(any("duplicated" in e for e in report.errors))

    def test_warns_on_missing_ha_entities_and_compact_overload(self) -> None:
        cfg = storage.build_default_config()
        compact = cfg["profiles"][2]
        self.assertEqual("compact", compact["form_factor"])
        for i in range(4):
            compact["pages"][0]["tiles"].append(
                {
                    "type": "light",
                    "id": f"extra_light_{i}",
                    "label": f"Extra {i}",
                    "entity_id": f"light.extra_{i}",
                    "span": 1,
                }
            )
        report = validator.validate_config(cfg, known_entity_ids={"light.hallway"})
        self.assertTrue(report.is_valid)
        self.assertTrue(any("compact 4-6\"" in w for w in report.warnings))
        self.assertTrue(any("light.extra_0" in w for w in report.warnings))

    def test_slug_and_presence_entity_id_normalization(self) -> None:
        self.assertEqual("hallway_main", const.normalize_device_slug("Hallway-Main "))
        self.assertEqual(
            "binary_sensor.schwirl_hallway_main_online",
            const.presence_entity_id_for_device("hallway-main"),
        )

    def test_valid_music_assistant_and_media_tile_extras(self) -> None:
        cfg = storage.build_default_config()
        self.assertEqual(
            {"enabled": True, "config_entry_id": None, "default_enqueue": "play"},
            cfg["music_assistant"],
        )
        cfg["music_assistant"] = {
            "enabled": True,
            "config_entry_id": "ma_entry_01",
            "default_enqueue": "next",
        }
        cfg["profiles"][0]["pages"][0]["tiles"].append(
            {
                "type": "media",
                "id": "media_living",
                "label": "Living Room Audio",
                "entity_id": "media_player.living_room",
                "span": 2,
                "music_assistant_enabled": True,
                "group_members": ["media_player.kitchen", "media_player.dining"],
                "quick_presets": [
                    {
                        "label": "Morning Jazz",
                        "media_id": "spotify://playlist/jazz",
                        "media_type": "playlist",
                        "enqueue": "replace",
                        "radio_mode": True,
                        "icon": "radio",
                    },
                    {
                        "label": "BBC Radio 1",
                        "media_id": "BBC Radio 1",
                        "media_type": "radio",
                    },
                ],
            }
        )
        report = validator.validate_config(
            cfg,
            known_entity_ids={
                "light.hallway",
                "media_player.living_room",
                "media_player.kitchen",
            },
        )
        self.assertTrue(report.is_valid, f"Unexpected errors: {report.errors}")
        self.assertTrue(any("media_player.dining" in w for w in report.warnings))
        self.assertFalse(any("media_player.kitchen" in w for w in report.warnings))

    def test_rejects_invalid_music_assistant_group_members_and_quick_presets(self) -> None:
        cfg = storage.build_default_config()
        cfg["music_assistant"] = {
            "enabled": "yes",
            "config_entry_id": 12345,
            "default_enqueue": "shuffle",
        }
        cfg["profiles"][0]["pages"][0]["tiles"].append(
            {
                "type": "media",
                "id": "media_bad",
                "label": "Bad Media",
                "entity_id": "media_player.living_room",
                "span": 2,
                "music_assistant_enabled": "true",
                "group_members": ["light.kitchen", "INVALID"],
                "quick_presets": [
                    {
                        "label": "   ",
                        "media_id": "",
                        "media_type": "video",
                        "enqueue": "append_now",
                        "radio_mode": "yes",
                        "icon": 42,
                    }
                ],
            }
        )
        report = validator.validate_config(cfg)
        self.assertFalse(report.is_valid)
        self.assertTrue(any("music_assistant.enabled" in e for e in report.errors))
        self.assertTrue(any("music_assistant.config_entry_id" in e for e in report.errors))
        self.assertTrue(any("music_assistant.default_enqueue" in e for e in report.errors))
        self.assertTrue(any("music_assistant_enabled" in e for e in report.errors))
        self.assertTrue(any("group_members[0]" in e for e in report.errors))
        self.assertTrue(any("group_members[1]" in e for e in report.errors))
        self.assertTrue(any("quick_presets[0].label" in e for e in report.errors))
        self.assertTrue(any("quick_presets[0].media_id" in e for e in report.errors))
        self.assertTrue(any("quick_presets[0].media_type" in e for e in report.errors))
        self.assertTrue(any("quick_presets[0].enqueue" in e for e in report.errors))
        self.assertTrue(any("quick_presets[0].radio_mode" in e for e in report.errors))
        self.assertTrue(any("quick_presets[0].icon" in e for e in report.errors))

        # > 12 quick presets must also be rejected
        too_many = storage.build_default_config()
        too_many["profiles"][0]["pages"][0]["tiles"].append(
            {
                "type": "media",
                "id": "media_overflow",
                "label": "Overflow Media",
                "entity_id": "media_player.living_room",
                "span": 2,
                "quick_presets": [
                    {"label": f"Preset {i}", "media_id": f"radio://{i}"}
                    for i in range(const.MAX_MEDIA_QUICK_PRESETS + 1)
                ],
            }
        )
        overflow_report = validator.validate_config(too_many)
        self.assertFalse(overflow_report.is_valid)
        self.assertTrue(any("quick_presets cannot exceed 12" in e for e in overflow_report.errors))

    def test_valid_intercom_ice_servers(self) -> None:
        cfg = storage.build_default_config()
        cfg["intercom"]["ice_servers"] = [
            {"urls": ["stun:stun.example.com:3478", "STUNS:stun2.example.com:5349"]},
            {
                "urls": ["turn:turn.example.com:3478?transport=udp", "turns:turn.example.com:5349"],
                "username": "schwirl-user",
                "credential": "secret-pass",
            },
            {
                "urls": ["stun:stun3.example.com"],
                "username": None,
                "credential": None,
            },
        ]
        report = validator.validate_config(cfg)
        self.assertTrue(report.is_valid, f"Unexpected errors: {report.errors}")

        # Omitting ice_servers entirely remains valid
        cfg["intercom"].pop("ice_servers")
        report_omitted = validator.validate_config(cfg)
        self.assertTrue(report_omitted.is_valid, f"Unexpected errors: {report_omitted.errors}")

    def test_rejects_invalid_intercom_ice_servers(self) -> None:
        # Invalid scheme, empty host, whitespace in host, empty urls, non-string credentials
        cfg = storage.build_default_config()
        cfg["intercom"]["ice_servers"] = [
            {"urls": []},
            {
                "urls": [
                    "https://not-ice.example.com",
                    "stun:",
                    "stun:   ",
                    "turn:host with space:3478",
                    123,
                ],
                "username": 42,
                "credential": ["bad"],
            },
            "not-an-object",
        ]
        report = validator.validate_config(cfg)
        self.assertFalse(report.is_valid)
        self.assertTrue(any("ice_servers[0].urls" in e for e in report.errors))
        self.assertTrue(any("ice_servers[1].urls[0]" in e for e in report.errors))
        self.assertTrue(any("ice_servers[1].urls[1]" in e for e in report.errors))
        self.assertTrue(any("ice_servers[1].urls[2]" in e for e in report.errors))
        self.assertTrue(any("ice_servers[1].urls[3]" in e for e in report.errors))
        self.assertTrue(any("ice_servers[1].urls[4]" in e for e in report.errors))
        self.assertTrue(any("ice_servers[1].username" in e for e in report.errors))
        self.assertTrue(any("ice_servers[1].credential" in e for e in report.errors))
        self.assertTrue(any("ice_servers[2]" in e for e in report.errors))

        # Non-list ice_servers
        non_list_cfg = storage.build_default_config()
        non_list_cfg["intercom"]["ice_servers"] = "stun:bad.example.com"
        non_list_report = validator.validate_config(non_list_cfg)
        self.assertFalse(non_list_report.is_valid)
        self.assertTrue(any("intercom.ice_servers must be a list" in e for e in non_list_report.errors))

        # > 8 ICE servers must be rejected
        overflow_cfg = storage.build_default_config()
        overflow_cfg["intercom"]["ice_servers"] = [
            {"urls": [f"stun:stun{i}.example.com:3478"]}
            for i in range(const.MAX_INTERCOM_ICE_SERVERS + 1)
        ]
        overflow_report = validator.validate_config(overflow_cfg)
        self.assertFalse(overflow_report.is_valid)
        self.assertTrue(
            any(f"at most {const.MAX_INTERCOM_ICE_SERVERS}" in e for e in overflow_report.errors)
        )

    def test_valid_calendar_tile_with_sources_and_waste_sensors(self) -> None:
        cfg = storage.build_default_config()
        cfg["profiles"][0]["pages"][0]["tiles"].append(
            {
                "type": "calendar",
                "id": "cal_family",
                "label": "Family & Waste",
                "icon": "calendar_month",
                "column_span": 2,
                "days_ahead": 21,
                "max_preview_events": 6,
                "show_waste_banner": True,
                "calendars": [
                    {
                        "entity_id": "calendar.family",
                        "label": "Family",
                        "color_hex": "#3B82F6",
                        "kind": "standard",
                    },
                    {
                        "entity_id": "calendar.abfallkalender",
                        "label": "Abfall",
                        "color_hex": "#455A64",
                        "kind": "waste",
                    },
                    {
                        "entity_id": "calendar.work",
                    },
                ],
                "waste_sensors": [
                    {
                        "entity_id": "sensor.abfall_restmuell",
                        "label": "Restmüll",
                        "color_hex": "#455A64",
                        "icon": "delete",
                    },
                    {
                        "entity_id": "sensor.abfall_gelber_sack",
                        "label": "Gelber Sack",
                        "color_hex": "#F9A825",
                        "icon": "recycling",
                    },
                    {
                        "entity_id": "sensor.abfall_biomull",
                    },
                ],
            }
        )
        # Minimal calendar tile with only required fields is also valid
        cfg["profiles"][0]["pages"][0]["tiles"].append(
            {
                "type": "calendar",
                "id": "cal_minimal",
                "label": "Calendar",
            }
        )
        report = validator.validate_config(
            cfg,
            known_entity_ids={
                "light.hallway",
                "calendar.family",
                "calendar.abfallkalender",
                "sensor.abfall_restmuell",
            },
        )
        self.assertTrue(report.is_valid, f"Unexpected errors: {report.errors}")
        self.assertTrue(any("calendar.work" in w for w in report.warnings))
        self.assertTrue(any("sensor.abfall_gelber_sack" in w for w in report.warnings))
        self.assertFalse(any("calendar.family" in w for w in report.warnings))
        self.assertFalse(any("sensor.abfall_restmuell" in w for w in report.warnings))

    def test_rejects_invalid_calendar_tile_fields(self) -> None:
        cfg = storage.build_default_config()
        cfg["profiles"][0]["pages"][0]["tiles"].append(
            {
                "type": "calendar",
                "id": "cal_bad",
                "label": "Broken Calendar",
                "icon": 123,
                "days_ahead": 90,
                "max_preview_events": 0,
                "show_waste_banner": "yes",
                "calendars": [
                    {
                        "entity_id": "sensor.wrong_domain",
                        "label": 42,
                        "color_hex": "blue",
                        "kind": "holidays",
                    },
                    "not-an-object",
                ],
                "waste_sensors": [
                    {
                        "entity_id": "calendar.wrong_domain",
                        "label": 99,
                        "color_hex": "#12345",
                        "icon": ["bad"],
                    },
                    "not-a-sensor",
                ],
            }
        )
        report = validator.validate_config(cfg)
        self.assertFalse(report.is_valid)
        self.assertTrue(any("days_ahead" in e for e in report.errors))
        self.assertTrue(any("max_preview_events" in e for e in report.errors))
        self.assertTrue(any("show_waste_banner" in e for e in report.errors))
        self.assertTrue(any("calendars[0].entity_id" in e for e in report.errors))
        self.assertTrue(any("calendars[0].label" in e for e in report.errors))
        self.assertTrue(any("calendars[0].color_hex" in e for e in report.errors))
        self.assertTrue(any("calendars[0].kind" in e for e in report.errors))
        self.assertTrue(any("calendars[1]" in e for e in report.errors))
        self.assertTrue(any("waste_sensors[0].entity_id" in e for e in report.errors))
        self.assertTrue(any("waste_sensors[0].label" in e for e in report.errors))
        self.assertTrue(any("waste_sensors[0].color_hex" in e for e in report.errors))
        self.assertTrue(any("waste_sensors[0].icon" in e for e in report.errors))
        self.assertTrue(any("waste_sensors[1]" in e for e in report.errors))

        codes = {item["code"] for item in report.error_items}
        self.assertTrue(
            {
                "int_range",
                "must_be_boolean",
                "must_be_string_or_null",
                "invalid_calendar_entity",
                "invalid_sensor_entity",
                "invalid_hex_color",
                "invalid_enum",
                "must_be_object",
            }.issubset(codes)
        )
        for item in report.error_items:
            self.assertIn(item["code"], validator.VALIDATION_ERROR_CODES)

        # Non-list & bool edge cases + > 16 items overflow
        overflow_cfg = storage.build_default_config()
        overflow_cfg["profiles"][0]["pages"][0]["tiles"].append(
            {
                "type": "calendar",
                "id": "cal_overflow",
                "label": "Overflow Calendar",
                "days_ahead": True,
                "max_preview_events": 11,
                "calendars": [
                    {"entity_id": f"calendar.cal_{i}"}
                    for i in range(const.MAX_CALENDAR_SOURCES + 1)
                ],
                "waste_sensors": [
                    {"entity_id": f"sensor.waste_{i}"}
                    for i in range(const.MAX_WASTE_SENSORS + 1)
                ],
            }
        )
        overflow_report = validator.validate_config(overflow_cfg)
        self.assertFalse(overflow_report.is_valid)
        self.assertTrue(any("days_ahead" in e for e in overflow_report.errors))
        self.assertTrue(any("max_preview_events" in e for e in overflow_report.errors))
        self.assertTrue(any("calendars cannot exceed 16" in e for e in overflow_report.errors))
        self.assertTrue(any("waste_sensors cannot exceed 16" in e for e in overflow_report.errors))

        non_list_cfg = storage.build_default_config()
        non_list_cfg["profiles"][0]["pages"][0]["tiles"].append(
            {
                "type": "calendar",
                "id": "cal_non_list",
                "label": "Non-list Calendar",
                "calendars": "calendar.family",
                "waste_sensors": "sensor.abfall",
            }
        )
        non_list_report = validator.validate_config(non_list_cfg)
        self.assertFalse(non_list_report.is_valid)
        self.assertTrue(any("calendars must be a list" in e for e in non_list_report.errors))
        self.assertTrue(any("waste_sensors must be a list" in e for e in non_list_report.errors))

        # Explicit null lists must also be rejected (Android KioskJson rejects null for List)
        null_list_cfg = storage.build_default_config()
        null_list_cfg["profiles"][0]["pages"][0]["tiles"].append(
            {
                "type": "calendar",
                "id": "cal_null_lists",
                "label": "Null Lists Calendar",
                "calendars": None,
                "waste_sensors": None,
            }
        )
        null_list_report = validator.validate_config(null_list_cfg)
        self.assertFalse(null_list_report.is_valid)
        null_list_codes = {(item["path"], item["code"]) for item in null_list_report.error_items}
        self.assertIn(("profiles[0].pages[0].tiles[3].calendars", "must_be_list"), null_list_codes)
        self.assertIn(
            ("profiles[0].pages[0].tiles[3].waste_sensors", "must_be_list"), null_list_codes
        )

        # Duplicate entity_ids within calendars[] or waste_sensors[] must be rejected
        dup_cfg = storage.build_default_config()
        dup_cfg["profiles"][0]["pages"][0]["tiles"].append(
            {
                "type": "calendar",
                "id": "cal_dups",
                "label": "Duplicate Sources Calendar",
                "calendars": [
                    {"entity_id": "calendar.family"},
                    {"entity_id": " calendar.family "},
                ],
                "waste_sensors": [
                    {"entity_id": "sensor.abfall_restmuell"},
                    {"entity_id": "sensor.abfall_restmuell"},
                ],
            }
        )
        dup_report = validator.validate_config(dup_cfg)
        self.assertFalse(dup_report.is_valid)
        dup_items = {(item["path"], item["code"], item["params"].get("value")) for item in dup_report.error_items}
        self.assertIn(
            ("profiles[0].pages[0].tiles[3].calendars[1].entity_id", "duplicate_value", "calendar.family"),
            dup_items,
        )
        self.assertIn(
            ("profiles[0].pages[0].tiles[3].waste_sensors[1].entity_id", "duplicate_value", "sensor.abfall_restmuell"),
            dup_items,
        )


class TestSchwirlStorageAndHttp(unittest.TestCase):
    def test_storage_bootstrap_save_and_http_etag_304(self) -> None:
        async def _run() -> None:
            hass = HomeAssistant()
            store = storage.SchwirlConfigStore(hass)
            loaded = await store.async_load()
            self.assertEqual(1, loaded["schema_version"])
            initial_etag = store.etag

            view = http_api.SchwirlConfigView(store)
            self.assertTrue(view.requires_auth)
            self.assertEqual("/api/schwirl/config", view.url)

            req_200 = types.SimpleNamespace(headers={})
            resp_200 = await view.get(req_200)
            self.assertEqual(200, resp_200.status)
            served_etag = resp_200.headers["ETag"]
            self.assertEqual("no-cache", resp_200.headers["Cache-Control"])
            parsed = json.loads(resp_200.text)
            self.assertIsInstance(parsed["default_profile"], dict)
            self.assertEqual("hallway-main", parsed["default_profile"]["device_id"])
            # Stored config still holds string device_id for sidebar UI selection
            self.assertEqual("hallway-main", store.config["default_profile"])

            req_304 = types.SimpleNamespace(headers={"If-None-Match": served_etag})
            resp_304 = await view.get(req_304)
            self.assertEqual(304, resp_304.status)

            # Verify legacy span/supports_brightness and blank optional fields normalize on serve
            legacy = store.config
            legacy["profiles"][0]["pages"][0]["tiles"][1]["span"] = 2
            legacy["profiles"][0]["pages"][0]["tiles"][1].pop("column_span", None)
            legacy["profiles"][0]["pages"][0]["tiles"][1]["supports_brightness"] = False
            legacy["profiles"][0]["pages"][0]["tiles"][1].pop("supports_dimming", None)
            legacy["profiles"][0]["pages"][0]["tiles"][0]["weather_entity_id"] = ""
            normalized = http_api.resolve_served_config(legacy, hass)
            norm_tiles = normalized["profiles"][0]["pages"][0]["tiles"]
            self.assertEqual(2, norm_tiles[1]["column_span"])
            self.assertNotIn("span", norm_tiles[1])
            self.assertFalse(norm_tiles[1]["supports_dimming"])
            self.assertNotIn("supports_brightness", norm_tiles[1])
            self.assertIsNone(norm_tiles[0]["weather_entity_id"])
            self.assertEqual("hallway-main", normalized["default_profile"]["device_id"])

            # Invalid config must NOT overwrite persisted valid config
            invalid = store.config
            invalid["profiles"] = []
            bad_report = await store.async_save(invalid)
            self.assertFalse(bad_report.is_valid)
            self.assertEqual(initial_etag, store.etag)

            # Valid update persists and rotates ETag
            updated = store.config
            updated["profiles"][0]["display_name"] = "Updated Hallway"
            ok_report = await store.async_save(updated)
            self.assertTrue(ok_report.is_valid)
            self.assertNotEqual(initial_etag, store.etag)

        asyncio.run(_run())

    def test_music_assistant_auto_discovery_and_etag_behavior(self) -> None:
        async def _run() -> None:
            hass = HomeAssistant()
            store = storage.SchwirlConfigStore(hass)
            await store.async_load()
            view = http_api.SchwirlConfigView(store, hass)

            # 0 entries -> untouched, ETag equals served ETag without MA entry
            resp_zero = await view.get(types.SimpleNamespace(headers={}))
            self.assertEqual(200, resp_zero.status)
            etag_zero = resp_zero.headers["ETag"]
            expected_etag_zero = storage.SchwirlConfigStore.compute_etag(
                http_api.resolve_served_config(store.config, hass)
            )
            self.assertEqual(expected_etag_zero, etag_zero)
            self.assertIsNone(json.loads(resp_zero.text)["music_assistant"]["config_entry_id"])

            # Exactly 1 active entry (+ 1 disabled entry ignored) -> auto-injected without mutating store
            hass.config_entries.set_entries(
                const.MUSIC_ASSISTANT_DOMAIN,
                [
                    types.SimpleNamespace(entry_id="ma_live_01", title="Music Assistant", disabled_by=None),
                    types.SimpleNamespace(entry_id="ma_old_02", title="Old MA", disabled_by="user"),
                ],
            )
            discovered = http_api.get_active_music_assistant_entries(hass)
            self.assertEqual([{"entry_id": "ma_live_01", "title": "Music Assistant"}], discovered)

            resp_one = await view.get(types.SimpleNamespace(headers={}))
            self.assertEqual(200, resp_one.status)
            etag_one = resp_one.headers["ETag"]
            self.assertNotEqual(etag_zero, etag_one)
            self.assertEqual(
                "ma_live_01",
                json.loads(resp_one.text)["music_assistant"]["config_entry_id"],
            )
            # Stored user config must NOT be mutated
            self.assertIsNone(store.config["music_assistant"]["config_entry_id"])

            # 304 Not Modified matches auto-injected ETag
            resp_304 = await view.get(types.SimpleNamespace(headers={"If-None-Match": etag_one}))
            self.assertEqual(304, resp_304.status)

            # Changing the single MA entry rotates the served ETag
            hass.config_entries.set_entries(
                const.MUSIC_ASSISTANT_DOMAIN,
                [types.SimpleNamespace(entry_id="ma_live_99", title="Music Assistant v2", disabled_by=None)],
            )
            resp_changed = await view.get(types.SimpleNamespace(headers={"If-None-Match": etag_one}))
            self.assertEqual(200, resp_changed.status)
            self.assertNotEqual(etag_one, resp_changed.headers["ETag"])
            self.assertEqual(
                "ma_live_99",
                json.loads(resp_changed.text)["music_assistant"]["config_entry_id"],
            )

            # 2+ active entries -> ambiguous, leave untouched (None)
            hass.config_entries.set_entries(
                const.MUSIC_ASSISTANT_DOMAIN,
                [
                    types.SimpleNamespace(entry_id="ma_a", title="MA A", disabled_by=None),
                    types.SimpleNamespace(entry_id="ma_b", title="MA B", disabled_by=None),
                ],
            )
            resp_two = await view.get(types.SimpleNamespace(headers={}))
            self.assertEqual(200, resp_two.status)
            self.assertIsNone(json.loads(resp_two.text)["music_assistant"]["config_entry_id"])
            self.assertEqual(etag_zero, resp_two.headers["ETag"])

            # Explicitly configured config_entry_id is never overwritten even with 1 active entry
            hass.config_entries.set_entries(
                const.MUSIC_ASSISTANT_DOMAIN,
                [types.SimpleNamespace(entry_id="ma_auto", title="MA Auto", disabled_by=None)],
            )
            explicit_cfg = store.config
            explicit_cfg["music_assistant"]["config_entry_id"] = "ma_explicit"
            save_report = await store.async_save(explicit_cfg)
            self.assertTrue(save_report.is_valid)
            resp_explicit = await view.get(types.SimpleNamespace(headers={}))
            self.assertEqual(
                "ma_explicit",
                json.loads(resp_explicit.text)["music_assistant"]["config_entry_id"],
            )

            # Disabled music_assistant skips auto-injection
            disabled_cfg = store.config
            disabled_cfg["music_assistant"]["enabled"] = False
            disabled_cfg["music_assistant"]["config_entry_id"] = None
            self.assertTrue((await store.async_save(disabled_cfg)).is_valid)
            resp_disabled = await view.get(types.SimpleNamespace(headers={}))
            self.assertIsNone(json.loads(resp_disabled.text)["music_assistant"]["config_entry_id"])

        asyncio.run(_run())

    def test_resolve_served_config_preserves_and_normalizes_ice_servers(self) -> None:
        hass = HomeAssistant()
        cfg = storage.build_default_config()
        cfg["intercom"]["ice_servers"] = [
            {
                "urls": ["  stun:stun.example.com:3478  "],
                "username": "   ",
                "credential": "",
            },
            {
                "urls": ["turns:turn.example.com:5349"],
                "username": "turnuser",
                "credential": "turnsecret",
            },
        ]
        resolved = http_api.resolve_served_config(cfg, hass)
        served_servers = resolved["intercom"]["ice_servers"]
        self.assertEqual(2, len(served_servers))
        self.assertEqual(["stun:stun.example.com:3478"], served_servers[0]["urls"])
        self.assertIsNone(served_servers[0]["username"])
        self.assertIsNone(served_servers[0]["credential"])
        self.assertEqual(["turns:turn.example.com:5349"], served_servers[1]["urls"])
        self.assertEqual("turnuser", served_servers[1]["username"])
        self.assertEqual("turnsecret", served_servers[1]["credential"])
        # Input config must not be mutated
        self.assertEqual("   ", cfg["intercom"]["ice_servers"][0]["username"])
        self.assertEqual("", cfg["intercom"]["ice_servers"][0]["credential"])

    def test_resolve_served_config_normalizes_calendar_tile_optional_strings(self) -> None:
        hass = HomeAssistant()
        cfg = storage.build_default_config()
        cfg["profiles"][0]["pages"][0]["tiles"].append(
            {
                "type": "calendar",
                "id": "cal_norm",
                "label": "Calendar",
                "icon": "",
                "column_span": 2,
                "calendars": [
                    {
                        "entity_id": "  calendar.family  ",
                        "label": "   ",
                        "color_hex": "",
                        "kind": "standard",
                    }
                ],
                "waste_sensors": [
                    {
                        "entity_id": " sensor.abfall_restmuell ",
                        "label": "",
                        "color_hex": "  ",
                        "icon": "",
                    }
                ],
            }
        )
        resolved = http_api.resolve_served_config(cfg, hass)
        cal_tile = resolved["profiles"][0]["pages"][0]["tiles"][-1]
        self.assertIsNone(cal_tile["icon"])
        self.assertEqual("calendar.family", cal_tile["calendars"][0]["entity_id"])
        self.assertIsNone(cal_tile["calendars"][0]["label"])
        self.assertIsNone(cal_tile["calendars"][0]["color_hex"])
        self.assertEqual("sensor.abfall_restmuell", cal_tile["waste_sensors"][0]["entity_id"])
        self.assertIsNone(cal_tile["waste_sensors"][0]["label"])
        self.assertIsNone(cal_tile["waste_sensors"][0]["color_hex"])
        self.assertIsNone(cal_tile["waste_sensors"][0]["icon"])
        # Input config must remain untouched
        orig_tile = cfg["profiles"][0]["pages"][0]["tiles"][-1]
        self.assertEqual("", orig_tile["calendars"][0]["color_hex"])
        self.assertEqual("", orig_tile["waste_sensors"][0]["icon"])


class TestSchwirlServices(unittest.TestCase):
    def test_send_alert_service_registration_event_firing_and_validation(self) -> None:
        async def _run() -> None:
            hass = HomeAssistant()
            services.async_register_services(hass)
            self.assertTrue(hass.services.has_service(const.DOMAIN, services.SERVICE_SEND_ALERT))

            # Call with only required message -> defaults applied
            await hass.services.async_call(
                const.DOMAIN,
                services.SERVICE_SEND_ALERT,
                {"message": "  Back door opened  "},
            )
            self.assertEqual(1, len(hass.bus.fired))
            event_type, payload = hass.bus.fired[0]
            self.assertEqual(const.EVENT_ALERT, event_type)
            self.assertEqual("Schwirl Alert", payload["title"])
            self.assertEqual("Back door opened", payload["message"])
            self.assertEqual("alert", payload["category"])
            self.assertEqual("all", payload["target_device_id"])
            self.assertEqual("high", payload["priority"])
            self.assertNotIn("camera_entity_id", payload)
            self.assertIsInstance(payload["timestamp_epoch_ms"], int)
            self.assertGreater(payload["timestamp_epoch_ms"], 0)

            # Call with all optional fields specified
            await hass.services.async_call(
                const.DOMAIN,
                services.SERVICE_SEND_ALERT,
                {
                    "title": "Front Door",
                    "message": "Motion detected",
                    "category": "doorbell",
                    "camera_entity_id": "camera.front_door",
                    "target_device_id": "pixel-companion",
                    "priority": "normal",
                },
            )
            self.assertEqual(2, len(hass.bus.fired))
            event_type_2, payload_2 = hass.bus.fired[1]
            self.assertEqual(const.EVENT_ALERT, event_type_2)
            self.assertEqual("Front Door", payload_2["title"])
            self.assertEqual("Motion detected", payload_2["message"])
            self.assertEqual("doorbell", payload_2["category"])
            self.assertEqual("camera.front_door", payload_2["camera_entity_id"])
            self.assertEqual("pixel-companion", payload_2["target_device_id"])
            self.assertEqual("normal", payload_2["priority"])
            self.assertIsInstance(payload_2["timestamp_epoch_ms"], int)

            # Invalid payloads must raise vol.Invalid and not fire events
            with self.assertRaises(vol.Invalid):
                await hass.services.async_call(
                    const.DOMAIN, services.SERVICE_SEND_ALERT, {"message": "   "}
                )
            with self.assertRaises(vol.Invalid):
                await hass.services.async_call(
                    const.DOMAIN,
                    services.SERVICE_SEND_ALERT,
                    {"message": "Hi", "category": "unknown"},
                )
            with self.assertRaises(vol.Invalid):
                await hass.services.async_call(
                    const.DOMAIN,
                    services.SERVICE_SEND_ALERT,
                    {"message": "Hi", "priority": "critical"},
                )
            self.assertEqual(2, len(hass.bus.fired))

            # Clean unregistration removes send_alert along with other services
            services.async_unregister_services(hass)
            self.assertFalse(hass.services.has_service(const.DOMAIN, services.SERVICE_SEND_ALERT))
            self.assertFalse(hass.services.has_service(const.DOMAIN, services.SERVICE_RELOAD_CONFIG))

        asyncio.run(_run())


class TestSchwirlPresence(unittest.TestCase):
    def test_heartbeat_sets_online_and_watchdog_marks_offline(self) -> None:
        hass = HomeAssistant()
        tracker = presence.SchwirlPresenceTracker(hass, offline_timeout_seconds=90)
        tracker.start(["hallway-main"])

        updates: list[tuple[str, bool]] = []
        tracker.add_listener(lambda dev_id, st: updates.append((dev_id, st.is_online)))

        self.assertFalse(tracker.get_state("hallway-main").is_online)

        hass.bus.async_fire(
            const.EVENT_PANEL_HEARTBEAT,
            {
                "device_id": "hallway-main",
                "app_version": "1.0.0",
                "form_factor": "expanded",
                "is_device_owner": True,
            },
        )
        state = tracker.get_state("hallway-main")
        self.assertTrue(state.is_online)
        self.assertEqual("1.0.0", state.app_version)
        self.assertEqual(True, state.is_device_owner)
        self.assertEqual([("hallway-main", True)], updates)
        self.assertEqual(1, len(hass._scheduled_callbacks))

        # Trigger scheduled 90s watchdog callback
        delay, watchdog_fn = hass._scheduled_callbacks[0]
        self.assertEqual(90, delay)
        watchdog_fn(None)
        self.assertFalse(tracker.get_state("hallway-main").is_online)
        self.assertEqual([("hallway-main", True), ("hallway-main", False)], updates)
        tracker.stop()


class _FakeWsConnection:
    def __init__(self, user=None) -> None:
        self.user = user
        self.results: list[tuple[int, dict]] = []
        self.errors: list[tuple[int, str, str]] = []

    def context(self, msg: dict) -> dict:
        return {"user_id": getattr(self.user, "id", None), "msg_id": msg.get("id")}

    def send_result(self, msg_id: int, result: dict) -> None:
        self.results.append((msg_id, result))

    def send_error(self, msg_id: int, code: str, message: str) -> None:
        self.errors.append((msg_id, code, message))


def _flatten_json_key_paths(obj: dict, prefix: str = "") -> set[str]:
    paths: set[str] = set()
    for key, val in obj.items():
        full = f"{prefix}.{key}" if prefix else key
        if isinstance(val, dict):
            paths.update(_flatten_json_key_paths(val, full))
        else:
            paths.add(full)
    return paths


def _extract_frontend_i18n_translations(i18n_path: Path) -> dict[str, dict[str, str]]:
    text = i18n_path.read_text(encoding="utf-8")
    match = re.search(
        r"export\s+const\s+TRANSLATIONS\s*=\s*(\{.*?\});",
        text,
        flags=re.DOTALL,
    )
    if not match:
        raise AssertionError("Could not locate `export const TRANSLATIONS = {...};` in frontend/i18n.js")
    return json.loads(match.group(1))


class TestSchwirlWebsocketAndStructuredValidation(unittest.TestCase):
    def test_structured_error_items_and_warning_items(self) -> None:
        bad = storage.build_default_config()
        bad["schema_version"] = 99
        bad["theme"]["accent_seed_hex"] = "not-a-color"
        bad["profiles"][0]["pages"][0]["tiles"][1]["entity_id"] = "INVALID_ENTITY"
        bad["intercom"]["ice_servers"] = [{"urls": ["https://bad.example.com"]}]
        bad["profiles"].append(dict(bad["profiles"][0]))

        # Trigger compact tile warning and missing entity warning
        compact = bad["profiles"][2]
        for i in range(4):
            compact["pages"][0]["tiles"].append(
                {
                    "type": "light",
                    "id": f"extra_light_{i}",
                    "label": f"Extra {i}",
                    "entity_id": f"light.extra_{i}",
                    "column_span": 1,
                }
            )

        report = validator.validate_config(bad, known_entity_ids={"light.hallway"})
        report_dict = report.as_dict()

        self.assertFalse(report.is_valid)
        self.assertEqual(len(report.errors), len(report.error_items))
        self.assertEqual(len(report.warnings), len(report.warning_items))
        self.assertEqual(report.error_items, report_dict["error_items"])
        self.assertEqual(report.warning_items, report_dict["warning_items"])

        for item in report.error_items:
            self.assertEqual({"code", "path", "params", "message"}, set(item.keys()))
            self.assertIn(item["code"], validator.VALIDATION_ERROR_CODES)
            self.assertIsInstance(item["params"], dict)
            self.assertIn(item["message"], report.errors)

        for item in report.warning_items:
            self.assertEqual({"code", "path", "params", "message"}, set(item.keys()))
            self.assertIn(item["code"], validator.VALIDATION_WARNING_CODES)
            self.assertIsInstance(item["params"], dict)
            self.assertIn(item["message"], report.warnings)

        error_codes = {item["code"] for item in report.error_items}
        self.assertTrue(
            {
                "unsupported_schema_version",
                "invalid_hex_color",
                "required_entity_id",
                "invalid_ice_url",
                "duplicate_value",
            }.issubset(error_codes)
        )
        warning_codes = {item["code"] for item in report.warning_items}
        self.assertEqual({"compact_tiles_exceeded", "entity_not_found"}, warning_codes)

    def test_websocket_config_get_and_validate_return_version_and_structured_items(self) -> None:
        async def _run() -> None:
            hass = HomeAssistant()
            hass.states.set_entity_ids([])
            store = storage.SchwirlConfigStore(hass)
            await store.async_load()
            tracker = presence.SchwirlPresenceTracker(hass, offline_timeout_seconds=90)
            tracker.start(store.profile_device_ids())
            hass.data[const.DOMAIN] = {
                "entry_1": {
                    "store": store,
                    "presence": tracker,
                }
            }

            conn = _FakeWsConnection()
            websocket_api.ws_config_get(hass, conn, {"id": 1, "type": "schwirl/config/get"})
            self.assertEqual([], conn.errors)
            self.assertEqual(1, len(conn.results))
            _, res = conn.results[0]
            self.assertEqual("0.7.0", res["integration_version"])
            self.assertEqual(const.INTEGRATION_VERSION, res["integration_version"])
            self.assertEqual([], res["calendar_entities"])
            self.assertEqual([], res["waste_sensor_candidates"])
            self.assertIn("error_items", res["validation"])
            self.assertIn("warning_items", res["validation"])
            self.assertTrue(
                any(w["code"] == "entity_not_found" for w in res["validation"]["warning_items"])
            )

            # Live validate returns structured error_items
            invalid_cfg = store.config
            invalid_cfg["schema_version"] = 42
            websocket_api.ws_config_validate(
                hass,
                conn,
                {"id": 2, "type": "schwirl/config/validate", "config": invalid_cfg},
            )
            _, val_res = conn.results[1]
            self.assertFalse(val_res["is_valid"])
            self.assertTrue(
                any(e["code"] == "unsupported_schema_version" for e in val_res["error_items"])
            )

            # Save failure also returns structured error_items
            await websocket_api.ws_config_save(
                hass,
                conn,
                {"id": 3, "type": "schwirl/config/save", "config": invalid_cfg},
            )
            _, save_res = conn.results[2]
            self.assertFalse(save_res["saved"])
            self.assertTrue(
                any(
                    e["code"] == "unsupported_schema_version"
                    for e in save_res["validation"]["error_items"]
                )
            )
            tracker.stop()

        asyncio.run(_run())

    def test_websocket_calendar_and_waste_sensor_discovery(self) -> None:
        async def _run() -> None:
            hass = HomeAssistant()
            hass.states.set_states(
                [
                    types.SimpleNamespace(
                        entity_id="calendar.family",
                        state="off",
                        attributes={"friendly_name": "Family Google Calendar"},
                    ),
                    types.SimpleNamespace(
                        entity_id="calendar.abfallkalender",
                        state="on",
                        attributes={"friendly_name": "Abfallkalender"},
                    ),
                    types.SimpleNamespace(
                        entity_id="calendar.green_bin",
                        state="off",
                        attributes={"friendly_name": "Green Bin"},
                    ),
                    types.SimpleNamespace(
                        entity_id="calendar.cabin_bookings",
                        state="off",
                        attributes={"friendly_name": "Cabin Bookings"},
                    ),
                    types.SimpleNamespace(
                        entity_id="sensor.abfall_restmuell",
                        state="Restmüll in 0 days",
                        attributes={
                            "friendly_name": "Restmüll",
                            "daysTo": 0,
                            "2026-12-01": "Restmüll",
                            "2026-12-15": "Restmüll",
                        },
                    ),
                    types.SimpleNamespace(
                        entity_id="sensor.custom_schedule",
                        state="Gelber Sack in 3 days",
                        attributes={
                            "friendly_name": "Custom Pickup",
                            "days": "3",
                            "types": ["Gelber Sack"],
                            "next_date": "2026-12-04",
                        },
                    ),
                    types.SimpleNamespace(
                        entity_id="sensor.altpapier_tonne",
                        state="in 5 Tagen",
                        attributes={"friendly_name": "Altpapier Tonne"},
                    ),
                    types.SimpleNamespace(
                        entity_id="sensor.living_room_temperature",
                        state="21.5",
                        attributes={"friendly_name": "Living Room Temperature"},
                    ),
                    types.SimpleNamespace(
                        entity_id="light.hallway",
                        state="off",
                        attributes={"friendly_name": "Hallway Light"},
                    ),
                ]
            )
            store = storage.SchwirlConfigStore(hass)
            await store.async_load()
            tracker = presence.SchwirlPresenceTracker(hass, offline_timeout_seconds=90)
            tracker.start(store.profile_device_ids())
            hass.data[const.DOMAIN] = {
                "entry_1": {
                    "store": store,
                    "presence": tracker,
                }
            }

            conn = _FakeWsConnection()
            websocket_api.ws_config_get(hass, conn, {"id": 10, "type": "schwirl/config/get"})
            self.assertEqual([], conn.errors)
            _, res = conn.results[0]

            self.assertEqual(
                [
                    {
                        "entity_id": "calendar.abfallkalender",
                        "name": "Abfallkalender",
                        "is_waste_candidate": True,
                    },
                    {
                        "entity_id": "calendar.cabin_bookings",
                        "name": "Cabin Bookings",
                        "is_waste_candidate": False,
                    },
                    {
                        "entity_id": "calendar.family",
                        "name": "Family Google Calendar",
                        "is_waste_candidate": False,
                    },
                    {
                        "entity_id": "calendar.green_bin",
                        "name": "Green Bin",
                        "is_waste_candidate": True,
                    },
                ],
                res["calendar_entities"],
            )

            self.assertEqual(
                [
                    {
                        "entity_id": "sensor.abfall_restmuell",
                        "name": "Restmüll",
                        "state": "Restmüll in 0 days",
                        "days_to": 0,
                        "next_date": "2026-12-01",
                    },
                    {
                        "entity_id": "sensor.altpapier_tonne",
                        "name": "Altpapier Tonne",
                        "state": "in 5 Tagen",
                        "days_to": None,
                        "next_date": None,
                    },
                    {
                        "entity_id": "sensor.custom_schedule",
                        "name": "Custom Pickup",
                        "state": "Gelber Sack in 3 days",
                        "days_to": 3,
                        "next_date": "2026-12-04",
                    },
                ],
                res["waste_sensor_candidates"],
            )
            tracker.stop()

        asyncio.run(_run())


class TestMarketplaceManifestAndFrontend(unittest.TestCase):
    def test_manifest_follows_hassfest_and_marketplace_rules(self) -> None:
        manifest_path = REPO_ROOT / "custom_components" / "schwirl" / "manifest.json"
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        keys = list(manifest.keys())
        self.assertEqual(["domain", "name"], keys[:2])
        self.assertEqual(sorted(keys[2:]), keys[2:], "Keys after domain/name must be sorted alphabetically")
        self.assertEqual("schwirl", manifest["domain"])
        self.assertEqual("Schwirl", manifest["name"])
        self.assertTrue(manifest["config_flow"])
        self.assertEqual(const.VERSION, manifest["version"])
        self.assertEqual(const.INTEGRATION_VERSION, manifest["version"])
        self.assertEqual("0.7.0", manifest["version"])
        self.assertIn("issue_tracker", manifest)
        self.assertIn("documentation", manifest)

        services_yaml = (
            REPO_ROOT / "custom_components" / "schwirl" / "services.yaml"
        ).read_text(encoding="utf-8")
        self.assertIn("send_alert:", services_yaml)
        self.assertIn("translation_key: alert_category", services_yaml)
        self.assertIn("translation_key: alert_priority", services_yaml)

        hacs = json.loads((REPO_ROOT / "hacs.json").read_text(encoding="utf-8"))
        self.assertEqual("Schwirl", hacs["name"])

    def test_backend_translations_have_complete_key_parity(self) -> None:
        comp_dir = REPO_ROOT / "custom_components" / "schwirl"
        strings = json.loads((comp_dir / "strings.json").read_text(encoding="utf-8"))
        en = json.loads((comp_dir / "translations" / "en.json").read_text(encoding="utf-8"))
        de = json.loads((comp_dir / "translations" / "de.json").read_text(encoding="utf-8"))

        self.assertEqual(strings, en, "strings.json and translations/en.json must stay identical")

        en_paths = _flatten_json_key_paths(en)
        de_paths = _flatten_json_key_paths(de)
        self.assertEqual(
            en_paths,
            de_paths,
            f"Translation key mismatch: missing in de={en_paths - de_paths}, extra in de={de_paths - en_paths}",
        )

        # Ensure all required HA sections and services are localized
        for service_name in ("reload_config", "ring_doorbell", "broadcast", "send_alert"):
            self.assertIn(service_name, en["services"])
            self.assertIn(service_name, de["services"])
        self.assertIn("alert_category", en["selector"])
        self.assertIn("alert_priority", en["selector"])
        self.assertIn("panel_online", en["entity"]["binary_sensor"])

    def test_frontend_i18n_en_de_key_and_validation_code_parity(self) -> None:
        frontend_dir = REPO_ROOT / "custom_components" / "schwirl" / "frontend"
        i18n_path = frontend_dir / "i18n.js"
        self.assertTrue(i18n_path.exists())

        translations = _extract_frontend_i18n_translations(i18n_path)
        self.assertEqual({"en", "de"}, set(translations.keys()))

        en_dict = translations["en"]
        de_dict = translations["de"]
        en_keys = set(en_dict.keys())
        de_keys = set(de_dict.keys())
        self.assertEqual(
            en_keys,
            de_keys,
            f"Frontend i18n key mismatch: missing in de={en_keys - de_keys}, extra in de={de_keys - en_keys}",
        )

        placeholder_re = re.compile(r"\{([a-zA-Z0-9_]+)\}")
        for key in sorted(en_keys):
            self.assertTrue(
                isinstance(en_dict[key], str) and en_dict[key].strip(),
                f"Empty EN translation for key '{key}'",
            )
            self.assertTrue(
                isinstance(de_dict[key], str) and de_dict[key].strip(),
                f"Empty DE translation for key '{key}'",
            )
            self.assertEqual(
                set(placeholder_re.findall(en_dict[key])),
                set(placeholder_re.findall(de_dict[key])),
                f"Placeholder mismatch between EN and DE for key '{key}'",
            )

        # Every backend validation code must have a localized template in both EN and DE
        for code in sorted(validator.VALIDATION_CODES):
            v_key = f"validation.{code}"
            self.assertIn(v_key, en_keys, f"Missing EN validation key '{v_key}'")
            self.assertIn(v_key, de_keys, f"Missing DE validation key '{v_key}'")

        # Every static _t("...") / t("...") call in frontend JS must resolve to a defined key
        panel_js = (frontend_dir / "schwirl-panel.js").read_text(encoding="utf-8")
        helpers_js = (frontend_dir / "entity-helpers.js").read_text(encoding="utf-8")
        static_key_re = re.compile(r'(?:this\._t|\bt)\(\s*"([a-z0-9_.]+)"')
        for fname, src in (("schwirl-panel.js", panel_js), ("entity-helpers.js", helpers_js)):
            for used_key in sorted(set(static_key_re.findall(src))):
                self.assertIn(used_key, en_keys, f"Undefined i18n key '{used_key}' referenced in {fname}")

    def test_frontend_assets_exist_and_define_custom_element(self) -> None:
        frontend_dir = REPO_ROOT / "custom_components" / "schwirl" / "frontend"
        panel_js = (frontend_dir / "schwirl-panel.js").read_text(encoding="utf-8")
        i18n_js = (frontend_dir / "i18n.js").read_text(encoding="utf-8")

        self.assertIn('customElements.define("schwirl-config-panel"', panel_js)
        self.assertIn('from "./i18n.js"', panel_js)
        self.assertIn("schwirl/config/save", panel_js)
        self.assertIn("/api/schwirl/config", panel_js)
        self.assertIn("integration_version", panel_js)
        self.assertIn("plugin-version-badge", panel_js)
        self.assertIn("formatValidationItem", panel_js)
        self.assertIn("music_assistant_entries", panel_js)
        self.assertIn("group_members", panel_js)
        self.assertIn("quick_presets", panel_js)
        self.assertIn("ice_servers", panel_js)
        self.assertIn("send_alert", panel_js)
        self.assertIn("calendar_entities", panel_js)
        self.assertIn("waste_sensor_candidates", panel_js)
        self.assertIn("waste_sensors", panel_js)
        self.assertIn("show_waste_banner", panel_js)
        for preset_hex in ("#455A64", "#F9A825", "#1565C0", "#2E7D32", "#00897B"):
            self.assertIn(preset_hex, panel_js)
        helpers_js = (frontend_dir / "entity-helpers.js").read_text(encoding="utf-8")
        self.assertIn('"calendar"', helpers_js)
        self.assertIn("schwirl_panel_language", i18n_js)
        self.assertIn("Send Test Companion Alert", i18n_js)
        self.assertIn("Calendar & Waste", i18n_js)
        self.assertIn("Kalender & Müllabfuhr", i18n_js)


def _extract_dashboard_i18n_translations(i18n_path: Path) -> dict[str, dict[str, str]]:
    text = i18n_path.read_text(encoding="utf-8")
    match = re.search(
        r"export\s+const\s+DASHBOARD_TRANSLATIONS\s*=\s*(\{.*?\});",
        text,
        flags=re.DOTALL,
    )
    if not match:
        raise AssertionError(
            "Could not locate `export const DASHBOARD_TRANSLATIONS = {...};` in dashboard-i18n.js"
        )
    return json.loads(match.group(1))


class TestSchwirlV06SecurityAndWebDashboard(unittest.TestCase):
    def test_pin_hashing_verification_and_rate_limiter(self) -> None:
        encoded_a = security.hash_pin("1234")
        encoded_b = security.hash_pin("1234")
        self.assertTrue(encoded_a.startswith("pbkdf2_sha256$200000$"))
        self.assertNotEqual(encoded_a, encoded_b)
        self.assertTrue(security.verify_pin("1234", encoded_a))
        self.assertFalse(security.verify_pin("4321", encoded_a))
        self.assertFalse(security.verify_pin("", encoded_a))
        self.assertFalse(security.verify_pin("1234", "invalid$hash"))
        self.assertFalse(security.verify_pin("1234", "sha1$100$aa$bb"))

        for bad_pin in ("123", "1" * 13, "12 34", "1234\n", 1234):
            with self.assertRaises(ValueError):
                security.hash_pin(bad_pin)  # type: ignore[arg-type]

        now = [100.0]
        limiter = security.PinRateLimiter(
            max_attempts=const.PIN_MAX_ATTEMPTS,
            lockout_seconds=const.PIN_LOCKOUT_SECONDS,
            time_fn=lambda: now[0],
        )
        key = ("u_kids", "kids-tablet")
        for _ in range(const.PIN_MAX_ATTEMPTS - 1):
            self.assertEqual(0, limiter.record_failure(key))
            self.assertFalse(limiter.is_locked(key))
        self.assertEqual(const.PIN_LOCKOUT_SECONDS, limiter.record_failure(key))
        self.assertTrue(limiter.is_locked(key))
        self.assertEqual(60, limiter.locked_seconds(key))

        now[0] += 30.0
        self.assertEqual(30, limiter.locked_seconds(key))
        now[0] += 30.0
        self.assertEqual(0, limiter.locked_seconds(key))
        self.assertFalse(limiter.is_locked(key))

        limiter.record_failure(key)
        limiter.record_success(key)
        self.assertEqual(0, limiter.record_failure(key))

    def test_user_isolation_and_default_profile_bypass_prevention(self) -> None:
        cfg = storage.build_default_config()
        cfg["kiosk_pin_hash"] = security.hash_pin("9999")
        cfg["default_profile"] = "hallway-main"  # unrestricted profile
        cfg["profiles"][0]["allowed_ha_users"] = []  # hallway-main: unrestricted
        cfg["profiles"][1]["allowed_ha_users"] = ["u_parent"]  # kitchen-mid: parent only
        cfg["profiles"][2]["allowed_ha_users"] = ["u_kids", "KidsName"]  # bedroom-mini: kids
        cfg["profiles"][2]["enforce_entity_scope"] = True
        cfg["profiles"][2]["kiosk_pin_hash"] = security.hash_pin("1111")

        admin = types.SimpleNamespace(id="u_admin", name="Admin", is_admin=True)
        kids_by_id = types.SimpleNamespace(id="u_kids", name="Different", is_admin=False)
        kids_by_name = types.SimpleNamespace(id="u_other", name="kidsname", is_admin=False)
        guest = types.SimpleNamespace(id="u_guest", name="Guest", is_admin=False)

        admin_filtered = security.filter_config_for_user(cfg, admin)
        self.assertEqual(3, len(admin_filtered["profiles"]))
        self.assertEqual("hallway-main", admin_filtered["default_profile"])

        for kids_user in (kids_by_id, kids_by_name):
            kids_filtered = security.filter_config_for_user(cfg, kids_user)
            self.assertEqual(
                ["bedroom-mini"],
                [p["device_id"] for p in kids_filtered["profiles"]],
            )
            # Critical: must NOT fall back to unrestricted default_profile ("hallway-main")
            self.assertIsNone(kids_filtered["default_profile"])

        guest_filtered = security.filter_config_for_user(cfg, guest)
        self.assertEqual(["hallway-main"], [p["device_id"] for p in guest_filtered["profiles"]])
        self.assertEqual("hallway-main", guest_filtered["default_profile"])

        # strip_internal_fields_for_android removes all web/security fields
        android_cfg = http_api.resolve_served_config(cfg, HomeAssistant())
        self.assertNotIn("kiosk_pin_hash", android_cfg)
        self.assertNotIn("has_global_pin", android_cfg)
        for prof in android_cfg["profiles"]:
            self.assertNotIn("allowed_ha_users", prof)
            self.assertNotIn("enforce_entity_scope", prof)
            self.assertNotIn("kiosk_pin_hash", prof)
            self.assertNotIn("has_pin", prof)
        self.assertNotIn("allowed_ha_users", android_cfg["default_profile"])

        # prepare_bootstrap_payload replaces hashes with booleans & preserves isolation fields
        boot_kids = security.prepare_bootstrap_payload(cfg, kids_by_id, HomeAssistant())
        self.assertTrue(boot_kids["has_global_pin"])
        self.assertNotIn("kiosk_pin_hash", boot_kids)
        self.assertIsNone(boot_kids["default_profile"])
        self.assertEqual(1, len(boot_kids["profiles"]))
        self.assertTrue(boot_kids["profiles"][0]["has_pin"])
        self.assertNotIn("kiosk_pin_hash", boot_kids["profiles"][0])
        self.assertEqual(["u_kids", "KidsName"], boot_kids["profiles"][0]["allowed_ha_users"])
        self.assertTrue(boot_kids["profiles"][0]["enforce_entity_scope"])

    def test_validator_validates_allowed_ha_users_and_enforce_entity_scope(self) -> None:
        cfg = storage.build_default_config()
        cfg["has_global_pin"] = True
        cfg["profiles"][0]["allowed_ha_users"] = ["u_kids", "Alice"]
        cfg["profiles"][0]["enforce_entity_scope"] = True
        cfg["profiles"][0]["has_pin"] = False
        report_ok = validator.validate_config(cfg)
        self.assertTrue(report_ok.is_valid, f"Unexpected errors: {report_ok.errors}")

        bad = storage.build_default_config()
        bad["profiles"][0]["allowed_ha_users"] = "u_kids"
        bad["profiles"][1]["allowed_ha_users"] = ["valid", "   ", 42]
        bad["profiles"][0]["enforce_entity_scope"] = "yes"
        report_bad = validator.validate_config(bad)
        self.assertFalse(report_bad.is_valid)
        items = {(item["path"], item["code"]) for item in report_bad.error_items}
        self.assertIn(("profiles[0].allowed_ha_users", "must_be_list"), items)
        self.assertIn(("profiles[1].allowed_ha_users[1]", "must_be_non_empty_string"), items)
        self.assertIn(("profiles[1].allowed_ha_users[2]", "must_be_non_empty_string"), items)
        self.assertIn(("profiles[0].enforce_entity_scope", "must_be_boolean"), items)

    def test_http_api_strips_internal_fields_and_filters_by_hass_user(self) -> None:
        class _ReqWithUser(dict):
            def __init__(self, headers, hass_user) -> None:
                super().__init__(hass_user=hass_user)
                self.headers = headers

        async def _run_clean() -> None:
            hass = HomeAssistant()
            store = storage.SchwirlConfigStore(hass)
            await store.async_load()
            cfg = store.config
            cfg["kiosk_pin_hash"] = security.hash_pin("4321")
            cfg["profiles"][1]["allowed_ha_users"] = ["u_kids"]
            cfg["profiles"][1]["enforce_entity_scope"] = True
            cfg["profiles"][1]["kiosk_pin_hash"] = security.hash_pin("5678")
            self.assertTrue((await store.async_save(cfg)).is_valid)

            view = http_api.SchwirlConfigView(store, hass)
            resp_anon = await view.get(types.SimpleNamespace(headers={}))
            body_anon = json.loads(resp_anon.text)
            self.assertNotIn("kiosk_pin_hash", body_anon)
            for p in body_anon["profiles"]:
                self.assertNotIn("kiosk_pin_hash", p)
                self.assertNotIn("allowed_ha_users", p)
                self.assertNotIn("enforce_entity_scope", p)

            kids = types.SimpleNamespace(id="u_kids", name="Kids", is_admin=False)
            resp_kids = await view.get(_ReqWithUser({}, kids))
            body_kids = json.loads(resp_kids.text)
            # /api/schwirl/config serves Android v1.1.0 and must NOT filter profiles by hass_user
            self.assertEqual(
                ["hallway-main", "kitchen-mid", "bedroom-mini"],
                [p["device_id"] for p in body_kids["profiles"]],
            )
            self.assertIsInstance(body_kids["default_profile"], dict)
            self.assertEqual("hallway-main", body_kids["default_profile"]["device_id"])
            self.assertNotIn("kiosk_pin_hash", body_kids)
            self.assertNotIn("has_global_pin", body_kids)
            for p in body_kids["profiles"]:
                self.assertNotIn("kiosk_pin_hash", p)
                self.assertNotIn("allowed_ha_users", p)
                self.assertNotIn("enforce_entity_scope", p)
                self.assertNotIn("has_pin", p)

        asyncio.run(_run_clean())

    def test_websocket_pin_set_verify_users_and_save_preservation(self) -> None:
        async def _run() -> None:
            websocket_api._PIN_RATE_LIMITER.reset()
            hass = HomeAssistant()
            hass.auth.set_users(
                [
                    types.SimpleNamespace(id="u_admin", name="Sam", is_admin=True, is_active=True, system_generated=False),
                    types.SimpleNamespace(id="u_kids", name="Kids", is_admin=False, is_active=True, system_generated=False),
                    types.SimpleNamespace(id="u_disabled", name="Old", is_admin=False, is_active=False, system_generated=False),
                    types.SimpleNamespace(id="u_sys", name="Supervisor", is_admin=True, is_active=True, system_generated=True),
                ]
            )
            store = storage.SchwirlConfigStore(hass)
            await store.async_load()
            tracker = presence.SchwirlPresenceTracker(hass, offline_timeout_seconds=90)
            tracker.start(store.profile_device_ids())
            hass.data[const.DOMAIN] = {"entry_1": {"store": store, "presence": tracker}}

            admin = types.SimpleNamespace(id="u_admin", name="Sam", is_admin=True)
            conn = _FakeWsConnection(user=admin)

            # Users list filters out inactive & system-generated users
            await websocket_api.ws_users_list(hass, conn, {"id": 1, "type": "schwirl/users/list"})
            _, users_res = conn.results[-1]
            self.assertEqual(
                [
                    {"id": "u_admin", "name": "Sam", "is_admin": True},
                    {"id": "u_kids", "name": "Kids", "is_admin": False},
                ],
                users_res["users"],
            )

            # Verify PIN before configured -> configured=False
            await websocket_api.ws_verify_pin(
                hass, conn, {"id": 2, "type": "schwirl/verify_pin", "pin": "1234"}
            )
            self.assertEqual({"valid": False, "locked_seconds": 0, "configured": False}, conn.results[-1][1])

            # Invalid short PIN rejected
            await websocket_api.ws_pin_set(hass, conn, {"id": 3, "type": "schwirl/pin/set", "pin": "12"})
            self.assertEqual("invalid_pin", conn.errors[-1][1])

            # Set global PIN and per-profile PIN
            await websocket_api.ws_pin_set(hass, conn, {"id": 4, "type": "schwirl/pin/set", "pin": "1234"})
            self.assertEqual(
                {"ok": True, "has_global_pin": True, "device_id": None, "has_pin": True},
                conn.results[-1][1],
            )
            await websocket_api.ws_pin_set(
                hass,
                conn,
                {"id": 5, "type": "schwirl/pin/set", "pin": "5678", "device_id": "bedroom-mini"},
            )
            self.assertEqual(
                {"ok": True, "has_global_pin": True, "device_id": "bedroom-mini", "has_pin": True},
                conn.results[-1][1],
            )

            # ws_config_get strips hashes and exposes booleans
            websocket_api.ws_config_get(hass, conn, {"id": 6, "type": "schwirl/config/get"})
            cfg_res = conn.results[-1][1]["config"]
            self.assertNotIn("kiosk_pin_hash", cfg_res)
            self.assertTrue(cfg_res["has_global_pin"])
            self.assertFalse(cfg_res["profiles"][0]["has_pin"])
            self.assertTrue(cfg_res["profiles"][2]["has_pin"])

            # Saving edited config from Configurator MUST preserve stored PIN hashes
            edited = cfg_res
            edited["profiles"][0]["display_name"] = "Hallway Renamed"
            await websocket_api.ws_config_save(
                hass,
                conn,
                {"id": 7, "type": "schwirl/config/save", "config": edited},
            )
            save_res = conn.results[-1][1]
            self.assertTrue(save_res["saved"])
            self.assertNotIn("kiosk_pin_hash", save_res["config"])
            self.assertTrue(save_res["config"]["has_global_pin"])
            self.assertTrue(save_res["config"]["profiles"][2]["has_pin"])
            self.assertIn("kiosk_pin_hash", store.config)
            self.assertIn("kiosk_pin_hash", store.config["profiles"][2])

            # Profile PIN takes precedence over global PIN for bedroom-mini; hallway-main uses global
            await websocket_api.ws_verify_pin(
                hass, conn, {"id": 8, "type": "schwirl/verify_pin", "pin": "5678", "device_id": "bedroom-mini"}
            )
            self.assertTrue(conn.results[-1][1]["valid"])
            await websocket_api.ws_verify_pin(
                hass, conn, {"id": 9, "type": "schwirl/verify_pin", "pin": "1234", "device_id": "bedroom-mini"}
            )
            self.assertFalse(conn.results[-1][1]["valid"])
            await websocket_api.ws_verify_pin(
                hass, conn, {"id": 10, "type": "schwirl/verify_pin", "pin": "1234", "device_id": "hallway-main"}
            )
            self.assertTrue(conn.results[-1][1]["valid"])
            self.assertTrue(any(fn is security.hash_pin for fn, _ in hass.executor_calls))
            self.assertTrue(any(fn is security.verify_pin for fn, _ in hass.executor_calls))

            # Rate limiting after 5 failures on hallway-main
            for idx in range(5):
                await websocket_api.ws_verify_pin(
                    hass, conn, {"id": 20 + idx, "type": "schwirl/verify_pin", "pin": "0000", "device_id": "hallway-main"}
                )
            self.assertFalse(conn.results[-1][1]["valid"])
            self.assertGreater(conn.results[-1][1]["locked_seconds"], 0)
            # Even correct PIN is blocked while locked out
            await websocket_api.ws_verify_pin(
                hass, conn, {"id": 30, "type": "schwirl/verify_pin", "pin": "1234", "device_id": "hallway-main"}
            )
            self.assertFalse(conn.results[-1][1]["valid"])
            self.assertGreater(conn.results[-1][1]["locked_seconds"], 0)

            # Clear global PIN
            await websocket_api.ws_pin_set(hass, conn, {"id": 31, "type": "schwirl/pin/set", "pin": ""})
            self.assertFalse(conn.results[-1][1]["has_global_pin"])
            self.assertNotIn("kiosk_pin_hash", store.config)
            tracker.stop()

        asyncio.run(_run())

    def test_websocket_dashboard_bootstrap_and_call_service_scope_enforcement(self) -> None:
        async def _run() -> None:
            hass = HomeAssistant()
            hass.config_entries.set_entries(
                const.MUSIC_ASSISTANT_DOMAIN,
                [types.SimpleNamespace(entry_id="ma_live_01", title="Music Assistant", disabled_by=None)],
            )
            store = storage.SchwirlConfigStore(hass)
            await store.async_load()
            cfg = store.config
            cfg["kiosk_pin_hash"] = security.hash_pin("4444")
            cfg["profiles"][0]["allowed_ha_users"] = []  # hallway-main
            cfg["profiles"][2]["allowed_ha_users"] = ["u_kids"]  # bedroom-mini
            cfg["profiles"][2]["enforce_entity_scope"] = True
            cfg["profiles"][2]["pages"][0]["tiles"].append(
                {
                    "type": "light",
                    "id": "kids_lamp",
                    "label": "Kids Lamp",
                    "entity_id": "light.kids_lamp",
                    "column_span": 1,
                }
            )
            cfg["profiles"][2]["pages"][0]["tiles"].append(
                {
                    "type": "media",
                    "id": "kids_speaker",
                    "label": "Kids Speaker",
                    "entity_id": "media_player.kids_room",
                    "group_members": ["media_player.kids_bath"],
                    "column_span": 1,
                }
            )
            self.assertTrue((await store.async_save(cfg)).is_valid)
            tracker = presence.SchwirlPresenceTracker(hass, offline_timeout_seconds=90)
            tracker.start(store.profile_device_ids())
            hass.data[const.DOMAIN] = {"entry_1": {"store": store, "presence": tracker}}

            kids = types.SimpleNamespace(id="u_kids", name="Kids", is_admin=False)
            kids_conn = _FakeWsConnection(user=kids)

            # Bootstrap filters profiles, suppresses default_profile fallback, strips hashes
            websocket_api.ws_dashboard_bootstrap(
                hass, kids_conn, {"id": 1, "type": "schwirl/dashboard/bootstrap"}
            )
            boot = kids_conn.results[-1][1]
            self.assertTrue(boot["has_global_pin"])
            self.assertEqual(const.INTEGRATION_VERSION, boot["integration_version"])
            self.assertEqual({"id": "u_kids", "name": "Kids", "is_admin": False}, boot["user"])
            self.assertEqual(["bedroom-mini"], [p["device_id"] for p in boot["config"]["profiles"]])
            self.assertIsNone(boot["config"]["default_profile"])
            self.assertNotIn("kiosk_pin_hash", boot["config"])

            # Allowed entity in kids profile succeeds
            hass.services.next_response = {"ok": True}
            await websocket_api.ws_dashboard_call_service(
                hass,
                kids_conn,
                {
                    "id": 2,
                    "type": "schwirl/dashboard/call_service",
                    "device_id": "bedroom-mini",
                    "domain": "light",
                    "service": "turn_on",
                    "target": {"entity_id": "light.kids_lamp"},
                    "service_data": {"brightness_pct": 80},
                    "return_response": True,
                },
            )
            self.assertEqual({"response": {"ok": True}}, kids_conn.results[-1][1])
            self.assertEqual("light", hass.services.calls[-1]["domain"])
            self.assertEqual({"entity_id": "light.kids_lamp"}, hass.services.calls[-1]["target"])

            # Out-of-scope entity switch.kitchen_oven is BLOCKED
            await websocket_api.ws_dashboard_call_service(
                hass,
                kids_conn,
                {
                    "id": 3,
                    "type": "schwirl/dashboard/call_service",
                    "device_id": "bedroom-mini",
                    "domain": "switch",
                    "service": "turn_on",
                    "target": {"entity_id": "switch.kitchen_oven"},
                },
            )
            self.assertEqual((3, "unauthorized"), kids_conn.errors[-1][:2])

            # Wildcard "all" is BLOCKED
            await websocket_api.ws_dashboard_call_service(
                hass,
                kids_conn,
                {
                    "id": 4,
                    "type": "schwirl/dashboard/call_service",
                    "device_id": "bedroom-mini",
                    "domain": "light",
                    "service": "turn_off",
                    "target": {"entity_id": "all"},
                },
            )
            self.assertEqual((4, "unauthorized"), kids_conn.errors[-1][:2])

            # Area target bypass & out-of-scope group_members are BLOCKED
            await websocket_api.ws_dashboard_call_service(
                hass,
                kids_conn,
                {
                    "id": 5,
                    "type": "schwirl/dashboard/call_service",
                    "device_id": "bedroom-mini",
                    "domain": "light",
                    "service": "turn_off",
                    "target": {"area_id": "kitchen"},
                },
            )
            self.assertEqual((5, "unauthorized"), kids_conn.errors[-1][:2])

            await websocket_api.ws_dashboard_call_service(
                hass,
                kids_conn,
                {
                    "id": 6,
                    "type": "schwirl/dashboard/call_service",
                    "device_id": "bedroom-mini",
                    "domain": "media_player",
                    "service": "join",
                    "target": {"entity_id": "media_player.kids_room"},
                    "service_data": {"group_members": ["media_player.master_bedroom"]},
                },
            )
            self.assertEqual((6, "unauthorized"), kids_conn.errors[-1][:2])

            # Inaccessible profile hallway-main is BLOCKED
            await websocket_api.ws_dashboard_call_service(
                hass,
                kids_conn,
                {
                    "id": 7,
                    "type": "schwirl/dashboard/call_service",
                    "device_id": "hallway-main",
                    "domain": "light",
                    "service": "turn_on",
                    "target": {"entity_id": "light.hallway"},
                },
            )
            self.assertEqual((7, "unauthorized"), kids_conn.errors[-1][:2])

            # Safe Music Assistant read/search services succeed with matching MA entry
            hass.services.next_response = {"items": ["Track 1"]}
            await websocket_api.ws_dashboard_call_service(
                hass,
                kids_conn,
                {
                    "id": 8,
                    "type": "schwirl/dashboard/call_service",
                    "device_id": "bedroom-mini",
                    "domain": "music_assistant",
                    "service": "search",
                    "service_data": {"name": "Lullaby", "config_entry_id": "ma_live_01"},
                    "return_response": True,
                },
            )
            self.assertEqual({"response": {"items": ["Track 1"]}}, kids_conn.results[-1][1])

            # Unauthorized MA config_entry_id is BLOCKED
            await websocket_api.ws_dashboard_call_service(
                hass,
                kids_conn,
                {
                    "id": 9,
                    "type": "schwirl/dashboard/call_service",
                    "device_id": "bedroom-mini",
                    "domain": "music_assistant",
                    "service": "get_library",
                    "service_data": {"config_entry_id": "rogue_ma_entry"},
                    "return_response": True,
                },
            )
            self.assertEqual((9, "unauthorized"), kids_conn.errors[-1][:2])
            tracker.stop()

        asyncio.run(_run())

    def test_config_flow_and_dashboard_panel_registration_lifecycle(self) -> None:
        async def _run() -> None:
            flow = config_flow.SchwirlConfigFlow()
            form = await flow.async_step_user(None)
            self.assertEqual("form", form["type"])
            created = await flow.async_step_user(
                {
                    const.CONF_SHOW_SIDEBAR_PANEL: True,
                    const.CONF_SHOW_DASHBOARD_PANEL: False,
                    const.CONF_OFFLINE_TIMEOUT_SECONDS: 120,
                }
            )
            self.assertEqual("create_entry", created["type"])
            self.assertFalse(created["options"][const.CONF_SHOW_DASHBOARD_PANEL])

            entry = sys.modules["homeassistant.config_entries"].ConfigEntry(
                entry_id="entry_dash",
                options={
                    const.CONF_SHOW_SIDEBAR_PANEL: True,
                    const.CONF_SHOW_DASHBOARD_PANEL: True,
                    const.CONF_OFFLINE_TIMEOUT_SECONDS: 90,
                },
            )
            opt_flow = config_flow.SchwirlConfigFlow.async_get_options_flow(entry)
            opt_form = await opt_flow.async_step_init(None)
            self.assertEqual("form", opt_form["type"])
            opt_saved = await opt_flow.async_step_init(
                {
                    const.CONF_SHOW_SIDEBAR_PANEL: True,
                    const.CONF_SHOW_DASHBOARD_PANEL: False,
                    const.CONF_OFFLINE_TIMEOUT_SECONDS: 90,
                }
            )
            self.assertFalse(opt_saved["data"][const.CONF_SHOW_DASHBOARD_PANEL])

            hass = HomeAssistant()
            ok = await schwirl_init.async_setup_entry(hass, entry)
            self.assertTrue(ok)
            panel_urls = {p["frontend_url_path"]: p for p in hass.registered_panels}
            self.assertIn(const.PANEL_URL_PATH, panel_urls)
            self.assertIn(const.DASHBOARD_PANEL_URL_PATH, panel_urls)
            self.assertTrue(panel_urls[const.PANEL_URL_PATH]["require_admin"])
            self.assertFalse(panel_urls[const.DASHBOARD_PANEL_URL_PATH]["require_admin"])
            self.assertIn(
                f"{const.STATIC_FRONTEND_URL}/dashboard/schwirl-dashboard.js?v={const.VERSION}",
                panel_urls[const.DASHBOARD_PANEL_URL_PATH]["module_url"],
            )

            unloaded = await schwirl_init.async_unload_entry(hass, entry)
            self.assertTrue(unloaded)
            self.assertIn(const.PANEL_URL_PATH, hass.removed_panels)
            self.assertIn(const.DASHBOARD_PANEL_URL_PATH, hass.removed_panels)

        asyncio.run(_run())

    def test_dashboard_i18n_and_es_module_exports_static_checks(self) -> None:
        dashboard_dir = REPO_ROOT / "custom_components" / "schwirl" / "frontend" / "dashboard"
        if not dashboard_dir.exists():
            self.skipTest("frontend/dashboard directory not created yet")

        dash_i18n_path = dashboard_dir / "dashboard-i18n.js"
        if dash_i18n_path.exists():
            translations = _extract_dashboard_i18n_translations(dash_i18n_path)
            self.assertEqual({"en", "de"}, set(translations.keys()))
            en_dict = translations["en"]
            de_dict = translations["de"]
            self.assertEqual(
                set(en_dict.keys()),
                set(de_dict.keys()),
                f"Dashboard i18n mismatch: {set(en_dict.keys()) ^ set(de_dict.keys())}",
            )
            placeholder_re = re.compile(r"\{([a-zA-Z0-9_]+)\}")
            for key, en_val in en_dict.items():
                self.assertTrue(isinstance(en_val, str) and en_val.strip(), f"Empty EN key {key}")
                self.assertTrue(isinstance(de_dict[key], str) and de_dict[key].strip(), f"Empty DE key {key}")
                self.assertEqual(
                    set(placeholder_re.findall(en_val)),
                    set(placeholder_re.findall(de_dict[key])),
                    f"Placeholder mismatch for dashboard key '{key}'",
                )

        js_files = sorted(dashboard_dir.glob("*.js"))
        export_re = re.compile(
            r"export\s+(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)"
        )
        named_export_re = re.compile(r"export\s*\{([^}]+)\}")
        import_re = re.compile(r'import\s*\{([^}]+)\}\s*from\s*["\'](\./[^"\']+)["\']')

        exports_by_file: dict[str, set[str]] = {}
        for js_path in js_files:
            src = js_path.read_text(encoding="utf-8")
            self.assertNotIn("onclick=", src.lower(), f"Inline onclick= found in {js_path.name}")
            exported = set(export_re.findall(src))
            for block in named_export_re.findall(src):
                for part in block.split(","):
                    sym = part.strip().split(" as ")[-1].strip()
                    if sym:
                        exported.add(sym)
            exports_by_file[js_path.name] = exported

        for js_path in js_files:
            src = js_path.read_text(encoding="utf-8")
            for symbols_raw, rel_target in import_re.findall(src):
                target_path = (js_path.parent / rel_target).resolve()
                if not target_path.exists():
                    continue
                target_exports = exports_by_file.get(target_path.name, set())
                for part in symbols_raw.split(","):
                    sym = part.strip().split(" as ")[0].strip()
                    if sym:
                        self.assertIn(
                            sym,
                            target_exports,
                            f"{js_path.name} imports '{sym}' from {rel_target}, which does not export it",
                        )

    def test_pin_verify_rejects_excessive_iterations_and_target_keyed_lockout(self) -> None:
        # verify_pin must reject hashes with iterations > 1_000_000 without burning CPU
        self.assertFalse(security.verify_pin("1234", "pbkdf2_sha256$1000001$aa$bb"))
        self.assertFalse(security.verify_pin("1234", "pbkdf2_sha256$0$aa$bb"))

        async def _run() -> None:
            websocket_api._PIN_RATE_LIMITER.reset()
            hass = HomeAssistant()
            store = storage.SchwirlConfigStore(hass)
            await store.async_load()
            tracker = presence.SchwirlPresenceTracker(hass, offline_timeout_seconds=90)
            tracker.start(store.profile_device_ids())
            hass.data[const.DOMAIN] = {"entry_1": {"store": store, "presence": tracker}}

            admin = types.SimpleNamespace(id="u_admin", name="Sam", is_admin=True)
            admin_conn = _FakeWsConnection(user=admin)
            await websocket_api.ws_pin_set(
                hass, admin_conn, {"id": 1, "type": "schwirl/pin/set", "pin": "4321"}
            )
            await websocket_api.ws_pin_set(
                hass,
                admin_conn,
                {"id": 2, "type": "schwirl/pin/set", "pin": "8765", "device_id": "bedroom-mini"},
            )
            self.assertEqual(2, sum(1 for fn, _ in hass.executor_calls if fn is security.hash_pin))

            # Rotating fake/unconfigured device_ids and users share the single ("global",) lockout key
            rotating_users = [
                types.SimpleNamespace(id="u_1", name="One", is_admin=False),
                types.SimpleNamespace(id="u_2", name="Two", is_admin=False),
                None,
                types.SimpleNamespace(id="u_3", name="Three", is_admin=False),
                types.SimpleNamespace(id="u_4", name="Four", is_admin=False),
            ]
            fake_devices = ["fake-dev-1", "fake-dev-2", None, "hallway-main", "fake-dev-3"]
            for idx, (user_obj, dev_id) in enumerate(zip(rotating_users, fake_devices)):
                conn = _FakeWsConnection(user=user_obj)
                await websocket_api.ws_verify_pin(
                    hass,
                    conn,
                    {
                        "id": 100 + idx,
                        "type": "schwirl/verify_pin",
                        "pin": "0000",
                        "device_id": dev_id,
                    },
                )
                _, res = conn.results[-1]
                self.assertFalse(res["valid"])
                if idx < const.PIN_MAX_ATTEMPTS - 1:
                    self.assertEqual(0, res["locked_seconds"])
                else:
                    self.assertGreater(res["locked_seconds"], 0)

            # A new fake device_id and new user is STILL locked out even with the valid global PIN
            attacker_conn = _FakeWsConnection(
                user=types.SimpleNamespace(id="u_99", name="Attacker", is_admin=False)
            )
            await websocket_api.ws_verify_pin(
                hass,
                attacker_conn,
                {
                    "id": 200,
                    "type": "schwirl/verify_pin",
                    "pin": "4321",
                    "device_id": "fake-dev-99",
                },
            )
            self.assertFalse(attacker_conn.results[-1][1]["valid"])
            self.assertGreater(attacker_conn.results[-1][1]["locked_seconds"], 0)

            # Profile with its own kiosk_pin_hash ("bedroom-mini") uses ("profile", "bedroom-mini")
            profile_conn = _FakeWsConnection(user=None)
            await websocket_api.ws_verify_pin(
                hass,
                profile_conn,
                {
                    "id": 201,
                    "type": "schwirl/verify_pin",
                    "pin": "8765",
                    "device_id": "bedroom-mini",
                },
            )
            self.assertTrue(profile_conn.results[-1][1]["valid"])
            self.assertEqual(0, profile_conn.results[-1][1]["locked_seconds"])
            self.assertTrue(any(fn is security.verify_pin for fn, _ in hass.executor_calls))
            tracker.stop()

        asyncio.run(_run())

    def test_scope_policy_matrix_and_websocket_enforcement(self) -> None:
        async def _run() -> None:
            hass = HomeAssistant()
            hass.config_entries.set_entries(
                const.MUSIC_ASSISTANT_DOMAIN,
                [types.SimpleNamespace(entry_id="ma_live_01", title="Music Assistant", disabled_by=None)],
            )
            store = storage.SchwirlConfigStore(hass)
            await store.async_load()
            cfg = store.config
            cfg["theme"]["theme_entity_id"] = "input_select.theme_mode"
            cfg["theme"]["brightness_entity_id"] = "input_number.panel_brightness"
            cfg["theme"]["lux_sensor_entity_id"] = "sensor.hall_lux"
            cfg["doorbell"]["default_camera_entity_id"] = "camera.front_door"
            cfg["intercom"]["global_dnd_entity_id"] = "input_boolean.global_dnd"

            kids_profile = cfg["profiles"][2]  # bedroom-mini
            kids_profile["allowed_ha_users"] = ["u_kids"]
            kids_profile["enforce_entity_scope"] = True
            kids_profile["dnd_entity_id"] = "input_boolean.bedroom_dnd"
            kids_profile["pages"][0]["tiles"].extend(
                [
                    {
                        "type": "light",
                        "id": "kids_lamp",
                        "label": "Kids Lamp",
                        "entity_id": "light.kids_lamp",
                    },
                    {
                        "type": "switch",
                        "id": "kids_fan",
                        "label": "Kids Fan",
                        "entity_id": "switch.kids_fan",
                    },
                    {
                        "type": "climate",
                        "id": "kids_heat",
                        "label": "Kids Heater",
                        "entity_id": "climate.kids_room",
                    },
                    {
                        "type": "scene",
                        "id": "kids_scene",
                        "label": "Bedtime Scene",
                        "entity_id": "scene.kids_bedtime",
                    },
                    {
                        "type": "scene",
                        "id": "kids_script",
                        "label": "Nightlight Script",
                        "entity_id": "script.kids_nightlight",
                    },
                    {
                        "type": "media",
                        "id": "kids_speaker",
                        "label": "Kids Speaker",
                        "entity_id": "media_player.kids_room",
                        "group_members": ["media_player.kids_bath"],
                    },
                    {
                        "type": "calendar",
                        "id": "kids_cal",
                        "label": "Kids Calendar",
                        "calendars": [{"entity_id": "calendar.kids_school"}],
                        "waste_sensors": [{"entity_id": "sensor.waste_paper"}],
                    },
                    {
                        "type": "camera",
                        "id": "kids_cam",
                        "label": "Nursery Cam",
                        "entity_id": "camera.nursery",
                    },
                    {
                        "type": "intercom_shortcut",
                        "id": "kids_broadcast",
                        "label": "Broadcast",
                        "action": "broadcast",
                    },
                ]
            )
            # Also add a weather sensor on the existing weather_clock tile
            kids_profile["pages"][0]["tiles"][0]["weather_entity_id"] = "weather.home"
            kids_profile["pages"][0]["tiles"][0]["indoor_temp_entity_id"] = "sensor.kids_temp"

            self.assertTrue((await store.async_save(cfg)).is_valid)
            tracker = presence.SchwirlPresenceTracker(hass, offline_timeout_seconds=90)
            tracker.start(store.profile_device_ids())
            hass.data[const.DOMAIN] = {"entry_1": {"store": store, "presence": tracker}}

            scope = scope_policy.build_profile_scope(kids_profile, cfg, hass)
            self.assertEqual(
                frozenset({"camera.nursery", "camera.front_door"}),
                scope.camera_entities,
            )
            self.assertTrue(
                {
                    "light.kids_lamp",
                    "switch.kids_fan",
                    "climate.kids_room",
                    "scene.kids_bedtime",
                    "script.kids_nightlight",
                    "media_player.kids_room",
                    "media_player.kids_bath",
                    "calendar.kids_school",
                    "sensor.waste_paper",
                    "camera.nursery",
                    "camera.front_door",
                    "weather.home",
                    "sensor.kids_temp",
                    "input_boolean.bedroom_dnd",
                    "input_select.theme_mode",
                    "input_number.panel_brightness",
                    "sensor.hall_lux",
                }.issubset(scope.readable_entities)
            )

            # script.evil + allowed light -> rejected
            self.assertIsNotNone(
                scope.check_call(
                    "light",
                    "turn_on",
                    {},
                    {"entity_id": ["light.kids_lamp", "script.evil"]},
                )
            )
            self.assertIsNotNone(
                scope.check_call(
                    "script",
                    "turn_on",
                    {},
                    {"entity_id": ["script.kids_nightlight", "script.evil"]},
                )
            )
            self.assertIsNotNone(
                scope.check_call(
                    "light",
                    "turn_on",
                    {"entity_id": "script.evil"},
                    {"entity_id": "light.kids_lamp"},
                )
            )
            # Unlisted domain/service (e.g. homeassistant.turn_on, camera.snapshot) -> rejected
            self.assertIsNotNone(
                scope.check_call("homeassistant", "turn_on", {}, {"entity_id": "light.kids_lamp"})
            )
            self.assertIsNotNone(
                scope.check_call("camera", "snapshot", {}, {"entity_id": "camera.nursery"})
            )
            # Cross-room entity -> rejected
            self.assertIsNotNone(
                scope.check_call("light", "turn_on", {}, {"entity_id": "light.hallway"})
            )
            # Allowed tile service calls pass
            self.assertIsNone(
                scope.check_call("light", "toggle", {}, {"entity_id": "light.kids_lamp"})
            )
            self.assertIsNone(
                scope.check_call("climate", "set_temperature", {"temperature": 21}, {"entity_id": "climate.kids_room"})
            )
            self.assertIsNone(
                scope.check_call("scene", "turn_on", {}, {"entity_id": "scene.kids_bedtime"})
            )
            self.assertIsNone(
                scope.check_call("script", "turn_on", {}, {"entity_id": "script.kids_nightlight"})
            )
            self.assertIsNone(
                scope.check_call("calendar", "get_events", {}, {"entity_id": "calendar.kids_school"})
            )
            self.assertIsNone(
                scope.check_call("input_boolean", "toggle", {}, {"entity_id": "input_boolean.bedroom_dnd"})
            )
            self.assertIsNone(
                scope.check_call("music_assistant", "play_media", {}, {"entity_id": "media_player.kids_room"})
            )
            self.assertIsNone(
                scope.check_call("music_assistant", "get_queue", {}, {"entity_id": "media_player.kids_room"})
            )

            # media_player.join subset check
            self.assertIsNone(
                scope.check_call(
                    "media_player",
                    "join",
                    {"group_members": ["media_player.kids_bath"]},
                    {"entity_id": "media_player.kids_room"},
                )
            )
            self.assertIsNotNone(
                scope.check_call(
                    "media_player",
                    "join",
                    {"group_members": ["media_player.master_bedroom"]},
                    {"entity_id": "media_player.kids_room"},
                )
            )
            self.assertIsNotNone(
                scope.check_call(
                    "media_player",
                    "join",
                    {"group_members": []},
                    {"entity_id": "media_player.kids_room"},
                )
            )

            # schwirl.broadcast forced from_display_name & allow_broadcast check
            kids_user = types.SimpleNamespace(id="u_kids", name="Kids", is_admin=False)
            kids_conn = _FakeWsConnection(user=kids_user)

            # Peer with allow_broadcast=True succeeds and forces from_display_name
            await websocket_api.ws_dashboard_call_service(
                hass,
                kids_conn,
                {
                    "id": 1,
                    "type": "schwirl/dashboard/call_service",
                    "device_id": "bedroom-mini",
                    "domain": "schwirl",
                    "service": "broadcast",
                    "service_data": {
                        "target_device_id": "kitchen-mid",
                        "from_display_name": "Spoofed Admin",
                    },
                },
            )
            self.assertEqual([], kids_conn.errors)
            self.assertEqual("Bedroom Mini", hass.services.calls[-1]["service_data"]["from_display_name"])
            self.assertEqual("kitchen-mid", hass.services.calls[-1]["service_data"]["target_device_id"])

            # Peer with allow_broadcast=False ("bedroom-mini") is REJECTED
            await websocket_api.ws_dashboard_call_service(
                hass,
                kids_conn,
                {
                    "id": 2,
                    "type": "schwirl/dashboard/call_service",
                    "device_id": "bedroom-mini",
                    "domain": "schwirl",
                    "service": "broadcast",
                    "service_data": {"target_device_id": "bedroom-mini"},
                },
            )
            self.assertEqual((2, "unauthorized"), kids_conn.errors[-1][:2])

            # script.evil + allowed light via WS -> REJECTED
            await websocket_api.ws_dashboard_call_service(
                hass,
                kids_conn,
                {
                    "id": 3,
                    "type": "schwirl/dashboard/call_service",
                    "device_id": "bedroom-mini",
                    "domain": "light",
                    "service": "turn_on",
                    "target": {"entity_id": ["light.kids_lamp", "script.evil"]},
                },
            )
            self.assertEqual((3, "unauthorized"), kids_conn.errors[-1][:2])

            # toggle_dnd falls back to intercom.global_dnd_entity_id when profile dnd_entity_id is None
            fallback_profile = {
                "device_id": "guest-panel",
                "display_name": "Guest Panel",
                "dnd_entity_id": None,
                "pages": [
                    {
                        "id": "main",
                        "title": "Main",
                        "tiles": [
                            {
                                "type": "intercom_shortcut",
                                "id": "dnd",
                                "label": "DND",
                                "action": "toggle_dnd",
                            }
                        ],
                    }
                ],
            }
            fallback_scope = scope_policy.build_profile_scope(fallback_profile, cfg, hass)
            self.assertIsNone(
                fallback_scope.check_call(
                    "input_boolean",
                    "toggle",
                    {},
                    {"entity_id": "input_boolean.global_dnd"},
                )
            )
            self.assertIsNotNone(
                fallback_scope.check_call("schwirl", "broadcast", {"target_device_id": "all"}, {})
            )
            tracker.stop()

        asyncio.run(_run())

    def test_pwa_manifest_and_service_worker_static_checks(self) -> None:
        app_dir = REPO_ROOT / "custom_components" / "schwirl" / "frontend" / "app"
        manifest = json.loads((app_dir / "manifest.webmanifest").read_text(encoding="utf-8"))
        self.assertTrue(
            str(manifest.get("start_url", "")).endswith("index.html"),
            f"Expected manifest start_url to end with index.html, got {manifest.get('start_url')!r}",
        )
        sw_js = (app_dir / "sw.js").read_text(encoding="utf-8")
        self.assertIn("ignoreSearch", sw_js)


class _FakeKioskTransport:
    """In-memory WebSocket transport stub for testing KioskSession directly."""

    def __init__(self) -> None:
        self.sent: list[dict] = []
        self.closed = False
        self.close_code: int | None = None
        self.close_message: bytes = b""

    async def send_json(self, data: dict) -> None:
        self.sent.append(data)

    async def close(self, *, code: int = 1000, message: bytes = b"") -> bool:
        self.closed = True
        self.close_code = code
        self.close_message = message
        return True

    def results_by_id(self) -> dict[int, dict]:
        return {
            m["id"]: m
            for m in self.sent
            if m.get("type") == "result" and isinstance(m.get("id"), int)
        }

    def events(self) -> list[dict]:
        return [m["event"] for m in self.sent if m.get("type") == "event" and "event" in m]


class TestSchwirlV07KioskIsolation(unittest.TestCase):
    def test_version_bump_and_kiosk_constants(self) -> None:
        manifest = json.loads(
            (REPO_ROOT / "custom_components" / "schwirl" / "manifest.json").read_text(
                encoding="utf-8"
            )
        )
        self.assertEqual("0.7.0", const.VERSION)
        self.assertEqual("0.7.0", manifest["version"])
        self.assertEqual("schwirl.kiosk_devices", const.KIOSK_DEVICES_STORAGE_KEY)
        self.assertEqual("/api/schwirl/kiosk/pair", const.API_KIOSK_PAIR_PATH)
        self.assertEqual("/api/schwirl/kiosk/ws", const.API_KIOSK_WS_PATH)
        self.assertEqual("Schwirl Kiosk", const.KIOSK_SYSTEM_USER_NAME)

    def test_kiosk_device_registry_lifecycle_security_and_throttle(self) -> None:
        async def _run() -> None:
            clock = [1000.0]
            hass = HomeAssistant()
            registry = kiosk_devices.KioskDeviceRegistry(hass, time_fn=lambda: clock[0])
            loaded = await registry.async_load()
            self.assertIsNone(loaded["kiosk_user_id"])
            self.assertEqual([], loaded["devices"])

            await registry.async_set_kiosk_user_id("sys_kiosk_42")
            self.assertEqual("sys_kiosk_42", registry.get_kiosk_user_id())

            # Create pairing codes up to max 5 pending
            codes: list[tuple[str, str]] = []
            for idx in range(const.KIOSK_PAIRING_MAX_PENDING):
                code, expires_at = await registry.async_create_pairing(
                    "bedroom-mini",
                    f"Display {idx}",
                    created_by="u_admin",
                )
                self.assertRegex(code, r"^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$")
                self.assertTrue(expires_at.endswith("Z"))
                codes.append((code, expires_at))

            # 6th pending code rejected
            with self.assertRaises(ValueError):
                await registry.async_create_pairing("bedroom-mini", "Overflow")

            # Pairing codes are NEVER persisted to storage
            raw_saved = json.dumps(hass._saved_stores[const.KIOSK_DEVICES_STORAGE_KEY])
            for code, _ in codes:
                self.assertNotIn(code, raw_saved)
                self.assertNotIn(code.replace("-", ""), raw_saved)

            # Redeem first code with lowercase + spaces + no hyphen
            first_code = codes[0][0].lower().replace("-", " ")
            redeemed = await registry.async_redeem_pairing(first_code, client_name="Kids Tablet")
            self.assertIsNotNone(redeemed)
            device, token = redeemed  # type: ignore[misc]
            self.assertEqual("Kids Tablet", device["name"])
            self.assertEqual("bedroom-mini", device["profile_device_id"])
            self.assertNotIn("token_hash", device)
            self.assertTrue(len(token) >= 32)

            # Plaintext token is NEVER persisted in storage
            stored_after = hass._saved_stores[const.KIOSK_DEVICES_STORAGE_KEY]
            self.assertNotIn(token, json.dumps(stored_after))
            self.assertEqual(1, len(stored_after["devices"]))  # type: ignore[index]
            self.assertEqual(64, len(stored_after["devices"][0]["token_hash"]))  # type: ignore[index]

            # Single-use: second redeem fails
            self.assertIsNone(await registry.async_redeem_pairing(codes[0][0]))

            # Authenticate valid/invalid tokens
            authed = registry.authenticate(token)
            self.assertIsNotNone(authed)
            self.assertEqual(device["id"], authed["id"])  # type: ignore[index]
            self.assertNotIn("token_hash", authed)  # type: ignore[operator]
            self.assertIsNone(registry.authenticate("invalid-token"))

            # Expired pending codes cannot be redeemed after TTL (600s)
            clock[0] += const.KIOSK_PAIRING_TTL_SECONDS + 1
            self.assertIsNone(await registry.async_redeem_pairing(codes[1][0]))

            # Touch throttle: first touch persists, second at +100s does not persist, +601s persists
            save_calls = [0]
            orig_save = registry._store.async_save

            async def _counting_save(data) -> None:
                save_calls[0] += 1
                await orig_save(data)

            registry._store.async_save = _counting_save  # type: ignore[method-assign]
            await registry.async_touch(device["id"])
            self.assertEqual(1, save_calls[0])
            self.assertIsNotNone(registry.list_devices()[0]["last_seen_at"])

            clock[0] += 100.0
            await registry.async_touch(device["id"])
            self.assertEqual(1, save_calls[0])

            clock[0] += const.KIOSK_TOUCH_THROTTLE_SECONDS + 1
            await registry.async_touch(device["id"])
            self.assertEqual(2, save_calls[0])

            # Rename & Revoke + listener
            renamed = await registry.async_rename(device["id"], "Playroom Kiosk")
            self.assertIsNotNone(renamed)
            self.assertEqual("Playroom Kiosk", renamed["name"])  # type: ignore[index]
            with self.assertRaises(ValueError):
                await registry.async_rename(device["id"], "   ")
            self.assertIsNone(await registry.async_rename("nonexistent", "Name"))

            revoked_events: list[str] = []
            registry.add_revocation_listener(lambda kid: revoked_events.append(kid))
            self.assertTrue(await registry.async_revoke(device["id"]))
            self.assertEqual([device["id"]], revoked_events)
            self.assertIsNone(registry.authenticate(token))
            self.assertFalse(await registry.async_revoke(device["id"]))

            await registry.async_remove_storage()
            self.assertNotIn(const.KIOSK_DEVICES_STORAGE_KEY, hass._saved_stores)
            self.assertIsNone(registry.get_kiosk_user_id())

        asyncio.run(_run())

    def test_kiosk_pair_view_auth_failure_ban_and_429_rate_limit(self) -> None:
        async def _run() -> None:
            ban_mod = sys.modules["homeassistant.components.http.ban"]
            ban_mod.process_wrong_login.calls.clear()

            clock = [2000.0]
            hass = HomeAssistant()
            registry = kiosk_devices.KioskDeviceRegistry(hass, time_fn=lambda: clock[0])
            await registry.async_load()
            code, _ = await registry.async_create_pairing("bedroom-mini", "Kids Display")

            view = kiosk_api.SchwirlKioskPairView(
                hass=hass,
                registry=registry,
                time_fn=lambda: clock[0],
            )
            self.assertFalse(view.requires_auth)
            self.assertEqual(const.API_KIOSK_PAIR_PATH, view.url)

            def _make_req(body: dict | None, bad_json: bool = False):
                async def _json():
                    if bad_json:
                        raise ValueError("bad json")
                    return body

                return types.SimpleNamespace(json=_json, remote="192.168.1.50")

            # 10 invalid attempts -> 401 + process_wrong_login + no-store
            for _ in range(const.KIOSK_PAIR_FAIL_MAX_ATTEMPTS):
                resp = await view.post(_make_req({"code": "BAD0-0000", "client_name": "Evil"}))
                self.assertEqual(401, resp.status)
                self.assertEqual("no-store", resp.headers.get("Cache-Control"))
                self.assertEqual({"error": "invalid_pairing_code"}, json.loads(resp.text))
            self.assertEqual(
                const.KIOSK_PAIR_FAIL_MAX_ATTEMPTS,
                len(ban_mod.process_wrong_login.calls),
            )

            # 11th attempt within 300s -> HTTP 429 even with valid code
            resp_429 = await view.post(_make_req({"code": code, "client_name": "Late"}))
            self.assertEqual(429, resp_429.status)
            self.assertEqual("no-store", resp_429.headers.get("Cache-Control"))

            # After 5-minute window expires -> valid code succeeds with 200 + no-store
            clock[0] += const.KIOSK_PAIR_FAIL_WINDOW_SECONDS + 1
            resp_200 = await view.post(_make_req({"code": code, "client_name": "Kids Tablet"}))
            self.assertEqual(200, resp_200.status)
            self.assertEqual("no-store", resp_200.headers.get("Cache-Control"))
            payload = json.loads(resp_200.text)
            self.assertIn("token", payload)
            self.assertEqual("Kids Tablet", payload["device"]["name"])
            self.assertNotIn("token_hash", payload["device"])

        asyncio.run(_run())

    def test_kiosk_session_auth_timeout_invalid_and_revocation(self) -> None:
        async def _run() -> None:
            ban_mod = sys.modules["homeassistant.components.http.ban"]
            ban_mod.process_wrong_login.calls.clear()

            hass = HomeAssistant()
            store = storage.SchwirlConfigStore(hass)
            await store.async_load()
            registry = kiosk_devices.KioskDeviceRegistry(hass)
            await registry.async_load()
            sessions: set = set()
            fake_req = types.SimpleNamespace(remote="10.0.0.5")

            # 1. Auth timeout -> process_wrong_login + auth_invalid + 4401
            t_timeout = _FakeKioskTransport()
            s_timeout = kiosk_api.KioskSession(
                hass,
                store,
                registry,
                t_timeout,
                request=fake_req,
                sessions=sessions,
                auth_timeout_seconds=0.02,
            )
            await s_timeout.start()
            self.assertEqual("auth_required", t_timeout.sent[0]["type"])
            await asyncio.sleep(0.05)
            self.assertTrue(t_timeout.closed)
            self.assertEqual(4401, t_timeout.close_code)
            self.assertEqual("auth_invalid", t_timeout.sent[-1]["type"])
            self.assertEqual(1, len(ban_mod.process_wrong_login.calls))

            # 2. Invalid token -> process_wrong_login + auth_invalid + 4401
            t_bad = _FakeKioskTransport()
            s_bad = kiosk_api.KioskSession(
                hass,
                store,
                registry,
                t_bad,
                request=fake_req,
                sessions=sessions,
                auth_timeout_seconds=5.0,
            )
            await s_bad.start()
            await s_bad.handle_message({"type": "auth", "token": "wrong-token"})
            self.assertTrue(t_bad.closed)
            self.assertEqual(4401, t_bad.close_code)
            self.assertEqual("auth_invalid", t_bad.sent[-1]["type"])
            self.assertEqual(2, len(ban_mod.process_wrong_login.calls))

            # 3. Valid token -> auth_ok + heartbeat + immediate 4401 on revoke
            code, _ = await registry.async_create_pairing("bedroom-mini", "Bedroom Display")
            device, token = await registry.async_redeem_pairing(code)  # type: ignore[misc]
            t_ok = _FakeKioskTransport()
            s_ok = kiosk_api.KioskSession(
                hass,
                store,
                registry,
                t_ok,
                request=fake_req,
                sessions=sessions,
                auth_timeout_seconds=5.0,
            )
            await s_ok.start()
            await s_ok.handle_message({"type": "auth", "token": token})
            self.assertTrue(s_ok.authenticated)
            self.assertIn(s_ok, sessions)
            self.assertEqual("auth_ok", t_ok.sent[-1]["type"])
            self.assertEqual(device["id"], t_ok.sent[-1]["device"]["id"])
            self.assertEqual(
                (const.EVENT_PANEL_HEARTBEAT, {"device_id": "bedroom-mini", "source": "web_kiosk"}),
                hass.bus.fired[-1],
            )

            self.assertTrue(await registry.async_revoke(device["id"]))
            self.assertTrue(t_ok.closed)
            self.assertEqual(4401, t_ok.close_code)
            self.assertNotIn(s_ok, sessions)

        asyncio.run(_run())

    def test_kiosk_session_bootstrap_states_subscribe_service_camera_pin_and_removal(self) -> None:
        async def _run() -> None:
            websocket_api.get_pin_rate_limiter().reset()
            cam_mod = sys.modules["homeassistant.components.camera"]
            cam_mod.async_request_stream.calls.clear()
            exc_mod = sys.modules["homeassistant.exceptions"]

            clock = [5000.0]
            hass = HomeAssistant()
            hass.config_entries.set_entries(
                const.MUSIC_ASSISTANT_DOMAIN,
                [types.SimpleNamespace(entry_id="ma_live_01", title="MA", disabled_by=None)],
            )
            hass.states.set_states(
                [
                    types.SimpleNamespace(
                        entity_id="light.kids_lamp",
                        state="on",
                        attributes={"brightness": 180},
                        last_changed=None,
                        last_updated=None,
                    ),
                    types.SimpleNamespace(
                        entity_id="camera.nursery",
                        state="streaming",
                        attributes={"access_token": "cam_tok"},
                        last_changed=None,
                        last_updated=None,
                    ),
                    types.SimpleNamespace(
                        entity_id="light.hallway",
                        state="on",
                        attributes={},
                        last_changed=None,
                        last_updated=None,
                    ),
                    types.SimpleNamespace(
                        entity_id="switch.kitchen_oven",
                        state="off",
                        attributes={},
                        last_changed=None,
                        last_updated=None,
                    ),
                ]
            )

            store = storage.SchwirlConfigStore(hass)
            await store.async_load()
            cfg = store.config
            cfg["kiosk_pin_hash"] = security.hash_pin("9999")
            cfg["intercom"]["ice_servers"] = [
                {
                    "urls": ["turns:turn.example.com:5349"],
                    "username": "turn-secret-user",
                    "credential": "turn-secret-password",
                }
            ]
            kids_prof = cfg["profiles"][2]  # bedroom-mini
            kids_prof["allowed_ha_users"] = ["u_kids"]
            kids_prof["enforce_entity_scope"] = False
            kids_prof["kiosk_pin_hash"] = security.hash_pin("2468")
            kids_prof["pages"][0]["tiles"].extend(
                [
                    {
                        "type": "light",
                        "id": "kids_lamp",
                        "label": "Kids Lamp",
                        "entity_id": "light.kids_lamp",
                    },
                    {
                        "type": "camera",
                        "id": "kids_cam",
                        "label": "Nursery",
                        "entity_id": "camera.nursery",
                    },
                ]
            )
            self.assertTrue((await store.async_save(cfg)).is_valid)

            registry = kiosk_devices.KioskDeviceRegistry(hass, time_fn=lambda: clock[0])
            await registry.async_load()
            await registry.async_set_kiosk_user_id("sys_kiosk_user")
            code, _ = await registry.async_create_pairing("bedroom-mini", "Kids Wall")
            device, token = await registry.async_redeem_pairing(code)  # type: ignore[misc]

            transport = _FakeKioskTransport()
            sessions: set = set()
            session = kiosk_api.KioskSession(
                hass,
                store,
                registry,
                transport,
                sessions=sessions,
                time_fn=lambda: clock[0],
            )
            await session.start()
            await session.handle_message({"type": "auth", "token": token})

            # 1. Bootstrap isolation (only bedroom-mini, no hashes, no ICE creds, no allowed_ha_users)
            await session.handle_message({"id": 1, "type": "bootstrap"})
            boot_res = transport.results_by_id()[1]
            self.assertTrue(boot_res["success"])
            boot = boot_res["result"]
            self.assertTrue(boot["kiosk"])
            self.assertTrue(boot["has_global_pin"])
            self.assertIsNone(boot["config"]["default_profile"])
            self.assertEqual(["bedroom-mini"], [p["device_id"] for p in boot["config"]["profiles"]])
            self.assertTrue(boot["config"]["profiles"][0]["has_pin"])
            self.assertEqual("ma_live_01", boot["config"]["music_assistant"]["config_entry_id"])
            self.assertNotIn("ice_servers", boot["config"]["intercom"])
            boot_json = json.dumps(boot)
            for forbidden in (
                "kiosk_pin_hash",
                "allowed_ha_users",
                "enforce_entity_scope",
                "turn-secret-user",
                "turn-secret-password",
                "hallway-main",
            ):
                if forbidden == "hallway-main":
                    # hallway-main is only allowed as an intercom peer device_id, never as a profile!
                    self.assertNotIn(
                        "hallway-main",
                        [p["device_id"] for p in boot["config"]["profiles"]],
                    )
                else:
                    self.assertNotIn(forbidden, boot_json)

            # 2. get_states strictly filtered to scope.readable_entities
            await session.handle_message({"id": 2, "type": "get_states"})
            states_res = transport.results_by_id()[2]["result"]
            returned_ids = {s["entity_id"] for s in states_res}
            self.assertEqual({"light.kids_lamp", "camera.nursery"}, returned_ids)

            # 3. subscribe filters state_changed and targeted doorbell/alert events
            await session.handle_message({"id": 3, "type": "subscribe"})
            self.assertTrue(transport.results_by_id()[3]["success"])

            hass.bus.async_fire(
                "state_changed",
                {
                    "entity_id": "light.hallway",
                    "new_state": types.SimpleNamespace(entity_id="light.hallway", state="off", attributes={}),
                    "old_state": None,
                },
            )
            hass.bus.async_fire(
                "state_changed",
                {
                    "entity_id": "light.kids_lamp",
                    "new_state": types.SimpleNamespace(entity_id="light.kids_lamp", state="off", attributes={}),
                    "old_state": None,
                },
            )
            hass.bus.async_fire(
                const.EVENT_DOORBELL_RING,
                {"target_device_id": "kitchen-mid", "camera_entity_id": "camera.front"},
            )
            hass.bus.async_fire(
                const.EVENT_ALERT,
                {"target_device_id": "bedroom-mini", "message": "Bedtime"},
            )
            hass.bus.async_fire(
                const.EVENT_DOORBELL_RING,
                {"target_device_id": "all", "camera_entity_id": "camera.front"},
            )
            await asyncio.sleep(0)

            evts = transport.events()
            state_evts = [e for e in evts if e["event_type"] == "state_changed"]
            self.assertEqual(["light.kids_lamp"], [e["data"]["entity_id"] for e in state_evts])
            targeted_evts = [
                e for e in evts if e["event_type"] in (const.EVENT_DOORBELL_RING, const.EVENT_ALERT)
            ]
            self.assertEqual(
                [
                    (const.EVENT_ALERT, "bedroom-mini"),
                    (const.EVENT_DOORBELL_RING, "all"),
                ],
                [(e["event_type"], e["data"]["target_device_id"]) for e in targeted_evts],
            )

            # 4. call_service enforces scope + passes Context(user_id=kiosk_user_id)
            hass.services.next_response = {"called": True}
            await session.handle_message(
                {
                    "id": 4,
                    "type": "call_service",
                    "domain": "light",
                    "service": "turn_on",
                    "target": {"entity_id": "light.kids_lamp"},
                    "return_response": True,
                }
            )
            self.assertTrue(transport.results_by_id()[4]["success"])
            self.assertEqual({"response": {"called": True}}, transport.results_by_id()[4]["result"])
            self.assertEqual("sys_kiosk_user", hass.services.calls[-1]["context"].user_id)

            # Cross-room service call blocked
            await session.handle_message(
                {
                    "id": 5,
                    "type": "call_service",
                    "domain": "light",
                    "service": "turn_on",
                    "target": {"entity_id": "light.hallway"},
                }
            )
            self.assertFalse(transport.results_by_id()[5]["success"])
            self.assertEqual("unauthorized", transport.results_by_id()[5]["error"]["code"])

            # Service errors handled cleanly without tracebacks
            async def _raise_validation(*_args, **_kwargs):
                raise exc_mod.ServiceValidationError("secret internal path /var/ha")

            orig_async_call = hass.services.async_call
            hass.services.async_call = _raise_validation  # type: ignore[method-assign]
            await session.handle_message(
                {
                    "id": 6,
                    "type": "call_service",
                    "domain": "light",
                    "service": "turn_on",
                    "target": {"entity_id": "light.kids_lamp"},
                }
            )
            err6 = transport.results_by_id()[6]["error"]
            self.assertEqual("service_validation_error", err6["code"])
            self.assertNotIn("/var/ha", err6["message"])
            hass.services.async_call = orig_async_call  # type: ignore[method-assign]

            # 5. camera_stream authorization
            await session.handle_message(
                {"id": 7, "type": "camera_stream", "entity_id": "camera.nursery"}
            )
            self.assertTrue(transport.results_by_id()[7]["success"])
            self.assertIn("master_playlist.m3u8", transport.results_by_id()[7]["result"]["url"])

            await session.handle_message(
                {"id": 8, "type": "camera_stream", "entity_id": "camera.kitchen"}
            )
            self.assertFalse(transport.results_by_id()[8]["success"])
            self.assertEqual("unauthorized", transport.results_by_id()[8]["error"]["code"])

            # 6. verify_pin uses own profile PIN + shared limiter
            await session.handle_message({"id": 9, "type": "verify_pin", "pin": "2468"})
            self.assertEqual(
                {"valid": True, "locked_seconds": 0, "configured": True},
                transport.results_by_id()[9]["result"],
            )
            await session.handle_message({"id": 10, "type": "verify_pin", "pin": "9999"})
            self.assertFalse(transport.results_by_id()[10]["result"]["valid"])

            # 7. heartbeat fires event strictly for own profile and touches registry
            await session.handle_message(
                {
                    "id": 11,
                    "type": "heartbeat",
                    "metadata": {"device_id": "hallway-main", "app_version": "0.7.0-web"},
                }
            )
            self.assertTrue(transport.results_by_id()[11]["success"])
            hb_type, hb_data = hass.bus.fired[-1]
            self.assertEqual(const.EVENT_PANEL_HEARTBEAT, hb_type)
            self.assertEqual("bedroom-mini", hb_data["device_id"])
            self.assertEqual("web_kiosk", hb_data["source"])
            self.assertIsNotNone(registry.list_devices()[0]["last_seen_at"])

            # 8. Rate limit (>20 cmd/s)
            for idx in range(100, 125):
                await session.handle_message({"id": idx, "type": "heartbeat"})
            rate_limited = [
                m
                for m in transport.sent
                if m.get("type") == "result"
                and not m.get("success")
                and m.get("error", {}).get("code") == "rate_limited"
            ]
            self.assertTrue(len(rate_limited) >= 1)

            # 9. Deleting assigned profile fires profile_removed and closes session with 4404
            updated_cfg = store.config
            updated_cfg["profiles"] = [
                p for p in updated_cfg["profiles"] if p["device_id"] != "bedroom-mini"
            ]
            self.assertTrue((await store.async_save(updated_cfg)).is_valid)
            hass.bus.async_fire(const.EVENT_CONFIG_UPDATED, {"etag": store.etag})
            await asyncio.sleep(0)
            self.assertTrue(transport.closed)
            self.assertEqual(4404, transport.close_code)
            self.assertTrue(any(e["event_type"] == "profile_removed" for e in transport.events()))

        asyncio.run(_run())

    def test_admin_kiosk_ws_commands_and_entry_lifecycle(self) -> None:
        async def _run() -> None:
            hass = HomeAssistant()
            entry = sys.modules["homeassistant.config_entries"].ConfigEntry(
                entry_id="entry_kiosk",
                options={
                    const.CONF_SHOW_SIDEBAR_PANEL: True,
                    const.CONF_SHOW_DASHBOARD_PANEL: True,
                    const.CONF_OFFLINE_TIMEOUT_SECONDS: 90,
                },
            )
            ok = await schwirl_init.async_setup_entry(hass, entry)
            self.assertTrue(ok)

            runtime = hass.data[const.DOMAIN][entry.entry_id]
            registry: kiosk_devices.KioskDeviceRegistry = runtime["kiosk_registry"]
            kiosk_uid = registry.get_kiosk_user_id()
            self.assertIsNotNone(kiosk_uid)
            kiosk_user = await hass.auth.async_get_user(kiosk_uid)
            self.assertIsNotNone(kiosk_user)
            self.assertEqual(const.KIOSK_SYSTEM_USER_NAME, kiosk_user.name)
            self.assertFalse(kiosk_user.is_admin)
            self.assertEqual(["system-users"], kiosk_user.group_ids)

            view_urls = {getattr(v, "url", "") for v in hass.http.views}
            self.assertIn(const.API_KIOSK_PAIR_PATH, view_urls)
            self.assertIn(const.API_KIOSK_WS_PATH, view_urls)

            admin = types.SimpleNamespace(id="u_admin", name="Sam", is_admin=True)
            conn = _FakeWsConnection(user=admin)

            # Unknown profile rejected
            await websocket_api.ws_kiosk_pairing_create(
                hass,
                conn,
                {"id": 1, "type": "schwirl/kiosk/pairing/create", "device_id": "missing", "name": "Test"},
            )
            self.assertEqual("profile_not_found", conn.errors[-1][1])

            # Create pairing code
            await websocket_api.ws_kiosk_pairing_create(
                hass,
                conn,
                {"id": 2, "type": "schwirl/kiosk/pairing/create", "device_id": "kitchen-mid", "name": "Kitchen Wall"},
            )
            create_res = conn.results[-1][1]
            code = create_res["code"]
            self.assertEqual(f"/schwirl_panel/app/index.html?pair={code}", create_res["pair_url"])

            # Redeem and verify devices/list online flag from PresenceTracker
            device, token = await registry.async_redeem_pairing(code)  # type: ignore[misc]
            transport = _FakeKioskTransport()
            session = kiosk_api.KioskSession(
                hass,
                runtime["store"],
                registry,
                transport,
                sessions=runtime["kiosk_sessions"],
            )
            await session.start()
            await session.handle_message({"type": "auth", "token": token})

            websocket_api.ws_kiosk_devices_list(
                hass,
                conn,
                {"id": 3, "type": "schwirl/kiosk/devices/list"},
            )
            listed = conn.results[-1][1]["devices"]
            self.assertEqual(1, len(listed))
            self.assertEqual(device["id"], listed[0]["id"])
            self.assertTrue(listed[0]["online"])

            # Rename device
            await websocket_api.ws_kiosk_devices_rename(
                hass,
                conn,
                {"id": 4, "type": "schwirl/kiosk/devices/rename", "kiosk_id": device["id"], "name": "Kitchen Island"},
            )
            self.assertEqual("Kitchen Island", conn.results[-1][1]["device"]["name"])

            # Revoke via admin WS closes session with 4401 and removes device from list
            await websocket_api.ws_kiosk_devices_revoke(
                hass,
                conn,
                {"id": 5, "type": "schwirl/kiosk/devices/revoke", "kiosk_id": device["id"]},
            )
            self.assertTrue(conn.results[-1][1]["revoked"])
            self.assertTrue(transport.closed)
            self.assertEqual(4401, transport.close_code)
            websocket_api.ws_kiosk_devices_list(
                hass,
                conn,
                {"id": 6, "type": "schwirl/kiosk/devices/list"},
            )
            self.assertEqual([], conn.results[-1][1]["devices"])

            # Unload entry closes remaining active kiosk sessions
            code2, _ = await registry.async_create_pairing("hallway-main", "Hallway Wall")
            _, token2 = await registry.async_redeem_pairing(code2)  # type: ignore[misc]
            transport2 = _FakeKioskTransport()
            session2 = kiosk_api.KioskSession(
                hass,
                runtime["store"],
                registry,
                transport2,
                sessions=runtime["kiosk_sessions"],
            )
            await session2.start()
            await session2.handle_message({"type": "auth", "token": token2})
            self.assertTrue(await schwirl_init.async_unload_entry(hass, entry))
            self.assertTrue(transport2.closed)
            self.assertEqual(1001, transport2.close_code)

            # Remove entry deletes system user and removes storage
            await schwirl_init.async_remove_entry(hass, entry)
            self.assertIn(kiosk_uid, hass.auth.removed_user_ids)
            self.assertNotIn(const.KIOSK_DEVICES_STORAGE_KEY, hass._saved_stores)

        asyncio.run(_run())

    def test_v07_static_kiosk_client_and_llat_removal(self) -> None:
        dashboard_dir = REPO_ROOT / "custom_components" / "schwirl" / "frontend" / "dashboard"
        kiosk_client_path = dashboard_dir / "kiosk-client.js"
        ha_client_path = dashboard_dir / "ha-client.js"
        i18n_path = dashboard_dir / "dashboard-i18n.js"
        self.assertTrue(kiosk_client_path.exists(), "kiosk-client.js must exist")
        kiosk_src = kiosk_client_path.read_text(encoding="utf-8")
        ha_src = ha_client_path.read_text(encoding="utf-8")
        i18n_src = i18n_path.read_text(encoding="utf-8")
        self.assertIn("export class SchwirlKioskClient", kiosk_src)
        for required_method in (
            "getConnectionStatus(",
            "getStates(",
            "onStateChange(",
            "onEvent(",
            "onConnectionChange(",
            "onSignedUrlReady(",
            "onRevoked(",
            "connectStandalone(",
            "bootstrap(",
            "callService(",
            "verifyPin(",
            "sendHeartbeat(",
            "fetchCalendarEvents(",
            "requestCameraStream(",
            "getAuthUrl(",
            "signPath(",
            "logout(",
            "destroy(",
        ):
            self.assertIn(required_method, kiosk_src, f"Missing {required_method} in kiosk-client.js")
        self.assertNotIn("saveLlat", ha_src)
        self.assertIn("requestCameraStream(", ha_src)
        self.assertNotIn("auth.llat_", i18n_src)


if __name__ == "__main__":
    unittest.main()
