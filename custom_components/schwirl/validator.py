"""Strict configuration schema validator mirroring Schwirl Android ConfigValidator.kt."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from .const import (
    ENTITY_ID_REGEX,
    HEX_COLOR_REGEX,
    MAX_CALENDAR_DAYS_AHEAD,
    MAX_CALENDAR_PREVIEW_EVENTS,
    MAX_CALENDAR_SOURCES,
    MAX_INTERCOM_ICE_SERVERS,
    MAX_MEDIA_QUICK_PRESETS,
    MAX_RECOMMENDED_COMPACT_TILES,
    MAX_RECOMMENDED_EXPANDED_TILES,
    MAX_WASTE_SENSORS,
    MIN_CALENDAR_DAYS_AHEAD,
    MIN_CALENDAR_PREVIEW_EVENTS,
    SCHEMA_VERSION,
    VALID_CALENDAR_KINDS,
    VALID_FORM_FACTORS,
    VALID_ICE_URL_PREFIXES,
    VALID_IDLE_STRATEGIES,
    VALID_INTERCOM_ACTIONS,
    VALID_MUSIC_ENQUEUE_MODES,
    VALID_MUSIC_MEDIA_TYPES,
    VALID_STREAM_TYPES,
    VALID_THEME_MODES,
    VALID_TILE_TYPES,
)

# Canonical stable validation codes mirrored in frontend/i18n.js (`validation.<code>`)
VALIDATION_ERROR_CODES = frozenset(
    {
        "root_not_object",
        "unsupported_schema_version",
        "int_min",
        "int_range",
        "non_empty_string_optional",
        "default_profile_not_found",
        "invalid_entity_id",
        "required_entity_id",
        "must_be_object",
        "invalid_enum",
        "invalid_hex_color",
        "must_be_list",
        "must_be_non_empty_list",
        "must_be_non_empty_string",
        "tile_label_required",
        "duplicate_value",
        "duplicate_page_id",
        "duplicate_tile_id",
        "max_items_exceeded",
        "invalid_ice_url",
        "must_be_string_or_null",
        "must_be_string",
        "must_be_boolean",
        "default_page_not_found",
        "climate_temp_range_invalid",
        "intercom_target_required",
        "group_members_not_list",
        "invalid_media_player_entity",
        "invalid_calendar_entity",
        "invalid_sensor_entity",
    }
)

VALIDATION_WARNING_CODES = frozenset(
    {
        "entity_not_found",
        "compact_tiles_exceeded",
        "expanded_tiles_exceeded",
    }
)

VALIDATION_CODES = VALIDATION_ERROR_CODES | VALIDATION_WARNING_CODES


@dataclass(frozen=True, slots=True)
class ValidationReport:
    """Structured validation result returned to WebSocket callers and storage."""

    is_valid: bool
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    error_items: list[dict[str, Any]] = field(default_factory=list)
    warning_items: list[dict[str, Any]] = field(default_factory=list)

    def as_dict(self) -> dict[str, Any]:
        """Serialize report for JSON/WebSocket responses."""
        return {
            "is_valid": self.is_valid,
            "errors": list(self.errors),
            "warnings": list(self.warnings),
            "error_items": [dict(item) for item in self.error_items],
            "warning_items": [dict(item) for item in self.warning_items],
        }


class _ValidationCollector:
    """Collects backwards-compatible string messages alongside structured i18n items."""

    def __init__(self) -> None:
        self.errors: list[str] = []
        self.warnings: list[str] = []
        self.error_items: list[dict[str, Any]] = []
        self.warning_items: list[dict[str, Any]] = []

    def add_error(
        self,
        code: str,
        path: str,
        message: str,
        params: dict[str, Any] | None = None,
    ) -> None:
        self.errors.append(message)
        self.error_items.append(
            {
                "code": code,
                "path": path,
                "params": dict(params) if params else {},
                "message": message,
            }
        )

    def add_warning(
        self,
        code: str,
        path: str,
        message: str,
        params: dict[str, Any] | None = None,
    ) -> None:
        self.warnings.append(message)
        self.warning_items.append(
            {
                "code": code,
                "path": path,
                "params": dict(params) if params else {},
                "message": message,
            }
        )

    def build_report(self) -> ValidationReport:
        return ValidationReport(
            is_valid=len(self.errors) == 0,
            errors=self.errors,
            warnings=self.warnings,
            error_items=self.error_items,
            warning_items=self.warning_items,
        )


def is_valid_entity_id(entity_id: Any) -> bool:
    """Return True when value matches Home Assistant's `domain.object_id` pattern."""
    return isinstance(entity_id, str) and bool(ENTITY_ID_REGEX.match(entity_id.strip()))


def is_valid_ice_server_url(raw_url: Any) -> bool:
    """Return True when value starts with stun/stuns/turn/turns and has a valid host remainder."""
    if not isinstance(raw_url, str):
        return False
    trimmed = raw_url.strip()
    lower = trimmed.lower()
    matched_prefix = next((p for p in VALID_ICE_URL_PREFIXES if lower.startswith(p)), None)
    if matched_prefix is None:
        return False
    remainder = trimmed[len(matched_prefix) :].strip()
    return bool(remainder) and not any(ch.isspace() for ch in remainder)


