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

    class FakeHass:
        def __init__(self) -> None:
            self.bus = FakeBus()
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

from custom_components.schwirl import const, http_api, presence, storage, validator  # noqa: E402
from homeassistant.core import HomeAssistant  # noqa: E402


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
            self.assertEqual(initial_etag, resp_200.headers["ETag"])
            self.assertEqual("no-cache", resp_200.headers["Cache-Control"])
            parsed = json.loads(resp_200.text)
            self.assertEqual("hallway-main", parsed["default_profile"])

            req_304 = types.SimpleNamespace(headers={"If-None-Match": initial_etag})
            resp_304 = await view.get(req_304)
            self.assertEqual(304, resp_304.status)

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
        self.assertIn("version", manifest)
        self.assertIn("issue_tracker", manifest)
        self.assertIn("documentation", manifest)

        hacs = json.loads((REPO_ROOT / "hacs.json").read_text(encoding="utf-8"))
        self.assertEqual("Schwirl", hacs["name"])

    def test_frontend_assets_exist_and_define_custom_element(self) -> None:
        panel_js = (
            REPO_ROOT / "custom_components" / "schwirl" / "frontend" / "schwirl-panel.js"
        ).read_text(encoding="utf-8")
        self.assertIn('customElements.define("schwirl-config-panel"', panel_js)
        self.assertIn("schwirl/config/save", panel_js)
        self.assertIn("/api/schwirl/config", panel_js)


if __name__ == "__main__":
    unittest.main()
