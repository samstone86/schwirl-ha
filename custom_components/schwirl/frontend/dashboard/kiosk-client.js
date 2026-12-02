/**
 * Isolated Kiosk WebSocket & Pairing transport client for Schwirl Web/PWA displays.
 * Exposes the exact same public dashboard interface as `SchwirlHaClient` without
 * holding any Home Assistant user login credentials.
 */

const KIOSK_TOKEN_STORAGE_KEY = "schwirl_kiosk_device_token";
const RECONNECT_DELAYS_MS = [1000, 2000, 4000, 8000, 15000, 30000];

export class SchwirlKioskClient {
  constructor() {
    this.mode = "kiosk";

    this._ws = null;
    this._wsMsgId = 1;
    this._pendingRequests = new Map();
    this._connectPromise = null;
    this._reconnectTimer = null;
    this._reconnectAttempt = 0;
    this._destroyed = false;
    this._revoked = false;

    this._device = SchwirlKioskClient.getStoredPairing()?.device || null;
    this._states = {};
    this._connectionStatus = "disconnected";
    this._stateListeners = new Set();
    this._eventListeners = new Map();
    this._connectionListeners = new Set();
    this._revokedListeners = new Set();
  }

  /* ---------------- Static Pairing Storage & HTTP Handshake ---------------- */

