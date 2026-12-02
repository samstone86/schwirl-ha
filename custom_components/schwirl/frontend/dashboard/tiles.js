/**
 * Material 3 Expressive tile renderers for all 9 Schwirl dashboard tile types.
 * Zero inline event handlers; all dynamic values escaped via `escapeHtml`.
 */

import { renderIcon } from "./icons.js";
import {
  escapeHtml,
  localizeHaState,
  parseWasteCollections,
} from "./state-helpers.js";

const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

function safeHex(color, fallback = "#5C6BC0") {
  return typeof color === "string" && HEX_COLOR_RE.test(color.trim())
    ? color.trim()
    : fallback;
}

function localDateIso(date) {
  const d = date instanceof Date ? date : new Date(date || Date.now());
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function addDaysIso(baseDate, days) {
  const d = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate() + days, 12, 0, 0, 0);
  return localDateIso(d);
}

function formatShortDateHeading(dateIso, todayIso, tomorrowIso, lang, t) {
  if (dateIso === todayIso) {
    return t("calendar.today");
  }
  if (dateIso === tomorrowIso) {
    return t("calendar.tomorrow");
  }
  const [y, m, d] = dateIso.split("-").map((n) => Number.parseInt(n, 10));
  const dt = new Date(y, m - 1, d, 12, 0, 0, 0);
  const locale = lang === "de" ? "de-DE" : "en-US";
  return new Intl.DateTimeFormat(locale, {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
  }).format(dt);
}

function formatEventTime(ev, lang, t) {
  if (ev.allDay) {
    return t("calendar.all_day");
  }
  const dt = new Date(ev.startIso);
  if (Number.isNaN(dt.getTime())) {
    return "";
  }
  const locale = lang === "de" ? "de-DE" : "en-US";
  return new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(dt);
}

function buildCameraSnapshotUrl(entityId, entity, ctx) {
  if (!entityId) return "";
  const attrs = entity?.attributes || {};
  const picture = typeof attrs.entity_picture === "string" ? attrs.entity_picture.trim() : "";
  const accessToken = typeof attrs.access_token === "string" ? attrs.access_token.trim() : "";
  const tick = Number(ctx?.cameraRefreshTick) || 0;

  let base = picture || `/api/camera_proxy/${encodeURIComponent(entityId)}`;
  if (!picture && accessToken) {
    base += `?token=${encodeURIComponent(accessToken)}`;
  }
  if (tick > 0) {
    base += (base.includes("?") ? "&" : "?") + `_t=${tick}`;
  }
  return ctx?.client?.getAuthUrl ? ctx.client.getAuthUrl(base) : base;
}

function tileSpanClass(tile) {
  const span = Number(tile?.column_span ?? tile?.span ?? 1);
  return span >= 2 ? "tile--span-2" : "";
}

function isUnavailableState(state) {
  const s = String(state ?? "").toLowerCase();
  return !s || s === "unavailable" || s === "unknown";
}

