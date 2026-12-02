/**
 * Material 3 Expressive modal sheets, PIN unlock pad, Settings sheet,
 * Live Doorbell overlay, Alert banners, and Standalone PWA Auth view.
 * Zero inline event handlers; all dynamic strings escaped via `escapeHtml`.
 */

import { renderIcon } from "./icons.js";
import {
  buildMonthGrid,
  escapeHtml,
  localizeHaState,
  parseWasteCollections,
  resolveCalendarSheetMetrics,
  resolveMediaSheetMetrics,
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
  const d = new Date(
    baseDate.getFullYear(),
    baseDate.getMonth(),
    baseDate.getDate() + days,
    12,
    0,
    0,
    0
  );
  return localDateIso(d);
}

function formatDayHeading(dateIso, todayIso, tomorrowIso, lang, t) {
  if (dateIso === todayIso) return t("calendar.today");
  if (dateIso === tomorrowIso) return t("calendar.tomorrow");
  const [y, m, d] = dateIso.split("-").map((n) => Number.parseInt(n, 10));
  const dt = new Date(y, m - 1, d, 12, 0, 0, 0);
  const locale = lang === "de" ? "de-DE" : "en-US";
  return new Intl.DateTimeFormat(locale, {
    weekday: "long",
    day: "numeric",
    month: "short",
  }).format(dt);
}

function formatEventTimeRange(ev, lang, t) {
  if (ev.allDay) {
    return t("calendar.all_day");
  }
  const startDt = new Date(ev.startIso);
  if (Number.isNaN(startDt.getTime())) {
    return "";
  }
  const locale = lang === "de" ? "de-DE" : "en-US";
  const fmt = new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const endDt = ev.endIso ? new Date(ev.endIso) : null;
  if (endDt && !Number.isNaN(endDt.getTime()) && endDt.getTime() > startDt.getTime()) {
    return `${fmt.format(startDt)} – ${fmt.format(endDt)}`;
  }
  return fmt.format(startDt);
}

function buildCameraUrls(entityId, tile, ctx) {
  if (!entityId && !tile?.mjpeg_fallback_url) {
    return { snapshotUrl: "", mjpegUrl: "" };
  }
  const entity = entityId ? ctx.states[entityId] : null;
  const attrs = entity?.attributes || {};
  const accessToken = typeof attrs.access_token === "string" ? attrs.access_token.trim() : "";
  const picture = typeof attrs.entity_picture === "string" ? attrs.entity_picture.trim() : "";
  const tick = Number(ctx.cameraRefreshTick) || 0;

  let snapshotPath = picture || `/api/camera_proxy/${encodeURIComponent(entityId || "")}`;
  if (!picture && accessToken) {
    snapshotPath += (snapshotPath.includes("?") ? "&" : "?") + `token=${encodeURIComponent(accessToken)}`;
  }
  if (tick > 0) {
    snapshotPath += (snapshotPath.includes("?") ? "&" : "?") + `_t=${tick}`;
  }

  let mjpegPath =
    (tile?.mjpeg_fallback_url && String(tile.mjpeg_fallback_url).trim()) ||
    `/api/camera_proxy_stream/${encodeURIComponent(entityId || "")}`;
  if (!tile?.mjpeg_fallback_url && accessToken) {
    mjpegPath += (mjpegPath.includes("?") ? "&" : "?") + `token=${encodeURIComponent(accessToken)}`;
  }
  if (tick > 0) {
    mjpegPath += (mjpegPath.includes("?") ? "&" : "?") + `_t=${tick}`;
  }

  return {
    snapshotUrl: ctx.client?.getAuthUrl ? ctx.client.getAuthUrl(snapshotPath) : snapshotPath,
    mjpegUrl: ctx.client?.getAuthUrl ? ctx.client.getAuthUrl(mjpegPath) : mjpegPath,
  };
}

function renderSheetShell(title, iconName, bodyHtml, ctx, extraHeaderHtml = "") {
  const { t } = ctx;
  return `
    <div class="modal-scrim" data-modal-action="backdrop-close">
      <div class="modal-sheet" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
        <div class="modal-sheet__header">
          <h2 class="modal-sheet__title">
            ${renderIcon(iconName, "schwirl-icon")}
            <span class="modal-sheet__title-text">${escapeHtml(title)}</span>
          </h2>
          <div class="modal-sheet__header-actions">
            ${extraHeaderHtml}
            <button
              type="button"
              class="icon-btn"
              data-modal-action="close"
              aria-label="${escapeHtml(t("status.close"))}"
            >
              ${renderIcon("close", "schwirl-icon")}
            </button>
          </div>
        </div>
        <div class="modal-sheet__body">
          ${bodyHtml}
        </div>
      </div>
    </div>
  `;
}

/* ---------------- Light Sheet ---------------- */

function renderLightModal(modalState, ctx) {
  const { tile } = modalState;
  const { states, t } = ctx;
  const entity = tile.entity_id ? states[tile.entity_id] : null;
  const attrs = entity?.attributes || {};
  const isOn = entity?.state === "on";
  const label = tile.label || attrs.friendly_name || tile.entity_id || t("light.title");

  const supportsDimming =
    tile.supports_dimming !== false &&
    !(
      Array.isArray(attrs.supported_color_modes) &&
      attrs.supported_color_modes.length === 1 &&
      attrs.supported_color_modes[0] === "onoff"
    );

  const rawBrightness = Number(attrs.brightness);
  const pct = isOn
    ? Number.isFinite(rawBrightness) && rawBrightness > 0
      ? Math.max(1, Math.min(100, Math.round((rawBrightness / 255) * 100)))
      : 100
    : 0;

  const minK = Number(attrs.min_color_temp_kelvin) || (attrs.max_mireds ? Math.round(1_000_000 / attrs.max_mireds) : 2000);
  const maxK = Number(attrs.max_color_temp_kelvin) || (attrs.min_mireds ? Math.round(1_000_000 / attrs.min_mireds) : 6500);
  const lowK = Math.min(minK, maxK);
  const highK = Math.max(minK, maxK);
  const curK =
    Number(attrs.color_temp_kelvin) ||
    (Number(attrs.color_temp) > 0 ? Math.round(1_000_000 / Number(attrs.color_temp)) : Math.round((lowK + highK) / 2));
  const clampedK = Math.max(lowK, Math.min(highK, curK));

  const supportsColorTemp =
    tile.supports_color_temp !== false &&
    (attrs.color_temp_kelvin !== undefined ||
      attrs.color_temp !== undefined ||
      attrs.min_color_temp_kelvin !== undefined ||
      (Array.isArray(attrs.supported_color_modes) &&
        attrs.supported_color_modes.some((m) => m === "color_temp" || m === "hs" || m === "rgb" || m === "xy")));

  const presets = [
    { key: "light.warm", kelvin: 2700, swatch: "#FFCA7A" },
    { key: "light.neutral", kelvin: 3500, swatch: "#FFE4B5" },
    { key: "light.cool", kelvin: 4500, swatch: "#F5F7FF" },
    { key: "light.daylight", kelvin: 6000, swatch: "#CFE8FF" },
  ];

  const bodyHtml = `
    <div class="card-surface">
      <div class="settings-row">
        <div>
          <div class="tile__title">${escapeHtml(t("light.power"))}</div>
          <div class="tile__meta">${escapeHtml(localizeHaState("light", entity?.state, attrs, t))}</div>
        </div>
        <button
          type="button"
          class="btn ${isOn ? "btn--primary" : "btn--tonal"}"
          data-modal-action="light-toggle"
        >
          ${renderIcon("power", "schwirl-icon schwirl-icon--sm")}
          <span>${escapeHtml(isOn ? t("state.on") : t("state.off"))}</span>
        </button>
      </div>
    </div>

    ${
      supportsDimming
        ? `
          <div class="card-surface">
            <div class="settings-row">
              <strong>${escapeHtml(t("light.brightness"))}</strong>
              <span class="status-pill">${escapeHtml(String(pct))}%</span>
            </div>
            <input
              type="range"
              class="m3-slider"
              min="1"
              max="100"
              value="${escapeHtml(String(Math.max(1, pct)))}"
              data-modal-slider="light-brightness"
              aria-label="${escapeHtml(t("light.brightness"))}"
            />
          </div>
        `
        : ""
    }

    ${
      supportsColorTemp
        ? `
          <div class="card-surface">
            <div class="settings-row">
              <strong>${escapeHtml(t("light.color_temp"))}</strong>
              <span class="status-pill">${escapeHtml(t("light.kelvin", { kelvin: clampedK }))}</span>
            </div>
            <input
              type="range"
              class="m3-slider"
              min="${escapeHtml(String(lowK))}"
              max="${escapeHtml(String(highK))}"
              step="50"
              value="${escapeHtml(String(clampedK))}"
              data-modal-slider="light-kelvin"
              aria-label="${escapeHtml(t("light.color_temp"))}"
            />
            <div class="tile__meta">${escapeHtml(t("light.presets"))}</div>
            <div class="chip-row">
              ${presets
                .map((p) => {
                  const targetK = Math.max(lowK, Math.min(highK, p.kelvin));
                  return `
                    <button
                      type="button"
                      class="chip"
                      data-modal-action="light-kelvin-preset"
                      data-kelvin="${escapeHtml(String(targetK))}"
                    >
                      <span class="calendar-dot" style="background: ${escapeHtml(p.swatch)}; border: 1px solid var(--md-outline-variant);"></span>
                      <span>${escapeHtml(t(p.key))}</span>
                    </button>
                  `;
                })
                .join("")}
            </div>
          </div>
        `
        : ""
    }
  `;

  return renderSheetShell(label, tile.icon || "lightbulb", bodyHtml, ctx);
}

