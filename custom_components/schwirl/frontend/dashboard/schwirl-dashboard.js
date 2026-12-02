/**
 * Schwirl Material 3 Expressive Web Dashboard custom element (`<schwirl-dashboard-panel>`).
 * Supports both Home Assistant Sidebar Panel (`set hass`) and Standalone Fullscreen PWA mode.
 */

import {
  DASHBOARD_LANG_KEY,
  createTranslator,
  resolveDashboardLanguage,
} from "./dashboard-i18n.js";
import { SchwirlHaClient } from "./ha-client.js";
import { SchwirlKioskClient } from "./kiosk-client.js";
import { renderIcon } from "./icons.js";
import {
  bindModalEvents,
  renderActiveModal,
  renderAlertBanners,
  renderAuthView,
  renderDoorbellOverlay,
} from "./modals.js";
import {
  applyAccentSeed,
  escapeHtml,
  normalizeCalendarEvents,
  parseMaLibrary,
  parseMaQueue,
  parseMaSearch,
  resolveEffectiveTheme,
  resolveViewportClass,
} from "./state-helpers.js";
import { renderTile } from "./tiles.js";

const TOKENS_CSS_URL = new URL("./tokens.css", import.meta.url).href;

const STORAGE_KEYS = {
  deviceId: "schwirl_dashboard_device_id",
  themeOverride: "schwirl_dashboard_theme",
  heartbeat: "schwirl_dashboard_heartbeat",
  wakeLock: "schwirl_dashboard_wake_lock",
  kioskLock: "schwirl_dashboard_kiosk_lock",
};

const EXTRA_STYLES = `
  #shell { width: 100%; min-height: 100%; }
  .icon-btn--sm { width: 36px; height: 36px; }
  .tile__title-group { display: flex; align-items: center; gap: 10px; min-width: 0; }
  .tile__temp-badge { font-size: 22px; font-weight: 700; font-variant-numeric: tabular-nums; }
  .calendar-preview-group { display: flex; flex-direction: column; gap: 3px; }
  .calendar-preview-group__label {
    font-size: 11px; font-weight: 700; text-transform: uppercase;
    letter-spacing: 0.04em; color: var(--md-on-surface-variant); margin-top: 2px;
  }
  .camera-tile__placeholder {
    width: 100%; min-height: 180px; display: grid; place-items: center;
    background: var(--md-surface-container-highest); color: var(--md-on-surface-variant);
  }
  .modal-sheet__header-actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
  .modal-sheet__title-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .climate-stepper { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
  .climate-stepper__current { font-size: 32px; font-weight: 700; font-variant-numeric: tabular-nums; }
  .climate-stepper__controls { display: flex; align-items: center; gap: 12px; }
  .climate-stepper__target { text-align: center; min-width: 72px; }
  .climate-stepper__value { font-size: 26px; font-weight: 700; font-variant-numeric: tabular-nums; }
  .media-sheet__hero { display: flex; align-items: center; gap: 14px; min-width: 0; }
  .media-sheet__art {
    width: 72px; height: 72px; border-radius: 18px; object-fit: cover; flex-shrink: 0;
    background: var(--md-surface-container-highest);
  }
  .media-sheet__art--placeholder { display: grid; place-items: center; color: var(--md-primary); }
  .media-sheet__meta { flex: 1 1 auto; min-width: 0; }
  .media-sheet__transport { display: flex; align-items: center; justify-content: center; gap: 16px; padding: 4px 0; }
  .settings-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .settings-check { cursor: pointer; font-weight: 600; font-size: 14px; }
  .settings-check input { width: 20px; height: 20px; accent-color: var(--md-primary); cursor: pointer; }
  .settings-label { font-size: 13px; font-weight: 700; color: var(--md-on-surface-variant); }
  .search-row { display: flex; gap: 8px; align-items: center; }
  .search-row .auth-input { flex: 1 1 auto; min-width: 0; }
  .list-stack { display: flex; flex-direction: column; gap: 8px; }
  .list-item {
    width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 10px;
    padding: 10px 12px; border-radius: 14px; background: var(--md-surface-container-lowest);
    border: 1px solid var(--md-outline-variant); text-align: left;
  }
  .list-item--col { flex-direction: column; align-items: stretch; }
  .list-item__row { display: flex; align-items: center; gap: 10px; min-width: 0; }
  .list-item__content { flex: 1 1 auto; min-width: 0; }
  .list-item__title {
    font-size: 14px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .calendar-event__desc {
    font-size: 13px; color: var(--md-on-surface-variant); padding-top: 6px;
    border-top: 1px solid var(--md-outline-variant); white-space: pre-wrap;
  }
  .camera-stage {
    width: 100%; background: #080B0E; border-radius: 20px; overflow: hidden;
    display: grid; place-items: center;
  }
  .camera-video { width: 100%; max-height: 60vh; aspect-ratio: 16 / 9; object-fit: contain; display: block; }
  .doorbell-card__placeholder { display: grid; place-items: center; color: #FFFFFF; }
  .empty-state {
    padding: 36px 24px; text-align: center; border-radius: 24px;
    background: var(--md-surface-container); border: 1px solid var(--md-outline-variant);
    display: flex; flex-direction: column; align-items: center; gap: 12px;
  }
  .toast-banner {
    position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%); z-index: 200;
    padding: 10px 18px; border-radius: var(--pill-radius);
    background: var(--md-on-bg); color: var(--md-bg); font-size: 13px; font-weight: 600;
    box-shadow: var(--elevation-2);
  }
`;

function safeReadStorage(key) {
  try {
    return window.localStorage.getItem(key);
  } catch (_err) {
    return null;
  }
}

function safeWriteStorage(key, value) {
  try {
    if (value === null || value === undefined || value === "") {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, String(value));
    }
  } catch (_err) {
    // Ignore storage restriction errors.
  }
}