def validate_config(
    config: Any,
    known_entity_ids: set[str] | None = None,
) -> ValidationReport:
    """Validate a Schwirl dashboard configuration dictionary strictly.

    Args:
        config: Candidate JSON dictionary matching Schwirl schema v1.
        known_entity_ids: Optional set of entity IDs currently present in Home Assistant;
            missing entities produce non-blocking warnings so users catch typos immediately.
    """
    collector = _ValidationCollector()

    if not isinstance(config, dict):
        collector.add_error(
            code="root_not_object",
            path="",
            message="Root configuration must be a JSON object.",
        )
        return collector.build_report()

    schema_version = config.get("schema_version")
    if schema_version != SCHEMA_VERSION:
        collector.add_error(
            code="unsupported_schema_version",
            path="schema_version",
            params={"actual": schema_version, "expected": SCHEMA_VERSION},
            message=f"Unsupported schema_version '{schema_version}'; expected {SCHEMA_VERSION}.",
        )

    poll_interval = config.get("poll_interval_seconds", 300)
    if not isinstance(poll_interval, int) or isinstance(poll_interval, bool) or poll_interval < 10:
        collector.add_error(
            code="int_min",
            path="poll_interval_seconds",
            params={"min": 10},
            message="poll_interval_seconds must be an integer >= 10.",
        )

    referenced_entities: set[str] = set()

    _validate_theme(config.get("theme"), collector, referenced_entities)
    _validate_intercom(config.get("intercom"), collector, referenced_entities)
    _validate_doorbell(config.get("doorbell"), collector, referenced_entities)
    _validate_music_assistant(config.get("music_assistant"), collector)
    profile_ids = _validate_profiles(
        config.get("profiles"),
        collector,
        referenced_entities,
    )

    default_profile = config.get("default_profile")
    if default_profile is not None:
        if not isinstance(default_profile, str) or not default_profile.strip():
            collector.add_error(
                code="non_empty_string_optional",
                path="default_profile",
                message="default_profile must be a non-empty string when provided.",
            )
        elif profile_ids and default_profile not in profile_ids:
            collector.add_error(
                code="default_profile_not_found",
                path="default_profile",
                params={"value": default_profile},
                message=f"default_profile '{default_profile}' does not match any configured profile.",
            )

    if known_entity_ids is not None:
        for entity_id in sorted(referenced_entities):
            if entity_id not in known_entity_ids:
                collector.add_warning(
                    code="entity_not_found",
                    path=entity_id,
                    params={"entity_id": entity_id},
                    message=f"Entity '{entity_id}' was not found in Home Assistant states.",
                )

    return collector.build_report()


def _check_optional_entity(
    value: Any,
    field_path: str,
    collector: _ValidationCollector,
    referenced: set[str],
) -> None:
    if value is None or value == "":
        return
    if not is_valid_entity_id(value):
        collector.add_error(
            code="invalid_entity_id",
            path=field_path,
            params={"value": value},
            message=f"{field_path}: invalid Home Assistant entity_id '{value}'.",
        )
    else:
        referenced.add(value.strip())


def _check_required_entity(
    value: Any,
    field_path: str,
    collector: _ValidationCollector,
    referenced: set[str],
) -> None:
    if not is_valid_entity_id(value):
        collector.add_error(
            code="required_entity_id",
            path=field_path,
            params={"value": value},
            message=f"{field_path}: required valid entity_id, got '{value}'.",
        )
    else:
        referenced.add(value.strip())


def _validate_theme(
    theme: Any,
    collector: _ValidationCollector,
    referenced: set[str],
) -> None:
    if theme is None:
        return
    if not isinstance(theme, dict):
        collector.add_error(
            code="must_be_object",
            path="theme",
            message="theme must be an object.",
        )
        return

    mode = theme.get("mode", "adaptive")
    if mode not in VALID_THEME_MODES:
        allowed = sorted(VALID_THEME_MODES)
        collector.add_error(
            code="invalid_enum",
            path="theme.mode",
            params={"allowed": ", ".join(allowed), "value": mode},
            message=f"theme.mode must be one of {allowed}, got '{mode}'.",
        )

    _check_optional_entity(
        theme.get("theme_entity_id"), "theme.theme_entity_id", collector, referenced
    )
    _check_optional_entity(
        theme.get("brightness_entity_id"), "theme.brightness_entity_id", collector, referenced
    )
    _check_optional_entity(
        theme.get("lux_sensor_entity_id"), "theme.lux_sensor_entity_id", collector, referenced
    )

    for hour_key in ("day_start_hour", "night_start_hour"):
        hour = theme.get(hour_key)
        if hour is not None and (
            not isinstance(hour, int) or isinstance(hour, bool) or not 0 <= hour <= 23
        ):
            collector.add_error(
                code="int_range",
                path=f"theme.{hour_key}",
                params={"min": 0, "max": 23},
                message=f"theme.{hour_key} must be an integer between 0 and 23.",
            )

    for bright_key in ("day_brightness_percent", "night_brightness_percent"):
        pct = theme.get(bright_key)
        if pct is not None and (
            not isinstance(pct, int) or isinstance(pct, bool) or not 0 <= pct <= 100
        ):
            collector.add_error(
                code="int_range",
                path=f"theme.{bright_key}",
                params={"min": 0, "max": 100},
                message=f"theme.{bright_key} must be an integer between 0 and 100.",
            )

    accent = theme.get("accent_seed_hex")
    if accent is not None and accent != "":
        if not isinstance(accent, str) or not HEX_COLOR_REGEX.match(accent):
            collector.add_error(
                code="invalid_hex_color",
                path="theme.accent_seed_hex",
                params={"value": accent},
                message=f"theme.accent_seed_hex must match #RRGGBB, got '{accent}'.",
            )