function renderLightTile(tile, ctx) {
  const { states, t } = ctx;
  const entity = tile.entity_id ? states[tile.entity_id] : null;
  const rawState = entity?.state;
  const attrs = entity?.attributes || {};
  const isOn = rawState === "on";
  const unavailable = isUnavailableState(rawState);
  const label = tile.label || attrs.friendly_name || tile.entity_id || "";
  const stateText = localizeHaState("light", rawState, attrs, t);
  const icon = tile.icon || "lightbulb";

  const classes = [
    "tile",
    tileSpanClass(tile),
    isOn ? "tile--active tile--light-on" : "",
    unavailable ? "tile--unavailable" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return `
    <div
      class="${classes}"
      role="button"
      tabindex="0"
      data-action="open-tile"
      data-tile-id="${escapeHtml(tile.id)}"
      aria-label="${escapeHtml(label)}"
    >
      <div class="tile__header">
        <button
          type="button"
          class="tile__icon-badge"
          data-action="toggle-entity"
          data-tile-id="${escapeHtml(tile.id)}"
          aria-label="${escapeHtml(label)}"
        >
          ${renderIcon(icon, "schwirl-icon")}
        </button>
        <button
          type="button"
          class="icon-btn icon-btn--sm"
          data-action="toggle-entity"
          data-tile-id="${escapeHtml(tile.id)}"
          aria-label="${escapeHtml(t("light.power"))}"
        >
          ${renderIcon("power", "schwirl-icon schwirl-icon--sm")}
        </button>
      </div>
      <div>
        <div class="tile__title">${escapeHtml(label)}</div>
        <div class="tile__state">${escapeHtml(stateText)}</div>
      </div>
    </div>
  `;
}

function renderClimateTile(tile, ctx) {
  const { states, t } = ctx;
  const entity = tile.entity_id ? states[tile.entity_id] : null;
  const rawState = entity?.state;
  const attrs = entity?.attributes || {};
  const hvacAction = String(attrs.hvac_action || "").toLowerCase();
  const stateLower = String(rawState || "").toLowerCase();
  const isHeating = hvacAction === "heating" || stateLower === "heat" || stateLower === "heating";
  const isCooling = hvacAction === "cooling" || stateLower === "cool" || stateLower === "cooling";
  const isActive =
    isHeating ||
    isCooling ||
    (Boolean(stateLower) && stateLower !== "off" && !isUnavailableState(rawState));
  const unavailable = isUnavailableState(rawState);

  const label = tile.label || attrs.friendly_name || tile.entity_id || "";
  const icon = tile.icon || "thermostat";
  const currentTemp = attrs.current_temperature;
  const targetTemp = attrs.temperature;
  const modeLabel = localizeHaState("climate", rawState, attrs, t);

  const currentStr =
    currentTemp !== undefined && currentTemp !== null && Number.isFinite(Number(currentTemp))
      ? t("tile.climate_current", { temp: currentTemp })
      : modeLabel;
  const targetStr =
    targetTemp !== undefined && targetTemp !== null && Number.isFinite(Number(targetTemp))
      ? `${t("tile.climate_target", { temp: targetTemp })} • ${modeLabel}`
      : modeLabel;

  const classes = [
    "tile",
    tileSpanClass(tile),
    isHeating
      ? "tile--active tile--heating"
      : isCooling
        ? "tile--active tile--cooling"
        : isActive
          ? "tile--active"
          : "",
    unavailable ? "tile--unavailable" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return `
    <div
      class="${classes}"
      role="button"
      tabindex="0"
      data-action="open-tile"
      data-tile-id="${escapeHtml(tile.id)}"
      aria-label="${escapeHtml(label)}"
    >
      <div class="tile__header">
        <div class="tile__icon-badge">${renderIcon(icon, "schwirl-icon")}</div>
        <div class="tile__temp-badge">${escapeHtml(currentStr)}</div>
      </div>
      <div>
        <div class="tile__title">${escapeHtml(label)}</div>
        <div class="tile__state">${escapeHtml(targetStr)}</div>
      </div>
    </div>
  `;
}

function renderSwitchTile(tile, ctx) {
  const { states, t } = ctx;
  const entity = tile.entity_id ? states[tile.entity_id] : null;
  const rawState = entity?.state;
  const attrs = entity?.attributes || {};
  const isOn = rawState === "on";
  const unavailable = isUnavailableState(rawState);
  const label = tile.label || attrs.friendly_name || tile.entity_id || "";
  const stateText = localizeHaState("switch", rawState, attrs, t);
  const icon = tile.icon || "power";

  const classes = [
    "tile",
    tileSpanClass(tile),
    isOn ? "tile--active" : "",
    unavailable ? "tile--unavailable" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return `
    <button
      type="button"
      class="${classes}"
      data-action="toggle-entity"
      data-tile-id="${escapeHtml(tile.id)}"
    >
      <div class="tile__header">
        <div class="tile__icon-badge">${renderIcon(icon, "schwirl-icon")}</div>
      </div>
      <div>
        <div class="tile__title">${escapeHtml(label)}</div>
        <div class="tile__state">${escapeHtml(stateText)}</div>
      </div>
    </button>
  `;
}

function renderSceneTile(tile, ctx) {
  const { states, t } = ctx;
  const entity = tile.entity_id ? states[tile.entity_id] : null;
  const attrs = entity?.attributes || {};
  const label = tile.label || attrs.friendly_name || tile.entity_id || "";
  const icon = tile.icon || "auto_awesome";
  const justActivated = ctx.recentlyActivatedSceneId === tile.id;

  const classes = [
    "tile",
    tileSpanClass(tile),
    justActivated ? "tile--active" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return `
    <button
      type="button"
      class="${classes}"
      data-action="activate-scene"
      data-tile-id="${escapeHtml(tile.id)}"
    >
      <div class="tile__header">
        <div class="tile__icon-badge">${renderIcon(icon, "schwirl-icon")}</div>
      </div>
      <div>
        <div class="tile__title">${escapeHtml(label)}</div>
        <div class="tile__state">${escapeHtml(justActivated ? t("tile.scene_activated") : t("tile.scene_activate"))}</div>
      </div>
    </button>
  `;
}

function renderMediaTile(tile, ctx) {
  const { states, t, client } = ctx;
  const entity = tile.entity_id ? states[tile.entity_id] : null;
  const rawState = entity?.state;
  const attrs = entity?.attributes || {};
  const isPlaying = rawState === "playing";
  const isActive = isPlaying || rawState === "paused" || rawState === "buffering";
  const unavailable = isUnavailableState(rawState);

  const label = tile.label || attrs.friendly_name || tile.entity_id || "";
  const icon = tile.icon || "speaker";
  const trackTitle = attrs.media_title || "";
  const artist = attrs.media_artist || attrs.media_album_name || "";
  const stateText = trackTitle || localizeHaState("media_player", rawState, attrs, t) || t("tile.media_nothing_playing");
  const subText = artist || (trackTitle ? localizeHaState("media_player", rawState, attrs, t) : t("tile.media_nothing_playing"));
  const artUrl = attrs.entity_picture
    ? client.getAuthUrl(attrs.entity_picture)
    : "";

  const classes = [
    "tile",
    tileSpanClass(tile),
    isPlaying ? "tile--active" : "",
    unavailable ? "tile--unavailable" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return `
    <div
      class="${classes}"
      role="button"
      tabindex="0"
      data-action="open-tile"
      data-tile-id="${escapeHtml(tile.id)}"
      aria-label="${escapeHtml(label)}"
    >
      <div class="tile__header">
        <span class="tile__meta">${escapeHtml(label)}</span>
        <button
          type="button"
          class="icon-btn icon-btn--tonal icon-btn--sm"
          data-action="media-play-pause"
          data-tile-id="${escapeHtml(tile.id)}"
          aria-label="${escapeHtml(isPlaying ? t("media.pause") : t("media.play"))}"
        >
          ${renderIcon(isPlaying ? "pause" : "play_arrow", "schwirl-icon schwirl-icon--sm")}
        </button>
      </div>
      <div class="media-tile__row">
        ${
          artUrl
            ? `<img class="media-tile__art" src="${escapeHtml(artUrl)}" alt="${escapeHtml(trackTitle || label)}" loading="lazy" />`
            : `<div class="tile__icon-badge">${renderIcon(icon, "schwirl-icon")}</div>`
        }
        <div class="media-tile__info">
          <div class="tile__title">${escapeHtml(stateText)}</div>
          <div class="tile__meta">${escapeHtml(isActive ? subText : t("tile.media_nothing_playing"))}</div>
        </div>
      </div>
    </div>
  `;
}

function renderCameraTile(tile, ctx) {
  const { states, t } = ctx;
  const entity = tile.entity_id ? states[tile.entity_id] : null;
  const attrs = entity?.attributes || {};
  const label = tile.label || attrs.friendly_name || tile.entity_id || "";
  const snapshotUrl = buildCameraSnapshotUrl(tile.entity_id, entity, ctx);
  const badgeLabel = tile.live_stream_url || tile.stream_type === "hls"
    ? t("tile.camera_live")
    : t("tile.camera_snapshot");

  const classes = ["tile", "tile--camera", tileSpanClass(tile)].filter(Boolean).join(" ");

  return `
    <button
      type="button"
      class="${classes}"
      data-action="open-tile"
      data-tile-id="${escapeHtml(tile.id)}"
    >
      ${
        snapshotUrl
          ? `<img class="camera-tile__img" src="${escapeHtml(snapshotUrl)}" alt="${escapeHtml(label)}" loading="lazy" />`
          : `<div class="camera-tile__placeholder">${renderIcon(tile.icon || "videocam", "schwirl-icon schwirl-icon--xl")}</div>`
      }
      <div class="camera-tile__overlay">
        <div class="tile__title">${escapeHtml(label)}</div>
        <span class="status-pill">${escapeHtml(badgeLabel)}</span>
      </div>
    </button>
  `;
}

function mapWeatherConditionIcon(state) {
  const s = String(state || "").toLowerCase();
  if (s === "sunny") return "wb_sunny";
  if (s === "partlycloudy") return "partly_cloudy_day";
  if (s === "rainy" || s === "pouring") return "rainy";
  if (s === "snowy" || s === "hail") return "ac_unit";
  if (s === "lightning" || s === "lightning-rainy") return "thunderstorm";
  if (s === "clear-night") return "nights_stay";
  return "cloudy";
}

function renderWeatherClockTile(tile, ctx) {
  const { states, t, lang, now } = ctx;
  const refDate = now instanceof Date ? now : new Date();
  const locale = lang === "de" ? "de-DE" : "en-US";
  const timeStr = new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: tile.use_24h_clock === false,
  }).format(refDate);
  const dateStr = new Intl.DateTimeFormat(locale, {
    weekday: "long",
    day: "numeric",
    month: "short",
  }).format(refDate);

  const weatherEntity = tile.weather_entity_id ? states[tile.weather_entity_id] : null;
  const wAttrs = weatherEntity?.attributes || {};
  const wState = weatherEntity?.state;
  const tempUnit = wAttrs.temperature_unit || "°C";
  const outdoorTemp =
    wAttrs.temperature !== undefined && wAttrs.temperature !== null
      ? `${wAttrs.temperature}${tempUnit}`
      : null;
  const conditionText = weatherEntity ? localizeHaState("weather", wState, wAttrs, t) : "";

  const indoorEntity = tile.indoor_temp_entity_id ? states[tile.indoor_temp_entity_id] : null;
  const indoorUnit = indoorEntity?.attributes?.unit_of_measurement || "°C";
  const indoorVal =
    indoorEntity && !isUnavailableState(indoorEntity.state)
      ? `${indoorEntity.state}${indoorUnit}`
      : null;

  const classes = ["tile", "tile--weather-clock", tileSpanClass(tile)].filter(Boolean).join(" ");

  return `
    <div class="${classes}" aria-label="${escapeHtml(tile.label || "Clock")}">
      <div class="tile__header">
        <span class="tile__meta">${escapeHtml(tile.label || "")}</span>
        ${
          indoorVal
            ? `<span class="tile__meta">${escapeHtml(t("weather.indoor"))}: ${escapeHtml(indoorVal)}</span>`
            : ""
        }
      </div>
      <div class="weather-clock__body">
        <div>
          <div class="weather-clock__time">${escapeHtml(timeStr)}</div>
          <div class="weather-clock__date">${escapeHtml(dateStr)}</div>
        </div>
        ${
          weatherEntity
            ? `
              <div class="weather-clock__weather">
                ${renderIcon(mapWeatherConditionIcon(wState), "schwirl-icon schwirl-icon--lg")}
                <div>
                  ${outdoorTemp ? `<div class="weather-clock__temp">${escapeHtml(outdoorTemp)}</div>` : ""}
                  <div class="tile__meta">${escapeHtml(conditionText)}</div>
                </div>
              </div>
            `
            : ""
        }
      </div>
    </div>
  `;
}

function renderIntercomTile(tile, ctx) {
  const { states, t, profile, globalDndEntityId, intercomPeers } = ctx;
  const action = tile.action || "call";
  const label = tile.label || "";
  let icon = tile.icon;
  let subLabel = "";
  let isActive = false;

  if (action === "toggle_dnd") {
    icon = icon || "notifications_off";
    const dndId = profile?.dnd_entity_id || globalDndEntityId;
    const dndState = dndId ? states[dndId]?.state : null;
    isActive = dndState === "on";
    subLabel = dndId
      ? localizeHaState("input_boolean", dndState, {}, t)
      : t("tile.intercom_dnd");
  } else if (action === "broadcast") {
    icon = icon || "campaign";
    subLabel = t("tile.intercom_broadcast");
  } else {
    icon = icon || "call";
    const peer = (intercomPeers || []).find((p) => p?.device_id === tile.target_device_id);
    subLabel = peer?.display_name || tile.target_device_id || t("tile.intercom_call");
  }

  const classes = [
    "tile",
    tileSpanClass(tile),
    isActive ? "tile--active" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return `
    <button
      type="button"
      class="${classes}"
      data-action="intercom-shortcut"
      data-tile-id="${escapeHtml(tile.id)}"
    >
      <div class="tile__header">
        <div class="tile__icon-badge">${renderIcon(icon, "schwirl-icon")}</div>
      </div>
      <div>
        <div class="tile__title">${escapeHtml(label)}</div>
        <div class="tile__state">${escapeHtml(subLabel)}</div>
      </div>
    </button>
  `;
}

function renderCalendarTile(tile, ctx) {
  const { states, t, lang, now, calendarCache } = ctx;
  const refNow = now instanceof Date ? now : new Date();
  const todayIso = localDateIso(refNow);
  const tomorrowIso = addDaysIso(refNow, 1);
  const daysAhead = Math.max(1, Math.min(60, Number(tile.days_ahead) || 14));
  const maxDateIso = addDaysIso(refNow, daysAhead);
  const maxPreview = Math.max(1, Math.min(10, Number(tile.max_preview_events) || 4));
  const showWaste = tile.show_waste_banner !== false && tile.show_waste_badges !== false;

  const allEvents = Array.isArray(calendarCache?.events) ? calendarCache.events : [];
  const configuredCalIds = new Set(
    (Array.isArray(tile.calendars) ? tile.calendars : [])
      .map((c) => c?.entity_id)
      .filter(Boolean)
  );
  const tileEvents = allEvents.filter((ev) => {
    if (configuredCalIds.size > 0 && !configuredCalIds.has(ev.entityId)) {
      return false;
    }
    return ev.endDate > todayIso && ev.startDate <= maxDateIso;
  });

  const wasteCalEvents = tileEvents.filter((ev) => ev.kind === "waste");
  const wasteEntries = showWaste
    ? parseWasteCollections(tile.waste_sensors, states, wasteCalEvents, refNow).filter(
        (w) => w.daysTo >= 0 && w.daysTo <= 7
      )
    : [];

  const nonWasteOrAllEvents = tileEvents.slice(0, maxPreview);
  const remainingCount = Math.max(0, tileEvents.length - nonWasteOrAllEvents.length);

  // Group preview events by day label (Today / Tomorrow / date)
  const grouped = [];
  let lastGroupDate = null;
  for (const ev of nonWasteOrAllEvents) {
    const displayDate = ev.startDate < todayIso ? todayIso : ev.startDate;
    if (displayDate !== lastGroupDate) {
      lastGroupDate = displayDate;
      grouped.push({
        heading: formatShortDateHeading(displayDate, todayIso, tomorrowIso, lang, t),
        items: [],
      });
    }
    grouped[grouped.length - 1].items.push(ev);
  }

  const wasteStripHtml = wasteEntries.length
    ? `
      <div class="waste-strip">
        ${wasteEntries
          .slice(0, 4)
          .map((w) => {
            const dayText =
              w.daysTo === 0
                ? t("tile.waste_today")
                : w.daysTo === 1
                  ? t("tile.waste_tomorrow")
                  : t("tile.waste_in_days", { days: w.daysTo });
            const urgentClass = w.daysTo <= 1 ? "waste-pill--urgent" : "";
            const bg = safeHex(w.colorHex, "#455A64");
            return `
              <span class="waste-pill ${urgentClass}" style="background: ${escapeHtml(bg)};">
                ${renderIcon(w.icon || "delete", "schwirl-icon schwirl-icon--sm")}
                <span>${escapeHtml(w.label)} · ${escapeHtml(dayText)}</span>
              </span>
            `;
          })
          .join("")}
      </div>
    `
    : "";

  const eventsHtml = grouped.length
    ? `
      <div class="calendar-preview-list">
        ${grouped
          .map(
            (group) => `
              <div class="calendar-preview-group">
                <div class="calendar-preview-group__label">${escapeHtml(group.heading)}</div>
                ${group.items
                  .map((ev) => {
                    const dotColor = safeHex(ev.colorHex, "#4285F4");
                    const when = formatEventTime(ev, lang, t);
                    return `
                      <div class="calendar-preview-row">
                        <span class="calendar-dot" style="background: ${escapeHtml(dotColor)};"></span>
                        <span class="calendar-preview-row__summary">${escapeHtml(ev.summary)}</span>
                        ${when ? `<span class="calendar-preview-row__when">${escapeHtml(when)}</span>` : ""}
                      </div>
                    `;
                  })
                  .join("")}
              </div>
            `
          )
          .join("")}
        ${
          remainingCount > 0
            ? `<div class="tile__meta">${escapeHtml(t("tile.calendar_more", { count: remainingCount }))}</div>`
            : ""
        }
      </div>
    `
    : `<div class="tile__meta">${escapeHtml(t("tile.calendar_empty"))}</div>`;

  const classes = ["tile", "tile--calendar", tileSpanClass(tile)].filter(Boolean).join(" ");
  const todayEventsCount = tileEvents.filter(
    (ev) => ev.startDate <= todayIso && ev.endDate > todayIso
  ).length;

  return `
    <button
      type="button"
      class="${classes}"
      data-action="open-tile"
      data-tile-id="${escapeHtml(tile.id)}"
    >
      <div class="tile__header">
        <div class="tile__title-group">
          <div class="tile__icon-badge">${renderIcon(tile.icon || "calendar_month", "schwirl-icon")}</div>
          <div class="tile__title">${escapeHtml(tile.label || t("calendar.title"))}</div>
        </div>
        ${
          todayEventsCount > 0
            ? `<span class="status-pill">${escapeHtml(String(todayEventsCount))}</span>`
            : ""
        }
      </div>
      ${wasteStripHtml}
      ${eventsHtml}
    </button>
  `;
}

/**
 * Render one Schwirl dashboard tile in Material 3 Expressive style.
 * @param {Record<string, any>} tile
 * @param {Record<string, any>} ctx
 * @returns {string}
 */
export function renderTile(tile, ctx) {
  if (!tile || typeof tile !== "object") {
    return "";
  }
  switch (tile.type) {
    case "light":
      return renderLightTile(tile, ctx);
    case "climate":
      return renderClimateTile(tile, ctx);
    case "switch":
      return renderSwitchTile(tile, ctx);
    case "scene":
      return renderSceneTile(tile, ctx);
    case "media":
      return renderMediaTile(tile, ctx);
    case "camera":
      return renderCameraTile(tile, ctx);
    case "weather_clock":
      return renderWeatherClockTile(tile, ctx);
    case "intercom_shortcut":
      return renderIntercomTile(tile, ctx);
    case "calendar":
      return renderCalendarTile(tile, ctx);
    default:
      return `
        <div class="tile ${tileSpanClass(tile)}">
          <div class="tile__title">${escapeHtml(tile.label || tile.id || tile.type || "")}</div>
          <div class="tile__meta">${escapeHtml(tile.type || "")}</div>
        </div>
      `;
  }
}
