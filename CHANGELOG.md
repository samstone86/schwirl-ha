# Changelog

All notable changes to this project will be documented in this file.

## [Unreleased]

## [0.7.0] - 2026-12-02

### Added
- **Paired Kiosk Device Registry (`kiosk_devices.py`):** Added `KioskDeviceRegistry` persisted in `.storage/schwirl.kiosk_devices` storing only SHA-256 `token_hash` values (constant-time `hmac.compare_digest` verification, zero plaintext tokens), in-memory single-use Crockford Base32 pairing codes (`XXXX-XXXX`, 10-minute TTL, max 5 pending), throttled `last_seen_at` tracking, and immediate revocation listeners.
- **Isolated Kiosk HTTP Pairing & WebSocket Relay (`kiosk_api.py`, `websocket_api.py`):** Added `POST /api/schwirl/kiosk/pair` (with `process_wrong_login` and 10-failures / 5-minute `429` rate limiting) and `GET /api/schwirl/kiosk/ws` (`KioskSession` with 10s auth timeout, 64 KiB frame limit, 20 cmd/s token bucket, `4401` immediate revocation close, and `4404` profile removal close), plus admin WS commands (`schwirl/kiosk/pairing/create`, `schwirl/kiosk/devices/list`, `schwirl/kiosk/devices/rename`, `schwirl/kiosk/devices/revoke`).
- **Non-Admin `Schwirl Kiosk` System User (`__init__.py`):** Automatically creates and manages a non-admin `"Schwirl Kiosk"` Home Assistant system user (`GROUP_ID_USER`), executing kiosk `call_service` actions under `Context(user_id=kiosk_user_id)` after `ScopePolicy` validation, filtering `bootstrap`, `get_states`, `subscribe`, `camera_stream`, and `kiosk_doorbell_ring`/`schwirl_alert` strictly to the bound profile, and cleaning up sessions/user/storage on unload or integration removal.
- **Isolated Kiosk Client (`frontend/dashboard/kiosk-client.js`, `frontend/app/sw.js`):** Added `SchwirlKioskClient` with full `SchwirlHaClient` interface parity, `?pair=` & stored device token authentication, `4401`/`4404` revocation handling, unsigned `/api/...` path blocking, `requestCameraStream` parity on `SchwirlHaClient`, and updated the Service Worker cache to `schwirl-app-v0.7.0`.
- **Pairing & Unpair Dashboard UI (`frontend/dashboard/*`):** Redesigned the standalone auth view around **Pair this display** (supporting `?pair=XXXX-XXXX` auto-pairing) alongside **Sign in with Home Assistant** (OAuth2), locked paired kiosk sessions to their bound profile with always-on heartbeat, and added PIN-protected **Unpair this display** in Settings with EN/DE translations (`dashboard-i18n.js`).
- **Configurator Kiosk Displays Manager (`frontend/schwirl-panel.js`, `frontend/i18n.js`):** Added a **Kiosk Displays (Paired)** subsection to each profile card with live online/offline indicators, `last_seen_at`, inline Rename, instant Revoke, one-time pairing code creation with live 10:00 countdown timer, Pairing URL copy, clarified `enforce_entity_scope` help text, and `v0.7.0` fallback version bump.

### Removed
- **Long-Lived Access Token (LLAT) Web Login (`ha-client.js`, `modals.js`, `schwirl-dashboard.js`, `dashboard-i18n.js`, `README.md`):** Removed `saveLlat`, the LLAT login form/UI, and `auth.llat_*` translation keys from the web app, clearing any legacy stored LLAT entries on load.

## [0.6.1] - 2026-12-02

### Fixed
- **Standalone PWA Entry & Service Worker Caching (`frontend/app/*`, `frontend/schwirl-panel.js`, `README.md`):** Updated all Web Kiosk PWA links, manifest start URL, OAuth redirect target, and Configurator copy/preview URLs to `/schwirl_panel/app/index.html`, bumped the Service Worker cache to `schwirl-app-v0.6.1` with old-cache cleanup, network-first static asset caching, `ignoreSearch: true` matching, and `/api/` & `/auth/` bypasses.
- **Render Batching & Active Control Preservation (`frontend/dashboard/schwirl-dashboard.js`):** Introduced persistent `#shell`, `#modal-layer`, and `#overlay-layer` containers, `_relevantEntityIds` entity-diffed `requestAnimationFrame` render batching, active slider-drag guards, and state-update guards to prevent camera/doorbell live modals from tearing down during background updates.
- **Music Assistant Queue, Search & Entry Fallbacks (`frontend/dashboard/*`):** Added and wired `parseMaQueue`, `parseMaSearch`, and `parseMaLibrary` response parsers and fell back to `this._musicAssistantEntries[0]?.entry_id` when no explicit `config_entry_id` is configured.
- **Non-Blocking PIN Hashing & Lockout Isolation (`security.py`, `websocket_api.py`):** Offloaded `PBKDF2-HMAC-SHA256` PIN hashing and verification (`schwirl/pin/set`, `schwirl/verify_pin`) to `hass.async_add_executor_job`, rejected hashes with `iterations > 1_000_000`, and isolated rate-limit keys strictly per PIN target (`("profile", device_id)` vs `("global",)`).
- **Persistent Kiosk Lock & Admin-Only PIN-less Unlock:** Persisted kiosk lock state in `localStorage`, ignored `?lock=0` bypasses, and restricted PIN-less unlock to authenticated Home Assistant admin users.
- **OAuth2 & WebSocket Lifecycle Hardening (`frontend/app/ha-client.js`):** Enforced strict OAuth `state` validation (rejecting missing or mismatched state), kept transient token-refresh failures on reconnect instead of dropping into `auth_error`, transitioned to `connected` only after `get_states` + `subscribe_events` (closing the socket on failure), rejected pending requests in `destroy()` with fresh client instances on re-attach, and cached `auth/sign_path` signatures for unsigned `/api/...` paths.
- **Android Config API Compatibility (`http_api.py`):** Kept `/api/schwirl/config` unfiltered by user to preserve Schwirl Android v1.1.0 compatibility while still stripping internal web-only fields.
- **Shared Scope Policy Matrix (`scope_policy.py`):** Enforced an explicit `(domain, service)` allowlist matrix (`ScopePolicy`), validated `media_player.join` member subsets and `schwirl.broadcast` display names / `allow_broadcast`, and rejected `script.*`, `shell_command.*`, `"all"`, and area targets.
- **Camera, Intercom & Speaker-Join UI Fixes:** Fixed camera stream modal lifecycle, intercom shortcut handling, and multi-room speaker-join UI controls, and updated the Configurator fallback version badge to `"0.6.1"`.