def _validate_intercom(
    intercom: Any,
    collector: _ValidationCollector,
    referenced: set[str],
) -> None:
    if intercom is None:
        return
    if not isinstance(intercom, dict):
        collector.add_error(
            code="must_be_object",
            path="intercom",
            message="intercom must be an object.",
        )
        return

    ring_timeout = intercom.get("ring_timeout_seconds", 20)
    if (
        not isinstance(ring_timeout, int)
        or isinstance(ring_timeout, bool)
        or not 5 <= ring_timeout <= 120
    ):
        collector.add_error(
            code="int_range",
            path="intercom.ring_timeout_seconds",
            params={"min": 5, "max": 120},
            message="intercom.ring_timeout_seconds must be an integer between 5 and 120.",
        )

    _check_optional_entity(
        intercom.get("global_dnd_entity_id"),
        "intercom.global_dnd_entity_id",
        collector,
        referenced,
    )

    peers = intercom.get("peers", [])
    if not isinstance(peers, list):
        collector.add_error(
            code="must_be_list",
            path="intercom.peers",
            message="intercom.peers must be a list.",
        )
    else:
        seen_peer_ids: set[str] = set()
        for idx, peer in enumerate(peers):
            prefix = f"intercom.peers[{idx}]"
            if not isinstance(peer, dict):
                collector.add_error(
                    code="must_be_object",
                    path=prefix,
                    message=f"{prefix} must be an object.",
                )
                continue
            dev_id = peer.get("device_id")
            if not isinstance(dev_id, str) or not dev_id.strip():
                collector.add_error(
                    code="must_be_non_empty_string",
                    path=f"{prefix}.device_id",
                    message=f"{prefix}.device_id must be a non-empty string.",
                )
            elif dev_id in seen_peer_ids:
                collector.add_error(
                    code="duplicate_value",
                    path=f"{prefix}.device_id",
                    params={"value": dev_id},
                    message=f"{prefix}.device_id '{dev_id}' is duplicated.",
                )
            else:
                seen_peer_ids.add(dev_id)

            display_name = peer.get("display_name")
            if not isinstance(display_name, str) or not display_name.strip():
                collector.add_error(
                    code="must_be_non_empty_string",
                    path=f"{prefix}.display_name",
                    message=f"{prefix}.display_name must be a non-empty string.",
                )

            _check_optional_entity(
                peer.get("dnd_entity_id"), f"{prefix}.dnd_entity_id", collector, referenced
            )

    _validate_intercom_ice_servers(intercom.get("ice_servers"), collector)


def _validate_intercom_ice_servers(
    ice_servers: Any,
    collector: _ValidationCollector,
) -> None:
    if ice_servers is None:
        return
    if not isinstance(ice_servers, list):
        collector.add_error(
            code="must_be_list",
            path="intercom.ice_servers",
            message="intercom.ice_servers must be a list.",
        )
        return

    if len(ice_servers) > MAX_INTERCOM_ICE_SERVERS:
        collector.add_error(
            code="max_items_exceeded",
            path="intercom.ice_servers",
            params={"max": MAX_INTERCOM_ICE_SERVERS, "actual": len(ice_servers)},
            message=(
                f"intercom.ice_servers must contain at most {MAX_INTERCOM_ICE_SERVERS} entries "
                f"(got {len(ice_servers)})."
            ),
        )

    for idx, server in enumerate(ice_servers):
        prefix = f"intercom.ice_servers[{idx}]"
        if not isinstance(server, dict):
            collector.add_error(
                code="must_be_object",
                path=prefix,
                message=f"{prefix} must be an object.",
            )
            continue

        urls = server.get("urls")
        if not isinstance(urls, list) or len(urls) == 0:
            collector.add_error(
                code="must_be_non_empty_list",
                path=f"{prefix}.urls",
                message=f"{prefix}.urls must be a non-empty list.",
            )
        else:
            for url_idx, url in enumerate(urls):
                if not is_valid_ice_server_url(url):
                    collector.add_error(
                        code="invalid_ice_url",
                        path=f"{prefix}.urls[{url_idx}]",
                        params={"value": url},
                        message=(
                            f"{prefix}.urls[{url_idx}] '{url}' must start with "
                            f"stun:, stuns:, turn:, or turns: followed by a valid host."
                        ),
                    )

        username = server.get("username")
        if username is not None and not isinstance(username, str):
            collector.add_error(
                code="must_be_string_or_null",
                path=f"{prefix}.username",
                message=f"{prefix}.username must be a string or null.",
            )

        credential = server.get("credential")
        if credential is not None and not isinstance(credential, str):
            collector.add_error(
                code="must_be_string_or_null",
                path=f"{prefix}.credential",
                message=f"{prefix}.credential must be a string or null.",
            )


def _validate_doorbell(
    doorbell: Any,
    collector: _ValidationCollector,
    referenced: set[str],
) -> None:
    if doorbell is None:
        return
    if not isinstance(doorbell, dict):
        collector.add_error(
            code="must_be_object",
            path="doorbell",
            message="doorbell must be an object.",
        )
        return

    event_name = doorbell.get("event_name", "kiosk_doorbell_ring")
    if not isinstance(event_name, str) or not event_name.strip():
        collector.add_error(
            code="must_be_non_empty_string",
            path="doorbell.event_name",
            message="doorbell.event_name must be a non-empty string.",
        )

    _check_optional_entity(
        doorbell.get("default_camera_entity_id"),
        "doorbell.default_camera_entity_id",
        collector,
        referenced,
    )

    auto_dismiss = doorbell.get("auto_dismiss_seconds", 60)
    if (
        not isinstance(auto_dismiss, int)
        or isinstance(auto_dismiss, bool)
        or auto_dismiss < 0
    ):
        collector.add_error(
            code="int_min",
            path="doorbell.auto_dismiss_seconds",
            params={"min": 0},
            message="doorbell.auto_dismiss_seconds must be an integer >= 0.",
        )


