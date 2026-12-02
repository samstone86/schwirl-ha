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
};

const EXTRA_STYLES = `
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
    this._hasGlobalPin = false;
    this._integrationVersion = "0.6.0";
    this._musicAssistantEntries = [];
    this._states = {};
    this._connectionStatus = "disconnected";
    this._loading = true;
    this._loadError = "";

    this._urlParams = this._readUrlParams();
    this._selectedDeviceId =
      this._urlParams.deviceId || safeReadStorage(STORAGE_KEYS.deviceId) || "";
    this._isLocked = this._urlParams.lock;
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

    this._authState = {
      showLlat: false,
      llatDraft: "",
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
    this._attachClientListeners();
    this._setupResizeObserver();
    this._startClockAndCameraTimers();
    document.addEventListener("visibilitychange", this._boundVisibilityHandler);
    document.addEventListener("keydown", this._boundKeydownHandler);

    if (this._wakeLockEnabled) {
      this._acquireWakeLock();
    }

    if (this._isStandalone && !this._hass) {
      this._bootStandalone();
    } else if (this._hass && !this._booted) {
      this._bootHaPanel();
    } else {
      this._render();
    }
  }

  disconnectedCallback() {
    this._unsubs.forEach((u) => {
      try {
        u();
      } catch (_err) {
        // Ignore teardown errors.
      }
    });
    this._unsubs = [];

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
    this._client.destroy();
  }

  _attachClientListeners() {
    if (this._unsubs.length > 0) return;

    this._unsubs.push(
      this._client.onStateChange((states) => {
        this._states = states || {};
        this._applyTheme();
        this._render({ preserveInputs: true });
      }),
      this._client.onConnectionChange((status) => {
        this._connectionStatus = status;
        if (status === "auth_required" || status === "auth_error") {
          this._loading = false;
        }
        this._render({ preserveInputs: true });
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
  }

  _setupResizeObserver() {
    if (typeof ResizeObserver === "undefined") return;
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
      if (
        prevClass !== this._viewportClass ||
        (this._modal && (prevTwoCol !== nextTwoCol || prevCompactTabs !== nextCompactTabs))
      ) {
        this._render({ preserveInputs: true });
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
      if (hasCamTile || camModalSnap || this._doorbell) {
        this._cameraRefreshTick += 1;
        if (!this._modal || camModalSnap) {
          this._render({ preserveInputs: true });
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
        this._render({ preserveInputs: true });
      }
    }
  }

  async _bootHaPanel() {
    this._booted = true;
    await this._loadBootstrap();
  }

  async _bootStandalone() {
    this._booted = true;
    this._loading = true;
    this._render();

    try {
      const oauthResult = await this._client.handleOAuthCallback();
      if (oauthResult.handled) {
        if (oauthResult.deviceId) {
          this._selectedDeviceId = oauthResult.deviceId;
          this._authState.targetDeviceId = oauthResult.deviceId;
        }
        if (oauthResult.lock) {
          this._isLocked = true;
        }
        if (!oauthResult.ok) {
          const t = createTranslator(this._resolvedLang());
          this._authState.error = t("auth.error_oauth_failed", {
            error: oauthResult.error || "unknown",
          });
          this._loading = false;
          this._connectionStatus = "auth_error";
          this._render();
          return;
        }
      }

      if (!this._client.hasStandaloneAuth()) {
        this._loading = false;
        this._connectionStatus = "auth_required";
        this._render();
        return;
      }

      const connected = await this._client.connectStandalone();
      if (!connected) {
        this._loading = false;
        this._render();
        return;
      }

      await this._loadBootstrap();
    } catch (err) {
      this._loading = false;
      this._authState.error = err?.message || "Connection failed";
      this._connectionStatus = "auth_error";
      this._render();
    }
  }

  async _loadBootstrap() {
    this._loading = true;
    this._loadError = "";
    this._render();

    try {
      const data = await this._client.bootstrap();
      this._config = data?.config || null;
      this._user = data?.user || null;
      this._hasGlobalPin = Boolean(data?.has_global_pin);
      if (data?.integration_version) {
        this._integrationVersion = String(data.integration_version);
      }
      this._musicAssistantEntries = Array.isArray(data?.music_assistant_entries)
        ? data.music_assistant_entries
        : [];
      this._states = this._client.getStates();
      this._ensureValidSelections();
      this._loading = false;
      this._applyTheme();
      this._configureHeartbeatTimer();
      this._render();
      await this._refreshCalendars();
    } catch (err) {
      this._loading = false;
      this._loadError = err?.message || "Failed to load Schwirl dashboard";
      this._render();
    }
  }

  _ensureValidSelections() {
    const profiles = Array.isArray(this._config?.profiles) ? this._config.profiles : [];
    if (!profiles.length) {
      this._selectedDeviceId = "";
      this._selectedPageId = "";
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
    if (!this._heartbeatEnabled) return;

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
    this._render({ preserveInputs: true });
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
        this._render({ preserveInputs: true });
      }, dismissSec * 1000);
    }
    this._render({ preserveInputs: true });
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
    this._render({ preserveInputs: true });
  }

  _showToast(message) {
    this._toast = String(message || "");
    clearTimeout(this._toastTimer);
    this._toastTimer = window.setTimeout(() => {
      this._toast = null;
      this._render({ preserveInputs: true });
    }, 3500);
    this._render({ preserveInputs: true });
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
        this._render({ preserveInputs: true });
      }, 1500);
      this._render({ preserveInputs: true });
      return;
    }

    if (action === "media-play-pause") {
      if (!tile.entity_id) return;
      await this._callTileService("media_player", "media_play_pause", {}, { entity_id: tile.entity_id });
      return;
    }

    if (action === "intercom-shortcut") {
      const profile = this._activeProfile();
      if (tile.action === "toggle_dnd") {
        const dndId = profile?.dnd_entity_id || this._config?.intercom?.global_dnd_entity_id;
        if (dndId) {
          await this._callTileService("input_boolean", "toggle", {}, { entity_id: dndId });
        }
        return;
      }
      if (tile.action === "broadcast" || tile.action === "call") {
        await this._callTileService("schwirl", "broadcast", {
          target_device_id: tile.target_device_id || "all",
          from_display_name: profile?.display_name || "Schwirl Web",
        });
        const t = createTranslator(this._resolvedLang());
        this._showToast(
          tile.action === "broadcast" ? t("tile.intercom_broadcast") : t("tile.intercom_call")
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
      this._render();
      return;
    }

    if (tile.type === "media") {
      this._modal = {
        type: "media",
        tile,
        activeTab: "player",
        maQueue: [],
        maLibrary: [],
        maLibraryType: "playlist",
        maSearchQuery: "",
        maSearchResults: [],
        maSearchExecuted: false,
        maUnavailable:
          tile.music_assistant_enabled === false ||
          this._config?.music_assistant?.enabled === false,
      };
      this._render();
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
      this._render();
      this._refreshCalendars();
      return;
    }

    if (tile.type === "camera") {
      this._openCameraModal(tile);
    }
  }

  async _openCameraModal(tile) {
    const initialMode = tile.stream_type === "mjpeg" ? "mjpeg" : "hls";
    const presetHls = tile.live_stream_url ? this._client.getAuthUrl(tile.live_stream_url) : null;
    this._modal = {
      type: "camera",
      tile,
      streamMode: presetHls ? "hls" : initialMode,
      hlsUrl: presetHls,
    };
    this._cameraRefreshTick += 1;
    this._render();

    if (!presetHls && initialMode === "hls" && tile.entity_id) {
      try {
        const res = await this._client.callWS({
          type: "camera/stream",
          entity_id: tile.entity_id,
        });
        if (this._modal?.type === "camera" && this._modal.tile?.entity_id === tile.entity_id) {
          if (res?.url) {
            this._modal = {
              ...this._modal,
              hlsUrl: this._client.getAuthUrl(res.url),
              streamMode: "hls",
            };
          } else {
            this._modal = { ...this._modal, streamMode: "mjpeg" };
          }
          this._render();
        }
      } catch (_err) {
        if (this._modal?.type === "camera" && this._modal.tile?.entity_id === tile.entity_id) {
          this._modal = { ...this._modal, streamMode: "mjpeg" };
          this._render();
        }
      }
    }
  }

  _extractServiceList(res) {
    const payload = res?.response ?? res;
    if (Array.isArray(payload)) return payload;
    if (payload && typeof payload === "object") {
      if (Array.isArray(payload.items)) return payload.items;
      if (Array.isArray(payload.tracks)) return payload.tracks;
      if (Array.isArray(payload.playlists)) return payload.playlists;
      if (Array.isArray(payload.albums)) return payload.albums;
      if (Array.isArray(payload.artists)) return payload.artists;
      if (Array.isArray(payload.radio)) return payload.radio;
      const firstArr = Object.values(payload).find((v) => Array.isArray(v));
      if (firstArr) return firstArr;
    }
    return [];
  }

  async _loadMusicAssistantData(tile) {
    const profile = this._activeProfile();
    const maEntryId = this._config?.music_assistant?.config_entry_id || undefined;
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
          maQueue: this._extractServiceList(queueRes),
        };
        this._render({ preserveInputs: true });
      }
    } catch (_err) {
      if (this._modal?.type === "media" && this._modal.tile?.id === tile.id) {
        this._modal = { ...this._modal, maUnavailable: true };
        this._render({ preserveInputs: true });
        return;
      }
    }

    await this._loadMusicAssistantLibrary(tile, "playlist", maEntryId);
  }

  async _loadMusicAssistantLibrary(tile, mediaType, maEntryId) {
    const profile = this._activeProfile();
    const entryId = maEntryId || this._config?.music_assistant?.config_entry_id || undefined;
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
          maLibrary: this._extractServiceList(libRes),
        };
        this._render({ preserveInputs: true });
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
      this._render();
      return;
    }
    this._modal = { type: "settings" };
    this._render();
  }

  _closeModal() {
    clearInterval(this._pinLockoutTimer);
    this._pinLockoutTimer = null;
    this._modal = null;
    this._render();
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
      this._render();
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
          this._render();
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
        const entryId = this._config?.music_assistant?.config_entry_id || undefined;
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
            maSearchResults: this._extractServiceList(res),
          };
          this._render({ preserveInputs: true });
        }
      },
      onMediaJoin: (speakerId) => {
        const tile = this._modal?.tile;
        if (tile?.entity_id && speakerId) {
          this._callTileService(
            "media_player",
            "join",
            { group_members: [speakerId] },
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
          this._render();
        }
      },
      onCalendarTab: (tab) => {
        if (this._modal?.type === "calendar") {
          this._modal = { ...this._modal, activeTab: tab };
          this._render();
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
        this._render();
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
        this._render();
      },
      onCalendarSelectDate: (dateIso) => {
        if (this._modal?.type === "calendar" && dateIso) {
          this._modal = { ...this._modal, selectedDate: dateIso };
          this._render();
        }
      },
      onCalendarToggleEvent: (eventId) => {
        if (this._modal?.type === "calendar") {
          this._modal = {
            ...this._modal,
            expandedEventId: this._modal.expandedEventId === eventId ? null : eventId,
          };
          this._render();
        }
      },

      // Camera
      onCameraRefresh: () => {
        this._cameraRefreshTick += 1;
        this._render();
      },
      onCameraMode: (mode) => {
        if (this._modal?.type === "camera") {
          this._cameraRefreshTick += 1;
          this._modal = { ...this._modal, streamMode: mode };
          this._render();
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
        this._render();
      },
      onPinClear: () => {
        if (this._modal?.type === "pin") {
          this._modal = { ...this._modal, pinBuffer: "", error: "" };
          this._render();
        }
      },
      onPinBackspace: () => {
        if (this._modal?.type === "pin") {
          this._modal = {
            ...this._modal,
            pinBuffer: (this._modal.pinBuffer || "").slice(0, -1),
            error: "",
          };
          this._render();
        }
      },
      onPinUnlockUnconfigured: () => {
        const after = this._modal?.afterUnlock;
        this._setKioskLocked(false);
        this._modal = after === "settings" ? { type: "settings" } : null;
        this._render();
      },
      onPinSubmit: async () => {
        if (this._modal?.type !== "pin") return;
        const pin = this._modal.pinBuffer || "";
        if (pin.length < 4) return;
        const profile = this._activeProfile();
        this._modal = { ...this._modal, verifying: true, error: "" };
        this._render();
        try {
          const res = await this._client.verifyPin(pin, profile?.device_id || null);
          if (res?.configured === false || res?.valid) {
            const after = this._modal?.afterUnlock;
            this._setKioskLocked(false);
            this._modal = after === "settings" ? { type: "settings" } : null;
            this._render();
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
          this._render();
        } catch (err) {
          this._modal = {
            ...this._modal,
            verifying: false,
            pinBuffer: "",
            error: err?.message || t("pin.invalid_pin"),
          };
          this._render();
        }
      },

      // Settings
      onSettingsProfileChange: (deviceId) => {
        this._selectedDeviceId = deviceId;
        safeWriteStorage(STORAGE_KEYS.deviceId, deviceId);
        this._ensureValidSelections();
        this._syncLockToUrl();
        this._configureHeartbeatTimer();
        this._render();
        this._refreshCalendars();
      },
      onSettingsToggleLock: () => {
        this._setKioskLocked(!this._isLocked);
        this._render();
      },
      onSettingsTheme: (val) => {
        this._themeOverride = val;
        safeWriteStorage(STORAGE_KEYS.themeOverride, val);
        this._applyTheme();
        this._render();
      },
      onSettingsLang: (val) => {
        this._langPref = val;
        safeWriteStorage(DASHBOARD_LANG_KEY, val);
        this._render();
      },
      onSettingsHeartbeat: (enabled) => {
        this._heartbeatEnabled = Boolean(enabled);
        safeWriteStorage(STORAGE_KEYS.heartbeat, String(this._heartbeatEnabled));
        this._configureHeartbeatTimer();
        this._render();
      },
      onSettingsWakeLock: (enabled) => {
        this._wakeLockEnabled = Boolean(enabled);
        safeWriteStorage(STORAGE_KEYS.wakeLock, String(this._wakeLockEnabled));
        if (this._wakeLockEnabled) {
          this._acquireWakeLock();
        } else {
          this._releaseWakeLock();
        }
        this._render();
      },
      onSettingsLogout: () => {
        this._closeModal();
        this._client.logout();
        this._config = null;
        this._render();
      },
    };
  }

  _setKioskLocked(locked) {
    this._isLocked = Boolean(locked);
    if (safeReadStorage(STORAGE_KEYS.heartbeat) === null) {
      this._heartbeatEnabled = this._isLocked;
      this._configureHeartbeatTimer();
    }
    if (safeReadStorage(STORAGE_KEYS.wakeLock) === null) {
      this._wakeLockEnabled = this._isLocked;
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
      isStandalone: this._isStandalone,
      hasGlobalPin: this._hasGlobalPin,
      themeOverride: this._themeOverride,
      langPref: this._langPref,
      heartbeatEnabled: this._heartbeatEnabled,
      wakeLockEnabled: this._wakeLockEnabled,
      integrationVersion: this._integrationVersion,
      recentlyActivatedSceneId: this._recentlyActivatedSceneId,
    };
  }

  _render(options = {}) {
    const root = this.shadowRoot;
    if (!root) return;

    const preserveInputs = Boolean(options.preserveInputs);
    const activeEl = preserveInputs ? root.activeElement : null;
    const activeSelector = activeEl?.dataset?.modalInput
      ? `[data-modal-input='${activeEl.dataset.modalInput}']`
      : activeEl?.id
        ? `#${activeEl.id}`
        : null;
    const activeValue = activeEl && "value" in activeEl ? activeEl.value : null;
    const scrollPos = root.querySelector(".dashboard-scroll")?.scrollTop || 0;
    const modalScrollPos = root.querySelector(".modal-sheet__body")?.scrollTop || 0;

    const ctx = this._buildContext();
    const { t, lang } = ctx;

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

    root.innerHTML = `
      <link rel="stylesheet" href="${escapeHtml(TOKENS_CSS_URL)}" />
      <style>${EXTRA_STYLES}</style>
      ${bodyMarkup}
      ${renderActiveModal(this._modal, ctx)}
      ${renderDoorbellOverlay(this._doorbell, ctx)}
      ${this._toast ? `<div class="toast-banner" role="status">${escapeHtml(this._toast)}</div>` : ""}
    `;

    this._bindShellEvents();
    if (this._modal) {
      bindModalEvents(root, this._modal, this._modalHandlers());
    }

    if (preserveInputs) {
      const dashScroll = root.querySelector(".dashboard-scroll");
      if (dashScroll && scrollPos) dashScroll.scrollTop = scrollPos;
      const modalBody = root.querySelector(".modal-sheet__body");
      if (modalBody && modalScrollPos) modalBody.scrollTop = modalScrollPos;
      if (activeSelector) {
        const restored = root.querySelector(activeSelector);
        if (restored) {
          if (activeValue !== null && "value" in restored) {
            restored.value = activeValue;
          }
          restored.focus();
        }
      }
    }
  }

  _renderShell(ctx, t, lang) {
    const profile = ctx.profile;
    const profiles = Array.isArray(this._config?.profiles) ? this._config.profiles : [];
    if (!profiles.length || !profile) {
      return `
        <div class="auth-screen">
          <div class="empty-state">
            ${renderIcon("lock", "schwirl-icon schwirl-icon--xl")}
            <div class="tile__title">${escapeHtml(t("status.no_profiles"))}</div>
            ${
              this._isStandalone
                ? `<button type="button" class="btn btn--outlined" data-shell-action="logout">${escapeHtml(t("settings.logout"))}</button>`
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

  _bindShellEvents() {
    const r = this.shadowRoot;
    if (!r) return;

    r.querySelectorAll("[data-shell-action]").forEach((el) => {
      el.addEventListener("click", () => {
        const act = el.dataset.shellAction;
        if (act === "select-page") {
          this._selectedPageId = el.dataset.pageId || "";
          this._render();
        } else if (act === "open-settings") {
          this._openSettingsOrPin("settings");
        } else if (act === "lock-action") {
          if (this._isLocked) {
            this._openSettingsOrPin("unlock");
          } else {
            this._setKioskLocked(true);
            this._render();
          }
        } else if (act === "retry-bootstrap") {
          if (this._isStandalone) {
            this._bootStandalone();
          } else {
            this._loadBootstrap();
          }
        } else if (act === "logout") {
          this._client.logout();
          this._config = null;
          this._render();
        }
      });
    });

    // Auth view events
    r.querySelectorAll("[data-auth-action]").forEach((el) => {
      el.addEventListener("click", () => {
        const act = el.dataset.authAction;
        if (act === "oauth") {
          this._client.startOAuthLogin({
            deviceId: this._selectedDeviceId,
            lock: this._isLocked,
          });
        } else if (act === "toggle-llat") {
          this._authState = { ...this._authState, showLlat: !this._authState.showLlat };
          this._render();
        }
      });
    });

    const llatInput = r.getElementById("schwirl-llat-input");
    if (llatInput) {
      llatInput.addEventListener("input", () => {
        this._authState.llatDraft = llatInput.value;
      });
    }

    const llatForm = r.querySelector("[data-auth-form='llat']");
    if (llatForm) {
      llatForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const t = createTranslator(this._resolvedLang());
        const token = (r.getElementById("schwirl-llat-input")?.value || "").trim();
        if (!token) {
          this._authState = { ...this._authState, error: t("auth.error_invalid_token") };
          this._render();
          return;
        }
        try {
          this._client.saveLlat(token);
          this._authState = { ...this._authState, error: "", llatDraft: "" };
          await this._bootStandalone();
        } catch (_err) {
          this._authState = { ...this._authState, error: t("auth.error_invalid_token") };
          this._render();
        }
      });
    }

    // Doorbell & alert overlays
    r.querySelectorAll("[data-overlay-action]").forEach((el) => {
      el.addEventListener("click", () => {
        const act = el.dataset.overlayAction;
        if (act === "doorbell-dismiss") {
          clearTimeout(this._doorbellTimer);
          this._doorbell = null;
          this._render();
        } else if (act === "doorbell-open-camera") {
          clearTimeout(this._doorbellTimer);
          const camId = el.dataset.cameraId;
          this._doorbell = null;
          this._openCameraModal({
            type: "camera",
            id: "doorbell_cam",
            label: createTranslator(this._resolvedLang())("doorbell.title"),
            entity_id: camId,
            stream_type: "hls",
          });
        } else if (act === "alert-dismiss") {
          const id = el.dataset.alertId;
          this._alerts = this._alerts.filter((a) => a.id !== id);
          this._render();
        } else if (act === "alert-open-camera") {
          const id = el.dataset.alertId;
          const camId = el.dataset.cameraId;
          this._alerts = this._alerts.filter((a) => a.id !== id);
          this._openCameraModal({
            type: "camera",
            id: "alert_cam",
            label: createTranslator(this._resolvedLang())("camera.title"),
            entity_id: camId,
            stream_type: "hls",
          });
        }
      });
    });

    // Delegated tile click & keyboard activation (inner action takes priority over outer tile)
    const grid = r.querySelector(".tile-grid");
    if (grid) {
      grid.addEventListener("click", (e) => {
        const target = e.target?.closest?.("[data-action][data-tile-id]");
        if (!target || !grid.contains(target)) return;
        this._handleTileAction(target.dataset.action, target.dataset.tileId);
      });
      grid.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        const target = e.target?.closest?.("[data-action][data-tile-id]");
        if (!target || target.tagName === "BUTTON") return;
        e.preventDefault();
        this._handleTileAction(target.dataset.action, target.dataset.tileId);
      });
    }
  }
}

if (!customElements.get("schwirl-dashboard-panel")) {
  customElements.define("schwirl-dashboard-panel", SchwirlDashboardPanel);
}