  /**
   * Redeem a single-use pairing code via `POST /api/schwirl/kiosk/pair`
   * and store `{ token, device }` in `localStorage`.
   * @param {string} code
   * @param {string} [clientName]
   * @returns {Promise<{ token: string, device: Record<string, any> }>}
   */
  static async pair(code, clientName = "") {
    const origin =
      typeof window !== "undefined" && window.location?.origin
        ? window.location.origin
        : "";
    const resp = await fetch(`${origin}/api/schwirl/kiosk/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code: String(code ?? "").trim(),
        client_name: String(clientName ?? "").trim(),
      }),
    });

    if (!resp.ok) {
      let payload = null;
      try {
        payload = await resp.json();
      } catch (_err) {
        payload = null;
      }
      const msg = payload?.message || payload?.error || `HTTP ${resp.status}`;
      const err = new Error(String(msg));
      err.status = resp.status;
      err.code = payload?.error || "";
      throw err;
    }

    const data = await resp.json();
    if (!data?.token || typeof data.token !== "string") {
      throw new Error("Invalid pairing response from server");
    }

    try {
      window.localStorage.setItem(
        KIOSK_TOKEN_STORAGE_KEY,
        JSON.stringify({
          token: data.token,
          device: data.device || null,
        })
      );
    } catch (_err) {
      // Ignore storage quota / private mode failures.
    }

    return data;
  }

  /** @returns {boolean} */
  static hasStoredToken() {
    const pairing = SchwirlKioskClient.getStoredPairing();
    return Boolean(pairing?.token);
  }

  /** @returns {{ token: string, device: Record<string, any>|null }|null} */
  static getStoredPairing() {
    try {
      const raw = window.localStorage.getItem(KIOSK_TOKEN_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (
        parsed &&
        typeof parsed === "object" &&
        typeof parsed.token === "string" &&
        parsed.token
      ) {
        return {
          token: parsed.token,
          device: parsed.device && typeof parsed.device === "object" ? parsed.device : null,
        };
      }
      return null;
    } catch (_err) {
      return null;
    }
  }

  static clearStoredToken() {
    try {
      window.localStorage.removeItem(KIOSK_TOKEN_STORAGE_KEY);
    } catch (_err) {
      // Ignore storage errors.
    }
  }

  /* ---------------- Internal Dispatchers ---------------- */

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

  _notifyRevoked(info) {
    for (const cb of this._revokedListeners) {
      try {
        cb(info);
      } catch (_err) {
        // Keep listener dispatch isolated.
      }
    }
  }

  _handleRevocation(code, reason) {
    if (this._revoked) {
      return;
    }
    this._revoked = true;
    if (this._reconnectTimer !== null) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
    SchwirlKioskClient.clearStoredToken();
    this._device = null;
    this._states = {};
    this._setConnectionStatus("revoked");
    this._notifyRevoked({ code, reason });
  }

  _detachAndCloseWs(ws) {
    if (!ws) return;
    ws.onmessage = null;
    ws.onerror = null;
    ws.onclose = null;
    try {
      ws.close();
    } catch (_err) {
      // Ignore close errors.
    }
  }

  _rejectPending(reasonMessage) {
    for (const pending of this._pendingRequests.values()) {
      try {
        pending.reject(new Error(reasonMessage));
      } catch (_err) {
        // Ignore rejection handler errors.
      }
    }
    this._pendingRequests.clear();
  }

  /* ---------------- Status & Subscriptions ---------------- */

  /** @returns {string} */
  getConnectionStatus() {
    return this._connectionStatus;
  }

  /** @returns {Record<string, any>} */
  getStates() {
    return this._states;
  }

  /** @returns {Record<string, any>|null} */
  getDevice() {
    return this._device || SchwirlKioskClient.getStoredPairing()?.device || null;
  }

  /** @returns {boolean} */
  isDestroyed() {
    return this._destroyed;
  }

  /**
   * Subscribe to scoped state map updates.
   * @param {(states: Record<string, any>, changedIds: Set<string>|null) => void} cb
   * @returns {() => void}
   */
  onStateChange(cb) {
    this._stateListeners.add(cb);
    return () => this._stateListeners.delete(cb);
  }

  /**
   * Subscribe to scoped kiosk events (`kiosk_doorbell_ring`, `schwirl_alert`, `schwirl_config_updated`, `profile_removed`).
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
   * No-op signed-URL subscriber for interface parity with `SchwirlHaClient`.
   * @param {(path: string, signedUrl: string) => void} _cb
   * @returns {() => void}
   */
  onSignedUrlReady(_cb) {
    return () => {};
  }

  /**
   * Subscribe to device revocation or bound-profile deletion notifications.
   * @param {(info: { code: number, reason: string }) => void} cb
   * @returns {() => void}
   */
  onRevoked(cb) {
    this._revokedListeners.add(cb);
    return () => this._revokedListeners.delete(cb);
  }

  /* ---------------- WebSocket Transport ---------------- */

  /**
   * Connect (or reuse active connection) to the isolated Schwirl Kiosk WebSocket relay.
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

    const pairing = SchwirlKioskClient.getStoredPairing();
    const token = pairing?.token || "";
    if (!token) {
      this._setConnectionStatus("auth_required");
      return false;
    }
    if (pairing?.device) {
      this._device = pairing.device;
    }

    this._revoked = false;
    this._setConnectionStatus(this._reconnectAttempt > 0 ? "reconnecting" : "connecting");

    this._connectPromise = new Promise((resolve, reject) => {
      const wsProto = window.location.protocol === "https:" ? "wss:" : "ws:";
      const wsUrl = `${wsProto}//${window.location.host}/api/schwirl/kiosk/ws`;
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
          const latestToken = SchwirlKioskClient.getStoredPairing()?.token || token;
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
          ws.send(JSON.stringify({ type: "auth", token: latestToken }));
          return;
        }

        if (msg.type === "auth_invalid") {
          this._handleRevocation(4401, msg.message || "auth_invalid");
          try {
            ws.close();
          } catch (_closeErr) {
            // Ignore close errors.
          }
          settleReject(new Error(msg.message || "Invalid device token"));
          return;
        }

        if (msg.type === "auth_ok") {
          if (msg.device && typeof msg.device === "object") {
            this._device = msg.device;
            try {
              const current = SchwirlKioskClient.getStoredPairing();
              if (current?.token) {
                window.localStorage.setItem(
                  KIOSK_TOKEN_STORAGE_KEY,
                  JSON.stringify({ token: current.token, device: msg.device })
                );
              }
            } catch (_err) {
              // Ignore storage errors.
            }
          }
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
            await this._sendRawWs({ type: "subscribe" });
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
              const err = new Error(errMsg);
              if (msg.error?.code) {
                err.code = msg.error.code;
              }
              pending.reject(err);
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
          } else if (evtType === "profile_removed") {
            this._notifyEvent("profile_removed", evtData);
            this._handleRevocation(4404, "profile_removed");
            try {
              ws.close();
            } catch (_closeErr) {
              // Ignore close errors.
            }
            settleReject(new Error("Bound profile removed"));
          } else if (evtType) {
            this._notifyEvent(evtType, evtData);
          }
        }
      };

      ws.onerror = () => {
        // Close handler manages reconnect scheduling.
      };

      ws.onclose = (event) => {
        if (this._ws === ws) {
          this._ws = null;
        }
        this._rejectPending("WebSocket closed");

        const closeCode = Number(event?.code) || 0;
        if (closeCode === 4401 || closeCode === 4404) {
          this._handleRevocation(
            closeCode,
            event?.reason || (closeCode === 4401 ? "auth_invalid" : "profile_removed")
          );
        }

        if (!settled) {
          settleReject(new Error("WebSocket connection closed before ready"));
        }

        if (
          !this._destroyed &&
          !this._revoked &&
          this._connectionStatus !== "revoked" &&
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
    if (this._destroyed || this._revoked || this._reconnectTimer !== null) {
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
   * Send a command over the isolated kiosk WebSocket connection.
   * @param {Record<string, any>} payload
   * @returns {Promise<any>}
   */
  async callWS(payload) {
    await this.connectStandalone();
    return await this._sendRawWs(payload);
  }

  /**
   * Fetch the single-profile sanitized kiosk bootstrap payload.
   * @returns {Promise<any>}
   */
  async bootstrap() {
    return await this.callWS({ type: "bootstrap" });
  }

  /**
   * Invoke a Home Assistant service within the kiosk profile's entity scope.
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
    domain,
    service,
    serviceData = {},
    target = null,
    returnResponse = false,
  }) {
    const res = await this.callWS({
      type: "call_service",
      domain,
      service,
      service_data: serviceData || {},
      target: target || {},
      return_response: Boolean(returnResponse),
    });
    if (returnResponse) {
      return res?.response ?? res;
    }
    return res;
  }

  /**
   * Verify a Kiosk Unlock PIN against the server-side verifier.
   * @param {string} pin
   * @param {string|null} [_deviceId]
   * @returns {Promise<{ valid: boolean, locked_seconds: number, configured: boolean }>}
   */
  async verifyPin(pin, _deviceId = null) {
    return await this.callWS({
      type: "verify_pin",
      pin: String(pin ?? ""),
    });
  }

  /**
   * Emit a presence heartbeat for the bound kiosk device profile.
   * @param {string} _deviceId
   * @param {Record<string, any>} [metadata]
   */
  async sendHeartbeat(_deviceId, metadata = {}) {
    await this.callWS({
      type: "heartbeat",
      metadata: {
        app_version: "0.7.0-web",
        ...(metadata && typeof metadata === "object" ? metadata : {}),
      },
    });
  }

  /**
   * Query `calendar.get_events` concurrently for one or more calendar entity IDs.
   * @param {string} _deviceId
   * @param {string[]} entityIds
   * @param {string} startIso
   * @param {string} endIso
   * @returns {Promise<{ eventsByEntity: Record<string, any>, failedSources: Record<string, string> }>}
   */
  async fetchCalendarEvents(_deviceId, entityIds, startIso, endIso) {
    const ids = Array.isArray(entityIds)
      ? entityIds.filter((id) => typeof id === "string" && id.trim())
      : [];
    const eventsByEntity = {};
    const failedSources = {};

    await Promise.allSettled(
      ids.map(async (entityId) => {
        try {
          const result = await this.callService({
            domain: "calendar",
            service: "get_events",
            serviceData: {
              start_date_time: startIso,
              end_date_time: endIso,
            },
            target: { entity_id: entityId },
            returnResponse: true,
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
   * Request a scoped HLS camera stream URL via the kiosk WebSocket relay.
   * @param {string} entityId
   * @returns {Promise<{ url?: string }>}
   */
  async requestCameraStream(entityId) {
    return await this.callWS({
      type: "camera_stream",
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
   * Safe URL resolver for isolated kiosk mode (no HA user token available).
   * Allows `http(s):`, `data:`, `blob:`, or relative paths carrying `token=`/`authSig=`;
   * returns `""` for unsigned `/api/...` paths so `<img>` never fires a 401.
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
    if (normalized.startsWith("/api/")) {
      return "";
    }
    return this._toOriginUrl(normalized);
  }

  /**
   * Signing is unavailable in isolated kiosk mode; returns `""` safely.
   * @returns {Promise<string>}
   */
  async signPath() {
    return "";
  }

  /**
   * Clear stored pairing credentials and close the kiosk WebSocket.
   */
  logout() {
    if (this._reconnectTimer !== null) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
    this._connectPromise = null;
    SchwirlKioskClient.clearStoredToken();
    this._device = null;
    this._revoked = false;
    this._rejectPending("Kiosk client logged out");
    if (this._ws) {
      const ws = this._ws;
      this._ws = null;
      this._detachAndCloseWs(ws);
    }
    this._states = {};
    this._setConnectionStatus("disconnected");
  }

  /**
   * Tear down all listeners, timers, pending promises, and sockets.
   */
  destroy() {
    this._destroyed = true;
    if (this._reconnectTimer !== null) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
    this._connectPromise = null;
    this._rejectPending("SchwirlKioskClient destroyed");
    if (this._ws) {
      const ws = this._ws;
      this._ws = null;
      this._detachAndCloseWs(ws);
    }
    this._stateListeners.clear();
    this._eventListeners.clear();
    this._connectionListeners.clear();
    this._revokedListeners.clear();
  }
}
