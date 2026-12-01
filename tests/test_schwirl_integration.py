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

        def set_entries(self, domain: str, entries: list) -> None:
            self._entries_by_domain[domain] = list(entries)

        def async_entries(self, domain: str | None = None) -> list:
            if domain is None:
                return [e for lst in self._entries_by_domain.values() for e in lst]
            return list(self._entries_by_domain.get(domain, []))

    class FakeServices:
        def __init__(self) -> None:
            self._handlers: dict[tuple[str, str], tuple[object, object | None]] = {}

        def has_service(self, domain: str, service: str) -> bool:
            return (domain, service) in self._handlers

        def async_register(self, domain: str, service: str, handler, schema=None) -> None:
            self._handlers[(domain, service)] = (handler, schema)

        def async_remove(self, domain: str, service: str) -> None:
            self._handlers.pop((domain, service), None)

        async def async_call(self, domain: str, service: str, service_data: dict | None = None) -> None:
            handler, schema = self._handlers[(domain, service)]
            data = dict(service_data or {})
            if callable(schema):
                data = schema(data)
            call = types.SimpleNamespace(domain=domain, service=service, data=data)
            await handler(call)

    class FakeStates:
        def __init__(self) -> None:
            self._states: list = []

        def set_entity_ids(self, entity_ids: list[str]) -> None:
            self._states = [types.SimpleNamespace(entity_id=eid) for eid in entity_ids]

        def set_states(self, states: list) -> None:
            self._states = list(states)

        def async_all(self) -> list:
            return list(self._states)

    class FakeHass:
        def __init__(self) -> None:
            self.bus = FakeBus()
            self.config_entries = FakeConfigEntries()
            self.services = FakeServices()
            self.states = FakeStates()
            self.data: dict = {}
            self._saved_stores: dict[str, object] = {}
            self._scheduled_callbacks: list[tuple[int, object]] = []

    class FakeStore:
        def __init__(self, hass, version: int, key: str) -> None:
            self._hass = hass
            self._key = key

        async def async_load(self):
            return self._hass._saved_stores.get(self._key)

        async def async_save(self, data) -> None:
            self._hass._saved_stores[self._key] = data

    def fake_async_call_later(hass, delay: int, action):
        entry = (delay, action)
        hass._scheduled_callbacks.append(entry)

        def _cancel() -> None:
            if entry in hass._scheduled_callbacks:
                hass._scheduled_callbacks.remove(entry)

        return _cancel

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

    ha_core.HomeAssistant = FakeHass
    ha_core.ServiceCall = types.SimpleNamespace
    ha_core.Event = types.SimpleNamespace
    ha_core.CALLBACK_TYPE = object
    ha_core.callback = lambda fn: fn

    ha_storage.Store = FakeStore
    ha_event.async_call_later = fake_async_call_later
    ha_http.HomeAssistantView = FakeHomeAssistantView
    ha_ws.ActiveConnection = object
    ha_ws.async_register_command = lambda hass, cmd: None
    ha_ws.websocket_command = lambda schema: (lambda fn: fn)
    ha_ws.require_admin = lambda fn: fn
    ha_ws.async_response = lambda fn: fn
    ha_components.websocket_api = ha_ws
    web_mod.Response = FakeResponse
    web_mod.Request = types.SimpleNamespace
    aiohttp_mod.web = web_mod

    sys.modules["homeassistant"] = ha
    sys.modules["homeassistant.core"] = ha_core
    sys.modules["homeassistant.helpers"] = ha_helpers
    sys.modules["homeassistant.helpers.storage"] = ha_storage
    sys.modules["homeassistant.helpers.event"] = ha_event
    sys.modules["homeassistant.components"] = ha_components
    sys.modules["homeassistant.components.http"] = ha_http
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
    const,
    http_api,
    presence,
    services,
    storage,
    validator,
    websocket_api,
)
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
    def __init__(self) -> None:
        self.results: list[tuple[int, dict]] = []
        self.errors: list[tuple[int, str, str]] = []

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
            self.assertEqual("0.5.0", res["integration_version"])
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
        self.assertEqual("0.5.0", manifest["version"])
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


if __name__ == "__main__":
    unittest.main()
