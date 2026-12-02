/**
 * Unified Home Assistant transport client for Schwirl Dashboard:
 * - HA Sidebar Panel mode (delegates to `hass.connection`, `hass.callWS`, `hass.states`)
 * - Standalone PWA mode (HA OAuth2 IndieAuth + WebSocket auto-reconnect)
 */

const PWA_AUTH_STORAGE_KEY = "schwirl_pwa_auth";
const OAUTH_PENDING_STORAGE_KEY = "schwirl_pwa_oauth_pending";
const RECONNECT_DELAYS_MS = [1000, 2000, 4000, 8000, 15000, 30000];
const TOKEN_REFRESH_MARGIN_MS = 60_000;
const SIGNED_URL_TTL_MS = 240_000;

function generateRandomState() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

export class SchwirlHaClient {
  constructor() {
    this.mode = "ha";

    this._hass = null;
    this._subscribedHassConn = null;
    this._haUnsubs = [];

    this._ws = null;
    this._wsMsgId = 1;
    this._pendingRequests = new Map();
    this._connectPromise = null;
    this._reconnectTimer = null;
    this._reconnectAttempt = 0;
    this._destroyed = false;

    this._states = {};
    this._prevHassStates = null;
    this._connectionStatus = "disconnected";
    this._stateListeners = new Set();
    this._eventListeners = new Map();
    this._connectionListeners = new Set();
    this._signedUrlListeners = new Set();
    this._signedUrlCache = new Map();
    this._signingInFlight = new Map();
  }

  /**
   * Bind or update the Home Assistant `hass` object when running inside the HA Sidebar Panel.
   * @param {any} hass
   */
  setHass(hass) {
    this._hass = hass || null;
    if (!hass) {
      return;
    }

    if (hass.states && typeof hass.states === "object") {
      const prevStates = this._prevHassStates;
      const nextStates = hass.states;
      this._states = { ...nextStates };
      this._prevHassStates = nextStates;

      if (prevStates === null) {
        this._notifyStates(null);
      } else if (prevStates !== nextStates) {
        const changedIds = new Set();
        for (const id of Object.keys(nextStates)) {
          if (prevStates[id] !== nextStates[id]) {
            changedIds.add(id);
          }
        }
        for (const id of Object.keys(prevStates)) {
          if (!Object.prototype.hasOwnProperty.call(nextStates, id)) {
            changedIds.add(id);
          }
        }
        if (changedIds.size > 0) {
          this._notifyStates(changedIds);
        }
      }
    }

    const isConnected = hass.connection?.connected !== false;
    this._setConnectionStatus(isConnected ? "connected" : "reconnecting");

    const conn = hass.connection;
    if (conn && typeof conn.subscribeEvents === "function" && this._subscribedHassConn !== conn) {
      this._clearHaSubscriptions();
      this._subscribedHassConn = conn;
      const eventTypes = [
        "schwirl_config_updated",
        "kiosk_doorbell_ring",
        "schwirl_alert",
      ];
      for (const evtType of eventTypes) {
        try {
          const maybePromise = conn.subscribeEvents(
            (evt) => {
              this._notifyEvent(evtType, evt?.data ?? evt ?? {});
            },
            evtType
          );
          if (maybePromise && typeof maybePromise.then === "function") {
            maybePromise
              .then((unsub) => {
                if (typeof unsub === "function") {
                  if (this._destroyed || this._subscribedHassConn !== conn) {
                    unsub();
                  } else {
                    this._haUnsubs.push(unsub);
                  }
                }
              })
              .catch(() => {
                // Ignore subscription failures on teardown or restricted connections.
              });
          } else if (typeof maybePromise === "function") {
            this._haUnsubs.push(maybePromise);
          }
        } catch (_err) {
          // Ignore environments where subscribeEvents is unavailable on mock objects.
        }
      }
    }
  }

  _clearHaSubscriptions() {
    for (const unsub of this._haUnsubs) {
      try {
        unsub();
      } catch (_err) {
        // Ignore cleanup errors.
      }
    }
    this._haUnsubs = [];
    this._subscribedHassConn = null;
  }