def _validate_music_assistant(
    music_assistant: Any,
    collector: _ValidationCollector,
) -> None:
    if music_assistant is None:
        return
    if not isinstance(music_assistant, dict):
        collector.add_error(
            code="must_be_object",
            path="music_assistant",
            message="music_assistant must be an object.",
        )
        return

    enabled = music_assistant.get("enabled", True)
    if not isinstance(enabled, bool):
        collector.add_error(
            code="must_be_boolean",
            path="music_assistant.enabled",
            message="music_assistant.enabled must be a boolean.",
        )

    config_entry_id = music_assistant.get("config_entry_id")
    if config_entry_id is not None and not isinstance(config_entry_id, str):
        collector.add_error(
            code="must_be_string_or_null",
            path="music_assistant.config_entry_id",
            message="music_assistant.config_entry_id must be a string or null.",
        )

    default_enqueue = music_assistant.get("default_enqueue", "play")
    if not isinstance(default_enqueue, str) or default_enqueue not in VALID_MUSIC_ENQUEUE_MODES:
        allowed = sorted(VALID_MUSIC_ENQUEUE_MODES)
        collector.add_error(
            code="invalid_enum",
            path="music_assistant.default_enqueue",
            params={"allowed": ", ".join(allowed), "value": default_enqueue},
            message=(
                f"music_assistant.default_enqueue must be one of {allowed}, "
                f"got '{default_enqueue}'."
            ),
        )


