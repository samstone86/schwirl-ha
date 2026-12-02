"""Home Assistant WebSocket API commands powering the Schwirl sidebar editor."""

from __future__ import annotations

import re
from typing import Any

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback

from .const import (
    API_CONFIG_PATH,
    DOMAIN,
    EVENT_CONFIG_UPDATED,
    EVENT_DOORBELL_RING,
    INTEGRATION_VERSION,
    presence_entity_id_for_device,
)
from .http_api import get_active_music_assistant_entries
from .kiosk_devices import KioskDeviceRegistry
from .presence import SchwirlPresenceTracker
from .scope_policy import build_profile_scope
from .security import (
    PinRateLimiter,
    filter_config_for_user,
    hash_pin,
    merge_preserved_pin_hashes,
    prepare_bootstrap_payload,
    replace_pin_hashes_with_flags,
    user_has_explicit_restricted_assignment,
    verify_pin,
)
from .storage import SchwirlConfigStore, build_default_config
from .validator import validate_config

_PIN_RATE_LIMITER = PinRateLimiter()


def get_pin_rate_limiter() -> PinRateLimiter:
    """Return the shared PinRateLimiter instance used by HA WS and Kiosk WS."""
    return _PIN_RATE_LIMITER


def _accept_any(value: Any) -> Any:
    """Voluptuous schema validator accepting any JSON value including None."""
    return value


def async_register_websocket_commands(hass: HomeAssistant) -> None:
    """Register all Schwirl WebSocket commands once per Home Assistant process."""
    if hass.data.get(f"{DOMAIN}_ws_registered"):
        return
    websocket_api.async_register_command(hass, ws_config_get)
    websocket_api.async_register_command(hass, ws_config_validate)
    websocket_api.async_register_command(hass, ws_config_save)
    websocket_api.async_register_command(hass, ws_config_reset)
    websocket_api.async_register_command(hass, ws_panels_list)
    websocket_api.async_register_command(hass, ws_test_doorbell)
    websocket_api.async_register_command(hass, ws_test_reload)
    websocket_api.async_register_command(hass, ws_dashboard_bootstrap)
    websocket_api.async_register_command(hass, ws_dashboard_call_service)
    websocket_api.async_register_command(hass, ws_verify_pin)
    websocket_api.async_register_command(hass, ws_users_list)
    websocket_api.async_register_command(hass, ws_pin_set)
    websocket_api.async_register_command(hass, ws_kiosk_pairing_create)
    websocket_api.async_register_command(hass, ws_kiosk_devices_list)
    websocket_api.async_register_command(hass, ws_kiosk_devices_revoke)
    websocket_api.async_register_command(hass, ws_kiosk_devices_rename)
    hass.data[f"{DOMAIN}_ws_registered"] = True


def _get_runtime(hass: HomeAssistant) -> dict[str, Any] | None:
    entries = hass.data.get(DOMAIN)
    if not isinstance(entries, dict) or not entries:
        return None
    return next(iter(entries.values()))


_CALENDAR_WASTE_RE = re.compile(
    r"(?:waste|abfall|muell|müll|tonne|recycling|garbage|(?:^|[^a-z])bins?(?:$|[^a-z]))",
    re.IGNORECASE,
)
_WASTE_SENSOR_NAME_RE = re.compile(
    r"(?:waste|abfall|muell|müll|tonne|restmull|restmüll|biomull|biomüll|gelber|papier|recycling|garbage)",
    re.IGNORECASE,
)
_ISO_DATE_KEY_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _known_entity_ids(hass: HomeAssistant) -> set[str]:
    return {state.entity_id for state in hass.states.async_all()}


def _extract_friendly_name(state_obj: Any, entity_id: str) -> str:
    attrs = getattr(state_obj, "attributes", None)
    if isinstance(attrs, dict):
        friendly = attrs.get("friendly_name")
        if isinstance(friendly, str) and friendly.strip():
            return friendly.strip()
    name = getattr(state_obj, "name", None)
    if isinstance(name, str) and name.strip():
        return name.strip()
    return entity_id