/* ---------------- Climate Sheet ---------------- */

function renderClimateModal(modalState, ctx) {
  const { tile } = modalState;
  const { states, t } = ctx;
  const entity = tile.entity_id ? states[tile.entity_id] : null;
  const attrs = entity?.attributes || {};
  const label = tile.label || attrs.friendly_name || tile.entity_id || t("climate.title");
  const currentTemp = attrs.current_temperature;
  const targetTemp = attrs.temperature;
  const hvacModes = Array.isArray(attrs.hvac_modes) && attrs.hvac_modes.length
    ? attrs.hvac_modes
    : ["off", "heat", "cool", "heat_cool", "auto", "fan_only", "dry"];
  const presetModes = Array.isArray(attrs.preset_modes) ? attrs.preset_modes : [];
  const activeMode = String(entity?.state || "off").toLowerCase();
  const activePreset = attrs.preset_mode || null;

  const bodyHtml = `
    <div class="card-surface">
      <div class="climate-stepper">
        <div>
          <div class="tile__meta">${escapeHtml(t("climate.current_temp"))}</div>
          <div class="climate-stepper__current">${
            currentTemp !== undefined && currentTemp !== null
              ? `${escapeHtml(String(currentTemp))}°`
              : "—"
          }</div>
        </div>
        <div class="climate-stepper__controls">
          <button
            type="button"
            class="icon-btn icon-btn--tonal"
            data-modal-action="climate-temp-step"
            data-delta="-1"
            aria-label="${escapeHtml(t("climate.temp_down"))}"
          >
            ${renderIcon("remove", "schwirl-icon")}
          </button>
          <div class="climate-stepper__target">
            <div class="tile__meta">${escapeHtml(t("climate.target_temp"))}</div>
            <div class="climate-stepper__value">${
              targetTemp !== undefined && targetTemp !== null
                ? `${escapeHtml(String(targetTemp))}°`
                : "—"
            }</div>
          </div>
          <button
            type="button"
            class="icon-btn icon-btn--tonal"
            data-modal-action="climate-temp-step"
            data-delta="1"
            aria-label="${escapeHtml(t("climate.temp_up"))}"
          >
            ${renderIcon("add", "schwirl-icon")}
          </button>
        </div>
      </div>
    </div>

    <div class="card-surface">
      <strong>${escapeHtml(t("climate.hvac_mode"))}</strong>
      <div class="chip-row">
        ${hvacModes
          .map((mode) => {
            const mLower = String(mode).toLowerCase();
            const modeKey = `climate.mode_${mLower}`;
            const translated = t(modeKey);
            const display = translated !== modeKey ? translated : mode;
            const selected = activeMode === mLower;
            return `
              <button
                type="button"
                class="chip ${selected ? "chip--selected" : ""}"
                data-modal-action="climate-hvac-mode"
                data-mode="${escapeHtml(mode)}"
              >
                ${escapeHtml(display)}
              </button>
            `;
          })
          .join("")}
      </div>
    </div>

    ${
      presetModes.length
        ? `
          <div class="card-surface">
            <strong>${escapeHtml(t("climate.preset_mode"))}</strong>
            <div class="chip-row">
              ${presetModes
                .map((preset) => {
                  const selected = activePreset === preset;
                  return `
                    <button
                      type="button"
                      class="chip ${selected ? "chip--selected" : ""}"
                      data-modal-action="climate-preset-mode"
                      data-preset="${escapeHtml(preset)}"
                    >
                      ${escapeHtml(preset)}
                    </button>
                  `;
                })
                .join("")}
            </div>
          </div>
        `
        : ""
    }
  `;

  return renderSheetShell(label, tile.icon || "thermostat", bodyHtml, ctx);
}

/* ---------------- Media + Music Assistant Sheet ---------------- */

function renderMediaPlayerColumn(modalState, ctx) {
  const { tile } = modalState;
  const { states, t, client } = ctx;
  const entity = tile.entity_id ? states[tile.entity_id] : null;
  const attrs = entity?.attributes || {};
  const isPlaying = entity?.state === "playing";
  const isMuted = Boolean(attrs.is_volume_muted);
  const volumePct = Number.isFinite(Number(attrs.volume_level))
    ? Math.round(Number(attrs.volume_level) * 100)
    : 30;
  const trackTitle = attrs.media_title || t("tile.media_nothing_playing");
  const artist = attrs.media_artist || attrs.media_album_name || localizeHaState("media_player", entity?.state, attrs, t);
  const artUrl = attrs.entity_picture ? client.getAuthUrl(attrs.entity_picture) : "";
  const presets = Array.isArray(tile.quick_presets) ? tile.quick_presets : [];

  return `
    <div class="card-surface">
      <div class="media-sheet__hero">
        ${
          artUrl
            ? `<img class="media-sheet__art" src="${escapeHtml(artUrl)}" alt="${escapeHtml(trackTitle)}" />`
            : `<div class="media-sheet__art media-sheet__art--placeholder">${renderIcon(tile.icon || "speaker", "schwirl-icon schwirl-icon--xl")}</div>`
        }
        <div class="media-sheet__meta">
          <div class="tile__title">${escapeHtml(trackTitle)}</div>
          <div class="tile__meta">${escapeHtml(artist)}</div>
        </div>
      </div>

      <div class="media-sheet__transport">
        <button type="button" class="icon-btn" data-modal-action="media-prev" aria-label="${escapeHtml(t("media.previous"))}">
          ${renderIcon("skip_previous", "schwirl-icon")}
        </button>
        <button type="button" class="icon-btn icon-btn--primary" data-modal-action="media-play-pause" aria-label="${escapeHtml(isPlaying ? t("media.pause") : t("media.play"))}">
          ${renderIcon(isPlaying ? "pause" : "play_arrow", "schwirl-icon")}
        </button>
        <button type="button" class="icon-btn" data-modal-action="media-next" aria-label="${escapeHtml(t("media.next"))}">
          ${renderIcon("skip_next", "schwirl-icon")}
        </button>
      </div>

      <div class="settings-row">
        <button type="button" class="icon-btn icon-btn--sm" data-modal-action="media-mute" aria-label="${escapeHtml(isMuted ? t("media.unmute") : t("media.mute"))}">
          ${renderIcon(isMuted ? "volume_off" : "volume_up", "schwirl-icon schwirl-icon--sm")}
        </button>
        <input
          type="range"
          class="m3-slider"
          min="0"
          max="100"
          value="${escapeHtml(String(volumePct))}"
          data-modal-slider="media-volume"
          aria-label="${escapeHtml(t("media.volume"))}"
        />
        <span class="status-pill">${escapeHtml(String(volumePct))}%</span>
      </div>
    </div>

    ${
      presets.length
        ? `
          <div class="card-surface">
            <strong>${escapeHtml(t("media.presets"))}</strong>
            <div class="chip-row">
              ${presets
                .map(
                  (preset, pIdx) => `
                    <button
                      type="button"
                      class="chip"
                      data-modal-action="media-play-preset"
                      data-preset-idx="${pIdx}"
                    >
                      ${renderIcon(preset.icon || "play_arrow", "schwirl-icon schwirl-icon--sm")}
                      <span>${escapeHtml(preset.label || preset.media_id)}</span>
                    </button>
                  `
                )
                .join("")}
            </div>
          </div>
        `
        : ""
    }
  `;
}

function renderQueueEntry(item, heading, ctx) {
  if (!item) return "";
  const artUrl = item.image && ctx.client?.getAuthUrl ? ctx.client.getAuthUrl(item.image) : "";
  return `
    <div class="card-surface">
      <div class="settings-row">
        <strong>${escapeHtml(heading)}</strong>
      </div>
      <button
        type="button"
        class="list-item"
        data-modal-action="media-play-item"
        data-media-id="${escapeHtml(item.uri || "")}"
        data-media-type="${escapeHtml(item.media_type || "track")}"
      >
        ${
          artUrl
            ? `<img class="media-sheet__art" style="width: 44px; height: 44px; border-radius: 12px;" src="${escapeHtml(artUrl)}" alt="${escapeHtml(item.name || "")}" />`
            : `<div class="tile__icon-badge">${renderIcon("queue_music", "schwirl-icon schwirl-icon--sm")}</div>`
        }
        <div class="list-item__content">
          <div class="list-item__title">${escapeHtml(item.name || "")}</div>
          ${item.artist ? `<div class="tile__meta">${escapeHtml(item.artist)}</div>` : ""}
        </div>
        ${renderIcon("play_arrow", "schwirl-icon schwirl-icon--sm")}
      </button>
    </div>
  `;
}

