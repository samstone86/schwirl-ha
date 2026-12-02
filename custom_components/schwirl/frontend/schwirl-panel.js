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
    this._haUsers = [];
    this._kioskDevices = [];
    this._kioskDeviceBusy = {};
    this._kioskDeviceErrors = {};
    this._kioskRenameEditing = {};
    this._kioskPairInputs = {};
    this._kioskPairBusy = {};
    this._kioskPairErrors = {};
    this._kioskActivePairings = {};
    this._kioskPairTimer = null;
    this._hasGlobalPin = false;
    this._profileHasPinByDevice = {};
    this._globalPinInput = "";
    this._globalPinError = "";
    this._globalPinBusy = false;
    this._profilePinInputs = {};
    this._profilePinErrors = {};
    this._profilePinBusy = {};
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
    const raw = this._integrationVersion || this._panel?.config?.version || "0.7.0";
    return raw.startsWith("v") ? raw : `v${raw}`;
  }

  _sanitizeConfigForSave(config) {
    if (!config || typeof config !== "object") return config;
    const copy = JSON.parse(JSON.stringify(config));
    delete copy.has_global_pin;
    delete copy.kiosk_pin_hash;
    if (copy.default_profile && typeof copy.default_profile === "object") {
      delete copy.default_profile.has_pin;
      delete copy.default_profile.kiosk_pin_hash;
    }
    if (Array.isArray(copy.profiles)) {
      copy.profiles.forEach((profile) => {
        if (profile && typeof profile === "object") {
          delete profile.has_pin;
          delete profile.kiosk_pin_hash;
        }
      });
    }
    return copy;
  }

  _syncPinFlagsFromConfig(config, topLevelHasGlobalPin = undefined, preserveExisting = false) {
    if (typeof topLevelHasGlobalPin === "boolean") {
      this._hasGlobalPin = topLevelHasGlobalPin;
    } else if (typeof config?.has_global_pin === "boolean") {
      this._hasGlobalPin = config.has_global_pin;
    } else if (!preserveExisting) {
      this._hasGlobalPin = false;
    }
    const nextMap = preserveExisting ? { ...this._profileHasPinByDevice } : {};
    if (Array.isArray(config?.profiles)) {
      config.profiles.forEach((profile) => {
        if (profile?.device_id && typeof profile.has_pin === "boolean") {
          nextMap[profile.device_id] = profile.has_pin;
        }
      });
    }
    this._profileHasPinByDevice = nextMap;
    if (this._config && typeof this._config === "object") {
      this._config.has_global_pin = this._hasGlobalPin;
      if (Array.isArray(this._config.profiles)) {
        this._config.profiles.forEach((profile) => {
          if (profile?.device_id) {
            profile.has_pin = Boolean(this._profileHasPinByDevice[profile.device_id]);
          }
        });
      }
    }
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
    this._syncPairingTimer();
    this._render();
  }

  disconnectedCallback() {
    this._stopPairingTimer();
    clearTimeout(this._toastTimer);
    this._toastTimer = null;
  }

  async _loadFromBackend() {
    if (!this._hass || this._loading) return;
    this._loading = true;
    this._render();
    try {
      const [result, usersResult, kioskResult] = await Promise.all([
        this._hass.callWS({ type: "schwirl/config/get" }),
        this._hass.callWS({ type: "schwirl/users/list" }).catch(() => ({ users: [] })),
        this._hass.callWS({ type: "schwirl/kiosk/devices/list" }).catch(() => ({ devices: [] })),
      ]);
      if (result.integration_version) {
        this._integrationVersion = String(result.integration_version);
      }
      this._config = result.config;
      this._syncPinFlagsFromConfig(result.config, result.has_global_pin, false);
      this._rawJsonDraft = JSON.stringify(this._sanitizeConfigForSave(this._config), null, 2);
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
      this._haUsers = Array.isArray(usersResult?.users) ? usersResult.users : [];
      this._kioskDevices = Array.isArray(kioskResult?.devices) ? kioskResult.devices : [];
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
        config: this._sanitizeConfigForSave(this._config),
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
        config: this._sanitizeConfigForSave(this._config),
      });
      this._validation = res.validation || this._validation;
      if (!res.saved) {
        this._showToast(this._t("toast.validation_failed"), true);
      } else {
        this._config = res.config;
        this._syncPinFlagsFromConfig(res.config, res.has_global_pin, true);
        this._rawJsonDraft = JSON.stringify(this._sanitizeConfigForSave(this._config), null, 2);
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
      this._syncPinFlagsFromConfig(res.config, res.has_global_pin, false);
      this._rawJsonDraft = JSON.stringify(this._sanitizeConfigForSave(this._config), null, 2);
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

  _isValidPinInput(pin) {
    return (
      typeof pin === "string" &&
      pin.length >= 4 &&
      pin.length <= 12 &&
      /^[\x21-\x7E]{4,12}$/.test(pin)
    );
  }

  async _setPin(rawPin, deviceId = null) {
    if (!this._hass) return;
    const isClear = rawPin === null || rawPin === "";
    if (deviceId !== null && !String(deviceId).trim()) {
      const errMsg = this._t("pin.error.missing_device");
      this._profilePinErrors[""] = errMsg;
      this._showToast(errMsg, true);
      return;
    }
    if (!isClear && !this._isValidPinInput(rawPin)) {
      const errMsg = this._t("pin.error.invalid_format");
      if (deviceId) {
        this._profilePinErrors[deviceId] = errMsg;
      } else {
        this._globalPinError = errMsg;
      }
      this._showToast(errMsg, true);
      return;
    }

    if (deviceId) {
      this._profilePinBusy[deviceId] = true;
      this._profilePinErrors[deviceId] = "";
    } else {
      this._globalPinBusy = true;
      this._globalPinError = "";
    }
    this._render();

    try {
      const payload = {
        type: "schwirl/pin/set",
        pin: isClear ? null : rawPin,
      };
      if (deviceId) {
        payload.device_id = deviceId;
      }
      const res = await this._hass.callWS(payload);
      if (typeof res?.has_global_pin === "boolean") {
        this._hasGlobalPin = res.has_global_pin;
        if (this._config) {
          this._config.has_global_pin = res.has_global_pin;
        }
      } else if (!deviceId) {
        this._hasGlobalPin = !isClear;
        if (this._config) {
          this._config.has_global_pin = !isClear;
        }
      }

      if (deviceId) {
        const nextHasPin = typeof res?.has_pin === "boolean" ? res.has_pin : !isClear;
        this._profileHasPinByDevice[deviceId] = nextHasPin;
        const prof = (this._config?.profiles || []).find((p) => p.device_id === deviceId);
        if (prof) {
          prof.has_pin = nextHasPin;
        }
        this._profilePinInputs[deviceId] = "";
        this._showToast(
          this._t(isClear ? "toast.pin_profile_cleared" : "toast.pin_profile_set", { deviceId })
        );
      } else {
        this._globalPinInput = "";
        this._showToast(
          this._t(isClear ? "toast.pin_global_cleared" : "toast.pin_global_set")
        );
      }
    } catch (err) {
      const errMsg = String(err?.message || err);
      if (deviceId) {
        this._profilePinErrors[deviceId] = errMsg;
      } else {
        this._globalPinError = errMsg;
      }
      this._showToast(this._t("toast.pin_failed", { error: errMsg }), true);
    } finally {
      if (deviceId) {
        this._profilePinBusy[deviceId] = false;
      } else {
        this._globalPinBusy = false;
      }
      this._render();
    }
  }

  async _copyUrlToClipboard(path, successKey, failKey) {
    const origin =
      typeof window !== "undefined" && window.location?.origin && window.location.origin !== "null"
        ? window.location.origin
        : "";
    const fullUrl = origin ? `${origin}${path}` : path;
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(fullUrl);
        this._showToast(this._t(successKey));
        return;
      }
      const textarea = document.createElement("textarea");
      textarea.value = fullUrl;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      const copied = document.execCommand("copy");
      document.body.removeChild(textarea);
      if (copied) {
        this._showToast(this._t(successKey));
      } else {
        this._showToast(this._t(failKey), true);
      }
    } catch (_err) {
      this._showToast(this._t(failKey), true);
    }
  }

  async _copyKioskUrl(deviceId) {
    const path = `/schwirl_panel/app/index.html?device_id=${encodeURIComponent(deviceId || "")}&lock=1`;
    await this._copyUrlToClipboard(path, "toast.kiosk_url_copied", "toast.kiosk_url_copy_failed");
  }

  async _copyPairingUrl(deviceId) {
    const pairing = this._kioskActivePairings[deviceId];
    if (!pairing?.code) return;
    const path = pairing.pairUrl || `/schwirl_panel/app/index.html?pair=${encodeURIComponent(pairing.code)}`;
    await this._copyUrlToClipboard(
      path,
      "toast.kiosk_pair_url_copied",
      "toast.kiosk_pair_url_copy_failed"
    );
  }

  async _refreshKioskDevices() {
    if (!this._hass) return;
    try {
      const res = await this._hass.callWS({ type: "schwirl/kiosk/devices/list" });
      this._kioskDevices = Array.isArray(res?.devices) ? res.devices : [];
    } catch (_err) {
      // Keep existing device list on transient refresh failure.
    }
  }

  _stopPairingTimer() {
    if (this._kioskPairTimer !== null) {
      clearInterval(this._kioskPairTimer);
      this._kioskPairTimer = null;
    }
  }

  _getPairingRemainingSeconds(pairing) {
    if (!pairing || typeof pairing.expiresAtMs !== "number" || Number.isNaN(pairing.expiresAtMs)) {
      return 0;
    }
    return Math.max(0, Math.ceil((pairing.expiresAtMs - Date.now()) / 1000));
  }

  _formatCountdown(totalSeconds) {
    const clamped = Math.max(0, Math.floor(totalSeconds));
    const mins = Math.floor(clamped / 60);
    const secs = clamped % 60;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }

  _syncPairingTimer() {
    const hasActive = Object.values(this._kioskActivePairings).some(
      (p) => this._getPairingRemainingSeconds(p) > 0
    );
    if (!hasActive) {
      this._stopPairingTimer();
      return;
    }
    if (this._kioskPairTimer === null) {
      this._kioskPairTimer = setInterval(() => this._updatePairingCountdowns(), 1000);
    }
  }

  _updatePairingCountdowns() {
    const r = this.shadowRoot;
    let anyActive = false;
    Object.values(this._kioskActivePairings).forEach((pairing) => {
      if (this._getPairingRemainingSeconds(pairing) > 0) {
        anyActive = true;
      }
    });
    if (r) {
      r.querySelectorAll("[data-kiosk-countdown]").forEach((el) => {
        const devId = el.dataset.kioskCountdown || "";
        const pairing = this._kioskActivePairings[devId];
        if (!pairing) return;
        const rem = this._getPairingRemainingSeconds(pairing);
        if (rem > 0) {
          el.classList.remove("error");
          el.classList.add("warn");
          el.textContent = this._t("profiles.kiosk.expires_in", {
            time: this._formatCountdown(rem),
          });
        } else {
          el.classList.remove("warn");
          el.classList.add("error");
          el.textContent = this._t("profiles.kiosk.expired");
        }
      });
    }
    if (!anyActive) {
      this._stopPairingTimer();
    }
  }

  _formatKioskLastSeen(isoOrNull) {
    if (!isoOrNull) {
      return this._t("profiles.kiosk.never_seen");
    }
    let formatted = String(isoOrNull);
    try {
      const d = new Date(isoOrNull);
      if (!Number.isNaN(d.getTime())) {
        formatted = d.toLocaleString(this._lang() === "de" ? "de-DE" : undefined);
      }
    } catch (_err) {
      // Fallback to raw timestamp string.
    }
    return this._t("profiles.kiosk.last_seen", { timestamp: formatted });
  }

  async _createKioskPairing(profile) {
    if (!this._hass || !profile) return;
    const devId = String(profile.device_id || "").trim();
    if (!devId) {
      const errMsg = this._t("profiles.kiosk.error_missing_device");
      this._kioskPairErrors[""] = errMsg;
      this._showToast(errMsg, true);
      this._render();
      return;
    }
    const rawName = String(this._kioskPairInputs[devId] || "").trim();
    const resolvedName = rawName || `${profile.display_name || devId} Display`;

    this._kioskPairBusy[devId] = true;
    this._kioskPairErrors[devId] = "";
    this._render();

    try {
      const res = await this._hass.callWS({
        type: "schwirl/kiosk/pairing/create",
        device_id: devId,
        name: resolvedName,
      });
      const parsedMs = res?.expires_at ? Date.parse(res.expires_at) : NaN;
      const expiresAtMs = Number.isNaN(parsedMs) ? Date.now() + 600_000 : parsedMs;
      const code = String(res?.code || "");
      this._kioskActivePairings[devId] = {
        code,
        expiresAt: res?.expires_at || "",
        expiresAtMs,
        pairUrl: res?.pair_url || `/schwirl_panel/app/index.html?pair=${encodeURIComponent(code)}`,
        name: resolvedName,
      };
      this._kioskPairInputs[devId] = "";
      this._syncPairingTimer();
      this._showToast(this._t("toast.kiosk_code_created", { deviceId: devId }));
    } catch (err) {
      const errMsg = String(err?.message || err);
      this._kioskPairErrors[devId] = errMsg;
      this._showToast(this._t("toast.kiosk_pair_failed", { error: errMsg }), true);
    } finally {
      this._kioskPairBusy[devId] = false;
      this._render();
    }
  }

  async _renameKioskDevice(kioskId, rawName) {
    if (!this._hass || !kioskId) return;
    const trimmed = String(rawName || "").trim();
    if (!trimmed) {
      this._kioskDeviceErrors[kioskId] = this._t("profiles.kiosk.error_name_required");
      this._render();
      return;
    }
    this._kioskDeviceBusy[kioskId] = true;
    this._kioskDeviceErrors[kioskId] = "";
    this._render();
    try {
      await this._hass.callWS({
        type: "schwirl/kiosk/devices/rename",
        kiosk_id: kioskId,
        name: trimmed,
      });
      delete this._kioskRenameEditing[kioskId];
      await this._refreshKioskDevices();
      this._showToast(this._t("toast.kiosk_renamed", { name: trimmed }));
    } catch (err) {
      const errMsg = String(err?.message || err);
      this._kioskDeviceErrors[kioskId] = errMsg;
      this._showToast(this._t("toast.kiosk_rename_failed", { error: errMsg }), true);
    } finally {
      this._kioskDeviceBusy[kioskId] = false;
      this._render();
    }
  }

  async _revokeKioskDevice(kioskId, displayName) {
    if (!this._hass || !kioskId) return;
    this._kioskDeviceBusy[kioskId] = true;
    this._kioskDeviceErrors[kioskId] = "";
    this._render();
    try {
      await this._hass.callWS({
        type: "schwirl/kiosk/devices/revoke",
        kiosk_id: kioskId,
      });
      delete this._kioskRenameEditing[kioskId];
      await this._refreshKioskDevices();
      this._showToast(this._t("toast.kiosk_revoked", { name: displayName || kioskId }));
    } catch (err) {
      const errMsg = String(err?.message || err);
      this._kioskDeviceErrors[kioskId] = errMsg;
      this._showToast(this._t("toast.kiosk_revoke_failed", { error: errMsg }), true);
    } finally {
      this._kioskDeviceBusy[kioskId] = false;
      this._render();
    }
  }

  _exportJson() {
    if (!this._config) return;
    const cleanConfig = this._sanitizeConfigForSave(this._config);
    const blob = new Blob([JSON.stringify(cleanConfig, null, 2)], {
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
    this._rawJsonDraft = JSON.stringify(this._sanitizeConfigForSave(this._config), null, 2);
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
          text-decoration: none; display: inline-flex; align-items: center; gap: 6px;
        }
        .btn:hover { background: rgba(255,255,255,0.06); }
        .btn.subtle {
          color: var(--secondary-text-color, #cbd5e1);
          border-color: var(--divider-color, rgba(255,255,255,0.1));
          background: rgba(255,255,255,0.03);
        }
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
        .user-check-grid {
          display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 6px;
        }
        .user-check-pill {
          display: inline-flex; align-items: center; gap: 6px;
          padding: 5px 10px; border-radius: 999px;
          border: 1px solid var(--divider-color, rgba(255,255,255,0.14));
          background: var(--primary-background-color, #111417);
          color: var(--primary-text-color, #f1f5f9);
          font-size: 12px; font-weight: 600; cursor: pointer;
        }
        .user-check-pill input[type="checkbox"] {
          width: 14px; height: 14px; accent-color: var(--schwirl-accent); cursor: pointer; margin: 0;
        }
        .user-role-tag {
          padding: 1px 6px; border-radius: 999px; font-size: 10px; font-weight: 700;
          background: rgba(233,169,75,0.18); color: var(--schwirl-accent);
        }
        .inline-error {
          margin: 6px 0 0; font-size: 12px; font-weight: 600; color: #f87171;
        }
        .kiosk-url-row {
          display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 4px;
        }
        .kiosk-url-code {
          word-break: break-all;
        }
        .kiosk-device-list {
          display: flex; flex-direction: column; gap: 8px; margin-bottom: 10px;
        }
        .kiosk-device-row {
          border: 1px solid var(--divider-color, rgba(255,255,255,0.1));
          border-radius: 10px; padding: 8px 10px;
          background: rgba(0,0,0,0.16);
        }
        .kiosk-device-top {
          display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;
        }
        .kiosk-device-info {
          display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-width: 0;
        }
        .kiosk-status-dot {
          width: 9px; height: 9px; border-radius: 50%; flex-shrink: 0;
          display: inline-block;
        }
        .kiosk-status-dot.online {
          background: #4ade80; box-shadow: 0 0 0 3px rgba(74,222,128,0.18);
        }
        .kiosk-status-dot.offline {
          background: #94a3b8;
        }
        .kiosk-device-meta {
          font-size: 11.5px; color: var(--secondary-text-color, #9aa4b2);
        }
        .kiosk-pair-card {
          margin-top: 10px; padding: 12px; border-radius: 12px;
          border: 1px solid rgba(233,169,75,0.45);
          background: rgba(233,169,75,0.08);
        }
        .kiosk-pair-code {
          display: inline-block; padding: 6px 12px; border-radius: 10px;
          font-size: 18px; font-weight: 800; letter-spacing: 0.14em;
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
          background: var(--primary-background-color, #111417);
          color: var(--schwirl-accent);
          border: 1px solid rgba(233,169,75,0.45);
        }
        .kiosk-countdown {
          font-variant-numeric: tabular-nums;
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
            <a class="btn subtle" id="btn-open-dashboard" href="/schwirl-dashboard">${escapeHtml(this._t("header.btn.open_dashboard"))}</a>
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

  _renderProfileWebIsolationSection(p, idx) {
    const devId = p.device_id || "";
    const allowedList = Array.isArray(p.allowed_ha_users)
      ? p.allowed_ha_users.map((u) => String(u).trim()).filter(Boolean)
      : [];
    const knownUsers = this._haUsers || [];
    const unknownAllowed = allowedList.filter(
      (entry) =>
        !knownUsers.some(
          (u) => entry === u.id || entry.toLowerCase() === String(u.name || "").toLowerCase()
        )
    );

    const userCheckboxesHtml =
      knownUsers.length || unknownAllowed.length
        ? `<div class="user-check-grid">
            ${knownUsers
              .map((user) => {
                const checked = allowedList.some(
                  (entry) =>
                    entry === user.id ||
                    entry.toLowerCase() === String(user.name || "").toLowerCase()
                );
                return `
                  <label class="user-check-pill">
                    <input type="checkbox" data-prof-user-check="${idx}" data-user-val="${escapeHtml(user.id)}" ${checked ? "checked" : ""} />
                    <span>${escapeHtml(user.name || user.id)}</span>
                    ${user.is_admin ? `<span class="user-role-tag">${escapeHtml(this._t("profiles.web.admin_tag"))}</span>` : ""}
                  </label>
                `;
              })
              .join("")}
            ${unknownAllowed
              .map(
                (unknownId) => `
                  <label class="user-check-pill">
                    <input type="checkbox" data-prof-user-check="${idx}" data-user-val="${escapeHtml(unknownId)}" checked />
                    <span>${escapeHtml(unknownId)} (${escapeHtml(this._t("profiles.web.unknown_user"))})</span>
                  </label>
                `
              )
              .join("")}
          </div>`
        : `<p class="hint" style="margin: 0 0 6px;">${escapeHtml(this._t("profiles.web.no_users"))}</p>`;

    const hasProfilePin = Boolean(p.has_pin ?? this._profileHasPinByDevice[devId]);
    const pinInputVal = this._profilePinInputs[devId] || "";
    const pinError = this._profilePinErrors[devId] || "";
    const pinBusy = Boolean(this._profilePinBusy[devId]);
    const encodedDevId = encodeURIComponent(devId);
    const kioskUrl = `/schwirl_panel/app/index.html?device_id=${encodedDevId}&lock=1`;
    const previewUrl = `/schwirl_panel/app/index.html?device_id=${encodedDevId}`;

    return `
      <div class="sub-section" style="margin-top: 12px;">
        <h3>${escapeHtml(this._t("profiles.web.heading"))}</h3>

        <div class="field" style="margin-bottom: 10px;">
          <label>${escapeHtml(this._t("profiles.web.allowed_users"))}</label>
          ${userCheckboxesHtml}
          <p class="hint" style="margin-top: 0;">${escapeHtml(this._t("profiles.web.allowed_users_hint"))}</p>
        </div>

        <div style="margin-bottom: 12px;">
          <label class="toggle-row">
            <input type="checkbox" data-prof-bool="enforce_entity_scope" data-idx="${idx}" ${p.enforce_entity_scope === true ? "checked" : ""} />
            <span>${escapeHtml(this._t("profiles.web.enforce_scope"))}</span>
          </label>
          <p class="hint">${escapeHtml(this._t("profiles.web.enforce_scope_hint"))}</p>
        </div>

        <div class="field" style="margin-bottom: 10px;">
          <div class="tile-head" style="margin-bottom: 6px;">
            <label style="margin: 0;">${escapeHtml(this._t("profiles.web.pin_heading"))}</label>
            <span class="badge ${hasProfilePin ? "ok" : "offline"}">
              ${escapeHtml(this._t(hasProfilePin ? "profiles.web.pin_configured" : "profiles.web.pin_inherits"))}
            </span>
          </div>
          <div class="row">
            <input
              type="password"
              minlength="4"
              maxlength="12"
              autocomplete="new-password"
              style="flex: 1; min-width: 140px;"
              data-prof-pin-input="${escapeHtml(devId)}"
              data-idx="${idx}"
              value="${escapeHtml(pinInputVal)}"
              placeholder="${escapeHtml(this._t("profiles.web.pin_placeholder"))}"
              ${pinBusy ? "disabled" : ""}
            />
            <button type="button" class="btn sm primary" data-prof-pin-set="${idx}" ${pinBusy || !devId ? "disabled" : ""}>
              ${escapeHtml(pinBusy ? this._t("theme.security.saving") : this._t("theme.security.btn_set_pin"))}
            </button>
            <button type="button" class="btn sm danger" data-prof-pin-clear="${idx}" ${pinBusy || !hasProfilePin || !devId ? "disabled" : ""}>
              ${escapeHtml(this._t("theme.security.btn_clear_pin"))}
            </button>
          </div>
          ${pinError ? `<p class="inline-error">${escapeHtml(pinError)}</p>` : ""}
        </div>

        <div class="field" style="margin-bottom: 0;">
          <label>${escapeHtml(this._t("profiles.web.kiosk_url_label"))}</label>
          <div class="kiosk-url-row">
            <code class="kiosk-url-code">${escapeHtml(kioskUrl)}</code>
            <button type="button" class="btn sm" data-copy-kiosk-url="${escapeHtml(devId)}">${escapeHtml(this._t("profiles.web.btn_copy_url"))}</button>
            <a class="btn sm" href="${escapeHtml(previewUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(this._t("profiles.web.btn_open_preview"))}</a>
          </div>
        </div>
      </div>
    `;
  }

  _renderProfileKioskDisplaysSection(p, idx) {
    const devId = p.device_id || "";
    const devices = (this._kioskDevices || []).filter(
      (d) => d && d.profile_device_id === devId
    );
    const pairInputVal = this._kioskPairInputs[devId] || "";
    const pairBusy = Boolean(this._kioskPairBusy[devId]);
    const pairError = this._kioskPairErrors[devId] || "";
    const activePairing = this._kioskActivePairings[devId] || null;

    const deviceRowsHtml = devices.length
      ? `<div class="kiosk-device-list">
          ${devices
            .map((device) => {
              const kid = String(device.id || "");
              const dName = String(device.name || kid);
              const isOnline = Boolean(device.online);
              const busy = Boolean(this._kioskDeviceBusy[kid]);
              const isEditing = Object.prototype.hasOwnProperty.call(
                this._kioskRenameEditing,
                kid
              );
              const editVal = isEditing ? this._kioskRenameEditing[kid] : dName;
              const devErr = this._kioskDeviceErrors[kid] || "";

              return `
                <div class="kiosk-device-row">
                  <div class="kiosk-device-top">
                    <div class="kiosk-device-info">
                      <span class="kiosk-status-dot ${isOnline ? "online" : "offline"}" title="${escapeHtml(
                        this._t(isOnline ? "presence.online" : "presence.offline")
                      )}"></span>
                      ${
                        isEditing
                          ? `<input
                               type="text"
                               style="min-width: 150px; padding: 5px 8px; border-radius: 8px; border: 1px solid var(--divider-color, rgba(255,255,255,0.16)); background: var(--primary-background-color, #111417); color: var(--primary-text-color, #f8fafc); font-size: 12.5px;"
                               data-kiosk-rename-input="${escapeHtml(kid)}"
                               value="${escapeHtml(editVal)}"
                               placeholder="${escapeHtml(this._t("profiles.kiosk.rename_placeholder"))}"
                               ${busy ? "disabled" : ""}
                             />`
                          : `<strong>${escapeHtml(dName)}</strong>
                             <span class="badge ${isOnline ? "online" : "offline"}">
                               ${escapeHtml(this._t(isOnline ? "presence.online" : "presence.offline"))}
                             </span>
                             <span class="kiosk-device-meta">${escapeHtml(
                               this._formatKioskLastSeen(device.last_seen_at)
                             )}</span>`
                      }
                    </div>
                    <div class="row">
                      ${
                        isEditing
                          ? `<button type="button" class="btn sm primary" data-kiosk-rename-save="${escapeHtml(kid)}" ${busy ? "disabled" : ""}>${escapeHtml(this._t("profiles.kiosk.btn_save_name"))}</button>
                             <button type="button" class="btn sm" data-kiosk-rename-cancel="${escapeHtml(kid)}" ${busy ? "disabled" : ""}>${escapeHtml(this._t("profiles.kiosk.btn_cancel"))}</button>`
                          : `<button type="button" class="btn sm" data-kiosk-rename-start="${escapeHtml(kid)}" data-kiosk-name="${escapeHtml(dName)}" ${busy ? "disabled" : ""}>${escapeHtml(this._t("profiles.kiosk.btn_rename"))}</button>
                             <button type="button" class="btn sm danger" data-kiosk-revoke="${escapeHtml(kid)}" data-kiosk-name="${escapeHtml(dName)}" ${busy ? "disabled" : ""}>${escapeHtml(this._t("profiles.kiosk.btn_revoke"))}</button>`
                      }
                    </div>
                  </div>
                  ${devErr ? `<p class="inline-error">${escapeHtml(devErr)}</p>` : ""}
                </div>
              `;
            })
            .join("")}
        </div>`
      : `<p class="hint" style="margin: 0 0 10px;">${escapeHtml(this._t("profiles.kiosk.empty"))}</p>`;

    let activePairHtml = "";
    if (activePairing && activePairing.code) {
      const rem = this._getPairingRemainingSeconds(activePairing);
      const countdownText =
        rem > 0
          ? this._t("profiles.kiosk.expires_in", { time: this._formatCountdown(rem) })
          : this._t("profiles.kiosk.expired");
      activePairHtml = `
        <div class="kiosk-pair-card">
          <div class="tile-head" style="margin-bottom: 8px;">
            <strong style="font-size: 12.5px;">${escapeHtml(this._t("profiles.kiosk.code_label"))}</strong>
            <span class="badge ${rem > 0 ? "warn" : "error"} kiosk-countdown" data-kiosk-countdown="${escapeHtml(devId)}">
              ${escapeHtml(countdownText)}
            </span>
          </div>
          <div class="row" style="justify-content: space-between; margin-bottom: 8px;">
            <code class="kiosk-pair-code">${escapeHtml(activePairing.code)}</code>
            <div class="row">
              <button type="button" class="btn sm primary" data-copy-pair-url="${escapeHtml(devId)}">${escapeHtml(this._t("profiles.kiosk.btn_copy_pair_url"))}</button>
              <button type="button" class="btn sm" data-dismiss-pair-code="${escapeHtml(devId)}">${escapeHtml(this._t("profiles.kiosk.btn_dismiss_code"))}</button>
            </div>
          </div>
          <code class="kiosk-url-code">${escapeHtml(activePairing.pairUrl)}</code>
        </div>
      `;
    }

    return `
      <div class="sub-section" style="margin-top: 12px;">
        <h3>${escapeHtml(this._t("profiles.kiosk.heading"))}</h3>
        <p class="hint" style="margin: 0 0 10px;">${escapeHtml(this._t("profiles.kiosk.hint"))}</p>
        ${deviceRowsHtml}
        <div class="field" style="margin-bottom: 0;">
          <label>${escapeHtml(this._t("profiles.kiosk.pair_new_label"))}</label>
          <div class="row">
            <input
              type="text"
              style="flex: 1; min-width: 160px;"
              data-kiosk-pair-input="${escapeHtml(devId)}"
              data-idx="${idx}"
              value="${escapeHtml(pairInputVal)}"
              placeholder="${escapeHtml(this._t("profiles.kiosk.pair_name_placeholder"))}"
              ${pairBusy ? "disabled" : ""}
            />
            <button type="button" class="btn sm primary" data-kiosk-pair-create="${idx}" ${pairBusy || !devId ? "disabled" : ""}>
              ${escapeHtml(pairBusy ? this._t("profiles.kiosk.creating_code") : this._t("profiles.kiosk.btn_create_code"))}
            </button>
          </div>
          ${pairError ? `<p class="inline-error">${escapeHtml(pairError)}</p>` : ""}
        </div>
        ${activePairHtml}
      </div>
    `;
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
            ${this._renderProfileWebIsolationSection(p, idx)}
            ${this._renderProfileKioskDisplaysSection(p, idx)}
            <p style="margin:10px 0 0; font-size:12px; color: var(--secondary-text-color, #9aa4b2);">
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

    const hasGlobalPin = Boolean(this._config?.has_global_pin ?? this._hasGlobalPin);

    return `
      <div class="card">
        <div class="tile-head">
          <h2>${escapeHtml(this._t("theme.security.heading"))}</h2>
          <span class="badge ${hasGlobalPin ? "ok" : "offline"}" id="global-pin-status-badge">
            ${escapeHtml(this._t(hasGlobalPin ? "theme.security.configured" : "theme.security.not_configured"))}
          </span>
        </div>
        <p class="hint" style="margin: 0 0 12px;">${escapeHtml(this._t("theme.security.hint"))}</p>
        <div class="row" style="align-items: flex-end;">
          <div class="field" style="flex: 1; min-width: 220px; margin-bottom: 0;">
            <label>${escapeHtml(this._t("theme.security.field_pin"))}</label>
            <input
              type="password"
              id="global-pin-input"
              minlength="4"
              maxlength="12"
              autocomplete="new-password"
              value="${escapeHtml(this._globalPinInput)}"
              placeholder="${escapeHtml(this._t("theme.security.placeholder_pin"))}"
              ${this._globalPinBusy ? "disabled" : ""}
            />
          </div>
          <button type="button" class="btn primary" id="btn-global-pin-set" ${this._globalPinBusy ? "disabled" : ""}>
            ${escapeHtml(this._globalPinBusy ? this._t("theme.security.saving") : this._t("theme.security.btn_set_pin"))}
          </button>
          <button type="button" class="btn danger" id="btn-global-pin-clear" ${this._globalPinBusy || !hasGlobalPin ? "disabled" : ""}>
            ${escapeHtml(this._t("theme.security.btn_clear_pin"))}
          </button>
        </div>
        ${this._globalPinError ? `<p class="inline-error">${escapeHtml(this._globalPinError)}</p>` : ""}
      </div>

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

    r.getElementById("btn-open-dashboard")?.addEventListener("click", (e) => {
      e.preventDefault();
      if (window.top && window.top !== window) {
        window.top.location.assign("/schwirl-dashboard");
      } else {
        window.open("/schwirl-dashboard", "_self");
      }
    });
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
    r.querySelectorAll("[data-prof-bool]").forEach((el) =>
      el.addEventListener("change", () => {
        const p = this._config.profiles[Number(el.dataset.idx)];
        if (!p) return;
        p[el.dataset.profBool] = Boolean(el.checked);
        this._markDirty();
      })
    );
    r.querySelectorAll("[data-prof-user-check]").forEach((el) =>
      el.addEventListener("change", () => {
        const idx = Number(el.dataset.profUserCheck);
        const p = this._config.profiles[idx];
        if (!p) return;
        const selected = Array.from(
          r.querySelectorAll(`[data-prof-user-check="${idx}"]:checked`)
        )
          .map((box) => box.dataset.userVal?.trim())
          .filter(Boolean);
        p.allowed_ha_users = selected;
        this._markDirty();
      })
    );
    r.querySelectorAll("[data-prof-pin-input]").forEach((el) => {
      el.addEventListener("input", () => {
        const devId = el.dataset.profPinInput || "";
        this._profilePinInputs[devId] = el.value;
        if (this._profilePinErrors[devId]) {
          this._profilePinErrors[devId] = "";
        }
      });
      el.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          const p = this._config.profiles[Number(el.dataset.idx)];
          if (p) this._setPin(el.value, p.device_id);
        }
      });
    });
    r.querySelectorAll("[data-prof-pin-set]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.profPinSet);
        const p = this._config.profiles[idx];
        if (!p) return;
        const inputVal = this._profilePinInputs[p.device_id] || "";
        this._setPin(inputVal, p.device_id);
      })
    );
    r.querySelectorAll("[data-prof-pin-clear]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.profPinClear);
        const p = this._config.profiles[idx];
        if (!p) return;
        this._setPin(null, p.device_id);
      })
    );
    r.querySelectorAll("[data-copy-kiosk-url]").forEach((btn) =>
      btn.addEventListener("click", () => this._copyKioskUrl(btn.dataset.copyKioskUrl || ""))
    );

    // Paired Kiosk Displays & Pairing events
    r.querySelectorAll("[data-kiosk-pair-input]").forEach((el) => {
      el.addEventListener("input", () => {
        const devId = el.dataset.kioskPairInput || "";
        this._kioskPairInputs[devId] = el.value;
        if (this._kioskPairErrors[devId]) {
          this._kioskPairErrors[devId] = "";
        }
      });
      el.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          const p = this._config.profiles[Number(el.dataset.idx)];
          if (p) this._createKioskPairing(p);
        }
      });
    });
    r.querySelectorAll("[data-kiosk-pair-create]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const p = this._config.profiles[Number(btn.dataset.kioskPairCreate)];
        if (p) this._createKioskPairing(p);
      })
    );
    r.querySelectorAll("[data-copy-pair-url]").forEach((btn) =>
      btn.addEventListener("click", () => this._copyPairingUrl(btn.dataset.copyPairUrl || ""))
    );
    r.querySelectorAll("[data-dismiss-pair-code]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const devId = btn.dataset.dismissPairCode || "";
        delete this._kioskActivePairings[devId];
        this._syncPairingTimer();
        this._render();
      })
    );
    r.querySelectorAll("[data-kiosk-rename-start]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const kid = btn.dataset.kioskRenameStart || "";
        if (!kid) return;
        this._kioskRenameEditing[kid] = btn.dataset.kioskName || "";
        this._kioskDeviceErrors[kid] = "";
        this._render();
      })
    );
    r.querySelectorAll("[data-kiosk-rename-input]").forEach((el) => {
      el.addEventListener("input", () => {
        const kid = el.dataset.kioskRenameInput || "";
        this._kioskRenameEditing[kid] = el.value;
      });
      el.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          const kid = el.dataset.kioskRenameInput || "";
          this._renameKioskDevice(kid, el.value);
        } else if (e.key === "Escape") {
          e.preventDefault();
          const kid = el.dataset.kioskRenameInput || "";
          delete this._kioskRenameEditing[kid];
          this._kioskDeviceErrors[kid] = "";
          this._render();
        }
      });
    });
    r.querySelectorAll("[data-kiosk-rename-save]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const kid = btn.dataset.kioskRenameSave || "";
        const val = this._kioskRenameEditing[kid] ?? "";
        this._renameKioskDevice(kid, val);
      })
    );
    r.querySelectorAll("[data-kiosk-rename-cancel]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const kid = btn.dataset.kioskRenameCancel || "";
        delete this._kioskRenameEditing[kid];
        this._kioskDeviceErrors[kid] = "";
        this._render();
      })
    );
    r.querySelectorAll("[data-kiosk-revoke]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const kid = btn.dataset.kioskRevoke || "";
        const name = btn.dataset.kioskName || kid;
        this._revokeKioskDevice(kid, name);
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

    // Web Kiosk & Security (Global PIN) events
    r.getElementById("global-pin-input")?.addEventListener("input", (e) => {
      this._globalPinInput = e.target.value;
      if (this._globalPinError) {
        this._globalPinError = "";
      }
    });
    r.getElementById("global-pin-input")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        this._setPin(this._globalPinInput, null);
      }
    });
    r.getElementById("btn-global-pin-set")?.addEventListener("click", () => {
      this._setPin(this._globalPinInput, null);
    });
    r.getElementById("btn-global-pin-clear")?.addEventListener("click", () => {
      this._setPin(null, null);
    });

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