def _parse_int_or_none(value: Any) -> int | None:
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        return int(value)
    if isinstance(value, str):
        trimmed = value.strip()
        if trimmed and (trimmed.isdigit() or (trimmed.startswith("-") and trimmed[1:].isdigit())):
            return int(trimmed)
    return None


def _extract_waste_next_date(attrs: dict[str, Any]) -> str | None:
    for key in ("next_date", "date", "next_collection", "next_pickup"):
        val = attrs.get(key)
        if isinstance(val, str) and val.strip():
            return val.strip()
    iso_keys = [
        key for key in attrs.keys() if isinstance(key, str) and _ISO_DATE_KEY_RE.match(key)
    ]
    if iso_keys:
        return min(iso_keys)
    return None


def discover_calendar_entities(hass: HomeAssistant) -> list[dict[str, Any]]:
    """Return all Home Assistant `calendar.*` entities with waste-calendar heuristic."""
    results: list[dict[str, Any]] = []
    for state_obj in hass.states.async_all():
        entity_id = getattr(state_obj, "entity_id", "")
        if not isinstance(entity_id, str) or not entity_id.startswith("calendar."):
            continue
        name = _extract_friendly_name(state_obj, entity_id)
        is_waste = bool(_CALENDAR_WASTE_RE.search(f"{entity_id} {name}"))
        results.append(
            {
                "entity_id": entity_id,
                "name": name,
                "is_waste_candidate": is_waste,
            }
        )
    results.sort(key=lambda item: item["entity_id"])
    return results


def discover_waste_sensor_candidates(hass: HomeAssistant) -> list[dict[str, Any]]:
    """Return `sensor.*` entities that resemble Waste Collection Schedule sensors."""
    results: list[dict[str, Any]] = []
    for state_obj in hass.states.async_all():
        entity_id = getattr(state_obj, "entity_id", "")
        if not isinstance(entity_id, str) or not entity_id.startswith("sensor."):
            continue
        attrs = getattr(state_obj, "attributes", None)
        attr_dict = attrs if isinstance(attrs, dict) else {}
        name = _extract_friendly_name(state_obj, entity_id)
        has_waste_attr = any(
            key in attr_dict and attr_dict[key] is not None
            for key in ("daysTo", "days", "days_to", "types")
        )
        matches_name = bool(_WASTE_SENSOR_NAME_RE.search(f"{entity_id} {name}"))
        if not (has_waste_attr or matches_name):
            continue

        raw_days = (
            attr_dict.get("daysTo")
            if "daysTo" in attr_dict
            else attr_dict.get("days")
            if "days" in attr_dict
            else attr_dict.get("days_to")
        )
        raw_state = getattr(state_obj, "state", None)
        results.append(
            {
                "entity_id": entity_id,
                "name": name,
                "state": "" if raw_state is None else str(raw_state),
                "days_to": _parse_int_or_none(raw_days),
                "next_date": _extract_waste_next_date(attr_dict),
            }
        )
    results.sort(key=lambda item: item["entity_id"])
    return results


