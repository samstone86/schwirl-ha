# Changelog

All notable changes to this project will be documented in this file.

## [Unreleased]

## [0.5.0] - 2026-12-01

### Added
- **Calendar & Waste Collection Schedule (`"calendar"`) tile support** matching Schwirl Android `CalendarTile` 1:1:
  - Strict schema validation in `validator.py` for `"calendar"` tiles (`calendars[]` up to 16 `calendar.*` sources with `label`, `#RRGGBB` `color_hex`, and `standard`/`waste` `kind`; `waste_sensors[]` up to 16 `sensor.*` entries with `label`, `color_hex`, and `icon`; `days_ahead` `1..60`; `max_preview_events` `1..10`; `show_waste_banner` boolean) with structured error codes (`invalid_calendar_entity`, `invalid_sensor_entity`) mirrored in EN & DE
  - Served-config normalization in `http_api.py` trimming `calendars[]` and `waste_sensors[]` entity IDs and converting blank optional strings to `null` for strict Android deserialization
  - Home Assistant discovery helpers in `websocket_api.py` (`schwirl/config/get`): `calendar_entities` (with waste-calendar heuristic) and `waste_sensor_candidates` (detecting Waste Collection Schedule `daysTo`/`days`/`types` attributes and waste sensor names, extracting `days_to` and `next_date`)
  - Visual sidebar configurator (`frontend/entity-helpers.js`, `frontend/schwirl-panel.js`, `frontend/i18n.js`): `"calendar"` as the 9th tile type, visual editor with days-ahead/max-preview/waste-banner settings, entity autocomplete, 1-click quick-add buttons for discovered calendars and waste sensors, `<input type="color">` + hex pickers, quick German/English bin color presets (Restmüll `#455A64`, Gelber Sack `#F9A825`, Altpapier `#1565C0`, Biomüll `#2E7D32`, Glas `#00897B`), live preview rendering across Compact/Medium/Expanded frames, and 100% EN/DE localization parity
- Unit tests covering valid/invalid `"calendar"` tiles, served-config normalization, `calendar_entities` & `waste_sensor_candidates` WebSocket discovery, `0.5.0` version checks, and EN/DE i18n & validation-code parity

## [0.4.0] - 2026-11-30

### Added
- Full English and German (informal "Du") localization across the entire integration:
  - Backend Home Assistant translations (`strings.json`, `translations/en.json`, `translations/de.json`) covering config flow, options flow, `binary_sensor` presence entity & attributes (`binary_sensor.py`), selector option labels (`services.yaml`), and all 4 services (`reload_config`, `ring_doorbell`, `broadcast`, `send_alert`)
  - Structured validation issues (`error_items` and `warning_items` with stable `code`, `path`, `params`, and English `message` fallback) in `validator.py` and WebSocket API responses while keeping `errors` and `warnings` 100% backwards-compatible
  - Modular frontend i18n dictionary (`frontend/i18n.js`) with automatic Home Assistant language detection (`hass.language`), a persistent header `Auto / EN / DE` language switcher (`localStorage` key `schwirl_panel_language`), localized validation formatting (`formatValidationItem`), and full localization of `frontend/schwirl-panel.js` and `frontend/entity-helpers.js`
- Plugin version reporting (`INTEGRATION_VERSION = "0.4.0"` returned as `integration_version` in `schwirl/config/get`) and compact `v0.4.0` version badge in the sidebar panel header
- Unit tests verifying `integration_version == "0.4.0"`, structured `error_items`/`warning_items` in validator and WebSocket commands, 100% key parity across `strings.json`, `translations/en.json`, and `translations/de.json`, and 100% key/placeholder/validation-code parity between EN and DE in `frontend/i18n.js`

## [0.3.0] - 2026-11-30

### Added
- Strict schema validation (`validator.py`) and served-config normalization (`http_api.py`) for optional `intercom.ice_servers` (up to 8 STUN/STUNS/TURN/TURNS entries with optional `username`/`credential`, stripping blank credentials to `null`) to enable Remote HTTPS WebRTC intercom without VPN
- New `schwirl.send_alert` Home Assistant service (`services.py`, `services.yaml`) firing `schwirl_alert` events with `title`, `message`, `category` (`doorbell`/`intercom`/`alert`), optional `camera_entity_id`, `target_device_id`, `priority` (`normal`/`high`), and `timestamp_epoch_ms` for background Schwirl Companion alerts
- Sidebar admin panel (`schwirl-panel.js`) editor for **Intercom & Remote ICE Servers (STUN/TURN)** and a **Send Test Companion Alert** action button with toast status feedback
- Unit tests covering valid/invalid `intercom.ice_servers`, `resolve_served_config` ICE server normalization, and `schwirl.send_alert` service registration, validation, and event firing

## [0.2.1] - 2026-11-30

### Fixed
- Resolved string `default_profile` (`device_id`) to the matching full `DeviceProfile` object in `GET /api/schwirl/config` so Schwirl Android panels deserialize without `Expected JsonObject, but had JsonLiteral` errors
- Aligned tile fields with Schwirl Android `ConfigModels.kt`: canonical `column_span` (`1..2`, normalizing legacy `span`), `supports_dimming` on light tiles (normalizing legacy `supports_brightness`), and converting blank optional `*_entity_id` / string fields to `null` before serving

## [0.2.0] - 2026-11-29

### Added
- Zero-config Music Assistant (`music_assistant`) config entry auto-discovery in `/api/schwirl/config` (with ETag tracking and non-mutating injection when a single active instance exists) and `music_assistant_entries` reporting in `schwirl/config/get`
- Strict schema validation, default config section, and sidebar admin editor UI for global `music_assistant` settings (`enabled`, `config_entry_id`, `default_enqueue`) as well as Media tile `music_assistant_enabled`, multi-room `group_members` (`media_player.*` autocomplete + missing-entity warnings), and up to 12 one-tap `quick_presets`

### Changed
- Lowered minimum Home Assistant version in `hacs.json` to `2024.7.0` for broad compatibility

## [0.1.0] - 2026-11-29

### Added
- Initial Schwirl Home Assistant Marketplace integration (`custom_components/schwirl`) with authenticated `/api/schwirl/config` endpoint, strict schema validator, `.storage/schwirl.config` persistence, visual admin sidebar configurator, live panel presence binary sensors, and Home Assistant services
