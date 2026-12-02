/**
 * English and German (informal "Du") localization module for the Schwirl sidebar panel.
 */

export const LANGUAGE_STORAGE_KEY = "schwirl_panel_language";
export const SUPPORTED_LANGUAGES = ["en", "de"];
export const LANGUAGE_PREFERENCES = ["auto", "en", "de"];

// Strict JSON-formatted object literal for deterministic Python test parity verification.
export const TRANSLATIONS = {
  "en": {
    "header.title": "Schwirl Wall Panel Configurator",
    "header.endpoint": "Endpoint",
    "header.bearer_auth": "Bearer Auth",
    "header.etag": "ETag",
    "header.lang_aria": "Panel language",
    "header.lang_auto": "Auto",
    "header.lang_en": "EN",
    "header.lang_de": "DE",
    "header.status.valid": "Valid Schema",
    "header.status.errors_one": "{count} Error",
    "header.status.errors_many": "{count} Errors",
    "header.status.warnings_one": "{count} Warning",
    "header.status.warnings_many": "{count} Warnings",
    "header.status.unsaved": "Unsaved Changes",
    "header.btn.refresh": "Refresh",
    "header.btn.open_dashboard": "Open Dashboard",
    "header.btn.push_reload": "Push Reload",
    "header.btn.export_json": "Export JSON",
    "header.btn.save": "Save & Push",
    "header.btn.saving": "Saving…",
    "header.loading": "Loading Schwirl configuration…",

    "banner.validation_errors": "Validation Errors:",
    "banner.warnings": "Warnings:",

    "tabs.profiles": "Panels & Profiles",
    "tabs.pages": "Pages & Tile Builder",
    "tabs.intercom": "Intercom & Doorbell",
    "tabs.theme": "Global Settings & Theme",
    "tabs.raw": "Raw JSON",

    "presence.online": "Online",
    "presence.offline": "Offline",
    "presence.last_seen": "Last seen: {timestamp}",

    "form_factor.compact": "Compact (4–6\")",
    "form_factor.medium": "Medium (7–8\")",
    "form_factor.expanded": "Expanded (10–13\")",
    "form_factor.short.compact": "Compact",
    "form_factor.short.medium": "Medium",
    "form_factor.short.expanded": "Expanded",

    "idle_strategy.backlight_zero": "Backlight Zero (safe Touch-Wake)",
    "idle_strategy.screen_off": "Hardware Screen Off",

    "tile_type.light": "Light",
    "tile_type.climate": "Climate / Thermostat",
    "tile_type.switch": "Switch / Outlet",
    "tile_type.scene": "Scene",
    "tile_type.media": "Media Player",
    "tile_type.camera": "Camera Snapshot",
    "tile_type.weather_clock": "Weather & Clock",
    "tile_type.intercom_shortcut": "Intercom Shortcut",
    "tile_type.calendar": "Calendar & Waste",

    "tile_default.light": "New Light",
    "tile_default.climate": "Thermostat",
    "tile_default.switch": "Outlet",
    "tile_default.scene": "Evening Scene",
    "tile_default.media": "Speaker",
    "tile_default.camera": "Front Door",
    "tile_default.weather_clock": "Schwirl",
    "tile_default.intercom_shortcut": "Broadcast All",
    "tile_default.calendar": "Calendar",

    "profiles.default_fallback": "Default Fallback Profile",
    "profiles.btn.add": "+ Add Wall Panel Profile",
    "profiles.btn.edit_pages": "Edit Pages",
    "profiles.btn.push_reload": "Push Reload",
    "profiles.btn.delete": "Delete",
    "profiles.field.device_id": "device_id (Android Onboarding)",
    "profiles.field.display_name": "Display Name",
    "profiles.field.form_factor": "Form Factor",
    "profiles.field.idle_strategy": "Idle Strategy",
    "profiles.field.idle_timeout": "Idle Timeout (s)",
    "profiles.android_setup": "Android Setup: Config Path",
    "profiles.device_id_label": "Device ID",
    "profiles.new_name": "Room Panel {index}",
    "profiles.new_page_title": "Main",
    "profiles.web.heading": "Web Dashboard & Room Isolation",
    "profiles.web.allowed_users": "Allowed HA Users",
    "profiles.web.allowed_users_hint": "Leave all unchecked to allow every Home Assistant user. Selecting users restricts this profile to only those users.",
    "profiles.web.no_users": "No non-system Home Assistant users found.",
    "profiles.web.admin_tag": "Admin",
    "profiles.web.unknown_user": "unknown user",
    "profiles.web.enforce_scope": "Enforce Entity Scope (server-side)",
    "profiles.web.enforce_scope_hint": "Restricts Schwirl's proxy for HA-signed sessions to entities configured on this profile. For true room isolation without a Home Assistant login on the display, use Kiosk Pairing below.",
    "profiles.web.pin_heading": "Profile PIN Override",
    "profiles.web.pin_configured": "Profile PIN Set",
    "profiles.web.pin_inherits": "Uses Global PIN",
    "profiles.web.pin_placeholder": "4–12 chars",
    "profiles.web.kiosk_url_label": "Web Kiosk PWA URL",
    "profiles.web.btn_copy_url": "Copy Kiosk URL",
    "profiles.web.btn_open_preview": "Open Preview",
    "profiles.kiosk.heading": "Kiosk Displays (Paired)",
    "profiles.kiosk.hint": "Pair dedicated wall tablets or kiosks directly to this profile with no Home Assistant login stored on the display.",
    "profiles.kiosk.empty": "No paired kiosk displays for this profile yet.",
    "profiles.kiosk.last_seen": "Last seen: {timestamp}",
    "profiles.kiosk.never_seen": "Never seen",
    "profiles.kiosk.btn_rename": "Rename",
    "profiles.kiosk.btn_save_name": "Save",
    "profiles.kiosk.btn_cancel": "Cancel",
    "profiles.kiosk.btn_revoke": "Revoke",
    "profiles.kiosk.rename_placeholder": "Display name",
    "profiles.kiosk.pair_new_label": "Pair new display",
    "profiles.kiosk.pair_name_placeholder": "e.g. Kitchen Wall Tablet",
    "profiles.kiosk.btn_create_code": "Create Pairing Code",
    "profiles.kiosk.creating_code": "Creating…",
    "profiles.kiosk.code_label": "One-time Pairing Code",
    "profiles.kiosk.expires_in": "Expires in {time}",
    "profiles.kiosk.expired": "Expired — create a new code",
    "profiles.kiosk.btn_copy_pair_url": "Copy Pairing URL",
    "profiles.kiosk.btn_dismiss_code": "Dismiss",
    "profiles.kiosk.error_name_required": "Enter a display name.",
    "profiles.kiosk.error_missing_device": "Save or enter a valid device_id before pairing a kiosk display.",

    "pages.no_profiles": "No profiles configured.",
    "pages.field.profile": "Panel Profile",
    "pages.field.page": "Page",
    "pages.field.max_columns": "Max Columns",
    "pages.btn.add_page": "+ Add Page",
    "pages.btn.delete_page": "Delete Page",
    "pages.new_page_title": "Page {index}",
    "pages.tiles_heading": "Tiles on \"{title}\" ({count})",
    "pages.btn.add_tile": "+ Add Tile",
    "pages.preview_heading": "Live {formFactor} Preview",
    "pages.preview_meta": "{cols} cols • {count} tiles",

    "tile.field.label": "Label (Guest-friendly)",
    "tile.field.column_span": "Column Span",
    "tile.field.icon": "Icon Name",
    "tile.field.entity_id": "Home Assistant Entity ID",
    "tile.placeholder.entity_id": "domain.entity_id",
    "tile.media.enable_ma": "Enable Music Assistant controls on this Media tile",
    "tile.media.group_members_heading": "Multi-Room Group Members",
    "tile.media.no_group_members": "No multi-room group members configured.",
    "tile.media.remove_speaker_title": "Remove speaker",
    "tile.media.placeholder_speaker": "media_player.kitchen",
    "tile.media.btn_add_speaker": "+ Add Speaker",
    "tile.media.presets_heading": "Quick Presets ({count}/{max})",
    "tile.media.btn_add_preset": "+ Add Preset",
    "tile.media.no_presets": "No quick presets yet. Add up to {max} one-tap Music Assistant presets.",
    "tile.media.preset_heading": "Preset #{index}",
    "tile.media.preset_default_label": "Preset {index}",
    "tile.media.btn_remove": "Remove",
    "tile.media.field.label": "Label",
    "tile.media.placeholder.label": "Chill Jazz",
    "tile.media.field.media_id": "Media ID / Name / URI",
    "tile.media.placeholder.media_id": "spotify://playlist/... or Radio Name",
    "tile.media.field.media_type": "Media Type",
    "tile.media.option.auto": "(Auto)",
    "tile.media.field.enqueue": "Enqueue Mode",
    "tile.media.option.global_default": "(Global Default)",
    "tile.media.field.icon": "Icon (optional)",
    "tile.media.field.radio_mode": "Radio Mode",
    "tile.camera.field.stream_type": "Stream Type",
    "tile.camera.field.snapshot_interval": "Snapshot Interval (s)",
    "tile.weather.field.weather_entity": "Weather Entity (optional)",
    "tile.weather.field.indoor_temp": "Indoor Temp Sensor (optional)",
    "tile.intercom.field.action": "Action",
    "tile.intercom.action.call": "Call Peer",
    "tile.intercom.action.broadcast": "Broadcast",
    "tile.intercom.action.toggle_dnd": "Toggle DND",
    "tile.intercom.field.target_panel": "Target Panel (for Call)",
    "tile.intercom.option.all_none": "(All / None)",
    "tile.calendar.field.days_ahead": "Days Ahead (1–60)",
    "tile.calendar.field.max_preview_events": "Max Preview Events (1–10)",
    "tile.calendar.field.show_waste_banner": "Show Waste Collection banner on tile",
    "tile.calendar.sources_heading": "Calendar Sources ({count}/{max})",
    "tile.calendar.btn_add_source": "+ Add Calendar",
    "tile.calendar.no_sources": "No calendars added yet. Pick a discovered Home Assistant calendar or add one manually.",
    "tile.calendar.quick_add_calendars": "Quick-add discovered calendars:",
    "tile.calendar.waste_badge": "Waste",
    "tile.calendar.source_heading": "Calendar #{index}",
    "tile.calendar.btn_remove": "Remove",
    "tile.calendar.field.entity_id": "Calendar Entity ID",
    "tile.calendar.placeholder.entity_id": "calendar.family",
    "tile.calendar.field.label": "Label (optional)",
    "tile.calendar.placeholder.label": "Family Calendar",
    "tile.calendar.field.color": "Color (#RRGGBB, optional)",
    "tile.calendar.field.kind": "Kind",
    "tile.calendar.kind.standard": "Standard",
    "tile.calendar.kind.waste": "Waste Collection",
    "tile.calendar.waste_sensors_heading": "Waste Collection Sensors ({count}/{max})",
    "tile.calendar.btn_add_waste_sensor": "+ Add Waste Sensor",
    "tile.calendar.no_waste_sensors": "No Waste Collection Schedule sensors configured yet.",
    "tile.calendar.quick_add_waste": "Quick-add discovered waste sensors:",
    "tile.calendar.waste_sensor_heading": "Waste Sensor #{index}",
    "tile.calendar.field.sensor_entity_id": "Sensor Entity ID",
    "tile.calendar.placeholder.sensor_entity_id": "sensor.abfall_restmuell",
    "tile.calendar.placeholder.waste_label": "Residual Waste",
    "tile.calendar.field.icon": "Icon (optional)",
    "tile.calendar.placeholder.icon": "delete, recycling, compost",
    "tile.calendar.presets_label": "Bin Color Presets",
    "tile.calendar.preset.restmuell": "Residual",
    "tile.calendar.preset.gelber_sack": "Yellow Bin",
    "tile.calendar.preset.altpapier": "Paper",
    "tile.calendar.preset.biomull": "Organic",
    "tile.calendar.preset.glas": "Glass",
    "tile.calendar.days_short": "in {days}d",
    "tile.calendar.today": "Today",
    "tile.calendar.tomorrow": "Tomorrow",
    "tile.calendar.preview_meta": "{calendars} cal • {waste} waste • {days}d",
    "tile.calendar.preview_empty": "Add calendars or waste sensors",

    "media_type.radio": "Radio",
    "media_type.playlist": "Playlist",
    "media_type.album": "Album",
    "media_type.artist": "Artist",
    "media_type.track": "Track",
    "media_type.podcast": "Podcast",

    "enqueue_mode.play": "Play",
    "enqueue_mode.next": "Next",
    "enqueue_mode.add": "Add",
    "enqueue_mode.replace": "Replace",

    "intercom.heading": "LAN Audio Intercom",
    "intercom.btn.sync_peers": "Sync Peers from Profiles",
    "intercom.field.ring_timeout": "Ring Timeout (s)",
    "intercom.field.global_dnd": "Global DND Entity",
    "intercom.placeholder.global_dnd": "input_boolean.kiosk_dnd",
    "intercom.peer.device_id": "Peer device_id",
    "intercom.peer.display_name": "Display Name",
    "intercom.peer.allow_broadcast": "Allow Broadcast",
    "intercom.peer.allow_yes": "Yes",
    "intercom.peer.allow_no": "No (Private Room)",
    "intercom.doorbell.heading": "Doorbell Auto-Popup & Companion Alerts",
    "intercom.doorbell.event_name": "Doorbell HA Event Name",
    "intercom.doorbell.default_camera": "Default Doorbell Camera Entity",
    "intercom.doorbell.auto_dismiss": "Auto-Dismiss Timeout (seconds)",
    "intercom.doorbell.btn_test": "Test Doorbell Popup on Panels",
    "intercom.alerts.heading": "Companion Background Alerts",
    "intercom.alerts.hint_html": "Fire a test <code>schwirl_alert</code> event via <code>schwirl.send_alert</code> to verify background notifications on Schwirl Companion devices.",
    "intercom.alerts.btn_test": "Send Test Companion Alert",
    "intercom.alerts.test_title": "Schwirl Test Alert",
    "intercom.alerts.test_message": "Background notifications are working!",
    "intercom.ice.heading": "Intercom & Remote ICE Servers (STUN/TURN) ({count}/{max})",
    "intercom.ice.btn_add": "+ Add ICE Server",
    "intercom.ice.hint": "Configuring STUN/TURN servers enables Remote HTTPS intercom without VPN. Leave empty for strictly local LAN WebRTC.",
    "intercom.ice.empty_hint": "No STUN/TURN servers configured — WebRTC intercom uses local LAN host candidates only.",
    "intercom.ice.row_heading": "ICE Server #{index}",
    "intercom.ice.btn_remove": "Remove",
    "intercom.ice.field.urls": "URLs (comma-separated: stun:, stuns:, turn:, turns:)",
    "intercom.ice.field.username": "Username (optional)",
    "intercom.ice.placeholder.username": "Optional TURN username",
    "intercom.ice.field.credential": "Credential (optional)",
    "intercom.ice.placeholder.credential": "Optional TURN password",

    "theme.ma.heading": "Music Assistant (Global Settings)",
    "theme.ma.status_one": "1 instance auto-detected",
    "theme.ma.status_many": "{count} instances detected — select one",
    "theme.ma.status_none": "No Music Assistant instance detected",
    "theme.ma.enable": "Enable Music Assistant integration for Schwirl panels",
    "theme.ma.field.instance": "Music Assistant Instance",
    "theme.ma.option.auto": "Auto-detect (single instance)",
    "theme.ma.option.custom": "Custom ({id})",
    "theme.ma.field.entry_id": "Config Entry ID (override or blank for auto-detect)",
    "theme.ma.placeholder.entry_id": "Leave empty for Auto-detect (single instance)",
    "theme.ma.field.default_enqueue": "Default Enqueue Mode",
    "theme.ma.hint_html": "When left on <strong>Auto-detect (single instance)</strong> and exactly one Music Assistant integration entry is active in Home Assistant, Schwirl automatically injects its <code>config_entry_id</code> into <code>/api/schwirl/config</code> without modifying your saved config.",
    "theme.heading": "Adaptive Day / Night Theme & Backlight",
    "theme.field.mode": "Theme Mode",
    "theme.mode.adaptive": "Adaptive (HA Entity / Lux / Schedule)",
    "theme.mode.day": "Always Day (Light)",
    "theme.mode.night": "Always Night (Dark)",
    "theme.field.accent": "Accent Seed Color (#RRGGBB)",
    "theme.field.lux_entity": "Lux Sensor Entity (optional)",
    "theme.field.theme_entity": "Recommended Theme Entity (optional)",
    "theme.field.brightness_entity": "Recommended Brightness Entity (optional)",
    "theme.field.day_start_hour": "Day Start Hour (0–23)",
    "theme.field.night_start_hour": "Night Start Hour (0–23)",
    "theme.field.day_brightness": "Day Brightness (%)",
    "theme.field.night_brightness": "Night Brightness (%)",
    "theme.security.heading": "Web Kiosk & Security (PIN Lock)",
    "theme.security.configured": "Global PIN Configured",
    "theme.security.not_configured": "No Global PIN",
    "theme.security.hint": "Protects settings and profile switching when a Web Kiosk display is opened with ?lock=1. Stored hashed on the Home Assistant server (never sent to clients).",
    "theme.security.field_pin": "Global Kiosk Unlock PIN (4–12 characters, no spaces)",
    "theme.security.placeholder_pin": "Enter new PIN (4–12 chars)",
    "theme.security.btn_set_pin": "Set PIN",
    "theme.security.btn_clear_pin": "Clear PIN",
    "theme.security.saving": "Updating…",

    "pin.error.invalid_format": "PIN must be 4–12 printable characters without spaces.",
    "pin.error.missing_device": "Enter a valid device_id before setting a profile PIN.",

    "raw.heading": "Canonical Schwirl JSON",
    "raw.btn.format_validate": "Format & Validate",
    "raw.btn.reset_defaults": "Reset Defaults",

    "toast.load_failed": "Failed to load Schwirl config: {error}",
    "toast.invalid_json": "Invalid JSON syntax: {error}",
    "toast.validation_failed": "Validation failed — fix errors before saving.",
    "toast.saved_and_pushed": "Saved & pushed live reload to all Schwirl panels.",
    "toast.save_failed": "Save failed: {error}",
    "toast.reload_pushed_one": "Reload pushed to panel '{deviceId}'.",
    "toast.reload_pushed_all": "Reload pushed to all Schwirl panels.",
    "toast.reload_failed": "Reload push failed: {error}",
    "toast.doorbell_fired": "Doorbell test event fired to all Schwirl panels.",
    "toast.doorbell_failed": "Doorbell test failed: {error}",
    "toast.alert_sent": "Test Companion alert sent via schwirl.send_alert.",
    "toast.alert_failed": "Test Companion alert failed: {error}",
    "toast.reset_confirm": "Reset Schwirl configuration to built-in starter defaults?",
    "toast.reset_done": "Reset to default Schwirl configuration.",
    "toast.reset_failed": "Reset failed: {error}",
    "toast.peers_synced": "Synced intercom peers from configured profiles.",
    "toast.json_parsed": "JSON parsed & validated.",
    "toast.json_syntax_error": "JSON syntax error: {error}",
    "toast.pin_global_set": "Global Kiosk PIN updated.",
    "toast.pin_global_cleared": "Global Kiosk PIN cleared.",
    "toast.pin_profile_set": "Profile PIN updated for '{deviceId}'.",
    "toast.pin_profile_cleared": "Profile PIN cleared for '{deviceId}'.",
    "toast.pin_failed": "Failed to update PIN: {error}",
    "toast.kiosk_url_copied": "Kiosk URL copied to clipboard.",
    "toast.kiosk_url_copy_failed": "Could not copy Kiosk URL automatically.",
    "toast.kiosk_code_created": "Pairing code created for '{deviceId}'.",
    "toast.kiosk_pair_failed": "Failed to create pairing code: {error}",
    "toast.kiosk_pair_url_copied": "Pairing URL copied to clipboard.",
    "toast.kiosk_pair_url_copy_failed": "Could not copy Pairing URL automatically.",
    "toast.kiosk_renamed": "Renamed kiosk display to '{name}'.",
    "toast.kiosk_rename_failed": "Failed to rename kiosk display: {error}",
    "toast.kiosk_revoked": "Revoked kiosk display '{name}'.",
    "toast.kiosk_revoke_failed": "Failed to revoke kiosk display: {error}",

    "validation.root_not_object": "Root configuration must be a JSON object.",
    "validation.unsupported_schema_version": "Unsupported schema_version '{actual}'; expected {expected}.",
    "validation.int_min": "{path} must be an integer >= {min}.",
    "validation.int_range": "{path} must be an integer between {min} and {max}.",
    "validation.non_empty_string_optional": "{path} must be a non-empty string when provided.",
    "validation.default_profile_not_found": "default_profile '{value}' does not match any configured profile.",
    "validation.invalid_entity_id": "{path}: invalid Home Assistant entity_id '{value}'.",
    "validation.required_entity_id": "{path}: required valid entity_id, got '{value}'.",
    "validation.must_be_object": "{path} must be an object.",
    "validation.invalid_enum": "{path} must be one of [{allowed}], got '{value}'.",
    "validation.invalid_hex_color": "{path} must match #RRGGBB, got '{value}'.",
    "validation.must_be_list": "{path} must be a list.",
    "validation.must_be_non_empty_list": "{path} must be a non-empty list.",
    "validation.must_be_non_empty_string": "{path} must be a non-empty string.",
    "validation.tile_label_required": "{path} must be a non-empty plain-text label.",
    "validation.duplicate_value": "{path} '{value}' is duplicated.",
    "validation.duplicate_page_id": "{path} '{value}' is duplicated in profile '{profile_id}'.",
    "validation.duplicate_tile_id": "{path} '{value}' is duplicated on page.",
    "validation.max_items_exceeded": "{path} can contain at most {max} items (got {actual}).",
    "validation.invalid_ice_url": "{path} '{value}' must start with stun:, stuns:, turn:, or turns: followed by a valid host.",
    "validation.must_be_string_or_null": "{path} must be a string or null.",
    "validation.must_be_string": "{path} must be a string.",
    "validation.must_be_boolean": "{path} must be a boolean.",
    "validation.default_page_not_found": "{path} '{value}' does not exist in pages.",
    "validation.climate_temp_range_invalid": "{path}: min_temp_c must be less than max_temp_c.",
    "validation.intercom_target_required": "{path} is required when action is 'call'.",
    "validation.group_members_not_list": "{path} must be a list of media_player entity_ids.",
    "validation.invalid_media_player_entity": "{path}: expected valid media_player.* entity_id, got '{value}'.",
    "validation.invalid_calendar_entity": "{path}: expected valid calendar.* entity_id, got '{value}'.",
    "validation.invalid_sensor_entity": "{path}: expected valid sensor.* entity_id, got '{value}'.",
    "validation.entity_not_found": "Entity '{entity_id}' was not found in Home Assistant states.",
    "validation.compact_tiles_exceeded": "Profile '{device_id}' page '{page_id}' has {count} tiles; compact 4–6\" panels work best with <= {max} large tiles.",
    "validation.expanded_tiles_exceeded": "Profile '{device_id}' page '{page_id}' has {count} tiles; keep <= {max} primary tiles per page for 1-second glanceability."
  },
  "de": {
    "header.title": "Schwirl Wandpanel-Konfigurator",
    "header.endpoint": "Endpoint",
    "header.bearer_auth": "Bearer-Auth",
    "header.etag": "ETag",
    "header.lang_aria": "Sprache des Konfigurators",
    "header.lang_auto": "Auto",
    "header.lang_en": "EN",
    "header.lang_de": "DE",
    "header.status.valid": "Gültiges Schema",
    "header.status.errors_one": "{count} Fehler",
    "header.status.errors_many": "{count} Fehler",
    "header.status.warnings_one": "{count} Warnung",
    "header.status.warnings_many": "{count} Warnungen",
    "header.status.unsaved": "Ungespeicherte Änderungen",
    "header.btn.refresh": "Aktualisieren",
    "header.btn.open_dashboard": "Dashboard öffnen",
    "header.btn.push_reload": "Reload senden",
    "header.btn.export_json": "JSON exportieren",
    "header.btn.save": "Speichern & senden",
    "header.btn.saving": "Speichert…",
    "header.loading": "Schwirl-Konfiguration wird geladen…",

    "banner.validation_errors": "Validierungsfehler:",
    "banner.warnings": "Warnungen:",

    "tabs.profiles": "Panels & Profile",
    "tabs.pages": "Seiten & Kachel-Editor",
    "tabs.intercom": "Intercom & Türklingel",
    "tabs.theme": "Globale Einstellungen & Theme",
    "tabs.raw": "Roh-JSON",

    "presence.online": "Online",
    "presence.offline": "Offline",
    "presence.last_seen": "Zuletzt gesehen: {timestamp}",

    "form_factor.compact": "Kompakt (4–6\")",
    "form_factor.medium": "Mittel (7–8\")",
    "form_factor.expanded": "Groß (10–13\")",
    "form_factor.short.compact": "Kompakt",
    "form_factor.short.medium": "Mittel",
    "form_factor.short.expanded": "Groß",

    "idle_strategy.backlight_zero": "Hintergrundbeleuchtung aus (sicheres Touch-Wake)",
    "idle_strategy.screen_off": "Hardware-Display aus",

    "tile_type.light": "Licht",
    "tile_type.climate": "Klima / Thermostat",
    "tile_type.switch": "Schalter / Steckdose",
    "tile_type.scene": "Szene",
    "tile_type.media": "Medienplayer",
    "tile_type.camera": "Kamera-Snapshot",
    "tile_type.weather_clock": "Wetter & Uhr",
    "tile_type.intercom_shortcut": "Intercom-Kurzwahl",
    "tile_type.calendar": "Kalender & Müllabfuhr",

    "tile_default.light": "Neues Licht",
    "tile_default.climate": "Thermostat",
    "tile_default.switch": "Steckdose",
    "tile_default.scene": "Abendszene",
    "tile_default.media": "Lautsprecher",
    "tile_default.camera": "Haustür",
    "tile_default.weather_clock": "Schwirl",
    "tile_default.intercom_shortcut": "Durchsage an alle",
    "tile_default.calendar": "Kalender",

    "profiles.default_fallback": "Standard-Fallback-Profil",
    "profiles.btn.add": "+ Wandpanel-Profil hinzufügen",
    "profiles.btn.edit_pages": "Seiten bearbeiten",
    "profiles.btn.push_reload": "Reload senden",
    "profiles.btn.delete": "Löschen",
    "profiles.field.device_id": "device_id (Android-Einrichtung)",
    "profiles.field.display_name": "Anzeigename",
    "profiles.field.form_factor": "Formfaktor",
    "profiles.field.idle_strategy": "Ruhemodus-Strategie",
    "profiles.field.idle_timeout": "Ruhemodus-Timeout (s)",
    "profiles.android_setup": "Android-Setup: Konfig-Pfad",
    "profiles.device_id_label": "Geräte-ID",
    "profiles.new_name": "Raum-Panel {index}",
    "profiles.new_page_title": "Start",
    "profiles.web.heading": "Web-Dashboard & Raum-Isolation",
    "profiles.web.allowed_users": "Erlaubte HA-Benutzer",
    "profiles.web.allowed_users_hint": "Lasse alle abgewählt, um allen Home Assistant-Benutzern Zugriff zu geben. Ausgewählte Benutzer beschränken dieses Profil auf genau diese Benutzer.",
    "profiles.web.no_users": "Keine Home Assistant-Benutzer gefunden.",
    "profiles.web.admin_tag": "Admin",
    "profiles.web.unknown_user": "unbekannter Benutzer",
    "profiles.web.enforce_scope": "Entitäts-Scope serverseitig erzwingen",
    "profiles.web.enforce_scope_hint": "Beschränkt den Schwirl-Proxy bei angemeldeten HA-Sitzungen auf die in diesem Profil konfigurierten Entitäten. Für echte Raum-Isolation ohne Home Assistant-Login auf dem Display nutze unten das Kiosk-Pairing.",
    "profiles.web.pin_heading": "Profil-PIN-Überschreibung",
    "profiles.web.pin_configured": "Profil-PIN gesetzt",
    "profiles.web.pin_inherits": "Nutzt globale PIN",
    "profiles.web.pin_placeholder": "4–12 Zeichen",
    "profiles.web.kiosk_url_label": "Web-Kiosk-PWA-URL",
    "profiles.web.btn_copy_url": "Kiosk-URL kopieren",
    "profiles.web.btn_open_preview": "Vorschau öffnen",
    "profiles.kiosk.heading": "Kiosk-Displays (gekoppelt)",
    "profiles.kiosk.hint": "Kopple dedizierte Wand-Tablets oder Kiosks direkt mit diesem Profil, ohne dass ein Home Assistant-Login auf dem Display gespeichert wird.",
    "profiles.kiosk.empty": "Noch keine Kiosk-Displays mit diesem Profil gekoppelt.",
    "profiles.kiosk.last_seen": "Zuletzt gesehen: {timestamp}",
    "profiles.kiosk.never_seen": "Noch nie gesehen",
    "profiles.kiosk.btn_rename": "Umbenennen",
    "profiles.kiosk.btn_save_name": "Speichern",
    "profiles.kiosk.btn_cancel": "Abbrechen",
    "profiles.kiosk.btn_revoke": "Widerrufen",
    "profiles.kiosk.rename_placeholder": "Display-Name",
    "profiles.kiosk.pair_new_label": "Neues Display koppeln",
    "profiles.kiosk.pair_name_placeholder": "z. B. Küchen-Tablet",
    "profiles.kiosk.btn_create_code": "Pairing-Code erstellen",
    "profiles.kiosk.creating_code": "Erstelle…",
    "profiles.kiosk.code_label": "Einmaliger Pairing-Code",
    "profiles.kiosk.expires_in": "Läuft ab in {time}",
    "profiles.kiosk.expired": "Abgelaufen — erstelle einen neuen Code",
    "profiles.kiosk.btn_copy_pair_url": "Pairing-URL kopieren",
    "profiles.kiosk.btn_dismiss_code": "Schließen",
    "profiles.kiosk.error_name_required": "Bitte gib einen Display-Namen ein.",
    "profiles.kiosk.error_missing_device": "Speichere oder gib zuerst eine gültige device_id ein, bevor du ein Kiosk-Display koppelst.",

    "pages.no_profiles": "Keine Profile konfiguriert.",
    "pages.field.profile": "Panel-Profil",
    "pages.field.page": "Seite",
    "pages.field.max_columns": "Max. Spalten",
    "pages.btn.add_page": "+ Seite hinzufügen",
    "pages.btn.delete_page": "Seite löschen",
    "pages.new_page_title": "Seite {index}",
    "pages.tiles_heading": "Kacheln auf „{title}“ ({count})",
    "pages.btn.add_tile": "+ Kachel hinzufügen",
    "pages.preview_heading": "Live-Vorschau ({formFactor})",
    "pages.preview_meta": "{cols} Spalten • {count} Kacheln",

    "tile.field.label": "Beschriftung (gastfreundlich)",
    "tile.field.column_span": "Spaltenbreite",
    "tile.field.icon": "Icon-Name",
    "tile.field.entity_id": "Home Assistant Entitäts-ID",
    "tile.placeholder.entity_id": "domain.entity_id",
    "tile.media.enable_ma": "Music-Assistant-Steuerung für diese Medien-Kachel aktivieren",
    "tile.media.group_members_heading": "Multiroom-Gruppenmitglieder",
    "tile.media.no_group_members": "Keine Multiroom-Gruppenmitglieder konfiguriert.",
    "tile.media.remove_speaker_title": "Lautsprecher entfernen",
    "tile.media.placeholder_speaker": "media_player.kitchen",
    "tile.media.btn_add_speaker": "+ Lautsprecher hinzufügen",
    "tile.media.presets_heading": "Schnell-Presets ({count}/{max})",
    "tile.media.btn_add_preset": "+ Preset hinzufügen",
    "tile.media.no_presets": "Noch keine Schnell-Presets. Füge bis zu {max} One-Tap-Presets für Music Assistant hinzu.",
    "tile.media.preset_heading": "Preset #{index}",
    "tile.media.preset_default_label": "Preset {index}",
    "tile.media.btn_remove": "Entfernen",
    "tile.media.field.label": "Beschriftung",
    "tile.media.placeholder.label": "Chill Jazz",
    "tile.media.field.media_id": "Medien-ID / Name / URI",
    "tile.media.placeholder.media_id": "spotify://playlist/... oder Radiosender",
    "tile.media.field.media_type": "Medientyp",
    "tile.media.option.auto": "(Automatisch)",
    "tile.media.field.enqueue": "Wiedergabemodus",
    "tile.media.option.global_default": "(Globaler Standard)",
    "tile.media.field.icon": "Icon (optional)",
    "tile.media.field.radio_mode": "Radio-Modus",
    "tile.camera.field.stream_type": "Stream-Typ",
    "tile.camera.field.snapshot_interval": "Snapshot-Intervall (s)",
    "tile.weather.field.weather_entity": "Wetter-Entität (optional)",
    "tile.weather.field.indoor_temp": "Innentemperatur-Sensor (optional)",
    "tile.intercom.field.action": "Aktion",
    "tile.intercom.action.call": "Panel anrufen",
    "tile.intercom.action.broadcast": "Durchsage (Broadcast)",
    "tile.intercom.action.toggle_dnd": "Nicht stören umschalten",
    "tile.intercom.field.target_panel": "Ziel-Panel (für Anruf)",
    "tile.intercom.option.all_none": "(Alle / Keine)",
    "tile.calendar.field.days_ahead": "Tage im Voraus (1–60)",
    "tile.calendar.field.max_preview_events": "Max. Vorschau-Termine (1–10)",
    "tile.calendar.field.show_waste_banner": "Müllabfuhr-Banner auf Kachel anzeigen",
    "tile.calendar.sources_heading": "Kalender-Quellen ({count}/{max})",
    "tile.calendar.btn_add_source": "+ Kalender hinzufügen",
    "tile.calendar.no_sources": "Noch keine Kalender hinzugefügt. Wähle einen erkannten Home Assistant-Kalender aus oder füge manuell einen hinzu.",
    "tile.calendar.quick_add_calendars": "Erkannte Kalender per Klick hinzufügen:",
    "tile.calendar.waste_badge": "Müll",
    "tile.calendar.source_heading": "Kalender #{index}",
    "tile.calendar.btn_remove": "Entfernen",
    "tile.calendar.field.entity_id": "Kalender-Entitäts-ID",
    "tile.calendar.placeholder.entity_id": "calendar.familie",
    "tile.calendar.field.label": "Beschriftung (optional)",
    "tile.calendar.placeholder.label": "Familienkalender",
    "tile.calendar.field.color": "Farbe (#RRGGBB, optional)",
    "tile.calendar.field.kind": "Typ",
    "tile.calendar.kind.standard": "Standard",
    "tile.calendar.kind.waste": "Müllabfuhr",
    "tile.calendar.waste_sensors_heading": "Müllabfuhr-Sensoren ({count}/{max})",
    "tile.calendar.btn_add_waste_sensor": "+ Müll-Sensor hinzufügen",
    "tile.calendar.no_waste_sensors": "Noch keine Müllabfuhr-Sensoren konfiguriert.",
    "tile.calendar.quick_add_waste": "Erkannte Müll-Sensoren per Klick hinzufügen:",
    "tile.calendar.waste_sensor_heading": "Müll-Sensor #{index}",
    "tile.calendar.field.sensor_entity_id": "Sensor-Entitäts-ID",
    "tile.calendar.placeholder.sensor_entity_id": "sensor.abfall_restmuell",
    "tile.calendar.placeholder.waste_label": "Restmüll",
    "tile.calendar.field.icon": "Icon (optional)",
    "tile.calendar.placeholder.icon": "delete, recycling, compost",
    "tile.calendar.presets_label": "Tonnenfarben-Vorlagen",
    "tile.calendar.preset.restmuell": "Restmüll",
    "tile.calendar.preset.gelber_sack": "Gelber Sack",
    "tile.calendar.preset.altpapier": "Altpapier",
    "tile.calendar.preset.biomull": "Biomüll",
    "tile.calendar.preset.glas": "Glas",
    "tile.calendar.days_short": "in {days}T",
    "tile.calendar.today": "Heute",
    "tile.calendar.tomorrow": "Morgen",
    "tile.calendar.preview_meta": "{calendars} Kal. • {waste} Müll • {days}T",
    "tile.calendar.preview_empty": "Kalender oder Müll-Sensoren hinzufügen",

    "media_type.radio": "Radio",
    "media_type.playlist": "Playlist",
    "media_type.album": "Album",
    "media_type.artist": "Künstler",
    "media_type.track": "Titel",
    "media_type.podcast": "Podcast",

    "enqueue_mode.play": "Abspielen",
    "enqueue_mode.next": "Als Nächstes",
    "enqueue_mode.add": "Hinzufügen",
    "enqueue_mode.replace": "Ersetzen",

    "intercom.heading": "LAN-Audio-Intercom",
    "intercom.btn.sync_peers": "Peers aus Profilen übernehmen",
    "intercom.field.ring_timeout": "Klingel-Timeout (s)",
    "intercom.field.global_dnd": "Globale Nicht-stören-Entität",
    "intercom.placeholder.global_dnd": "input_boolean.kiosk_dnd",
    "intercom.peer.device_id": "Peer device_id",
    "intercom.peer.display_name": "Anzeigename",
    "intercom.peer.allow_broadcast": "Durchsage erlauben",
    "intercom.peer.allow_yes": "Ja",
    "intercom.peer.allow_no": "Nein (Privatraum)",
    "intercom.doorbell.heading": "Türklingel-Auto-Popup & Companion-Benachrichtigungen",
    "intercom.doorbell.event_name": "Türklingel HA-Eventname",
    "intercom.doorbell.default_camera": "Standard-Türklingelkamera",
    "intercom.doorbell.auto_dismiss": "Automatisch schließen nach (Sekunden)",
    "intercom.doorbell.btn_test": "Türklingel-Popup auf Panels testen",
    "intercom.alerts.heading": "Companion-Hintergrundbenachrichtigungen",
    "intercom.alerts.hint_html": "Löse ein Test-Event <code>schwirl_alert</code> über <code>schwirl.send_alert</code> aus, um Hintergrundbenachrichtigungen auf deinen Schwirl Companion-Geräten zu testen.",
    "intercom.alerts.btn_test": "Test-Companion-Benachrichtigung senden",
    "intercom.alerts.test_title": "Schwirl Test-Benachrichtigung",
    "intercom.alerts.test_message": "Hintergrundbenachrichtigungen funktionieren!",
    "intercom.ice.heading": "Intercom & Remote ICE-Server (STUN/TURN) ({count}/{max})",
    "intercom.ice.btn_add": "+ ICE-Server hinzufügen",
    "intercom.ice.hint": "Mit STUN/TURN-Servern funktioniert Remote-HTTPS-Intercom auch ohne VPN. Leer lassen für rein lokales LAN-WebRTC.",
    "intercom.ice.empty_hint": "Keine STUN/TURN-Server konfiguriert — WebRTC-Intercom nutzt nur lokale LAN-Verbindungen.",
    "intercom.ice.row_heading": "ICE-Server #{index}",
    "intercom.ice.btn_remove": "Entfernen",
    "intercom.ice.field.urls": "URLs (kommagetrennt: stun:, stuns:, turn:, turns:)",
    "intercom.ice.field.username": "Benutzername (optional)",
    "intercom.ice.placeholder.username": "Optionaler TURN-Benutzername",
    "intercom.ice.field.credential": "Passwort / Credential (optional)",
    "intercom.ice.placeholder.credential": "Optionales TURN-Passwort",

    "theme.ma.heading": "Music Assistant (Globale Einstellungen)",
    "theme.ma.status_one": "1 Instanz automatisch erkannt",
    "theme.ma.status_many": "{count} Instanzen erkannt — bitte eine auswählen",
    "theme.ma.status_none": "Keine Music-Assistant-Instanz erkannt",
    "theme.ma.enable": "Music-Assistant-Integration für Schwirl-Panels aktivieren",
    "theme.ma.field.instance": "Music-Assistant-Instanz",
    "theme.ma.option.auto": "Automatisch erkennen (Einzelinstanz)",
    "theme.ma.option.custom": "Benutzerdefiniert ({id})",
    "theme.ma.field.entry_id": "Config Entry ID (Überschreibung oder leer für Auto-Erkennung)",
    "theme.ma.placeholder.entry_id": "Leer lassen für automatische Erkennung (Einzelinstanz)",
    "theme.ma.field.default_enqueue": "Standard-Wiedergabemodus",
    "theme.ma.hint_html": "Bei <strong>Automatisch erkennen (Einzelinstanz)</strong> und genau einer aktiven Music-Assistant-Instanz in Home Assistant trägt Schwirl die <code>config_entry_id</code> automatisch in <code>/api/schwirl/config</code> ein, ohne deine gespeicherte Konfiguration zu verändern.",
    "theme.heading": "Adaptives Tag-/Nacht-Theme & Helligkeit",
    "theme.field.mode": "Theme-Modus",
    "theme.mode.adaptive": "Adaptiv (HA-Entität / Lux / Zeitplan)",
    "theme.mode.day": "Immer Tag (Hell)",
    "theme.mode.night": "Immer Nacht (Dunkel)",
    "theme.field.accent": "Akzentfarbe (#RRGGBB)",
    "theme.field.lux_entity": "Lux-Sensor-Entität (optional)",
    "theme.field.theme_entity": "Empfohlene Theme-Entität (optional)",
    "theme.field.brightness_entity": "Empfohlene Helligkeits-Entität (optional)",
    "theme.field.day_start_hour": "Tag-Startstunde (0–23)",
    "theme.field.night_start_hour": "Nacht-Startstunde (0–23)",
    "theme.field.day_brightness": "Tag-Helligkeit (%)",
    "theme.field.night_brightness": "Nacht-Helligkeit (%)",
    "theme.security.heading": "Web-Kiosk & Sicherheit (PIN-Sperre)",
    "theme.security.configured": "Globale PIN aktiv",
    "theme.security.not_configured": "Keine globale PIN",
    "theme.security.hint": "Schützt Einstellungen und Profilwechsel, wenn ein Web-Kiosk-Display mit ?lock=1 geöffnet wird. Wird gehasht auf dem Home Assistant-Server gespeichert (nie im Klartext übertragen).",
    "theme.security.field_pin": "Globale Kiosk-Entsperr-PIN (4–12 Zeichen, ohne Leerzeichen)",
    "theme.security.placeholder_pin": "Neue PIN eingeben (4–12 Zeichen)",
    "theme.security.btn_set_pin": "PIN setzen",
    "theme.security.btn_clear_pin": "PIN löschen",
    "theme.security.saving": "Speichert…",

    "pin.error.invalid_format": "Die PIN muss 4–12 druckbare Zeichen ohne Leerzeichen lang sein.",
    "pin.error.missing_device": "Bitte gib zuerst eine gültige device_id ein, bevor du eine Profil-PIN setzt.",

    "raw.heading": "Kanonisches Schwirl-JSON",
    "raw.btn.format_validate": "Formatieren & prüfen",
    "raw.btn.reset_defaults": "Auf Standard zurücksetzen",

    "toast.load_failed": "Schwirl-Konfiguration konnte nicht geladen werden: {error}",
    "toast.invalid_json": "Ungültige JSON-Syntax: {error}",
    "toast.validation_failed": "Validierung fehlgeschlagen — bitte behebe zuerst die Fehler.",
    "toast.saved_and_pushed": "Gespeichert und Live-Reload an alle Schwirl-Panels gesendet.",
    "toast.save_failed": "Speichern fehlgeschlagen: {error}",
    "toast.reload_pushed_one": "Reload an Panel „{deviceId}“ gesendet.",
    "toast.reload_pushed_all": "Reload an alle Schwirl-Panels gesendet.",
    "toast.reload_failed": "Reload konnte nicht gesendet werden: {error}",
    "toast.doorbell_fired": "Türklingel-Test-Event an alle Schwirl-Panels gesendet.",
    "toast.doorbell_failed": "Türklingel-Test fehlgeschlagen: {error}",
    "toast.alert_sent": "Test-Companion-Benachrichtigung über schwirl.send_alert gesendet.",
    "toast.alert_failed": "Test-Companion-Benachrichtigung fehlgeschlagen: {error}",
    "toast.reset_confirm": "Möchtest du die Schwirl-Konfiguration wirklich auf die Werkseinstellungen zurücksetzen?",
    "toast.reset_done": "Auf die Standard-Schwirl-Konfiguration zurückgesetzt.",
    "toast.reset_failed": "Zurücksetzen fehlgeschlagen: {error}",
    "toast.peers_synced": "Intercom-Peers aus den konfigurierten Profilen übernommen.",
    "toast.json_parsed": "JSON geparst & validiert.",
    "toast.json_syntax_error": "JSON-Syntaxfehler: {error}",
    "toast.pin_global_set": "Globale Kiosk-PIN aktualisiert.",
    "toast.pin_global_cleared": "Globale Kiosk-PIN gelöscht.",
    "toast.pin_profile_set": "Profil-PIN für „{deviceId}“ aktualisiert.",
    "toast.pin_profile_cleared": "Profil-PIN für „{deviceId}“ gelöscht.",
    "toast.pin_failed": "PIN konnte nicht aktualisiert werden: {error}",
    "toast.kiosk_url_copied": "Kiosk-URL in die Zwischenablage kopiert.",
    "toast.kiosk_url_copy_failed": "Kiosk-URL konnte nicht automatisch kopiert werden.",
    "toast.kiosk_code_created": "Pairing-Code für „{deviceId}“ erstellt.",
    "toast.kiosk_pair_failed": "Pairing-Code konnte nicht erstellt werden: {error}",
    "toast.kiosk_pair_url_copied": "Pairing-URL in die Zwischenablage kopiert.",
    "toast.kiosk_pair_url_copy_failed": "Pairing-URL konnte nicht automatisch kopiert werden.",
    "toast.kiosk_renamed": "Kiosk-Display in „{name}“ umbenannt.",
    "toast.kiosk_rename_failed": "Kiosk-Display konnte nicht umbenannt werden: {error}",
    "toast.kiosk_revoked": "Kiosk-Display „{name}“ widerrufen.",
    "toast.kiosk_revoke_failed": "Kiosk-Display konnte nicht widerrufen werden: {error}",

    "validation.root_not_object": "Die Wurzelkonfiguration muss ein JSON-Objekt sein.",
    "validation.unsupported_schema_version": "Nicht unterstützte schema_version „{actual}“; erwartet wird {expected}.",
    "validation.int_min": "{path} muss eine ganze Zahl >= {min} sein.",
    "validation.int_range": "{path} muss eine ganze Zahl zwischen {min} und {max} sein.",
    "validation.non_empty_string_optional": "{path} muss ein nicht leerer Text sein, wenn angegeben.",
    "validation.default_profile_not_found": "default_profile „{value}“ entspricht keinem konfigurierten Profil.",
    "validation.invalid_entity_id": "{path}: ungültige Home Assistant Entitäts-ID „{value}“.",
    "validation.required_entity_id": "{path}: gültige Entitäts-ID erforderlich, erhalten: „{value}“.",
    "validation.must_be_object": "{path} muss ein Objekt sein.",
    "validation.invalid_enum": "{path} muss einer der Werte [{allowed}] sein, erhalten: „{value}“.",
    "validation.invalid_hex_color": "{path} muss dem Format #RRGGBB entsprechen, erhalten: „{value}“.",
    "validation.must_be_list": "{path} muss eine Liste sein.",
    "validation.must_be_non_empty_list": "{path} muss eine nicht leere Liste sein.",
    "validation.must_be_non_empty_string": "{path} muss ein nicht leerer Text sein.",
    "validation.tile_label_required": "{path} muss eine nicht leere Klartext-Beschriftung sein.",
    "validation.duplicate_value": "{path} „{value}“ ist doppelt vorhanden.",
    "validation.duplicate_page_id": "{path} „{value}“ ist im Profil „{profile_id}“ doppelt vorhanden.",
    "validation.duplicate_tile_id": "{path} „{value}“ ist auf dieser Seite doppelt vorhanden.",
    "validation.max_items_exceeded": "{path} darf höchstens {max} Einträge enthalten (aktuell {actual}).",
    "validation.invalid_ice_url": "{path} „{value}“ muss mit stun:, stuns:, turn: oder turns: beginnen, gefolgt von einem gültigen Host.",
    "validation.must_be_string_or_null": "{path} muss ein Text oder null sein.",
    "validation.must_be_string": "{path} muss ein Text sein.",
    "validation.must_be_boolean": "{path} muss ein Wahrheitswert (true/false) sein.",
    "validation.default_page_not_found": "{path} „{value}“ existiert nicht in den Seiten.",
    "validation.climate_temp_range_invalid": "{path}: min_temp_c muss kleiner als max_temp_c sein.",
    "validation.intercom_target_required": "{path} ist erforderlich, wenn die Aktion „call“ gewählt ist.",
    "validation.group_members_not_list": "{path} muss eine Liste von media_player-Entitäts-IDs sein.",
    "validation.invalid_media_player_entity": "{path}: gültige media_player.*-Entitäts-ID erwartet, erhalten: „{value}“.",
    "validation.invalid_calendar_entity": "{path}: gültige calendar.*-Entitäts-ID erwartet, erhalten: „{value}“.",
    "validation.invalid_sensor_entity": "{path}: gültige sensor.*-Entitäts-ID erwartet, erhalten: „{value}“.",
    "validation.entity_not_found": "Entität „{entity_id}“ wurde in den Home Assistant-Zuständen nicht gefunden.",
    "validation.compact_tiles_exceeded": "Profil „{device_id}“, Seite „{page_id}“ hat {count} Kacheln; kompakte 4–6\"-Panels funktionieren am besten mit <= {max} großen Kacheln.",
    "validation.expanded_tiles_exceeded": "Profil „{device_id}“, Seite „{page_id}“ hat {count} Kacheln; für schnelle Übersicht empfehlen sich <= {max} Kacheln pro Seite."
  }
};