@websocket_api.websocket_command({vol.Required("type"): "schwirl/config/get"})
@callback
def ws_config_get(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Return active Schwirl configuration, validation status, ETag, and panel presence."""
    runtime = _get_runtime(hass)
    if runtime is None:
        connection.send_error(msg["id"], "not_loaded", "Schwirl integration is not loaded.")
        return

    store: SchwirlConfigStore = runtime["store"]
    presence: SchwirlPresenceTracker = runtime["presence"]
    sanitized_config = replace_pin_hashes_with_flags(store.config)
    report = validate_config(sanitized_config, known_entity_ids=_known_entity_ids(hass))
    connection.send_result(
        msg["id"],
        {
            "integration_version": INTEGRATION_VERSION,
            "config": sanitized_config,
            "etag": store.etag,
            "api_config_path": API_CONFIG_PATH,
            "validation": report.as_dict(),
            "presence": presence.snapshot_all(),
            "music_assistant_entries": get_active_music_assistant_entries(hass),
            "calendar_entities": discover_calendar_entities(hass),
            "waste_sensor_candidates": discover_waste_sensor_candidates(hass),
        },
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): "schwirl/config/validate",
        vol.Required("config"): dict,
    }
)
@callback
def ws_config_validate(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Validate a candidate Schwirl config live against schema rules and HA states."""
    report = validate_config(msg["config"], known_entity_ids=_known_entity_ids(hass))
    connection.send_result(msg["id"], report.as_dict())


@websocket_api.websocket_command(
    {
        vol.Required("type"): "schwirl/config/save",
        vol.Required("config"): dict,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_config_save(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Validate, atomically save config, sync presence entities, and push live reload."""
    runtime = _get_runtime(hass)
    if runtime is None:
        connection.send_error(msg["id"], "not_loaded", "Schwirl integration is not loaded.")
        return

    store: SchwirlConfigStore = runtime["store"]
    presence: SchwirlPresenceTracker = runtime["presence"]

    candidate = merge_preserved_pin_hashes(msg["config"], store.config)
    report = await store.async_save(
        candidate,
        known_entity_ids=_known_entity_ids(hass),
    )
    if not report.is_valid:
        connection.send_result(
            msg["id"],
            {
                "saved": False,
                "validation": report.as_dict(),
            },
        )
        return

    device_ids = store.profile_device_ids()
    presence.register_profiles(device_ids)
    sync_entities = runtime.get("sync_presence_entities")
    if callable(sync_entities):
        sync_entities(device_ids)

    hass.bus.async_fire(
        EVENT_CONFIG_UPDATED,
        {
            "etag": store.etag,
            "updated_at": store.config.get("updated_at"),
            "device_id": None,
        },
    )

    connection.send_result(
        msg["id"],
        {
            "saved": True,
            "config": replace_pin_hashes_with_flags(store.config),
            "etag": store.etag,
            "validation": report.as_dict(),
        },
    )


@websocket_api.websocket_command({vol.Required("type"): "schwirl/config/reset"})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_config_reset(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Reset Schwirl config to clean built-in starter defaults."""
    runtime = _get_runtime(hass)
    if runtime is None:
        connection.send_error(msg["id"], "not_loaded", "Schwirl integration is not loaded.")
        return

    store: SchwirlConfigStore = runtime["store"]
    default_cfg = build_default_config()
    report = await store.async_save(default_cfg, known_entity_ids=_known_entity_ids(hass))
    hass.bus.async_fire(
        EVENT_CONFIG_UPDATED,
        {"etag": store.etag, "updated_at": store.config.get("updated_at"), "device_id": None},
    )
    connection.send_result(
        msg["id"],
        {
            "saved": report.is_valid,
            "config": replace_pin_hashes_with_flags(store.config),
            "etag": store.etag,
            "validation": report.as_dict(),
        },
    )


@websocket_api.websocket_command({vol.Required("type"): "schwirl/panels/list"})
@callback
def ws_panels_list(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Return configured panels merged with live presence status."""
    runtime = _get_runtime(hass)
    if runtime is None:
        connection.send_error(msg["id"], "not_loaded", "Schwirl integration is not loaded.")
        return

    store: SchwirlConfigStore = runtime["store"]
    presence: SchwirlPresenceTracker = runtime["presence"]
    panels: list[dict[str, Any]] = []
    for profile in store.config.get("profiles", []):
        dev_id = profile.get("device_id", "")
        state = presence.get_state(dev_id)
        panels.append(
            {
                "device_id": dev_id,
                "display_name": profile.get("display_name", dev_id),
                "form_factor": profile.get("form_factor", "expanded"),
                "presence_entity_id": presence_entity_id_for_device(dev_id),
                **state.as_dict(),
            }
        )
    connection.send_result(msg["id"], {"panels": panels})


@websocket_api.websocket_command(
    {
        vol.Required("type"): "schwirl/test/doorbell",
        vol.Optional("camera_entity_id"): str,
    }
)
@websocket_api.require_admin
@callback
def ws_test_doorbell(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Fire a test `kiosk_doorbell_ring` event so all panels preview the doorbell modal."""
    runtime = _get_runtime(hass)
    default_cam = None
    if runtime is not None:
        store: SchwirlConfigStore = runtime["store"]
        default_cam = store.config.get("doorbell", {}).get("default_camera_entity_id")

    camera_id = msg.get("camera_entity_id") or default_cam
    payload: dict[str, Any] = {"source": "schwirl_admin_test"}
    if camera_id:
        payload["camera_entity_id"] = camera_id

    hass.bus.async_fire(EVENT_DOORBELL_RING, payload)
    connection.send_result(msg["id"], {"triggered": True, "payload": payload})


@websocket_api.websocket_command(
    {
        vol.Required("type"): "schwirl/test/reload",
        vol.Optional("device_id"): str,
    }
)
@websocket_api.require_admin
@callback
def ws_test_reload(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Push an immediate `schwirl_config_updated` reload signal to all or one panel."""
    runtime = _get_runtime(hass)
    if runtime is None:
        connection.send_error(msg["id"], "not_loaded", "Schwirl integration is not loaded.")
        return

    store: SchwirlConfigStore = runtime["store"]
    payload = {
        "etag": store.etag,
        "updated_at": store.config.get("updated_at"),
        "device_id": msg.get("device_id") or None,
    }
    hass.bus.async_fire(EVENT_CONFIG_UPDATED, payload)
    connection.send_result(msg["id"], {"pushed": True, "payload": payload})


@websocket_api.websocket_command({vol.Required("type"): "schwirl/dashboard/bootstrap"})
@callback
def ws_dashboard_bootstrap(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Return user-filtered, PIN-sanitized Schwirl config for the Web Dashboard."""
    runtime = _get_runtime(hass)
    if runtime is None:
        connection.send_error(msg["id"], "not_loaded", "Schwirl integration is not loaded.")
        return

    store: SchwirlConfigStore = runtime["store"]
    ha_user = getattr(connection, "user", None)
    prepared_config = prepare_bootstrap_payload(store.config, ha_user, hass)
    user_payload = {
        "id": (str(getattr(ha_user, "id", "") or "").strip() or None)
        if ha_user is not None
        else None,
        "name": (str(getattr(ha_user, "name", "") or "").strip() or None)
        if ha_user is not None
        else None,
        "is_admin": bool(getattr(ha_user, "is_admin", False)) if ha_user is not None else False,
    }
    connection.send_result(
        msg["id"],
        {
            "config": prepared_config,
            "has_global_pin": bool(prepared_config.get("has_global_pin", False)),
            "music_assistant_entries": get_active_music_assistant_entries(hass),
            "integration_version": INTEGRATION_VERSION,
            "user": user_payload,
        },
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): "schwirl/dashboard/call_service",
        vol.Required("device_id"): str,
        vol.Required("domain"): str,
        vol.Required("service"): str,
        vol.Optional("service_data"): dict,
        vol.Optional("target"): dict,
        vol.Optional("return_response", default=False): bool,
    }
)
@websocket_api.async_response
async def ws_dashboard_call_service(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Execute a Home Assistant service call scoped to an accessible Schwirl profile."""
    runtime = _get_runtime(hass)
    if runtime is None:
        connection.send_error(msg["id"], "not_loaded", "Schwirl integration is not loaded.")
        return

    device_id = msg["device_id"].strip()
    domain = msg["domain"].strip().lower()
    service = msg["service"].strip().lower()
    if not device_id or not domain or not service:
        connection.send_error(
            msg["id"],
            "invalid_format",
            "device_id, domain, and service must be non-empty strings.",
        )
        return

    store: SchwirlConfigStore = runtime["store"]
    raw_config = store.config
    ha_user = getattr(connection, "user", None)
    filtered = filter_config_for_user(raw_config, ha_user)
    profile = next(
        (
            p
            for p in filtered.get("profiles", [])
            if isinstance(p, dict)
            and isinstance(p.get("device_id"), str)
            and p["device_id"].strip() == device_id
        ),
        None,
    )
    if profile is None:
        connection.send_error(
            msg["id"],
            "unauthorized",
            f"Profile '{device_id}' is not accessible for the current user.",
        )
        return

    is_admin = bool(getattr(ha_user, "is_admin", False)) if ha_user is not None else False
    is_restricted = (not is_admin) and user_has_explicit_restricted_assignment(raw_config, ha_user)
    enforce_scope = bool(profile.get("enforce_entity_scope", False)) or is_restricted

    service_data = dict(msg.get("service_data") or {})
    target = dict(msg.get("target") or {})
    if enforce_scope:
        scope = build_profile_scope(profile, raw_config, hass)
        error_reason = scope.check_call(domain, service, service_data, target)
        if error_reason is not None:
            connection.send_error(msg["id"], "unauthorized", error_reason)
            return

    context = connection.context(msg) if hasattr(connection, "context") else None
    try:
        result = await hass.services.async_call(
            domain,
            service,
            service_data,
            target=target or None,
            blocking=True,
            context=context,
            return_response=bool(msg.get("return_response", False)),
        )
    except Exception as err:
        connection.send_error(msg["id"], "service_call_failed", str(err))
        return

    connection.send_result(msg["id"], {"response": result})


@websocket_api.websocket_command(
    {
        vol.Required("type"): "schwirl/verify_pin",
        vol.Required("pin"): str,
        vol.Optional("device_id"): _accept_any,
    }
)
@websocket_api.async_response
async def ws_verify_pin(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Verify a kiosk unlock PIN against profile or global PBKDF2 hash with rate limiting."""
    runtime = _get_runtime(hass)
    if runtime is None:
        connection.send_error(msg["id"], "not_loaded", "Schwirl integration is not loaded.")
        return

    store: SchwirlConfigStore = runtime["store"]
    raw_config = store.config
    device_id_raw = msg.get("device_id")
    device_id = (
        device_id_raw.strip()
        if isinstance(device_id_raw, str) and device_id_raw.strip()
        else None
    )

    target_hash: str | None = None
    rate_key: tuple[str, ...] = ("global",)
    if device_id is not None:
        for profile in raw_config.get("profiles", []):
            if (
                isinstance(profile, dict)
                and isinstance(profile.get("device_id"), str)
                and profile["device_id"].strip() == device_id
            ):
                p_hash = profile.get("kiosk_pin_hash")
                if isinstance(p_hash, str) and p_hash.strip():
                    target_hash = p_hash
                    rate_key = ("profile", device_id)
                break
    if target_hash is None:
        g_hash = raw_config.get("kiosk_pin_hash")
        if isinstance(g_hash, str) and g_hash.strip():
            target_hash = g_hash
            rate_key = ("global",)

    if target_hash is None:
        connection.send_result(
            msg["id"],
            {"valid": False, "locked_seconds": 0, "configured": False},
        )
        return

    locked = _PIN_RATE_LIMITER.locked_seconds(rate_key)
    if locked > 0:
        connection.send_result(
            msg["id"],
            {"valid": False, "locked_seconds": locked, "configured": True},
        )
        return

    verified = await hass.async_add_executor_job(verify_pin, msg["pin"], target_hash)
    if verified:
        _PIN_RATE_LIMITER.record_success(rate_key)
        connection.send_result(
            msg["id"],
            {"valid": True, "locked_seconds": 0, "configured": True},
        )
        return

    locked_now = _PIN_RATE_LIMITER.record_failure(rate_key)
    connection.send_result(
        msg["id"],
        {"valid": False, "locked_seconds": locked_now, "configured": True},
    )


@websocket_api.websocket_command({vol.Required("type"): "schwirl/users/list"})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_users_list(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Return active non-system Home Assistant users for profile room isolation."""
    auth = getattr(hass, "auth", None)
    raw_users = (
        await auth.async_get_users()
        if auth is not None and hasattr(auth, "async_get_users")
        else []
    )
    users: list[dict[str, Any]] = []
    for user_obj in raw_users:
        if not getattr(user_obj, "is_active", True):
            continue
        if getattr(user_obj, "system_generated", False):
            continue
        user_id = str(getattr(user_obj, "id", "") or "").strip()
        if not user_id:
            continue
        raw_name = getattr(user_obj, "name", None)
        users.append(
            {
                "id": user_id,
                "name": raw_name.strip() if isinstance(raw_name, str) and raw_name.strip() else user_id,
                "is_admin": bool(getattr(user_obj, "is_admin", False)),
            }
        )
    users.sort(key=lambda item: (not item["is_admin"], item["name"].lower(), item["id"]))
    connection.send_result(msg["id"], {"users": users})


@websocket_api.websocket_command(
    {
        vol.Required("type"): "schwirl/pin/set",
        vol.Required("pin"): _accept_any,
        vol.Optional("device_id"): _accept_any,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_pin_set(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Set or clear the global or per-profile kiosk PIN hash atomically."""
    runtime = _get_runtime(hass)
    if runtime is None:
        connection.send_error(msg["id"], "not_loaded", "Schwirl integration is not loaded.")
        return

    pin_raw = msg.get("pin")
    device_id_raw = msg.get("device_id")
    device_id = (
        device_id_raw.strip()
        if isinstance(device_id_raw, str) and device_id_raw.strip()
        else None
    )

    new_hash: str | None
    if pin_raw is None or (isinstance(pin_raw, str) and pin_raw == ""):
        new_hash = None
    elif not isinstance(pin_raw, str):
        connection.send_error(msg["id"], "invalid_pin", "PIN must be a string or null.")
        return
    else:
        try:
            new_hash = await hass.async_add_executor_job(hash_pin, pin_raw)
        except ValueError as err:
            connection.send_error(msg["id"], "invalid_pin", str(err))
            return

    store: SchwirlConfigStore = runtime["store"]
    candidate = store.config
    target_has_pin = False
    if device_id is not None:
        matched_profile = next(
            (
                p
                for p in candidate.get("profiles", [])
                if isinstance(p, dict)
                and isinstance(p.get("device_id"), str)
                and p["device_id"].strip() == device_id
            ),
            None,
        )
        if matched_profile is None:
            connection.send_error(
                msg["id"],
                "profile_not_found",
                f"Profile '{device_id}' was not found.",
            )
            return
        if new_hash is None:
            matched_profile.pop("kiosk_pin_hash", None)
            target_has_pin = False
        else:
            matched_profile["kiosk_pin_hash"] = new_hash
            target_has_pin = True
    else:
        if new_hash is None:
            candidate.pop("kiosk_pin_hash", None)
        else:
            candidate["kiosk_pin_hash"] = new_hash

    report = await store.async_save(candidate, known_entity_ids=_known_entity_ids(hass))
    if not report.is_valid:
        connection.send_error(msg["id"], "save_failed", "; ".join(report.errors))
        return

    has_global_pin = bool(
        isinstance(store.config.get("kiosk_pin_hash"), str)
        and store.config["kiosk_pin_hash"].strip()
    )
    connection.send_result(
        msg["id"],
        {
            "ok": True,
            "has_global_pin": has_global_pin,
            "device_id": device_id,
            "has_pin": target_has_pin if device_id is not None else has_global_pin,
        },
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): "schwirl/kiosk/pairing/create",
        vol.Required("device_id"): str,
        vol.Required("name"): str,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_kiosk_pairing_create(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Create a short-lived single-use kiosk pairing code bound to a profile."""
    runtime = _get_runtime(hass)
    if runtime is None or "kiosk_registry" not in runtime:
        connection.send_error(msg["id"], "not_loaded", "Schwirl integration is not loaded.")
        return

    device_id = msg["device_id"].strip()
    if not device_id:
        connection.send_error(msg["id"], "invalid_format", "device_id must be a non-empty string.")
        return

    store: SchwirlConfigStore = runtime["store"]
    matched_profile = next(
        (
            p
            for p in store.config.get("profiles", [])
            if isinstance(p, dict)
            and isinstance(p.get("device_id"), str)
            and p["device_id"].strip() == device_id
        ),
        None,
    )
    if matched_profile is None:
        connection.send_error(
            msg["id"],
            "profile_not_found",
            f"Profile '{device_id}' was not found.",
        )
        return

    registry: KioskDeviceRegistry = runtime["kiosk_registry"]
    ha_user = getattr(connection, "user", None)
    created_by = (
        str(getattr(ha_user, "id", "") or "").strip() or None
        if ha_user is not None
        else None
    )
    raw_name = msg.get("name", "")
    clean_name = (
        raw_name.strip()
        if isinstance(raw_name, str) and raw_name.strip()
        else str(matched_profile.get("display_name") or device_id)
    )

    try:
        code, expires_at = await registry.async_create_pairing(
            device_id,
            clean_name,
            created_by=created_by,
        )
    except ValueError as err:
        connection.send_error(msg["id"], "too_many_pending", str(err))
        return

    connection.send_result(
        msg["id"],
        {
            "code": code,
            "expires_at": expires_at,
            "pair_url": f"/schwirl_panel/app/index.html?pair={code}",
        },
    )


@websocket_api.websocket_command({vol.Required("type"): "schwirl/kiosk/devices/list"})
@websocket_api.require_admin
@callback
def ws_kiosk_devices_list(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """List paired kiosk devices enriched with online status from SchwirlPresenceTracker."""
    runtime = _get_runtime(hass)
    if runtime is None or "kiosk_registry" not in runtime:
        connection.send_error(msg["id"], "not_loaded", "Schwirl integration is not loaded.")
        return

    registry: KioskDeviceRegistry = runtime["kiosk_registry"]
    presence: SchwirlPresenceTracker = runtime["presence"]
    devices: list[dict[str, Any]] = []
    for dev in registry.list_devices():
        profile_id = dev["profile_device_id"]
        online = bool(presence.get_state(profile_id).is_online)
        devices.append(
            {
                "id": dev["id"],
                "name": dev["name"],
                "profile_device_id": profile_id,
                "online": online,
                "last_seen_at": dev.get("last_seen_at"),
                "created_at": dev["created_at"],
            }
        )
    connection.send_result(msg["id"], {"devices": devices})


@websocket_api.websocket_command(
    {
        vol.Required("type"): "schwirl/kiosk/devices/revoke",
        vol.Required("kiosk_id"): str,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_kiosk_devices_revoke(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Revoke a paired kiosk device token and terminate any active WebSocket session."""
    runtime = _get_runtime(hass)
    if runtime is None or "kiosk_registry" not in runtime:
        connection.send_error(msg["id"], "not_loaded", "Schwirl integration is not loaded.")
        return

    kiosk_id = msg["kiosk_id"].strip()
    if not kiosk_id:
        connection.send_error(msg["id"], "invalid_format", "kiosk_id must be a non-empty string.")
        return

    registry: KioskDeviceRegistry = runtime["kiosk_registry"]
    revoked = await registry.async_revoke(kiosk_id)
    if not revoked:
        connection.send_error(
            msg["id"],
            "not_found",
            f"Kiosk device '{kiosk_id}' was not found.",
        )
        return

    connection.send_result(msg["id"], {"revoked": True, "kiosk_id": kiosk_id})


@websocket_api.websocket_command(
    {
        vol.Required("type"): "schwirl/kiosk/devices/rename",
        vol.Required("kiosk_id"): str,
        vol.Required("name"): str,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_kiosk_devices_rename(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Rename a paired kiosk device."""
    runtime = _get_runtime(hass)
    if runtime is None or "kiosk_registry" not in runtime:
        connection.send_error(msg["id"], "not_loaded", "Schwirl integration is not loaded.")
        return

    kiosk_id = msg["kiosk_id"].strip()
    if not kiosk_id:
        connection.send_error(msg["id"], "invalid_format", "kiosk_id must be a non-empty string.")
        return

    registry: KioskDeviceRegistry = runtime["kiosk_registry"]
    try:
        updated = await registry.async_rename(kiosk_id, msg["name"])
    except ValueError as err:
        connection.send_error(msg["id"], "invalid_name", str(err))
        return

    if updated is None:
        connection.send_error(
            msg["id"],
            "not_found",
            f"Kiosk device '{kiosk_id}' was not found.",
        )
        return

    connection.send_result(msg["id"], {"device": updated})