  _setConnectionStatus(status) {
    if (this._connectionStatus === status) {
      return;
    }
    this._connectionStatus = status;
    for (const cb of this._connectionListeners) {
      try {
        cb(status);
      } catch (_err) {
        // Keep listener dispatch isolated.
      }
    }
  }

  _notifyStates(changedIds = null) {
    for (const cb of this._stateListeners) {
      try {
        cb(this._states, changedIds);
      } catch (_err) {
        // Keep listener dispatch isolated.
      }
    }
  }

  _notifySignedUrlReady(path, signedUrl) {
    for (const cb of this._signedUrlListeners) {
      try {
        cb(path, signedUrl);
      } catch (_err) {
        // Keep listener dispatch isolated.
      }
    }
  }

  _notifyEvent(eventType, data) {
    const listeners = this._eventListeners.get(eventType);
    if (!listeners) {
      return;
    }
    for (const cb of listeners) {
      try {
        cb(data);
      } catch (_err) {
        // Keep listener dispatch isolated.
      }
    }
  }

  /** @returns {string} */
  getConnectionStatus() {
    return this._connectionStatus;
  }

  /** @returns {Record<string, any>} */
  getStates() {
    return this._states;
  }

  /**
   * Subscribe to Home Assistant state map updates.
   * @param {(states: Record<string, any>, changedIds: Set<string>|null) => void} cb
   * @returns {() => void}
   */
  onStateChange(cb) {
    this._stateListeners.add(cb);
    return () => this._stateListeners.delete(cb);
  }

  /**
   * Subscribe to background `auth/sign_path` resolutions for standalone `/api/...` URLs.
   * @param {(path: string, signedUrl: string) => void} cb
   * @returns {() => void}
   */
  onSignedUrlReady(cb) {
    this._signedUrlListeners.add(cb);
    return () => this._signedUrlListeners.delete(cb);
  }

  /**
   * Subscribe to a Home Assistant event bus type.
   * @param {string} eventType
   * @param {(data: any) => void} cb
   * @returns {() => void}
   */
  onEvent(eventType, cb) {
    if (!this._eventListeners.has(eventType)) {
      this._eventListeners.set(eventType, new Set());
    }
    const set = this._eventListeners.get(eventType);
    set.add(cb);
    return () => set.delete(cb);
  }

  /**
   * Subscribe to connection status changes.
   * @param {(status: string) => void} cb
   * @returns {() => void}
   */
  onConnectionChange(cb) {
    this._connectionListeners.add(cb);
    return () => this._connectionListeners.delete(cb);
  }

  /**
   * No-op revocation subscriber for interface parity with `SchwirlKioskClient`.
   * @param {(info: { code: number, reason: string }) => void} _cb
   * @returns {() => void}
   */
  onRevoked(_cb) {
    return () => {};
  }

  /* ---------------- Standalone Auth (OAuth2 IndieAuth) ---------------- */

  _loadAuth() {
    try {
      const raw = window.localStorage.getItem(PWA_AUTH_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") {
        return null;
      }
      if (parsed.type === "llat" || parsed.mode === "llat") {
        this._clearAuth();
        return null;
      }
      return parsed;
    } catch (_err) {
      return null;
    }
  }

  _saveAuth(authObj) {
    try {
      window.localStorage.setItem(PWA_AUTH_STORAGE_KEY, JSON.stringify(authObj));
    } catch (_err) {
      // Ignore storage quota / private mode failures.
    }
  }

  _clearAuth() {
    try {
      window.localStorage.removeItem(PWA_AUTH_STORAGE_KEY);
    } catch (_err) {
      // Ignore storage errors.
    }
  }

  /** @returns {boolean} */
  hasStandaloneAuth() {
    const auth = this._loadAuth();
    return Boolean(auth?.access_token);
  }

  _getOAuthClientId() {
    return `${window.location.origin}/`;
  }

  _getOAuthRedirectUri() {
    return `${window.location.origin}/schwirl_panel/app/index.html`;
  }