/**
 * Normalize a raw language tag (e.g. "de-DE", "de", "en-US") to "de" or "en".
 * @param {string|null|undefined} rawLang
 * @returns {"en"|"de"}
 */
export function normalizeLanguage(rawLang) {
  if (typeof rawLang === "string") {
    const lower = rawLang.trim().toLowerCase();
    if (lower === "de" || lower.startsWith("de-") || lower.startsWith("de_")) {
      return "de";
    }
  }
  return "en";
}

/**
 * Detect preferred language from Home Assistant's `hass` object.
 * @param {object|null|undefined} hass
 * @returns {"en"|"de"}
 */
export function detectHassLanguage(hass) {
  const raw = hass?.language || hass?.locale?.language || "";
  return normalizeLanguage(raw);
}

/**
 * Read stored panel language preference ("auto", "en", or "de") from localStorage.
 * @returns {"auto"|"en"|"de"}
 */
export function getStoredLanguagePreference() {
  try {
    const raw = window?.localStorage?.getItem(LANGUAGE_STORAGE_KEY);
    if (raw === "en" || raw === "de" || raw === "auto") {
      return raw;
    }
  } catch (_err) {
    // Ignore restricted storage contexts (e.g. sandboxed iframes).
  }
  return "auto";
}

/**
 * Persist panel language preference ("auto", "en", or "de") to localStorage.
 * @param {"auto"|"en"|"de"} pref
 */
