# Schwirl for Home Assistant

<p align="center">
  <img src="assets/schwirl-logo.png" alt="Schwirl Logo" width="160" />
</p>

Home Assistant **Marketplace** integration (`custom_components/schwirl`) for **Schwirl** Android PoE wall panels and the **Schwirl Web Interface** (Home Assistant sidebar dashboard + standalone fullscreen PWA).

## Features
- **Schwirl Web Interface (HA Panel + Standalone Fullscreen PWA):**
  - **Home Assistant Sidebar Dashboard (`/schwirl-dashboard`):** Material 3 Expressive (`v0.6.0`) web dashboard matching Schwirl Android's Day/Night adaptive theme, dynamic accent seed color, expressive pill morphing on active states, and responsive layout across desktop, iPad, Android tablets, and mobile viewports (toggleable in integration options via `show_dashboard_panel`).
  - **Standalone Fullscreen PWA (`/schwirl_panel/app/index.html`):** Installable Progressive Web App (`manifest.webmanifest` + Service Worker `sw.js`) for tablets, wall kiosks, and phones. Supports direct profile targeting and kiosk lock via query parameters (`/schwirl_panel/app/index.html?device_id=<device_id>&lock=1`), optional Screen Wake Lock, and optional `schwirl_panel_heartbeat` presence reporting.
  - **OAuth2 & Long-Lived Access Token (LLAT) Login:** Standalone PWA sessions authenticate seamlessly via Home Assistant IndieAuth OAuth2 (with automatic token refresh) or a collapsible Long-Lived Access Token input for dedicated kiosk browsers.
  - **All 9 Interactive Tile Types & Detail Sheets:** Full interactive control and Material 3 Expressive detail sheets for `light` (power, brightness slider, Kelvin color temperature & presets), `climate` (target temp steppers, HVAC modes & presets), `switch`, `scene`, `media` (Music Assistant queue, library, search, quick presets & multi-room speaker grouping with `media_player` fallback), `camera` (snapshots + HLS/MJPEG live stream modal), `weather_clock`, `intercom_shortcut`, and `calendar` (interactive Agenda, Month grid, and color-coded Waste Collection schedule tabs), alongside live Doorbell auto-popup (`kiosk_doorbell_ring`) and `schwirl_alert` banners.
- **Multi-Display Room Isolation & Server-Hashed Kiosk PIN Lock:**
  - **Per-Profile User Restrictions (`allowed_ha_users`):** Assign specific non-admin Home Assistant users to room profiles in the Configurator. Restricted users see only their assigned profiles and cannot fall back to an unrestricted `default_profile`.
  - **Server-Side Entity Scope Enforcement (`enforce_entity_scope`):** When enabled on a profile (or for restricted non-admin users), `schwirl/dashboard/call_service` validates every target and rejects out-of-scope entities or `"all"` wildcards—ideal for kids' rooms or guest displays.
  - **Server-Hashed Kiosk PIN Lock (`schwirl/pin/set`, `schwirl/verify_pin`):** Configure a Global Kiosk Unlock PIN and optional per-profile PIN overrides in the Configurator. PINs (4–12 characters) are hashed with `PBKDF2-HMAC-SHA256` (200,000 iterations), verified with constant-time comparison and 5-attempt / 60s rate-limiting, and never leaked to clients or `/api/schwirl/config`.
