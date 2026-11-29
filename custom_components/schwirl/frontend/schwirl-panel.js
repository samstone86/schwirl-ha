import {
  TILE_TYPE_LABELS,
  createDefaultTile,
  escapeHtml,
  renderEntityDatalist,
} from "./entity-helpers.js";

const TABS = [
  { id: "profiles", label: "Panels & Profiles" },
  { id: "pages", label: "Pages & Tile Builder" },
  { id: "intercom", label: "Intercom & Doorbell" },
  { id: "theme", label: "Adaptive Theme" },
  { id: "raw", label: "Raw JSON" },
];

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
    this._panel = null;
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
    this._validation = { is_valid: true, errors: [], warnings: [] };
    this._presence = {};
    this._toast = null;
    this._dirty = false;
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (first && hass) {
      this._loadFromBackend();
    }
  }

  set panel(panel) {
    this._panel = panel;
    if (this._hass && !this._loaded && !this._loading) {
      this._loadFromBackend();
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
      this._config = result.config;
      this._rawJsonDraft = JSON.stringify(this._config, null, 2);
      this._etag = result.etag || "";
      this._apiPath = result.api_config_path || "/api/schwirl/config";
      this._validation = result.validation || { is_valid: true, errors: [], warnings: [] };
      this._presence = result.presence || {};
      this._dirty = false;
      this._loaded = true;
    } catch (err) {
      this._showToast(`Failed to load Schwirl config: ${err?.message || err}`, true);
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
      this._validation = {
        is_valid: false,
        errors: [String(err?.message || err)],
        warnings: [],
      };
    }
  }

  async _saveConfig() {
    if (!this._hass || !this._config || this._saving) return;
    if (this._activeTab === "raw") {
      try {
        this._config = JSON.parse(this._rawJsonDraft);
      } catch (parseErr) {
        this._showToast(`Invalid JSON syntax: ${parseErr.message}`, true);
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
        this._showToast("Validation failed — fix errors before saving.", true);
      } else {
        this._config = res.config;
        this._rawJsonDraft = JSON.stringify(this._config, null, 2);
        this._etag = res.etag || this._etag;
        this._dirty = false;
        this._showToast("Saved & pushed live reload to all Schwirl panels.");
      }
    } catch (err) {
      this._showToast(`Save failed: ${err?.message || err}`, true);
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
          ? `Reload pushed to panel '${deviceId}'.`
          : "Reload pushed to all Schwirl panels."
      );
    } catch (err) {
      this._showToast(`Reload push failed: ${err?.message || err}`, true);
    }
  }

  async _testDoorbell() {
    if (!this._hass) return;
    try {
      const cam = this._config?.doorbell?.default_camera_entity_id || undefined;
      const msg = { type: "schwirl/test/doorbell" };
      if (cam) msg.camera_entity_id = cam;
      await this._hass.callWS(msg);
      this._showToast("Doorbell test event fired to all Schwirl panels.");
    } catch (err) {
      this._showToast(`Doorbell test failed: ${err?.message || err}`, true);
    }
  }

  async _resetDefaults() {
    if (!this._hass) return;
    if (!window.confirm("Reset Schwirl configuration to built-in starter defaults?")) return;
    try {
      const res = await this._hass.callWS({ type: "schwirl/config/reset" });
      this._config = res.config;
      this._rawJsonDraft = JSON.stringify(this._config, null, 2);
      this._etag = res.etag || "";
      this._validation = res.validation || { is_valid: true, errors: [], warnings: [] };
      this._selectedProfileIdx = 0;
      this._selectedPageIdx = 0;
      this._dirty = false;
      this._showToast("Reset to default Schwirl configuration.");
      this._render();
    } catch (err) {
      this._showToast(`Reset failed: ${err?.message || err}`, true);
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

  _syncPeersFromProfiles() {
    if (!this._config) return;
    const existingById = new Map(
      (this._config.intercom?.peers || []).map((p) => [p.device_id, p])
    );
    this._config.intercom = this._config.intercom || {
      enabled: true,
      signal_event_name: "kiosk_intercom_signal",
      ring_timeout_seconds: 20,
      broadcast_chime_enabled: true,
      peers: [],
    };
    this._config.intercom.peers = (this._config.profiles || []).map((prof) => {
      const prev = existingById.get(prof.device_id);
      return {
        device_id: prof.device_id,
        display_name: prev?.display_name || prof.display_name || prof.device_id,
        room: prev?.room || prof.display_name || prof.device_id,
        dnd_entity_id: prev?.dnd_entity_id ?? prof.dnd_entity_id ?? null,
        allow_broadcast: prev?.allow_broadcast ?? prof.form_factor !== "compact",
      };
    });
    this._showToast("Synced intercom peers from configured profiles.");
    this._markDirty();
  }

  _render() {
    const root = this.shadowRoot;
    if (!root) return;

    const val = this._validation || { is_valid: true, errors: [], warnings: [] };
    const statusBadge = !val.is_valid
      ? `<span class="badge error">${val.errors.length} Error(s)</span>`
      : val.warnings?.length
        ? `<span class="badge warn">${val.warnings.length} Warning(s)</span>`
        : `<span class="badge ok">Valid Schema</span>`;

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
          font-weight: 800; font-size: 20px;
        }
        .brand h1 { margin: 0; font-size: 20px; font-weight: 700; }
        .brand p { margin: 2px 0 0; font-size: 13px; color: var(--secondary-text-color, #9aa4b2); }
        .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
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
      </style>

      ${renderEntityDatalist("dl-all", this._hass, null)}
      ${renderEntityDatalist("dl-light", this._hass, ["light"])}
      ${renderEntityDatalist("dl-climate", this._hass, ["climate"])}
      ${renderEntityDatalist("dl-switch", this._hass, ["switch", "input_boolean"])}
      ${renderEntityDatalist("dl-scene", this._hass, ["scene", "script"])}
      ${renderEntityDatalist("dl-media", this._hass, ["media_player"])}
      ${renderEntityDatalist("dl-camera", this._hass, ["camera"])}
      ${renderEntityDatalist("dl-weather", this._hass, ["weather"])}
      ${renderEntityDatalist("dl-sensor", this._hass, ["sensor"])}
      ${renderEntityDatalist("dl-dnd", this._hass, ["input_boolean"])}

      <div class="shell">
        <div class="topbar">
          <div class="brand">
            <div class="brand-mark">S</div>
            <div>
              <h1>Schwirl Wall Panel Configurator</h1>
              <p>Endpoint: <code>${escapeHtml(this._apiPath)}</code> (Bearer Auth) • ETag <code>${escapeHtml(this._etag || "—")}</code></p>
            </div>
          </div>
          <div class="actions">
            ${statusBadge}
            ${this._dirty ? `<span class="badge warn">Unsaved Changes</span>` : ""}
            <button class="btn" id="btn-refresh">Refresh</button>
            <button class="btn" id="btn-push">Push Reload</button>
            <button class="btn" id="btn-export">Export JSON</button>
            <button class="btn primary" id="btn-save" ${this._saving ? "disabled" : ""}>
              ${this._saving ? "Saving…" : "Save & Push"}
            </button>
          </div>
        </div>

        ${this._renderValidationBanners()}

        <div class="tabs">
          ${TABS.map(
            (t) =>
              `<button class="tab ${this._activeTab === t.id ? "active" : ""}" data-tab="${t.id}">${t.label}</button>`
          ).join("")}
        </div>

        ${this._loading || !this._config ? `<div class="card">Loading Schwirl configuration…</div>` : this._renderActiveTab()}
      </div>

      ${this._toast ? `<div class="toast ${this._toast.isError ? "error" : ""}">${escapeHtml(this._toast.message)}</div>` : ""}
    `;

    this._bindEvents();
  }

  _renderValidationBanners() {
    const val = this._validation;
    if (!val) return "";
    let html = "";
    if (val.errors?.length) {
      html += `<div class="alert error"><strong>Validation Errors:</strong><ul>${val.errors
        .map((e) => `<li>${escapeHtml(e)}</li>`)
        .join("")}</ul></div>`;
    }
    if (val.warnings?.length) {
      html += `<div class="alert warn"><strong>Warnings:</strong><ul>${val.warnings
        .map((w) => `<li>${escapeHtml(w)}</li>`)
        .join("")}</ul></div>`;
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
                  ${pres.is_online ? "Online" : "Offline"}
                </span>
              </div>
              <div class="row">
                <button class="btn sm" data-action="edit-pages" data-idx="${idx}">Edit Pages</button>
                <button class="btn sm" data-action="push-one" data-device="${escapeHtml(p.device_id)}">Push Reload</button>
                <button class="btn sm danger" data-action="del-profile" data-idx="${idx}" ${profiles.length <= 1 ? "disabled" : ""}>Delete</button>
              </div>
            </div>
            <div class="row">
              <div class="field">
                <label>device_id (Android Onboarding)</label>
                <input data-prof-field="device_id" data-idx="${idx}" value="${escapeHtml(p.device_id)}" />
              </div>
              <div class="field">
                <label>Display Name</label>
                <input data-prof-field="display_name" data-idx="${idx}" value="${escapeHtml(p.display_name)}" />
              </div>
            </div>
            <div class="row">
              <div class="field">
                <label>Form Factor</label>
                <select data-prof-field="form_factor" data-idx="${idx}">
                  <option value="compact" ${p.form_factor === "compact" ? "selected" : ""}>Compact (4–6")</option>
                  <option value="medium" ${p.form_factor === "medium" ? "selected" : ""}>Medium (7–8")</option>
                  <option value="expanded" ${p.form_factor === "expanded" ? "selected" : ""}>Expanded (10–13")</option>
                </select>
              </div>
              <div class="field">
                <label>Idle Strategy</label>
                <select data-prof-field="idle_strategy" data-idx="${idx}">
                  <option value="backlight_zero" ${p.idle_strategy === "backlight_zero" ? "selected" : ""}>Backlight Zero (safe Touch-Wake)</option>
                  <option value="screen_off" ${p.idle_strategy === "screen_off" ? "selected" : ""}>Hardware Screen Off</option>
                </select>
              </div>
              <div class="field">
                <label>Idle Timeout (s)</label>
                <input type="number" min="10" data-prof-field="idle_timeout_seconds" data-idx="${idx}" value="${p.idle_timeout_seconds ?? 120}" />
              </div>
            </div>
            <p style="margin:6px 0 0; font-size:12px; color: var(--secondary-text-color, #9aa4b2);">
              Android Setup: Config Path <code>${escapeHtml(this._apiPath)}</code> • Device ID <code>${escapeHtml(p.device_id)}</code>
              ${pres.last_seen ? ` • Last seen: ${escapeHtml(pres.last_seen)}` : ""}
            </p>
          </div>
        `;
      })
      .join("");

    return `
      <div class="row" style="justify-content: space-between; margin-bottom: 14px;">
        <div class="field" style="max-width: 300px; margin: 0;">
          <label>Default Fallback Profile</label>
          <select id="select-default-profile">
            ${profiles
              .map(
                (p) =>
                  `<option value="${escapeHtml(p.device_id)}" ${this._config.default_profile === p.device_id ? "selected" : ""}>${escapeHtml(p.display_name)} (${escapeHtml(p.device_id)})</option>`
              )
              .join("")}
          </select>
        </div>
        <button class="btn primary" id="btn-add-profile">+ Add Wall Panel Profile</button>
      </div>
      <div class="grid-2">${cards}</div>
    `;
  }

  _renderPagesTab() {
    const profiles = this._config.profiles || [];
    const profile = this._selectedProfile();
    const page = this._selectedPage();
    if (!profile || !page) return `<div class="card">No profiles configured.</div>`;

    const tileCards = (page.tiles || [])
      .map((tile, tIdx) => this._renderTileEditor(tile, tIdx, page.tiles.length))
      .join("");

    return `
      <div class="card">
        <div class="row">
          <div class="field">
            <label>Panel Profile</label>
            <select id="builder-profile-select">
              ${profiles
                .map(
                  (p, i) =>
                    `<option value="${i}" ${i === this._selectedProfileIdx ? "selected" : ""}>${escapeHtml(p.display_name)} (${escapeHtml(p.form_factor)})</option>`
                )
                .join("")}
            </select>
          </div>
          <div class="field">
            <label>Page</label>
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
            <label>Max Columns</label>
            <input type="number" min="1" max="4" id="builder-page-cols" value="${page.max_columns ?? 4}" />
          </div>
          <button class="btn sm" id="btn-add-page">+ Add Page</button>
          <button class="btn sm danger" id="btn-del-page" ${(profile.pages || []).length <= 1 ? "disabled" : ""}>Delete Page</button>
        </div>
      </div>

      <div class="builder-layout">
        <div>
          <div class="card">
            <div class="tile-head">
              <h2>Tiles on "${escapeHtml(page.title)}" (${page.tiles.length})</h2>
              <div class="row">
                <select id="select-new-tile-type" style="padding:7px 10px; border-radius:10px; background:var(--primary-background-color,#111417); color:var(--primary-text-color,#fff); border:1px solid var(--divider-color,rgba(255,255,255,0.16));">
                  ${Object.entries(TILE_TYPE_LABELS)
                    .map(([k, v]) => `<option value="${k}">${v}</option>`)
                    .join("")}
                </select>
                <button class="btn primary sm" id="btn-add-tile">+ Add Tile</button>
              </div>
            </div>
            ${tileCards}
          </div>
        </div>

        <div>
          <div class="card">
            <h2>Live ${escapeHtml(profile.form_factor.toUpperCase())} Preview</h2>
            ${this._renderLivePreview(profile, page)}
          </div>
        </div>
      </div>
    `;
  }

  _renderTileEditor(tile, idx, total) {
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
          <label>Home Assistant Entity ID</label>
          <input list="${dlMap[type] || "dl-all"}" data-tile-field="entity_id" data-tidx="${idx}" value="${escapeHtml(tile.entity_id || "")}" placeholder="domain.entity_id" />
        </div>
      `;
    }
    if (type === "camera") {
      extraFields += `
        <div class="row">
          <div class="field">
            <label>Stream Type</label>
            <select data-tile-field="stream_type" data-tidx="${idx}">
              <option value="hls" ${tile.stream_type === "hls" ? "selected" : ""}>HLS</option>
              <option value="rtsp" ${tile.stream_type === "rtsp" ? "selected" : ""}>RTSP</option>
              <option value="mjpeg" ${tile.stream_type === "mjpeg" ? "selected" : ""}>MJPEG</option>
            </select>
          </div>
          <div class="field">
            <label>Snapshot Interval (s)</label>
            <input type="number" min="2" data-tile-field="snapshot_interval_seconds" data-tidx="${idx}" value="${tile.snapshot_interval_seconds ?? 10}" />
          </div>
        </div>
      `;
    }
    if (type === "weather_clock") {
      extraFields += `
        <div class="row">
          <div class="field">
            <label>Weather Entity (optional)</label>
            <input list="dl-weather" data-tile-field="weather_entity_id" data-tidx="${idx}" value="${escapeHtml(tile.weather_entity_id || "")}" />
          </div>
          <div class="field">
            <label>Indoor Temp Sensor (optional)</label>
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
            <label>Action</label>
            <select data-tile-field="action" data-tidx="${idx}">
              <option value="call" ${tile.action === "call" ? "selected" : ""}>Call Peer</option>
              <option value="broadcast" ${tile.action === "broadcast" ? "selected" : ""}>Broadcast</option>
              <option value="toggle_dnd" ${tile.action === "toggle_dnd" ? "selected" : ""}>Toggle DND</option>
            </select>
          </div>
          <div class="field">
            <label>Target Panel (for Call)</label>
            <select data-tile-field="target_device_id" data-tidx="${idx}">
              <option value="">(All / None)</option>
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

    return `
      <div class="tile-item">
        <div class="tile-head">
          <strong>${escapeHtml(TILE_TYPE_LABELS[type] || type)} • ${escapeHtml(tile.label || tile.id)}</strong>
          <div class="row">
            <button class="btn sm" data-tile-move="up" data-tidx="${idx}" ${idx === 0 ? "disabled" : ""}>↑</button>
            <button class="btn sm" data-tile-move="down" data-tidx="${idx}" ${idx === total - 1 ? "disabled" : ""}>↓</button>
            <button class="btn sm danger" data-tile-del="${idx}" ${total <= 1 ? "disabled" : ""}>✕</button>
          </div>
        </div>
        <div class="row">
          <div class="field">
            <label>Label (Guest-friendly)</label>
            <input data-tile-field="label" data-tidx="${idx}" value="${escapeHtml(tile.label || "")}" />
          </div>
          <div class="field" style="max-width: 110px;">
            <label>Column Span</label>
            <input type="number" min="1" max="4" data-tile-field="span" data-tidx="${idx}" value="${tile.span ?? 1}" />
          </div>
          <div class="field" style="max-width: 160px;">
            <label>Icon Name</label>
            <input data-tile-field="icon" data-tidx="${idx}" value="${escapeHtml(tile.icon || "")}" />
          </div>
        </div>
        ${extraFields}
      </div>
    `;
  }

  _renderLivePreview(profile, page) {
    const cols =
      profile.form_factor === "compact"
        ? Math.min(2, page.max_columns || 2)
        : profile.form_factor === "medium"
          ? Math.min(3, page.max_columns || 3)
          : Math.min(4, page.max_columns || 4);

    const tilesHtml = (page.tiles || [])
      .map((t) => {
        const span = Math.min(cols, Math.max(1, Number(t.span) || 1));
        const liveState = t.entity_id && this._hass?.states?.[t.entity_id]?.state;
        const isActive = liveState === "on" || liveState === "playing" || liveState === "heat";
        return `
          <div class="preview-tile ${isActive ? "accent" : ""}" style="grid-column: span ${span};">
            <div class="preview-title">${escapeHtml(t.label || t.id)}</div>
            <div class="preview-sub">${escapeHtml(t.type)}${liveState ? ` • ${escapeHtml(liveState)}` : ""}</div>
          </div>
        `;
      })
      .join("");

    return `
      <div class="preview-frame ${escapeHtml(profile.form_factor)}">
        <div style="display:flex; justify-content:space-between; font-size:12px; opacity:0.85;">
          <span>● ${escapeHtml(profile.display_name)}</span>
          <span>${cols} cols • ${page.tiles.length} tiles</span>
        </div>
        <div class="preview-grid" style="grid-template-columns: repeat(${cols}, minmax(0, 1fr));">
          ${tilesHtml}
        </div>
      </div>
    `;
  }

  _renderIntercomTab() {
    const intercom = this._config.intercom || { enabled: true, ring_timeout_seconds: 20, peers: [] };
    const doorbell = this._config.doorbell || { event_name: "kiosk_doorbell_ring", auto_dismiss_seconds: 60 };
    const peers = intercom.peers || [];

    return `
      <div class="grid-2">
        <div class="card">
          <div class="tile-head">
            <h2>LAN Audio Intercom</h2>
            <button class="btn sm" id="btn-sync-peers">Sync Peers from Profiles</button>
          </div>
          <div class="row">
            <div class="field">
              <label>Ring Timeout (s)</label>
              <input type="number" min="5" max="120" id="intercom-timeout" value="${intercom.ring_timeout_seconds ?? 20}" />
            </div>
            <div class="field">
              <label>Global DND Entity</label>
              <input list="dl-dnd" id="intercom-global-dnd" value="${escapeHtml(intercom.global_dnd_entity_id || "")}" placeholder="input_boolean.kiosk_dnd" />
            </div>
          </div>
          ${peers
            .map(
              (peer, idx) => `
              <div class="tile-item">
                <div class="row">
                  <div class="field">
                    <label>Peer device_id</label>
                    <input data-peer-field="device_id" data-pidx="${idx}" value="${escapeHtml(peer.device_id)}" />
                  </div>
                  <div class="field">
                    <label>Display Name</label>
                    <input data-peer-field="display_name" data-pidx="${idx}" value="${escapeHtml(peer.display_name)}" />
                  </div>
                  <div class="field">
                    <label>Allow Broadcast</label>
                    <select data-peer-field="allow_broadcast" data-pidx="${idx}">
                      <option value="true" ${peer.allow_broadcast !== false ? "selected" : ""}>Yes</option>
                      <option value="false" ${peer.allow_broadcast === false ? "selected" : ""}>No (Private Room)</option>
                    </select>
                  </div>
                </div>
              </div>
            `
            )
            .join("")}
        </div>

        <div class="card">
          <h2>Doorbell Auto-Popup</h2>
          <div class="field">
            <label>Doorbell HA Event Name</label>
            <input id="doorbell-event" value="${escapeHtml(doorbell.event_name || "kiosk_doorbell_ring")}" />
          </div>
          <div class="field">
            <label>Default Doorbell Camera Entity</label>
            <input list="dl-camera" id="doorbell-camera" value="${escapeHtml(doorbell.default_camera_entity_id || "")}" placeholder="camera.front_door" />
          </div>
          <div class="field">
            <label>Auto-Dismiss Timeout (seconds)</label>
            <input type="number" min="0" id="doorbell-dismiss" value="${doorbell.auto_dismiss_seconds ?? 60}" />
          </div>
          <div class="row" style="margin-top: 14px;">
            <button class="btn primary" id="btn-test-doorbell">Test Doorbell Popup on Panels</button>
          </div>
        </div>
      </div>
    `;
  }

  _renderThemeTab() {
    const theme = this._config.theme || {};
    return `
      <div class="card">
        <h2>Adaptive Day / Night Theme & Backlight</h2>
        <div class="row">
          <div class="field">
            <label>Theme Mode</label>
            <select id="theme-mode">
              <option value="adaptive" ${theme.mode === "adaptive" ? "selected" : ""}>Adaptive (HA Entity / Lux / Schedule)</option>
              <option value="day" ${theme.mode === "day" ? "selected" : ""}>Always Day (Light)</option>
              <option value="night" ${theme.mode === "night" ? "selected" : ""}>Always Night (Dark)</option>
            </select>
          </div>
          <div class="field">
            <label>Accent Seed Color (#RRGGBB)</label>
            <input id="theme-accent" value="${escapeHtml(theme.accent_seed_hex || "#E9A94B")}" />
          </div>
        </div>
        <div class="row">
          <div class="field">
            <label>Lux Sensor Entity (optional)</label>
            <input list="dl-sensor" id="theme-lux" value="${escapeHtml(theme.lux_sensor_entity_id || "")}" />
          </div>
          <div class="field">
            <label>Recommended Theme Entity (optional)</label>
            <input list="dl-sensor" id="theme-entity" value="${escapeHtml(theme.theme_entity_id || "")}" />
          </div>
          <div class="field">
            <label>Recommended Brightness Entity (optional)</label>
            <input list="dl-sensor" id="theme-bright-entity" value="${escapeHtml(theme.brightness_entity_id || "")}" />
          </div>
        </div>
        <div class="row">
          <div class="field">
            <label>Day Start Hour (0–23)</label>
            <input type="number" min="0" max="23" id="theme-day-hour" value="${theme.day_start_hour ?? 7}" />
          </div>
          <div class="field">
            <label>Night Start Hour (0–23)</label>
            <input type="number" min="0" max="23" id="theme-night-hour" value="${theme.night_start_hour ?? 21}" />
          </div>
          <div class="field">
            <label>Day Brightness (%)</label>
            <input type="number" min="5" max="100" id="theme-day-bright" value="${theme.day_brightness_percent ?? 85}" />
          </div>
          <div class="field">
            <label>Night Brightness (%)</label>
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
          <h2>Canonical Schwirl JSON</h2>
          <div class="row">
            <button class="btn sm" id="btn-format-json">Format & Validate</button>
            <button class="btn sm danger" id="btn-reset-defaults">Reset Defaults</button>
          </div>
        </div>
        <textarea class="json-editor" id="raw-json-area">${escapeHtml(this._rawJsonDraft)}</textarea>
      </div>
    `;
  }

  _bindEvents() {
    const r = this.shadowRoot;
    if (!r) return;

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
      const idx = (this._config.profiles || []).length + 1;
      this._config.profiles.push({
        device_id: `panel-${idx}`,
        display_name: `Room Panel ${idx}`,
        form_factor: "medium",
        idle_timeout_seconds: 90,
        idle_strategy: "backlight_zero",
        cleaning_mode_seconds: 30,
        default_page_id: "main",
        pages: [
          {
            id: "main",
            title: "Main",
            icon: "home",
            max_columns: 3,
            tiles: [createDefaultTile("weather_clock", 1)],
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
      const n = profile.pages.length + 1;
      profile.pages.push({
        id: `page_${n}`,
        title: `Page ${n}`,
        icon: "dashboard",
        max_columns: profile.form_factor === "compact" ? 2 : 4,
        tiles: [createDefaultTile("light", n)],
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
      page.tiles.push(createDefaultTile(type, page.tiles.length + 1));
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
        const numeric = f === "span" || f === "snapshot_interval_seconds";
        const val = numeric ? Number(el.value) : el.value.trim();
        if (!numeric && val === "" && (f.endsWith("_entity_id") || f === "target_device_id")) {
          delete tile[f];
        } else {
          tile[f] = val;
        }
        this._markDirty();
      })
    );

    // Intercom & Doorbell events
    r.getElementById("btn-sync-peers")?.addEventListener("click", () => this._syncPeersFromProfiles());
    r.getElementById("intercom-timeout")?.addEventListener("change", (e) => {
      this._config.intercom.ring_timeout_seconds = Number(e.target.value);
      this._markDirty();
    });
    r.getElementById("intercom-global-dnd")?.addEventListener("change", (e) => {
      this._config.intercom.global_dnd_entity_id = e.target.value.trim() || null;
      this._markDirty();
    });
    r.querySelectorAll("[data-peer-field]").forEach((el) =>
      el.addEventListener("change", () => {
        const peer = this._config.intercom.peers[Number(el.dataset.pidx)];
        const f = el.dataset.peerField;
        peer[f] = f === "allow_broadcast" ? el.value === "true" : el.value.trim();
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
        this._showToast("JSON parsed & validated.");
      } catch (err) {
        this._showToast(`JSON syntax error: ${err.message}`, true);
      }
    });
    r.getElementById("btn-reset-defaults")?.addEventListener("click", () => this._resetDefaults());
  }
}

if (!customElements.get("schwirl-config-panel")) {
  customElements.define("schwirl-config-panel", SchwirlConfigPanel);
}