def _validate_profiles(
    profiles: Any,
    collector: _ValidationCollector,
    referenced: set[str],
) -> set[str]:
    if not isinstance(profiles, list) or len(profiles) == 0:
        collector.add_error(
            code="must_be_non_empty_list",
            path="profiles",
            message="profiles must be a non-empty list.",
        )
        return set()

    seen_device_ids: set[str] = set()
    for p_idx, profile in enumerate(profiles):
        prefix = f"profiles[{p_idx}]"
        if not isinstance(profile, dict):
            collector.add_error(
                code="must_be_object",
                path=prefix,
                message=f"{prefix} must be an object.",
            )
            continue

        device_id = profile.get("device_id")
        if not isinstance(device_id, str) or not device_id.strip():
            collector.add_error(
                code="must_be_non_empty_string",
                path=f"{prefix}.device_id",
                message=f"{prefix}.device_id must be a non-empty string.",
            )
        elif device_id in seen_device_ids:
            collector.add_error(
                code="duplicate_value",
                path=f"{prefix}.device_id",
                params={"value": device_id},
                message=f"{prefix}.device_id '{device_id}' is duplicated.",
            )
        else:
            seen_device_ids.add(device_id)

        display_name = profile.get("display_name")
        if not isinstance(display_name, str) or not display_name.strip():
            collector.add_error(
                code="must_be_non_empty_string",
                path=f"{prefix}.display_name",
                message=f"{prefix}.display_name must be a non-empty string.",
            )

        form_factor = profile.get("form_factor", "expanded")
        if form_factor not in VALID_FORM_FACTORS:
            allowed = sorted(VALID_FORM_FACTORS)
            collector.add_error(
                code="invalid_enum",
                path=f"{prefix}.form_factor",
                params={"allowed": ", ".join(allowed), "value": form_factor},
                message=f"{prefix}.form_factor must be one of {allowed}, got '{form_factor}'.",
            )

        idle_strategy = profile.get("idle_strategy", "backlight_zero")
        if idle_strategy not in VALID_IDLE_STRATEGIES:
            allowed = sorted(VALID_IDLE_STRATEGIES)
            collector.add_error(
                code="invalid_enum",
                path=f"{prefix}.idle_strategy",
                params={"allowed": ", ".join(allowed), "value": idle_strategy},
                message=f"{prefix}.idle_strategy must be one of {allowed}, got '{idle_strategy}'.",
            )

        idle_timeout = profile.get("idle_timeout_seconds", 120)
        if not isinstance(idle_timeout, int) or isinstance(idle_timeout, bool) or idle_timeout < 10:
            collector.add_error(
                code="int_min",
                path=f"{prefix}.idle_timeout_seconds",
                params={"min": 10},
                message=f"{prefix}.idle_timeout_seconds must be an integer >= 10.",
            )

        cleaning_seconds = profile.get("cleaning_mode_seconds", 30)
        if (
            not isinstance(cleaning_seconds, int)
            or isinstance(cleaning_seconds, bool)
            or not 5 <= cleaning_seconds <= 300
        ):
            collector.add_error(
                code="int_range",
                path=f"{prefix}.cleaning_mode_seconds",
                params={"min": 5, "max": 300},
                message=f"{prefix}.cleaning_mode_seconds must be an integer between 5 and 300.",
            )

        _check_optional_entity(
            profile.get("dnd_entity_id"), f"{prefix}.dnd_entity_id", collector, referenced
        )

        if "allowed_ha_users" in profile and profile["allowed_ha_users"] is not None:
            allowed_users = profile["allowed_ha_users"]
            if not isinstance(allowed_users, list):
                collector.add_error(
                    code="must_be_list",
                    path=f"{prefix}.allowed_ha_users",
                    message=f"{prefix}.allowed_ha_users must be a list.",
                )
            else:
                for u_idx, user_val in enumerate(allowed_users):
                    if not isinstance(user_val, str) or not user_val.strip():
                        collector.add_error(
                            code="must_be_non_empty_string",
                            path=f"{prefix}.allowed_ha_users[{u_idx}]",
                            message=f"{prefix}.allowed_ha_users[{u_idx}] must be a non-empty string.",
                        )

        if "enforce_entity_scope" in profile and profile["enforce_entity_scope"] is not None:
            if not isinstance(profile["enforce_entity_scope"], bool):
                collector.add_error(
                    code="must_be_boolean",
                    path=f"{prefix}.enforce_entity_scope",
                    message=f"{prefix}.enforce_entity_scope must be a boolean.",
                )

        pages = profile.get("pages")
        if not isinstance(pages, list) or len(pages) == 0:
            collector.add_error(
                code="must_be_non_empty_list",
                path=f"{prefix}.pages",
                message=f"{prefix}.pages must be a non-empty list.",
            )
            continue

        seen_page_ids: set[str] = set()
        for pg_idx, page in enumerate(pages):
            pg_prefix = f"{prefix}.pages[{pg_idx}]"
            if not isinstance(page, dict):
                collector.add_error(
                    code="must_be_object",
                    path=pg_prefix,
                    message=f"{pg_prefix} must be an object.",
                )
                continue

            page_id = page.get("id")
            if not isinstance(page_id, str) or not page_id.strip():
                collector.add_error(
                    code="must_be_non_empty_string",
                    path=f"{pg_prefix}.id",
                    message=f"{pg_prefix}.id must be a non-empty string.",
                )
            elif page_id in seen_page_ids:
                collector.add_error(
                    code="duplicate_page_id",
                    path=f"{pg_prefix}.id",
                    params={"value": page_id, "profile_id": device_id},
                    message=f"{pg_prefix}.id '{page_id}' is duplicated in profile '{device_id}'.",
                )
            else:
                seen_page_ids.add(page_id)

            page_title = page.get("title")
            if not isinstance(page_title, str) or not page_title.strip():
                collector.add_error(
                    code="must_be_non_empty_string",
                    path=f"{pg_prefix}.title",
                    message=f"{pg_prefix}.title must be a non-empty string.",
                )

            max_columns = page.get("max_columns", 4)
            if (
                not isinstance(max_columns, int)
                or isinstance(max_columns, bool)
                or not 1 <= max_columns <= 4
            ):
                collector.add_error(
                    code="int_range",
                    path=f"{pg_prefix}.max_columns",
                    params={"min": 1, "max": 4},
                    message=f"{pg_prefix}.max_columns must be an integer between 1 and 4.",
                )

            tiles = page.get("tiles")
            if not isinstance(tiles, list) or len(tiles) == 0:
                collector.add_error(
                    code="must_be_non_empty_list",
                    path=f"{pg_prefix}.tiles",
                    message=f"{pg_prefix}.tiles must be a non-empty list.",
                )
                continue

            if form_factor == "compact" and len(tiles) > MAX_RECOMMENDED_COMPACT_TILES:
                collector.add_warning(
                    code="compact_tiles_exceeded",
                    path=f"{pg_prefix}.tiles",
                    params={
                        "device_id": device_id,
                        "page_id": page_id,
                        "count": len(tiles),
                        "max": MAX_RECOMMENDED_COMPACT_TILES,
                    },
                    message=(
                        f"Profile '{device_id}' page '{page_id}' has {len(tiles)} tiles; "
                        f'compact 4-6" panels work best with <= {MAX_RECOMMENDED_COMPACT_TILES} large tiles.'
                    ),
                )
            elif len(tiles) > MAX_RECOMMENDED_EXPANDED_TILES:
                collector.add_warning(
                    code="expanded_tiles_exceeded",
                    path=f"{pg_prefix}.tiles",
                    params={
                        "device_id": device_id,
                        "page_id": page_id,
                        "count": len(tiles),
                        "max": MAX_RECOMMENDED_EXPANDED_TILES,
                    },
                    message=(
                        f"Profile '{device_id}' page '{page_id}' has {len(tiles)} tiles; "
                        f"keep <= {MAX_RECOMMENDED_EXPANDED_TILES} primary tiles per page for 1-second glanceability."
                    ),
                )

            _validate_tiles(tiles, pg_prefix, collector, referenced)

        default_page_id = profile.get("default_page_id")
        if default_page_id is not None and seen_page_ids and default_page_id not in seen_page_ids:
            collector.add_error(
                code="default_page_not_found",
                path=f"{prefix}.default_page_id",
                params={"value": default_page_id},
                message=f"{prefix}.default_page_id '{default_page_id}' does not exist in pages.",
            )

    return seen_device_ids