function renderMediaQueueTab(modalState, ctx) {
  const { t } = ctx;
  if (modalState.maUnavailable) {
    return `<div class="card-surface"><div class="tile__meta">${escapeHtml(t("media.no_ma_warning"))}</div></div>`;
  }
  const q = modalState.maQueue;
  if (!q || (!q.currentItem && !q.nextItem && !(q.itemsCount > 0))) {
    return `<div class="card-surface"><div class="tile__meta">${escapeHtml(t("media.queue_empty"))}</div></div>`;
  }
  return `
    <div class="sheet-one-col">
      ${
        q.itemsCount > 0
          ? `<div class="card-surface">
              <div class="settings-row">
                <span class="tile__meta">${escapeHtml(t("media.items_in_queue", { count: q.itemsCount }))}</span>
              </div>
            </div>`
          : ""
      }
      ${q.currentItem ? renderQueueEntry(q.currentItem, t("media.now_playing"), ctx) : ""}
      ${q.nextItem ? renderQueueEntry(q.nextItem, t("media.up_next"), ctx) : ""}
    </div>
  `;
}

function renderMediaLibraryTab(modalState, ctx) {
  const { t } = ctx;
  if (modalState.maUnavailable) {
    return `<div class="card-surface"><div class="tile__meta">${escapeHtml(t("media.no_ma_warning"))}</div></div>`;
  }
  const activeType = modalState.maLibraryType || "playlist";
  const items = Array.isArray(modalState.maLibrary) ? modalState.maLibrary : [];
  const types = ["playlist", "radio", "album", "artist", "track"];

  return `
    <div class="chip-row">
      ${types
        .map(
          (mt) => `
            <button
              type="button"
              class="chip ${activeType === mt ? "chip--selected" : ""}"
              data-modal-action="media-library-type"
              data-media-type="${escapeHtml(mt)}"
            >
              ${escapeHtml(mt)}
            </button>
          `
        )
        .join("")}
    </div>
    ${
      items.length
        ? `
          <div class="list-stack">
            ${items
              .slice(0, 25)
              .map((item) => {
                const name = item?.name || item?.title || item?.uri || "";
                const sub = item?.artists?.[0]?.name || item?.artist || item?.media_type || "";
                const uri = item?.uri || item?.item_id || item?.media_id || name;
                const mediaType = item?.media_type || activeType;
                return `
                  <button
                    type="button"
                    class="list-item"
                    data-modal-action="media-play-item"
                    data-media-id="${escapeHtml(uri)}"
                    data-media-type="${escapeHtml(mediaType)}"
                  >
                    <div class="list-item__content">
                      <div class="list-item__title">${escapeHtml(name)}</div>
                      ${sub ? `<div class="tile__meta">${escapeHtml(sub)}</div>` : ""}
                    </div>
                    ${renderIcon("play_arrow", "schwirl-icon schwirl-icon--sm")}
                  </button>
                `;
              })
              .join("")}
          </div>
        `
        : `<div class="card-surface"><div class="tile__meta">${escapeHtml(t("media.library_empty"))}</div></div>`
    }
  `;
}

function renderMediaRoomsSearchTab(modalState, ctx) {
  const { tile } = modalState;
  const { states, t } = ctx;
  const showSearch = tile.show_search !== false && !modalState.maUnavailable;
  const showMultiroom = tile.show_multiroom !== false;
  const query = modalState.maSearchQuery || "";
  const results = Array.isArray(modalState.maSearchResults) ? modalState.maSearchResults : [];

  const mainEntity = tile.entity_id ? states[tile.entity_id] : null;
  const activeGroup = Array.isArray(mainEntity?.attributes?.group_members)
    ? mainEntity.attributes.group_members
    : [];
  const configuredMembers = Array.isArray(tile.group_members) ? tile.group_members : [];
  const speakerIds = Array.from(
    new Set([tile.entity_id, ...configuredMembers, ...activeGroup].filter(Boolean))
  );

  return `
    ${
      showSearch
        ? `
          <div class="card-surface">
            <div class="search-row">
              <input
                type="search"
                class="auth-input"
                value="${escapeHtml(query)}"
                placeholder="${escapeHtml(t("media.search_placeholder"))}"
                data-modal-input="media-search"
              />
              <button type="button" class="btn btn--primary" data-modal-action="media-search-submit">
                ${renderIcon("search", "schwirl-icon schwirl-icon--sm")}
                <span>${escapeHtml(t("media.search_btn"))}</span>
              </button>
            </div>
            ${
              modalState.maSearchExecuted && !results.length
                ? `<div class="tile__meta">${escapeHtml(t("media.search_no_results"))}</div>`
                : ""
            }
            ${
              results.length
                ? `
                  <div class="list-stack">
                    ${results
                      .slice(0, 20)
                      .map((item) => {
                        const name = item?.name || item?.title || "";
                        const sub = item?.artists?.[0]?.name || item?.media_type || "";
                        const uri = item?.uri || item?.item_id || name;
                        const mediaType = item?.media_type || "track";
                        return `
                          <button
                            type="button"
                            class="list-item"
                            data-modal-action="media-play-item"
                            data-media-id="${escapeHtml(uri)}"
                            data-media-type="${escapeHtml(mediaType)}"
                          >
                            <div class="list-item__content">
                              <div class="list-item__title">${escapeHtml(name)}</div>
                              ${sub ? `<div class="tile__meta">${escapeHtml(sub)}</div>` : ""}
                            </div>
                            ${renderIcon("play_arrow", "schwirl-icon schwirl-icon--sm")}
                          </button>
                        `;
                      })
                      .join("")}
                  </div>
                `
                : ""
            }
          </div>
        `
        : ""
    }

    ${
      showMultiroom && speakerIds.length > 0
        ? `
          <div class="card-surface">
            <strong>${escapeHtml(t("media.multiroom_title"))}</strong>
            <div class="list-stack">
              ${speakerIds
                .map((spId) => {
                  const spState = states[spId];
                  const spName = spState?.attributes?.friendly_name || spId;
                  const isMain = spId === tile.entity_id;
                  const isGrouped = activeGroup.includes(spId);
                  return `
                    <div class="settings-row">
                      <div>
                        <div class="list-item__title">${escapeHtml(spName)}</div>
                        <div class="tile__meta">${escapeHtml(isGrouped ? t("media.grouped") : t("media.standalone_speaker"))}</div>
                      </div>
                      ${
                        !isMain
                          ? `<button
                              type="button"
                              class="btn ${isGrouped ? "btn--outlined" : "btn--tonal"}"
                              data-modal-action="${isGrouped ? "media-unjoin" : "media-join"}"
                              data-speaker-id="${escapeHtml(spId)}"
                            >
                              ${escapeHtml(isGrouped ? t("media.unjoin_speaker") : t("media.join_speaker"))}
                            </button>`
                          : `<span class="status-pill">${escapeHtml(t("media.grouped"))}</span>`
                      }
                    </div>
                  `;
                })
                .join("")}
            </div>
          </div>
        `
        : ""
    }
  `;
}

function renderMediaModal(modalState, ctx) {
  const { tile } = modalState;
  const { states, t, viewportWidth } = ctx;
  const entity = tile.entity_id ? states[tile.entity_id] : null;
  const label = tile.label || entity?.attributes?.friendly_name || tile.entity_id || t("media.title");
  const metrics = resolveMediaSheetMetrics(viewportWidth);

  const showQueue = tile.show_queue !== false;
  const showLibrary = tile.show_library !== false;
  const showRoomsOrSearch = tile.show_search !== false || tile.show_multiroom !== false;

  const rightTabs = [
    ...(showQueue ? [{ id: "queue", label: t("media.tab_queue"), icon: "queue_music" }] : []),
    ...(showLibrary ? [{ id: "library", label: t("media.tab_library"), icon: "library_music" }] : []),
    ...(showRoomsOrSearch ? [{ id: "rooms", label: t("media.tab_rooms"), icon: "speakers" }] : []),
  ];

  const allTabs = [
    { id: "player", label: t("media.tab_player"), icon: "speaker" },
    ...rightTabs,
  ];

  const activeTab = modalState.activeTab || (metrics.twoColumn ? rightTabs[0]?.id || "rooms" : "player");

  const renderSecondaryTabContent = (tabId) => {
    if (tabId === "queue") return renderMediaQueueTab(modalState, ctx);
    if (tabId === "library") return renderMediaLibraryTab(modalState, ctx);
    return renderMediaRoomsSearchTab(modalState, ctx);
  };

  let bodyHtml = "";
  if (metrics.twoColumn) {
    const selectedRightTab = rightTabs.some((tb) => tb.id === activeTab)
      ? activeTab
      : rightTabs[0]?.id || "rooms";

    bodyHtml = `
      <div class="sheet-two-col">
        <div class="sheet-one-col">
          ${renderMediaPlayerColumn(modalState, ctx)}
        </div>
        <div class="sheet-one-col">
          ${
            rightTabs.length > 1
              ? `
                <div class="segmented-bar">
                  ${rightTabs
                    .map(
                      (tb) => `
                        <button
                          type="button"
                          class="segmented-bar__item ${selectedRightTab === tb.id ? "segmented-bar__item--active" : ""}"
                          data-modal-action="media-tab"
                          data-tab="${escapeHtml(tb.id)}"
                        >
                          ${renderIcon(tb.icon, "schwirl-icon schwirl-icon--sm")}
                          <span>${escapeHtml(tb.label)}</span>
                        </button>
                      `
                    )
                    .join("")}
                </div>
              `
              : ""
          }
          ${renderSecondaryTabContent(selectedRightTab)}
        </div>
      </div>
    `;
  } else {
    const selectedTab = allTabs.some((tb) => tb.id === activeTab) ? activeTab : "player";
    bodyHtml = `
      <div class="segmented-bar ${metrics.compactTabs ? "tab-bar--compact" : ""}">
        ${allTabs
          .map(
            (tb) => `
              <button
                type="button"
                class="segmented-bar__item ${selectedTab === tb.id ? "segmented-bar__item--active" : ""}"
                data-modal-action="media-tab"
                data-tab="${escapeHtml(tb.id)}"
              >
                ${renderIcon(tb.icon, "schwirl-icon schwirl-icon--sm")}
                <span>${escapeHtml(tb.label)}</span>
              </button>
            `
          )
          .join("")}
      </div>
      ${
        selectedTab === "player"
          ? renderMediaPlayerColumn(modalState, ctx)
          : renderSecondaryTabContent(selectedTab)
      }
    `;
  }

  return renderSheetShell(label, tile.icon || "speaker", bodyHtml, ctx);
}