## [0.6.0] - 2026-12-02

### Added
- **Schwirl Material 3 Expressive Web Interface** (`frontend/dashboard/*` & `frontend/app/*`):
  - **Home Assistant Sidebar Dashboard (`/schwirl-dashboard`):** Custom panel (`<schwirl-dashboard-panel>`) with Material 3 Expressive Day/Night adaptive theme (`tokens.css`), dynamic accent seed color, pill-morphing active tiles, responsive navigation rail / bottom navigation bar, and optional sidebar visibility toggle (`show_dashboard_panel`) in Config/Options flow
  - **Standalone Fullscreen PWA (`/schwirl_panel/app/`):** Installable Progressive Web App (`index.html`, `manifest.webmanifest`, `sw.js`, `icon.svg`) with offline app-shell caching, `?device_id=...&lock=1` kiosk targeting, Screen Wake Lock, optional `schwirl_panel_heartbeat` presence reporting, Home Assistant IndieAuth OAuth2 login with token refresh, and Long-Lived Access Token (LLAT) fallback
  - **Interactive Tiles & Detail Sheets (`tiles.js`, `modals.js`):** Full support for all 9 Schwirl tile types (`light`, `climate`, `switch`, `scene`, `media` with Music Assistant queue/library/search/presets/multi-room + standard `media_player` fallback, `camera` with snapshot + HLS/MJPEG live stream modal, `weather_clock`, `intercom_shortcut`, and `calendar` with Agenda, Month grid, and Waste Collection tabs), plus live Doorbell auto-popup (`kiosk_doorbell_ring`), `schwirl_alert` banners, numeric PIN unlock pad, and Dashboard Settings & Kiosk Lock sheet
  - **Full EN/DE Dashboard Localization (`dashboard-i18n.js`):** 100% English and informal German ("Du") key parity across all dashboard views, sheets, PIN pad, and PWA login flows
- **Multi-Display Room Isolation & Server-Hashed Kiosk PIN Security (`security.py`, `websocket_api.py`, `http_api.py`, `validator.py`):**
  - `allowed_ha_users` per-profile access filtering (`filter_config_for_user`) preventing restricted non-admin users from falling back to an unrestricted `default_profile`
  - `enforce_entity_scope` server-side enforcement in `schwirl/dashboard/call_service` rejecting out-of-scope entity targets and `"all"` wildcards while supporting scoped Music Assistant library/search calls
  - Server-side `PBKDF2-HMAC-SHA256` (200,000 iterations) PIN hashing and constant-time verification (`schwirl/pin/set`, `schwirl/verify_pin`) with per-user/device 5-attempt / 60s rate limiting (`PinRateLimiter`) and zero raw PIN or hash exposure to clients
  - Automatic stripping of web-only internal fields (`kiosk_pin_hash`, `allowed_ha_users`, `enforce_entity_scope`) in `/api/schwirl/config` for Schwirl Android panels and preservation of stored PIN hashes across `schwirl/config/save`
- **Sidebar Configurator Enhancements (`frontend/schwirl-panel.js`, `frontend/i18n.js`):**
  - Header **"Open Dashboard"** link to `/schwirl-dashboard` and dynamic `v0.6.0` version badge
  - **Web Kiosk & Security (PIN Lock)** card in **Global Settings & Theme** for setting/clearing the Global Kiosk PIN
  - **Web Dashboard & Room Isolation** subsection on each profile card in **Panels & Profiles** for multi-select HA user checkboxes (`schwirl/users/list` with unknown-ID preservation), `enforce_entity_scope`, per-profile PIN overrides, and Web Kiosk PWA URL copy & preview
  - Complete EN and informal German ("Du") translation coverage in `frontend/i18n.js` with strict JSON literal formatting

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
