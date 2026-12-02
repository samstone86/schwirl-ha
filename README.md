# Schwirl for Home Assistant

<p align="center">
  <img src="assets/schwirl-logo.png" alt="Schwirl Logo" width="160" />
</p>

Home Assistant **Marketplace** integration (`custom_components/schwirl`) for **Schwirl** Android PoE wall panels and the **Schwirl Web Interface** (Home Assistant sidebar dashboard + standalone fullscreen PWA).

## Features
- **Schwirl Web Interface (HA Panel + Standalone Fullscreen PWA):**
  - **Home Assistant Sidebar Dashboard (`/schwirl-dashboard`):** Material 3 Expressive (`v0.7.0`) web dashboard matching Schwirl Android's Day/Night adaptive theme, dynamic accent seed color, expressive pill morphing on active states, and responsive layout across desktop, iPad, Android tablets, and mobile viewports (toggleable in integration options via `show_dashboard_panel`).
  - **Standalone Fullscreen PWA (`/schwirl_panel/app/index.html`):** Installable Progressive Web App (`manifest.webmanifest` + Service Worker `sw.js`) for tablets, wall kiosks, and phones. Supports one-time kiosk pairing (`/schwirl_panel/app/index.html?pair=XXXX-XXXX`), direct profile targeting (`/schwirl_panel/app/index.html?device_id=<device_id>&lock=1`), Screen Wake Lock, and `schwirl_panel_heartbeat` presence reporting.
  - **Paired Kiosk Mode & Personal OAuth2 Login:** Dedicated wall tablets pair using a single-use `XXXX-XXXX` code and authenticate over an isolated device-scoped WebSocket relay with zero Home Assistant credentials stored on the display. Personal devices sign in via Home Assistant IndieAuth OAuth2 (with automatic token refresh).
  - **All 9 Interactive Tile Types & Detail Sheets:** Full interactive control and Material 3 Expressive detail sheets for `light` (power, brightness slider, Kelvin color temperature & presets), `climate` (target temp steppers, HVAC modes & presets), `switch`, `scene`, `media` (Music Assistant queue, library, search, quick presets & multi-room speaker grouping with `media_player` fallback), `camera` (snapshots + HLS/MJPEG live stream modal), `weather_clock`, `intercom_shortcut`, and `calendar` (interactive Agenda, Month grid, and color-coded Waste Collection schedule tabs), alongside live Doorbell auto-popup (`kiosk_doorbell_ring`) and `schwirl_alert` banners.
- **Multi-Display Room Isolation & Server-Hashed Kiosk PIN Lock:**
  - **Hardware-Style Kiosk Pairing (`KioskDeviceRegistry` + `/api/schwirl/kiosk/ws`):** True room isolation for dedicated wall displays—paired tablets hold only a revocable Schwirl device token, see only their bound profile and its entities, and execute service calls through the non-admin `Schwirl Kiosk` system user under strict server-side `ScopePolicy` enforcement.
  - **Per-Profile User Restrictions (`allowed_ha_users`) & Proxy Scope (`enforce_entity_scope`):** For HA-signed sessions (Sidebar & Personal OAuth2 PWA), assign specific non-admin Home Assistant users to room profiles and enable `enforce_entity_scope` to restrict Schwirl's proxy calls to entities configured on that profile.
  - **Server-Hashed Kiosk PIN Lock (`schwirl/pin/set`, `schwirl/verify_pin`):** Configure a Global Kiosk Unlock PIN and optional per-profile PIN overrides in the Configurator. PINs (4–12 characters) are hashed with `PBKDF2-HMAC-SHA256` (200,000 iterations), verified with constant-time comparison and 5-attempt / 60s rate-limiting, and never leaked to clients or `/api/schwirl/config`.