def _validate_tiles(
    tiles: list[Any],
    page_prefix: str,
    collector: _ValidationCollector,
    referenced: set[str],
) -> None:
    seen_tile_ids: set[str] = set()
    for t_idx, tile in enumerate(tiles):
        prefix = f"{page_prefix}.tiles[{t_idx}]"
        if not isinstance(tile, dict):
            collector.add_error(
                code="must_be_object",
                path=prefix,
                message=f"{prefix} must be an object.",
            )
            continue

        tile_id = tile.get("id")
        if not isinstance(tile_id, str) or not tile_id.strip():
            collector.add_error(
                code="must_be_non_empty_string",
                path=f"{prefix}.id",
                message=f"{prefix}.id must be a non-empty string.",
            )
        elif tile_id in seen_tile_ids:
            collector.add_error(
                code="duplicate_tile_id",
                path=f"{prefix}.id",
                params={"value": tile_id},
                message=f"{prefix}.id '{tile_id}' is duplicated on page.",
            )
        else:
            seen_tile_ids.add(tile_id)

        label = tile.get("label")
        if not isinstance(label, str) or not label.strip():
            collector.add_error(
                code="tile_label_required",
                path=f"{prefix}.label",
                message=f"{prefix}.label must be a non-empty plain-text label.",
            )

        span = tile.get("column_span", tile.get("span", 1))
        if not isinstance(span, int) or isinstance(span, bool) or not 1 <= span <= 2:
            collector.add_error(
                code="int_range",
                path=f"{prefix}.column_span",
                params={"min": 1, "max": 2},
                message=f"{prefix}.column_span must be an integer between 1 and 2.",
            )

        tile_type = tile.get("type")
        if tile_type not in VALID_TILE_TYPES:
            allowed = sorted(VALID_TILE_TYPES)
            collector.add_error(
                code="invalid_enum",
                path=f"{prefix}.type",
                params={"allowed": ", ".join(allowed), "value": tile_type},
                message=f"{prefix}.type must be one of {allowed}, got '{tile_type}'.",
            )
            continue

        if tile_type in ("light", "switch", "scene"):
            _check_required_entity(
                tile.get("entity_id"), f"{prefix}.entity_id", collector, referenced
            )
        elif tile_type == "media":
            _check_required_entity(
                tile.get("entity_id"), f"{prefix}.entity_id", collector, referenced
            )
            _validate_media_tile_extras(tile, prefix, collector, referenced)
        elif tile_type == "climate":
            _check_required_entity(
                tile.get("entity_id"), f"{prefix}.entity_id", collector, referenced
            )
            min_t = tile.get("min_temp_c", 16.0)
            max_t = tile.get("max_temp_c", 28.0)
            if (
                not isinstance(min_t, (int, float))
                or not isinstance(max_t, (int, float))
                or min_t >= max_t
            ):
                collector.add_error(
                    code="climate_temp_range_invalid",
                    path=prefix,
                    message=f"{prefix}: min_temp_c must be less than max_temp_c.",
                )
        elif tile_type == "camera":
            _check_required_entity(
                tile.get("entity_id"), f"{prefix}.entity_id", collector, referenced
            )
            stream_type = tile.get("stream_type", "hls")
            if stream_type not in VALID_STREAM_TYPES:
                allowed = sorted(VALID_STREAM_TYPES)
                collector.add_error(
                    code="invalid_enum",
                    path=f"{prefix}.stream_type",
                    params={"allowed": ", ".join(allowed), "value": stream_type},
                    message=f"{prefix}.stream_type must be one of {allowed}, got '{stream_type}'.",
                )
            interval = tile.get("snapshot_interval_seconds", 10)
            if not isinstance(interval, int) or isinstance(interval, bool) or interval < 2:
                collector.add_error(
                    code="int_min",
                    path=f"{prefix}.snapshot_interval_seconds",
                    params={"min": 2},
                    message=f"{prefix}.snapshot_interval_seconds must be an integer >= 2.",
                )
        elif tile_type == "weather_clock":
            _check_optional_entity(
                tile.get("weather_entity_id"),
                f"{prefix}.weather_entity_id",
                collector,
                referenced,
            )
            _check_optional_entity(
                tile.get("indoor_temp_entity_id"),
                f"{prefix}.indoor_temp_entity_id",
                collector,
                referenced,
            )
        elif tile_type == "intercom_shortcut":
            action = tile.get("action", "call")
            if action not in VALID_INTERCOM_ACTIONS:
                allowed = sorted(VALID_INTERCOM_ACTIONS)
                collector.add_error(
                    code="invalid_enum",
                    path=f"{prefix}.action",
                    params={"allowed": ", ".join(allowed), "value": action},
                    message=f"{prefix}.action must be one of {allowed}, got '{action}'.",
                )
            if action == "call" and not (
                isinstance(tile.get("target_device_id"), str)
                and tile["target_device_id"].strip()
            ):
                collector.add_error(
                    code="intercom_target_required",
                    path=f"{prefix}.target_device_id",
                    message=f"{prefix}.target_device_id is required when action is 'call'.",
                )
        elif tile_type == "calendar":
            _validate_calendar_tile_extras(tile, prefix, collector, referenced)


