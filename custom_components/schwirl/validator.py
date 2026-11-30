"""Strict configuration schema validator mirroring Schwirl Android ConfigValidator.kt."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from .const import (
    ENTITY_ID_REGEX,
    HEX_COLOR_REGEX,
    MAX_INTERCOM_ICE_SERVERS,
    MAX_MEDIA_QUICK_PRESETS,
    MAX_RECOMMENDED_COMPACT_TILES,
    MAX_RECOMMENDED_EXPANDED_TILES,
    SCHEMA_VERSION,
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


@dataclass(frozen=True, slots=True)
class ValidationReport:
    """Structured validation result returned to WebSocket callers and storage."""

    is_valid: bool
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)

    def as_dict(self) -> dict[str, Any]:
        """Serialize report for JSON/WebSocket responses."""
        return {
            "is_valid": self.is_valid,
            "errors": list(self.errors),
            "warnings": list(self.warnings),
        }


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
    errors: list[str] = []
    warnings: list[str] = []

    if not isinstance(config, dict):
        return ValidationReport(
            is_valid=False,
            errors=["Root configuration must be a JSON object."],
        )

    schema_version = config.get("schema_version")
    if schema_version != SCHEMA_VERSION:
        errors.append(
            f"Unsupported schema_version '{schema_version}'; expected {SCHEMA_VERSION}."
        )

    poll_interval = config.get("poll_interval_seconds", 300)
    if not isinstance(poll_interval, int) or isinstance(poll_interval, bool) or poll_interval < 10:
        errors.append("poll_interval_seconds must be an integer >= 10.")

    referenced_entities: set[str] = set()

    _validate_theme(config.get("theme"), errors, referenced_entities)
    _validate_intercom(config.get("intercom"), errors, referenced_entities)
    _validate_doorbell(config.get("doorbell"), errors, referenced_entities)
    _validate_music_assistant(config.get("music_assistant"), errors)
    profile_ids = _validate_profiles(
        config.get("profiles"),
        errors,
        warnings,
        referenced_entities,
    )

    default_profile = config.get("default_profile")
    if default_profile is not None:
        if not isinstance(default_profile, str) or not default_profile.strip():
            errors.append("default_profile must be a non-empty string when provided.")
        elif profile_ids and default_profile not in profile_ids:
            errors.append(
                f"default_profile '{default_profile}' does not match any configured profile."
            )

    if known_entity_ids is not None:
        for entity_id in sorted(referenced_entities):
            if entity_id not in known_entity_ids:
                warnings.append(
                    f"Entity '{entity_id}' was not found in Home Assistant states."
                )

    return ValidationReport(
        is_valid=len(errors) == 0,
        errors=errors,
        warnings=warnings,
    )


def _check_optional_entity(
    value: Any,
    field_path: str,
    errors: list[str],
    referenced: set[str],
) -> None:
    if value is None or value == "":
        return
    if not is_valid_entity_id(value):
        errors.append(f"{field_path}: invalid Home Assistant entity_id '{value}'.")
    else:
        referenced.add(value.strip())


def _check_required_entity(
    value: Any,
    field_path: str,
    errors: list[str],
    referenced: set[str],
) -> None:
    if not is_valid_entity_id(value):
        errors.append(f"{field_path}: required valid entity_id, got '{value}'.")
    else:
        referenced.add(value.strip())


def _validate_theme(
    theme: Any,
    errors: list[str],
    referenced: set[str],
) -> None:
    if theme is None:
        return
    if not isinstance(theme, dict):
        errors.append("theme must be an object.")
        return

    mode = theme.get("mode", "adaptive")
    if mode not in VALID_THEME_MODES:
        errors.append(f"theme.mode must be one of {sorted(VALID_THEME_MODES)}, got '{mode}'.")

    _check_optional_entity(theme.get("theme_entity_id"), "theme.theme_entity_id", errors, referenced)
    _check_optional_entity(
        theme.get("brightness_entity_id"), "theme.brightness_entity_id", errors, referenced
    )
    _check_optional_entity(
        theme.get("lux_sensor_entity_id"), "theme.lux_sensor_entity_id", errors, referenced
    )

    for hour_key in ("day_start_hour", "night_start_hour"):
        hour = theme.get(hour_key)
        if hour is not None and (
            not isinstance(hour, int) or isinstance(hour, bool) or not 0 <= hour <= 23
        ):
            errors.append(f"theme.{hour_key} must be an integer between 0 and 23.")

    for bright_key in ("day_brightness_percent", "night_brightness_percent"):
        pct = theme.get(bright_key)
        if pct is not None and (
            not isinstance(pct, int) or isinstance(pct, bool) or not 0 <= pct <= 100
        ):
            errors.append(f"theme.{bright_key} must be an integer between 0 and 100.")

    accent = theme.get("accent_seed_hex")
    if accent is not None and accent != "":
        if not isinstance(accent, str) or not HEX_COLOR_REGEX.match(accent):
            errors.append(f"theme.accent_seed_hex must match #RRGGBB, got '{accent}'.")


def _validate_intercom(
    intercom: Any,
    errors: list[str],
    referenced: set[str],
) -> None:
    if intercom is None:
        return
    if not isinstance(intercom, dict):
        errors.append("intercom must be an object.")
        return

    ring_timeout = intercom.get("ring_timeout_seconds", 20)
    if (
        not isinstance(ring_timeout, int)
        or isinstance(ring_timeout, bool)
        or not 5 <= ring_timeout <= 120
    ):
        errors.append("intercom.ring_timeout_seconds must be an integer between 5 and 120.")

    _check_optional_entity(
        intercom.get("global_dnd_entity_id"),
        "intercom.global_dnd_entity_id",
        errors,
        referenced,
    )

    peers = intercom.get("peers", [])
    if not isinstance(peers, list):
        errors.append("intercom.peers must be a list.")
    else:
        seen_peer_ids: set[str] = set()
        for idx, peer in enumerate(peers):
            prefix = f"intercom.peers[{idx}]"
            if not isinstance(peer, dict):
                errors.append(f"{prefix} must be an object.")
                continue
            dev_id = peer.get("device_id")
            if not isinstance(dev_id, str) or not dev_id.strip():
                errors.append(f"{prefix}.device_id must be a non-empty string.")
            elif dev_id in seen_peer_ids:
                errors.append(f"{prefix}.device_id '{dev_id}' is duplicated.")
            else:
                seen_peer_ids.add(dev_id)

            display_name = peer.get("display_name")
            if not isinstance(display_name, str) or not display_name.strip():
                errors.append(f"{prefix}.display_name must be a non-empty string.")

            _check_optional_entity(
                peer.get("dnd_entity_id"), f"{prefix}.dnd_entity_id", errors, referenced
            )

    _validate_intercom_ice_servers(intercom.get("ice_servers"), errors)


def _validate_intercom_ice_servers(
    ice_servers: Any,
    errors: list[str],
) -> None:
    if ice_servers is None:
        return
    if not isinstance(ice_servers, list):
        errors.append("intercom.ice_servers must be a list.")
        return

    if len(ice_servers) > MAX_INTERCOM_ICE_SERVERS:
        errors.append(
            f"intercom.ice_servers must contain at most {MAX_INTERCOM_ICE_SERVERS} entries "
            f"(got {len(ice_servers)})."
        )

    for idx, server in enumerate(ice_servers):
        prefix = f"intercom.ice_servers[{idx}]"
        if not isinstance(server, dict):
            errors.append(f"{prefix} must be an object.")
            continue

        urls = server.get("urls")
        if not isinstance(urls, list) or len(urls) == 0:
            errors.append(f"{prefix}.urls must be a non-empty list.")
        else:
            for url_idx, url in enumerate(urls):
                if not is_valid_ice_server_url(url):
                    errors.append(
                        f"{prefix}.urls[{url_idx}] '{url}' must start with "
                        f"stun:, stuns:, turn:, or turns: followed by a valid host."
                    )

        username = server.get("username")
        if username is not None and not isinstance(username, str):
            errors.append(f"{prefix}.username must be a string or null.")

        credential = server.get("credential")
        if credential is not None and not isinstance(credential, str):
            errors.append(f"{prefix}.credential must be a string or null.")


def _validate_doorbell(
    doorbell: Any,
    errors: list[str],
    referenced: set[str],
) -> None:
    if doorbell is None:
        return
    if not isinstance(doorbell, dict):
        errors.append("doorbell must be an object.")
        return

    event_name = doorbell.get("event_name", "kiosk_doorbell_ring")
    if not isinstance(event_name, str) or not event_name.strip():
        errors.append("doorbell.event_name must be a non-empty string.")

    _check_optional_entity(
        doorbell.get("default_camera_entity_id"),
        "doorbell.default_camera_entity_id",
        errors,
        referenced,
    )

    auto_dismiss = doorbell.get("auto_dismiss_seconds", 60)
    if (
        not isinstance(auto_dismiss, int)
        or isinstance(auto_dismiss, bool)
        or auto_dismiss < 0
    ):
        errors.append("doorbell.auto_dismiss_seconds must be an integer >= 0.")


def _validate_music_assistant(
    music_assistant: Any,
    errors: list[str],
) -> None:
    if music_assistant is None:
        return
    if not isinstance(music_assistant, dict):
        errors.append("music_assistant must be an object.")
        return

    enabled = music_assistant.get("enabled", True)
    if not isinstance(enabled, bool):
        errors.append("music_assistant.enabled must be a boolean.")

    config_entry_id = music_assistant.get("config_entry_id")
    if config_entry_id is not None and not isinstance(config_entry_id, str):
        errors.append("music_assistant.config_entry_id must be a string or null.")

    default_enqueue = music_assistant.get("default_enqueue", "play")
    if not isinstance(default_enqueue, str) or default_enqueue not in VALID_MUSIC_ENQUEUE_MODES:
        errors.append(
            f"music_assistant.default_enqueue must be one of {sorted(VALID_MUSIC_ENQUEUE_MODES)}, "
            f"got '{default_enqueue}'."
        )


def _validate_profiles(
    profiles: Any,
    errors: list[str],
    warnings: list[str],
    referenced: set[str],
) -> set[str]:
    if not isinstance(profiles, list) or len(profiles) == 0:
        errors.append("profiles must be a non-empty list.")
        return set()

    seen_device_ids: set[str] = set()
    for p_idx, profile in enumerate(profiles):
        prefix = f"profiles[{p_idx}]"
        if not isinstance(profile, dict):
            errors.append(f"{prefix} must be an object.")
            continue

        device_id = profile.get("device_id")
        if not isinstance(device_id, str) or not device_id.strip():
            errors.append(f"{prefix}.device_id must be a non-empty string.")
        elif device_id in seen_device_ids:
            errors.append(f"{prefix}.device_id '{device_id}' is duplicated.")
        else:
            seen_device_ids.add(device_id)

        display_name = profile.get("display_name")
        if not isinstance(display_name, str) or not display_name.strip():
            errors.append(f"{prefix}.display_name must be a non-empty string.")

        form_factor = profile.get("form_factor", "expanded")
        if form_factor not in VALID_FORM_FACTORS:
            errors.append(
                f"{prefix}.form_factor must be one of {sorted(VALID_FORM_FACTORS)}, got '{form_factor}'."
            )

        idle_strategy = profile.get("idle_strategy", "backlight_zero")
        if idle_strategy not in VALID_IDLE_STRATEGIES:
            errors.append(
                f"{prefix}.idle_strategy must be one of {sorted(VALID_IDLE_STRATEGIES)}, got '{idle_strategy}'."
            )

        idle_timeout = profile.get("idle_timeout_seconds", 120)
        if not isinstance(idle_timeout, int) or isinstance(idle_timeout, bool) or idle_timeout < 10:
            errors.append(f"{prefix}.idle_timeout_seconds must be an integer >= 10.")

        cleaning_seconds = profile.get("cleaning_mode_seconds", 30)
        if (
            not isinstance(cleaning_seconds, int)
            or isinstance(cleaning_seconds, bool)
            or not 5 <= cleaning_seconds <= 300
        ):
            errors.append(f"{prefix}.cleaning_mode_seconds must be an integer between 5 and 300.")

        _check_optional_entity(
            profile.get("dnd_entity_id"), f"{prefix}.dnd_entity_id", errors, referenced
        )

        pages = profile.get("pages")
        if not isinstance(pages, list) or len(pages) == 0:
            errors.append(f"{prefix}.pages must be a non-empty list.")
            continue

        seen_page_ids: set[str] = set()
        for pg_idx, page in enumerate(pages):
            pg_prefix = f"{prefix}.pages[{pg_idx}]"
            if not isinstance(page, dict):
                errors.append(f"{pg_prefix} must be an object.")
                continue

            page_id = page.get("id")
            if not isinstance(page_id, str) or not page_id.strip():
                errors.append(f"{pg_prefix}.id must be a non-empty string.")
            elif page_id in seen_page_ids:
                errors.append(f"{pg_prefix}.id '{page_id}' is duplicated in profile '{device_id}'.")
            else:
                seen_page_ids.add(page_id)

            page_title = page.get("title")
            if not isinstance(page_title, str) or not page_title.strip():
                errors.append(f"{pg_prefix}.title must be a non-empty string.")

            max_columns = page.get("max_columns", 4)
            if (
                not isinstance(max_columns, int)
                or isinstance(max_columns, bool)
                or not 1 <= max_columns <= 4
            ):
                errors.append(f"{pg_prefix}.max_columns must be an integer between 1 and 4.")

            tiles = page.get("tiles")
            if not isinstance(tiles, list) or len(tiles) == 0:
                errors.append(f"{pg_prefix}.tiles must be a non-empty list.")
                continue

            if form_factor == "compact" and len(tiles) > MAX_RECOMMENDED_COMPACT_TILES:
                warnings.append(
                    f"Profile '{device_id}' page '{page_id}' has {len(tiles)} tiles; "
                    f"compact 4-6\" panels work best with <= {MAX_RECOMMENDED_COMPACT_TILES} large tiles."
                )
            elif len(tiles) > MAX_RECOMMENDED_EXPANDED_TILES:
                warnings.append(
                    f"Profile '{device_id}' page '{page_id}' has {len(tiles)} tiles; "
                    f"keep <= {MAX_RECOMMENDED_EXPANDED_TILES} primary tiles per page for 1-second glanceability."
                )

            _validate_tiles(tiles, pg_prefix, errors, referenced)

        default_page_id = profile.get("default_page_id")
        if default_page_id is not None and seen_page_ids and default_page_id not in seen_page_ids:
            errors.append(
                f"{prefix}.default_page_id '{default_page_id}' does not exist in pages."
            )

    return seen_device_ids


def _validate_tiles(
    tiles: list[Any],
    page_prefix: str,
    errors: list[str],
    referenced: set[str],
) -> None:
    seen_tile_ids: set[str] = set()
    for t_idx, tile in enumerate(tiles):
        prefix = f"{page_prefix}.tiles[{t_idx}]"
        if not isinstance(tile, dict):
            errors.append(f"{prefix} must be an object.")
            continue

        tile_id = tile.get("id")
        if not isinstance(tile_id, str) or not tile_id.strip():
            errors.append(f"{prefix}.id must be a non-empty string.")
        elif tile_id in seen_tile_ids:
            errors.append(f"{prefix}.id '{tile_id}' is duplicated on page.")
        else:
            seen_tile_ids.add(tile_id)

        label = tile.get("label")
        if not isinstance(label, str) or not label.strip():
            errors.append(f"{prefix}.label must be a non-empty plain-text label.")

        span = tile.get("column_span", tile.get("span", 1))
        if not isinstance(span, int) or isinstance(span, bool) or not 1 <= span <= 2:
            errors.append(f"{prefix}.column_span must be an integer between 1 and 2.")

        tile_type = tile.get("type")
        if tile_type not in VALID_TILE_TYPES:
            errors.append(
                f"{prefix}.type must be one of {sorted(VALID_TILE_TYPES)}, got '{tile_type}'."
            )
            continue

        if tile_type in ("light", "switch", "scene"):
            _check_required_entity(tile.get("entity_id"), f"{prefix}.entity_id", errors, referenced)
        elif tile_type == "media":
            _check_required_entity(tile.get("entity_id"), f"{prefix}.entity_id", errors, referenced)
            _validate_media_tile_extras(tile, prefix, errors, referenced)
        elif tile_type == "climate":
            _check_required_entity(tile.get("entity_id"), f"{prefix}.entity_id", errors, referenced)
            min_t = tile.get("min_temp_c", 16.0)
            max_t = tile.get("max_temp_c", 28.0)
            if (
                not isinstance(min_t, (int, float))
                or not isinstance(max_t, (int, float))
                or min_t >= max_t
            ):
                errors.append(f"{prefix}: min_temp_c must be less than max_temp_c.")
        elif tile_type == "camera":
            _check_required_entity(tile.get("entity_id"), f"{prefix}.entity_id", errors, referenced)
            stream_type = tile.get("stream_type", "hls")
            if stream_type not in VALID_STREAM_TYPES:
                errors.append(
                    f"{prefix}.stream_type must be one of {sorted(VALID_STREAM_TYPES)}, got '{stream_type}'."
                )
            interval = tile.get("snapshot_interval_seconds", 10)
            if not isinstance(interval, int) or isinstance(interval, bool) or interval < 2:
                errors.append(f"{prefix}.snapshot_interval_seconds must be an integer >= 2.")
        elif tile_type == "weather_clock":
            _check_optional_entity(
                tile.get("weather_entity_id"), f"{prefix}.weather_entity_id", errors, referenced
            )
            _check_optional_entity(
                tile.get("indoor_temp_entity_id"),
                f"{prefix}.indoor_temp_entity_id",
                errors,
                referenced,
            )
        elif tile_type == "intercom_shortcut":
            action = tile.get("action", "call")
            if action not in VALID_INTERCOM_ACTIONS:
                errors.append(
                    f"{prefix}.action must be one of {sorted(VALID_INTERCOM_ACTIONS)}, got '{action}'."
                )
            if action == "call" and not (
                isinstance(tile.get("target_device_id"), str)
                and tile["target_device_id"].strip()
            ):
                errors.append(f"{prefix}.target_device_id is required when action is 'call'.")


def _validate_media_tile_extras(
    tile: dict[str, Any],
    prefix: str,
    errors: list[str],
    referenced: set[str],
) -> None:
    if "music_assistant_enabled" in tile and not isinstance(tile["music_assistant_enabled"], bool):
        errors.append(f"{prefix}.music_assistant_enabled must be a boolean.")

    if "group_members" in tile:
        group_members = tile["group_members"]
        if not isinstance(group_members, list):
            errors.append(f"{prefix}.group_members must be a list of media_player entity_ids.")
        else:
            for m_idx, member in enumerate(group_members):
                if not is_valid_entity_id(member) or not member.strip().startswith("media_player."):
                    errors.append(
                        f"{prefix}.group_members[{m_idx}]: expected valid media_player.* entity_id, "
                        f"got '{member}'."
                    )
                else:
                    referenced.add(member.strip())

    if "quick_presets" in tile:
        quick_presets = tile["quick_presets"]
        if not isinstance(quick_presets, list):
            errors.append(f"{prefix}.quick_presets must be a list.")
        else:
            if len(quick_presets) > MAX_MEDIA_QUICK_PRESETS:
                errors.append(
                    f"{prefix}.quick_presets cannot exceed {MAX_MEDIA_QUICK_PRESETS} items "
                    f"(got {len(quick_presets)})."
                )
            for p_idx, preset in enumerate(quick_presets):
                p_prefix = f"{prefix}.quick_presets[{p_idx}]"
                if not isinstance(preset, dict):
                    errors.append(f"{p_prefix} must be an object.")
                    continue

                p_label = preset.get("label")
                if not isinstance(p_label, str) or not p_label.strip():
                    errors.append(f"{p_prefix}.label must be a non-empty string.")

                media_id = preset.get("media_id")
                if not isinstance(media_id, str) or not media_id.strip():
                    errors.append(f"{p_prefix}.media_id must be a non-empty string.")

                media_type = preset.get("media_type")
                if media_type is not None and (
                    not isinstance(media_type, str) or media_type not in VALID_MUSIC_MEDIA_TYPES
                ):
                    errors.append(
                        f"{p_prefix}.media_type must be one of {sorted(VALID_MUSIC_MEDIA_TYPES)}, "
                        f"got '{media_type}'."
                    )

                enqueue = preset.get("enqueue")
                if enqueue is not None and (
                    not isinstance(enqueue, str) or enqueue not in VALID_MUSIC_ENQUEUE_MODES
                ):
                    errors.append(
                        f"{p_prefix}.enqueue must be one of {sorted(VALID_MUSIC_ENQUEUE_MODES)}, "
                        f"got '{enqueue}'."
                    )

                if "radio_mode" in preset and not isinstance(preset["radio_mode"], bool):
                    errors.append(f"{p_prefix}.radio_mode must be a boolean.")

                icon = preset.get("icon")
                if icon is not None and not isinstance(icon, str):
                    errors.append(f"{p_prefix}.icon must be a string.")