export function setStoredLanguagePreference(pref) {
  const safePref = pref === "en" || pref === "de" ? pref : "auto";
  try {
    window?.localStorage?.setItem(LANGUAGE_STORAGE_KEY, safePref);
  } catch (_err) {
    // Ignore restricted storage contexts.
  }
}

/**
 * Resolve active display language ("en" or "de") from stored override + Home Assistant language.
 * @param {object|null|undefined} hass
 * @param {"auto"|"en"|"de"} [preference]
 * @returns {"en"|"de"}
 */
export function resolveLanguage(hass, preference = getStoredLanguagePreference()) {
  if (preference === "en" || preference === "de") {
    return preference;
  }
  return detectHassLanguage(hass);
}

/**
 * Interpolate `{key}` placeholders in a translation template string.
 * @param {string} template
 * @param {Record<string, unknown>|null|undefined} params
 * @returns {string}
 */
export function interpolate(template, params = null) {
  if (!params || typeof template !== "string") {
    return String(template ?? "");
  }
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key) => {
    if (Object.prototype.hasOwnProperty.call(params, key) && params[key] !== undefined) {
      return String(params[key]);
    }
    return match;
  });
}

/**
 * Translate a UI dictionary key into the requested language with optional `{key}` interpolation.
 * @param {string} key
 * @param {"en"|"de"} [lang]
 * @param {Record<string, unknown>|null} [params]
 * @returns {string}
 */