def _validate_media_tile_extras(
    tile: dict[str, Any],
    prefix: str,
    collector: _ValidationCollector,
    referenced: set[str],
) -> None:
    if "music_assistant_enabled" in tile and not isinstance(tile["music_assistant_enabled"], bool):
        collector.add_error(
            code="must_be_boolean",
            path=f"{prefix}.music_assistant_enabled",
            message=f"{prefix}.music_assistant_enabled must be a boolean.",
        )

    if "group_members" in tile:
        group_members = tile["group_members"]
        if not isinstance(group_members, list):
            collector.add_error(
                code="group_members_not_list",
                path=f"{prefix}.group_members",
                message=f"{prefix}.group_members must be a list of media_player entity_ids.",
            )
        else:
            for m_idx, member in enumerate(group_members):
                if not is_valid_entity_id(member) or not member.strip().startswith("media_player."):
                    collector.add_error(
                        code="invalid_media_player_entity",
                        path=f"{prefix}.group_members[{m_idx}]",
                        params={"value": member},
                        message=(
                            f"{prefix}.group_members[{m_idx}]: expected valid media_player.* entity_id, "
                            f"got '{member}'."
                        ),
                    )
                else:
                    referenced.add(member.strip())

    if "quick_presets" in tile:
        quick_presets = tile["quick_presets"]
        if not isinstance(quick_presets, list):
            collector.add_error(
                code="must_be_list",
                path=f"{prefix}.quick_presets",
                message=f"{prefix}.quick_presets must be a list.",
            )
        else:
            if len(quick_presets) > MAX_MEDIA_QUICK_PRESETS:
                collector.add_error(
                    code="max_items_exceeded",
                    path=f"{prefix}.quick_presets",
                    params={"max": MAX_MEDIA_QUICK_PRESETS, "actual": len(quick_presets)},
                    message=(
                        f"{prefix}.quick_presets cannot exceed {MAX_MEDIA_QUICK_PRESETS} items "
                        f"(got {len(quick_presets)})."
                    ),
                )
            for p_idx, preset in enumerate(quick_presets):
                p_prefix = f"{prefix}.quick_presets[{p_idx}]"
                if not isinstance(preset, dict):
                    collector.add_error(
                        code="must_be_object",
                        path=p_prefix,
                        message=f"{p_prefix} must be an object.",
                    )
                    continue

                p_label = preset.get("label")
                if not isinstance(p_label, str) or not p_label.strip():
                    collector.add_error(
                        code="must_be_non_empty_string",
                        path=f"{p_prefix}.label",
                        message=f"{p_prefix}.label must be a non-empty string.",
                    )

                media_id = preset.get("media_id")
                if not isinstance(media_id, str) or not media_id.strip():
                    collector.add_error(
                        code="must_be_non_empty_string",
                        path=f"{p_prefix}.media_id",
                        message=f"{p_prefix}.media_id must be a non-empty string.",
                    )

                media_type = preset.get("media_type")
                if media_type is not None and (
                    not isinstance(media_type, str) or media_type not in VALID_MUSIC_MEDIA_TYPES
                ):
                    allowed = sorted(VALID_MUSIC_MEDIA_TYPES)
                    collector.add_error(
                        code="invalid_enum",
                        path=f"{p_prefix}.media_type",
                        params={"allowed": ", ".join(allowed), "value": media_type},
                        message=(
                            f"{p_prefix}.media_type must be one of {allowed}, "
                            f"got '{media_type}'."
                        ),
                    )

                enqueue = preset.get("enqueue")
                if enqueue is not None and (
                    not isinstance(enqueue, str) or enqueue not in VALID_MUSIC_ENQUEUE_MODES
                ):
                    allowed = sorted(VALID_MUSIC_ENQUEUE_MODES)
                    collector.add_error(
                        code="invalid_enum",
                        path=f"{p_prefix}.enqueue",
                        params={"allowed": ", ".join(allowed), "value": enqueue},
                        message=(
                            f"{p_prefix}.enqueue must be one of {allowed}, "
                            f"got '{enqueue}'."
                        ),
                    )

                if "radio_mode" in preset and not isinstance(preset["radio_mode"], bool):
                    collector.add_error(
                        code="must_be_boolean",
                        path=f"{p_prefix}.radio_mode",
                        message=f"{p_prefix}.radio_mode must be a boolean.",
                    )

                icon = preset.get("icon")
                if icon is not None and not isinstance(icon, str):
                    collector.add_error(
                        code="must_be_string",
                        path=f"{p_prefix}.icon",
                        message=f"{p_prefix}.icon must be a string.",
                    )