function localDateIso(date) {
  const d = date instanceof Date ? date : new Date(date || Date.now());
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

class SchwirlDashboardPanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });

    this._client = new SchwirlHaClient();
    this._hass = null;
    this._panel = null;
    this._isStandalone = false;
    this._booted = false;

    this._config = null;
    this._user = null;
    this._bootstrapUser = null;
    this._kioskDevice = null;
    this._hasGlobalPin = false;
    this._activeProfileHasPin = false;
    this._integrationVersion = "0.7.0";
    this._musicAssistantEntries = [];
    this._states = {};
    this._connectionStatus = "disconnected";
    this._loading = true;
    this._loadError = "";

    this._urlParams = this._readUrlParams();
    const storedLock = this._readStoredKioskLock();
    this._selectedDeviceId =
      this._urlParams.deviceId || safeReadStorage(STORAGE_KEYS.deviceId) || "";
    if (this._urlParams.lock) {
      this._writeStoredKioskLock(true, this._selectedDeviceId);
    }
    this._isLocked = Boolean(storedLock?.locked || this._urlParams.lock);
    this._selectedPageId = "";

    this._themeOverride = safeReadStorage(STORAGE_KEYS.themeOverride) || "adaptive";
    this._langPref = safeReadStorage(DASHBOARD_LANG_KEY) || "auto";

    const storedHeartbeat = safeReadStorage(STORAGE_KEYS.heartbeat);
    this._heartbeatEnabled =
      storedHeartbeat !== null ? storedHeartbeat === "true" : this._isLocked;

    const storedWakeLock = safeReadStorage(STORAGE_KEYS.wakeLock);
    this._wakeLockEnabled =
      storedWakeLock !== null ? storedWakeLock === "true" : this._isLocked;

    this._viewportWidth = typeof window !== "undefined" ? window.innerWidth : 1024;
    this._viewportClass = resolveViewportClass(this._viewportWidth);

    this._modal = null;
    this._doorbell = null;
    this._alerts = [];
    this._toast = null;
    this._recentlyActivatedSceneId = null;
    this._relevantEntityIds = new Set();
    this._sliderDragging = false;
    this._deferredModalRender = false;
    this._pendingRender = { shell: false, modal: false, overlay: false, toast: false };
    this._rafId = null;
    this._domInitialized = false;
    this._shellEl = null;
    this._modalEl = null;
    this._overlayEl = null;
    this._toastEl = null;

    this._authState = {
      pairCodeDraft: "",
      pairNameDraft: "",
      pairing: false,
      error: "",
      targetDeviceId: this._urlParams.deviceId || "",
    };

    this._calendarCache = {
      events: [],
      isLoading: false,
      errorMessage: null,
      lastUpdatedMs: 0,
    };

    this._cameraRefreshTick = 0;
    this._unsubs = [];
    this._resizeObserver = null;
    this._clockTimer = null;
    this._heartbeatTimer = null;
    this._calendarTimer = null;
    this._cameraTimer = null;
    this._doorbellTimer = null;
    this._pinLockoutTimer = null;
    this._sceneTimer = null;
    this._toastTimer = null;
    this._wakeLockSentinel = null;
    this._boundVisibilityHandler = () => this._handleVisibilityChange();
    this._boundKeydownHandler = (e) => {
      if (e.key === "Escape" && this._modal) {
        this._closeModal();
      }
    };
    this._boundPointerEndHandler = () => this._clearSliderDragging();
    this._ensureShadowDom();
  }

  _clearSliderDragging() {
    if (!this._sliderDragging) return;
    this._sliderDragging = false;
    if (this._deferredModalRender) {
      this._deferredModalRender = false;
      if (
        this._modal &&
        (this._modal.type === "light" || this._modal.type === "climate" || this._modal.type === "media")
      ) {
        this._scheduleRender({ modal: true });
      }
    }
  }

  _readStoredKioskLock() {
    const raw = safeReadStorage(STORAGE_KEYS.kioskLock);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.locked === true) {
        return {
          locked: true,
          device_id: typeof parsed.device_id === "string" ? parsed.device_id : "",
        };
      }
    } catch (_err) {
      // Ignore malformed storage entry.
    }
    return null;
  }

  _writeStoredKioskLock(locked, deviceId = "") {
    if (locked) {
      safeWriteStorage(
        STORAGE_KEYS.kioskLock,
        JSON.stringify({
          locked: true,
          device_id: String(deviceId || this._selectedDeviceId || ""),
        })
      );
    } else {
      safeWriteStorage(STORAGE_KEYS.kioskLock, null);
    }
  }

  _readUrlParams() {
    if (typeof window === "undefined") {
      return { deviceId: "", lock: false };
    }
    const params = new URLSearchParams(window.location.search);
    return {
      deviceId: (params.get("device_id") || "").trim(),
      lock: params.get("lock") === "1" || params.get("lock") === "true",
    };
  }

  _readPairingCodeFromUrl() {
    if (typeof window === "undefined") return "";
    const params = new URLSearchParams(window.location.search);
    for (const [key, val] of params.entries()) {
      if (key.toLowerCase() === "pair" && typeof val === "string" && val.trim()) {
        return val.trim().toUpperCase();
      }
    }
    return "";
  }

  _stripPairingParamsFromUrl() {
    if (typeof window === "undefined" || !window.history?.replaceState) return;
    try {
      const url = new URL(window.location.href);
      let changed = false;
      for (const key of Array.from(url.searchParams.keys())) {
        const lower = key.toLowerCase();
        if (lower === "pair" || lower === "code") {
          url.searchParams.delete(key);
          changed = true;
        }
      }
      if (changed) {
        window.history.replaceState({}, document.title, url.toString());
      }
    } catch (_err) {
      // Ignore history restriction errors inside sandboxed iframes.
    }
  }

  _syncLockToUrl() {
    if (typeof window === "undefined" || !window.history?.replaceState) return;
    try {
      const url = new URL(window.location.href);
      if (this._isLocked) {
        url.searchParams.set("lock", "1");
      } else {
        url.searchParams.delete("lock");
      }
      if (this._selectedDeviceId) {
        url.searchParams.set("device_id", this._selectedDeviceId);
      }
      window.history.replaceState({}, document.title, url.toString());
    } catch (_err) {
      // Ignore history restriction errors inside sandboxed iframes.
    }
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass || null;
    if (!hass) return;

    this._client.setHass(hass);
    if (first && this.isConnected) {
      this._bootHaPanel();
    }
  }

  set panel(panel) {
    this._panel = panel;
    if (panel?.config?.version && !this._integrationVersion) {
      this._integrationVersion = String(panel.config.version);
    }
  }

  connectedCallback() {
    this._isStandalone = this.hasAttribute("standalone");
    if (!this._client || this._client.isDestroyed?.()) {
      this._client = new SchwirlHaClient();
      this._unsubs = [];
      if (this._hass) {
        this._client.setHass(this._hass);
      }
    }

    const urlParams = this._readUrlParams();
    if (urlParams.lock) {
      this._writeStoredKioskLock(true, urlParams.deviceId || this._selectedDeviceId);
    }
    const storedLock = this._readStoredKioskLock();
    if (storedLock?.locked || urlParams.lock) {
      this._isLocked = true;
    }

    this._ensureShadowDom();
    this._attachClientListeners();
    this._setupResizeObserver();
    this._startClockAndCameraTimers();
    document.addEventListener("visibilitychange", this._boundVisibilityHandler);
    document.addEventListener("keydown", this._boundKeydownHandler);
    window.addEventListener("pointerup", this._boundPointerEndHandler);
    window.addEventListener("pointercancel", this._boundPointerEndHandler);

    if (this._wakeLockEnabled) {
      this._acquireWakeLock();
    }

    if (this._isStandalone && !this._hass) {
      this._bootStandalone();
    } else if (this._hass && !this._booted) {
      this._bootHaPanel();
    } else {
      this._scheduleRender({
        shell: true,
        modal: Boolean(this._modal),
        overlay: Boolean(this._doorbell),
      });
    }
  }

  _teardownClient() {
    this._unsubs.forEach((u) => {
      try {
        u();
      } catch (_err) {
        // Ignore teardown errors.
      }
    });
    this._unsubs = [];
    try {
      this._client?.destroy?.();
    } catch (_err) {
      // Ignore client destroy errors.
    }
  }

  disconnectedCallback() {
    if (this._rafId !== null) {
      if (typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(this._rafId);
      } else {
        clearTimeout(this._rafId);
      }
      this._rafId = null;
    }
    this._pendingRender = { shell: false, modal: false, overlay: false, toast: false };

    this._teardownClient();

    if (this._resizeObserver) {
      this._resizeObserver.disconnect();
      this._resizeObserver = null;
    }

    clearInterval(this._clockTimer);
    clearInterval(this._heartbeatTimer);
    clearInterval(this._calendarTimer);
    clearInterval(this._cameraTimer);
    clearTimeout(this._doorbellTimer);
    clearInterval(this._pinLockoutTimer);
    clearTimeout(this._sceneTimer);
    clearTimeout(this._toastTimer);

    this._releaseWakeLock();
    document.removeEventListener("visibilitychange", this._boundVisibilityHandler);
    document.removeEventListener("keydown", this._boundKeydownHandler);
    window.removeEventListener("pointerup", this._boundPointerEndHandler);
    window.removeEventListener("pointercancel", this._boundPointerEndHandler);
  }

  _rebuildRelevantEntityIds() {
    const ids = new Set();
    const addId = (val) => {
      if (typeof val === "string" && val.trim()) {
        ids.add(val.trim());
      }
    };
    const addTileEntities = (tile) => {
      if (!tile || typeof tile !== "object") return;
      addId(tile.entity_id);
      addId(tile.weather_entity_id);
      addId(tile.indoor_temp_entity_id);
      if (Array.isArray(tile.group_members)) {
        tile.group_members.forEach(addId);
      }
      if (Array.isArray(tile.calendars)) {
        tile.calendars.forEach((c) => addId(c?.entity_id));
      }
      if (Array.isArray(tile.waste_sensors)) {
        tile.waste_sensors.forEach((w) => addId(w?.entity_id));
      }
    };

    const profile = this._activeProfile();
    if (profile) {
      addId(profile.dnd_entity_id);
      let needsAutoWaste = false;
      let needsAutoCal = false;
      for (const pg of profile.pages || []) {
        for (const tile of pg?.tiles || []) {
          addTileEntities(tile);
          if (tile?.type === "calendar") {
            if (!Array.isArray(tile.waste_sensors) || tile.waste_sensors.length === 0) {
              needsAutoWaste = true;
            }
            if (!Array.isArray(tile.calendars) || tile.calendars.length === 0) {
              needsAutoCal = true;
            }
          }
        }
      }
      if (needsAutoWaste || needsAutoCal) {
        for (const [eid, st] of Object.entries(this._states || {})) {
          if (needsAutoCal && eid.startsWith("calendar.")) {
            ids.add(eid);
          } else if (needsAutoWaste && eid.startsWith("sensor.")) {
            const attrs = st?.attributes || {};
            if ("daysTo" in attrs || "days_to" in attrs || "types" in attrs) {
              ids.add(eid);
            }
          }
        }
      }
    }

    const theme = this._config?.theme;
    if (theme && typeof theme === "object") {
      addId(theme.theme_entity_id);
      addId(theme.brightness_entity_id);
      addId(theme.lux_sensor_entity_id);
    }

    addId(this._config?.intercom?.global_dnd_entity_id);
    addId(this._config?.doorbell?.default_camera_entity_id);
    if (this._modal?.tile) {
      addTileEntities(this._modal.tile);
    }

    this._relevantEntityIds = ids;
  }

  _attachClientListeners() {
    if (this._unsubs.length > 0) return;

    this._unsubs.push(
      this._client.onStateChange((statesOrChanged, maybeChangedIds) => {
        const changedIds =
          statesOrChanged instanceof Set ? statesOrChanged : maybeChangedIds;
        this._states =
          statesOrChanged instanceof Set
            ? this._client.getStates()
            : statesOrChanged || this._client.getStates() || {};

        if (changedIds instanceof Set) {
          let hasRelevant = false;
          for (const id of changedIds) {
            if (this._relevantEntityIds.has(id)) {
              hasRelevant = true;
              break;
            }
          }
          if (!hasRelevant) {
            return;
          }
        }

        this._applyTheme();

        const isStateSyncedModal =
          Boolean(this._modal) &&
          (this._modal.type === "light" ||
            this._modal.type === "climate" ||
            this._modal.type === "media");
        const shouldRenderModal = isStateSyncedModal && !this._sliderDragging;
        if (isStateSyncedModal && this._sliderDragging) {
          this._deferredModalRender = true;
        }

        this._scheduleRender({ shell: true, modal: shouldRenderModal });
      }),
      this._client.onConnectionChange((status) => {
        this._connectionStatus = status;
        if (status === "auth_required" || status === "auth_error") {
          this._loading = false;
        }
        this._scheduleRender({ shell: true });
      }),
      this._client.onEvent("schwirl_config_updated", (evt) => {
        const activeId = this._activeProfile()?.device_id;
        if (!evt?.device_id || evt.device_id === activeId) {
          this._loadBootstrap();
        }
      }),
      this._client.onEvent("kiosk_doorbell_ring", (evt) => {
        this._handleDoorbellRing(evt);
      }),
      this._client.onEvent("schwirl_alert", (evt) => {
        this._handleSchwirlAlert(evt);
      })
    );

    if (typeof this._client.onSignedUrlReady === "function") {
      this._unsubs.push(
        this._client.onSignedUrlReady(() => {
          const needOverlay = Boolean(
            this._doorbell && !this._overlayEl?.querySelector("img.doorbell-card__media")
          );
          this._scheduleRender({ shell: true, modal: true, overlay: needOverlay });
        })
      );
    }

    if (typeof this._client.onRevoked === "function") {
      this._unsubs.push(
        this._client.onRevoked((info) => {
          this._handleKioskRevoked(info);
        })
      );
    }
  }

  _setupResizeObserver() {
    if (typeof ResizeObserver === "undefined") return;
    this._resizeObserver?.disconnect();
    this._resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      const nextWidth = Math.round(entry?.contentRect?.width || this.clientWidth || window.innerWidth);
      if (!nextWidth || nextWidth === this._viewportWidth) return;

      const prevClass = this._viewportClass;
      const prevTwoCol = prevClass === "expanded" || this._viewportWidth >= 700;
      const prevCompactTabs = this._viewportWidth <= 460;

      this._viewportWidth = nextWidth;
      this._viewportClass = resolveViewportClass(nextWidth);

      const nextTwoCol = this._viewportWidth >= 700;
      const nextCompactTabs = this._viewportWidth <= 460;
      const classChanged = prevClass !== this._viewportClass;
      const modalChanged = Boolean(
        this._modal && (prevTwoCol !== nextTwoCol || prevCompactTabs !== nextCompactTabs)
      );
      if (classChanged || modalChanged) {
        this._scheduleRender({ shell: classChanged, modal: modalChanged });
      }
    });
    this._resizeObserver.observe(this);
  }

  _startClockAndCameraTimers() {
    clearInterval(this._clockTimer);
    this._clockTimer = window.setInterval(() => {
      this._updateClockAndWeatherOnly();
    }, 15_000);

    clearInterval(this._cameraTimer);
    this._cameraTimer = window.setInterval(() => {
      const page = this._activePage();
      const hasCamTile = Boolean(page?.tiles?.some((t) => t.type === "camera"));
      const camModalSnap =
        this._modal?.type === "camera" && this._modal.streamMode === "snapshot";
      if (hasCamTile || camModalSnap) {
        this._cameraRefreshTick += 1;
        if (!this._modal || camModalSnap) {
          this._scheduleRender({
            shell: hasCamTile && !this._modal,
            modal: camModalSnap,
          });
        }
      }
    }, 10_000);

    clearInterval(this._calendarTimer);
    this._calendarTimer = window.setInterval(() => {
      this._refreshCalendars();
    }, 15 * 60_000);
  }

  _updateClockAndWeatherOnly() {
    const r = this.shadowRoot;
    if (!r) return;
    const lang = this._resolvedLang();
    const locale = lang === "de" ? "de-DE" : "en-US";
    const now = new Date();
    const topClock = r.querySelector(".topbar__clock");
    if (topClock) {
      topClock.textContent = new Intl.DateTimeFormat(locale, {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).format(now);
    }
    if (!this._modal) {
      const hasWeatherClock = Boolean(
        this._activePage()?.tiles?.some((t) => t.type === "weather_clock")
      );
      if (hasWeatherClock) {
        this._scheduleRender({ shell: true });
      }
    }
  }

  async _bootHaPanel() {
    this._booted = true;
    await this._loadBootstrap();
  }

  async _bootStandalone() {
    this._booted = true;
    const pairCode = this._readPairingCodeFromUrl();
    if (pairCode) {
      await this._pairAndConnect(pairCode, "");
      return;
    }

    if (SchwirlKioskClient.hasStoredToken()) {
      try {
        await this._connectKioskClient();
      } catch (err) {
        if (this._client?.mode === "kiosk") {
          this._loading = false;
          this._loadError = err?.message || "Connection failed";
          this._scheduleRender({ shell: true });
        }
      }
      return;
    }

    if (this._client?.mode !== "ha") {
      this._teardownClient();
      this._client = new SchwirlHaClient();
      this._attachClientListeners();
    }

    this._loading = true;
    this._scheduleRender({ shell: true });

    try {
      const oauthResult = await this._client.handleOAuthCallback();
      if (oauthResult.handled) {
        if (oauthResult.deviceId) {
          this._selectedDeviceId = oauthResult.deviceId;
          this._authState.targetDeviceId = oauthResult.deviceId;
        }
        if (oauthResult.lock) {
          this._setKioskLocked(true);
        }
        if (!oauthResult.ok) {
          const t = createTranslator(this._resolvedLang());
          this._authState.error = t("auth.error_oauth_failed", {
            error: oauthResult.error || "unknown",
          });
          this._loading = false;
          this._connectionStatus = "auth_error";
          this._scheduleRender({ shell: true });
          return;
        }
      }

      if (!this._client.hasStandaloneAuth()) {
        this._loading = false;
        this._connectionStatus = "auth_required";
        this._scheduleRender({ shell: true });
        return;
      }

      const connected = await this._client.connectStandalone();
      if (!connected) {
        this._loading = false;
        this._scheduleRender({ shell: true });
        return;
      }

      await this._loadBootstrap();
    } catch (err) {
      this._loading = false;
      this._authState.error = err?.message || "Connection failed";
      this._connectionStatus = "auth_error";
      this._scheduleRender({ shell: true });
    }
  }

  async _pairAndConnect(code, clientName = "") {
    const t = createTranslator(this._resolvedLang());
    const normalizedCode = String(code || "").trim().toUpperCase();
    const cleanedName = String(clientName || "").trim();

    this._authState = {
      ...this._authState,
      pairing: true,
      pairCodeDraft: normalizedCode,
      pairNameDraft: cleanedName,
      error: "",
    };
    this._connectionStatus = "auth_required";
    this._loading = false;
    this._scheduleRender({ shell: true });

    let pairResult = null;
    try {
      pairResult = await SchwirlKioskClient.pair(normalizedCode, cleanedName);
    } catch (err) {
      const status = Number(err?.status || err?.code || 0);
      const errMsg =
        status === 429 || /429|rate.?limit/i.test(String(err?.message || ""))
          ? t("auth.pair_error_rate_limited")
          : status === 400 || status === 401 || status === 403 || status === 404
            ? t("auth.pair_error_invalid")
            : err?.message || t("auth.pair_error_invalid");
      this._authState = {
        ...this._authState,
        pairing: false,
        error: errMsg,
      };
      this._connectionStatus = "auth_error";
      this._loading = false;
      this._scheduleRender({ shell: true });
      return;
    }

    this._stripPairingParamsFromUrl();
    this._kioskDevice =
      pairResult?.device || SchwirlKioskClient.getStoredPairing()?.device || null;
    this._authState = {
      ...this._authState,
      pairing: false,
      pairCodeDraft: "",
      pairNameDraft: "",
      error: "",
    };

    try {
      await this._connectKioskClient();
    } catch (err) {
      if (this._client?.mode === "kiosk") {
        this._loading = false;
        this._loadError = err?.message || "Connection failed";
        this._scheduleRender({ shell: true });
      }
    }
  }

  async _connectKioskClient() {
    this._teardownClient();
    this._client = new SchwirlKioskClient();
    this._attachClientListeners();
    this._kioskDevice =
      this._kioskDevice || SchwirlKioskClient.getStoredPairing()?.device || null;

    if (safeReadStorage(STORAGE_KEYS.wakeLock) === null) {
      this._wakeLockEnabled = true;
      this._acquireWakeLock();
    }

    this._loading = true;
    this._connectionStatus = "connecting";
    this._scheduleRender({ shell: true });

    const connected = await this._client.connectStandalone();
    if (!connected) {
      if (this._client?.mode === "kiosk") {
        this._loading = false;
        this._scheduleRender({ shell: true });
      }
      return;
    }

    await this._loadBootstrap();
  }

  _resetSessionToAuth(errorMsg = "") {
    clearInterval(this._heartbeatTimer);
    this._heartbeatTimer = null;
    clearInterval(this._calendarTimer);
    this._calendarTimer = null;
    clearInterval(this._cameraTimer);
    this._cameraTimer = null;
    clearInterval(this._pinLockoutTimer);
    this._pinLockoutTimer = null;
    clearTimeout(this._doorbellTimer);
    this._doorbellTimer = null;
    clearTimeout(this._sceneTimer);
    this._sceneTimer = null;

    this._teardownClient();
    this._client = new SchwirlHaClient();
    this._attachClientListeners();

    this._config = null;
    this._user = null;
    this._bootstrapUser = null;
    this._kioskDevice = null;
    this._states = {};
    this._alerts = [];
    this._doorbell = null;
    this._modal = null;
    this._loadError = "";
    this._loading = false;
    this._hasGlobalPin = false;
    this._activeProfileHasPin = false;
    this._isLocked = false;
    this._writeStoredKioskLock(false);
    safeWriteStorage(STORAGE_KEYS.deviceId, null);
    this._selectedDeviceId = this._urlParams.deviceId || "";
    this._selectedPageId = "";
    this._musicAssistantEntries = [];
    this._calendarCache = {
      events: [],
      isLoading: false,
      errorMessage: null,
      lastUpdatedMs: 0,
    };
    this._rebuildRelevantEntityIds();

    this._authState = {
      pairCodeDraft: "",
      pairNameDraft: "",
      pairing: false,
      error: errorMsg,
      targetDeviceId: this._urlParams.deviceId || "",
    };
    this._connectionStatus = "auth_required";
    this._scheduleRender({ shell: true, modal: true, overlay: true });
  }

  _handleKioskRevoked(_info) {
    const t = createTranslator(this._resolvedLang());
    this._resetSessionToAuth(t("toast.kiosk_revoked"));
  }

  _performKioskUnpair() {
    const t = createTranslator(this._resolvedLang());
    try {
      this._client.logout();
    } catch (_err) {
      // Ignore logout cleanup errors.
    }
    this._resetSessionToAuth("");
    this._showToast(t("toast.kiosk_unpaired"));
  }

  async _loadBootstrap() {
    this._loading = true;
    this._loadError = "";
    this._scheduleRender({ shell: true });

    try {
      const data = await this._client.bootstrap();
      this._config = data?.config || null;
      this._bootstrapUser = data?.user || null;
      this._user = this._bootstrapUser;
      if (data?.kiosk_device && typeof data.kiosk_device === "object") {
        this._kioskDevice = data.kiosk_device;
      } else if (data?.device && typeof data.device === "object") {
        this._kioskDevice = data.device;
      } else if (this._client?.mode === "kiosk") {
        this._kioskDevice =
          this._client.getDevice?.() ||
          SchwirlKioskClient.getStoredPairing()?.device ||
          this._kioskDevice;
      }
      this._hasGlobalPin = Boolean(data?.has_global_pin);
      if (data?.integration_version) {
        this._integrationVersion = String(data.integration_version);
      }
      this._musicAssistantEntries = Array.isArray(data?.music_assistant_entries)
        ? data.music_assistant_entries
        : [];
      this._states = this._client.getStates();
      this._ensureValidSelections();
      this._rebuildRelevantEntityIds();
      this._loading = false;
      this._applyTheme();
      this._startClockAndCameraTimers();
      this._configureHeartbeatTimer();
      this._scheduleRender({ shell: true, modal: Boolean(this._modal) });
      await this._refreshCalendars();
    } catch (err) {
      this._loading = false;
      this._loadError = err?.message || "Failed to load Schwirl dashboard";
      this._scheduleRender({ shell: true });
    }
  }

  _ensureValidSelections() {
    const profiles = Array.isArray(this._config?.profiles) ? this._config.profiles : [];
    if (!profiles.length) {
      this._selectedDeviceId = "";
      this._selectedPageId = "";
      this._activeProfileHasPin = false;
      return;
    }

    const matchBySelected = profiles.find((p) => p.device_id === this._selectedDeviceId);
    const defaultId =
      typeof this._config?.default_profile === "string"
        ? this._config.default_profile
        : this._config?.default_profile?.device_id;
    const matchByDefault = profiles.find((p) => p.device_id === defaultId);
    const active = matchBySelected || matchByDefault || profiles[0];

    this._selectedDeviceId = active.device_id;
    this._activeProfileHasPin = Boolean(active.has_pin);
    safeWriteStorage(STORAGE_KEYS.deviceId, active.device_id);

    const pages = Array.isArray(active.pages) ? active.pages : [];
    if (!pages.some((pg) => pg.id === this._selectedPageId)) {
      const defPage = pages.find((pg) => pg.id === active.default_page_id) || pages[0];
      this._selectedPageId = defPage ? defPage.id : "";
    }
  }

  _activeProfile() {
    const profiles = Array.isArray(this._config?.profiles) ? this._config.profiles : [];
    return profiles.find((p) => p.device_id === this._selectedDeviceId) || profiles[0] || null;
  }

  _activePage() {
    const profile = this._activeProfile();
    if (!profile || !Array.isArray(profile.pages)) return null;
    return profile.pages.find((pg) => pg.id === this._selectedPageId) || profile.pages[0] || null;
  }

  _resolvedLang() {
    const haLang = this._hass?.language || this._hass?.locale?.language || null;
    return resolveDashboardLanguage(this._langPref, haLang);
  }

  _isScopeEnforced() {
    const profile = this._activeProfile();
    if (!profile) return true;
    if (profile.enforce_entity_scope) return true;
    if (this._user && !this._user.is_admin) {
      return true;
    }
    return false;
  }

  _applyTheme() {
    const themeCfg = this._config?.theme || {};
    const override = this._themeOverride === "adaptive" ? null : this._themeOverride;
    const effective = resolveEffectiveTheme(themeCfg, this._states, override, new Date());
    this.setAttribute("data-theme", effective);
    applyAccentSeed(this, themeCfg.accent_seed_hex, effective);

    if (this._isStandalone && typeof document !== "undefined") {
      document.documentElement.setAttribute("data-theme", effective);
    }
  }

  _configureHeartbeatTimer() {
    clearInterval(this._heartbeatTimer);
    this._heartbeatTimer = null;
    const isKioskMode = this._client?.mode === "kiosk";
    if (!isKioskMode && !this._heartbeatEnabled) return;

    const sendNow = () => {
      const profile = this._activeProfile();
      if (profile?.device_id && this._connectionStatus === "connected") {
        this._client.sendHeartbeat(profile.device_id).catch(() => {
          // Heartbeat is best-effort; connection indicator reflects transport health.
        });
      }
    };

    sendNow();
    this._heartbeatTimer = window.setInterval(sendNow, 60_000);
  }

  async _acquireWakeLock() {
    if (
      !this._wakeLockEnabled ||
      typeof navigator === "undefined" ||
      !navigator.wakeLock?.request ||
      document.visibilityState !== "visible"
    ) {
      return;
    }
    try {
      this._wakeLockSentinel = await navigator.wakeLock.request("screen");
      this._wakeLockSentinel.addEventListener("release", () => {
        this._wakeLockSentinel = null;
      });
    } catch (_err) {
      // Ignore browser wake lock denials (battery saver or unsupported browser).
    }
  }

  async _releaseWakeLock() {
    if (this._wakeLockSentinel) {
      try {
        await this._wakeLockSentinel.release();
      } catch (_err) {
        // Ignore release errors.
      }
      this._wakeLockSentinel = null;
    }
  }

  _handleVisibilityChange() {
    if (document.visibilityState === "visible" && this._wakeLockEnabled) {
      this._acquireWakeLock();
    }
  }

  async _refreshCalendars() {
    const profile = this._activeProfile();
    if (!profile) return;

    const calTiles = [];
    for (const pg of profile.pages || []) {
      for (const tile of pg.tiles || []) {
        if (tile.type === "calendar") {
          calTiles.push(tile);
        }
      }
    }
    if (!calTiles.length) return;

    const sourcesMap = new Map();
    let maxDaysAhead = 14;
    for (const tile of calTiles) {
      maxDaysAhead = Math.max(maxDaysAhead, Number(tile.days_ahead) || 14);
      for (const cal of tile.calendars || []) {
        if (cal?.entity_id && !sourcesMap.has(cal.entity_id)) {
          sourcesMap.set(cal.entity_id, cal);
        }
      }
    }

    if (sourcesMap.size === 0) {
      for (const entityId of Object.keys(this._states)) {
        if (entityId.startsWith("calendar.")) {
          sourcesMap.set(entityId, { entity_id: entityId, kind: "standard" });
        }
      }
    }

    const entityIds = Array.from(sourcesMap.keys());
    if (!entityIds.length) return;

    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + Math.max(maxDaysAhead, 45), 23, 59, 59, 0);

    this._calendarCache = { ...this._calendarCache, isLoading: true };
    const { eventsByEntity, failedSources } = await this._client.fetchCalendarEvents(
      profile.device_id,
      entityIds,
      start.toISOString(),
      end.toISOString(),
      this._isScopeEnforced()
    );

    const events = normalizeCalendarEvents(
      eventsByEntity,
      Array.from(sourcesMap.values()),
      now
    );
    const failedKeys = Object.keys(failedSources || {});
    this._calendarCache = {
      events,
      isLoading: false,
      errorMessage: failedKeys.length ? failedKeys.join(", ") : null,
      lastUpdatedMs: Date.now(),
    };
    this._scheduleRender({ shell: true, modal: this._modal?.type === "calendar" });
  }

  _handleDoorbellRing(evt) {
    const cameraEntityId =
      evt?.camera_entity_id || this._config?.doorbell?.default_camera_entity_id || null;
    this._doorbell = {
      cameraEntityId,
      receivedAt: Date.now(),
    };
    clearTimeout(this._doorbellTimer);
    const dismissSec = Number(this._config?.doorbell?.auto_dismiss_seconds ?? 60);
    if (dismissSec > 0) {
      this._doorbellTimer = window.setTimeout(() => {
        this._doorbell = null;
        this._scheduleRender({ overlay: true });
      }, dismissSec * 1000);
    }
    this._scheduleRender({ overlay: true });
  }

  _handleSchwirlAlert(evt) {
    const activeId = this._activeProfile()?.device_id;
    const target = evt?.target_device_id;
    if (target && target !== "all" && activeId && target !== activeId) {
      return;
    }
    const alertId = `alert_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    this._alerts = [
      {
        id: alertId,
        title: evt?.title || "",
        message: evt?.message || "",
        priority: evt?.priority || "high",
        cameraEntityId: evt?.camera_entity_id || null,
      },
      ...this._alerts.slice(0, 4),
    ];
    this._scheduleRender({ shell: true });
  }

  _showToast(message) {
    this._toast = String(message || "");
    clearTimeout(this._toastTimer);
    this._toastTimer = window.setTimeout(() => {
      this._toast = null;
      this._scheduleRender({ toast: true });
    }, 3500);
    this._scheduleRender({ toast: true });
  }

  async _callTileService(domain, service, serviceData = {}, target = null, returnResponse = false) {
    const profile = this._activeProfile();
    try {
      return await this._client.callService({
        deviceId: profile?.device_id || "",
        domain,
        service,
        serviceData,
        target,
        returnResponse,
        enforceScope: this._isScopeEnforced(),
      });
    } catch (err) {
      this._showToast(err?.message || "Action failed");
      return null;
    }
  }

  /* ---------------- Tile Actions & Modal Opening ---------------- */

  _findTileById(tileId) {
    const page = this._activePage();
    if (!page || !Array.isArray(page.tiles)) return null;
    return page.tiles.find((t) => t.id === tileId) || null;
  }

  async _handleTileAction(action, tileId) {
    const tile = this._findTileById(tileId);
    if (!tile) return;

    if (action === "toggle-entity") {
      if (!tile.entity_id) return;
      const domain = tile.entity_id.split(".")[0];
      await this._callTileService(domain, "toggle", {}, { entity_id: tile.entity_id });
      return;
    }

    if (action === "activate-scene") {
      if (!tile.entity_id) return;
      const domain = tile.entity_id.split(".")[0];
      await this._callTileService(domain, "turn_on", {}, { entity_id: tile.entity_id });
      this._recentlyActivatedSceneId = tile.id;
      clearTimeout(this._sceneTimer);
      this._sceneTimer = window.setTimeout(() => {
        this._recentlyActivatedSceneId = null;
        this._scheduleRender({ shell: true });
      }, 1500);
      this._scheduleRender({ shell: true });
      return;
    }

    if (action === "media-play-pause") {
      if (!tile.entity_id) return;
      await this._callTileService("media_player", "media_play_pause", {}, { entity_id: tile.entity_id });
      return;
    }

    if (action === "intercom-shortcut") {
      const profile = this._activeProfile();
      const tileAction = tile.action || "call";
      if (tileAction === "toggle_dnd") {
        const dndId = profile?.dnd_entity_id || this._config?.intercom?.global_dnd_entity_id;
        if (dndId) {
          const dndDomain = dndId.split(".")[0] || "input_boolean";
          await this._callTileService(dndDomain, "toggle", {}, { entity_id: dndId });
        }
        return;
      }
      if (tileAction === "broadcast" || tileAction === "call") {
        await this._callTileService("schwirl", "broadcast", {
          target_device_id: tile.target_device_id || "all",
          from_display_name: profile?.display_name || "Schwirl Web",
        });
        const t = createTranslator(this._resolvedLang());
        this._showToast(
          tileAction === "broadcast" ? t("tile.intercom_broadcast") : t("tile.intercom_call")
        );
      }
      return;
    }

    if (action === "open-tile") {
      this._openTileModal(tile);
    }
  }

  _openTileModal(tile) {
    if (!tile) return;
    if (tile.type === "light" || tile.type === "climate") {
      this._modal = { type: tile.type, tile };
      this._rebuildRelevantEntityIds();
      this._scheduleRender({ modal: true });
      return;
    }

    if (tile.type === "media") {
      this._modal = {
        type: "media",
        tile,
        activeTab: "player",
        maQueue: null,
        maLibrary: [],
        maLibraryType: "playlist",
        maSearchQuery: "",
        maSearchResults: [],
        maSearchExecuted: false,
        maUnavailable:
          tile.music_assistant_enabled === false ||
          this._config?.music_assistant?.enabled === false,
      };
      this._rebuildRelevantEntityIds();
      this._scheduleRender({ modal: true });
      if (!this._modal.maUnavailable) {
        this._loadMusicAssistantData(tile);
      }
      return;
    }

    if (tile.type === "calendar") {
      const now = new Date();
      this._modal = {
        type: "calendar",
        tile,
        activeTab: "agenda",
        filterSource: "all",
        monthYear: now.getFullYear(),
        monthIndex: now.getMonth(),
        selectedDate: localDateIso(now),
        expandedEventId: null,
      };
      this._rebuildRelevantEntityIds();
      this._scheduleRender({ modal: true });
      this._refreshCalendars();
      return;
    }

    if (tile.type === "camera") {
      this._openCameraModal(tile);
    }
  }

  async _fetchCameraHlsUrl(tile) {
    if (!tile?.entity_id) return;
    try {
      const res = await this._client.requestCameraStream(tile.entity_id);
      let resolvedUrl = res?.url ? this._client.getAuthUrl(res.url) : "";
      if (res?.url && !resolvedUrl && typeof this._client.signPath === "function") {
        resolvedUrl = await this._client.signPath(res.url);
      }
      if (this._modal?.type === "camera" && this._modal.tile?.entity_id === tile.entity_id) {
        if (resolvedUrl) {
          this._modal = {
            ...this._modal,
            hlsUrl: resolvedUrl,
            streamMode: "hls",
          };
        } else {
          this._modal = { ...this._modal, streamMode: "mjpeg" };
        }
        this._scheduleRender({ modal: true });
      }
    } catch (_err) {
      if (this._modal?.type === "camera" && this._modal.tile?.entity_id === tile.entity_id) {
        this._modal = { ...this._modal, streamMode: "mjpeg" };
        this._scheduleRender({ modal: true });
      }
    }
  }

  async _openCameraModal(tile) {
    const presetHls = tile.live_stream_url ? this._client.getAuthUrl(tile.live_stream_url) : null;
    const supportsNativeHls =
      typeof document !== "undefined" &&
      document.createElement("video").canPlayType("application/vnd.apple.mpegurl") !== "";
    const initialMode = tile.live_stream_url
      ? "hls"
      : tile.stream_type === "mjpeg" || !supportsNativeHls
        ? "mjpeg"
        : "hls";

    this._modal = {
      type: "camera",
      tile,
      streamMode: initialMode,
      hlsUrl: presetHls || null,
    };
    this._cameraRefreshTick += 1;
    this._rebuildRelevantEntityIds();
    this._scheduleRender({ modal: true });

    if (tile.live_stream_url && !presetHls && typeof this._client.signPath === "function") {
      this._client
        .signPath(tile.live_stream_url)
        .then((signedUrl) => {
          if (this._modal?.type === "camera" && this._modal.tile?.id === tile.id) {
            if (signedUrl) {
              this._modal = { ...this._modal, hlsUrl: signedUrl };
            } else {
              this._modal = { ...this._modal, streamMode: "mjpeg" };
            }
            this._scheduleRender({ modal: true });
          }
        })
        .catch(() => {
          if (this._modal?.type === "camera" && this._modal.tile?.id === tile.id) {
            this._modal = { ...this._modal, streamMode: "mjpeg" };
            this._scheduleRender({ modal: true });
          }
        });
      return;
    }

    if (!tile.live_stream_url && initialMode === "hls" && tile.entity_id) {
      await this._fetchCameraHlsUrl(tile);
    }
  }

  _getMusicAssistantEntryId() {
    return (
      this._config?.music_assistant?.config_entry_id ||
      this._musicAssistantEntries?.[0]?.entry_id ||
      null
    );
  }

  async _loadMusicAssistantData(tile) {
    const profile = this._activeProfile();
    const maEntryId = this._getMusicAssistantEntryId();
    try {
      const queueRes = await this._client.callService({
        deviceId: profile?.device_id || "",
        domain: "music_assistant",
        service: "get_queue",
        target: { entity_id: tile.entity_id },
        returnResponse: true,
        enforceScope: this._isScopeEnforced(),
      });
      if (this._modal?.type === "media" && this._modal.tile?.id === tile.id) {
        this._modal = {
          ...this._modal,
          maQueue: parseMaQueue(queueRes, tile.entity_id),
        };
        this._scheduleRender({ modal: true });
      }
    } catch (_err) {
      if (this._modal?.type === "media" && this._modal.tile?.id === tile.id) {
        this._modal = { ...this._modal, maUnavailable: true };
        this._scheduleRender({ modal: true });
        return;
      }
    }

    await this._loadMusicAssistantLibrary(tile, "playlist", maEntryId);
  }

  async _loadMusicAssistantLibrary(tile, mediaType, maEntryId) {
    const profile = this._activeProfile();
    const entryId = maEntryId || this._getMusicAssistantEntryId();
    const serviceData = { media_type: mediaType, limit: 25 };
    if (entryId) serviceData.config_entry_id = entryId;
    try {
      const libRes = await this._client.callService({
        deviceId: profile?.device_id || "",
        domain: "music_assistant",
        service: "get_library",
        serviceData,
        returnResponse: true,
        enforceScope: this._isScopeEnforced(),
      });
      if (this._modal?.type === "media" && this._modal.tile?.id === tile.id) {
        this._modal = {
          ...this._modal,
          maLibraryType: mediaType,
          maLibrary: parseMaLibrary(libRes),
        };
        this._scheduleRender({ modal: true });
      }
    } catch (_err) {
      // Leave library empty if unavailable.
    }
  }

  _openSettingsOrPin(afterUnlock = "settings") {
    const profile = this._activeProfile();
    const pinConfigured = Boolean(profile?.has_pin || this._hasGlobalPin);
    if (this._isLocked) {
      this._modal = {
        type: "pin",
        afterUnlock,
        pinBuffer: "",
        error: "",
        lockedSeconds: 0,
        verifying: false,
        noPinConfigured: !pinConfigured,
      };
      this._scheduleRender({ modal: true });
      return;
    }
    this._modal = { type: "settings" };
    this._scheduleRender({ modal: true });
  }

  _closeModal() {
    clearInterval(this._pinLockoutTimer);
    this._pinLockoutTimer = null;
    this._modal = null;
    this._rebuildRelevantEntityIds();
    this._scheduleRender({ modal: true });
  }

  _startPinLockoutCountdown(seconds) {
    clearInterval(this._pinLockoutTimer);
    this._pinLockoutTimer = window.setInterval(() => {
      if (!this._modal || this._modal.type !== "pin") {
        clearInterval(this._pinLockoutTimer);
        return;
      }
      const next = Math.max(0, (Number(this._modal.lockedSeconds) || 0) - 1);
      this._modal = { ...this._modal, lockedSeconds: next };
      if (next === 0) {
        clearInterval(this._pinLockoutTimer);
        this._pinLockoutTimer = null;
      }
      this._scheduleRender({ modal: true });
    }, 1000);
  }

  _modalHandlers() {
    const t = createTranslator(this._resolvedLang());
    return {
      onClose: () => this._closeModal(),

      // Light
      onLightToggle: () => {
        const tile = this._modal?.tile;
        if (tile?.entity_id) {
          this._callTileService("light", "toggle", {}, { entity_id: tile.entity_id });
        }
      },
      onLightBrightness: (pct) => {
        const tile = this._modal?.tile;
        if (tile?.entity_id) {
          this._callTileService(
            "light",
            "turn_on",
            { brightness_pct: Math.max(1, Math.min(100, Math.round(pct))) },
            { entity_id: tile.entity_id }
          );
        }
      },
      onLightKelvin: (kelvin) => {
        const tile = this._modal?.tile;
        if (tile?.entity_id && Number.isFinite(kelvin)) {
          this._callTileService(
            "light",
            "turn_on",
            { color_temp_kelvin: Math.round(kelvin) },
            { entity_id: tile.entity_id }
          );
        }
      },

      // Climate
      onClimateTempStep: (delta) => {
        const tile = this._modal?.tile;
        if (!tile?.entity_id) return;
        const attrs = this._states[tile.entity_id]?.attributes || {};
        const step = Number(tile.step_c ?? attrs.target_temp_step ?? 0.5) || 0.5;
        const minT = Number(tile.min_temp_c ?? attrs.min_temp ?? 7);
        const maxT = Number(tile.max_temp_c ?? attrs.max_temp ?? 35);
        const currentTarget = Number(attrs.temperature ?? attrs.current_temperature ?? 21);
        const nextTemp = Math.max(minT, Math.min(maxT, Math.round((currentTarget + delta * step) * 2) / 2));
        this._callTileService(
          "climate",
          "set_temperature",
          { temperature: nextTemp },
          { entity_id: tile.entity_id }
        );
      },
      onClimateHvacMode: (mode) => {
        const tile = this._modal?.tile;
        if (tile?.entity_id && mode) {
          this._callTileService(
            "climate",
            "set_hvac_mode",
            { hvac_mode: mode },
            { entity_id: tile.entity_id }
          );
        }
      },
      onClimatePresetMode: (preset) => {
        const tile = this._modal?.tile;
        if (tile?.entity_id && preset) {
          this._callTileService(
            "climate",
            "set_preset_mode",
            { preset_mode: preset },
            { entity_id: tile.entity_id }
          );
        }
      },

      // Media + Music Assistant
      onMediaTransport: (service) => {
        const tile = this._modal?.tile;
        if (tile?.entity_id) {
          this._callTileService("media_player", service, {}, { entity_id: tile.entity_id });
        }
      },
      onMediaMuteToggle: () => {
        const tile = this._modal?.tile;
        if (!tile?.entity_id) return;
        const muted = Boolean(this._states[tile.entity_id]?.attributes?.is_volume_muted);
        this._callTileService(
          "media_player",
          "volume_mute",
          { is_volume_muted: !muted },
          { entity_id: tile.entity_id }
        );
      },
      onMediaVolume: (pct) => {
        const tile = this._modal?.tile;
        if (tile?.entity_id) {
          const level = Math.max(0, Math.min(1, Number(pct) / 100));
          this._callTileService(
            "media_player",
            "volume_set",
            { volume_level: level },
            { entity_id: tile.entity_id }
          );
        }
      },
      onMediaTab: (tab) => {
        if (this._modal?.type === "media") {
          this._modal = { ...this._modal, activeTab: tab };
          this._scheduleRender({ modal: true });
        }
      },
      onMediaLibraryType: (mediaType) => {
        if (this._modal?.type === "media") {
          this._loadMusicAssistantLibrary(this._modal.tile, mediaType);
        }
      },
      onMediaPlayPreset: (idx) => {
        const tile = this._modal?.tile;
        const preset = tile?.quick_presets?.[idx];
        if (!tile?.entity_id || !preset) return;
        if (this._modal?.maUnavailable) {
          this._callTileService(
            "media_player",
            "play_media",
            {
              media_content_id: preset.media_id,
              media_content_type: preset.media_type || "music",
            },
            { entity_id: tile.entity_id }
          );
        } else {
          const data = {
            media_id: preset.media_id,
            enqueue: preset.enqueue || this._config?.music_assistant?.default_enqueue || "play",
          };
          if (preset.media_type) data.media_type = preset.media_type;
          if (preset.radio_mode === true) data.radio_mode = true;
          this._callTileService("music_assistant", "play_media", data, {
            entity_id: tile.entity_id,
          });
        }
      },
      onMediaPlayItem: (mediaId, mediaType) => {
        const tile = this._modal?.tile;
        if (!tile?.entity_id || !mediaId) return;
        const enqueue = this._config?.music_assistant?.default_enqueue || "play";
        this._callTileService(
          "music_assistant",
          "play_media",
          { media_id: mediaId, media_type: mediaType || "track", enqueue },
          { entity_id: tile.entity_id }
        );
      },
      onMediaSearchDraft: (val) => {
        if (this._modal?.type === "media") {
          this._modal.maSearchQuery = val;
        }
      },
      onMediaSearch: async (query) => {
        if (this._modal?.type !== "media") return;
        const cleaned = String(query || "").trim();
        this._modal = { ...this._modal, maSearchQuery: cleaned };
        if (!cleaned) return;
        const entryId = this._getMusicAssistantEntryId();
        const serviceData = { name: cleaned, limit: 15 };
        if (entryId) serviceData.config_entry_id = entryId;
        const res = await this._callTileService(
          "music_assistant",
          "search",
          serviceData,
          null,
          true
        );
        if (this._modal?.type === "media") {
          this._modal = {
            ...this._modal,
            maSearchExecuted: true,
            maSearchResults: parseMaSearch(res),
          };
          this._scheduleRender({ modal: true });
        }
      },
      onMediaJoin: (speakerId) => {
        const tile = this._modal?.tile;
        if (tile?.entity_id && speakerId) {
          const rawGroup = this._states[tile.entity_id]?.attributes?.group_members;
          const currentGroup = Array.isArray(rawGroup) ? rawGroup : [];
          const groupMembers = [...new Set([...currentGroup, speakerId])];
          this._callTileService(
            "media_player",
            "join",
            { group_members: groupMembers },
            { entity_id: tile.entity_id }
          );
        }
      },
      onMediaUnjoin: (speakerId) => {
        if (speakerId) {
          this._callTileService("media_player", "unjoin", {}, { entity_id: speakerId });
        }
      },

      // Calendar
      onCalendarRefresh: () => this._refreshCalendars(),
      onCalendarFilter: (filter) => {
        if (this._modal?.type === "calendar") {
          this._modal = { ...this._modal, filterSource: filter };
          this._scheduleRender({ modal: true });
        }
      },
      onCalendarTab: (tab) => {
        if (this._modal?.type === "calendar") {
          this._modal = { ...this._modal, activeTab: tab };
          this._scheduleRender({ modal: true });
        }
      },
      onCalendarMonthStep: (delta) => {
        if (this._modal?.type !== "calendar") return;
        const nextDt = new Date(this._modal.monthYear, this._modal.monthIndex + delta, 1, 12, 0, 0, 0);
        this._modal = {
          ...this._modal,
          monthYear: nextDt.getFullYear(),
          monthIndex: nextDt.getMonth(),
        };
        this._scheduleRender({ modal: true });
      },
      onCalendarToday: () => {
        if (this._modal?.type !== "calendar") return;
        const now = new Date();
        this._modal = {
          ...this._modal,
          monthYear: now.getFullYear(),
          monthIndex: now.getMonth(),
          selectedDate: localDateIso(now),
        };
        this._scheduleRender({ modal: true });
      },
      onCalendarSelectDate: (dateIso) => {
        if (this._modal?.type === "calendar" && dateIso) {
          this._modal = { ...this._modal, selectedDate: dateIso };
          this._scheduleRender({ modal: true });
        }
      },
      onCalendarToggleEvent: (eventId) => {
        if (this._modal?.type === "calendar") {
          this._modal = {
            ...this._modal,
            expandedEventId: this._modal.expandedEventId === eventId ? null : eventId,
          };
          this._scheduleRender({ modal: true });
        }
      },

      // Camera
      onCameraRefresh: () => {
        this._cameraRefreshTick += 1;
        this._scheduleRender({ modal: true });
      },
      onCameraMode: (mode) => {
        if (this._modal?.type === "camera") {
          this._cameraRefreshTick += 1;
          this._modal = { ...this._modal, streamMode: mode };
          this._scheduleRender({ modal: true });
          if (mode === "hls" && !this._modal.hlsUrl) {
            this._fetchCameraHlsUrl(this._modal.tile);
          }
        }
      },

      // PIN
      onPinDigit: (digit) => {
        if (this._modal?.type !== "pin") return;
        if ((this._modal.pinBuffer || "").length >= 12) return;
        this._modal = {
          ...this._modal,
          pinBuffer: `${this._modal.pinBuffer || ""}${digit}`,
          error: "",
        };
        this._scheduleRender({ modal: true });
      },
      onPinClear: () => {
        if (this._modal?.type === "pin") {
          this._modal = { ...this._modal, pinBuffer: "", error: "" };
          this._scheduleRender({ modal: true });
        }
      },
      onPinBackspace: () => {
        if (this._modal?.type === "pin") {
          this._modal = {
            ...this._modal,
            pinBuffer: (this._modal.pinBuffer || "").slice(0, -1),
            error: "",
          };
          this._scheduleRender({ modal: true });
        }
      },
      onPinUnlockUnconfigured: () => {
        if (this._bootstrapUser?.is_admin !== true) {
          this._modal = {
            ...this._modal,
            noPinConfigured: true,
            error: t("pin.pin_required_no_pin_non_admin"),
          };
          this._scheduleRender({ modal: true });
          return;
        }
        const after = this._modal?.afterUnlock;
        if (after === "unpair") {
          this._performKioskUnpair();
          return;
        }
        this._setKioskLocked(false);
        this._modal = after === "settings" ? { type: "settings" } : null;
        this._scheduleRender({ shell: true, modal: true });
      },
      onPinSubmit: async () => {
        if (this._modal?.type !== "pin") return;
        const pin = this._modal.pinBuffer || "";
        if (pin.length < 4) return;
        const profile = this._activeProfile();
        this._modal = { ...this._modal, verifying: true, error: "" };
        this._scheduleRender({ modal: true });
        try {
          const res = await this._client.verifyPin(pin, profile?.device_id || null);
          if (res?.valid) {
            const after = this._modal?.afterUnlock;
            if (after === "unpair") {
              this._performKioskUnpair();
              return;
            }
            this._setKioskLocked(false);
            this._modal = after === "settings" ? { type: "settings" } : null;
            this._scheduleRender({ shell: true, modal: true });
            return;
          }
          if (res?.configured === false) {
            if (this._bootstrapUser?.is_admin === true) {
              const after = this._modal?.afterUnlock;
              if (after === "unpair") {
                this._performKioskUnpair();
                return;
              }
              this._setKioskLocked(false);
              this._modal = after === "settings" ? { type: "settings" } : null;
              this._scheduleRender({ shell: true, modal: true });
              return;
            }
            this._modal = {
              ...this._modal,
              verifying: false,
              pinBuffer: "",
              noPinConfigured: true,
              error: t("pin.pin_required_no_pin_non_admin"),
            };
            this._scheduleRender({ modal: true });
            return;
          }
          const lockedSeconds = Number(res?.locked_seconds) || 0;
          this._modal = {
            ...this._modal,
            verifying: false,
            pinBuffer: "",
            lockedSeconds,
            error: lockedSeconds > 0 ? "" : t("pin.invalid_pin"),
          };
          if (lockedSeconds > 0) {
            this._startPinLockoutCountdown(lockedSeconds);
          }
          this._scheduleRender({ modal: true });
        } catch (err) {
          this._modal = {
            ...this._modal,
            verifying: false,
            pinBuffer: "",
            error: err?.message || t("pin.invalid_pin"),
          };
          this._scheduleRender({ modal: true });
        }
      },

      // Settings
      onSettingsProfileChange: (deviceId) => {
        this._selectedDeviceId = deviceId;
        safeWriteStorage(STORAGE_KEYS.deviceId, deviceId);
        this._ensureValidSelections();
        this._rebuildRelevantEntityIds();
        this._syncLockToUrl();
        this._configureHeartbeatTimer();
        this._scheduleRender({ shell: true, modal: true });
        this._refreshCalendars();
      },
      onSettingsToggleLock: () => {
        this._setKioskLocked(!this._isLocked);
        this._scheduleRender({ shell: true, modal: true });
      },
      onSettingsTheme: (val) => {
        this._themeOverride = val;
        safeWriteStorage(STORAGE_KEYS.themeOverride, val);
        this._applyTheme();
        this._scheduleRender({ shell: true, modal: true });
      },
      onSettingsLang: (val) => {
        this._langPref = val;
        safeWriteStorage(DASHBOARD_LANG_KEY, val);
        this._scheduleRender({ shell: true, modal: true });
      },
      onSettingsHeartbeat: (enabled) => {
        this._heartbeatEnabled = Boolean(enabled);
        safeWriteStorage(STORAGE_KEYS.heartbeat, String(this._heartbeatEnabled));
        this._configureHeartbeatTimer();
        this._scheduleRender({ modal: true });
      },
      onSettingsWakeLock: (enabled) => {
        this._wakeLockEnabled = Boolean(enabled);
        safeWriteStorage(STORAGE_KEYS.wakeLock, String(this._wakeLockEnabled));
        if (this._wakeLockEnabled) {
          this._acquireWakeLock();
        } else {
          this._releaseWakeLock();
        }
        this._scheduleRender({ modal: true });
      },
      onSettingsLogout: () => {
        try {
          this._client.logout();
        } catch (_err) {
          // Ignore logout cleanup errors.
        }
        this._resetSessionToAuth("");
      },
      onSettingsUnpair: () => {
        if (this._activeProfileHasPin || this._hasGlobalPin) {
          this._modal = {
            type: "pin",
            afterUnlock: "unpair",
            pinBuffer: "",
            error: "",
            lockedSeconds: 0,
            verifying: false,
            noPinConfigured: false,
          };
          this._scheduleRender({ modal: true });
          return;
        }
        this._performKioskUnpair();
      },
    };
  }

  _setKioskLocked(locked) {
    this._isLocked = Boolean(locked);
    this._writeStoredKioskLock(
      this._isLocked,
      this._activeProfile()?.device_id || this._selectedDeviceId
    );
    if (safeReadStorage(STORAGE_KEYS.heartbeat) === null) {
      this._heartbeatEnabled = this._isLocked;
      this._configureHeartbeatTimer();
    }
    if (safeReadStorage(STORAGE_KEYS.wakeLock) === null) {
      this._wakeLockEnabled = this._client?.mode === "kiosk" ? true : this._isLocked;
      if (this._wakeLockEnabled) {
        this._acquireWakeLock();
      } else {
        this._releaseWakeLock();
      }
    }
    this._syncLockToUrl();
  }

  _buildContext() {
    const lang = this._resolvedLang();
    const t = createTranslator(lang);
    const profile = this._activeProfile();
    return {
      states: this._states,
      t,
      lang,
      now: new Date(),
      config: this._config,
      profile,
      enforceScope: this._isScopeEnforced(),
      client: this._client,
      viewportWidth: this._viewportWidth,
      viewportClass: this._viewportClass,
      cameraRefreshTick: this._cameraRefreshTick,
      calendarCache: this._calendarCache,
      intercomPeers: this._config?.intercom?.peers || [],
      globalDndEntityId: this._config?.intercom?.global_dnd_entity_id || null,
      isLocked: this._isLocked,
      isAdmin: Boolean(this._bootstrapUser?.is_admin),
      isStandalone: this._isStandalone,
      isKioskMode: this._client?.mode === "kiosk",
      kioskDevice: this._kioskDevice,
      hasGlobalPin: this._hasGlobalPin,
      themeOverride: this._themeOverride,
      langPref: this._langPref,
      heartbeatEnabled: this._heartbeatEnabled,
      wakeLockEnabled: this._wakeLockEnabled,
      integrationVersion: this._integrationVersion,
      recentlyActivatedSceneId: this._recentlyActivatedSceneId,
    };
  }

  _ensureShadowDom() {
    const root = this.shadowRoot;
    if (!root || this._domInitialized) return;
    this._domInitialized = true;

    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = TOKENS_CSS_URL;

    const style = document.createElement("style");
    style.textContent = EXTRA_STYLES;

    this._shellEl = document.createElement("div");
    this._shellEl.id = "shell";

    this._modalEl = document.createElement("div");
    this._modalEl.id = "modal-layer";

    this._overlayEl = document.createElement("div");
    this._overlayEl.id = "overlay-layer";

    this._toastEl = document.createElement("div");
    this._toastEl.id = "toast-layer";

    root.append(link, style, this._shellEl, this._modalEl, this._overlayEl, this._toastEl);
    this._bindDelegatedEvents();
  }

  _scheduleRender(layers = null) {
    const target =
      layers && typeof layers === "object" && Object.keys(layers).length > 0
        ? layers
        : { shell: true, modal: true, overlay: true, toast: true };
    if (target.shell) this._pendingRender.shell = true;
    if (target.modal) this._pendingRender.modal = true;
    if (target.overlay) this._pendingRender.overlay = true;
    if (target.toast) this._pendingRender.toast = true;

    if (this._rafId !== null) return;
    const scheduleFn =
      typeof requestAnimationFrame === "function"
        ? requestAnimationFrame
        : (cb) => window.setTimeout(cb, 16);
    this._rafId = scheduleFn(() => {
      this._rafId = null;
      const pending = this._pendingRender;
      this._pendingRender = { shell: false, modal: false, overlay: false, toast: false };
      this._flushRender(pending);
    });
  }

  _flushRender(pending) {
    this._ensureShadowDom();
    const root = this.shadowRoot;
    if (!root) return;

    const ctx = this._buildContext();
    const { t, lang } = ctx;

    if (pending.shell && this._shellEl) {
      const activeEl = root.activeElement;
      const activeInShell = Boolean(activeEl && this._shellEl.contains(activeEl));
      const activeId = activeInShell && activeEl.id ? activeEl.id : null;
      const activeValue = activeId && "value" in activeEl ? activeEl.value : null;
      const selStart = activeId && typeof activeEl.selectionStart === "number" ? activeEl.selectionStart : null;
      const selEnd = activeId && typeof activeEl.selectionEnd === "number" ? activeEl.selectionEnd : null;
      const scrollPos = this._shellEl.querySelector(".dashboard-scroll")?.scrollTop || 0;

      let bodyMarkup = "";
      if (
        this._isStandalone &&
        (this._connectionStatus === "auth_required" || this._connectionStatus === "auth_error")
      ) {
        bodyMarkup = renderAuthView(this._authState, ctx);
      } else if (this._loading) {
        bodyMarkup = `
          <div class="auth-screen">
            <div class="empty-state">
              ${renderIcon("bird", "schwirl-icon schwirl-icon--xl")}
              <div class="tile__title">${escapeHtml(t("status.loading"))}</div>
            </div>
          </div>
        `;
      } else if (this._loadError) {
        bodyMarkup = `
          <div class="auth-screen">
            <div class="auth-card">
              <div class="tile__title">${escapeHtml(t("status.error_title"))}</div>
              <div class="error-box">${escapeHtml(this._loadError)}</div>
              <button type="button" class="btn btn--primary" data-shell-action="retry-bootstrap">
                ${escapeHtml(t("status.retry"))}
              </button>
            </div>
          </div>
        `;
      } else {
        bodyMarkup = this._renderShell(ctx, t, lang);
      }

      this._shellEl.innerHTML = bodyMarkup;

      const dashScroll = this._shellEl.querySelector(".dashboard-scroll");
      if (dashScroll && scrollPos) dashScroll.scrollTop = scrollPos;
      if (activeId) {
        const restored = this._shellEl.querySelector(`#${CSS?.escape ? CSS.escape(activeId) : activeId}`);
        if (restored) {
          if (activeValue !== null && "value" in restored) {
            restored.value = activeValue;
          }
          restored.focus();
          if (selStart !== null && typeof restored.setSelectionRange === "function") {
            try {
              restored.setSelectionRange(selStart, selEnd ?? selStart);
            } catch (_err) {
              // Ignore selection restore errors on non-text inputs.
            }
          }
        }
      }
    }

    if (pending.modal && this._modalEl) {
      const activeEl = root.activeElement;
      const activeInModal = Boolean(activeEl && this._modalEl.contains(activeEl));
      const activeKey = activeInModal && activeEl.dataset?.modalInput ? activeEl.dataset.modalInput : null;
      const activeValue = activeKey && "value" in activeEl ? activeEl.value : null;
      const selStart = activeKey && typeof activeEl.selectionStart === "number" ? activeEl.selectionStart : null;
      const selEnd = activeKey && typeof activeEl.selectionEnd === "number" ? activeEl.selectionEnd : null;
      const modalScrollPos = this._modalEl.querySelector(".modal-sheet__body")?.scrollTop || 0;

      this._modalEl.innerHTML = renderActiveModal(this._modal, ctx);

      const modalBody = this._modalEl.querySelector(".modal-sheet__body");
      if (modalBody && modalScrollPos) modalBody.scrollTop = modalScrollPos;
      if (activeKey) {
        const restored = this._modalEl.querySelector(`[data-modal-input='${activeKey}']`);
        if (restored) {
          if (activeValue !== null && "value" in restored) {
            restored.value = activeValue;
          }
          restored.focus();
          if (selStart !== null && typeof restored.setSelectionRange === "function") {
            try {
              restored.setSelectionRange(selStart, selEnd ?? selStart);
            } catch (_err) {
              // Ignore selection restore errors.
            }
          }
        }
      }
    }

    if (pending.overlay && this._overlayEl) {
      this._overlayEl.innerHTML = renderDoorbellOverlay(this._doorbell, ctx);
    }

    if (pending.toast && this._toastEl) {
      this._toastEl.innerHTML = this._toast
        ? `<div class="toast-banner" role="status">${escapeHtml(this._toast)}</div>`
        : "";
    }
  }

  _renderShell(ctx, t, lang) {
    const profile = ctx.profile;
    const profiles = Array.isArray(this._config?.profiles) ? this._config.profiles : [];
    if (!profiles.length || !profile) {
      const actionLabel =
        this._client?.mode === "kiosk" ? t("settings.kiosk_unpair_btn") : t("settings.logout");
      return `
        <div class="auth-screen">
          <div class="empty-state">
            ${renderIcon("lock", "schwirl-icon schwirl-icon--xl")}
            <div class="tile__title">${escapeHtml(t("status.no_profiles"))}</div>
            ${
              this._isStandalone
                ? `<button type="button" class="btn btn--outlined" data-shell-action="logout">${escapeHtml(actionLabel)}</button>`
                : ""
            }
          </div>
        </div>
      `;
    }

    const pages = Array.isArray(profile.pages) ? profile.pages : [];
    const activePage = this._activePage();
    const isExpanded = this._viewportClass === "expanded";
    const shellClass = `shell shell--${this._viewportClass}`;

    const connStatus = this._connectionStatus;
    const connClass =
      connStatus === "connected"
        ? ""
        : connStatus === "reconnecting" || connStatus === "connecting"
          ? "status-pill--reconnecting"
          : "status-pill--offline";
    const connLabel =
      connStatus === "connected"
        ? t("status.online")
        : connStatus === "reconnecting" || connStatus === "connecting"
          ? t("status.reconnecting")
          : t("status.offline");

    const clockStr = new Intl.DateTimeFormat(lang === "de" ? "de-DE" : "en-US", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(ctx.now);

    const navHtml = isExpanded
      ? `
        <nav class="nav-rail" aria-label="${escapeHtml(t("nav.pages"))}">
          <div class="nav-rail__brand">${renderIcon("bird", "schwirl-icon")}</div>
          <div class="nav-rail__items">
            ${pages
              .map(
                (pg) => `
                  <button
                    type="button"
                    class="nav-rail__item ${pg.id === activePage?.id ? "nav-rail__item--active" : ""}"
                    data-shell-action="select-page"
                    data-page-id="${escapeHtml(pg.id)}"
                  >
                    <span class="nav-rail__pill">${renderIcon(pg.icon || "home", "schwirl-icon")}</span>
                    <span class="nav-rail__label">${escapeHtml(pg.title || pg.id)}</span>
                  </button>
                `
              )
              .join("")}
          </div>
          <div class="nav-rail__footer">
            <button
              type="button"
              class="icon-btn ${this._isLocked ? "icon-btn--tonal" : ""}"
              data-shell-action="lock-action"
              aria-label="${escapeHtml(this._isLocked ? t("nav.unlock") : t("nav.lock"))}"
            >
              ${renderIcon(this._isLocked ? "lock" : "lock_open", "schwirl-icon")}
            </button>
            <button
              type="button"
              class="icon-btn"
              data-shell-action="open-settings"
              aria-label="${escapeHtml(t("nav.settings"))}"
            >
              ${renderIcon("settings", "schwirl-icon")}
            </button>
          </div>
        </nav>
      `
      : pages.length > 1
        ? `
          <nav class="bottom-nav" aria-label="${escapeHtml(t("nav.pages"))}">
            ${pages
              .map(
                (pg) => `
                  <button
                    type="button"
                    class="bottom-nav__item ${pg.id === activePage?.id ? "bottom-nav__item--active" : ""}"
                    data-shell-action="select-page"
                    data-page-id="${escapeHtml(pg.id)}"
                  >
                    <span class="bottom-nav__pill">${renderIcon(pg.icon || "home", "schwirl-icon")}</span>
                    <span class="bottom-nav__label">${escapeHtml(pg.title || pg.id)}</span>
                  </button>
                `
              )
              .join("")}
          </nav>
        `
        : "";

    const cols =
      this._viewportClass === "compact"
        ? Math.min(2, activePage?.max_columns || 2)
        : this._viewportClass === "medium"
          ? Math.min(3, activePage?.max_columns || 3)
          : Math.min(4, activePage?.max_columns || 4);

    const tilesHtml = !activePage
      ? `<div class="empty-state">${escapeHtml(t("status.no_pages"))}</div>`
      : !Array.isArray(activePage.tiles) || !activePage.tiles.length
        ? `<div class="empty-state">${escapeHtml(t("status.no_tiles"))}</div>`
        : `
          <div class="tile-grid" style="--grid-cols: ${cols};">
            ${activePage.tiles.map((tile) => renderTile(tile, ctx)).join("")}
          </div>
        `;

    return `
      <div class="${shellClass}">
        ${isExpanded ? navHtml : ""}
        <div class="shell__main">
          <header class="topbar">
            <div class="topbar__left">
              <div>
                <h1 class="topbar__title">${escapeHtml(activePage?.title || profile.display_name || "Schwirl")}</h1>
                <div class="topbar__subtitle">${escapeHtml(profile.display_name || profile.device_id)}</div>
              </div>
            </div>
            <div class="topbar__right">
              <span class="topbar__clock">${escapeHtml(clockStr)}</span>
              <span class="status-pill ${connClass}">
                <span class="status-pill__dot"></span>
                <span>${escapeHtml(connLabel)}</span>
              </span>
              ${
                this._isLocked
                  ? `<button type="button" class="status-pill status-pill--locked" data-shell-action="lock-action">
                      ${renderIcon("lock", "schwirl-icon schwirl-icon--sm")}
                      <span>${escapeHtml(t("status.locked"))}</span>
                    </button>`
                  : ""
              }
              ${
                !isExpanded
                  ? `<button type="button" class="icon-btn icon-btn--sm" data-shell-action="open-settings" aria-label="${escapeHtml(t("nav.settings"))}">
                      ${renderIcon("settings", "schwirl-icon schwirl-icon--sm")}
                    </button>`
                  : ""
              }
            </div>
          </header>

          ${renderAlertBanners(this._alerts, ctx)}

          <main class="dashboard-scroll">
            ${tilesHtml}
          </main>
        </div>
        ${!isExpanded ? navHtml : ""}
      </div>
    `;
  }

  _bindDelegatedEvents() {
    if (this._shellEl) {
      this._shellEl.addEventListener("click", (e) => {
        const target = e.target;

        const shellActionEl = target?.closest?.("[data-shell-action]");
        if (shellActionEl && this._shellEl.contains(shellActionEl)) {
          const act = shellActionEl.dataset.shellAction;
          if (act === "select-page") {
            this._selectedPageId = shellActionEl.dataset.pageId || "";
            this._rebuildRelevantEntityIds();
            this._scheduleRender({ shell: true });
          } else if (act === "open-settings") {
            this._openSettingsOrPin("settings");
          } else if (act === "lock-action") {
            if (this._isLocked) {
              this._openSettingsOrPin("unlock");
            } else {
              this._setKioskLocked(true);
              this._scheduleRender({ shell: true });
            }
          } else if (act === "retry-bootstrap") {
            if (this._isStandalone) {
              this._bootStandalone();
            } else {
              this._loadBootstrap();
            }
          } else if (act === "logout") {
            if (this._client?.mode === "kiosk") {
              this._modalHandlers().onSettingsUnpair();
            } else {
              try {
                this._client.logout();
              } catch (_err) {
                // Ignore logout cleanup errors.
              }
              this._resetSessionToAuth("");
            }
          }
          return;
        }

        const authActionEl = target?.closest?.("[data-auth-action]");
        if (authActionEl && this._shellEl.contains(authActionEl)) {
          const act = authActionEl.dataset.authAction;
          if (act === "oauth") {
            this._client.startOAuthLogin({
              deviceId: this._selectedDeviceId,
              lock: this._isLocked,
            });
          }
          return;
        }

        const overlayActionEl = target?.closest?.("[data-overlay-action]");
        if (overlayActionEl && this._shellEl.contains(overlayActionEl)) {
          const act = overlayActionEl.dataset.overlayAction;
          if (act === "alert-dismiss") {
            const id = overlayActionEl.dataset.alertId;
            this._alerts = this._alerts.filter((a) => a.id !== id);
            this._scheduleRender({ shell: true });
          } else if (act === "alert-open-camera") {
            const id = overlayActionEl.dataset.alertId;
            const camId = overlayActionEl.dataset.cameraId;
            this._alerts = this._alerts.filter((a) => a.id !== id);
            this._scheduleRender({ shell: true });
            this._openCameraModal({
              type: "camera",
              id: "alert_cam",
              label: createTranslator(this._resolvedLang())("camera.title"),
              entity_id: camId,
              stream_type: "hls",
            });
          }
          return;
        }

        const tileTarget = target?.closest?.("[data-action][data-tile-id]");
        if (tileTarget && this._shellEl.contains(tileTarget)) {
          this._handleTileAction(tileTarget.dataset.action, tileTarget.dataset.tileId);
        }
      });

      this._shellEl.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        const tileTarget = e.target?.closest?.("[data-action][data-tile-id]");
        if (!tileTarget || tileTarget.tagName === "BUTTON" || !this._shellEl.contains(tileTarget)) {
          return;
        }
        e.preventDefault();
        this._handleTileAction(tileTarget.dataset.action, tileTarget.dataset.tileId);
      });

      this._shellEl.addEventListener("input", (e) => {
        if (e.target?.id === "schwirl-pair-code") {
          this._authState.pairCodeDraft = e.target.value;
        } else if (e.target?.id === "schwirl-pair-name") {
          this._authState.pairNameDraft = e.target.value;
        }
      });

      this._shellEl.addEventListener("submit", async (e) => {
        const form = e.target?.closest?.("[data-auth-form='pair']");
        if (!form || !this._shellEl.contains(form) || this._authState.pairing) return;
        e.preventDefault();
        const t = createTranslator(this._resolvedLang());
        const code = (
          this._shellEl.querySelector("#schwirl-pair-code")?.value ||
          this._authState.pairCodeDraft ||
          ""
        )
          .trim()
          .toUpperCase();
        const name = (
          this._shellEl.querySelector("#schwirl-pair-name")?.value ||
          this._authState.pairNameDraft ||
          ""
        ).trim();
        if (!code) {
          this._authState = { ...this._authState, error: t("auth.pair_error_invalid") };
          this._scheduleRender({ shell: true });
          return;
        }
        await this._pairAndConnect(code, name);
      });
    }

    if (this._overlayEl) {
      this._overlayEl.addEventListener("click", (e) => {
        const el = e.target?.closest?.("[data-overlay-action]");
        if (!el || !this._overlayEl.contains(el)) return;
        const act = el.dataset.overlayAction;
        if (act === "doorbell-dismiss") {
          clearTimeout(this._doorbellTimer);
          this._doorbell = null;
          this._scheduleRender({ overlay: true });
        } else if (act === "doorbell-open-camera") {
          clearTimeout(this._doorbellTimer);
          const camId = el.dataset.cameraId;
          this._doorbell = null;
          this._scheduleRender({ overlay: true });
          this._openCameraModal({
            type: "camera",
            id: "doorbell_cam",
            label: createTranslator(this._resolvedLang())("doorbell.title"),
            entity_id: camId,
            stream_type: "hls",
          });
        }
      });
    }

    if (this._modalEl) {
      this._modalEl.addEventListener("pointerdown", (e) => {
        if (e.target?.matches?.('input[type="range"]')) {
          this._sliderDragging = true;
        }
      });
      this._modalEl.addEventListener("pointerup", () => this._clearSliderDragging());
      this._modalEl.addEventListener("pointercancel", () => this._clearSliderDragging());
      this._modalEl.addEventListener("change", (e) => {
        if (e.target?.matches?.('input[type="range"]')) {
          this._clearSliderDragging();
        }
      });
      bindModalEvents(this._modalEl, () => this._modal, () => this._modalHandlers());
    }
  }
}

if (!customElements.get("schwirl-dashboard-panel")) {
  customElements.define("schwirl-dashboard-panel", SchwirlDashboardPanel);
}