/* ---------------- Calendar & Waste Sheet ---------------- */

function filterCalendarEventsForModal(tile, modalState, ctx) {
  const allEvents = Array.isArray(ctx.calendarCache?.events) ? ctx.calendarCache.events : [];
  const configuredCalIds = new Set(
    (Array.isArray(tile.calendars) ? tile.calendars : [])
      .map((c) => c?.entity_id)
      .filter(Boolean)
  );
  const filterSource = modalState.filterSource || "all";

  return allEvents.filter((ev) => {
    if (configuredCalIds.size > 0 && !configuredCalIds.has(ev.entityId)) {
      return false;
    }
    if (filterSource === "waste") {
      return ev.kind === "waste";
    }
    if (filterSource !== "all") {
      return ev.entityId === filterSource;
    }
    return true;
  });
}

function renderCalendarEventRow(ev, expandedId, lang, t) {
  const dotColor = safeHex(ev.colorHex, "#4285F4");
  const isExpanded = expandedId === ev.id;
  const timeText = formatEventTimeRange(ev, lang, t);

  return `
    <button
      type="button"
      class="list-item list-item--col"
      data-modal-action="calendar-toggle-event"
      data-event-id="${escapeHtml(ev.id)}"
    >
      <div class="list-item__row">
        <span class="calendar-dot" style="background: ${escapeHtml(dotColor)};"></span>
        <div class="list-item__content">
          <div class="list-item__title">${escapeHtml(ev.summary)}</div>
          <div class="tile__meta">
            ${escapeHtml(timeText)}${ev.calendarLabel ? ` • ${escapeHtml(ev.calendarLabel)}` : ""}${ev.location ? ` • ${escapeHtml(ev.location)}` : ""}
          </div>
        </div>
      </div>
      ${
        isExpanded && ev.description
          ? `<div class="calendar-event__desc">${escapeHtml(ev.description)}</div>`
          : ""
      }
    </button>
  `;
}

function renderCalendarAgendaTab(tile, filteredEvents, wasteEntries, modalState, ctx) {
  const { t, lang, now } = ctx;
  const refNow = now instanceof Date ? now : new Date();
  const todayIso = localDateIso(refNow);
  const tomorrowIso = addDaysIso(refNow, 1);
  const daysAhead = Math.max(1, Math.min(60, Number(tile.days_ahead) || 14));
  const maxDateIso = addDaysIso(refNow, daysAhead);

  const byDay = new Map();
  if (modalState.filterSource === "all" || modalState.filterSource === "waste") {
    for (const w of wasteEntries) {
      if (w.dateIso > maxDateIso) continue;
      if (!byDay.has(w.dateIso)) byDay.set(w.dateIso, { waste: [], events: [] });
      byDay.get(w.dateIso).waste.push(w);
    }
  }
  if (modalState.filterSource !== "waste") {
    for (const ev of filteredEvents) {
      if (ev.endDate <= todayIso || ev.startDate > maxDateIso) continue;
      const dayKey = ev.startDate < todayIso ? todayIso : ev.startDate;
      if (!byDay.has(dayKey)) byDay.set(dayKey, { waste: [], events: [] });
      byDay.get(dayKey).events.push(ev);
    }
  }

  const sortedDays = Array.from(byDay.keys()).sort();
  if (!sortedDays.length) {
    return `<div class="card-surface"><div class="tile__meta">${escapeHtml(t("calendar.no_events"))}</div></div>`;
  }

  return `
    <div class="sheet-one-col">
      ${sortedDays
        .map((dayIso) => {
          const group = byDay.get(dayIso);
          const heading = formatDayHeading(dayIso, todayIso, tomorrowIso, lang, t);
          return `
            <div class="card-surface">
              <strong>${escapeHtml(heading)}</strong>
              ${
                group.waste.length
                  ? `<div class="waste-strip">${group.waste
                      .map((w) => {
                        const bg = safeHex(w.colorHex, "#455A64");
                        return `<span class="waste-pill" style="background: ${escapeHtml(bg)};">${renderIcon(w.icon || "delete", "schwirl-icon schwirl-icon--sm")}<span>${escapeHtml(w.label)}</span></span>`;
                      })
                      .join("")}</div>`
                  : ""
              }
              <div class="list-stack">
                ${group.events
                  .map((ev) => renderCalendarEventRow(ev, modalState.expandedEventId, lang, t))
                  .join("")}
              </div>
            </div>
          `;
        })
        .join("")}
    </div>
  `;
}

function renderCalendarMonthTab(tile, filteredEvents, wasteEntries, modalState, metrics, ctx) {
  const { t, lang, now } = ctx;
  const refNow = now instanceof Date ? now : new Date();
  const todayIso = localDateIso(refNow);
  const tomorrowIso = addDaysIso(refNow, 1);
  const year = Number.isInteger(modalState.monthYear) ? modalState.monthYear : refNow.getFullYear();
  const monthIdx = Number.isInteger(modalState.monthIndex) ? modalState.monthIndex : refNow.getMonth();
  const selectedDate = modalState.selectedDate || todayIso;

  const locale = lang === "de" ? "de-DE" : "en-US";
  const monthTitle = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }).format(
    new Date(year, monthIdx, 1, 12, 0, 0, 0)
  );
  const weekdays = t("calendar.weekdays_short").split(",");
  const grid = buildMonthGrid(year, monthIdx);

  const monthHtml = `
    <div class="card-surface">
      <div class="settings-row">
        <button type="button" class="icon-btn icon-btn--sm" data-modal-action="calendar-prev-month" aria-label="${escapeHtml(t("calendar.prev_month"))}">
          ${renderIcon("chevron_left", "schwirl-icon schwirl-icon--sm")}
        </button>
        <button type="button" class="btn btn--tonal" data-modal-action="calendar-today">
          ${escapeHtml(monthTitle)}
        </button>
        <button type="button" class="icon-btn icon-btn--sm" data-modal-action="calendar-next-month" aria-label="${escapeHtml(t("calendar.next_month"))}">
          ${renderIcon("chevron_right", "schwirl-icon schwirl-icon--sm")}
        </button>
      </div>
      <div class="month-grid">
        ${weekdays.map((wd) => `<div class="month-grid__weekday">${escapeHtml(wd.trim())}</div>`).join("")}
        ${grid
          .flat()
          .map((cell) => {
            const dayEvents = filteredEvents.filter(
              (ev) => ev.startDate <= cell.dateIso && ev.endDate > cell.dateIso
            );
            const dayWaste = wasteEntries.filter((w) => w.dateIso === cell.dateIso);
            const dotColors = [
              ...dayWaste.map((w) => safeHex(w.colorHex, "#455A64")),
              ...dayEvents.map((e) => safeHex(e.colorHex, "#4285F4")),
            ].slice(0, 3);

            const classes = [
              "month-grid__day",
              !cell.inMonth ? "month-grid__day--muted" : "",
              cell.dateIso === todayIso ? "month-grid__day--today" : "",
              cell.dateIso === selectedDate ? "month-grid__day--selected" : "",
            ]
              .filter(Boolean)
              .join(" ");

            return `
              <button
                type="button"
                class="${classes}"
                data-modal-action="calendar-select-date"
                data-date="${escapeHtml(cell.dateIso)}"
              >
                <span>${escapeHtml(String(cell.day))}</span>
                <span class="month-grid__dots">
                  ${dotColors
                    .map(
                      (c) => `<span class="month-grid__dot" style="background: ${escapeHtml(c)};"></span>`
                    )
                    .join("")}
                </span>
              </button>
            `;
          })
          .join("")}
      </div>
    </div>
  `;

  const selectedDayEvents = filteredEvents.filter(
    (ev) => ev.startDate <= selectedDate && ev.endDate > selectedDate
  );
  const selectedDayWaste = wasteEntries.filter((w) => w.dateIso === selectedDate);
  const selectedHeading = formatDayHeading(selectedDate, todayIso, tomorrowIso, lang, t);

  const dayListHtml = `
    <div class="card-surface">
      <strong>${escapeHtml(t("calendar.events_on_day", { date: selectedHeading }))}</strong>
      ${
        selectedDayWaste.length
          ? `<div class="waste-strip">${selectedDayWaste
              .map((w) => {
                const bg = safeHex(w.colorHex, "#455A64");
                return `<span class="waste-pill" style="background: ${escapeHtml(bg)};">${renderIcon(w.icon || "delete", "schwirl-icon schwirl-icon--sm")}<span>${escapeHtml(w.label)}</span></span>`;
              })
              .join("")}</div>`
          : ""
      }
      ${
        selectedDayEvents.length
          ? `<div class="list-stack">${selectedDayEvents
              .map((ev) => renderCalendarEventRow(ev, modalState.expandedEventId, lang, t))
              .join("")}</div>`
          : !selectedDayWaste.length
            ? `<div class="tile__meta">${escapeHtml(t("calendar.no_events"))}</div>`
            : ""
      }
    </div>
  `;

  if (metrics.twoColumn) {
    return `<div class="sheet-two-col">${monthHtml}${dayListHtml}</div>`;
  }
  return `<div class="sheet-one-col">${monthHtml}${dayListHtml}</div>`;
}

