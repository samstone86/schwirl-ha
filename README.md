# Schwirl for Home Assistant

<p align="center">
  <img src="assets/schwirl-logo.png" alt="Schwirl Logo" width="160" />
</p>

Home Assistant **Marketplace** integration (`custom_components/schwirl`) for **Schwirl** Android PoE wall panels.

## Features
- **Authenticated Config API (`/api/schwirl/config`):** Serves validated JSON configuration with Bearer token authentication, ETag / `304 Not Modified` caching, and automatic Home Assistant backup persistence in `.storage/schwirl.config` (no unauthenticated `/local/` file needed).
- **Zero-Config Music Assistant Discovery:** Automatically detects active `music_assistant` Home Assistant config entries and injects `music_assistant.config_entry_id` into `/api/schwirl/config` (including ETag tracking) when a single Music Assistant instance is configured, without mutating stored user config.
- **Visual Sidebar Configurator:** Admin-only sidebar panel (`Schwirl`) with full English & German (`Auto / EN / DE`) localization following your Home Assistant language, live plugin version badge (`v0.5.0`), localized validation errors & warnings, live Home Assistant entity autocomplete filtered by domain, page & tile builder for all 9 Schwirl tile types (including **Calendar & Waste** tiles with Google Calendar / `calendar.*` + Waste Collection Schedule `sensor.*` auto-discovery, quick-add buttons, and German/English bin color presets, plus Media tile multi-room `group_members` chips and up to 12 one-tap Music Assistant `quick_presets`), Global Music Assistant settings, Intercom & Remote ICE Servers (STUN/TURN) editor for Remote HTTPS intercom without VPN, one-click test doorbell & Companion alert actions, live Compact (5") / Medium (8") / Expanded (13") grid preview, and instant Save & Push reload.
- **Calendar & Waste Collection Schedule Discovery:** `schwirl/config/get` automatically discovers all Home Assistant `calendar.*` entities (flagging likely waste calendars) and Waste Collection Schedule `sensor.*` candidates (`daysTo`/`days`, `types`, or German/English waste keywords) for one-click setup in the sidebar editor.
- **Full English & German Home Assistant Localization:** Config flow, options flow, panel presence binary sensor entities & attributes, and all services (`reload_config`, `ring_doorbell`, `broadcast`, `send_alert`, including selector option labels) are fully localized in English and German (`translations/en.json`, `translations/de.json`).
- **Instant Push Reload (`schwirl_config_updated`):** Connected Schwirl wall panels reload immediately upon saving in Home Assistant.
- **Remote HTTPS Intercom & Companion Background Alerts:** Configure up to 8 STUN/TURN `intercom.ice_servers` entries for VPN-free remote WebRTC intercom and fire `schwirl_alert` background notifications to Schwirl Companion devices via `schwirl.send_alert`.
- **Live Wall-Panel Online Presence:** Tracks `schwirl_panel_heartbeat` events and exposes `binary_sensor.schwirl_<device_id>_online` (`connectivity`) with `last_seen`, `app_version`, `form_factor`, and `is_device_owner` attributes.
- **Home Assistant Services:** `schwirl.reload_config`, `schwirl.ring_doorbell`, `schwirl.broadcast`, `schwirl.send_alert`.

## Installation (Home Assistant 2026.11+ Marketplace)
1. Open **Settings → Marketplace → Custom repositories** in Home Assistant.
2. Add `https://github.com/samstone86/schwirl-ha` as an **Integration** and install **Schwirl**.
3. Restart Home Assistant.
4. Go to **Settings → Devices & Services → Add Integration → Schwirl**.
5. Open **Schwirl** from the sidebar, configure your wall panels, and point each Android Schwirl panel's `Remote Config Path` to `/api/schwirl/config`.