  /**
   * Initiate Home Assistant IndieAuth OAuth2 authorization code login.
   * @param {{ deviceId?: string, lock?: boolean }} [options]
   */
  startOAuthLogin({ deviceId = "", lock = false } = {}) {
    const state = generateRandomState();
    try {
      window.sessionStorage.setItem(
        OAUTH_PENDING_STORAGE_KEY,
        JSON.stringify({
          state,
          deviceId: String(deviceId || ""),
          lock: Boolean(lock),
        })
      );
    } catch (_err) {
      // Continue even if sessionStorage is restricted.
    }

    const params = new URLSearchParams({
      response_type: "code",
      client_id: this._getOAuthClientId(),
      redirect_uri: this._getOAuthRedirectUri(),
      state,
    });
    window.location.assign(`${window.location.origin}/auth/authorize?${params.toString()}`);
  }

  /**
   * Complete OAuth2 callback if `?code=...` is present in the URL.
   * Preserves `?device_id=...&lock=1` parameters stored prior to redirect.
   * @returns {Promise<{ handled: boolean, ok?: boolean, error?: string, deviceId?: string, lock?: boolean }>}
   */
  async handleOAuthCallback() {
    const url = new URL(window.location.href);
    const code = url.searchParams.get("code");
    const returnedState = url.searchParams.get("state");
    const oauthError = url.searchParams.get("error");

    if (!code && !oauthError) {
      return { handled: false };
    }

    let pending = null;
    try {
      const rawPending = window.sessionStorage.getItem(OAUTH_PENDING_STORAGE_KEY);
      if (rawPending) {
        pending = JSON.parse(rawPending);
      }
      window.sessionStorage.removeItem(OAUTH_PENDING_STORAGE_KEY);
    } catch (_err) {
      pending = null;
    }

    const deviceId = pending?.deviceId || url.searchParams.get("device_id") || "";
    const lock = Boolean(pending?.lock) || url.searchParams.get("lock") === "1";

    const cleanUrl = new URL(window.location.pathname, window.location.origin);
    if (deviceId) cleanUrl.searchParams.set("device_id", deviceId);
    if (lock) cleanUrl.searchParams.set("lock", "1");
    window.history.replaceState({}, document.title, cleanUrl.toString());

    if (oauthError) {
      return { handled: true, ok: false, error: oauthError, deviceId, lock };
    }

    if (!pending?.state || !returnedState || pending.state !== returnedState) {
      return { handled: true, ok: false, error: "OAuth state mismatch", deviceId, lock };
    }

    const body = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: this._getOAuthClientId(),
    });

    const resp = await fetch(`${window.location.origin}/auth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });

    if (!resp.ok) {
      return {
        handled: true,
        ok: false,
        error: `HTTP ${resp.status}`,
        deviceId,
        lock,
      };
    }

    const tokenPayload = await resp.json();
    const expiresInSec = Number(tokenPayload.expires_in) || 1800;
    this._saveAuth({
      mode: "oauth",
      access_token: tokenPayload.access_token,
      refresh_token: tokenPayload.refresh_token || null,
      expires_at: Date.now() + expiresInSec * 1000,
      ha_url: window.location.origin,
    });

    return { handled: true, ok: true, deviceId, lock };
  }

  async _refreshOAuthToken(auth) {
    if (!auth?.refresh_token) {
      this._clearAuth();
      this._setConnectionStatus("auth_error");
      throw new Error("Missing refresh token");
    }
    const body = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: auth.refresh_token,
      client_id: this._getOAuthClientId(),
    });
    let resp;
    try {
      resp = await fetch(`${window.location.origin}/auth/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body.toString(),
      });
    } catch (netErr) {
      if (this.hasStandaloneAuth()) {
        this._setConnectionStatus("reconnecting");
        this._scheduleReconnect();
      } else {
        this._setConnectionStatus("auth_error");
      }
      throw netErr;
    }
    if (!resp.ok) {
      if (resp.status === 400 || resp.status === 401 || resp.status === 403) {
        this._clearAuth();
        this._setConnectionStatus("auth_error");
      } else if (this.hasStandaloneAuth()) {
        this._setConnectionStatus("reconnecting");
        this._scheduleReconnect();
      } else {
        this._setConnectionStatus("auth_error");
      }
      throw new Error(`Token refresh failed (${resp.status})`);
    }
    const data = await resp.json();
    const expiresInSec = Number(data.expires_in) || 1800;
    const updated = {
      ...auth,
      access_token: data.access_token,
      refresh_token: data.refresh_token || auth.refresh_token,
      expires_at: Date.now() + expiresInSec * 1000,
    };
    this._saveAuth(updated);
    return updated.access_token;
  }

  async _ensureAccessToken() {
    const auth = this._loadAuth();
    if (!auth?.access_token) {
      return null;
    }
    if (
      auth.refresh_token &&
      Number.isFinite(auth.expires_at) &&
      Date.now() >= auth.expires_at - TOKEN_REFRESH_MARGIN_MS
    ) {
      return await this._refreshOAuthToken(auth);
    }
    return auth.access_token;
  }

  /* ---------------- Standalone WebSocket Transport ---------------- */

  /**
   * Connect (or reuse active connection) to Home Assistant WebSocket in standalone PWA mode.
   * @returns {Promise<boolean>}
   */
  async connectStandalone() {
    if (this._destroyed) {
      return false;
    }
    if (this._ws && this._ws.readyState === WebSocket.OPEN && this._connectionStatus === "connected") {
      return true;
    }
    if (this._connectPromise) {
      return this._connectPromise;
    }

    if (this._reconnectTimer !== null) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }

    let accessToken;
    try {
      accessToken = await this._ensureAccessToken();
    } catch (_err) {
      if (this.hasStandaloneAuth()) {
        this._setConnectionStatus("reconnecting");
        this._scheduleReconnect();
      } else {
        this._setConnectionStatus("auth_error");
      }
      return false;
    }

    if (!accessToken) {
      this._setConnectionStatus("auth_required");
      return false;
    }

    this._setConnectionStatus(this._reconnectAttempt > 0 ? "reconnecting" : "connecting");

    this._connectPromise = new Promise((resolve, reject) => {
      const wsProto = window.location.protocol === "https:" ? "wss:" : "ws:";
      const wsUrl = `${wsProto}//${window.location.host}/api/websocket`;
      const ws = new WebSocket(wsUrl);
      this._ws = ws;
      let settled = false;

      const settleResolve = (val) => {
        if (!settled) {
          settled = true;
          this._connectPromise = null;
          resolve(val);
        }
      };

      const settleReject = (err) => {
        if (!settled) {
          settled = true;
          this._connectPromise = null;
          reject(err);
        }
      };

      ws.onmessage = async (event) => {
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch (_err) {
          return;
        }

        if (msg.type === "auth_required") {
          try {
            const latestToken = await this._ensureAccessToken();
            if (!latestToken) {
              this._setConnectionStatus("auth_required");
              try {
                ws.close();
              } catch (_closeErr) {
                // Ignore close errors.
              }
              settleReject(new Error("Authentication required"));
              return;
            }
            ws.send(JSON.stringify({ type: "auth", access_token: latestToken }));
          } catch (err) {
            if (this.hasStandaloneAuth()) {
              this._setConnectionStatus("reconnecting");
              this._scheduleReconnect();
            } else {
              this._setConnectionStatus("auth_error");
            }
            try {
              ws.close();
            } catch (_closeErr) {
              // Ignore close errors.
            }
            settleReject(err);
          }
          return;
        }

        if (msg.type === "auth_invalid") {
          this._clearAuth();
          this._setConnectionStatus("auth_error");
          ws.close();
          settleReject(new Error(msg.message || "Invalid authentication"));
          return;
        }

        if (msg.type === "auth_ok") {
          try {
            const statesList = await this._sendRawWs({ type: "get_states" });
            if (Array.isArray(statesList)) {
              const map = {};
              for (const st of statesList) {
                if (st?.entity_id) {
                  map[st.entity_id] = st;
                }
              }
              this._states = map;
              this._notifyStates(null);
            }
            const subTypes = [
              "state_changed",
              "schwirl_config_updated",
              "kiosk_doorbell_ring",
              "schwirl_alert",
            ];
            await Promise.all(
              subTypes.map((eventType) =>
                this._sendRawWs({ type: "subscribe_events", event_type: eventType })
              )
            );
            this._reconnectAttempt = 0;
            this._setConnectionStatus("connected");
            settleResolve(true);
          } catch (err) {
            try {
              ws.close();
            } catch (_closeErr) {
              // Ignore close errors.
            }
            settleReject(err);
          }
          return;
        }

        if (msg.type === "result") {
          const pending = this._pendingRequests.get(msg.id);
          if (pending) {
            this._pendingRequests.delete(msg.id);
            if (msg.success) {
              pending.resolve(msg.result);
            } else {
              const errMsg = msg.error?.message || msg.error?.code || "WebSocket command failed";
              pending.reject(new Error(errMsg));
            }
          }
          return;
        }

        if (msg.type === "event" && msg.event) {
          const evtType = msg.event.event_type;
          const evtData = msg.event.data || {};
          if (evtType === "state_changed") {
            const entityId = evtData.entity_id;
            if (entityId) {
              if (evtData.new_state) {
                this._states = { ...this._states, [entityId]: evtData.new_state };
              } else {
                const next = { ...this._states };
                delete next[entityId];
                this._states = next;
              }
              this._notifyStates(new Set([entityId]));
            }
          } else if (evtType) {
            this._notifyEvent(evtType, evtData);
          }
        }
      };

      ws.onerror = () => {
        // Close handler manages reconnect scheduling.
      };

      ws.onclose = () => {
        if (this._ws === ws) {
          this._ws = null;
        }
        for (const pending of this._pendingRequests.values()) {
          pending.reject(new Error("WebSocket closed"));
        }
        this._pendingRequests.clear();

        if (!settled) {
          settleReject(new Error("WebSocket connection closed before ready"));
        }

        if (
          !this._destroyed &&
          this._connectionStatus !== "auth_error" &&
          this._connectionStatus !== "auth_required"
        ) {
          this._scheduleReconnect();
        }
      };
    });

    return this._connectPromise;
  }

  _scheduleReconnect() {
    if (this._destroyed || this._reconnectTimer !== null) {
      return;
    }
    const idx = Math.min(this._reconnectAttempt, RECONNECT_DELAYS_MS.length - 1);
    const delayMs = RECONNECT_DELAYS_MS[idx];
    this._reconnectAttempt += 1;
    this._setConnectionStatus("reconnecting");
    this._reconnectTimer = window.setTimeout(() => {
      this._reconnectTimer = null;
      this.connectStandalone().catch(() => {
        // Reconnect loop handles retries via onclose.
      });
    }, delayMs);
  }

  _sendRawWs(payload) {
    return new Promise((resolve, reject) => {
      if (!this._ws || this._ws.readyState !== WebSocket.OPEN) {
        reject(new Error("WebSocket not connected"));
        return;
      }
      const id = this._wsMsgId;
      this._wsMsgId += 1;
      this._pendingRequests.set(id, { resolve, reject });
      try {
        this._ws.send(JSON.stringify({ id, ...payload }));
      } catch (err) {
        this._pendingRequests.delete(id);
        reject(err);
      }
    });
  }

  /* ---------------- Public Dashboard API ---------------- */

  /**
   * Send a Home Assistant WebSocket command in either HA panel or standalone PWA mode.
   * @param {Record<string, any>} payload
   * @returns {Promise<any>}
   */
  async callWS(payload) {
    if (this._hass) {
      return await this._hass.callWS(payload);
    }
    await this.connectStandalone();
    return await this._sendRawWs(payload);
  }

  /**
   * Fetch user-filtered Schwirl dashboard bootstrap config, PIN flags, and Music Assistant entries.
   * @returns {Promise<any>}
   */
  async bootstrap() {
    return await this.callWS({ type: "schwirl/dashboard/bootstrap" });
  }

  /**
   * Invoke a Home Assistant service, routing through `schwirl/dashboard/call_service`
   * when entity-scope enforcement is active.
   * @param {{
   *   deviceId?: string,
   *   domain: string,
   *   service: string,
   *   serviceData?: Record<string, any>,
   *   target?: Record<string, any>|null,
   *   returnResponse?: boolean,
   *   enforceScope?: boolean
   * }} options
   * @returns {Promise<any>}
   */
  async callService({
    deviceId = "",
    domain,
    service,
    serviceData = {},
    target = null,
    returnResponse = false,
    enforceScope = false,
  }) {
    const msg = enforceScope
      ? {
          type: "schwirl/dashboard/call_service",
          device_id: deviceId,
          domain,
          service,
          service_data: serviceData || {},
        }
      : {
          type: "call_service",
          domain,
          service,
          service_data: serviceData || {},
        };
    if (target) msg.target = target;
    if (returnResponse) msg.return_response = true;
    const res = await this.callWS(msg);
    if (returnResponse && res && typeof res === "object" && "response" in res) {
      return res.response;
    }
    return res;
  }

  /**
   * Verify a Kiosk Unlock PIN against the server-side PBKDF2-HMAC-SHA256 rate-limited verifier.
   * @param {string} pin
   * @param {string|null} [deviceId]
   * @returns {Promise<{ valid: boolean, locked_seconds: number, configured: boolean }>}
   */
  async verifyPin(pin, deviceId = null) {
    const msg = {
      type: "schwirl/verify_pin",
      pin: String(pin ?? ""),
    };
    if (deviceId) {
      msg.device_id = deviceId;
    }
    return await this.callWS(msg);
  }

  /**
   * Emit a `schwirl_panel_heartbeat` event so Home Assistant tracks panel online status.
   * @param {string} deviceId
   * @param {Record<string, any>} [metadata]
   */
  async sendHeartbeat(deviceId, metadata = {}) {
    if (!deviceId) {
      return;
    }
    const eventData = {
      device_id: deviceId,
      app_version: "0.7.0-web",
      ...metadata,
    };
    try {
      await this.callWS({
        type: "fire_event",
        event_type: "schwirl_panel_heartbeat",
        event_data: eventData,
      });
      return;
    } catch (_wsErr) {
      // Fall back to REST event endpoint when fire_event WS is restricted.
    }

    if (this._hass && typeof this._hass.callApi === "function") {
      await this._hass.callApi("POST", "events/schwirl_panel_heartbeat", eventData);
      return;
    }

    const token = await this._ensureAccessToken();
    if (!token) return;
    await fetch(`${window.location.origin}/api/events/schwirl_panel_heartbeat`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(eventData),
    });
  }

  /**
   * Query `calendar.get_events` concurrently for one or more calendar entity IDs
   * with per-source fault isolation.
   * @param {string} deviceId
   * @param {string[]} entityIds
   * @param {string} startIso
   * @param {string} endIso
   * @param {boolean} [enforceScope]
   * @returns {Promise<{ eventsByEntity: Record<string, any>, failedSources: Record<string, string> }>}
   */
  async fetchCalendarEvents(deviceId, entityIds, startIso, endIso, enforceScope = false) {
    const ids = Array.isArray(entityIds)
      ? entityIds.filter((id) => typeof id === "string" && id.trim())
      : [];
    const eventsByEntity = {};
    const failedSources = {};

    await Promise.allSettled(
      ids.map(async (entityId) => {
        try {
          const result = await this.callService({
            deviceId,
            domain: "calendar",
            service: "get_events",
            serviceData: {
              start_date_time: startIso,
              end_date_time: endIso,
            },
            target: { entity_id: entityId },
            returnResponse: true,
            enforceScope,
          });
          eventsByEntity[entityId] = result ?? {};
        } catch (err) {
          failedSources[entityId] = err?.message || "Calendar query failed";
        }
      })
    );

    return { eventsByEntity, failedSources };
  }

  /**
   * Request an HLS camera stream URL via Home Assistant WebSocket (`camera/stream`).
   * @param {string} entityId
   * @returns {Promise<{ url?: string }>}
   */
  async requestCameraStream(entityId) {
    return await this.callWS({
      type: "camera/stream",
      entity_id: entityId,
    });
  }

  _toOriginUrl(normalizedPath) {
    if (typeof window !== "undefined" && window.location?.origin) {
      return `${window.location.origin}${normalizedPath}`;
    }
    return normalizedPath;
  }

  /**
   * Sign a Home Assistant `/api/...` path for standalone PWA access using `auth/sign_path`
   * and cache the signed path for 240 seconds.
   * @param {string} path
   * @returns {Promise<string>}
   */
  async signPath(path) {
    if (this._destroyed || typeof path !== "string" || !path.trim()) {
      return "";
    }
    const trimmed = path.trim();
    if (/^(https?:|data:|blob:)/i.test(trimmed)) {
      return trimmed;
    }
    const normalized = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
    if (this._hass) {
      return this._toOriginUrl(normalized);
    }

    const cached = this._signedUrlCache.get(normalized);
    if (cached && cached.expiresAt > Date.now()) {
      return this._toOriginUrl(cached.signedPath);
    }
    if (this._signingInFlight.has(normalized)) {
      return await this._signingInFlight.get(normalized);
    }

    const signPromise = (async () => {
      try {
        const res = await this.callWS({
          type: "auth/sign_path",
          path: normalized,
          expires: 300,
        });
        const signedPath =
          typeof res?.path === "string" && res.path.trim() ? res.path.trim() : "";
        if (!signedPath) {
          return "";
        }
        this._signedUrlCache.set(normalized, {
          signedPath,
          expiresAt: Date.now() + SIGNED_URL_TTL_MS,
        });
        const fullUrl = this._toOriginUrl(signedPath);
        if (!this._destroyed) {
          this._notifySignedUrlReady(normalized, fullUrl);
        }
        return fullUrl;
      } finally {
        this._signingInFlight.delete(normalized);
      }
    })();

    this._signingInFlight.set(normalized, signPromise);
    return await signPromise;
  }

  /**
   * Resolve a Home Assistant relative path (such as `/api/camera_proxy/...` or `entity_picture`).
   * In standalone mode, `/api/...` paths without an embedded `token=` or `authSig=` are signed
   * asynchronously via `auth/sign_path` (returning `""` until cached so `<img>` never fires a 401).
   * @param {string|null|undefined} path
   * @returns {string}
   */
  getAuthUrl(path) {
    if (typeof path !== "string" || !path.trim()) {
      return "";
    }
    const trimmed = path.trim();
    if (/^(https?:|data:|blob:)/i.test(trimmed)) {
      return trimmed;
    }
    const normalized = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
    if (/[?&](?:token|authSig)=/i.test(normalized)) {
      return this._toOriginUrl(normalized);
    }
    if (this._hass) {
      return this._toOriginUrl(normalized);
    }
    if (normalized.startsWith("/api/")) {
      const cached = this._signedUrlCache.get(normalized);
      if (cached && cached.expiresAt > Date.now()) {
        return this._toOriginUrl(cached.signedPath);
      }
      if (cached) {
        this._signedUrlCache.delete(normalized);
      }
      if (!this._destroyed && this.hasStandaloneAuth()) {
        this.signPath(normalized).catch(() => {
          // Keep returning "" until next render or successful signing.
        });
      }
      return "";
    }
    return this._toOriginUrl(normalized);
  }

  /**
   * Clear standalone credentials and close WebSocket connections.
   */
  logout() {
    if (this._reconnectTimer !== null) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
    this._clearAuth();
    this._signedUrlCache.clear();
    this._signingInFlight.clear();
    this._prevHassStates = null;
    try {
      window.sessionStorage.removeItem(OAUTH_PENDING_STORAGE_KEY);
    } catch (_err) {
      // Ignore storage errors.
    }
    if (this._ws) {
      try {
        this._ws.close();
      } catch (_err) {
        // Ignore close errors.
      }
      this._ws = null;
    }
    this._states = {};
    this._setConnectionStatus("auth_required");
  }

  /** @returns {boolean} */
  isDestroyed() {
    return this._destroyed;
  }

  /**
   * Tear down all listeners, timers, and sockets when the dashboard unmounts.
   */
  destroy() {
    this._destroyed = true;
    if (this._reconnectTimer !== null) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
    this._clearHaSubscriptions();
    for (const pending of this._pendingRequests.values()) {
      try {
        pending.reject(new Error("SchwirlHaClient destroyed"));
      } catch (_err) {
        // Ignore rejection handler errors.
      }
    }
    this._pendingRequests.clear();
    if (this._ws) {
      try {
        this._ws.close();
      } catch (_err) {
        // Ignore close errors.
      }
      this._ws = null;
    }
    this._stateListeners.clear();
    this._eventListeners.clear();
    this._connectionListeners.clear();
    this._signedUrlListeners.clear();
    this._signedUrlCache.clear();
    this._signingInFlight.clear();
  }
}