function renderCalendarWasteTab(wasteEntries, ctx) {
  const { t, lang, now } = ctx;
  const refNow = now instanceof Date ? now : new Date();
  const todayIso = localDateIso(refNow);
  const tomorrowIso = addDaysIso(refNow, 1);

  if (!wasteEntries.length) {
    return `<div class="card-surface"><div class="tile__meta">${escapeHtml(t("calendar.no_waste"))}</div></div>`;
  }

  return `
    <div class="list-stack">
      ${wasteEntries
        .map((w) => {
          const bg = safeHex(w.colorHex, "#455A64");
          const countdown =
            w.daysTo === 0
              ? t("tile.waste_today")
              : w.daysTo === 1
                ? t("tile.waste_tomorrow")
                : t("tile.waste_in_days", { days: w.daysTo });
          const dateLabel = formatDayHeading(w.dateIso, todayIso, tomorrowIso, lang, t);
          return `
            <div class="card-surface">
              <div class="settings-row">
                <div class="list-item__row">
                  <span class="tile__icon-badge" style="background: ${escapeHtml(bg)}; color: #FFFFFF;">
                    ${renderIcon(w.icon || "delete", "schwirl-icon")}
                  </span>
                  <div>
                    <div class="list-item__title">${escapeHtml(w.label)}</div>
                    <div class="tile__meta">${escapeHtml(dateLabel)} (${escapeHtml(w.dateIso)})</div>
                  </div>
                </div>
                <span class="waste-pill ${w.daysTo <= 1 ? "waste-pill--urgent" : ""}" style="background: ${escapeHtml(bg)};">
                  ${escapeHtml(countdown)}
                </span>
              </div>
            </div>
          `;
        })
        .join("")}
    </div>
  `;
}

function renderCalendarModal(modalState, ctx) {
  const { tile } = modalState;
  const { t, states, now, viewportWidth, calendarCache } = ctx;
  const metrics = resolveCalendarSheetMetrics(viewportWidth);
  const label = tile.label || t("calendar.title");
  const activeTab = modalState.activeTab || "agenda";
  const filterSource = modalState.filterSource || "all";

  const filteredEvents = filterCalendarEventsForModal(tile, modalState, ctx);
  const allTileEvents = Array.isArray(calendarCache?.events) ? calendarCache.events : [];
  const wasteCalEvents = allTileEvents.filter((ev) => ev.kind === "waste");
  const wasteEntries = parseWasteCollections(tile.waste_sensors, states, wasteCalEvents, now);
  const sources = Array.isArray(tile.calendars) ? tile.calendars : [];

  const refreshBtn = `
    <button type="button" class="icon-btn" data-modal-action="calendar-refresh" aria-label="${escapeHtml(t("status.refresh"))}">
      ${renderIcon("refresh", "schwirl-icon")}
    </button>
  `;

  const filterChipsHtml = `
    <div class="chip-row">
      <button
        type="button"
        class="chip ${filterSource === "all" ? "chip--selected" : ""}"
        data-modal-action="calendar-filter"
        data-filter="all"
      >
        ${escapeHtml(t("calendar.filter_all"))}
      </button>
      ${sources
        .map((src) => {
          const srcLabel = src.label || src.entity_id;
          const dotColor = safeHex(src.color_hex, src.kind === "waste" ? "#2E7D32" : "#4285F4");
          return `
            <button
              type="button"
              class="chip ${filterSource === src.entity_id ? "chip--selected" : ""}"
              data-modal-action="calendar-filter"
              data-filter="${escapeHtml(src.entity_id)}"
            >
              <span class="calendar-dot" style="background: ${escapeHtml(dotColor)};"></span>
              <span>${escapeHtml(srcLabel)}</span>
            </button>
          `;
        })
        .join("")}
      <button
        type="button"
        class="chip ${filterSource === "waste" ? "chip--selected" : ""}"
        data-modal-action="calendar-filter"
        data-filter="waste"
      >
        ${renderIcon("recycling", "schwirl-icon schwirl-icon--sm")}
        <span>${escapeHtml(t("calendar.filter_waste"))}</span>
      </button>
    </div>
  `;

  const tabs = [
    { id: "agenda", label: t("calendar.tab_agenda"), icon: "calendar_month" },
    { id: "month", label: t("calendar.tab_month"), icon: "calendar_month" },
    { id: "waste", label: t("calendar.tab_waste"), icon: "delete" },
  ];

  const tabsHtml = `
    <div class="segmented-bar ${metrics.compactTabs ? "tab-bar--compact" : ""}">
      ${tabs
        .map(
          (tb) => `
            <button
              type="button"
              class="segmented-bar__item ${activeTab === tb.id ? "segmented-bar__item--active" : ""}"
              data-modal-action="calendar-tab"
              data-tab="${escapeHtml(tb.id)}"
            >
              ${renderIcon(tb.icon, "schwirl-icon schwirl-icon--sm")}
              <span>${escapeHtml(tb.label)}</span>
            </button>
          `
        )
        .join("")}
    </div>
  `;

  let contentHtml = "";
  if (activeTab === "month") {
    contentHtml = renderCalendarMonthTab(tile, filteredEvents, wasteEntries, modalState, metrics, ctx);
  } else if (activeTab === "waste") {
    contentHtml = renderCalendarWasteTab(wasteEntries, ctx);
  } else {
    contentHtml = renderCalendarAgendaTab(tile, filteredEvents, wasteEntries, modalState, ctx);
  }

  const errorBanner = calendarCache?.errorMessage
    ? `<div class="error-box">${escapeHtml(t("calendar.partial_error", { details: calendarCache.errorMessage }))}</div>`
    : "";

  return renderSheetShell(
    label,
    tile.icon || "calendar_month",
    `${errorBanner}${filterChipsHtml}${tabsHtml}${contentHtml}`,
    ctx,
    refreshBtn
  );
}

/* ---------------- Camera Modal ---------------- */

function renderCameraModal(modalState, ctx) {
  const { tile } = modalState;
  const { states, t } = ctx;
  const entity = tile.entity_id ? states[tile.entity_id] : null;
  const label = tile.label || entity?.attributes?.friendly_name || tile.entity_id || t("camera.title");
  const { snapshotUrl, mjpegUrl } = buildCameraUrls(tile.entity_id, tile, ctx);
  const mode = modalState.streamMode || (modalState.hlsUrl ? "hls" : tile.stream_type === "mjpeg" ? "mjpeg" : "snapshot");

  let mediaHtml = "";
  if (mode === "hls" && modalState.hlsUrl) {
    mediaHtml = `<video class="camera-video" autoplay muted playsinline controls src="${escapeHtml(modalState.hlsUrl)}"></video>`;
  } else if (mode === "mjpeg") {
    mediaHtml = mjpegUrl
      ? `<img class="camera-video" src="${escapeHtml(mjpegUrl)}" alt="${escapeHtml(label)}" />`
      : `<div class="camera-tile__placeholder">${renderIcon(tile.icon || "videocam", "schwirl-icon schwirl-icon--xl")}</div>`;
  } else {
    mediaHtml = snapshotUrl
      ? `<img class="camera-video" src="${escapeHtml(snapshotUrl)}" alt="${escapeHtml(label)}" />`
      : `<div class="camera-tile__placeholder">${renderIcon(tile.icon || "videocam", "schwirl-icon schwirl-icon--xl")}</div>`;
  }

  const headerButtons = `
    <button type="button" class="icon-btn" data-modal-action="camera-refresh" aria-label="${escapeHtml(t("camera.refresh"))}">
      ${renderIcon("refresh", "schwirl-icon")}
    </button>
    <button type="button" class="icon-btn" data-modal-action="camera-fullscreen" aria-label="${escapeHtml(t("camera.fullscreen"))}">
      ${renderIcon("fullscreen", "schwirl-icon")}
    </button>
  `;

  const bodyHtml = `
    <div class="camera-stage" id="schwirl-camera-stage">
      ${mediaHtml}
    </div>
    <div class="chip-row">
      <button
        type="button"
        class="chip ${mode === "hls" ? "chip--selected" : ""}"
        data-modal-action="camera-mode"
        data-mode="hls"
      >
        ${escapeHtml(t("camera.live_stream"))}
      </button>
      <button
        type="button"
        class="chip ${mode === "mjpeg" ? "chip--selected" : ""}"
        data-modal-action="camera-mode"
        data-mode="mjpeg"
      >
        ${escapeHtml(t("camera.mjpeg_fallback"))}
      </button>
      <button
        type="button"
        class="chip ${mode === "snapshot" ? "chip--selected" : ""}"
        data-modal-action="camera-mode"
        data-mode="snapshot"
      >
        ${escapeHtml(t("camera.snapshot_mode"))}
      </button>
    </div>
  `;

  return renderSheetShell(label, tile.icon || "videocam", bodyHtml, ctx, headerButtons);
}