def _validate_calendar_tile_extras(
    tile: dict[str, Any],
    prefix: str,
    collector: _ValidationCollector,
    referenced: set[str],
) -> None:
    icon = tile.get("icon")
    if icon is not None and not isinstance(icon, str):
        collector.add_error(
            code="must_be_string_or_null",
            path=f"{prefix}.icon",
            message=f"{prefix}.icon must be a string or null.",
        )

    days_ahead = tile.get("days_ahead", 14)
    if (
        not isinstance(days_ahead, int)
        or isinstance(days_ahead, bool)
        or not MIN_CALENDAR_DAYS_AHEAD <= days_ahead <= MAX_CALENDAR_DAYS_AHEAD
    ):
        collector.add_error(
            code="int_range",
            path=f"{prefix}.days_ahead",
            params={"min": MIN_CALENDAR_DAYS_AHEAD, "max": MAX_CALENDAR_DAYS_AHEAD},
            message=(
                f"{prefix}.days_ahead must be an integer between "
                f"{MIN_CALENDAR_DAYS_AHEAD} and {MAX_CALENDAR_DAYS_AHEAD}."
            ),
        )

    max_preview = tile.get("max_preview_events", 4)
    if (
        not isinstance(max_preview, int)
        or isinstance(max_preview, bool)
        or not MIN_CALENDAR_PREVIEW_EVENTS <= max_preview <= MAX_CALENDAR_PREVIEW_EVENTS
    ):
        collector.add_error(
            code="int_range",
            path=f"{prefix}.max_preview_events",
            params={
                "min": MIN_CALENDAR_PREVIEW_EVENTS,
                "max": MAX_CALENDAR_PREVIEW_EVENTS,
            },
            message=(
                f"{prefix}.max_preview_events must be an integer between "
                f"{MIN_CALENDAR_PREVIEW_EVENTS} and {MAX_CALENDAR_PREVIEW_EVENTS}."
            ),
        )

    if "show_waste_banner" in tile and not isinstance(tile["show_waste_banner"], bool):
        collector.add_error(
            code="must_be_boolean",
            path=f"{prefix}.show_waste_banner",
            message=f"{prefix}.show_waste_banner must be a boolean.",
        )

    if "calendars" in tile:
        calendars = tile["calendars"]
        if not isinstance(calendars, list):
            collector.add_error(
                code="must_be_list",
                path=f"{prefix}.calendars",
                message=f"{prefix}.calendars must be a list.",
            )
        else:
            if len(calendars) > MAX_CALENDAR_SOURCES:
                collector.add_error(
                    code="max_items_exceeded",
                    path=f"{prefix}.calendars",
                    params={"max": MAX_CALENDAR_SOURCES, "actual": len(calendars)},
                    message=(
                        f"{prefix}.calendars cannot exceed {MAX_CALENDAR_SOURCES} items "
                        f"(got {len(calendars)})."
                    ),
                )
            seen_calendar_ids: set[str] = set()
            for c_idx, cal in enumerate(calendars):
                c_prefix = f"{prefix}.calendars[{c_idx}]"
                if not isinstance(cal, dict):
                    collector.add_error(
                        code="must_be_object",
                        path=c_prefix,
                        message=f"{c_prefix} must be an object.",
                    )
                    continue

                entity_id = cal.get("entity_id")
                if not is_valid_entity_id(entity_id) or not entity_id.strip().startswith("calendar."):
                    collector.add_error(
                        code="invalid_calendar_entity",
                        path=f"{c_prefix}.entity_id",
                        params={"value": entity_id},
                        message=(
                            f"{c_prefix}.entity_id: expected valid calendar.* entity_id, "
                            f"got '{entity_id}'."
                        ),
                    )
                else:
                    trimmed_id = entity_id.strip()
                    if trimmed_id in seen_calendar_ids:
                        collector.add_error(
                            code="duplicate_value",
                            path=f"{c_prefix}.entity_id",
                            params={"value": trimmed_id},
                            message=f"{c_prefix}.entity_id '{trimmed_id}' is duplicated.",
                        )
                    else:
                        seen_calendar_ids.add(trimmed_id)
                        referenced.add(trimmed_id)

                c_label = cal.get("label")
                if c_label is not None and not isinstance(c_label, str):
                    collector.add_error(
                        code="must_be_string_or_null",
                        path=f"{c_prefix}.label",
                        message=f"{c_prefix}.label must be a string or null.",
                    )

                color = cal.get("color_hex")
                if color is not None and color != "":
                    if not isinstance(color, str) or not HEX_COLOR_REGEX.match(color):
                        collector.add_error(
                            code="invalid_hex_color",
                            path=f"{c_prefix}.color_hex",
                            params={"value": color},
                            message=f"{c_prefix}.color_hex must match #RRGGBB, got '{color}'.",
                        )

                kind = cal.get("kind", "standard")
                if not isinstance(kind, str) or kind not in VALID_CALENDAR_KINDS:
                    allowed = sorted(VALID_CALENDAR_KINDS)
                    collector.add_error(
                        code="invalid_enum",
                        path=f"{c_prefix}.kind",
                        params={"allowed": ", ".join(allowed), "value": kind},
                        message=f"{c_prefix}.kind must be one of {allowed}, got '{kind}'.",
                    )

    if "waste_sensors" in tile:
        waste_sensors = tile["waste_sensors"]
        if not isinstance(waste_sensors, list):
            collector.add_error(
                code="must_be_list",
                path=f"{prefix}.waste_sensors",
                message=f"{prefix}.waste_sensors must be a list.",
            )
        else:
            if len(waste_sensors) > MAX_WASTE_SENSORS:
                collector.add_error(
                    code="max_items_exceeded",
                    path=f"{prefix}.waste_sensors",
                    params={"max": MAX_WASTE_SENSORS, "actual": len(waste_sensors)},
                    message=(
                        f"{prefix}.waste_sensors cannot exceed {MAX_WASTE_SENSORS} items "
                        f"(got {len(waste_sensors)})."
                    ),
                )
            seen_waste_ids: set[str] = set()
            for s_idx, sensor in enumerate(waste_sensors):
                s_prefix = f"{prefix}.waste_sensors[{s_idx}]"
                if not isinstance(sensor, dict):
                    collector.add_error(
                        code="must_be_object",
                        path=s_prefix,
                        message=f"{s_prefix} must be an object.",
                    )
                    continue

                entity_id = sensor.get("entity_id")
                if not is_valid_entity_id(entity_id) or not entity_id.strip().startswith("sensor."):
                    collector.add_error(
                        code="invalid_sensor_entity",
                        path=f"{s_prefix}.entity_id",
                        params={"value": entity_id},
                        message=(
                            f"{s_prefix}.entity_id: expected valid sensor.* entity_id, "
                            f"got '{entity_id}'."
                        ),
                    )
                else:
                    trimmed_id = entity_id.strip()
                    if trimmed_id in seen_waste_ids:
                        collector.add_error(
                            code="duplicate_value",
                            path=f"{s_prefix}.entity_id",
                            params={"value": trimmed_id},
                            message=f"{s_prefix}.entity_id '{trimmed_id}' is duplicated.",
                        )
                    else:
                        seen_waste_ids.add(trimmed_id)
                        referenced.add(trimmed_id)

                s_label = sensor.get("label")
                if s_label is not None and not isinstance(s_label, str):
                    collector.add_error(
                        code="must_be_string_or_null",
                        path=f"{s_prefix}.label",
                        message=f"{s_prefix}.label must be a string or null.",
                    )

                color = sensor.get("color_hex")
                if color is not None and color != "":
                    if not isinstance(color, str) or not HEX_COLOR_REGEX.match(color):
                        collector.add_error(
                            code="invalid_hex_color",
                            path=f"{s_prefix}.color_hex",
                            params={"value": color},
                            message=f"{s_prefix}.color_hex must match #RRGGBB, got '{color}'.",
                        )

                s_icon = sensor.get("icon")
                if s_icon is not None and not isinstance(s_icon, str):
                    collector.add_error(
                        code="must_be_string_or_null",
                        path=f"{s_prefix}.icon",
                        message=f"{s_prefix}.icon must be a string or null.",
                    )
