/**
 * Shared DOM, HTML-escaping, and Home Assistant entity lookup helpers for the Schwirl editor.
 */

import { t } from "./i18n.js";

export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * Returns sorted Home Assistant entities matching one or more allowed domains.
 * @param {object|null} hass
 * @param {string[]|null} domains
 * @returns {Array<{entity_id: string, name: string, state: string}>}
 */
export function getEntitiesByDomain(hass, domains = null) {
  if (!hass || !hass.states) return [];
  const allowed = domains ? new Set(domains) : null;
  const list = [];
  for (const [entityId, stateObj] of Object.entries(hass.states)) {
    const domain = entityId.split(".")[0];
    if (allowed && !allowed.has(domain)) continue;
    const friendly = stateObj?.attributes?.friendly_name || entityId;
    list.push({
      entity_id: entityId,
      name: friendly,
      state: stateObj?.state ?? "unknown",
    });
  }
  list.sort((a, b) => a.entity_id.localeCompare(b.entity_id));
  return list;
}

/**
 * Renders a native `<datalist>` for fast domain-filtered Home Assistant entity autocomplete.
 */
export function renderEntityDatalist(listId, hass, domains) {
  const entities = getEntitiesByDomain(hass, domains);
  const options = entities
    .map(
      (e) =>
        `<option value="${escapeHtml(e.entity_id)}">${escapeHtml(e.name)} (${escapeHtml(e.state)})</option>`
    )
    .join("");
  return `<datalist id="${escapeHtml(listId)}">${options}</datalist>`;
}

export const TILE_TYPE_DOMAINS = {
  light: ["light"],
  climate: ["climate"],
  switch: ["switch", "input_boolean"],
  scene: ["scene", "script"],
  media: ["media_player"],
  camera: ["camera"],
  weather_clock: ["weather"],
  intercom_shortcut: [],
  calendar: ["calendar"],
};

export const TILE_TYPES = [
  "light",
  "climate",
  "switch",
  "scene",
  "media",
  "camera",
  "weather_clock",
  "intercom_shortcut",
  "calendar",
];

export const TILE_TYPE_LABELS = {
  light: "Light",
  climate: "Climate / Thermostat",
  switch: "Switch / Outlet",
  scene: "Scene",
  media: "Media Player",
  camera: "Camera Snapshot",
  weather_clock: "Weather & Clock",
  intercom_shortcut: "Intercom Shortcut",
  calendar: "Calendar & Waste",
};

/**
 * Return localized label for a Schwirl tile type.
 * @param {string} type
 * @param {"en"|"de"} [lang]
 * @returns {string}
 */
export function getTileTypeLabel(type, lang = "en") {
  const key = `tile_type.${type}`;
  const translated = t(key, lang);
  return translated === key ? (TILE_TYPE_LABELS[type] || type) : translated;
}

/**
 * Return ordered `[type, localizedLabel]` pairs for all supported Schwirl tile types.
 * @param {"en"|"de"} [lang]
 * @returns {Array<[string, string]>}
 */
export function getTileTypeEntries(lang = "en") {
  return TILE_TYPES.map((type) => [type, getTileTypeLabel(type, lang)]);
}

export function createDefaultTile(type, index, lang = "en") {
  const suffix = `${Date.now().toString(36).slice(-4)}_${index}`;
  switch (type) {
    case "light":
      return {
        type: "light",
        id: `light_${suffix}`,
        label: t("tile_default.light", lang),
        entity_id: "light.living_room",
        icon: "lightbulb",
        column_span: 1,
        supports_dimming: true,
        supports_color_temp: true,
      };
    case "climate":
      return {
        type: "climate",
        id: `climate_${suffix}`,
        label: t("tile_default.climate", lang),
        entity_id: "climate.living_room",
        icon: "thermostat",
        column_span: 2,
        min_temp_c: 16.0,
        max_temp_c: 28.0,
        step_c: 0.5,
      };
    case "switch":
      return {
        type: "switch",
        id: `switch_${suffix}`,
        label: t("tile_default.switch", lang),
        entity_id: "switch.outlet",
        icon: "power",
        column_span: 1,
      };
    case "scene":
      return {
        type: "scene",
        id: `scene_${suffix}`,
        label: t("tile_default.scene", lang),
        entity_id: "scene.evening",
        icon: "auto_awesome",
        column_span: 1,
      };
    case "media":
      return {
        type: "media",
        id: `media_${suffix}`,
        label: t("tile_default.media", lang),
        entity_id: "media_player.living_room",
        icon: "music_note",
        column_span: 2,
        music_assistant_enabled: true,
        group_members: [],
        quick_presets: [],
      };
    case "camera":
      return {
        type: "camera",
        id: `camera_${suffix}`,
        label: t("tile_default.camera", lang),
        entity_id: "camera.front_door",
        stream_type: "hls",
        snapshot_interval_seconds: 10,
        icon: "videocam",
        column_span: 2,
      };
    case "weather_clock":
      return {
        type: "weather_clock",
        id: `clock_${suffix}`,
        label: t("tile_default.weather_clock", lang),
        weather_entity_id: null,
        indoor_temp_entity_id: null,
        use_24h_clock: true,
        column_span: 2,
      };
    case "calendar":
      return {
        type: "calendar",
        id: `calendar_${suffix}`,
        label: t("tile_default.calendar", lang),
        icon: "calendar_month",
        column_span: 2,
        calendars: [],
        waste_sensors: [],
        days_ahead: 14,
        max_preview_events: 4,
        show_waste_banner: true,
      };
    case "intercom_shortcut":
    default:
      return {
        type: "intercom_shortcut",
        id: `intercom_${suffix}`,
        label: t("tile_default.intercom_shortcut", lang),
        action: "broadcast",
        target_device_id: null,
        icon: "campaign",
        column_span: 1,
      };
  }
}
