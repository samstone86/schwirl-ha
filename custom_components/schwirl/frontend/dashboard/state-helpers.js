/**
 * Pure state, theme, viewport, calendar, and waste-collection helpers for the Schwirl Web Dashboard.
 * Logic matches Android KioskTheme.kt, CalendarClient.kt, and WasteCollectionParser.kt 1:1.
 */

const HEX_COLOR_REGEX = /^#([0-9A-Fa-f]{6})$/;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const GERMAN_DATE_REGEX = /^\d{2}\.\d{2}\.\d{4}$/;
const BARE_INT_REGEX = /^\d{1,3}$/;
const IN_DAYS_REGEX = /^(?:(.*?)\s+)?in\s+(\d+)\s+(?:days?|tag(?:en|e)?)$/i;
const TODAY_REGEX = /^(?:(.*?)\s+)?(?:today|heute)!?$/i;
const TOMORROW_REGEX = /^(?:(.*?)\s+)?(?:tomorrow|morgen)!?$/i;

const COLOR_RESIDUAL = "#455A64";
const COLOR_YELLOW = "#F9A825";
const COLOR_PAPER = "#1565C0";
const COLOR_ORGANIC = "#2E7D32";
const COLOR_GLASS = "#00897B";
const COLOR_FALLBACK = "#5C6BC0";

const RESIDUAL_KEYWORDS = [
  "restmüll",
  "restmuell",
  "restabfall",
  "hausmüll",
  "hausmuell",
  "residual",
  "black",
  "schwarz",
  "graue tonne",
  "general waste",
  "trash",
];

const YELLOW_KEYWORDS = [
  "gelber",
  "gelbe",
  "yellow",
  "plastik",
  "plastic",
  "wertstoff",
  "packaging",
  "verpackung",
  "leichtverpackung",
  "lvp",
  "kunststoff",
];

const PAPER_KEYWORDS = [
  "altpapier",
  "papier",
  "paper",
  "pappe",
  "karton",
  "cardboard",
  "blue",
  "blau",
];

const ORGANIC_KEYWORDS = [
  "biomüll",
  "biomuell",
  "biotonne",
  "bio",
  "organic",
  "compost",
  "kompost",
  "braun",
  "grün",
  "gruen",
  "green",
  "garden",
  "yard",
];

const GLASS_KEYWORDS = ["altglas", "glas", "glass"];

const WASTE_ENTITY_KEYWORDS = [
  "waste",
  "abfall",
  "muell",
  "müll",
  "tonne",
  "restmull",
  "restmüll",
  "biomull",
  "biomüll",
  "gelber",
  "papier",
  "recycling",
  "garbage",
  "entsorgung",
];

const AUTO_CALENDAR_PALETTE = [
  "#4285F4",
  "#7E57C2",
  "#00897B",
  "#EF6C00",
  "#C2185B",
  "#0277BD",
  "#558B2F",
  "#6D4C41",
];

/**
 * Escape HTML special characters before interpolating untrusted values into HTML strings.
 * @param {unknown} str
 * @returns {string}
 */
