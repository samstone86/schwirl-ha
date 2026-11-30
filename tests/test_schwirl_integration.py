"""Unit tests for the Schwirl Home Assistant Marketplace integration."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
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

    class FakeHass:
        def __init__(self) -> None:
            self.bus = FakeBus()
            self.config_entries = FakeConfigEntries()
            self.services = FakeServices()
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

from custom_components.schwirl import const, http_api, presence, services, storage, validator  # noqa: E402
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
        self.assertEqual("0.3.0", manifest["version"])
        self.assertIn("issue_tracker", manifest)
        self.assertIn("documentation", manifest)

        services_yaml = (
            REPO_ROOT / "custom_components" / "schwirl" / "services.yaml"
        ).read_text(encoding="utf-8")
        self.assertIn("send_alert:", services_yaml)

        hacs = json.loads((REPO_ROOT / "hacs.json").read_text(encoding="utf-8"))
        self.assertEqual("Schwirl", hacs["name"])

    def test_frontend_assets_exist_and_define_custom_element(self) -> None:
        panel_js = (
            REPO_ROOT / "custom_components" / "schwirl" / "frontend" / "schwirl-panel.js"
        ).read_text(encoding="utf-8")
        self.assertIn('customElements.define("schwirl-config-panel"', panel_js)
        self.assertIn("schwirl/config/save", panel_js)
        self.assertIn("/api/schwirl/config", panel_js)
        self.assertIn("music_assistant_entries", panel_js)
        self.assertIn("group_members", panel_js)
        self.assertIn("quick_presets", panel_js)
        self.assertIn("ice_servers", panel_js)
        self.assertIn("send_alert", panel_js)
        self.assertIn("Send Test Companion Alert", panel_js)


if __name__ == "__main__":
    unittest.main()