/* ---------------- PIN Unlock Pad Modal ---------------- */

function renderPinModal(modalState, ctx) {
  const { t } = ctx;
  const bufferLen = (modalState.pinBuffer || "").length;
  const lockedSeconds = Number(modalState.lockedSeconds) || 0;
  const dotSlots = Math.max(4, Math.min(12, bufferLen || 4));

  if (modalState.noPinConfigured) {
    const canAdminUnlock = Boolean(ctx.isAdmin);
    const bodyHtml = canAdminUnlock
      ? `
        <div class="pin-pad">
          <div class="tile__meta">${escapeHtml(t("pin.no_pin_configured"))}</div>
          ${modalState.error ? `<div class="error-box">${escapeHtml(modalState.error)}</div>` : ""}
          <button type="button" class="btn btn--primary" data-modal-action="pin-unlock-unconfigured">
            ${renderIcon("lock_open", "schwirl-icon schwirl-icon--sm")}
            <span>${escapeHtml(t("pin.unlock_anyway"))}</span>
          </button>
        </div>
      `
      : `
        <div class="pin-pad">
          <div class="error-box">${escapeHtml(modalState.error || t("pin.pin_required_no_pin_non_admin"))}</div>
          <div class="tile__meta">${escapeHtml(t("pin.pin_admin_only"))}</div>
        </div>
      `;
    return renderSheetShell(t("pin.title"), "lock", bodyHtml, ctx);
  }

  const dotsHtml = Array.from({ length: dotSlots }, (_, i) =>
    `<span class="pin-dot ${i < bufferLen ? "pin-dot--filled" : ""}"></span>`
  ).join("");

  const digits = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];
  const errorText = lockedSeconds > 0
    ? t("pin.locked_out", { seconds: lockedSeconds })
    : modalState.error || "";

  const bodyHtml = `
    <div class="pin-pad">
      <div class="tile__meta">${escapeHtml(t("pin.subtitle"))}</div>
      <div class="pin-dots" aria-label="${escapeHtml(t("pin.enter_pin"))}">${dotsHtml}</div>
      ${errorText ? `<div class="error-box">${escapeHtml(errorText)}</div>` : ""}
      <div class="pin-keypad">
        ${digits
          .map(
            (d) => `
              <button type="button" class="pin-key" data-modal-action="pin-digit" data-digit="${d}" ${lockedSeconds > 0 ? "disabled" : ""}>
                ${d}
              </button>
            `
          )
          .join("")}
        <button type="button" class="pin-key pin-key--action" data-modal-action="pin-clear" aria-label="${escapeHtml(t("pin.clear"))}">
          C
        </button>
        <button type="button" class="pin-key" data-modal-action="pin-digit" data-digit="0" ${lockedSeconds > 0 ? "disabled" : ""}>
          0
        </button>
        <button type="button" class="pin-key pin-key--action" data-modal-action="pin-backspace" aria-label="${escapeHtml(t("pin.backspace"))}">
          ←
        </button>
      </div>
      <button
        type="button"
        class="btn btn--primary"
        data-modal-action="pin-submit"
        ${bufferLen < 4 || lockedSeconds > 0 || modalState.verifying ? "disabled" : ""}
      >
        ${renderIcon("lock_open", "schwirl-icon schwirl-icon--sm")}
        <span>${escapeHtml(t("pin.submit"))}</span>
      </button>
    </div>
  `;

  return renderSheetShell(t("pin.title"), "lock", bodyHtml, ctx);
}

/* ---------------- Settings & Kiosk Lock Sheet ---------------- */

function renderSettingsModal(modalState, ctx) {
  const {
    t,
    config,
    profile,
    isLocked,
    themeOverride,
    langPref,
    heartbeatEnabled,
    wakeLockEnabled,
    integrationVersion,
    isStandalone,
    isKioskMode,
    kioskDevice,
  } = ctx;
  const profiles = Array.isArray(config?.profiles) ? config.profiles : [];
  const themeVal = themeOverride || "adaptive";
  const langVal = langPref || "auto";
  const kioskDeviceName = kioskDevice?.name || profile?.display_name || "—";
  const boundProfileName =
    profile?.display_name || profile?.device_id || kioskDevice?.profile_device_id || "—";

  const bodyHtml = `
    ${
      isKioskMode
        ? `
          <div class="card-surface">
            <span class="kiosk-badge">
              ${renderIcon("lock", "schwirl-icon schwirl-icon--sm")}
              <span>${escapeHtml(t("settings.kiosk_paired_badge"))}</span>
            </span>
            <div class="kiosk-meta-grid">
              <div class="kiosk-meta-item">
                <span class="tile__meta">${escapeHtml(t("settings.kiosk_device_name"))}</span>
                <strong class="list-item__title">${escapeHtml(kioskDeviceName)}</strong>
              </div>
              <div class="kiosk-meta-item">
                <span class="tile__meta">${escapeHtml(t("settings.kiosk_bound_profile"))}</span>
                <strong class="list-item__title">${escapeHtml(boundProfileName)}</strong>
              </div>
            </div>
          </div>
        `
        : `
          <div class="card-surface">
            <label class="settings-label" for="schwirl-setting-profile">${escapeHtml(t("settings.profile"))}</label>
            <select id="schwirl-setting-profile" class="auth-input" data-modal-select="profile">
              ${profiles
                .map(
                  (p) => `
                    <option value="${escapeHtml(p.device_id)}" ${p.device_id === profile?.device_id ? "selected" : ""}>
                      ${escapeHtml(p.display_name || p.device_id)} (${escapeHtml(p.device_id)})
                    </option>
                  `
                )
                .join("")}
            </select>
          </div>
        `
    }

    <div class="card-surface">
      <div class="settings-row">
        <div>
          <div class="list-item__title">${escapeHtml(t("settings.kiosk_lock"))}</div>
          <div class="tile__meta">${escapeHtml(isLocked ? t("settings.kiosk_locked") : t("settings.kiosk_unlocked"))}</div>
        </div>
        <button type="button" class="btn ${isLocked ? "btn--primary" : "btn--tonal"}" data-modal-action="settings-toggle-lock">
          ${renderIcon(isLocked ? "lock_open" : "lock", "schwirl-icon schwirl-icon--sm")}
          <span>${escapeHtml(isLocked ? t("settings.unlock_kiosk") : t("settings.lock_kiosk"))}</span>
        </button>
      </div>
    </div>

    <div class="card-surface">
      <strong>${escapeHtml(t("settings.theme"))}</strong>
      <div class="segmented-bar">
        ${[
          { id: "adaptive", label: t("settings.theme_adaptive") },
          { id: "day", label: t("settings.theme_day") },
          { id: "night", label: t("settings.theme_night") },
        ]
          .map(
            (opt) => `
              <button
                type="button"
                class="segmented-bar__item ${themeVal === opt.id ? "segmented-bar__item--active" : ""}"
                data-modal-action="settings-theme"
                data-value="${opt.id}"
              >
                ${escapeHtml(opt.label)}
              </button>
            `
          )
          .join("")}
      </div>
    </div>

    <div class="card-surface">
      <strong>${escapeHtml(t("settings.language"))}</strong>
      <div class="segmented-bar">
        ${[
          { id: "auto", label: t("settings.lang_auto") },
          { id: "en", label: t("settings.lang_en") },
          { id: "de", label: t("settings.lang_de") },
        ]
          .map(
            (opt) => `
              <button
                type="button"
                class="segmented-bar__item ${langVal === opt.id ? "segmented-bar__item--active" : ""}"
                data-modal-action="settings-lang"
                data-value="${opt.id}"
              >
                ${escapeHtml(opt.label)}
              </button>
            `
          )
          .join("")}
      </div>
    </div>

    <div class="card-surface">
      ${
        isKioskMode
          ? `
            <div class="settings-row">
              <span class="settings-check">${escapeHtml(t("settings.heartbeat"))}</span>
              <span class="status-pill status-pill--active">
                <span class="status-pill__dot"></span>
                <span>${escapeHtml(t("state.active"))}</span>
              </span>
            </div>
          `
          : `
            <label class="settings-row settings-check">
              <span>${escapeHtml(t("settings.heartbeat"))}</span>
              <input type="checkbox" data-modal-check="heartbeat" ${heartbeatEnabled ? "checked" : ""} />
            </label>
          `
      }
      <label class="settings-row settings-check">
        <span>${escapeHtml(t("settings.wake_lock"))}</span>
        <input type="checkbox" data-modal-check="wake_lock" ${wakeLockEnabled ? "checked" : ""} />
      </label>
    </div>

    <div class="card-surface">
      <div class="settings-row">
        <span class="tile__meta">${escapeHtml(t("settings.version"))}</span>
        <span class="status-pill">v${escapeHtml(integrationVersion || "0.7.0")}</span>
      </div>
      ${
        isKioskMode
          ? `
            <button type="button" class="btn btn--unpair" data-modal-action="settings-unpair">
              ${renderIcon("lock_open", "schwirl-icon schwirl-icon--sm")}
              <span>${escapeHtml(t("settings.kiosk_unpair_btn"))}</span>
            </button>
            <div class="kiosk-hint">${escapeHtml(t("settings.kiosk_unpair_hint"))}</div>
          `
          : isStandalone
            ? `
              <button type="button" class="btn btn--danger" data-modal-action="settings-logout">
                ${escapeHtml(t("settings.logout"))}
              </button>
            `
            : ""
      }
    </div>
  `;

  return renderSheetShell(t("settings.title"), "settings", bodyHtml, ctx);
}