export function escapeHtml(str) {
  if (str === null || str === undefined) {
    return "";
  }
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Resolve effective theme ("day" | "night") following Android ThemeMode priority:
 * manualOverride > themeConfig.mode > theme_entity_id > lux_sensor_entity_id > clock schedule.
 * @param {object|null|undefined} themeConfig
 * @param {Record<string, any>|null|undefined} states
 * @param {string|null|undefined} manualOverride
 * @param {Date} [now]
 * @returns {"day"|"night"}
 */
export function resolveEffectiveTheme(themeConfig, states, manualOverride, now = new Date()) {
  if (manualOverride === "day" || manualOverride === "night") {
    return manualOverride;
  }
  const cfg = themeConfig && typeof themeConfig === "object" ? themeConfig : {};
  if (cfg.mode === "day" || cfg.mode === "night") {
    return cfg.mode;
  }

  const stateMap = states && typeof states === "object" ? states : {};

  if (typeof cfg.theme_entity_id === "string" && cfg.theme_entity_id.trim()) {
    const raw = String(stateMap[cfg.theme_entity_id.trim()]?.state ?? "").trim().toLowerCase();
    if (raw === "night" || raw === "dark" || raw === "below_horizon") {
      return "night";
    }
    if (raw === "day" || raw === "light" || raw === "above_horizon") {
      return "day";
    }
  }

  if (typeof cfg.lux_sensor_entity_id === "string" && cfg.lux_sensor_entity_id.trim()) {
    const rawLux = stateMap[cfg.lux_sensor_entity_id.trim()]?.state;
    const lux = typeof rawLux === "number" ? rawLux : Number.parseFloat(String(rawLux ?? ""));
    if (Number.isFinite(lux)) {
      const threshold = Number.isFinite(Number(cfg.night_lux_threshold))
        ? Number(cfg.night_lux_threshold)
        : 30;
      return lux <= threshold ? "night" : "day";
    }
  }

  const dayStart = Number.isInteger(cfg.day_start_hour) ? cfg.day_start_hour : 7;
  const nightStart = Number.isInteger(cfg.night_start_hour) ? cfg.night_start_hour : 21;
  const hour = now instanceof Date ? now.getHours() : new Date().getHours();

  if (dayStart === nightStart) {
    return "day";
  }
  if (dayStart < nightStart) {
    return hour >= dayStart && hour < nightStart ? "day" : "night";
  }
  return hour >= dayStart || hour < nightStart ? "day" : "night";
}

function parseHexRgb(hex) {
  if (typeof hex !== "string") {
    return null;
  }
  const match = HEX_COLOR_REGEX.exec(hex.trim());
  if (!match) {
    return null;
  }
  const val = Number.parseInt(match[1], 16);
  return {
    r: (val >> 16) & 255,
    g: (val >> 8) & 255,
    b: val & 255,
  };
}

function lerpRgbHex(rgbA, rgbB, fraction) {
  const t = Math.max(0, Math.min(1, fraction));
  const r = Math.round(rgbA.r + (rgbB.r - rgbA.r) * t);
  const g = Math.round(rgbA.g + (rgbB.g - rgbA.g) * t);
  const b = Math.round(rgbA.b + (rgbB.b - rgbA.b) * t);
  const toHex = (n) => n.toString(16).padStart(2, "0").toUpperCase();
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/**
 * Apply or clear tinted M3 primary & primary-container CSS variables on `rootEl.style`
 * matching Android `KioskTheme.kt` `applyAccentSeed`.
 * @param {HTMLElement|null|undefined} rootEl
 * @param {string|null|undefined} hexColor
 * @param {"day"|"night"} themeMode
 */
export function applyAccentSeed(rootEl, hexColor, themeMode) {
  if (!rootEl || !rootEl.style) {
    return;
  }
  const seed = parseHexRgb(hexColor);
  if (!seed) {
    rootEl.style.removeProperty("--md-primary");
    rootEl.style.removeProperty("--md-on-primary");
    rootEl.style.removeProperty("--md-primary-container");
    rootEl.style.removeProperty("--md-on-primary-container");
    return;
  }

  const white = { r: 255, g: 255, b: 255 };
  const black = { r: 0, g: 0, b: 0 };

  if (themeMode === "night") {
    rootEl.style.setProperty("--md-primary", lerpRgbHex(seed, white, 0.35));
    rootEl.style.setProperty("--md-on-primary", "#0A1418");
    rootEl.style.setProperty("--md-primary-container", lerpRgbHex(seed, black, 0.45));
    rootEl.style.setProperty("--md-on-primary-container", lerpRgbHex(seed, white, 0.8));
  } else {
    rootEl.style.setProperty("--md-primary", lerpRgbHex(seed, black, 0.15));
    rootEl.style.setProperty("--md-on-primary", "#FFFFFF");
    rootEl.style.setProperty("--md-primary-container", lerpRgbHex(seed, white, 0.78));
    rootEl.style.setProperty("--md-on-primary-container", lerpRgbHex(seed, black, 0.72));
  }
}

/**
 * Classify viewport width in px into Material 3 window size class.
 * @param {number} widthPx
 * @returns {"compact"|"medium"|"expanded"}
 */
export function resolveViewportClass(widthPx) {
  const width = Number(widthPx) || 0;
  if (width < 600) {
    return "compact";
  }
  if (width < 840) {
    return "medium";
  }
  return "expanded";
}

/**
 * Compute responsive layout flags for the Media + Music Assistant sheet.
 * @param {number} widthPx
 * @returns {{ twoColumn: boolean, compactTabs: boolean }}
 */
export function resolveMediaSheetMetrics(widthPx) {
  const width = Number(widthPx) || 0;
  return {
    twoColumn: width >= 700,
    compactTabs: width <= 460,
  };
}

/**
 * Compute responsive layout flags for the Calendar & Waste sheet.
 * @param {number} widthPx
 * @returns {{ twoColumn: boolean, compactTabs: boolean }}
 */
export function resolveCalendarSheetMetrics(widthPx) {
  const width = Number(widthPx) || 0;
  return {
    twoColumn: width >= 700,
    compactTabs: width <= 460,
  };
}

/**
 * Localize a Home Assistant entity state into a user-facing display string.
 * @param {string|null|undefined} domain
 * @param {string|null|undefined} state
 * @param {Record<string, any>|null|undefined} attrs
 * @param {(key: string, vars?: Record<string, unknown>) => string} t
 * @returns {string}
 */
export function localizeHaState(domain, state, attrs, t) {
  const translate = typeof t === "function" ? t : (k) => k;
  const raw = String(state ?? "").trim();
  const lower = raw.toLowerCase();

  if (!raw || lower === "unknown") {
    return translate("state.unknown");
  }
  if (lower === "unavailable") {
    return translate("state.unavailable");
  }

  if (domain === "weather") {
    const weatherKey = `weather.${lower.replace(/-/g, "_")}`;
    const localized = translate(weatherKey);
    if (localized !== weatherKey) {
      return localized;
    }
  }

  if (domain === "climate") {
    const modeKey = `climate.mode_${lower}`;
    const localized = translate(modeKey);
    if (localized !== modeKey) {
      return localized;
    }
  }

  if (domain === "light" && lower === "on") {
    const brightness = Number(attrs?.brightness);
    if (Number.isFinite(brightness) && brightness > 0) {
      const pct = Math.max(1, Math.min(100, Math.round((brightness / 255) * 100)));
      return translate("tile.light_on", { pct });
    }
  }

  const stateKey = `state.${lower}`;
  const localizedState = translate(stateKey);
  if (localizedState !== stateKey) {
    return localizedState;
  }

  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

/* ---------------- Date & Calendar / Waste Helpers ---------------- */

function toLocalNoon(year, monthIndex, day) {
  return new Date(year, monthIndex, day, 12, 0, 0, 0);
}

function formatLocalIsoDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function todayLocalNoon(now = new Date()) {
  const ref = now instanceof Date ? now : new Date(now);
  return toLocalNoon(ref.getFullYear(), ref.getMonth(), ref.getDate());
}

function addDaysIso(baseNoon, days) {
  const copy = new Date(baseNoon.getTime());
  copy.setDate(copy.getDate() + days);
  return formatLocalIsoDate(copy);
}

function parseIsoDateNoon(dateStr) {
  if (typeof dateStr !== "string") {
    return null;
  }
  const trimmed = dateStr.trim();
  const isoPrefix = trimmed.length >= 10 && ISO_DATE_REGEX.test(trimmed.slice(0, 10))
    ? trimmed.slice(0, 10)
    : trimmed;

  if (ISO_DATE_REGEX.test(isoPrefix)) {
    const [y, m, d] = isoPrefix.split("-").map((n) => Number.parseInt(n, 10));
    const dt = toLocalNoon(y, m - 1, d);
    if (dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d) {
      return dt;
    }
    return null;
  }

  if (GERMAN_DATE_REGEX.test(trimmed)) {
    const [d, m, y] = trimmed.split(".").map((n) => Number.parseInt(n, 10));
    const dt = toLocalNoon(y, m - 1, d);
    if (dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d) {
      return dt;
    }
    return null;
  }

  return null;
}

function diffDaysLocal(todayNoon, targetNoon) {
  const msPerDay = 86_400_000;
  return Math.round((targetNoon.getTime() - todayNoon.getTime()) / msPerDay);
}

function formatEntityFallbackLabel(entityId) {
  const raw = String(entityId || "");
  const dotIdx = raw.indexOf(".");
  const suffix = dotIdx >= 0 ? raw.slice(dotIdx + 1) : raw;
  const parts = suffix.split(/[_\-\s]+/).filter(Boolean);
  if (parts.length === 0) {
    return raw;
  }
  return parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(" ");
}

function matchKnownBinColorHex(title) {
  const norm = String(title || "").trim().toLowerCase();
  if (!norm) {
    return null;
  }
  if (RESIDUAL_KEYWORDS.some((kw) => norm.includes(kw))) return COLOR_RESIDUAL;
  if (YELLOW_KEYWORDS.some((kw) => norm.includes(kw))) return COLOR_YELLOW;
  if (PAPER_KEYWORDS.some((kw) => norm.includes(kw))) return COLOR_PAPER;
  if (ORGANIC_KEYWORDS.some((kw) => norm.includes(kw))) return COLOR_ORGANIC;
  if (GLASS_KEYWORDS.some((kw) => norm.includes(kw))) return COLOR_GLASS;
  return null;
}

function resolveBinColorHex(title, configuredColorHex) {
  if (typeof configuredColorHex === "string" && configuredColorHex.trim()) {
    return configuredColorHex.trim();
  }
  return matchKnownBinColorHex(title) || COLOR_FALLBACK;
}

function resolveBinIcon(title, configuredIcon) {
  if (typeof configuredIcon === "string" && configuredIcon.trim()) {
    return configuredIcon.trim();
  }
  const norm = String(title || "").trim().toLowerCase();
  if (ORGANIC_KEYWORDS.some((kw) => norm.includes(kw))) return "compost";
  if (
    YELLOW_KEYWORDS.some((kw) => norm.includes(kw)) ||
    PAPER_KEYWORDS.some((kw) => norm.includes(kw)) ||
    GLASS_KEYWORDS.some((kw) => norm.includes(kw))
  ) {
    return "recycling";
  }
  return "delete";
}

function extractTypesList(rawValue) {
  if (rawValue === null || rawValue === undefined) {
    return [];
  }
  if (Array.isArray(rawValue)) {
    return rawValue
      .map((item) => (typeof item === "string" ? item.trim() : String(item ?? "").trim()))
      .filter(Boolean);
  }
  if (typeof rawValue === "string") {
    const trimmed = rawValue.trim();
    if (!trimmed) {
      return [];
    }
    if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          return parsed.map((v) => String(v ?? "").trim()).filter(Boolean);
        }
      } catch (_err) {
        // Fall back to delimited string split below.
      }
    }
    return trimmed
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

function isAutoDiscoverableWasteSensor(entityObj) {
  const entityId = String(entityObj?.entity_id || "");
  if (!entityId.startsWith("sensor.")) {
    return false;
  }
  const attrs = entityObj?.attributes && typeof entityObj.attributes === "object"
    ? entityObj.attributes
    : {};
  if ("daysTo" in attrs || "days_to" in attrs || "types" in attrs) {
    return true;
  }
  const hasIsoKey = Object.keys(attrs).some((k) => ISO_DATE_REGEX.test(k.trim()));
  if (hasIsoKey) {
    const friendly = String(attrs.friendly_name ?? "").toLowerCase();
    const haystack = `${entityId.toLowerCase()} ${friendly}`;
    return WASTE_ENTITY_KEYWORDS.some((kw) => haystack.includes(kw));
  }
  return false;
}

function parseIntAttr(val) {
  if (typeof val === "boolean" || val === null || val === undefined) {
    return null;
  }
  if (typeof val === "number" && Number.isFinite(val)) {
    return Math.trunc(val);
  }
  if (typeof val === "string" && /^-?\d+$/.test(val.trim())) {
    return Number.parseInt(val.trim(), 10);
  }
  return null;
}

function parseWasteSensorEntries(source, entityObj, todayNoon) {
  const attrs = entityObj?.attributes && typeof entityObj.attributes === "object"
    ? entityObj.attributes
    : {};
  const fallbackLabel =
    (typeof source.label === "string" && source.label.trim()) ||
    (typeof attrs.friendly_name === "string" && attrs.friendly_name.trim()) ||
    formatEntityFallbackLabel(source.entity_id);

  // Format 1: ISO date keys in attributes
  const isoEntries = [];
  for (const [key, val] of Object.entries(attrs)) {
    const trimmedKey = key.trim();
    if (!ISO_DATE_REGEX.test(trimmedKey)) continue;
    const dateNoon = parseIsoDateNoon(trimmedKey);
    if (!dateNoon) continue;
    const daysTo = diffDaysLocal(todayNoon, dateNoon);
    const dateIso = formatLocalIsoDate(dateNoon);
    const types = extractTypesList(val);
    const resolvedTypes = types.length > 0 ? types : [fallbackLabel];
    const multiType = resolvedTypes.length > 1;
    for (const typeTitle of resolvedTypes) {
      isoEntries.push({
        id: `${source.entity_id}|${dateIso}|${typeTitle}`,
        label: typeTitle,
        dateIso,
        daysTo,
        colorHex: resolveBinColorHex(typeTitle, multiType && !source.color_hex ? null : source.color_hex),
        icon: resolveBinIcon(typeTitle, source.icon),
        sourceEntityId: source.entity_id,
        isFromCalendar: false,
      });
    }
  }
  if (isoEntries.length > 0) {
    return isoEntries;
  }

  // Format 2: Structured attributes (daysTo / days_to, date / next_date, types)
  const rawDaysTo = parseIntAttr(attrs.daysTo) ?? parseIntAttr(attrs.days_to);
  const rawDateStr =
    (typeof attrs.date === "string" && attrs.date.trim()) ||
    (typeof attrs.next_date === "string" && attrs.next_date.trim()) ||
    null;
  const parsedDate = rawDateStr ? parseIsoDateNoon(rawDateStr) : null;

  if (parsedDate || rawDaysTo !== null) {
    const resolvedDate = parsedDate || toLocalNoon(
      todayNoon.getFullYear(),
      todayNoon.getMonth(),
      todayNoon.getDate() + rawDaysTo
    );
    const resolvedDaysTo = parsedDate
      ? (rawDaysTo ?? diffDaysLocal(todayNoon, parsedDate))
      : rawDaysTo;
    const dateIso = formatLocalIsoDate(resolvedDate);
    const types = extractTypesList(attrs.types);
    const resolvedTypes = types.length > 0 ? types : [fallbackLabel];
    const multiType = resolvedTypes.length > 1;
    return resolvedTypes.map((typeTitle) => ({
      id: `${source.entity_id}|${dateIso}|${typeTitle}`,
      label: typeTitle,
      dateIso,
      daysTo: resolvedDaysTo,
      colorHex: resolveBinColorHex(typeTitle, multiType && !source.color_hex ? null : source.color_hex),
      icon: resolveBinIcon(typeTitle, source.icon),
      sourceEntityId: source.entity_id,
      isFromCalendar: false,
    }));
  }

  // Format 3: State fallback (JSON list, ISO/DE date, bare integer, today/tomorrow/in N days)
  const state = String(entityObj?.state ?? "").trim();
  const stateLower = state.toLowerCase();
  if (!state || stateLower === "unavailable" || stateLower === "unknown") {
    return [];
  }

  if (state.startsWith("[") && state.endsWith("]")) {
    try {
      const parsed = JSON.parse(state);
      if (Array.isArray(parsed)) {
        const listEntries = [];
        for (const item of parsed) {
          if (item && typeof item === "object") {
            const itemDate = parseIsoDateNoon(item.date || item.next_date || "");
            const itemDays = parseIntAttr(item.daysTo) ?? parseIntAttr(item.days_to);
            const title = String(item.type || item.label || item.title || fallbackLabel).trim();
            if (itemDate || itemDays !== null) {
              const dNoon = itemDate || toLocalNoon(
                todayNoon.getFullYear(),
                todayNoon.getMonth(),
                todayNoon.getDate() + itemDays
              );
              const dIso = formatLocalIsoDate(dNoon);
              const dTo = itemDate ? (itemDays ?? diffDaysLocal(todayNoon, itemDate)) : itemDays;
              listEntries.push({
                id: `${source.entity_id}|${dIso}|${title}`,
                label: title,
                dateIso: dIso,
                daysTo: dTo,
                colorHex: resolveBinColorHex(title, source.color_hex),
                icon: resolveBinIcon(title, source.icon),
                sourceEntityId: source.entity_id,
                isFromCalendar: false,
              });
            }
          }
        }
        if (listEntries.length > 0) {
          return listEntries;
        }
      }
    } catch (_err) {
      // Ignore malformed JSON state and continue to string heuristics.
    }
  }

  if (ISO_DATE_REGEX.test(state) || GERMAN_DATE_REGEX.test(state)) {
    const dt = parseIsoDateNoon(state);
    if (!dt) return [];
    const dateIso = formatLocalIsoDate(dt);
    return [
      {
        id: `${source.entity_id}|${dateIso}|${fallbackLabel}`,
        label: fallbackLabel,
        dateIso,
        daysTo: diffDaysLocal(todayNoon, dt),
        colorHex: resolveBinColorHex(fallbackLabel, source.color_hex),
        icon: resolveBinIcon(fallbackLabel, source.icon),
        sourceEntityId: source.entity_id,
        isFromCalendar: false,
      },
    ];
  }

  if (BARE_INT_REGEX.test(state)) {
    const days = Number.parseInt(state, 10);
    const dateIso = addDaysIso(todayNoon, days);
    return [
      {
        id: `${source.entity_id}|${dateIso}|${fallbackLabel}`,
        label: fallbackLabel,
        dateIso,
        daysTo: days,
        colorHex: resolveBinColorHex(fallbackLabel, source.color_hex),
        icon: resolveBinIcon(fallbackLabel, source.icon),
        sourceEntityId: source.entity_id,
        isFromCalendar: false,
      },
    ];
  }

  let prefix = null;
  let days = null;
  let match = TODAY_REGEX.exec(state);
  if (match) {
    prefix = match[1];
    days = 0;
  } else if ((match = TOMORROW_REGEX.exec(state))) {
    prefix = match[1];
    days = 1;
  } else if ((match = IN_DAYS_REGEX.exec(state))) {
    prefix = match[1];
    days = Number.parseInt(match[2], 10);
  }

  if (days === null || !Number.isFinite(days)) {
    return [];
  }

  const cleanedPrefix = typeof prefix === "string"
    ? prefix.trim().replace(/[:\-•]+$/, "").trim()
    : "";
  const titles = cleanedPrefix
    ? cleanedPrefix.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean)
    : [fallbackLabel];
  const resolvedTitles = titles.length > 0 ? titles : [fallbackLabel];
  const dateIso = addDaysIso(todayNoon, days);

  return resolvedTitles.map((title) => ({
    id: `${source.entity_id}|${dateIso}|${title}`,
    label: title,
    dateIso,
    daysTo: days,
    colorHex: resolveBinColorHex(title, source.color_hex),
    icon: resolveBinIcon(title, source.icon),
    sourceEntityId: source.entity_id,
    isFromCalendar: false,
  }));
}

/**
 * Parse and deduplicate upcoming waste collections from configured/auto-discovered
 * Waste Collection Schedule sensors and `kind === "waste"` calendar events.
 * @param {Array<object>|null|undefined} wasteSensors
 * @param {Record<string, any>|null|undefined} states
 * @param {Array<object>|null|undefined} wasteCalendarEvents
 * @param {Date} [now]
 * @returns {Array<{ id: string, label: string, dateIso: string, daysTo: number, colorHex: string, icon: string, sourceEntityId: string }>}
 */
export function parseWasteCollections(wasteSensors, states, wasteCalendarEvents, now = new Date()) {
  const stateMap = states && typeof states === "object" ? states : {};
  const todayNoon = todayLocalNoon(now);

  let effectiveSensors = Array.isArray(wasteSensors) && wasteSensors.length > 0
    ? wasteSensors
    : null;

  if (!effectiveSensors) {
    effectiveSensors = Object.values(stateMap)
      .filter(isAutoDiscoverableWasteSensor)
      .sort((a, b) => String(a.entity_id).localeCompare(String(b.entity_id)))
      .slice(0, 16)
      .map((entity) => ({
        entity_id: entity.entity_id,
        label: entity.attributes?.friendly_name?.trim() || null,
        color_hex: null,
        icon: null,
      }));
  }

  const sensorEntries = [];
  for (const source of effectiveSensors) {
    if (!source || typeof source.entity_id !== "string") continue;
    const entityObj = stateMap[source.entity_id];
    if (!entityObj) continue;
    sensorEntries.push(...parseWasteSensorEntries(source, entityObj, todayNoon));
  }

  const calendarEntries = [];
  if (Array.isArray(wasteCalendarEvents)) {
    for (const evt of wasteCalendarEvents) {
      if (!evt || evt.kind !== "waste") continue;
      const summary = String(evt.summary || "").trim();
      const dateStr = String(evt.startDate || "").trim();
      const dateNoon = parseIsoDateNoon(dateStr);
      if (!summary || !dateNoon) continue;
      const daysTo = diffDaysLocal(todayNoon, dateNoon);
      const dateIso = formatLocalIsoDate(dateNoon);
      const sourceEntityId = String(evt.entityId || evt.calendarEntityId || "");
      calendarEntries.push({
        id: `${sourceEntityId}|${dateIso}|${summary}`,
        label: summary,
        dateIso,
        daysTo,
        colorHex: matchKnownBinColorHex(summary) || evt.colorHex || COLOR_FALLBACK,
        icon: resolveBinIcon(summary, null),
        sourceEntityId,
        isFromCalendar: true,
      });
    }
  }

  const dedup = new Map();
  for (const entry of [...sensorEntries, ...calendarEntries]) {
    if (entry.daysTo < 0) continue;
    const normTitle = entry.label.trim().toLowerCase().replace(/\s+/g, " ");
    if (!normTitle) continue;
    const key = `${entry.dateIso}|${normTitle}`;
    const existing = dedup.get(key);
    if (!existing || (existing.isFromCalendar && !entry.isFromCalendar)) {
      dedup.set(key, entry);
    }
  }

  return Array.from(dedup.values())
    .sort((a, b) => {
      if (a.daysTo !== b.daysTo) return a.daysTo - b.daysTo;
      if (a.dateIso !== b.dateIso) return a.dateIso.localeCompare(b.dateIso);
      return a.label.toLowerCase().localeCompare(b.label.toLowerCase());
    })
    .map(({ isFromCalendar: _ignored, ...rest }) => rest);
}

function extractTemporalString(obj, key) {
  const val = obj?.[key];
  if (val === null || val === undefined) return null;
  if (typeof val === "string") {
    const trimmed = val.trim();
    return trimmed || null;
  }
  if (typeof val === "object") {
    const dt = typeof val.dateTime === "string" ? val.dateTime.trim() : "";
    if (dt) return dt;
    const d = typeof val.date === "string" ? val.date.trim() : "";
    if (d) return d;
  }
  return null;
}

function extractEventsArrayForEntity(rawPayload, entityId) {
  if (!rawPayload) return [];
  if (Array.isArray(rawPayload)) return rawPayload;
  if (typeof rawPayload !== "object") return [];

  if (rawPayload[entityId] && Array.isArray(rawPayload[entityId].events)) {
    return rawPayload[entityId].events;
  }
  if (Array.isArray(rawPayload.events)) {
    return rawPayload.events;
  }
  const lowerId = entityId.toLowerCase();
  for (const [key, val] of Object.entries(rawPayload)) {
    if (key.toLowerCase() === lowerId && val && Array.isArray(val.events)) {
      return val.events;
    }
  }
  for (const val of Object.values(rawPayload)) {
    if (val && typeof val === "object" && Array.isArray(val.events)) {
      return val.events;
    }
  }
  return [];
}

function parseEventTemporal(rawStart, rawEnd) {
  if (ISO_DATE_REGEX.test(rawStart)) {
    const startNoon = parseIsoDateNoon(rawStart);
    if (!startNoon) return null;
    const startDate = formatLocalIsoDate(startNoon);
    let endDate = addDaysIso(startNoon, 1);
    if (rawEnd) {
      if (ISO_DATE_REGEX.test(rawEnd)) {
        const endNoon = parseIsoDateNoon(rawEnd);
        if (endNoon && endNoon.getTime() > startNoon.getTime()) {
          endDate = formatLocalIsoDate(endNoon);
        }
      } else {
        const parsedEnd = new Date(rawEnd);
        if (!Number.isNaN(parsedEnd.getTime())) {
          const endNoon = toLocalNoon(parsedEnd.getFullYear(), parsedEnd.getMonth(), parsedEnd.getDate());
          if (endNoon.getTime() > startNoon.getTime()) {
            endDate = formatLocalIsoDate(endNoon);
          }
        }
      }
    }
    return {
      startDate,
      endDate,
      allDay: true,
      startIso: rawStart,
      endIso: rawEnd || endDate,
    };
  }

  const normalizedStart = rawStart.length >= 16 && rawStart[10] === " "
    ? `${rawStart.slice(0, 10)}T${rawStart.slice(11)}`
    : rawStart;
  const startDt = new Date(normalizedStart);
  if (Number.isNaN(startDt.getTime())) {
    return null;
  }
  const startNoon = toLocalNoon(startDt.getFullYear(), startDt.getMonth(), startDt.getDate());
  const startDate = formatLocalIsoDate(startNoon);

  let endDate = addDaysIso(startNoon, 1);
  let endIso = rawEnd || startDt.toISOString();
  if (rawEnd) {
    if (ISO_DATE_REGEX.test(rawEnd)) {
      const endNoon = parseIsoDateNoon(rawEnd);
      if (endNoon && endNoon.getTime() > startNoon.getTime()) {
        endDate = formatLocalIsoDate(endNoon);
      }
    } else {
      const normalizedEnd = rawEnd.length >= 16 && rawEnd[10] === " "
        ? `${rawEnd.slice(0, 10)}T${rawEnd.slice(11)}`
        : rawEnd;
      const endDt = new Date(normalizedEnd);
      if (!Number.isNaN(endDt.getTime())) {
        endIso = normalizedEnd;
        const endNoon = toLocalNoon(endDt.getFullYear(), endDt.getMonth(), endDt.getDate());
        if (endNoon.getTime() > startNoon.getTime()) {
          const isMidnight = endDt.getHours() === 0 && endDt.getMinutes() === 0 && endDt.getSeconds() === 0;
          endDate = isMidnight ? formatLocalIsoDate(endNoon) : addDaysIso(endNoon, 1);
        }
      }
    }
  }

  return {
    startDate,
    endDate,
    allDay: false,
    startIso: normalizedStart,
    endIso,
  };
}

/**
 * Normalize Home Assistant `calendar.get_events` payloads across configured sources
 * into chronologically sorted event objects.
 * @param {Record<string, any>} rawByEntity
 * @param {Array<object>} calendarSources
 * @param {Date} [_now]
 * @returns {Array<{ id: string, entityId: string, calendarLabel: string, colorHex: string, kind: string, summary: string, description: string|null, location: string|null, startDate: string, endDate: string, allDay: boolean, startIso: string, endIso: string }>}
 */
export function normalizeCalendarEvents(rawByEntity, calendarSources, _now = new Date()) {
  const byEntity = rawByEntity && typeof rawByEntity === "object" ? rawByEntity : {};
  const sources = Array.isArray(calendarSources) ? calendarSources : [];
  const sourceById = new Map();

  sources.forEach((src, index) => {
    if (src && typeof src.entity_id === "string" && src.entity_id.trim()) {
      const entityId = src.entity_id.trim();
      sourceById.set(entityId, {
        entityId,
        label: (typeof src.label === "string" && src.label.trim()) || formatEntityFallbackLabel(entityId),
        colorHex:
          (typeof src.color_hex === "string" && src.color_hex.trim()) ||
          (src.kind === "waste" ? COLOR_ORGANIC : AUTO_CALENDAR_PALETTE[index % AUTO_CALENDAR_PALETTE.length]),
        kind: src.kind === "waste" ? "waste" : "standard",
      });
    }
  });

  // Include any raw keys not explicitly listed in calendarSources
  let extraIndex = sources.length;
  for (const key of Object.keys(byEntity)) {
    if (!sourceById.has(key)) {
      sourceById.set(key, {
        entityId: key,
        label: formatEntityFallbackLabel(key),
        colorHex: AUTO_CALENDAR_PALETTE[extraIndex % AUTO_CALENDAR_PALETTE.length],
        kind: "standard",
      });
      extraIndex += 1;
    }
  }

  const normalized = [];
  for (const [entityId, srcInfo] of sourceById.entries()) {
    const rawPayload = byEntity[entityId];
    const eventsArr = extractEventsArrayForEntity(rawPayload, entityId);
    eventsArr.forEach((rawEvt, idx) => {
      if (!rawEvt || typeof rawEvt !== "object") return;
      const summary = typeof rawEvt.summary === "string" ? rawEvt.summary.trim() : "";
      const rawStart = extractTemporalString(rawEvt, "start");
      if (!summary || !rawStart) return;
      const rawEnd = extractTemporalString(rawEvt, "end");
      const temporal = parseEventTemporal(rawStart, rawEnd);
      if (!temporal) return;

      const uid = typeof rawEvt.uid === "string" && rawEvt.uid.trim() ? rawEvt.uid.trim() : null;
      const recId = typeof rawEvt.recurrence_id === "string" && rawEvt.recurrence_id.trim()
        ? rawEvt.recurrence_id.trim()
        : null;
      const id = uid
        ? `${entityId}|${uid}${recId ? `|${recId}` : ""}`
        : `${entityId}|${temporal.startDate}|${temporal.allDay ? "allday" : temporal.startIso}|${summary}|${idx}`;

      normalized.push({
        id,
        entityId,
        calendarLabel: srcInfo.label,
        colorHex: srcInfo.colorHex,
        kind: srcInfo.kind,
        summary,
        description: typeof rawEvt.description === "string" && rawEvt.description.trim()
          ? rawEvt.description.trim()
          : null,
        location: typeof rawEvt.location === "string" && rawEvt.location.trim()
          ? rawEvt.location.trim()
          : null,
        startDate: temporal.startDate,
        endDate: temporal.endDate,
        allDay: temporal.allDay,
        startIso: temporal.startIso,
        endIso: temporal.endIso,
      });
    });
  }

  return normalized.sort((a, b) => {
    if (a.startDate !== b.startDate) return a.startDate.localeCompare(b.startDate);
    if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
    if (a.startIso !== b.startIso) return a.startIso.localeCompare(b.startIso);
    const cmpSummary = a.summary.toLowerCase().localeCompare(b.summary.toLowerCase());
    if (cmpSummary !== 0) return cmpSummary;
    return a.entityId.localeCompare(b.entityId);
  });
}

/**
 * Build a 6x7 calendar month grid (Monday first) for `(year, monthIndex)` where `monthIndex` is 0–11.
 * @param {number} year
 * @param {number} monthIndex
 * @returns {Array<Array<{ dateIso: string, day: number, inMonth: boolean }>>}
 */
export function buildMonthGrid(year, monthIndex) {
  const firstOfMonth = toLocalNoon(year, monthIndex, 1);
  // Convert JS Sunday=0..Saturday=6 into Monday=0..Sunday=6
  const startOffset = (firstOfMonth.getDay() + 6) % 7;
  const cursor = toLocalNoon(year, monthIndex, 1 - startOffset);

  const weeks = [];
  for (let w = 0; w < 6; w += 1) {
    const row = [];
    for (let d = 0; d < 7; d += 1) {
      const cellDate = toLocalNoon(cursor.getFullYear(), cursor.getMonth(), cursor.getDate());
      row.push({
        dateIso: formatLocalIsoDate(cellDate),
        day: cellDate.getDate(),
        inMonth: cellDate.getMonth() === monthIndex && cellDate.getFullYear() === year,
      });
      cursor.setDate(cursor.getDate() + 1);
    }
    weeks.push(row);
  }
  return weeks;
}

/* ---------------- Music Assistant Response Helpers ---------------- */

const MA_SEARCH_CATEGORIES = [
  ["artists", "artist"],
  ["albums", "album"],
  ["tracks", "track"],
  ["playlists", "playlist"],
  ["radio", "radio"],
  ["podcasts", "podcast"],
  ["audiobooks", "audiobook"],
];

function extractMaImage(obj) {
  if (!obj || typeof obj !== "object") return null;
  if (typeof obj.image === "string" && obj.image.trim()) {
    return obj.image.trim();
  }
  if (obj.image && typeof obj.image === "object") {
    const p = obj.image.path || obj.image.url;
    if (typeof p === "string" && p.trim()) return p.trim();
  }
  const metaImgs = obj.metadata?.images;
  if (Array.isArray(metaImgs)) {
    for (const img of metaImgs) {
      if (typeof img === "string" && img.trim()) return img.trim();
      if (img && typeof img === "object") {
        const p = img.path || img.url;
        if (typeof p === "string" && p.trim()) return p.trim();
      }
    }
  }
  if (obj.album && typeof obj.album === "object") {
    return extractMaImage(obj.album);
  }
  return null;
}

function normalizeMaQueueItem(raw) {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const media = raw.media_item && typeof raw.media_item === "object" ? raw.media_item : raw;
  const name = media.name || raw.name || media.title || raw.title || "";
  const uri = media.uri || raw.uri || raw.media_id || "";
  if (!name && !uri) {
    return null;
  }
  const artist =
    media.artists?.[0]?.name ||
    raw.artists?.[0]?.name ||
    media.artist ||
    raw.artist ||
    media.album?.name ||
    raw.album?.name ||
    "";
  return {
    name: String(name),
    artist: String(artist),
    media_type: String(media.media_type || raw.media_type || "track"),
    uri: String(uri),
    image: extractMaImage(media) || extractMaImage(raw),
    duration: Number.isFinite(Number(raw.duration ?? media.duration))
      ? Number(raw.duration ?? media.duration)
      : null,
    raw,
  };
}

/**
 * Parse a Home Assistant `music_assistant.get_queue` service response.
 * Unwraps optional `entityId` keying and extracts current/next items, queue count, shuffle, and repeat.
 * @param {any} response
 * @param {string|null|undefined} [entityId]
 * @returns {{ currentItem: object|null, nextItem: object|null, itemsCount: number, shuffle: boolean, repeat: string }}
 */
export function parseMaQueue(response, entityId) {
  if (!response || typeof response !== "object") {
    return { currentItem: null, nextItem: null, itemsCount: 0, shuffle: false, repeat: "off" };
  }
  let q = response;
  if (entityId && response[entityId] && typeof response[entityId] === "object") {
    q = response[entityId];
  } else if (
    !Array.isArray(response) &&
    !("current_item" in response) &&
    !("currentItem" in response) &&
    !("next_item" in response) &&
    !("nextItem" in response) &&
    !("items" in response) &&
    !("shuffle_enabled" in response) &&
    !("shuffle" in response)
  ) {
    const nested = Object.values(response).find(
      (v) =>
        v &&
        typeof v === "object" &&
        !Array.isArray(v) &&
        ("current_item" in v || "next_item" in v || "items" in v || "queue_id" in v)
    );
    if (nested) {
      q = nested;
    }
  }

  if (Array.isArray(q)) {
    const currentItem = normalizeMaQueueItem(q[0]);
    const nextItem = normalizeMaQueueItem(q[1]);
    return {
      currentItem,
      nextItem,
      itemsCount: q.length,
      shuffle: false,
      repeat: "off",
    };
  }

  const currentItem = normalizeMaQueueItem(
    q.current_item ?? q.currentItem ?? (Array.isArray(q.items) ? q.items[0] : null)
  );
  const nextItem = normalizeMaQueueItem(
    q.next_item ?? q.nextItem ?? (Array.isArray(q.items) ? q.items[1] : null)
  );

  let itemsCount = 0;
  if (Array.isArray(q.items)) {
    itemsCount = q.items.length;
  } else if (q.items !== undefined && q.items !== null && Number.isFinite(Number(q.items))) {
    itemsCount = Math.max(0, Math.trunc(Number(q.items)));
  } else if (q.items_count !== undefined && q.items_count !== null && Number.isFinite(Number(q.items_count))) {
    itemsCount = Math.max(0, Math.trunc(Number(q.items_count)));
  } else if (Array.isArray(q.queue_items)) {
    itemsCount = q.queue_items.length;
  } else if (currentItem) {
    itemsCount = nextItem ? 2 : 1;
  }

  return {
    currentItem,
    nextItem,
    itemsCount,
    shuffle: Boolean(q.shuffle_enabled ?? q.shuffle ?? false),
    repeat: String(q.repeat_mode ?? q.repeat ?? "off"),
  };
}

/**
 * Parse a Home Assistant `music_assistant.search` response across all MA media categories
 * into normalized typed items `{ name, media_type, uri, image }`.
 * @param {any} response
 * @returns {Array<{ name: string, media_type: string, uri: string, image: string|null }>}
 */
export function parseMaSearch(response) {
  if (!response || typeof response !== "object") {
    return [];
  }
  const results = [];
  let matchedCategory = false;

  for (const [categoryKey, defaultType] of MA_SEARCH_CATEGORIES) {
    const list = response[categoryKey];
    if (!Array.isArray(list)) {
      continue;
    }
    matchedCategory = true;
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const name = String(item.name || item.title || "").trim();
      const uri = String(item.uri || item.item_id || item.media_id || name).trim();
      if (!name && !uri) continue;
      results.push({
        name: name || uri,
        media_type: String(item.media_type || defaultType),
        uri,
        image: extractMaImage(item),
      });
    }
  }

  if (!matchedCategory) {
    const fallbackList = Array.isArray(response)
      ? response
      : Array.isArray(response.items)
        ? response.items
        : [];
    for (const item of fallbackList) {
      if (typeof item === "string" && item.trim()) {
        results.push({ name: item.trim(), media_type: "track", uri: item.trim(), image: null });
      } else if (item && typeof item === "object") {
        const name = String(item.name || item.title || "").trim();
        const uri = String(item.uri || item.item_id || item.media_id || name).trim();
        if (!name && !uri) continue;
        results.push({
          name: name || uri,
          media_type: String(item.media_type || "track"),
          uri,
          image: extractMaImage(item),
        });
      }
    }
  }

  return results;
}

/**
 * Extract the item list from a Home Assistant `music_assistant.get_library` response.
 * @param {any} response
 * @returns {Array<any>}
 */
export function parseMaLibrary(response) {
  if (Array.isArray(response)) {
    return response;
  }
  if (response && typeof response === "object" && Array.isArray(response.items)) {
    return response.items;
  }
  return [];
}
