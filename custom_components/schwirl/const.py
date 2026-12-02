"""Constants for the Schwirl Home Assistant integration."""

from __future__ import annotations

import re

DOMAIN = "schwirl"
NAME = "Schwirl"
VERSION = "0.7.0"
INTEGRATION_VERSION = VERSION

STORAGE_KEY = f"{DOMAIN}.config"
STORAGE_VERSION = 1
SCHEMA_VERSION = 1

KIOSK_DEVICES_STORAGE_KEY = f"{DOMAIN}.kiosk_devices"
KIOSK_DEVICES_STORAGE_VERSION = 1

API_CONFIG_PATH = "/api/schwirl/config"
API_KIOSK_PAIR_PATH = "/api/schwirl/kiosk/pair"
API_KIOSK_WS_PATH = "/api/schwirl/kiosk/ws"
KIOSK_SYSTEM_USER_NAME = "Schwirl Kiosk"

# Kiosk pairing & isolated WebSocket session constants
KIOSK_PAIRING_TTL_SECONDS = 600
KIOSK_PAIRING_MAX_PENDING = 5
KIOSK_PAIRING_CODE_LENGTH = 8
KIOSK_PAIRING_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
KIOSK_WS_AUTH_TIMEOUT_SECONDS = 10
KIOSK_WS_MAX_MSG_SIZE = 65536
KIOSK_WS_RATE_LIMIT_PER_SEC = 20
KIOSK_TOUCH_THROTTLE_SECONDS = 600
KIOSK_PAIR_FAIL_MAX_ATTEMPTS = 10
KIOSK_PAIR_FAIL_WINDOW_SECONDS = 300
STATIC_FRONTEND_URL = "/schwirl_panel"
PANEL_URL_PATH = "schwirl"
PANEL_WEBCOMPONENT = "schwirl-config-panel"
PANEL_ICON = "mdi:bird"
DASHBOARD_PANEL_URL_PATH = "schwirl-dashboard"
DASHBOARD_PANEL_WEBCOMPONENT = "schwirl-dashboard-panel"
DASHBOARD_PANEL_TITLE = "Schwirl Dashboard"
DASHBOARD_PANEL_ICON = "mdi:view-dashboard-variant"

# Home Assistant Event Bus names shared with the Schwirl Android wall panels
EVENT_CONFIG_UPDATED = "schwirl_config_updated"
EVENT_PANEL_HEARTBEAT = "schwirl_panel_heartbeat"
EVENT_INTERCOM_SIGNAL = "kiosk_intercom_signal"
EVENT_DOORBELL_RING = "kiosk_doorbell_ring"
EVENT_ALERT = "schwirl_alert"

# Options Flow keys
CONF_SHOW_SIDEBAR_PANEL = "show_sidebar_panel"
CONF_SHOW_DASHBOARD_PANEL = "show_dashboard_panel"
CONF_OFFLINE_TIMEOUT_SECONDS = "offline_timeout_seconds"

DEFAULT_SHOW_SIDEBAR_PANEL = True
DEFAULT_SHOW_DASHBOARD_PANEL = True
DEFAULT_OFFLINE_TIMEOUT_SECONDS = 90
MIN_OFFLINE_TIMEOUT_SECONDS = 30
MAX_OFFLINE_TIMEOUT_SECONDS = 600

# Web Kiosk PIN security & rate limiting
PBKDF2_ITERATIONS = 200_000
PIN_MIN_LENGTH = 4
PIN_MAX_LENGTH = 12
PIN_MAX_ATTEMPTS = 5
PIN_LOCKOUT_SECONDS = 60

# Validation constants mirrored 1:1 with Android ConfigValidator.kt
ENTITY_ID_REGEX = re.compile(r"^[a-z0-9_]+\.[a-z0-9_]+$")
HEX_COLOR_REGEX = re.compile(r"^#[0-9A-Fa-f]{6}$")
SLUG_SANITIZE_REGEX = re.compile(r"[^a-z0-9_]+")

VALID_THEME_MODES = frozenset({"adaptive", "day", "night"})
VALID_FORM_FACTORS = frozenset({"compact", "medium", "expanded"})
VALID_IDLE_STRATEGIES = frozenset({"screen_off", "backlight_zero"})
VALID_STREAM_TYPES = frozenset({"hls", "rtsp", "mjpeg"})
VALID_INTERCOM_ACTIONS = frozenset({"call", "broadcast", "toggle_dnd"})
VALID_ICE_URL_PREFIXES = ("stun:", "stuns:", "turn:", "turns:")
MAX_INTERCOM_ICE_SERVERS = 8
VALID_ALERT_CATEGORIES = frozenset({"doorbell", "intercom", "alert"})
VALID_ALERT_PRIORITIES = frozenset({"normal", "high"})
VALID_MUSIC_MEDIA_TYPES = frozenset({"track", "album", "artist", "playlist", "radio", "podcast"})
VALID_MUSIC_ENQUEUE_MODES = frozenset({"play", "next", "add", "replace"})
MAX_MEDIA_QUICK_PRESETS = 12
MUSIC_ASSISTANT_DOMAIN = "music_assistant"
VALID_CALENDAR_KINDS = frozenset({"standard", "waste"})
MAX_CALENDAR_SOURCES = 16
MAX_WASTE_SENSORS = 16
MIN_CALENDAR_DAYS_AHEAD = 1
MAX_CALENDAR_DAYS_AHEAD = 60
MIN_CALENDAR_PREVIEW_EVENTS = 1
MAX_CALENDAR_PREVIEW_EVENTS = 10
VALID_TILE_TYPES = frozenset(
    {
        "light",
        "climate",
        "switch",
        "scene",
        "media",
        "camera",
        "weather_clock",
        "intercom_shortcut",
        "calendar",
    }
)

# Ergonomic wall-panel warning thresholds (ADR-008)
MAX_RECOMMENDED_COMPACT_TILES = 4
MAX_RECOMMENDED_EXPANDED_TILES = 8


def normalize_device_slug(device_id: str) -> str:
    """Normalize a Schwirl panel device_id into a Home Assistant entity slug."""
    normalized = SLUG_SANITIZE_REGEX.sub("_", device_id.strip().lower()).strip("_")
    return normalized or "panel"


def presence_entity_id_for_device(device_id: str) -> str:
    """Return the canonical Home Assistant binary_sensor entity_id for a panel."""
    return f"binary_sensor.{DOMAIN}_{normalize_device_slug(device_id)}_online"