/* ---------------- Doorbell, Alert & Auth Overlays ---------------- */

/**
 * Render the Live Doorbell overlay when `kiosk_doorbell_ring` fires.
 * @param {Record<string, any>|null} doorbellState
 * @param {Record<string, any>} ctx
 * @returns {string}
 */
export function renderDoorbellOverlay(doorbellState, ctx) {
  if (!doorbellState) return "";
  const { t } = ctx;
  const cameraId = doorbellState.cameraEntityId;
  const { mjpegUrl, snapshotUrl } = buildCameraUrls(cameraId, null, ctx);
  const mediaSrc = cameraId ? mjpegUrl || snapshotUrl : "";

  return `
    <div class="doorbell-overlay" role="alertdialog" aria-modal="true" aria-label="${escapeHtml(t("doorbell.title"))}">
      <div class="doorbell-card">
        ${
          mediaSrc
            ? `<img class="doorbell-card__media" src="${escapeHtml(mediaSrc)}" alt="${escapeHtml(t("doorbell.title"))}" />`
            : `<div class="doorbell-card__media doorbell-card__placeholder">${renderIcon("doorbell", "schwirl-icon schwirl-icon--xl")}</div>`
        }
        <div class="doorbell-card__footer">
          <div class="list-item__row">
            <div class="tile__icon-badge">${renderIcon("doorbell", "schwirl-icon")}</div>
            <div>
              <div class="tile__title">${escapeHtml(t("doorbell.title"))}</div>
              <div class="tile__meta">${escapeHtml(t("doorbell.ringing"))}</div>
            </div>
          </div>
          <div class="tile__actions">
            ${
              cameraId
                ? `<button type="button" class="btn btn--tonal" data-overlay-action="doorbell-open-camera" data-camera-id="${escapeHtml(cameraId)}">${escapeHtml(t("doorbell.open_camera"))}</button>`
                : ""
            }
            <button type="button" class="btn btn--primary" data-overlay-action="doorbell-dismiss">
              ${escapeHtml(t("doorbell.dismiss"))}
            </button>
          </div>
        </div>
      </div>
    </div>
  `;
}

/**
 * Render expressive `schwirl_alert` notification banners.
 * @param {Array<Record<string, any>>} alerts
 * @param {Record<string, any>} ctx
 * @returns {string}
 */
export function renderAlertBanners(alerts, ctx) {
  if (!Array.isArray(alerts) || !alerts.length) return "";
  const { t } = ctx;
  return alerts
    .map((alert) => {
      const highClass = alert.priority === "high" ? "alert-banner--high" : "";
      const title = alert.title || t("alert.default_title");
      const message = alert.message || "";
      return `
        <div class="alert-banner ${highClass}" role="status">
          <div class="list-item__row">
            ${renderIcon("warning", "schwirl-icon")}
            <div>
              <div class="list-item__title">${escapeHtml(title)}</div>
              ${message ? `<div class="tile__meta">${escapeHtml(message)}</div>` : ""}
            </div>
          </div>
          <div class="tile__actions">
            ${
              alert.cameraEntityId
                ? `<button type="button" class="btn btn--tonal" data-overlay-action="alert-open-camera" data-camera-id="${escapeHtml(alert.cameraEntityId)}" data-alert-id="${escapeHtml(alert.id)}">${escapeHtml(t("doorbell.open_camera"))}</button>`
                : ""
            }
            <button type="button" class="btn btn--outlined" data-overlay-action="alert-dismiss" data-alert-id="${escapeHtml(alert.id)}">
              ${escapeHtml(t("alert.dismiss"))}
            </button>
          </div>
        </div>
      `;
    })
    .join("");
}

/**
 * Render the standalone PWA onboarding / pairing & personal auth screen.
 * @param {Record<string, any>} authState
 * @param {Record<string, any>} ctx
 * @returns {string}
 */
export function renderAuthView(authState, ctx) {
  const { t } = ctx;
  const pairing = Boolean(authState?.pairing);
  const errorMsg = authState?.error || "";
  const targetDevice = authState?.targetDeviceId || "";
  const pairCodeDraft = authState?.pairCodeDraft || "";
  const pairNameDraft = authState?.pairNameDraft || "";

  return `
    <div class="auth-screen">
      <div class="auth-layout">
        <div class="auth-header">
          <div class="auth-card__brand">
            <div class="auth-card__logo">${renderIcon("bird", "schwirl-icon schwirl-icon--lg")}</div>
            <div>
              <h1 class="topbar__title">${escapeHtml(t("auth.title"))}</h1>
              <div class="tile__meta">${escapeHtml(t("auth.subtitle"))}</div>
            </div>
          </div>
          ${
            targetDevice
              ? `<div class="status-pill">${escapeHtml(t("auth.device_hint", { deviceId: targetDevice }))}</div>`
              : ""
          }
        </div>

        ${errorMsg ? `<div class="error-box" role="alert">${escapeHtml(errorMsg)}</div>` : ""}

        <div class="auth-cards">
          <section class="auth-card auth-card--primary" aria-labelledby="schwirl-pair-heading">
            <div class="auth-card__header">
              <h2 id="schwirl-pair-heading" class="auth-card__title">${escapeHtml(t("auth.pair_heading"))}</h2>
              <div class="tile__meta">${escapeHtml(t("auth.pair_subtitle"))}</div>
            </div>

            <form class="sheet-one-col" data-auth-form="pair">
              <div class="auth-field">
                <label class="settings-label" for="schwirl-pair-code">${escapeHtml(t("auth.pair_code_label"))}</label>
                <input
                  id="schwirl-pair-code"
                  type="text"
                  class="auth-input auth-input--code"
                  autocomplete="off"
                  autocapitalize="characters"
                  spellcheck="false"
                  maxlength="12"
                  placeholder="${escapeHtml(t("auth.pair_code_placeholder"))}"
                  value="${escapeHtml(pairCodeDraft)}"
                  ${pairing ? "disabled" : ""}
                />
              </div>

              <div class="auth-field">
                <label class="settings-label" for="schwirl-pair-name">${escapeHtml(t("auth.pair_name_label"))}</label>
                <input
                  id="schwirl-pair-name"
                  type="text"
                  class="auth-input"
                  autocomplete="off"
                  maxlength="64"
                  placeholder="${escapeHtml(t("auth.pair_name_placeholder"))}"
                  value="${escapeHtml(pairNameDraft)}"
                  ${pairing ? "disabled" : ""}
                />
              </div>

              <button type="submit" class="btn btn--primary" ${pairing ? "disabled" : ""}>
                ${
                  pairing
                    ? `<span class="auth-spinner" aria-hidden="true"></span><span>${escapeHtml(t("auth.pairing_in_progress"))}</span>`
                    : `${renderIcon("lock_open", "schwirl-icon schwirl-icon--sm")}<span>${escapeHtml(t("auth.pair_btn"))}</span>`
                }
              </button>
            </form>
          </section>

          <section class="auth-card auth-card--secondary" aria-labelledby="schwirl-oauth-heading">
            <div class="auth-card__header">
              <h2 id="schwirl-oauth-heading" class="auth-card__title">${escapeHtml(t("auth.oauth_btn"))}</h2>
              <div class="tile__meta">${escapeHtml(t("auth.oauth_personal_subtitle"))}</div>
            </div>

            <button type="button" class="btn btn--tonal" data-auth-action="oauth" ${pairing ? "disabled" : ""}>
              ${renderIcon("home", "schwirl-icon schwirl-icon--sm")}
              <span>${escapeHtml(t("auth.oauth_personal_btn"))}</span>
            </button>
          </section>
        </div>
      </div>
    </div>
  `;
}