- **Authenticated Config API (`/api/schwirl/config`):** Serves validated JSON configuration with Bearer token authentication, ETag / `304 Not Modified` caching, and automatic Home Assistant backup persistence in `.storage/schwirl.config` (no unauthenticated `/local/` file needed), stripping web-only internal fields cleanly for Schwirl Android panels.
- **Zero-Config Music Assistant Discovery:** Automatically detects active `music_assistant` Home Assistant config entries and injects `music_assistant.config_entry_id` into `/api/schwirl/config` (including ETag tracking) when a single Music Assistant instance is configured, without mutating stored user config.
- **Visual Sidebar Configurator:** Admin-only sidebar panel (`Schwirl`) with full English & German (`Auto / EN / DE`) localization following your Home Assistant language, live plugin version badge (`v0.6.0`), quick **"Open Dashboard"** navigation, localized validation errors & warnings, live Home Assistant entity autocomplete filtered by domain, page & tile builder for all 9 Schwirl tile types (including **Calendar & Waste** tiles with Google Calendar / `calendar.*` + Waste Collection Schedule `sensor.*` auto-discovery, quick-add buttons, and German/English bin color presets, plus Media tile multi-room `group_members` chips and up to 12 one-tap Music Assistant `quick_presets`), Web Dashboard & Room Isolation controls (HA user checkboxes, `enforce_entity_scope`, profile PIN override, Kiosk URL copy & preview), Global Kiosk PIN & Music Assistant settings, Intercom & Remote ICE Servers (STUN/TURN) editor for Remote HTTPS intercom without VPN, one-click test doorbell & Companion alert actions, live Compact (5") / Medium (8") / Expanded (13") grid preview, and instant Save & Push reload.
- **Calendar & Waste Collection Schedule Discovery:** `schwirl/config/get` automatically discovers all Home Assistant `calendar.*` entities (flagging likely waste calendars) and Waste Collection Schedule `sensor.*` candidates (`daysTo`/`days`, `types`, or German/English waste keywords) for one-click setup in the sidebar editor.
- **Full English & German Home Assistant Localization:** Config flow, options flow, panel presence binary sensor entities & attributes, Web Dashboard, Configurator, and all services (`reload_config`, `ring_doorbell`, `broadcast`, `send_alert`, including selector option labels) are fully localized in English and German (`translations/en.json`, `translations/de.json`).
- **Instant Push Reload (`schwirl_config_updated`):** Connected Schwirl wall panels and Web Dashboards reload immediately upon saving in Home Assistant.
- **Remote HTTPS Intercom & Companion Background Alerts:** Configure up to 8 STUN/TURN `intercom.ice_servers` entries for VPN-free remote WebRTC intercom and fire `schwirl_alert` background notifications to Schwirl Companion devices via `schwirl.send_alert`.
- **Live Wall-Panel Online Presence:** Tracks `schwirl_panel_heartbeat` events and exposes `binary_sensor.schwirl_<device_id>_online` (`connectivity`) with `last_seen`, `app_version`, `form_factor`, and `is_device_owner` attributes.
- **Home Assistant Services:** `schwirl.reload_config`, `schwirl.ring_doorbell`, `schwirl.broadcast`, `schwirl.send_alert`.

## Installation (Home Assistant 2026.11+ Marketplace)
1. Open **Settings → Marketplace → Custom repositories** in Home Assistant.
2. Add `https://github.com/samstone86/schwirl-ha` as an **Integration** and install **Schwirl**.
3. Restart Home Assistant.
4. Go to **Settings → Devices & Services → Add Integration → Schwirl**.
5. Open **Schwirl** from the sidebar to configure your wall panels and room isolation:
   - **Android Schwirl Panels:** Point each panel's `Remote Config Path` to `/api/schwirl/config`.
   - **Home Assistant Web Dashboard:** Click **Open Dashboard** in the Configurator header or select **Schwirl Dashboard** (`/schwirl-dashboard`) in the Home Assistant sidebar.
   - **Dedicated Web Kiosk / PWA:** Copy a profile's Kiosk URL (`/schwirl_panel/app/index.html?device_id=<device_id>&lock=1`) from **Panels & Profiles**, open it on your tablet/phone browser, sign in via Home Assistant OAuth2 or LLAT, and install to your home screen.

## Web Kiosk Room Isolation & PIN Security
1. **Configure a Global PIN:** In the **Schwirl** Configurator under **Global Settings & Theme → Web Kiosk & Security (PIN Lock)**, set a 4–12 character Global Kiosk Unlock PIN.
2. **Isolate Room Profiles:** Under **Panels & Profiles**, select **Allowed HA Users** for restricted displays (e.g. a kids' room tablet) and enable **Enforce Entity Scope (server-side)** so the backend rejects any service call targeting entities outside that profile.
3. **Optional Profile PIN Override:** Set a separate PIN per profile if a specific room tablet should use its own unlock PIN instead of the global PIN.
4. **Lock the Display:** Append `&lock=1` (automatically included in the **Copy Kiosk URL** button) so changing profiles or opening Dashboard Settings requires PIN verification.
