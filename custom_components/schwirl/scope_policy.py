"""Profile-level read and service-call scope policy for Schwirl Web Dashboard."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from homeassistant.core import HomeAssistant

from .http_api import get_active_music_assistant_entries

_FORBIDDEN_TARGET_KEYS = ("area_id", "device_id", "floor_id", "label_id")

_LIGHT_SWITCH_SERVICES = ("turn_on", "turn_off", "toggle")
_CLIMATE_SERVICES = (
    "set_temperature",
    "set_hvac_mode",
    "set_preset_mode",
    "turn_on",
    "turn_off",
)
_MEDIA_PLAYER_SERVICES = (
    "media_play",
    "media_pause",
    "media_play_pause",
    "media_stop",
    "media_next_track",
    "media_previous_track",
    "volume_set",
    "volume_mute",
    "shuffle_set",
    "repeat_set",
    "select_source",
    "unjoin",
    "join",
)
_DND_SERVICES = ("toggle", "turn_on", "turn_off")


def _clean_str(value: Any) -> str | None:
    if isinstance(value, str):
        trimmed = value.strip()
        if trimmed:
            return trimmed
    return None


def _add_call(
    allowed_calls: dict[tuple[str, str], set[str]],
    domain: str,
    service: str,
    entity_id: str,
) -> None:
    allowed_calls.setdefault((domain, service), set()).add(entity_id)


def _extract_entity_ids(container: dict[str, Any]) -> tuple[list[str], bool]:
    """Extract entity_id strings from a dict (str or list[str]). Returns (ids, is_valid)."""
    if "entity_id" not in container or container["entity_id"] is None:
        return [], True
    raw = container["entity_id"]
    if isinstance(raw, str):
        trimmed = raw.strip()
        if not trimmed:
            return [], False
        return [trimmed], True
    if isinstance(raw, (list, tuple)):
        extracted: list[str] = []
        for item in raw:
            if not isinstance(item, str) or not item.strip():
                return [], False
            extracted.append(item.strip())
        return extracted, True
    return [], False


@dataclass
class ProfileScope:
    """Computed entity-read and service-call allowlist for a single dashboard profile."""

    device_id: str
    display_name: str
    readable_entities: frozenset[str]
    camera_entities: frozenset[str]
    allowed_calls: dict[tuple[str, str], set[str]] = field(default_factory=dict)
    media_join_members: dict[str, set[str]] = field(default_factory=dict)
    allow_music_assistant_catalog: bool = False
    music_assistant_enabled: bool = True
    valid_ma_entry_ids: frozenset[str] = frozenset()
    allow_schwirl_broadcast: bool = False
    allowed_broadcast_targets: frozenset[str] = frozenset()

    def check_call(
        self,
        domain: str,
        service: str,
        service_data: dict[str, Any] | None = None,
        target: dict[str, Any] | None = None,
    ) -> str | None:
        """Return an error reason if the service call violates profile scope, else None."""
        norm_domain = domain.strip().lower() if isinstance(domain, str) else ""
        norm_service = service.strip().lower() if isinstance(service, str) else ""
        if not norm_domain or not norm_service:
            return "domain and service must be non-empty strings."

        if target is None:
            target_dict: dict[str, Any] = {}
        elif isinstance(target, dict):
            target_dict = target
        else:
            return "Invalid target."

        if service_data is None:
            data_dict: dict[str, Any] = {}
        elif isinstance(service_data, dict):
            data_dict = service_data
        else:
            return "Invalid service_data."

        if any(key in target_dict for key in _FORBIDDEN_TARGET_KEYS) or any(
            key in data_dict for key in _FORBIDDEN_TARGET_KEYS
        ):
            return "Area, device, floor, and label targets are not permitted under entity scope."

        target_entities, target_ok = _extract_entity_ids(target_dict)
        data_entities, data_ok = _extract_entity_ids(data_dict)
        if not target_ok or not data_ok:
            return "Invalid entity_id target."

        entity_ids = target_entities + data_entities
        for eid in entity_ids:
            if eid.lower() == "all":
                return "Wildcard 'all' entity_id is not permitted under entity scope."

        if (norm_domain, norm_service) == ("schwirl", "broadcast"):
            if not self.allow_schwirl_broadcast:
                return f"Broadcast is not allowed for profile '{self.device_id}'."
            if entity_ids:
                return "schwirl.broadcast does not accept entity_id targets."
            raw_target_dev = data_dict.get("target_device_id", "all")
            if not isinstance(raw_target_dev, str) or not raw_target_dev.strip():
                return "Invalid broadcast target_device_id."
            target_dev = raw_target_dev.strip()
            if target_dev != "all" and target_dev not in self.allowed_broadcast_targets:
                return f"Broadcast target '{target_dev}' is not permitted."
            data_dict["target_device_id"] = target_dev
            data_dict["from_display_name"] = self.display_name or self.device_id
            return None

        if norm_domain == "music_assistant" and norm_service in ("get_library", "search"):
            if not self.allow_music_assistant_catalog:
                return f"Music Assistant catalog is not allowed for profile '{self.device_id}'."
            if entity_ids:
                return f"{norm_domain}.{norm_service} does not accept entity_id targets."
            if not self.music_assistant_enabled:
                return "Music Assistant integration is disabled in Schwirl config."
            supplied_entry_id = data_dict.get("config_entry_id")
            if supplied_entry_id is None:
                supplied_entry_id = target_dict.get("config_entry_id")
            if supplied_entry_id is not None:
                if not isinstance(supplied_entry_id, str) or not supplied_entry_id.strip():
                    return "Invalid Music Assistant config_entry_id."
                if supplied_entry_id.strip() not in self.valid_ma_entry_ids:
                    return "Music Assistant config_entry_id is not authorized."
            return None

        allowed_entities = self.allowed_calls.get((norm_domain, norm_service))
        if not allowed_entities:
            return (
                f"Service '{norm_domain}.{norm_service}' is not allowed for profile '{self.device_id}'."
            )

        if not entity_ids:
            return "Service call requires an allowed entity_id target."

        for eid in entity_ids:
            if eid not in allowed_entities:
                return f"Entity '{eid}' is not allowed for profile '{self.device_id}'."

        if (norm_domain, norm_service) == ("media_player", "join"):
            group_members = data_dict.get("group_members")
            if not isinstance(group_members, list) or len(group_members) == 0:
                return "media_player.join requires a non-empty list of group_members."
            member_ids: set[str] = set()
            for member in group_members:
                if not isinstance(member, str) or not member.strip():
                    return "Invalid group_members target."
                member_ids.add(member.strip())
            for eid in entity_ids:
                allowed_join = self.media_join_members.get(eid, {eid})
                if not member_ids.issubset(allowed_join):
                    return (
                        f"group_members {sorted(member_ids - allowed_join)} "
                        f"not allowed for '{eid}'."
                    )

        return None


def build_profile_scope(
    profile: dict[str, Any],
    config: dict[str, Any] | None,
    hass: HomeAssistant | None = None,
) -> ProfileScope:
    """Compute the strict ProfileScope for a Schwirl DeviceProfile and root config."""
    profile_dict = profile if isinstance(profile, dict) else {}
    config_dict = config if isinstance(config, dict) else {}

    device_id = _clean_str(profile_dict.get("device_id")) or ""
    display_name = _clean_str(profile_dict.get("display_name")) or device_id

    readable: set[str] = set()
    cameras: set[str] = set()
    allowed_calls: dict[tuple[str, str], set[str]] = {}
    media_join_members: dict[str, set[str]] = {}
    allow_ma_catalog = False
    allow_broadcast = False

    profile_dnd = _clean_str(profile_dict.get("dnd_entity_id"))
    if profile_dnd:
        readable.add(profile_dnd)

    theme = config_dict.get("theme")
    if isinstance(theme, dict):
        for key in ("theme_entity_id", "brightness_entity_id", "lux_sensor_entity_id"):
            eid = _clean_str(theme.get(key))
            if eid:
                readable.add(eid)

    doorbell = config_dict.get("doorbell")
    if isinstance(doorbell, dict):
        default_cam = _clean_str(doorbell.get("default_camera_entity_id"))
        if default_cam:
            readable.add(default_cam)
            cameras.add(default_cam)

    intercom = config_dict.get("intercom")
    intercom_dict = intercom if isinstance(intercom, dict) else {}
    intercom_enabled = intercom_dict.get("enabled", True) is not False
    global_dnd = _clean_str(intercom_dict.get("global_dnd_entity_id"))
    broadcast_targets: set[str] = set()
    peers = intercom_dict.get("peers")
    if isinstance(peers, list):
        for peer in peers:
            if not isinstance(peer, dict):
                continue
            if peer.get("allow_broadcast") is True:
                peer_id = _clean_str(peer.get("device_id"))
                if peer_id:
                    broadcast_targets.add(peer_id)

    pages = profile_dict.get("pages")
    if isinstance(pages, list):
        for page in pages:
            if not isinstance(page, dict):
                continue
            tiles = page.get("tiles")
            if not isinstance(tiles, list):
                continue
            for tile in tiles:
                if not isinstance(tile, dict):
                    continue

                for key in ("entity_id", "weather_entity_id", "indoor_temp_entity_id"):
                    eid = _clean_str(tile.get(key))
                    if eid:
                        readable.add(eid)

                raw_group_members = tile.get("group_members")
                tile_group_members: list[str] = []
                if isinstance(raw_group_members, list):
                    for member in raw_group_members:
                        cleaned_member = _clean_str(member)
                        if cleaned_member:
                            readable.add(cleaned_member)
                            tile_group_members.append(cleaned_member)

                tile_calendars: list[str] = []
                calendars = tile.get("calendars")
                if isinstance(calendars, list):
                    for cal in calendars:
                        if isinstance(cal, dict):
                            cal_eid = _clean_str(cal.get("entity_id"))
                            if cal_eid:
                                readable.add(cal_eid)
                                tile_calendars.append(cal_eid)

                waste_sensors = tile.get("waste_sensors")
                if isinstance(waste_sensors, list):
                    for sensor in waste_sensors:
                        if isinstance(sensor, dict):
                            sensor_eid = _clean_str(sensor.get("entity_id"))
                            if sensor_eid:
                                readable.add(sensor_eid)

                tile_type = tile.get("type")
                tile_eid = _clean_str(tile.get("entity_id"))
                tile_domain = (
                    tile_eid.split(".", 1)[0].lower()
                    if tile_eid and "." in tile_eid
                    else ""
                )

                if tile_type in ("light", "switch"):
                    if tile_eid and tile_domain:
                        for srv in _LIGHT_SWITCH_SERVICES:
                            _add_call(allowed_calls, tile_domain, srv, tile_eid)
                elif tile_type == "climate":
                    if tile_eid and tile_domain:
                        for srv in _CLIMATE_SERVICES:
                            _add_call(allowed_calls, "climate", srv, tile_eid)
                elif tile_type == "scene":
                    if tile_eid and tile_domain in ("scene", "script"):
                        _add_call(allowed_calls, tile_domain, "turn_on", tile_eid)
                elif tile_type == "media":
                    allow_ma_catalog = True
                    if tile_eid and tile_domain:
                        for srv in _MEDIA_PLAYER_SERVICES:
                            _add_call(allowed_calls, "media_player", srv, tile_eid)
                        media_join_members[tile_eid] = (
                            media_join_members.get(tile_eid, set())
                            | set(tile_group_members)
                            | {tile_eid}
                        )
                        _add_call(allowed_calls, "music_assistant", "play_media", tile_eid)
                        _add_call(allowed_calls, "music_assistant", "get_queue", tile_eid)
                elif tile_type == "calendar":
                    for cal_eid in tile_calendars:
                        _add_call(allowed_calls, "calendar", "get_events", cal_eid)
                elif tile_type == "intercom_shortcut":
                    action = tile.get("action") or "call"
                    if action == "toggle_dnd":
                        dnd_eid = profile_dnd or global_dnd
                        if dnd_eid and "." in dnd_eid:
                            d_dnd = dnd_eid.split(".", 1)[0].lower()
                            for srv in _DND_SERVICES:
                                _add_call(allowed_calls, d_dnd, srv, dnd_eid)
                    elif action in ("broadcast", "call") and intercom_enabled:
                        allow_broadcast = True
                elif tile_type == "camera":
                    if tile_eid:
                        cameras.add(tile_eid)

    ma_cfg = config_dict.get("music_assistant")
    ma_enabled = (ma_cfg.get("enabled", True) is not False) if isinstance(ma_cfg, dict) else True
    valid_ma_ids = {entry["entry_id"] for entry in get_active_music_assistant_entries(hass)}
    if isinstance(ma_cfg, dict):
        configured_entry_id = _clean_str(ma_cfg.get("config_entry_id"))
        if configured_entry_id:
            valid_ma_ids.add(configured_entry_id)

    return ProfileScope(
        device_id=device_id,
        display_name=display_name,
        readable_entities=frozenset(readable),
        camera_entities=frozenset(cameras),
        allowed_calls=allowed_calls,
        media_join_members=media_join_members,
        allow_music_assistant_catalog=allow_ma_catalog,
        music_assistant_enabled=ma_enabled,
        valid_ma_entry_ids=frozenset(valid_ma_ids),
        allow_schwirl_broadcast=allow_broadcast,
        allowed_broadcast_targets=frozenset(broadcast_targets),
    )