- **Authenticated Config API (`/api/schwirl/config`):** Serves validated JSON configuration with Bearer token authentication, ETag / `304 Not Modified` caching, and automatic Home Assistant backup persistence in `.storage/schwirl.config` (no unauthenticated `/local/` file needed), stripping web-only internal fields cleanly for Schwirl Android panels.
- **Zero-Config Music Assistant Discovery:** Automatically detects active `music_assistant` Home Assistant config entries and injects `music_assistant.config_entry_id` into `/api/schwirl/config` (including ETag tracking) when a single Music Assistant instance is configured, without mutating stored user config.
- **Visual Sidebar Configurator:** Admin-only sidebar panel (`Schwirl`) with full English & German (`Auto / EN / DE`) localization following your Home Assistant language, live plugin version badge (`v0.7.0`), quick **"Open Dashboard"** navigation, localized validation errors & warnings, live Home Assistant entity autocomplete filtered by domain, page & tile builder for all 9 Schwirl tile types (including **Calendar & Waste** tiles with Google Calendar / `calendar.*` + Waste Collection Schedule `sensor.*` auto-discovery, quick-add buttons, and German/English bin color presets, plus Media tile multi-room `group_members` chips and up to 12 one-tap Music Assistant `quick_presets`), **Kiosk Displays (Paired)** pairing & device manager (one-time code generator with 10:00 countdown, Pairing URL copy, live online status, inline Rename & instant Revoke), Web Dashboard access controls (`allowed_ha_users`, `enforce_entity_scope`, profile PIN override), Global Kiosk PIN & Music Assistant settings, Intercom & Remote ICE Servers (STUN/TURN) editor for Remote HTTPS intercom without VPN, one-click test doorbell & Companion alert actions, live Compact (5") / Medium (8") / Expanded (13") grid preview, and instant Save & Push reload.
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
   - **Android Schwirl Panels (v1.1.0):** Point each panel's `Remote Config Path` to `/api/schwirl/config` (device pairing arrives in Android v1.2).
   - **Home Assistant Web Dashboard:** Click **Open Dashboard** in the Configurator header or select **Schwirl Dashboard** (`/schwirl-dashboard`) in the Home Assistant sidebar.
   - **Paired Web Kiosk / PWA:** Under **Panels & Profiles → Kiosk Displays (Paired)**, create a pairing code, open the **Pairing URL** (`/schwirl_panel/app/index.html?pair=XXXX-XXXX`) on your kiosk display, and install the PWA to your home screen.
   - **Personal Phone / Tablet PWA:** Open `/schwirl_panel/app/index.html` and click **Sign in with Home Assistant** (OAuth2).

## Room Isolation

### Threat Model & Mode Comparison
Shared wall tablets in hallways, kitchens, kids' rooms, or guest bedrooms should never hold a general-purpose Home Assistant user login or Long-Lived Access Token (LLAT). Anyone with physical or browser DevTools access to a display holding a Home Assistant token could otherwise call arbitrary Home Assistant REST/WebSocket APIs outside Schwirl's UI.

Schwirl `v0.7.0` solves this with **Paired Kiosk Mode**: the display never logs into Home Assistant and never receives an HA access token. Instead, it holds only an opaque, SHA-256-hashed Schwirl device token and communicates over `/api/schwirl/kiosk/ws`, where the backend filters bootstrap profiles, entity states, state-change events, camera streams, doorbell/alert events, and service calls strictly to that single profile (`ScopePolicy`) and executes allowed service calls under a dedicated non-admin `Schwirl Kiosk` system user.

| Mode | Auth Credential on Device | Profile Binding | Entity & Service Isolation | Direct HA `/api/` Access | Revocation |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Paired Kiosk (Web/PWA)** | Opaque Schwirl device token (no HA login) | Locked server-side to 1 profile | Strict `ScopePolicy` + filtered states/events/streams | **None** | Instant (`4401` disconnect) |
| **HA Sidebar (`/schwirl-dashboard`)** | Signed-in HA user session | `allowed_ha_users` + optional PIN lock | `ScopePolicy` when `enforce_entity_scope` or restricted user | Standard HA user permissions | Revoke HA user session |
| **Personal PWA (OAuth2)** | HA IndieAuth OAuth2 token | `allowed_ha_users` + optional PIN lock | `ScopePolicy` when `enforce_entity_scope` or restricted user | Standard HA user permissions | Revoke HA refresh token / logout |
| **Android PoE Panel (v1.1.0)** | HA Bearer token | `device_id` on panel | Configured profile tiles *(device pairing arrives in **Android v1.2**)* | Standard HA user permissions | Revoke HA token |

> [!NOTE]
> **Android v1.2:** Schwirl Android `v1.1.0` continues to authenticate via `/api/schwirl/config` with zero breaking changes. Native Kiosk Pairing support for Android panels will be introduced in **Schwirl Android v1.2**.

### Pairing Walkthrough
1. **Open the Configurator:** Go to **Schwirl → Panels & Profiles** in Home Assistant and locate the room profile you want to deploy (e.g., `kids-room`).
2. **Create a Pairing Code:** In the **Kiosk Displays (Paired)** subsection, enter a descriptive display name (e.g., `Kids Room Tablet`) and click **Create Pairing Code**.
   - Schwirl generates a single-use `XXXX-XXXX` code valid for **10 minutes** (up to 5 pending codes at a time; codes are stored hashed in memory only).
3. **Pair the Display:** Either click **Copy Pairing URL** and open `/schwirl_panel/app/index.html?pair=XXXX-XXXX` on the tablet, or open `/schwirl_panel/app/index.html` manually and enter the code in the **Pair this display** card.
4. **Install & Lock:** The display exchanges the code once at `POST /api/schwirl/kiosk/pair`, stores only the device token, and connects exclusively to its bound profile. Install the PWA to the home screen for fullscreen kiosk operation.

### Device Management, Revocation & PIN Lock
- **Monitor & Rename:** Each profile card's **Kiosk Displays (Paired)** list shows every paired display's live online/offline status, last-seen timestamp, and an inline **Rename** button.
- **Instant Revocation:** Click **Revoke** next to any paired display in the Configurator to delete its token immediately and close its active WebSocket session with close code `4401`—the tablet immediately returns to the pairing screen.
- **Local Unpair:** From the display's own Settings sheet, **Unpair this display** clears the local token (if a Global or Profile Kiosk PIN is configured, entering the PIN is required first).
- **Kiosk PIN Security:** Under **Global Settings & Theme → Web Kiosk & Security (PIN Lock)** (or per profile under **Profile PIN Override**), set a 4–12 character PIN (`PBKDF2-HMAC-SHA256`, 200,000 iterations, 5-attempt / 60s lockout) to protect Settings and unpairing on unattended wall displays.
- **HA-Signed Sessions (`enforce_entity_scope`):** For users accessing `/schwirl-dashboard` or the Personal OAuth2 PWA, combine `allowed_ha_users` with **Enforce Entity Scope (server-side)** to restrict Schwirl's proxy to the entities configured on that profile.