export function t(key, lang = "en", params = null) {
  const resolved = lang === "de" ? "de" : "en";
  const dict = TRANSLATIONS[resolved] || TRANSLATIONS.en;
  const template = dict[key] ?? TRANSLATIONS.en[key] ?? key;
  return interpolate(template, params);
}

/**
 * Format a structured backend validation item (`{code, path, params, message}`) into EN or DE.
 * Falls back gracefully to plain string messages if no template exists.
 * @param {string|{code?: string, path?: string, params?: Record<string, unknown>, message?: string}} item
 * @param {"en"|"de"} [lang]
 * @returns {string}
 */
export function formatValidationItem(item, lang = "en") {
  if (typeof item === "string") {
    return item;
  }
  if (!item || typeof item !== "object") {
    return "";
  }
  const resolved = lang === "de" ? "de" : "en";
  const code = typeof item.code === "string" ? item.code : "";
  const key = code ? `validation.${code}` : "";
  const dict = TRANSLATIONS[resolved] || TRANSLATIONS.en;
  const template = key ? (dict[key] ?? TRANSLATIONS.en[key]) : null;
  if (template) {
    const params = {
      path: item.path ?? "",
      ...(item.params && typeof item.params === "object" ? item.params : {}),
    };
    return interpolate(template, params);
  }
  return String(item.message ?? code);
}
