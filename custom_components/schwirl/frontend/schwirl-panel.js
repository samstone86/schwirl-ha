import {
  createDefaultTile,
  escapeHtml,
  getTileTypeEntries,
  getTileTypeLabel,
  renderEntityDatalist,
} from "./entity-helpers.js";
import {
  LANGUAGE_PREFERENCES,
  detectHassLanguage,
  formatValidationItem,
  getStoredLanguagePreference,
  resolveLanguage,
  setStoredLanguagePreference,
  t,
} from "./i18n.js";

const TAB_IDS = ["profiles", "pages", "intercom", "theme", "raw"];

const MAX_QUICK_PRESETS = 12;
const MAX_ICE_SERVERS = 8;
const MAX_CALENDAR_SOURCES = 16;
const MAX_WASTE_SENSORS = 16;
const MUSIC_MEDIA_TYPES = ["radio", "playlist", "album", "artist", "track", "podcast"];
const MUSIC_ENQUEUE_MODES = ["play", "next", "add", "replace"];
const CALENDAR_KINDS = ["standard", "waste"];
const WASTE_BIN_PRESETS = [
  { key: "tile.calendar.preset.restmuell", color: "#455A64", icon: "delete" },
  { key: "tile.calendar.preset.gelber_sack", color: "#F9A825", icon: "recycling" },
  { key: "tile.calendar.preset.altpapier", color: "#1565C0", icon: "recycling" },
  { key: "tile.calendar.preset.biomull", color: "#2E7D32", icon: "compost" },
  { key: "tile.calendar.preset.glas", color: "#00897B", icon: "recycling" },
];
const HEX_COLOR_PATTERN = /^#[0-9A-Fa-f]{6}$/;

/**
 * Native Home Assistant custom sidebar panel (`schwirl-config-panel`) for visual configuration
 * of Schwirl wall panels (Compact 5", Medium 8", Expanded 13"), live entity autocomplete,
 * form-factor preview, validation, instant push reload, and live panel presence inspection.
 */
class SchwirlConfigPanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._hass = null;
    this._hassLanguage = null;
    this._langPreference = getStoredLanguagePreference();
    this._panel = null;
    this._integrationVersion = "";
    this._loaded = false;
    this._loading = false;
    this._saving = false;
    this._activeTab = "profiles";
    this._selectedProfileIdx = 0;
    this._selectedPageIdx = 0;
    this._config = null;
    this._rawJsonDraft = "";
    this._etag = "";
    this._apiPath = "/api/schwirl/config";
    this._validation = {
      is_valid: true,
      errors: [],
      warnings: [],
      error_items: [],
      warning_items: [],
    };
    this._presence = {};
    this._musicAssistantEntries = [];
    this._calendarEntities = [];
    this._wasteSensorCandidates = [];
    this._toast = null;
    this._dirty = false;
  }

  _lang() {
    return resolveLanguage(this._hass, this._langPreference);
  }

  _t(key, params = null) {
    return t(key, this._lang(), params);
  }

  _setLanguagePreference(pref) {
    const normalized = LANGUAGE_PREFERENCES.includes(pref) ? pref : "auto";
    this._langPreference = normalized;
    setStoredLanguagePreference(normalized);
    this._render();
  }

  _versionLabel() {
    const raw = this._integrationVersion || this._panel?.config?.version || "";
    if (!raw) return "";
    return raw.startsWith("v") ? raw : `v${raw}`;
  }

  set hass(hass) {
    const first = !this._hass;
    const prevLang = this._hassLanguage;
    this._hass = hass;
    const nextLang = detectHassLanguage(hass);
    this._hassLanguage = nextLang;
    if (first && hass) {
      this._loadFromBackend();
    } else if (prevLang && prevLang !== nextLang && this._langPreference === "auto") {
      this._render();
    }
  }

  set panel(panel) {
    this._panel = panel;
    if (!this._integrationVersion && panel?.config?.version) {
      this._integrationVersion = String(panel.config.version);
    }
    if (this._hass && !this._loaded && !this._loading) {
      this._loadFromBackend();
    } else if (this.isConnected) {
      this._render();
    }
  }

  connectedCallback() {
    this._render();
  }

  async _loadFromBackend() {
    if (!this._hass || this._loading) return;
    this._loading = true;
    this._render();
    try {
      const result = await this._hass.callWS({ type: "schwirl/config/get" });
      if (result.integration_version) {
        this._integrationVersion = String(result.integration_version);
      }
      this._config = result.config;
      this._rawJsonDraft = JSON.stringify(this._config, null, 2);
      this._etag = result.etag || "";
      this._apiPath = result.api_config_path || "/api/schwirl/config";
      this._validation = result.validation || {
        is_valid: true,
        errors: [],
        warnings: [],
        error_items: [],
        warning_items: [],
      };
      this._presence = result.presence || {};
      this._musicAssistantEntries = Array.isArray(result.music_assistant_entries)
        ? result.music_assistant_entries
        : [];
      this._calendarEntities = Array.isArray(result.calendar_entities)
        ? result.calendar_entities
        : [];
      this._wasteSensorCandidates = Array.isArray(result.waste_sensor_candidates)
        ? result.waste_sensor_candidates
        : [];
      this._dirty = false;
      this._loaded = true;
    } catch (err) {
      this._showToast(
        this._t("toast.load_failed", { error: err?.message || err }),
        true
      );
    } finally {
      this._loading = false;
      this._render();
    }
  }

  async _validateDraft() {
    if (!this._hass || !this._config) return;
    try {
      this._validation = await this._hass.callWS({
        type: "schwirl/config/validate",
        config: this._config,
      });
    } catch (err) {
      const msg = String(err?.message || err);
      this._validation = {
        is_valid: false,
        errors: [msg],
        warnings: [],
        error_items: [{ code: "", path: "", params: {}, message: msg }],
        warning_items: [],
      };
    }
  }

  async _saveConfig() {
    if (!this._hass || !this._config || this._saving) return;
    if (this._activeTab === "raw") {
      try {
        this._config = JSON.parse(this._rawJsonDraft);
      } catch (parseErr) {
        this._showToast(
          this._t("toast.invalid_json", { error: parseErr.message }),
          true
        );
        return;
      }
    }
    this._saving = true;
    this._render();
    try {
      const res = await this._hass.callWS({
        type: "schwirl/config/save",
        config: this._config,
      });
      this._validation = res.validation || this._validation;
      if (!res.saved) {
        this._showToast(this._t("toast.validation_failed"), true);
      } else {
        this._config = res.config;
        this._rawJsonDraft = JSON.stringify(this._config, null, 2);
        this._etag = res.etag || this._etag;
        this._dirty = false;
        this._showToast(this._t("toast.saved_and_pushed"));
      }
    } catch (err) {
      this._showToast(
        this._t("toast.save_failed", { error: err?.message || err }),
        true
      );
    } finally {
      this._saving = false;
      this._render();
    }
  }

  async _pushReload(deviceId = null) {
    if (!this._hass) return;
    try {
      const msg = { type: "schwirl/test/reload" };
      if (deviceId) msg.device_id = deviceId;
      await this._hass.callWS(msg);
      this._showToast(
        deviceId
          ? this._t("toast.reload_pushed_one", { deviceId })
          : this._t("toast.reload_pushed_all")
      );
    } catch (err) {
      this._showToast(
        this._t("toast.reload_failed", { error: err?.message || err }),
        true
      );
    }
  }

  async _testDoorbell() {
    if (!this._hass) return;
    try {
      const cam = this._config?.doorbell?.default_camera_entity_id || undefined;
      const msg = { type: "schwirl/test/doorbell" };
      if (cam) msg.camera_entity_id = cam;
      await this._hass.callWS(msg);
      this._showToast(this._t("toast.doorbell_fired"));
    } catch (err) {
      this._showToast(
        this._t("toast.doorbell_failed", { error: err?.message || err }),
        true
      );
    }
  }

  async _testCompanionAlert() {
    if (!this._hass) return;
    try {
      await this._hass.callService("schwirl", "send_alert", {
        title: this._t("intercom.alerts.test_title"),
        message: this._t("intercom.alerts.test_message"),
        category: "alert",
        priority: "high",
      });
      this._showToast(this._t("toast.alert_sent"));
    } catch (err) {
      this._showToast(
        this._t("toast.alert_failed", { error: err?.message || err }),
        true
      );
    }
  }

  async _resetDefaults() {
    if (!this._hass) return;
    if (!window.confirm(this._t("toast.reset_confirm"))) return;
    try {
      const res = await this._hass.callWS({ type: "schwirl/config/reset" });
      this._config = res.config;
      this._rawJsonDraft = JSON.stringify(this._config, null, 2);
      this._etag = res.etag || "";
      this._validation = res.validation || {
        is_valid: true,
        errors: [],
        warnings: [],
        error_items: [],
        warning_items: [],
      };
      this._selectedProfileIdx = 0;
      this._selectedPageIdx = 0;
      this._dirty = false;
      this._showToast(this._t("toast.reset_done"));
      this._render();
    } catch (err) {
      this._showToast(
        this._t("toast.reset_failed", { error: err?.message || err }),
        true
      );
    }
  }

  _exportJson() {
    if (!this._config) return;
    const blob = new Blob([JSON.stringify(this._config, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "schwirl-config.json";
    a.click();
    URL.revokeObjectURL(url);
  }

  _markDirty() {
    this._dirty = true;
    this._rawJsonDraft = JSON.stringify(this._config, null, 2);
    this._validateDraft().then(() => this._render());
  }

  _showToast(message, isError = false) {
    this._toast = { message, isError };
    this._render();
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      this._toast = null;
      this._render();
    }, 4500);
  }

  _selectedProfile() {
    const profiles = this._config?.profiles || [];
    if (!profiles.length) return null;
    if (this._selectedProfileIdx >= profiles.length) this._selectedProfileIdx = 0;
    return profiles[this._selectedProfileIdx];
  }

  _selectedPage() {
    const profile = this._selectedProfile();
    if (!profile || !profile.pages?.length) return null;
    if (this._selectedPageIdx >= profile.pages.length) this._selectedPageIdx = 0;
    return profile.pages[this._selectedPageIdx];
  }

  _ensureMusicAssistantConfig() {
    if (!this._config.music_assistant || typeof this._config.music_assistant !== "object") {
      this._config.music_assistant = {
        enabled: true,
        config_entry_id: null,
        default_enqueue: "play",
      };
    }
    return this._config.music_assistant;
  }

  _ensureIntercomConfig() {
    if (!this._config.intercom || typeof this._config.intercom !== "object") {
      this._config.intercom = {
        enabled: true,
        signal_event_name: "kiosk_intercom_signal",
        ring_timeout_seconds: 20,
        global_dnd_entity_id: null,
        broadcast_chime_enabled: true,
        ice_servers: [],
        peers: [],
      };
    }
    if (!Array.isArray(this._config.intercom.ice_servers)) {
      this._config.intercom.ice_servers = [];
    }
    return this._config.intercom;
  }

  _syncPeersFromProfiles() {
    if (!this._config) return;
    const existingById = new Map(
      (this._config.intercom?.peers || []).map((p) => [p.device_id, p])
    );
    const intercom = this._ensureIntercomConfig();
    intercom.peers = (this._config.profiles || []).map((prof) => {
      const prev = existingById.get(prof.device_id);
      return {
        device_id: prof.device_id,
        display_name: prev?.display_name || prof.display_name || prof.device_id,
        room: prev?.room || prof.display_name || prof.device_id,
        dnd_entity_id: prev?.dnd_entity_id ?? prof.dnd_entity_id ?? null,
        allow_broadcast: prev?.allow_broadcast ?? prof.form_factor !== "compact",
      };
    });
    this._showToast(this._t("toast.peers_synced"));
    this._markDirty();
  }

  _renderLanguageSwitch() {
    const pref = this._langPreference;
    return `
      <div class="lang-switch" role="group" aria-label="${escapeHtml(this._t("header.lang_aria"))}">
        ${LANGUAGE_PREFERENCES.map((code) => {
          const active = pref === code ? "active" : "";
          const label = this._t(`header.lang_${code}`);
          return `<button type="button" class="lang-btn ${active}" data-lang-pref="${code}" aria-pressed="${
            pref === code ? "true" : "false"
          }">${escapeHtml(label)}</button>`;
        }).join("")}
      </div>
    `;
  }

  _render() {
    const root = this.shadowRoot;
    if (!root) return;

    const val = this._validation || {
      is_valid: true,
      errors: [],
      warnings: [],
      error_items: [],
      warning_items: [],
    };
    const errorCount = (val.error_items?.length || val.errors?.length || 0);
    const warningCount = (val.warning_items?.length || val.warnings?.length || 0);
    const statusBadge = !val.is_valid
      ? `<span class="badge error">${escapeHtml(
          this._t(
            errorCount === 1 ? "header.status.errors_one" : "header.status.errors_many",
            { count: errorCount }
          )
        )}</span>`
      : warningCount
        ? `<span class="badge warn">${escapeHtml(
            this._t(
              warningCount === 1 ? "header.status.warnings_one" : "header.status.warnings_many",
              { count: warningCount }
            )
          )}</span>`
        : `<span class="badge ok">${escapeHtml(this._t("header.status.valid"))}</span>`;

    const versionLabel = this._versionLabel();

    root.innerHTML = `
      <style>
        :host {
          display: block;
          min-height: 100vh;
          background: var(--primary-background-color, #111417);
          color: var(--primary-text-color, #f1f5f9);
          font-family: var(--paper-font-body1_-_font-family, Roboto, system-ui, sans-serif);
          --schwirl-accent: #E9A94B;
          --schwirl-accent-text: #181614;
        }
        * { box-sizing: border-box; }
        .shell { max-width: 1380px; margin: 0 auto; padding: 20px 24px 64px; }
        .topbar {
          display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
          gap: 12px; padding: 16px 20px; border-radius: 20px;
          background: var(--card-background-color, #1b2026);
          border: 1px solid var(--divider-color, rgba(255,255,255,0.08));
          margin-bottom: 18px;
        }
        .brand { display: flex; align-items: center; gap: 14px; }
        .brand-mark {
          width: 42px; height: 42px; border-radius: 14px; background: var(--schwirl-accent);
          color: var(--schwirl-accent-text); display: grid; place-items: center;
          font-weight: 800; font-size: 20px; flex-shrink: 0;
        }
        .brand-title-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
        .brand h1 { margin: 0; font-size: 20px; font-weight: 700; }
        .brand p { margin: 2px 0 0; font-size: 13px; color: var(--secondary-text-color, #9aa4b2); }
        .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
        .lang-switch {
          display: inline-flex; align-items: center; padding: 2px; border-radius: 999px;
          background: var(--primary-background-color, #111417);
          border: 1px solid var(--divider-color, rgba(255,255,255,0.14));
        }
        .lang-btn {
          border: none; background: transparent; color: var(--secondary-text-color, #9aa4b2);
          padding: 4px 9px; border-radius: 999px; font-size: 11.5px; font-weight: 700;
          cursor: pointer; line-height: 1.2;
        }
        .lang-btn:hover { color: var(--primary-text-color, #f1f5f9); }
        .lang-btn.active {
          background: var(--schwirl-accent); color: var(--schwirl-accent-text);
        }
        .tabs {
          display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 18px;
        }
        .tab {
          padding: 10px 16px; border-radius: 999px; border: 1px solid var(--divider-color, rgba(255,255,255,0.1));
          background: var(--card-background-color, #1b2026); color: var(--primary-text-color, #e5e7eb);
          cursor: pointer; font-weight: 600; font-size: 13px;
        }
        .tab.active {
          background: var(--schwirl-accent); color: var(--schwirl-accent-text); border-color: transparent;
        }
        .btn {
          padding: 9px 15px; border-radius: 12px; border: 1px solid var(--divider-color, rgba(255,255,255,0.14));
          background: transparent; color: var(--primary-text-color, #f1f5f9);
          cursor: pointer; font-weight: 600; font-size: 13px;
        }
        .btn:hover { background: rgba(255,255,255,0.06); }
        .btn.primary {
          background: var(--schwirl-accent); color: var(--schwirl-accent-text); border-color: transparent;
        }
        .btn.danger { border-color: #ef4444; color: #f87171; }
        .btn.sm { padding: 6px 10px; font-size: 12px; border-radius: 9px; }
        .badge {
          padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 700;
          display: inline-flex; align-items: center; gap: 6px;
        }
        .badge.version {
          padding: 2px 8px; font-size: 11px; font-weight: 700;
          background: rgba(233,169,75,0.16); color: var(--schwirl-accent);
          border: 1px solid rgba(233,169,75,0.35);
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        }
        .badge.ok { background: rgba(34,197,94,0.18); color: #4ade80; }
        .badge.warn { background: rgba(245,158,11,0.2); color: #fbbf24; }
        .badge.error { background: rgba(239,68,68,0.2); color: #f87171; }
        .badge.online { background: rgba(34,197,94,0.18); color: #4ade80; }
        .badge.offline { background: rgba(148,163,184,0.16); color: #94a3b8; }
        .card {
          background: var(--card-background-color, #1b2026);
          border: 1px solid var(--divider-color, rgba(255,255,255,0.08));
          border-radius: 18px; padding: 18px; margin-bottom: 16px;
        }
        .card h2 { margin: 0 0 12px; font-size: 16px; font-weight: 700; }
        .grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap: 16px; }
        .builder-layout { display: grid; grid-template-columns: minmax(0, 1.35fr) minmax(300px, 0.95fr); gap: 18px; }
        @media (max-width: 980px) { .builder-layout { grid-template-columns: 1fr; } }
        .field { display: flex; flex-direction: column; gap: 5px; margin-bottom: 12px; }
        .field label { font-size: 12px; font-weight: 600; color: var(--secondary-text-color, #9aa4b2); }
        .field input, .field select, textarea {
          width: 100%; padding: 9px 11px; border-radius: 10px;
          border: 1px solid var(--divider-color, rgba(255,255,255,0.16));
          background: var(--primary-background-color, #111417);
          color: var(--primary-text-color, #f8fafc); font-size: 13px;
        }
        .row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
        .row > .field { flex: 1; min-width: 140px; }
        .tile-item {
          border: 1px solid var(--divider-color, rgba(255,255,255,0.1));
          border-radius: 14px; padding: 12px; margin-bottom: 10px;
          background: rgba(255,255,255,0.02);
        }
        .tile-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 10px; }
        .preview-frame {
          border-radius: 22px; padding: 14px; background: #141517; color: #f8fafc;
          border: 2px solid rgba(233,169,75,0.35);
        }
        .preview-frame.compact { max-width: 310px; margin: 0 auto; }
        .preview-frame.medium { max-width: 440px; margin: 0 auto; }
        .preview-grid { display: grid; gap: 10px; margin-top: 10px; }
        .preview-tile {
          min-height: 74px; border-radius: 16px; padding: 10px 12px;
          background: #23272c; border: 1px solid rgba(255,255,255,0.08);
          display: flex; flex-direction: column; justify-content: space-between;
        }
        .preview-tile.accent { background: rgba(233,169,75,0.22); border-color: rgba(233,169,75,0.5); }
        .preview-title { font-weight: 700; font-size: 13px; }
        .preview-sub { font-size: 11px; color: #9ca3af; }
        .alert {
          border-radius: 14px; padding: 12px 14px; margin-bottom: 14px; font-size: 13px;
        }
        .alert.error { background: rgba(239,68,68,0.16); border: 1px solid rgba(239,68,68,0.4); color: #fca5a5; }
        .alert.warn { background: rgba(245,158,11,0.14); border: 1px solid rgba(245,158,11,0.35); color: #fcd34d; }
        .toast {
          position: fixed; right: 24px; bottom: 24px; z-index: 99;
          padding: 12px 18px; border-radius: 14px; font-weight: 600; font-size: 13px;
          background: #1f2937; color: #f9fafb; border: 1px solid rgba(255,255,255,0.15);
          box-shadow: 0 10px 28px rgba(0,0,0,0.45);
        }
        .toast.error { background: #7f1d1d; }
        code {
          background: rgba(255,255,255,0.08); padding: 2px 6px; border-radius: 6px;
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px;
        }
        textarea.json-editor {
          min-height: 460px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
          font-size: 12.5px; line-height: 1.45;
        }
        .sub-section {
          margin-top: 10px; padding: 10px 12px; border-radius: 12px;
          border: 1px solid var(--divider-color, rgba(255,255,255,0.09));
          background: rgba(255,255,255,0.02);
        }
        .sub-section h3 {
          margin: 0 0 8px; font-size: 12.5px; font-weight: 700;
          color: var(--secondary-text-color, #9aa4b2); text-transform: uppercase; letter-spacing: 0.04em;
        }
        .toggle-row {
          display: inline-flex; align-items: center; gap: 8px; cursor: pointer;
          font-size: 13px; font-weight: 600; color: var(--primary-text-color, #f1f5f9);
        }
        .toggle-row input[type="checkbox"] {
          width: 16px; height: 16px; accent-color: var(--schwirl-accent); cursor: pointer;
        }
        .chip-list { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }
        .chip {
          display: inline-flex; align-items: center; gap: 6px;
          padding: 4px 10px; border-radius: 999px; font-size: 12px;
          background: rgba(233,169,75,0.16); border: 1px solid rgba(233,169,75,0.38);
          color: var(--primary-text-color, #f8fafc);
        }
        .chip-remove {
          border: none; background: transparent; color: #f87171; cursor: pointer;
          font-size: 12px; font-weight: 700; padding: 0 2px; line-height: 1;
        }
        .preset-row {
          border: 1px solid var(--divider-color, rgba(255,255,255,0.08));
          border-radius: 10px; padding: 10px; margin-bottom: 8px;
          background: rgba(0,0,0,0.16);
        }
        .hint {
          margin: 4px 0 0; font-size: 12px; color: var(--secondary-text-color, #9aa4b2);
        }
        .color-input-group {
          display: flex; align-items: center; gap: 6px;
        }
        .color-swatch-input {
          width: 36px !important; height: 34px; padding: 2px !important;
          border-radius: 8px; cursor: pointer; flex-shrink: 0;
        }
        .quick-add-box {
          margin-bottom: 10px;
        }
        .quick-add-label {
          font-size: 11.5px; color: var(--secondary-text-color, #9aa4b2); margin-bottom: 6px;
        }
        .quick-add-list {
          display: flex; flex-wrap: wrap; gap: 6px;
        }
        .quick-add-btn {
          display: inline-flex; align-items: center; gap: 5px;
          padding: 4px 10px; border-radius: 999px; font-size: 11.5px; font-weight: 600;
          border: 1px solid rgba(233,169,75,0.42); background: rgba(233,169,75,0.12);
          color: var(--primary-text-color, #f8fafc); cursor: pointer;
        }
        .quick-add-btn:hover { background: rgba(233,169,75,0.24); }
        .quick-add-tag {
          padding: 1px 6px; border-radius: 999px; font-size: 10px; font-weight: 700;
          background: rgba(255,255,255,0.12); color: #e2e8f0;
        }
        .bin-preset-row {
          display: flex; flex-wrap: wrap; gap: 6px; margin-top: 2px;
        }
        .bin-preset-btn {
          display: inline-flex; align-items: center; gap: 6px;
          padding: 4px 9px; border-radius: 999px; font-size: 11.5px; font-weight: 600;
          border: 1px solid var(--divider-color, rgba(255,255,255,0.14));
          background: rgba(255,255,255,0.03); color: var(--primary-text-color, #f1f5f9);
          cursor: pointer;
        }
        .bin-preset-btn:hover { background: rgba(255,255,255,0.1); }
        .bin-preset-btn.active { border-color: var(--schwirl-accent); background: rgba(233,169,75,0.16); }
        .swatch-dot {
          width: 10px; height: 10px; border-radius: 50%; flex-shrink: 0;
          border: 1px solid rgba(255,255,255,0.35);
        }
        .preview-cal-waste {
          display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px;
        }
        .preview-cal-pill {
          display: inline-flex; align-items: center; gap: 4px;
          padding: 2px 7px; border-radius: 999px; font-size: 10px; font-weight: 700;
          background: rgba(255,255,255,0.09); color: #f8fafc;
        }
        .preview-cal-events {
          display: flex; flex-direction: column; gap: 4px; margin-top: 6px;
        }
        .preview-cal-event {
          display: flex; align-items: center; gap: 6px; font-size: 11px; color: #e5e7eb;
          overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
        }
        .preview-cal-bar {
          width: 3px; height: 13px; border-radius: 2px; flex-shrink: 0;
        }
      </style>

      ${renderEntityDatalist("dl-all", this._hass, null)}
      ${renderEntityDatalist("dl-light", this._hass, ["light"])}
      ${renderEntityDatalist("dl-climate", this._hass, ["climate"])}
      ${renderEntityDatalist("dl-switch", this._hass, ["switch", "input_boolean"])}
      ${renderEntityDatalist("dl-scene", this._hass, ["scene", "script"])}
      ${renderEntityDatalist("dl-media", this._hass, ["media_player"])}
      ${renderEntityDatalist("dl-camera", this._hass, ["camera"])}
      ${renderEntityDatalist("dl-weather", this._hass, ["weather"])}
      ${renderEntityDatalist("dl-calendar", this._hass, ["calendar"])}
      ${renderEntityDatalist("dl-sensor", this._hass, ["sensor"])}
      ${renderEntityDatalist("dl-dnd", this._hass, ["input_boolean"])}

      <div class="shell">
        <div class="topbar">
          <div class="brand">
            <div class="brand-mark">S</div>
            <div>
              <div class="brand-title-row">
                <h1>${escapeHtml(this._t("header.title"))}</h1>
                ${versionLabel ? `<span class="badge version" id="plugin-version-badge">${escapeHtml(versionLabel)}</span>` : ""}
              </div>
              <p>${escapeHtml(this._t("header.endpoint"))}: <code>${escapeHtml(this._apiPath)}</code> (${escapeHtml(this._t("header.bearer_auth"))}) • ${escapeHtml(this._t("header.etag"))} <code>${escapeHtml(this._etag || "—")}</code></p>
            </div>
          </div>
          <div class="actions">
            ${this._renderLanguageSwitch()}
            ${statusBadge}
            ${this._dirty ? `<span class="badge warn">${escapeHtml(this._t("header.status.unsaved"))}</span>` : ""}
            <button class="btn" id="btn-refresh">${escapeHtml(this._t("header.btn.refresh"))}</button>
            <button class="btn" id="btn-push">${escapeHtml(this._t("header.btn.push_reload"))}</button>
            <button class="btn" id="btn-export">${escapeHtml(this._t("header.btn.export_json"))}</button>
            <button class="btn primary" id="btn-save" ${this._saving ? "disabled" : ""}>
              ${escapeHtml(this._saving ? this._t("header.btn.saving") : this._t("header.btn.save"))}
            </button>
          </div>
        </div>

        ${this._renderValidationBanners()}

        <div class="tabs">
          ${TAB_IDS.map(
            (tabId) =>
              `<button class="tab ${this._activeTab === tabId ? "active" : ""}" data-tab="${tabId}">${escapeHtml(
                this._t(`tabs.${tabId}`)
              )}</button>`
          ).join("")}
        </div>

        ${
          this._loading || !this._config
            ? `<div class="card">${escapeHtml(this._t("header.loading"))}</div>`
            : this._renderActiveTab()
        }
      </div>

      ${this._toast ? `<div class="toast ${this._toast.isError ? "error" : ""}">${escapeHtml(this._toast.message)}</div>` : ""}
    `;

    this._bindEvents();
  }

  _renderValidationBanners() {
    const val = this._validation;
    if (!val) return "";
    const lang = this._lang();
    const errorEntries = Array.isArray(val.error_items) && val.error_items.length
      ? val.error_items.map((item) => formatValidationItem(item, lang))
      : Array.isArray(val.errors)
        ? val.errors
        : [];
    const warningEntries = Array.isArray(val.warning_items) && val.warning_items.length
      ? val.warning_items.map((item) => formatValidationItem(item, lang))
      : Array.isArray(val.warnings)
        ? val.warnings
        : [];

    let html = "";
    if (errorEntries.length) {
      html += `<div class="alert error"><strong>${escapeHtml(
        this._t("banner.validation_errors")
      )}</strong><ul>${errorEntries.map((e) => `<li>${escapeHtml(e)}</li>`).join("")}</ul></div>`;
    }
    if (warningEntries.length) {
      html += `<div class="alert warn"><strong>${escapeHtml(
        this._t("banner.warnings")
      )}</strong><ul>${warningEntries.map((w) => `<li>${escapeHtml(w)}</li>`).join("")}</ul></div>`;
    }
    return html;
  }

  _renderActiveTab() {
    switch (this._activeTab) {
      case "profiles":
        return this._renderProfilesTab();
      case "pages":
        return this._renderPagesTab();
      case "intercom":
        return this._renderIntercomTab();
      case "theme":
        return this._renderThemeTab();
      case "raw":
        return this._renderRawTab();
      default:
        return "";
    }
  }

  _renderProfilesTab() {
    const profiles = this._config.profiles || [];
    const cards = profiles
      .map((p, idx) => {
        const pres = this._presence[p.device_id] || { is_online: false };
        return `
          <div class="card">
            <div class="tile-head">
              <div class="row">
                <strong>${escapeHtml(p.display_name || p.device_id)}</strong>
                <span class="badge ${pres.is_online ? "online" : "offline"}">
                  ${escapeHtml(this._t(pres.is_online ? "presence.online" : "presence.offline"))}
                </span>
              </div>
              <div class="row">
                <button class="btn sm" data-action="edit-pages" data-idx="${idx}">${escapeHtml(this._t("profiles.btn.edit_pages"))}</button>
                <button class="btn sm" data-action="push-one" data-device="${escapeHtml(p.device_id)}">${escapeHtml(this._t("profiles.btn.push_reload"))}</button>
                <button class="btn sm danger" data-action="del-profile" data-idx="${idx}" ${profiles.length <= 1 ? "disabled" : ""}>${escapeHtml(this._t("profiles.btn.delete"))}</button>
              </div>
            </div>
            <div class="row">
              <div class="field">
                <label>${escapeHtml(this._t("profiles.field.device_id"))}</label>
                <input data-prof-field="device_id" data-idx="${idx}" value="${escapeHtml(p.device_id)}" />
              </div>
              <div class="field">
                <label>${escapeHtml(this._t("profiles.field.display_name"))}</label>
                <input data-prof-field="display_name" data-idx="${idx}" value="${escapeHtml(p.display_name)}" />
              </div>
            </div>
            <div class="row">
              <div class="field">
                <label>${escapeHtml(this._t("profiles.field.form_factor"))}</label>
                <select data-prof-field="form_factor" data-idx="${idx}">
                  <option value="compact" ${p.form_factor === "compact" ? "selected" : ""}>${escapeHtml(this._t("form_factor.compact"))}</option>
                  <option value="medium" ${p.form_factor === "medium" ? "selected" : ""}>${escapeHtml(this._t("form_factor.medium"))}</option>
                  <option value="expanded" ${p.form_factor === "expanded" ? "selected" : ""}>${escapeHtml(this._t("form_factor.expanded"))}</option>
                </select>
              </div>
              <div class="field">
                <label>${escapeHtml(this._t("profiles.field.idle_strategy"))}</label>
                <select data-prof-field="idle_strategy" data-idx="${idx}">
                  <option value="backlight_zero" ${p.idle_strategy === "backlight_zero" ? "selected" : ""}>${escapeHtml(this._t("idle_strategy.backlight_zero"))}</option>
                  <option value="screen_off" ${p.idle_strategy === "screen_off" ? "selected" : ""}>${escapeHtml(this._t("idle_strategy.screen_off"))}</option>
                </select>
              </div>
              <div class="field">
                <label>${escapeHtml(this._t("profiles.field.idle_timeout"))}</label>
                <input type="number" min="10" data-prof-field="idle_timeout_seconds" data-idx="${idx}" value="${p.idle_timeout_seconds ?? 120}" />
              </div>
            </div>
            <p style="margin:6px 0 0; font-size:12px; color: var(--secondary-text-color, #9aa4b2);">
              ${escapeHtml(this._t("profiles.android_setup"))} <code>${escapeHtml(this._apiPath)}</code> • ${escapeHtml(this._t("profiles.device_id_label"))} <code>${escapeHtml(p.device_id)}</code>
              ${pres.last_seen ? ` • ${escapeHtml(this._t("presence.last_seen", { timestamp: pres.last_seen }))}` : ""}
            </p>
          </div>
        `;
      })
      .join("");

    return `
      <div class="row" style="justify-content: space-between; margin-bottom: 14px;">
        <div class="field" style="max-width: 300px; margin: 0;">
          <label>${escapeHtml(this._t("profiles.default_fallback"))}</label>
          <select id="select-default-profile">
            ${profiles
              .map(
                (p) =>
                  `<option value="${escapeHtml(p.device_id)}" ${this._config.default_profile === p.device_id ? "selected" : ""}>${escapeHtml(p.display_name)} (${escapeHtml(p.device_id)})</option>`
              )
              .join("")}
          </select>
        </div>
        <button class="btn primary" id="btn-add-profile">${escapeHtml(this._t("profiles.btn.add"))}</button>
      </div>
      <div class="grid-2">${cards}</div>
    `;
  }

  _renderPagesTab() {
    const lang = this._lang();
    const profiles = this._config.profiles || [];
    const profile = this._selectedProfile();
    const page = this._selectedPage();
    if (!profile || !page) {
      return `<div class="card">${escapeHtml(this._t("pages.no_profiles"))}</div>`;
    }

    const tileCards = (page.tiles || [])
      .map((tile, tIdx) => this._renderTileEditor(tile, tIdx, page.tiles.length))
      .join("");
    const shortFormFactor = this._t(`form_factor.short.${profile.form_factor}`) || profile.form_factor;

    return `
      <div class="card">
        <div class="row">
          <div class="field">
            <label>${escapeHtml(this._t("pages.field.profile"))}</label>
            <select id="builder-profile-select">
              ${profiles
                .map((p, i) => {
                  const ffLabel = this._t(`form_factor.short.${p.form_factor}`) || p.form_factor;
                  return `<option value="${i}" ${i === this._selectedProfileIdx ? "selected" : ""}>${escapeHtml(p.display_name)} (${escapeHtml(ffLabel)})</option>`;
                })
                .join("")}
            </select>
          </div>
          <div class="field">
            <label>${escapeHtml(this._t("pages.field.page"))}</label>
            <select id="builder-page-select">
              ${(profile.pages || [])
                .map(
                  (pg, i) =>
                    `<option value="${i}" ${i === this._selectedPageIdx ? "selected" : ""}>${escapeHtml(pg.title)} (${escapeHtml(pg.id)})</option>`
                )
                .join("")}
            </select>
          </div>
          <div class="field" style="max-width: 140px;">
            <label>${escapeHtml(this._t("pages.field.max_columns"))}</label>
            <input type="number" min="1" max="4" id="builder-page-cols" value="${page.max_columns ?? 4}" />
          </div>
          <button class="btn sm" id="btn-add-page">${escapeHtml(this._t("pages.btn.add_page"))}</button>
          <button class="btn sm danger" id="btn-del-page" ${(profile.pages || []).length <= 1 ? "disabled" : ""}>${escapeHtml(this._t("pages.btn.delete_page"))}</button>
        </div>
      </div>

      <div class="builder-layout">
        <div>
          <div class="card">
            <div class="tile-head">
              <h2>${escapeHtml(this._t("pages.tiles_heading", { title: page.title, count: page.tiles.length }))}</h2>
              <div class="row">
                <select id="select-new-tile-type" style="padding:7px 10px; border-radius:10px; background:var(--primary-background-color,#111417); color:var(--primary-text-color,#fff); border:1px solid var(--divider-color,rgba(255,255,255,0.16));">
                  ${getTileTypeEntries(lang)
                    .map(([k, v]) => `<option value="${escapeHtml(k)}">${escapeHtml(v)}</option>`)
                    .join("")}
                </select>
                <button class="btn primary sm" id="btn-add-tile">${escapeHtml(this._t("pages.btn.add_tile"))}</button>
              </div>
            </div>
            ${tileCards}
          </div>
        </div>

        <div>
          <div class="card">
            <h2>${escapeHtml(this._t("pages.preview_heading", { formFactor: shortFormFactor.toUpperCase() }))}</h2>
            ${this._renderLivePreview(profile, page)}
          </div>
        </div>
      </div>
    `;
  }

  _renderTileEditor(tile, idx, total) {
    const lang = this._lang();
    const type = tile.type;
    const dlMap = {
      light: "dl-light",
      climate: "dl-climate",
      switch: "dl-switch",
      scene: "dl-scene",
      media: "dl-media",
      camera: "dl-camera",
      weather_clock: "dl-weather",
    };

    let extraFields = "";
    if (["light", "climate", "switch", "scene", "media", "camera"].includes(type)) {
      extraFields += `
        <div class="field">
          <label>${escapeHtml(this._t("tile.field.entity_id"))}</label>
          <input list="${dlMap[type] || "dl-all"}" data-tile-field="entity_id" data-tidx="${idx}" value="${escapeHtml(tile.entity_id || "")}" placeholder="${escapeHtml(this._t("tile.placeholder.entity_id"))}" />
        </div>
      `;
    }
    if (type === "media") {
      const maEnabled = tile.music_assistant_enabled !== false;
      const groupMembers = Array.isArray(tile.group_members) ? tile.group_members : [];
      const presets = Array.isArray(tile.quick_presets) ? tile.quick_presets : [];

      const memberChips = groupMembers.length
        ? `<div class="chip-list">${groupMembers
            .map(
              (member, gIdx) => `
              <span class="chip">
                <span>${escapeHtml(member)}</span>
                <button type="button" class="chip-remove" data-media-gm-remove="${idx}" data-gm-idx="${gIdx}" title="${escapeHtml(this._t("tile.media.remove_speaker_title"))}">✕</button>
              </span>
            `
            )
            .join("")}</div>`
        : `<p class="hint" style="margin-bottom: 8px;">${escapeHtml(this._t("tile.media.no_group_members"))}</p>`;

      const presetRows = presets.length
        ? presets
            .map(
              (preset, pIdx) => `
              <div class="preset-row">
                <div class="tile-head" style="margin-bottom: 8px;">
                  <strong style="font-size: 12.5px;">${escapeHtml(this._t("tile.media.preset_heading", { index: pIdx + 1 }))}</strong>
                  <button type="button" class="btn sm danger" data-media-preset-del="${idx}" data-pidx="${pIdx}">${escapeHtml(this._t("tile.media.btn_remove"))}</button>
                </div>
                <div class="row">
                  <div class="field">
                    <label>${escapeHtml(this._t("tile.media.field.label"))}</label>
                    <input data-preset-field="label" data-tidx="${idx}" data-pidx="${pIdx}" value="${escapeHtml(preset.label || "")}" placeholder="${escapeHtml(this._t("tile.media.placeholder.label"))}" />
                  </div>
                  <div class="field">
                    <label>${escapeHtml(this._t("tile.media.field.media_id"))}</label>
                    <input data-preset-field="media_id" data-tidx="${idx}" data-pidx="${pIdx}" value="${escapeHtml(preset.media_id || "")}" placeholder="${escapeHtml(this._t("tile.media.placeholder.media_id"))}" />
                  </div>
                </div>
                <div class="row">
                  <div class="field">
                    <label>${escapeHtml(this._t("tile.media.field.media_type"))}</label>
                    <select data-preset-field="media_type" data-tidx="${idx}" data-pidx="${pIdx}">
                      <option value="" ${!preset.media_type ? "selected" : ""}>${escapeHtml(this._t("tile.media.option.auto"))}</option>
                      ${MUSIC_MEDIA_TYPES.map(
                        (mt) =>
                          `<option value="${mt}" ${preset.media_type === mt ? "selected" : ""}>${escapeHtml(this._t(`media_type.${mt}`))}</option>`
                      ).join("")}
                    </select>
                  </div>
                  <div class="field">
                    <label>${escapeHtml(this._t("tile.media.field.enqueue"))}</label>
                    <select data-preset-field="enqueue" data-tidx="${idx}" data-pidx="${pIdx}">
                      <option value="" ${!preset.enqueue ? "selected" : ""}>${escapeHtml(this._t("tile.media.option.global_default"))}</option>
                      ${MUSIC_ENQUEUE_MODES.map(
                        (em) =>
                          `<option value="${em}" ${preset.enqueue === em ? "selected" : ""}>${escapeHtml(this._t(`enqueue_mode.${em}`))}</option>`
                      ).join("")}
                    </select>
                  </div>
                  <div class="field" style="max-width: 140px;">
                    <label>${escapeHtml(this._t("tile.media.field.icon"))}</label>
                    <input data-preset-field="icon" data-tidx="${idx}" data-pidx="${pIdx}" value="${escapeHtml(preset.icon || "")}" placeholder="radio" />
                  </div>
                  <div class="field" style="flex: 0 0 auto; justify-content: flex-end;">
                    <label class="toggle-row" style="margin-top: 16px;">
                      <input type="checkbox" data-preset-bool="radio_mode" data-tidx="${idx}" data-pidx="${pIdx}" ${preset.radio_mode === true ? "checked" : ""} />
                      <span>${escapeHtml(this._t("tile.media.field.radio_mode"))}</span>
                    </label>
                  </div>
                </div>
              </div>
            `
            )
            .join("")
        : `<p class="hint">${escapeHtml(this._t("tile.media.no_presets", { max: MAX_QUICK_PRESETS }))}</p>`;

      extraFields += `
        <div class="sub-section">
          <label class="toggle-row">
            <input type="checkbox" data-tile-bool="music_assistant_enabled" data-tidx="${idx}" ${maEnabled ? "checked" : ""} />
            <span>${escapeHtml(this._t("tile.media.enable_ma"))}</span>
          </label>
        </div>

        <div class="sub-section">
          <h3>${escapeHtml(this._t("tile.media.group_members_heading"))}</h3>
          ${memberChips}
          <div class="row">
            <input list="dl-media" data-media-gm-input="${idx}" placeholder="${escapeHtml(this._t("tile.media.placeholder_speaker"))}" style="flex: 1; padding: 8px 10px; border-radius: 10px; border: 1px solid var(--divider-color, rgba(255,255,255,0.16)); background: var(--primary-background-color, #111417); color: var(--primary-text-color, #f8fafc); font-size: 13px;" />
            <button type="button" class="btn sm" data-media-gm-add="${idx}">${escapeHtml(this._t("tile.media.btn_add_speaker"))}</button>
          </div>
        </div>

        <div class="sub-section">
          <div class="tile-head" style="margin-bottom: 8px;">
            <h3 style="margin: 0;">${escapeHtml(this._t("tile.media.presets_heading", { count: presets.length, max: MAX_QUICK_PRESETS }))}</h3>
            <button type="button" class="btn sm" data-media-preset-add="${idx}" ${presets.length >= MAX_QUICK_PRESETS ? "disabled" : ""}>${escapeHtml(this._t("tile.media.btn_add_preset"))}</button>
          </div>
          ${presetRows}
        </div>
      `;
    }
    if (type === "camera") {
      extraFields += `
        <div class="row">
          <div class="field">
            <label>${escapeHtml(this._t("tile.camera.field.stream_type"))}</label>
            <select data-tile-field="stream_type" data-tidx="${idx}">
              <option value="hls" ${tile.stream_type === "hls" ? "selected" : ""}>HLS</option>
              <option value="rtsp" ${tile.stream_type === "rtsp" ? "selected" : ""}>RTSP</option>
              <option value="mjpeg" ${tile.stream_type === "mjpeg" ? "selected" : ""}>MJPEG</option>
            </select>
          </div>
          <div class="field">
            <label>${escapeHtml(this._t("tile.camera.field.snapshot_interval"))}</label>
            <input type="number" min="2" data-tile-field="snapshot_interval_seconds" data-tidx="${idx}" value="${tile.snapshot_interval_seconds ?? 10}" />
          </div>
        </div>
      `;
    }
    if (type === "weather_clock") {
      extraFields += `
        <div class="row">
          <div class="field">
            <label>${escapeHtml(this._t("tile.weather.field.weather_entity"))}</label>
            <input list="dl-weather" data-tile-field="weather_entity_id" data-tidx="${idx}" value="${escapeHtml(tile.weather_entity_id || "")}" />
          </div>
          <div class="field">
            <label>${escapeHtml(this._t("tile.weather.field.indoor_temp"))}</label>
            <input list="dl-sensor" data-tile-field="indoor_temp_entity_id" data-tidx="${idx}" value="${escapeHtml(tile.indoor_temp_entity_id || "")}" />
          </div>
        </div>
      `;
    }
    if (type === "intercom_shortcut") {
      const peers = this._config?.intercom?.peers || [];
      extraFields += `
        <div class="row">
          <div class="field">
            <label>${escapeHtml(this._t("tile.intercom.field.action"))}</label>
            <select data-tile-field="action" data-tidx="${idx}">
              <option value="call" ${tile.action === "call" ? "selected" : ""}>${escapeHtml(this._t("tile.intercom.action.call"))}</option>
              <option value="broadcast" ${tile.action === "broadcast" ? "selected" : ""}>${escapeHtml(this._t("tile.intercom.action.broadcast"))}</option>
              <option value="toggle_dnd" ${tile.action === "toggle_dnd" ? "selected" : ""}>${escapeHtml(this._t("tile.intercom.action.toggle_dnd"))}</option>
            </select>
          </div>
          <div class="field">
            <label>${escapeHtml(this._t("tile.intercom.field.target_panel"))}</label>
            <select data-tile-field="target_device_id" data-tidx="${idx}">
              <option value="">${escapeHtml(this._t("tile.intercom.option.all_none"))}</option>
              ${peers
                .map(
                  (pr) =>
                    `<option value="${escapeHtml(pr.device_id)}" ${tile.target_device_id === pr.device_id ? "selected" : ""}>${escapeHtml(pr.display_name)} (${escapeHtml(pr.device_id)})</option>`
                )
                .join("")}
            </select>
          </div>
        </div>
      `;
    }
    if (type === "calendar") {
      extraFields += this._renderCalendarTileEditor(tile, idx);
    }

    return `
      <div class="tile-item">
        <div class="tile-head">
          <strong>${escapeHtml(getTileTypeLabel(type, lang))} • ${escapeHtml(tile.label || tile.id)}</strong>
          <div class="row">
            <button class="btn sm" data-tile-move="up" data-tidx="${idx}" ${idx === 0 ? "disabled" : ""}>↑</button>
            <button class="btn sm" data-tile-move="down" data-tidx="${idx}" ${idx === total - 1 ? "disabled" : ""}>↓</button>
            <button class="btn sm danger" data-tile-del="${idx}" ${total <= 1 ? "disabled" : ""}>✕</button>
          </div>
        </div>
        <div class="row">
          <div class="field">
            <label>${escapeHtml(this._t("tile.field.label"))}</label>
            <input data-tile-field="label" data-tidx="${idx}" value="${escapeHtml(tile.label || "")}" />
          </div>
          <div class="field" style="max-width: 110px;">
            <label>${escapeHtml(this._t("tile.field.column_span"))}</label>
            <input type="number" min="1" max="2" data-tile-field="column_span" data-tidx="${idx}" value="${tile.column_span ?? tile.span ?? 1}" />
          </div>
          <div class="field" style="max-width: 160px;">
            <label>${escapeHtml(this._t("tile.field.icon"))}</label>
            <input data-tile-field="icon" data-tidx="${idx}" value="${escapeHtml(tile.icon || "")}" />
          </div>
        </div>
        ${extraFields}
      </div>
    `;
  }

  _guessWasteBinPreset(rawText) {
    const text = String(rawText || "").toLowerCase();
    if (text.includes("gelb") || text.includes("wertstoff") || text.includes("plastic") || text.includes("yellow")) {
      return WASTE_BIN_PRESETS[1];
    }
    if (text.includes("papier") || text.includes("paper") || text.includes("pappe") || text.includes("blau")) {
      return WASTE_BIN_PRESETS[2];
    }
    if (text.includes("bio") || text.includes("compost") || text.includes("organic") || text.includes("grün") || text.includes("gruen")) {
      return WASTE_BIN_PRESETS[3];
    }
    if (text.includes("glas") || text.includes("glass")) {
      return WASTE_BIN_PRESETS[4];
    }
    return WASTE_BIN_PRESETS[0];
  }

  _formatDaysBadge(daysTo) {
    if (typeof daysTo !== "number" || Number.isNaN(daysTo)) return "";
    if (daysTo === 0) return this._t("tile.calendar.today");
    if (daysTo === 1) return this._t("tile.calendar.tomorrow");
    return this._t("tile.calendar.days_short", { days: daysTo });
  }

  _renderCalendarTileEditor(tile, idx) {
    const calendars = Array.isArray(tile.calendars) ? tile.calendars : [];
    const wasteSensors = Array.isArray(tile.waste_sensors) ? tile.waste_sensors : [];
    const showWasteBanner = tile.show_waste_banner !== false;

    const configuredCalIds = new Set(calendars.map((c) => c?.entity_id).filter(Boolean));
    const quickCalendars = (this._calendarEntities || []).filter(
      (c) => !configuredCalIds.has(c.entity_id)
    );

    const configuredWasteIds = new Set(wasteSensors.map((s) => s?.entity_id).filter(Boolean));
    const quickWasteSensors = (this._wasteSensorCandidates || []).filter(
      (s) => !configuredWasteIds.has(s.entity_id)
    );

    const quickCalHtml = quickCalendars.length
      ? `
        <div class="quick-add-box">
          <div class="quick-add-label">${escapeHtml(this._t("tile.calendar.quick_add_calendars"))}</div>
          <div class="quick-add-list">
            ${quickCalendars
              .map(
                (cal) => `
                <button
                  type="button"
                  class="quick-add-btn"
                  data-cal-quick-add="${idx}"
                  data-entity-id="${escapeHtml(cal.entity_id)}"
                  data-label="${escapeHtml(cal.name || "")}"
                  data-is-waste="${cal.is_waste_candidate ? "true" : "false"}"
                  ${calendars.length >= MAX_CALENDAR_SOURCES ? "disabled" : ""}
                >
                  <span>+ ${escapeHtml(cal.name || cal.entity_id)}</span>
                  ${cal.is_waste_candidate ? `<span class="quick-add-tag">${escapeHtml(this._t("tile.calendar.waste_badge"))}</span>` : ""}
                </button>
              `
              )
              .join("")}
          </div>
        </div>
      `
      : "";

    const calRowsHtml = calendars.length
      ? calendars
          .map((cal, cIdx) => {
            const colorHex = typeof cal.color_hex === "string" ? cal.color_hex : "";
            const pickerVal = HEX_COLOR_PATTERN.test(colorHex) ? colorHex : "#3B82F6";
            const kind = cal.kind === "waste" ? "waste" : "standard";
            return `
              <div class="preset-row">
                <div class="tile-head" style="margin-bottom: 8px;">
                  <strong style="font-size: 12.5px;">${escapeHtml(this._t("tile.calendar.source_heading", { index: cIdx + 1 }))}</strong>
                  <button type="button" class="btn sm danger" data-cal-del="${idx}" data-cidx="${cIdx}">${escapeHtml(this._t("tile.calendar.btn_remove"))}</button>
                </div>
                <div class="row">
                  <div class="field">
                    <label>${escapeHtml(this._t("tile.calendar.field.entity_id"))}</label>
                    <input list="dl-calendar" data-cal-field="entity_id" data-tidx="${idx}" data-cidx="${cIdx}" value="${escapeHtml(cal.entity_id || "")}" placeholder="${escapeHtml(this._t("tile.calendar.placeholder.entity_id"))}" />
                  </div>
                  <div class="field">
                    <label>${escapeHtml(this._t("tile.calendar.field.label"))}</label>
                    <input data-cal-field="label" data-tidx="${idx}" data-cidx="${cIdx}" value="${escapeHtml(cal.label || "")}" placeholder="${escapeHtml(this._t("tile.calendar.placeholder.label"))}" />
                  </div>
                </div>
                <div class="row">
                  <div class="field">
                    <label>${escapeHtml(this._t("tile.calendar.field.color"))}</label>
                    <div class="color-input-group">
                      <input type="color" class="color-swatch-input" data-cal-color-picker="color_hex" data-tidx="${idx}" data-cidx="${cIdx}" value="${escapeHtml(pickerVal)}" />
                      <input data-cal-field="color_hex" data-tidx="${idx}" data-cidx="${cIdx}" value="${escapeHtml(colorHex)}" placeholder="#3B82F6" />
                    </div>
                  </div>
                  <div class="field">
                    <label>${escapeHtml(this._t("tile.calendar.field.kind"))}</label>
                    <select data-cal-field="kind" data-tidx="${idx}" data-cidx="${cIdx}">
                      ${CALENDAR_KINDS.map(
                        (k) =>
                          `<option value="${k}" ${kind === k ? "selected" : ""}>${escapeHtml(this._t(`tile.calendar.kind.${k}`))}</option>`
                      ).join("")}
                    </select>
                  </div>
                </div>
              </div>
            `;
          })
          .join("")
      : `<p class="hint">${escapeHtml(this._t("tile.calendar.no_sources"))}</p>`;

    const quickWasteHtml = quickWasteSensors.length
      ? `
        <div class="quick-add-box">
          <div class="quick-add-label">${escapeHtml(this._t("tile.calendar.quick_add_waste"))}</div>
          <div class="quick-add-list">
            ${quickWasteSensors
              .map((cand) => {
                const daysBadge = this._formatDaysBadge(cand.days_to);
                const metaTag = daysBadge || cand.state || "";
                return `
                  <button
                    type="button"
                    class="quick-add-btn"
                    data-waste-quick-add="${idx}"
                    data-entity-id="${escapeHtml(cand.entity_id)}"
                    data-label="${escapeHtml(cand.name || "")}"
                    ${wasteSensors.length >= MAX_WASTE_SENSORS ? "disabled" : ""}
                  >
                    <span>+ ${escapeHtml(cand.name || cand.entity_id)}</span>
                    ${metaTag ? `<span class="quick-add-tag">${escapeHtml(metaTag)}</span>` : ""}
                  </button>
                `;
              })
              .join("")}
          </div>
        </div>
      `
      : "";

    const wasteRowsHtml = wasteSensors.length
      ? wasteSensors
          .map((sensor, sIdx) => {
            const colorHex = typeof sensor.color_hex === "string" ? sensor.color_hex : "";
            const pickerVal = HEX_COLOR_PATTERN.test(colorHex) ? colorHex : "#455A64";
            return `
              <div class="preset-row">
                <div class="tile-head" style="margin-bottom: 8px;">
                  <strong style="font-size: 12.5px;">${escapeHtml(this._t("tile.calendar.waste_sensor_heading", { index: sIdx + 1 }))}</strong>
                  <button type="button" class="btn sm danger" data-waste-del="${idx}" data-sidx="${sIdx}">${escapeHtml(this._t("tile.calendar.btn_remove"))}</button>
                </div>
                <div class="row">
                  <div class="field">
                    <label>${escapeHtml(this._t("tile.calendar.field.sensor_entity_id"))}</label>
                    <input list="dl-sensor" data-waste-field="entity_id" data-tidx="${idx}" data-sidx="${sIdx}" value="${escapeHtml(sensor.entity_id || "")}" placeholder="${escapeHtml(this._t("tile.calendar.placeholder.sensor_entity_id"))}" />
                  </div>
                  <div class="field">
                    <label>${escapeHtml(this._t("tile.calendar.field.label"))}</label>
                    <input data-waste-field="label" data-tidx="${idx}" data-sidx="${sIdx}" value="${escapeHtml(sensor.label || "")}" placeholder="${escapeHtml(this._t("tile.calendar.placeholder.waste_label"))}" />
                  </div>
                </div>
                <div class="row">
                  <div class="field">
                    <label>${escapeHtml(this._t("tile.calendar.field.color"))}</label>
                    <div class="color-input-group">
                      <input type="color" class="color-swatch-input" data-waste-color-picker="color_hex" data-tidx="${idx}" data-sidx="${sIdx}" value="${escapeHtml(pickerVal)}" />
                      <input data-waste-field="color_hex" data-tidx="${idx}" data-sidx="${sIdx}" value="${escapeHtml(colorHex)}" placeholder="#455A64" />
                    </div>
                  </div>
                  <div class="field">
                    <label>${escapeHtml(this._t("tile.calendar.field.icon"))}</label>
                    <input data-waste-field="icon" data-tidx="${idx}" data-sidx="${sIdx}" value="${escapeHtml(sensor.icon || "")}" placeholder="${escapeHtml(this._t("tile.calendar.placeholder.icon"))}" />
                  </div>
                </div>
                <div class="field" style="margin-bottom: 0;">
                  <label>${escapeHtml(this._t("tile.calendar.presets_label"))}</label>
                  <div class="bin-preset-row">
                    ${WASTE_BIN_PRESETS.map(
                      (preset) => `
                        <button
                          type="button"
                          class="bin-preset-btn ${colorHex.toUpperCase() === preset.color ? "active" : ""}"
                          data-waste-preset-color="${preset.color}"
                          data-waste-preset-icon="${preset.icon}"
                          data-tidx="${idx}"
                          data-sidx="${sIdx}"
                          title="${escapeHtml(preset.color)}"
                        >
                          <span class="swatch-dot" style="background: ${preset.color};"></span>
                          <span>${escapeHtml(this._t(preset.key))}</span>
                        </button>
                      `
                    ).join("")}
                  </div>
                </div>
              </div>
            `;
          })
          .join("")
      : `<p class="hint">${escapeHtml(this._t("tile.calendar.no_waste_sensors"))}</p>`;

    return `
      <div class="row">
        <div class="field">
          <label>${escapeHtml(this._t("tile.calendar.field.days_ahead"))}</label>
          <input type="number" min="1" max="60" data-tile-field="days_ahead" data-tidx="${idx}" value="${tile.days_ahead ?? 14}" />
        </div>
        <div class="field">
          <label>${escapeHtml(this._t("tile.calendar.field.max_preview_events"))}</label>
          <input type="number" min="1" max="10" data-tile-field="max_preview_events" data-tidx="${idx}" value="${tile.max_preview_events ?? 4}" />
        </div>
        <div class="field" style="flex: 0 0 auto; justify-content: flex-end;">
          <label class="toggle-row" style="margin-top: 16px;">
            <input type="checkbox" data-tile-bool="show_waste_banner" data-tidx="${idx}" ${showWasteBanner ? "checked" : ""} />
            <span>${escapeHtml(this._t("tile.calendar.field.show_waste_banner"))}</span>
          </label>
        </div>
      </div>

      <div class="sub-section">
        <div class="tile-head" style="margin-bottom: 8px;">
          <h3 style="margin: 0;">${escapeHtml(this._t("tile.calendar.sources_heading", { count: calendars.length, max: MAX_CALENDAR_SOURCES }))}</h3>
          <button type="button" class="btn sm" data-cal-add="${idx}" ${calendars.length >= MAX_CALENDAR_SOURCES ? "disabled" : ""}>${escapeHtml(this._t("tile.calendar.btn_add_source"))}</button>
        </div>
        ${quickCalHtml}
        ${calRowsHtml}
      </div>

      <div class="sub-section">
        <div class="tile-head" style="margin-bottom: 8px;">
          <h3 style="margin: 0;">${escapeHtml(this._t("tile.calendar.waste_sensors_heading", { count: wasteSensors.length, max: MAX_WASTE_SENSORS }))}</h3>
          <button type="button" class="btn sm" data-waste-add="${idx}" ${wasteSensors.length >= MAX_WASTE_SENSORS ? "disabled" : ""}>${escapeHtml(this._t("tile.calendar.btn_add_waste_sensor"))}</button>
        </div>
        ${quickWasteHtml}
        ${wasteRowsHtml}
      </div>
    `;
  }

  _renderCalendarPreviewTile(tItem, span, formFactor) {
    const calendars = Array.isArray(tItem.calendars) ? tItem.calendars : [];
    const wasteSensors = Array.isArray(tItem.waste_sensors) ? tItem.waste_sensors : [];
    const daysAhead = Number(tItem.days_ahead) || 14;
    const maxPreview = Math.min(
      formFactor === "compact" ? 2 : 3,
      Math.max(1, Number(tItem.max_preview_events) || 4)
    );
    const showWasteBanner = tItem.show_waste_banner !== false;

    const wastePills = [];
    if (showWasteBanner) {
      for (const sensor of wasteSensors.slice(0, 3)) {
        const stateObj = sensor?.entity_id ? this._hass?.states?.[sensor.entity_id] : null;
        const color = HEX_COLOR_PATTERN.test(sensor?.color_hex || "") ? sensor.color_hex : "#455A64";
        const name = sensor?.label || stateObj?.attributes?.friendly_name || sensor?.entity_id || "";
        const rawDays = stateObj?.attributes?.daysTo ?? stateObj?.attributes?.days;
        const badge = typeof rawDays === "number" ? this._formatDaysBadge(rawDays) : "";
        if (name) {
          wastePills.push({ name, color, badge });
        }
      }
      if (!wastePills.length) {
        for (const cal of calendars.filter((c) => c?.kind === "waste").slice(0, 2)) {
          const color = HEX_COLOR_PATTERN.test(cal?.color_hex || "") ? cal.color_hex : "#F9A825";
          const name = cal?.label || cal?.entity_id || "";
          if (name) {
            wastePills.push({ name, color, badge: "" });
          }
        }
      }
    }

    const previewEvents = [];
    for (const cal of calendars.slice(0, maxPreview)) {
      const stateObj = cal?.entity_id ? this._hass?.states?.[cal.entity_id] : null;
      const color = HEX_COLOR_PATTERN.test(cal?.color_hex || "")
        ? cal.color_hex
        : cal?.kind === "waste"
          ? "#F9A825"
          : "#3B82F6";
      const summary =
        stateObj?.attributes?.message ||
        cal?.label ||
        stateObj?.attributes?.friendly_name ||
        cal?.entity_id ||
        "";
      if (summary) {
        previewEvents.push({ summary, color });
      }
    }

    const meta =
      calendars.length || wasteSensors.length
        ? this._t("tile.calendar.preview_meta", {
            calendars: calendars.length,
            waste: wasteSensors.length,
            days: daysAhead,
          })
        : this._t("tile.calendar.preview_empty");

    return `
      <div class="preview-tile" style="grid-column: span ${span};">
        <div>
          <div class="preview-title">${escapeHtml(tItem.label || tItem.id)}</div>
          <div class="preview-sub">${escapeHtml(meta)}</div>
        </div>
        ${
          wastePills.length
            ? `<div class="preview-cal-waste">${wastePills
                .map(
                  (p) =>
                    `<span class="preview-cal-pill"><span class="swatch-dot" style="background:${escapeHtml(p.color)};"></span><span>${escapeHtml(p.name)}${p.badge ? ` · ${escapeHtml(p.badge)}` : ""}</span></span>`
                )
                .join("")}</div>`
            : ""
        }
        ${
          previewEvents.length
            ? `<div class="preview-cal-events">${previewEvents
                .map(
                  (ev) =>
                    `<div class="preview-cal-event"><span class="preview-cal-bar" style="background:${escapeHtml(ev.color)};"></span><span>${escapeHtml(ev.summary)}</span></div>`
                )
                .join("")}</div>`
            : ""
        }
      </div>
    `;
  }

  _renderLivePreview(profile, page) {
    const lang = this._lang();
    const cols =
      profile.form_factor === "compact"
        ? Math.min(2, page.max_columns || 2)
        : profile.form_factor === "medium"
          ? Math.min(3, page.max_columns || 3)
          : Math.min(4, page.max_columns || 4);

    const tilesHtml = (page.tiles || [])
      .map((tItem) => {
        const span = Math.min(cols, Math.max(1, Number(tItem.column_span ?? tItem.span) || 1));
        if (tItem.type === "calendar") {
          return this._renderCalendarPreviewTile(tItem, span, profile.form_factor);
        }
        const liveState = tItem.entity_id && this._hass?.states?.[tItem.entity_id]?.state;
        const isActive = liveState === "on" || liveState === "playing" || liveState === "heat";
        return `
          <div class="preview-tile ${isActive ? "accent" : ""}" style="grid-column: span ${span};">
            <div class="preview-title">${escapeHtml(tItem.label || tItem.id)}</div>
            <div class="preview-sub">${escapeHtml(getTileTypeLabel(tItem.type, lang))}${liveState ? ` • ${escapeHtml(liveState)}` : ""}</div>
          </div>
        `;
      })
      .join("");

    return `
      <div class="preview-frame ${escapeHtml(profile.form_factor)}">
        <div style="display:flex; justify-content:space-between; font-size:12px; opacity:0.85;">
          <span>● ${escapeHtml(profile.display_name)}</span>
          <span>${escapeHtml(this._t("pages.preview_meta", { cols, count: page.tiles.length }))}</span>
        </div>
        <div class="preview-grid" style="grid-template-columns: repeat(${cols}, minmax(0, 1fr));">
          ${tilesHtml}
        </div>
      </div>
    `;
  }

  _renderIntercomTab() {
    const intercom = this._config.intercom || {
      enabled: true,
      ring_timeout_seconds: 20,
      ice_servers: [],
      peers: [],
    };
    const doorbell = this._config.doorbell || {
      event_name: "kiosk_doorbell_ring",
      auto_dismiss_seconds: 60,
    };
    const peers = intercom.peers || [];
    const iceServers = Array.isArray(intercom.ice_servers) ? intercom.ice_servers : [];

    const iceServerRows = iceServers.length
      ? iceServers
          .map(
            (server, idx) => `
            <div class="preset-row">
              <div class="tile-head" style="margin-bottom: 8px;">
                <strong style="font-size: 12.5px;">${escapeHtml(this._t("intercom.ice.row_heading", { index: idx + 1 }))}</strong>
                <button type="button" class="btn sm danger" data-ice-del="${idx}">${escapeHtml(this._t("intercom.ice.btn_remove"))}</button>
              </div>
              <div class="row">
                <div class="field" style="flex: 2; min-width: 240px;">
                  <label>${escapeHtml(this._t("intercom.ice.field.urls"))}</label>
                  <input data-ice-field="urls" data-ice-idx="${idx}" value="${escapeHtml(
                    (Array.isArray(server.urls) ? server.urls : []).join(", ")
                  )}" placeholder="stun:stun.example.com:3478, turns:turn.example.com:5349" />
                </div>
                <div class="field">
                  <label>${escapeHtml(this._t("intercom.ice.field.username"))}</label>
                  <input data-ice-field="username" data-ice-idx="${idx}" value="${escapeHtml(
                    server.username || ""
                  )}" placeholder="${escapeHtml(this._t("intercom.ice.placeholder.username"))}" />
                </div>
                <div class="field">
                  <label>${escapeHtml(this._t("intercom.ice.field.credential"))}</label>
                  <input type="password" data-ice-field="credential" data-ice-idx="${idx}" value="${escapeHtml(
                    server.credential || ""
                  )}" placeholder="${escapeHtml(this._t("intercom.ice.placeholder.credential"))}" autocomplete="new-password" />
                </div>
              </div>
            </div>
          `
          )
          .join("")
      : `<p class="hint">${escapeHtml(this._t("intercom.ice.empty_hint"))}</p>`;

    return `
      <div class="grid-2">
        <div class="card">
          <div class="tile-head">
            <h2>${escapeHtml(this._t("intercom.heading"))}</h2>
            <button class="btn sm" id="btn-sync-peers">${escapeHtml(this._t("intercom.btn.sync_peers"))}</button>
          </div>
          <div class="row">
            <div class="field">
              <label>${escapeHtml(this._t("intercom.field.ring_timeout"))}</label>
              <input type="number" min="5" max="120" id="intercom-timeout" value="${intercom.ring_timeout_seconds ?? 20}" />
            </div>
            <div class="field">
              <label>${escapeHtml(this._t("intercom.field.global_dnd"))}</label>
              <input list="dl-dnd" id="intercom-global-dnd" value="${escapeHtml(intercom.global_dnd_entity_id || "")}" placeholder="${escapeHtml(this._t("intercom.placeholder.global_dnd"))}" />
            </div>
          </div>
          ${peers
            .map(
              (peer, idx) => `
              <div class="tile-item">
                <div class="row">
                  <div class="field">
                    <label>${escapeHtml(this._t("intercom.peer.device_id"))}</label>
                    <input data-peer-field="device_id" data-pidx="${idx}" value="${escapeHtml(peer.device_id)}" />
                  </div>
                  <div class="field">
                    <label>${escapeHtml(this._t("intercom.peer.display_name"))}</label>
                    <input data-peer-field="display_name" data-pidx="${idx}" value="${escapeHtml(peer.display_name)}" />
                  </div>
                  <div class="field">
                    <label>${escapeHtml(this._t("intercom.peer.allow_broadcast"))}</label>
                    <select data-peer-field="allow_broadcast" data-pidx="${idx}">
                      <option value="true" ${peer.allow_broadcast !== false ? "selected" : ""}>${escapeHtml(this._t("intercom.peer.allow_yes"))}</option>
                      <option value="false" ${peer.allow_broadcast === false ? "selected" : ""}>${escapeHtml(this._t("intercom.peer.allow_no"))}</option>
                    </select>
                  </div>
                </div>
              </div>
            `
            )
            .join("")}
        </div>

        <div class="card">
          <h2>${escapeHtml(this._t("intercom.doorbell.heading"))}</h2>
          <div class="field">
            <label>${escapeHtml(this._t("intercom.doorbell.event_name"))}</label>
            <input id="doorbell-event" value="${escapeHtml(doorbell.event_name || "kiosk_doorbell_ring")}" />
          </div>
          <div class="field">
            <label>${escapeHtml(this._t("intercom.doorbell.default_camera"))}</label>
            <input list="dl-camera" id="doorbell-camera" value="${escapeHtml(doorbell.default_camera_entity_id || "")}" placeholder="camera.front_door" />
          </div>
          <div class="field">
            <label>${escapeHtml(this._t("intercom.doorbell.auto_dismiss"))}</label>
            <input type="number" min="0" id="doorbell-dismiss" value="${doorbell.auto_dismiss_seconds ?? 60}" />
          </div>
          <div class="row" style="margin-top: 14px;">
            <button class="btn primary" id="btn-test-doorbell">${escapeHtml(this._t("intercom.doorbell.btn_test"))}</button>
          </div>
          <div class="sub-section" style="margin-top: 16px;">
            <h3>${escapeHtml(this._t("intercom.alerts.heading"))}</h3>
            <p class="hint" style="margin: 0 0 10px;">
              ${this._t("intercom.alerts.hint_html")}
            </p>
            <button type="button" class="btn" id="btn-test-alert">${escapeHtml(this._t("intercom.alerts.btn_test"))}</button>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="tile-head">
          <h2>${escapeHtml(this._t("intercom.ice.heading", { count: iceServers.length, max: MAX_ICE_SERVERS }))}</h2>
          <button type="button" class="btn sm" id="btn-add-ice-server" ${
            iceServers.length >= MAX_ICE_SERVERS ? "disabled" : ""
          }>${escapeHtml(this._t("intercom.ice.btn_add"))}</button>
        </div>
        <p class="hint" style="margin: 0 0 12px;">
          ${escapeHtml(this._t("intercom.ice.hint"))}
        </p>
        ${iceServerRows}
      </div>
    `;
  }

  _renderThemeTab() {
    const theme = this._config.theme || {};
    const ma = this._config.music_assistant || {
      enabled: true,
      config_entry_id: null,
      default_enqueue: "play",
    };
    const maEntries = this._musicAssistantEntries || [];
    const configuredMaId = ma.config_entry_id || "";
    const knownMaIds = new Set(maEntries.map((e) => e.entry_id));
    const maStatusBadge =
      maEntries.length === 1
        ? `<span class="badge ok">${escapeHtml(this._t("theme.ma.status_one"))}</span>`
        : maEntries.length > 1
          ? `<span class="badge warn">${escapeHtml(this._t("theme.ma.status_many", { count: maEntries.length }))}</span>`
          : `<span class="badge offline">${escapeHtml(this._t("theme.ma.status_none"))}</span>`;

    return `
      <div class="card">
        <div class="tile-head">
          <h2>${escapeHtml(this._t("theme.ma.heading"))}</h2>
          ${maStatusBadge}
        </div>
        <div style="margin-bottom: 14px;">
          <label class="toggle-row">
            <input type="checkbox" id="ma-enabled" ${ma.enabled !== false ? "checked" : ""} />
            <span>${escapeHtml(this._t("theme.ma.enable"))}</span>
          </label>
        </div>
        <div class="row">
          <div class="field">
            <label>${escapeHtml(this._t("theme.ma.field.instance"))}</label>
            <select id="ma-entry-select">
              <option value="" ${!configuredMaId ? "selected" : ""}>${escapeHtml(this._t("theme.ma.option.auto"))}</option>
              ${maEntries
                .map(
                  (entry) =>
                    `<option value="${escapeHtml(entry.entry_id)}" ${configuredMaId === entry.entry_id ? "selected" : ""}>${escapeHtml(entry.title)} (${escapeHtml(entry.entry_id)})</option>`
                )
                .join("")}
              ${
                configuredMaId && !knownMaIds.has(configuredMaId)
                  ? `<option value="${escapeHtml(configuredMaId)}" selected>${escapeHtml(this._t("theme.ma.option.custom", { id: configuredMaId }))}</option>`
                  : ""
              }
            </select>
          </div>
          <div class="field">
            <label>${escapeHtml(this._t("theme.ma.field.entry_id"))}</label>
            <input id="ma-entry-id" value="${escapeHtml(configuredMaId)}" placeholder="${escapeHtml(this._t("theme.ma.placeholder.entry_id"))}" />
          </div>
          <div class="field" style="max-width: 220px;">
            <label>${escapeHtml(this._t("theme.ma.field.default_enqueue"))}</label>
            <select id="ma-default-enqueue">
              ${MUSIC_ENQUEUE_MODES.map(
                (mode) =>
                  `<option value="${mode}" ${(ma.default_enqueue || "play") === mode ? "selected" : ""}>${escapeHtml(this._t(`enqueue_mode.${mode}`))}</option>`
              ).join("")}
            </select>
          </div>
        </div>
        <p class="hint">
          ${this._t("theme.ma.hint_html")}
        </p>
      </div>

      <div class="card">
        <h2>${escapeHtml(this._t("theme.heading"))}</h2>
        <div class="row">
          <div class="field">
            <label>${escapeHtml(this._t("theme.field.mode"))}</label>
            <select id="theme-mode">
              <option value="adaptive" ${theme.mode === "adaptive" ? "selected" : ""}>${escapeHtml(this._t("theme.mode.adaptive"))}</option>
              <option value="day" ${theme.mode === "day" ? "selected" : ""}>${escapeHtml(this._t("theme.mode.day"))}</option>
              <option value="night" ${theme.mode === "night" ? "selected" : ""}>${escapeHtml(this._t("theme.mode.night"))}</option>
            </select>
          </div>
          <div class="field">
            <label>${escapeHtml(this._t("theme.field.accent"))}</label>
            <input id="theme-accent" value="${escapeHtml(theme.accent_seed_hex || "#E9A94B")}" />
          </div>
        </div>
        <div class="row">
          <div class="field">
            <label>${escapeHtml(this._t("theme.field.lux_entity"))}</label>
            <input list="dl-sensor" id="theme-lux" value="${escapeHtml(theme.lux_sensor_entity_id || "")}" />
          </div>
          <div class="field">
            <label>${escapeHtml(this._t("theme.field.theme_entity"))}</label>
            <input list="dl-sensor" id="theme-entity" value="${escapeHtml(theme.theme_entity_id || "")}" />
          </div>
          <div class="field">
            <label>${escapeHtml(this._t("theme.field.brightness_entity"))}</label>
            <input list="dl-sensor" id="theme-bright-entity" value="${escapeHtml(theme.brightness_entity_id || "")}" />
          </div>
        </div>
        <div class="row">
          <div class="field">
            <label>${escapeHtml(this._t("theme.field.day_start_hour"))}</label>
            <input type="number" min="0" max="23" id="theme-day-hour" value="${theme.day_start_hour ?? 7}" />
          </div>
          <div class="field">
            <label>${escapeHtml(this._t("theme.field.night_start_hour"))}</label>
            <input type="number" min="0" max="23" id="theme-night-hour" value="${theme.night_start_hour ?? 21}" />
          </div>
          <div class="field">
            <label>${escapeHtml(this._t("theme.field.day_brightness"))}</label>
            <input type="number" min="5" max="100" id="theme-day-bright" value="${theme.day_brightness_percent ?? 85}" />
          </div>
          <div class="field">
            <label>${escapeHtml(this._t("theme.field.night_brightness"))}</label>
            <input type="number" min="5" max="100" id="theme-night-bright" value="${theme.night_brightness_percent ?? 15}" />
          </div>
        </div>
      </div>
    `;
  }

  _renderRawTab() {
    return `
      <div class="card">
        <div class="tile-head">
          <h2>${escapeHtml(this._t("raw.heading"))}</h2>
          <div class="row">
            <button class="btn sm" id="btn-format-json">${escapeHtml(this._t("raw.btn.format_validate"))}</button>
            <button class="btn sm danger" id="btn-reset-defaults">${escapeHtml(this._t("raw.btn.reset_defaults"))}</button>
          </div>
        </div>
        <textarea class="json-editor" id="raw-json-area">${escapeHtml(this._rawJsonDraft)}</textarea>
      </div>
    `;
  }

  _bindEvents() {
    const r = this.shadowRoot;
    if (!r) return;

    r.querySelectorAll("[data-lang-pref]").forEach((btn) =>
      btn.addEventListener("click", () => {
        this._setLanguagePreference(btn.dataset.langPref);
      })
    );

    r.querySelectorAll("[data-tab]").forEach((btn) =>
      btn.addEventListener("click", () => {
        this._activeTab = btn.dataset.tab;
        this._render();
      })
    );

    r.getElementById("btn-refresh")?.addEventListener("click", () => this._loadFromBackend());
    r.getElementById("btn-push")?.addEventListener("click", () => this._pushReload());
    r.getElementById("btn-export")?.addEventListener("click", () => this._exportJson());
    r.getElementById("btn-save")?.addEventListener("click", () => this._saveConfig());

    // Profiles tab events
    r.getElementById("select-default-profile")?.addEventListener("change", (e) => {
      this._config.default_profile = e.target.value;
      this._markDirty();
    });
    r.getElementById("btn-add-profile")?.addEventListener("click", () => {
      const lang = this._lang();
      const idx = (this._config.profiles || []).length + 1;
      this._config.profiles.push({
        device_id: `panel-${idx}`,
        display_name: this._t("profiles.new_name", { index: idx }),
        form_factor: "medium",
        idle_timeout_seconds: 90,
        idle_strategy: "backlight_zero",
        cleaning_mode_seconds: 30,
        default_page_id: "main",
        pages: [
          {
            id: "main",
            title: this._t("profiles.new_page_title"),
            icon: "home",
            max_columns: 3,
            tiles: [createDefaultTile("weather_clock", 1, lang)],
          },
        ],
      });
      this._markDirty();
    });
    r.querySelectorAll("[data-action='edit-pages']").forEach((b) =>
      b.addEventListener("click", () => {
        this._selectedProfileIdx = Number(b.dataset.idx);
        this._selectedPageIdx = 0;
        this._activeTab = "pages";
        this._render();
      })
    );
    r.querySelectorAll("[data-action='push-one']").forEach((b) =>
      b.addEventListener("click", () => this._pushReload(b.dataset.device))
    );
    r.querySelectorAll("[data-action='del-profile']").forEach((b) =>
      b.addEventListener("click", () => {
        this._config.profiles.splice(Number(b.dataset.idx), 1);
        this._markDirty();
      })
    );
    r.querySelectorAll("[data-prof-field]").forEach((el) =>
      el.addEventListener("change", () => {
        const p = this._config.profiles[Number(el.dataset.idx)];
        const f = el.dataset.profField;
        p[f] = f.endsWith("_seconds") ? Number(el.value) : el.value.trim();
        this._markDirty();
      })
    );

    // Pages & tiles builder events
    r.getElementById("builder-profile-select")?.addEventListener("change", (e) => {
      this._selectedProfileIdx = Number(e.target.value);
      this._selectedPageIdx = 0;
      this._render();
    });
    r.getElementById("builder-page-select")?.addEventListener("change", (e) => {
      this._selectedPageIdx = Number(e.target.value);
      this._render();
    });
    r.getElementById("builder-page-cols")?.addEventListener("change", (e) => {
      const page = this._selectedPage();
      if (page) {
        page.max_columns = Number(e.target.value);
        this._markDirty();
      }
    });
    r.getElementById("btn-add-page")?.addEventListener("click", () => {
      const profile = this._selectedProfile();
      if (!profile) return;
      const lang = this._lang();
      const n = profile.pages.length + 1;
      profile.pages.push({
        id: `page_${n}`,
        title: this._t("pages.new_page_title", { index: n }),
        icon: "dashboard",
        max_columns: profile.form_factor === "compact" ? 2 : 4,
        tiles: [createDefaultTile("light", n, lang)],
      });
      this._selectedPageIdx = profile.pages.length - 1;
      this._markDirty();
    });
    r.getElementById("btn-del-page")?.addEventListener("click", () => {
      const profile = this._selectedProfile();
      if (!profile || profile.pages.length <= 1) return;
      profile.pages.splice(this._selectedPageIdx, 1);
      this._selectedPageIdx = 0;
      this._markDirty();
    });
    r.getElementById("btn-add-tile")?.addEventListener("click", () => {
      const page = this._selectedPage();
      const type = r.getElementById("select-new-tile-type")?.value || "light";
      if (!page) return;
      page.tiles.push(createDefaultTile(type, page.tiles.length + 1, this._lang()));
      this._markDirty();
    });
    r.querySelectorAll("[data-tile-del]").forEach((b) =>
      b.addEventListener("click", () => {
        const page = this._selectedPage();
        if (!page || page.tiles.length <= 1) return;
        page.tiles.splice(Number(b.dataset.tileDel), 1);
        this._markDirty();
      })
    );
    r.querySelectorAll("[data-tile-move]").forEach((b) =>
      b.addEventListener("click", () => {
        const page = this._selectedPage();
        const i = Number(b.dataset.tidx);
        const target = b.dataset.tileMove === "up" ? i - 1 : i + 1;
        if (!page || target < 0 || target >= page.tiles.length) return;
        [page.tiles[i], page.tiles[target]] = [page.tiles[target], page.tiles[i]];
        this._markDirty();
      })
    );
    r.querySelectorAll("[data-tile-field]").forEach((el) =>
      el.addEventListener("change", () => {
        const page = this._selectedPage();
        if (!page) return;
        const tile = page.tiles[Number(el.dataset.tidx)];
        const f = el.dataset.tileField;
        const numeric =
          f === "column_span" ||
          f === "span" ||
          f === "snapshot_interval_seconds" ||
          f === "days_ahead" ||
          f === "max_preview_events";
        const val = numeric ? Number(el.value) : el.value.trim();
        if (f === "column_span") {
          delete tile.span;
        }
        if (!numeric && val === "" && (f.endsWith("_entity_id") || f === "target_device_id")) {
          delete tile[f];
        } else {
          tile[f] = val;
        }
        this._markDirty();
      })
    );
    r.querySelectorAll("[data-tile-bool]").forEach((el) =>
      el.addEventListener("change", () => {
        const page = this._selectedPage();
        if (!page) return;
        const tile = page.tiles[Number(el.dataset.tidx)];
        tile[el.dataset.tileBool] = Boolean(el.checked);
        this._markDirty();
      })
    );
    const addGroupMember = (tidx) => {
      const page = this._selectedPage();
      if (!page) return;
      const tile = page.tiles[tidx];
      const input = r.querySelector(`[data-media-gm-input="${tidx}"]`);
      const entityId = input?.value?.trim() || "";
      if (!entityId) return;
      tile.group_members = Array.isArray(tile.group_members) ? tile.group_members : [];
      if (!tile.group_members.includes(entityId)) {
        tile.group_members.push(entityId);
      }
      if (input) input.value = "";
      this._markDirty();
    };
    r.querySelectorAll("[data-media-gm-add]").forEach((btn) =>
      btn.addEventListener("click", () => addGroupMember(Number(btn.dataset.mediaGmAdd)))
    );
    r.querySelectorAll("[data-media-gm-input]").forEach((input) =>
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          addGroupMember(Number(input.dataset.mediaGmInput));
        }
      })
    );
    r.querySelectorAll("[data-media-gm-remove]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const page = this._selectedPage();
        if (!page) return;
        const tile = page.tiles[Number(btn.dataset.mediaGmRemove)];
        if (!Array.isArray(tile.group_members)) return;
        tile.group_members.splice(Number(btn.dataset.gmIdx), 1);
        this._markDirty();
      })
    );
    r.querySelectorAll("[data-media-preset-add]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const page = this._selectedPage();
        if (!page) return;
        const tile = page.tiles[Number(btn.dataset.mediaPresetAdd)];
        tile.quick_presets = Array.isArray(tile.quick_presets) ? tile.quick_presets : [];
        if (tile.quick_presets.length >= MAX_QUICK_PRESETS) return;
        tile.quick_presets.push({
          label: this._t("tile.media.preset_default_label", {
            index: tile.quick_presets.length + 1,
          }),
          media_id: "",
          media_type: "playlist",
          enqueue: "play",
          radio_mode: false,
        });
        this._markDirty();
      })
    );
    r.querySelectorAll("[data-media-preset-del]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const page = this._selectedPage();
        if (!page) return;
        const tile = page.tiles[Number(btn.dataset.mediaPresetDel)];
        if (!Array.isArray(tile.quick_presets)) return;
        tile.quick_presets.splice(Number(btn.dataset.pidx), 1);
        this._markDirty();
      })
    );
    r.querySelectorAll("[data-preset-field]").forEach((el) =>
      el.addEventListener("change", () => {
        const page = this._selectedPage();
        if (!page) return;
        const tile = page.tiles[Number(el.dataset.tidx)];
        const preset = tile?.quick_presets?.[Number(el.dataset.pidx)];
        if (!preset) return;
        const f = el.dataset.presetField;
        const val = el.value.trim();
        if (val === "" && (f === "media_type" || f === "enqueue" || f === "icon")) {
          delete preset[f];
        } else {
          preset[f] = val;
        }
        this._markDirty();
      })
    );
    r.querySelectorAll("[data-preset-bool]").forEach((el) =>
      el.addEventListener("change", () => {
        const page = this._selectedPage();
        if (!page) return;
        const tile = page.tiles[Number(el.dataset.tidx)];
        const preset = tile?.quick_presets?.[Number(el.dataset.pidx)];
        if (!preset) return;
        preset[el.dataset.presetBool] = Boolean(el.checked);
        this._markDirty();
      })
    );

    // Calendar & Waste tile events
    r.querySelectorAll("[data-cal-add]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const page = this._selectedPage();
        if (!page) return;
        const tile = page.tiles[Number(btn.dataset.calAdd)];
        tile.calendars = Array.isArray(tile.calendars) ? tile.calendars : [];
        if (tile.calendars.length >= MAX_CALENDAR_SOURCES) return;
        tile.calendars.push({
          entity_id: "",
          label: null,
          color_hex: "#3B82F6",
          kind: "standard",
        });
        this._markDirty();
      })
    );
    r.querySelectorAll("[data-cal-quick-add]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const page = this._selectedPage();
        if (!page) return;
        const tile = page.tiles[Number(btn.dataset.calQuickAdd)];
        tile.calendars = Array.isArray(tile.calendars) ? tile.calendars : [];
        if (tile.calendars.length >= MAX_CALENDAR_SOURCES) return;
        const entityId = btn.dataset.entityId || "";
        if (!entityId || tile.calendars.some((c) => c?.entity_id === entityId)) return;
        const isWaste = btn.dataset.isWaste === "true";
        const label = (btn.dataset.label || "").trim() || null;
        const preset = isWaste ? this._guessWasteBinPreset(`${entityId} ${label || ""}`) : null;
        tile.calendars.push({
          entity_id: entityId,
          label,
          color_hex: preset ? preset.color : "#3B82F6",
          kind: isWaste ? "waste" : "standard",
        });
        this._markDirty();
      })
    );
    r.querySelectorAll("[data-cal-del]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const page = this._selectedPage();
        if (!page) return;
        const tile = page.tiles[Number(btn.dataset.calDel)];
        if (!Array.isArray(tile.calendars)) return;
        tile.calendars.splice(Number(btn.dataset.cidx), 1);
        this._markDirty();
      })
    );
    r.querySelectorAll("[data-cal-field]").forEach((el) =>
      el.addEventListener("change", () => {
        const page = this._selectedPage();
        if (!page) return;
        const tile = page.tiles[Number(el.dataset.tidx)];
        const cal = tile?.calendars?.[Number(el.dataset.cidx)];
        if (!cal) return;
        const f = el.dataset.calField;
        const val = el.value.trim();
        if (val === "" && (f === "label" || f === "color_hex")) {
          cal[f] = null;
        } else {
          cal[f] = val;
        }
        this._markDirty();
      })
    );
    r.querySelectorAll("[data-cal-color-picker]").forEach((el) =>
      el.addEventListener("change", () => {
        const page = this._selectedPage();
        if (!page) return;
        const tile = page.tiles[Number(el.dataset.tidx)];
        const cal = tile?.calendars?.[Number(el.dataset.cidx)];
        if (!cal) return;
        cal.color_hex = el.value.toUpperCase();
        this._markDirty();
      })
    );

    r.querySelectorAll("[data-waste-add]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const page = this._selectedPage();
        if (!page) return;
        const tile = page.tiles[Number(btn.dataset.wasteAdd)];
        tile.waste_sensors = Array.isArray(tile.waste_sensors) ? tile.waste_sensors : [];
        if (tile.waste_sensors.length >= MAX_WASTE_SENSORS) return;
        tile.waste_sensors.push({
          entity_id: "",
          label: null,
          color_hex: "#455A64",
          icon: "delete",
        });
        this._markDirty();
      })
    );
    r.querySelectorAll("[data-waste-quick-add]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const page = this._selectedPage();
        if (!page) return;
        const tile = page.tiles[Number(btn.dataset.wasteQuickAdd)];
        tile.waste_sensors = Array.isArray(tile.waste_sensors) ? tile.waste_sensors : [];
        if (tile.waste_sensors.length >= MAX_WASTE_SENSORS) return;
        const entityId = btn.dataset.entityId || "";
        if (!entityId || tile.waste_sensors.some((s) => s?.entity_id === entityId)) return;
        const label = (btn.dataset.label || "").trim() || null;
        const preset = this._guessWasteBinPreset(`${entityId} ${label || ""}`);
        tile.waste_sensors.push({
          entity_id: entityId,
          label,
          color_hex: preset.color,
          icon: preset.icon,
        });
        this._markDirty();
      })
    );
    r.querySelectorAll("[data-waste-del]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const page = this._selectedPage();
        if (!page) return;
        const tile = page.tiles[Number(btn.dataset.wasteDel)];
        if (!Array.isArray(tile.waste_sensors)) return;
        tile.waste_sensors.splice(Number(btn.dataset.sidx), 1);
        this._markDirty();
      })
    );
    r.querySelectorAll("[data-waste-field]").forEach((el) =>
      el.addEventListener("change", () => {
        const page = this._selectedPage();
        if (!page) return;
        const tile = page.tiles[Number(el.dataset.tidx)];
        const sensor = tile?.waste_sensors?.[Number(el.dataset.sidx)];
        if (!sensor) return;
        const f = el.dataset.wasteField;
        const val = el.value.trim();
        if (val === "" && (f === "label" || f === "color_hex" || f === "icon")) {
          sensor[f] = null;
        } else {
          sensor[f] = val;
        }
        this._markDirty();
      })
    );
    r.querySelectorAll("[data-waste-color-picker]").forEach((el) =>
      el.addEventListener("change", () => {
        const page = this._selectedPage();
        if (!page) return;
        const tile = page.tiles[Number(el.dataset.tidx)];
        const sensor = tile?.waste_sensors?.[Number(el.dataset.sidx)];
        if (!sensor) return;
        sensor.color_hex = el.value.toUpperCase();
        this._markDirty();
      })
    );
    r.querySelectorAll("[data-waste-preset-color]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const page = this._selectedPage();
        if (!page) return;
        const tile = page.tiles[Number(btn.dataset.tidx)];
        const sensor = tile?.waste_sensors?.[Number(btn.dataset.sidx)];
        if (!sensor) return;
        sensor.color_hex = btn.dataset.wastePresetColor;
        if (!sensor.icon && btn.dataset.wastePresetIcon) {
          sensor.icon = btn.dataset.wastePresetIcon;
        }
        this._markDirty();
      })
    );

    // Intercom & Doorbell events
    r.getElementById("btn-sync-peers")?.addEventListener("click", () => this._syncPeersFromProfiles());
    r.getElementById("intercom-timeout")?.addEventListener("change", (e) => {
      const intercom = this._ensureIntercomConfig();
      intercom.ring_timeout_seconds = Number(e.target.value);
      this._markDirty();
    });
    r.getElementById("intercom-global-dnd")?.addEventListener("change", (e) => {
      const intercom = this._ensureIntercomConfig();
      intercom.global_dnd_entity_id = e.target.value.trim() || null;
      this._markDirty();
    });
    r.querySelectorAll("[data-peer-field]").forEach((el) =>
      el.addEventListener("change", () => {
        const intercom = this._ensureIntercomConfig();
        const peer = intercom.peers[Number(el.dataset.pidx)];
        const f = el.dataset.peerField;
        peer[f] = f === "allow_broadcast" ? el.value === "true" : el.value.trim();
        this._markDirty();
      })
    );
    r.getElementById("btn-add-ice-server")?.addEventListener("click", () => {
      const intercom = this._ensureIntercomConfig();
      if (intercom.ice_servers.length >= MAX_ICE_SERVERS) return;
      intercom.ice_servers.push({
        urls: [""],
        username: null,
        credential: null,
      });
      this._markDirty();
    });
    r.querySelectorAll("[data-ice-del]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const intercom = this._ensureIntercomConfig();
        intercom.ice_servers.splice(Number(btn.dataset.iceDel), 1);
        this._markDirty();
      })
    );
    r.querySelectorAll("[data-ice-field]").forEach((el) =>
      el.addEventListener("change", () => {
        const intercom = this._ensureIntercomConfig();
        const server = intercom.ice_servers[Number(el.dataset.iceIdx)];
        if (!server) return;
        const f = el.dataset.iceField;
        if (f === "urls") {
          server.urls = el.value
            .split(",")
            .map((u) => u.trim())
            .filter(Boolean);
        } else if (f === "username") {
          server.username = el.value.trim() || null;
        } else if (f === "credential") {
          server.credential = el.value.trim() ? el.value : null;
        }
        this._markDirty();
      })
    );
    r.getElementById("doorbell-event")?.addEventListener("change", (e) => {
      this._config.doorbell.event_name = e.target.value.trim();
      this._markDirty();
    });
    r.getElementById("doorbell-camera")?.addEventListener("change", (e) => {
      this._config.doorbell.default_camera_entity_id = e.target.value.trim() || null;
      this._markDirty();
    });
    r.getElementById("doorbell-dismiss")?.addEventListener("change", (e) => {
      this._config.doorbell.auto_dismiss_seconds = Number(e.target.value);
      this._markDirty();
    });
    r.getElementById("btn-test-doorbell")?.addEventListener("click", () => this._testDoorbell());
    r.getElementById("btn-test-alert")?.addEventListener("click", () => this._testCompanionAlert());

    // Music Assistant Global Settings events
    r.getElementById("ma-enabled")?.addEventListener("change", (e) => {
      const ma = this._ensureMusicAssistantConfig();
      ma.enabled = Boolean(e.target.checked);
      this._markDirty();
    });
    r.getElementById("ma-entry-select")?.addEventListener("change", (e) => {
      const ma = this._ensureMusicAssistantConfig();
      ma.config_entry_id = e.target.value.trim() || null;
      this._markDirty();
    });
    r.getElementById("ma-entry-id")?.addEventListener("change", (e) => {
      const ma = this._ensureMusicAssistantConfig();
      ma.config_entry_id = e.target.value.trim() || null;
      this._markDirty();
    });
    r.getElementById("ma-default-enqueue")?.addEventListener("change", (e) => {
      const ma = this._ensureMusicAssistantConfig();
      ma.default_enqueue = e.target.value;
      this._markDirty();
    });

    // Theme events
    const bindTheme = (id, key, isNum = false) => {
      r.getElementById(id)?.addEventListener("change", (e) => {
        this._config.theme = this._config.theme || {};
        this._config.theme[key] = isNum ? Number(e.target.value) : e.target.value.trim() || null;
        this._markDirty();
      });
    };
    bindTheme("theme-mode", "mode");
    bindTheme("theme-accent", "accent_seed_hex");
    bindTheme("theme-lux", "lux_sensor_entity_id");
    bindTheme("theme-entity", "theme_entity_id");
    bindTheme("theme-bright-entity", "brightness_entity_id");
    bindTheme("theme-day-hour", "day_start_hour", true);
    bindTheme("theme-night-hour", "night_start_hour", true);
    bindTheme("theme-day-bright", "day_brightness_percent", true);
    bindTheme("theme-night-bright", "night_brightness_percent", true);

    // Raw JSON events
    r.getElementById("raw-json-area")?.addEventListener("input", (e) => {
      this._rawJsonDraft = e.target.value;
      this._dirty = true;
    });
    r.getElementById("btn-format-json")?.addEventListener("click", () => {
      try {
        this._config = JSON.parse(this._rawJsonDraft);
        this._markDirty();
        this._showToast(this._t("toast.json_parsed"));
      } catch (err) {
        this._showToast(
          this._t("toast.json_syntax_error", { error: err.message }),
          true
        );
      }
    });
    r.getElementById("btn-reset-defaults")?.addEventListener("click", () => this._resetDefaults());
  }
}

if (!customElements.get("schwirl-config-panel")) {
  customElements.define("schwirl-config-panel", SchwirlConfigPanel);
}