/**
 * Render the active modal sheet when `modalState` is non-null.
 * @param {Record<string, any>|null} modalState
 * @param {Record<string, any>} ctx
 * @returns {string}
 */
export function renderActiveModal(modalState, ctx) {
  if (!modalState || typeof modalState !== "object") {
    return "";
  }
  switch (modalState.type) {
    case "light":
      return renderLightModal(modalState, ctx);
    case "climate":
      return renderClimateModal(modalState, ctx);
    case "media":
      return renderMediaModal(modalState, ctx);
    case "calendar":
      return renderCalendarModal(modalState, ctx);
    case "camera":
      return renderCameraModal(modalState, ctx);
    case "pin":
      return renderPinModal(modalState, ctx);
    case "settings":
      return renderSettingsModal(modalState, ctx);
    default:
      return "";
  }
}

const BOUND_MODAL_ROOTS = new WeakMap();

/**
 * Attach permanent delegated DOM event listeners to `rootEl` for modal sheets.
 * Safe to call once on a persistent container (`#modal-layer`) or repeatedly on replaced DOM.
 * Uses zero inline event handler attributes.
 * @param {ShadowRoot|HTMLElement} rootEl
 * @param {Record<string, any>|Function|null} modalStateOrGetter
 * @param {Record<string, Function>|Function} handlersOrGetter
 */
export function bindModalEvents(rootEl, modalStateOrGetter, handlersOrGetter = {}) {
  if (!rootEl) return;

  const getModalState =
    typeof modalStateOrGetter === "function" ? modalStateOrGetter : () => modalStateOrGetter;
  const getHandlers =
    typeof handlersOrGetter === "function" ? handlersOrGetter : () => handlersOrGetter || {};

  const alreadyBound = BOUND_MODAL_ROOTS.has(rootEl);
  BOUND_MODAL_ROOTS.set(rootEl, { getModalState, getHandlers });
  if (alreadyBound) {
    return;
  }

  rootEl.addEventListener("click", (e) => {
    const entry = BOUND_MODAL_ROOTS.get(rootEl);
    if (!entry || !entry.getModalState()) return;
    const handlers = entry.getHandlers() || {};

    const target = e.target;
    if (target?.dataset?.modalAction === "backdrop-close") {
      handlers.onClose?.();
      return;
    }

    const el = target?.closest?.("[data-modal-action]");
    if (!el || !rootEl.contains(el)) return;
    const action = el.dataset.modalAction;
    if (action === "backdrop-close") return;

    switch (action) {
      case "close":
        handlers.onClose?.();
        break;
      case "light-toggle":
        handlers.onLightToggle?.();
        break;
      case "light-kelvin-preset":
        handlers.onLightKelvin?.(Number(el.dataset.kelvin));
        break;
      case "climate-temp-step":
        handlers.onClimateTempStep?.(Number(el.dataset.delta));
        break;
      case "climate-hvac-mode":
        handlers.onClimateHvacMode?.(el.dataset.mode);
        break;
      case "climate-preset-mode":
        handlers.onClimatePresetMode?.(el.dataset.preset);
        break;
      case "media-prev":
        handlers.onMediaTransport?.("media_previous_track");
        break;
      case "media-play-pause":
        handlers.onMediaTransport?.("media_play_pause");
        break;
      case "media-next":
        handlers.onMediaTransport?.("media_next_track");
        break;
      case "media-mute":
        handlers.onMediaMuteToggle?.();
        break;
      case "media-tab":
        handlers.onMediaTab?.(el.dataset.tab);
        break;
      case "media-library-type":
        handlers.onMediaLibraryType?.(el.dataset.mediaType);
        break;
      case "media-play-preset":
        handlers.onMediaPlayPreset?.(Number(el.dataset.presetIdx));
        break;
      case "media-play-item":
        handlers.onMediaPlayItem?.(el.dataset.mediaId, el.dataset.mediaType);
        break;
      case "media-search-submit": {
        const input = rootEl.querySelector("[data-modal-input='media-search']");
        handlers.onMediaSearch?.(input?.value || "");
        break;
      }
      case "media-join":
        handlers.onMediaJoin?.(el.dataset.speakerId);
        break;
      case "media-unjoin":
        handlers.onMediaUnjoin?.(el.dataset.speakerId);
        break;
      case "calendar-refresh":
        handlers.onCalendarRefresh?.();
        break;
      case "calendar-filter":
        handlers.onCalendarFilter?.(el.dataset.filter);
        break;
      case "calendar-tab":
        handlers.onCalendarTab?.(el.dataset.tab);
        break;
      case "calendar-prev-month":
        handlers.onCalendarMonthStep?.(-1);
        break;
      case "calendar-next-month":
        handlers.onCalendarMonthStep?.(1);
        break;
      case "calendar-today":
        handlers.onCalendarToday?.();
        break;
      case "calendar-select-date":
        handlers.onCalendarSelectDate?.(el.dataset.date);
        break;
      case "calendar-toggle-event":
        handlers.onCalendarToggleEvent?.(el.dataset.eventId);
        break;
      case "camera-refresh":
        handlers.onCameraRefresh?.();
        break;
      case "camera-fullscreen": {
        const stage =
          rootEl.getElementById?.("schwirl-camera-stage") ||
          rootEl.querySelector("#schwirl-camera-stage");
        if (stage && typeof stage.requestFullscreen === "function") {
          stage.requestFullscreen().catch(() => {
            // Ignore fullscreen rejection on restricted platforms.
          });
        }
        break;
      }
      case "camera-mode":
        handlers.onCameraMode?.(el.dataset.mode);
        break;
      case "pin-digit":
        handlers.onPinDigit?.(el.dataset.digit);
        break;
      case "pin-clear":
        handlers.onPinClear?.();
        break;
      case "pin-backspace":
        handlers.onPinBackspace?.();
        break;
      case "pin-submit":
        handlers.onPinSubmit?.();
        break;
      case "pin-unlock-unconfigured":
        handlers.onPinUnlockUnconfigured?.();
        break;
      case "settings-toggle-lock":
        handlers.onSettingsToggleLock?.();
        break;
      case "settings-theme":
        handlers.onSettingsTheme?.(el.dataset.value);
        break;
      case "settings-lang":
        handlers.onSettingsLang?.(el.dataset.value);
        break;
      case "settings-logout":
        handlers.onSettingsLogout?.();
        break;
      case "settings-unpair":
        handlers.onSettingsUnpair?.();
        break;
      default:
        break;
    }
  });

  rootEl.addEventListener("change", (e) => {
    const entry = BOUND_MODAL_ROOTS.get(rootEl);
    if (!entry || !entry.getModalState()) return;
    const handlers = entry.getHandlers() || {};
    const target = e.target;

    const slider = target?.closest?.("[data-modal-slider]");
    if (slider && rootEl.contains(slider)) {
      const kind = slider.dataset.modalSlider;
      const val = Number(slider.value);
      if (kind === "light-brightness") {
        handlers.onLightBrightness?.(val);
      } else if (kind === "light-kelvin") {
        handlers.onLightKelvin?.(val);
      } else if (kind === "media-volume") {
        handlers.onMediaVolume?.(val);
      }
      return;
    }

    const profileSelect = target?.closest?.("[data-modal-select='profile']");
    if (profileSelect && rootEl.contains(profileSelect)) {
      handlers.onSettingsProfileChange?.(profileSelect.value);
      return;
    }

    const chk = target?.closest?.("[data-modal-check]");
    if (chk && rootEl.contains(chk)) {
      if (chk.dataset.modalCheck === "heartbeat") {
        handlers.onSettingsHeartbeat?.(Boolean(chk.checked));
      } else if (chk.dataset.modalCheck === "wake_lock") {
        handlers.onSettingsWakeLock?.(Boolean(chk.checked));
      }
    }
  });

  rootEl.addEventListener("input", (e) => {
    const entry = BOUND_MODAL_ROOTS.get(rootEl);
    if (!entry || !entry.getModalState()) return;
    const handlers = entry.getHandlers() || {};
    const searchInput = e.target?.closest?.("[data-modal-input='media-search']");
    if (searchInput && rootEl.contains(searchInput)) {
      handlers.onMediaSearchDraft?.(searchInput.value);
    }
  });

  rootEl.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    const entry = BOUND_MODAL_ROOTS.get(rootEl);
    if (!entry || !entry.getModalState()) return;
    const handlers = entry.getHandlers() || {};
    const searchInput = e.target?.closest?.("[data-modal-input='media-search']");
    if (searchInput && rootEl.contains(searchInput)) {
      e.preventDefault();
      handlers.onMediaSearch?.(searchInput.value);
    }
  });

  // Video error events do not bubble; capture phase detects HLS playback failures cleanly.
  rootEl.addEventListener(
    "error",
    (e) => {
      if (!e.target?.matches?.("video.camera-video")) return;
      const entry = BOUND_MODAL_ROOTS.get(rootEl);
      if (!entry || !entry.getModalState()) return;
      const handlers = entry.getHandlers() || {};
      handlers.onCameraMode?.("mjpeg");
    },
    true
  );
}
