import { useControllersStore } from "../stores/controllersStore";
import { useAuthStore } from "../stores/authStore";
import {
  retryDelay,
  requestTimeout,
  maxRetries,
} from "../stores/storeConstants";

export class ApiService {
  constructor() {
    this._controllersStore = null;
    // Track active requests per controller to prevent overwhelming them
    this._activeRequests = new Map(); // ip_address -> Set of active request promises
    this._requestQueue = new Map(); // ip_address -> Array of queued requests
    this._infoEndpointPreference = new Map(); // controllerKey -> "v2" | "legacy"
    // Controllers (by key) that have answered 401 and therefore require the
    // Authorization header. We only attach credentials to these so that
    // unsecured controllers - or controllers running firmware whose CORS
    // preflight rejects the Authorization header - keep working.
    this._authRequiredControllers = new Set();

    // Track unique in-flight/queued requests: ip_address -> Map(requestKey -> Promise)
    this._inFlightRequests = new Map();

    // Keep payloads below a conservative MTU budget to reduce pressure on ESP8266.
    this._chunking = {
      maxPayloadBytes: 1200,
      interChunkDelayMs: 75,
    };
  }

  _getRequestKey(endpoint, options = {}) {
    const method = (options.method || "GET").toUpperCase();
    const bodyStr = options.body ? JSON.stringify(options.body) : "";
    return `${method}:${endpoint}:${bodyStr}`;
  }

  _getControllerKey(controller = null) {
    const targetController =
      controller || this.controllersStore.currentController;

    if (!targetController) {
      return "__default__";
    }

    let resolvedIp = targetController.ip_address;

    // Normalize aliases to the actual current IP address
    if (["self", "current"].includes(resolvedIp)) {
      resolvedIp = this.controllersStore.currentController?.ipAddress;
    }

    // Fallback order: resolved IP (or mapped IP) -> hostname -> default
    return String(resolvedIp || targetController.hostname || "__default__");
  }
  _getInfoEndpointPreference(controller = null) {
    return this._infoEndpointPreference.get(this._getControllerKey(controller));
  }

  _controllerRequiresAuth(controller = null) {
    return this._authRequiredControllers.has(
      this._getControllerKey(controller),
    );
  }

  _markControllerRequiresAuth(controller = null) {
    this._authRequiredControllers.add(this._getControllerKey(controller));
  }

  _setInfoEndpointPreference(controller = null, preference) {
    const key = this._getControllerKey(controller);
    this._infoEndpointPreference.set(key, preference);
  }

  get controllersStore() {
    if (!this._controllersStore) {
      this._controllersStore = useControllersStore();
    }
    return this._controllersStore;
  }

  /**
   * Ensure only one request per controller at a time
   */
  async _queueRequest(controllerIp, requestFn) {
    console.log(`Queueing request for controller ${controllerIp}`);
    // If no active requests for this controller, execute immediately
    if (
      !this._activeRequests.has(controllerIp) ||
      this._activeRequests.get(controllerIp).size === 0
    ) {
      this._activeRequests.set(controllerIp, new Set());

      const promise = requestFn();
      this._activeRequests.get(controllerIp).add(promise);

      try {
        const result = await promise;
        return result;
      } finally {
        this._activeRequests.get(controllerIp).delete(promise);
        // Process next queued request if any
        this._processQueue(controllerIp);
      }
    } else {
      // Queue the request and wait
      return new Promise((resolve, reject) => {
        if (!this._requestQueue.has(controllerIp)) {
          this._requestQueue.set(controllerIp, []);
        }
        this._requestQueue
          .get(controllerIp)
          .push({ requestFn, resolve, reject });
      });
    }
  }

  _processQueue(controllerIp) {
    const queue = this._requestQueue.get(controllerIp);
    if (!queue || queue.length === 0) return;

    const { requestFn, resolve, reject } = queue.shift();

    const promise = requestFn();
    if (!this._activeRequests.has(controllerIp)) {
      this._activeRequests.set(controllerIp, new Set());
    }
    this._activeRequests.get(controllerIp).add(promise);

    promise
      .then(resolve)
      .catch(reject)
      .finally(() => {
        this._activeRequests.get(controllerIp).delete(promise);
        this._processQueue(controllerIp);
      });
  }

  /**
   * Unified API fetch method with controller selection and retry logic
   * @param {string} endpoint - The API endpoint to call
   * @param {Object|null} controller - Specific controller to use, defaults to currentController
   * @param {Object} options - Request options (method, body, headers, etc.)
   * @param {number} retryCount - Current retry count (internal use)
   * @param {number} timeoutMs - Request timeout in milliseconds
   * @returns {Promise<{jsonData: any, error: any, status: number}>}
   */
  async fetchApi(
    endpoint,
    controller = null,
    options = {},
    retryCount = 0,
    timeoutMs = requestTimeout,
  ) {
    console.log(
      `fetchApi called for endpoint: ${endpoint}, controller: ${controller?.ip_address || "current"}, retryCount: ${retryCount}, timeoutMs: ${timeoutMs}`, //[cite: 15]
    );
    const targetController =
      controller || this.controllersStore.currentController; //[cite: 15]

    if (!targetController) {
      return {
        jsonData: null,
        error: { message: "No controller available" },
        status: null,
      };
    }

    const controllerIp = targetController.ip_address;
    const requestKey = this._getRequestKey(endpoint, options);

    // Initialize tracking map for this controller if it doesn't exist
    if (!this._inFlightRequests.has(controllerIp)) {
      this._inFlightRequests.set(controllerIp, new Map());
    }

    const controllerInFlight = this._inFlightRequests.get(controllerIp);

    // If an identical request is already active or queued, share the promise
    if (controllerInFlight.has(requestKey)) {
      console.log(
        `[ApiService] Coalescing duplicate request for: ${requestKey}`,
      );
      return controllerInFlight.get(requestKey);
    }

    // Queue and execute the request as usual[cite: 15]
    const promise = this._queueRequest(controllerIp, () =>
      this._executeApi(
        endpoint,
        targetController,
        options,
        retryCount,
        timeoutMs,
      ),
    );

    // Store the promise so subsequent identical requests can attach to it
    controllerInFlight.set(requestKey, promise);

    // Remove the request signature once the request cycle (including retries) is complete
    promise.finally(() => {
      controllerInFlight.delete(requestKey);
    });

    return promise;
  }

  _getEndpointPath(endpoint) {
    if (!endpoint) return "";
    return String(endpoint).split("?")[0];
  }

  _isChunkableEndpoint(endpoint) {
    const path = this._getEndpointPath(endpoint);
    return path === "data" || path === "config";
  }

  _jsonSizeBytes(value) {
    return new TextEncoder().encode(JSON.stringify(value)).length;
  }

  _splitArrayValueBySize(key, arr, maxPayloadBytes) {
    const chunks = [];
    let current = [];

    for (const item of arr) {
      const candidate = [...current, item];
      const candidatePayload = { [key]: candidate };

      if (
        current.length > 0 &&
        this._jsonSizeBytes(candidatePayload) > maxPayloadBytes
      ) {
        chunks.push({ [key]: current });
        current = [item];
      } else {
        current = candidate;
      }
    }

    if (current.length > 0) {
      chunks.push({ [key]: current });
    }

    return chunks;
  }

  _buildSparseDataUnits(payload, maxPayloadBytes = Infinity) {
    const units = [];

    for (const [key, value] of Object.entries(payload || {})) {
      if (Array.isArray(value)) {
        const isAppend = key.endsWith("[]");

        if (value.length === 0) {
          // Clear / empty-array operation — keep as-is.
          units.push({ [key]: value });
        } else if (isAppend) {
          // Key already carries append semantics (e.g. "scenes[]").
          // Split into size-limited batches to avoid oversized payloads;
          // the firmware will append each batch in turn.
          const batches = this._splitArrayValueBySize(
            key,
            value,
            maxPayloadBytes,
          );
          units.push(...batches);
        } else {
          // Regular array key — convert each item to a sparse selector patch.
          for (const item of value) {
            const id = item?.id;
            if (id !== undefined && id !== null && id !== "") {
              units.push({ [`${key}[id=${id}]`]: item });
            } else {
              // Fallback for entries without id: append semantics.
              units.push({ [`${key}[]`]: [item] });
            }
          }
        }
      } else {
        units.push({ [key]: value });
      }
    }

    return units;
  }

  _buildPayloadChunks(payload, maxPayloadBytes, endpointPath = "") {
    if (
      !payload ||
      typeof payload !== "object" ||
      Array.isArray(payload) ||
      this._jsonSizeBytes(payload) <= maxPayloadBytes
    ) {
      return [payload];
    }

    const units =
      endpointPath === "data"
        ? this._buildSparseDataUnits(payload, maxPayloadBytes)
        : Object.entries(payload).flatMap(([key, value]) => {
            if (Array.isArray(value) && value.length > 1) {
              return this._splitArrayValueBySize(key, value, maxPayloadBytes);
            }
            return [{ [key]: value }];
          });

    const payloads = [];
    let current = {};

    for (const unit of units) {
      const candidate = { ...current, ...unit };
      if (
        Object.keys(current).length > 0 &&
        this._jsonSizeBytes(candidate) > maxPayloadBytes
      ) {
        payloads.push(current);
        current = { ...unit };
      } else {
        current = candidate;
      }
    }

    if (Object.keys(current).length > 0) {
      payloads.push(current);
    }

    return payloads;
  }

  _sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async _executeChunkedPost(
    endpoint,
    targetController,
    options,
    retryCount,
    timeoutMs,
  ) {
    const endpointPath = this._getEndpointPath(endpoint);
    const payloads = this._buildPayloadChunks(
      options.body,
      this._chunking.maxPayloadBytes,
      endpointPath,
    );

    if (payloads.length <= 1) {
      return this._executeFetchApi(
        endpoint,
        targetController,
        options,
        retryCount,
        timeoutMs,
      );
    }

    let lastResult = { jsonData: null, error: null, status: null };

    for (let i = 0; i < payloads.length; i++) {
      const chunkOptions = {
        ...options,
        body: payloads[i],
      };

      lastResult = await this._executeFetchApi(
        endpoint,
        targetController,
        chunkOptions,
        retryCount,
        timeoutMs,
      );

      if (lastResult.error || (lastResult.status && lastResult.status >= 400)) {
        return {
          ...lastResult,
          error: {
            ...(lastResult.error || {}),
            chunkIndex: i,
            chunkCount: payloads.length,
          },
        };
      }

      if (i < payloads.length - 1 && this._chunking.interChunkDelayMs > 0) {
        await this._sleep(this._chunking.interChunkDelayMs);
      }
    }

    return {
      ...lastResult,
      jsonData: lastResult.jsonData || {
        success: true,
        chunks: payloads.length,
      },
    };
  }

  async _executeApi(
    endpoint,
    targetController,
    options,
    retryCount,
    timeoutMs,
  ) {
    const method = (options?.method || "GET").toUpperCase();
    const canChunk =
      method === "POST" &&
      options?.atomic !== true &&
      this._isChunkableEndpoint(endpoint) &&
      options?.body &&
      typeof options.body === "object";

    if (canChunk) {
      return this._executeChunkedPost(
        endpoint,
        targetController,
        options,
        retryCount,
        timeoutMs,
      );
    }

    return this._executeFetchApi(
      endpoint,
      targetController,
      options,
      retryCount,
      timeoutMs,
    );
  }

  /**
   * Backward-compatible config payload normalization.
   * Legacy clients may still send telemetry at top-level.
   */
  normalizeConfigPayload(data) {
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return data;
    }

    const normalized = { ...data };
    if (
      normalized.telemetry &&
      typeof normalized.telemetry === "object" &&
      !Array.isArray(normalized.telemetry)
    ) {
      normalized.network = {
        ...(normalized.network || {}),
        telemetry: {
          ...((normalized.network && normalized.network.telemetry) || {}),
          ...normalized.telemetry,
        },
      };
      delete normalized.telemetry;
    }

    return normalized;
  }

  async _executeFetchApi(
    endpoint,
    targetController,
    options,
    retryCount,
    timeoutMs,
  ) {
    let error = null;
    let jsonData = null;
    let status = null;

    const { method = "GET", body = null, headers = {} } = options;

    // Per-request retry-ladder cap. Reachability probes pass `maxRetries: 0`
    // so an unreachable controller fails fast instead of burning the full
    // ladder (4 attempts x timeout + backoff). The 401 credential-retry path
    // below intentionally keeps using the global maxRetries so the login
    // prompt flow keeps working for secured controllers.
    const maxRetriesForRequest = options?.maxRetries ?? maxRetries;

    const abortController = new AbortController();
    const timeoutId = setTimeout(() => abortController.abort(), timeoutMs);

    try {
      console.log(endpoint, " start fetching data");

      const requestOptions = {
        signal: abortController.signal,
        method,
        headers: {
          ...headers,
          Connection: "keep-alive",
        },
      };

      // Attach stored credentials for HTTP Basic auth only for controllers
      // that have previously demanded it (returned 401). Sending Authorization
      // unconditionally would break unsecured controllers and any controller
      // whose CORS preflight does not allow the Authorization header.
      const authStore = useAuthStore();
      if (
        authStore.basicAuthHeader &&
        !requestOptions.headers.Authorization &&
        this._controllerRequiresAuth(targetController)
      ) {
        requestOptions.headers.Authorization = authStore.basicAuthHeader;
      }

      // Add Content-Type header and body for non-GET requests
      if (body && method !== "GET") {
        requestOptions.headers["Content-Type"] = "application/json";
        requestOptions.body = JSON.stringify(body);
      }

      const response = await fetch(
        `http://${targetController.ip_address}/${endpoint}`,
        requestOptions,
      );

      clearTimeout(timeoutId); // Clear timeout on successful response
      status = response.status;

      if (response.status === 429 && retryCount < maxRetriesForRequest) {
        // Too many requests, retry after a delay
        console.log("429 error", response.status, response.statusText);
        console.log(
          `Request limit reached, retrying after ${
            retryDelay * 2 ** retryCount
          }ms...`,
        );
        return new Promise((resolve) =>
          setTimeout(
            () =>
              resolve(
                this._executeFetchApi(
                  endpoint,
                  targetController,
                  options,
                  retryCount + 1,
                  timeoutMs,
                ),
              ),
            retryDelay * 2 ** retryCount,
          ),
        );
      } else if (response.status === 404) {
        // this endpoint does not exist, bail out without retry
        console.log("404 error", response.status, response.statusText);
        return {
          jsonData,
          error: { status: response.status, statusText: response.statusText },
          status,
        };
      } else if (response.status === 401) {
        // Authentication required or wrong credentials.
        console.log("401 unauthorized on", endpoint);
        const authStore = useAuthStore();
        const alreadyMarked = this._controllerRequiresAuth(targetController);
        // Remember that this controller is secured so future requests attach
        // the Authorization header up front.
        this._markControllerRequiresAuth(targetController);

        if (retryCount < maxRetries) {
          // If we already have stored credentials but hadn't attached them yet
          // (the controller wasn't known to be secured), retry with them before
          // bothering the user.
          if (authStore.hasCredentials && !alreadyMarked) {
            return this._executeFetchApi(
              endpoint,
              targetController,
              options,
              retryCount + 1,
              timeoutMs,
            );
          }
          // Otherwise prompt for (new) credentials and retry once available.
          try {
            await authStore.promptLogin();
          } catch {
            return {
              jsonData: null,
              error: { message: "unauthorized", status: 401 },
              status,
            };
          }
          return this._executeFetchApi(
            endpoint,
            targetController,
            options,
            retryCount + 1,
            timeoutMs,
          );
        }
        return {
          jsonData: null,
          error: { message: "unauthorized", status: 401 },
          status,
        };
      } else if (response.status >= 400) {
        // Any other non-2xx response (400, 500, …) is a hard error.
        // The firmware returns JSON with an error description for 400.
        // Note: we check status explicitly rather than response.ok because
        // test mocks may not set the ok property.
        let errorBody = null;
        try {
          errorBody = await response.json();
        } catch {
          try {
            errorBody = await response.text();
          } catch {
            // Body is not readable as text either; leave errorBody null.
          }
        }
        console.error(
          `HTTP ${response.status} error on ${endpoint}:`,
          errorBody,
        );
        return {
          jsonData: errorBody,
          error: {
            message: `HTTP ${response.status}`,
            status: response.status,
          },
          status,
        };
      }

      jsonData = await response.json();
      console.log(endpoint, " data fetched: ", JSON.stringify(jsonData));
    } catch (err) {
      clearTimeout(timeoutId); // Clear timeout on error to prevent timer leak
      console.error("Error fetching data:", err);

      // Check if it's a timeout error
      if (err.name === "AbortError") {
        console.log(`Request timed out after ${timeoutMs}ms`);
        error = { ...err, isTimeout: true };
      } else {
        error = err;
      }

      if (retryCount < maxRetriesForRequest) {
        return new Promise((resolve) =>
          setTimeout(
            () =>
              resolve(
                this._executeFetchApi(
                  endpoint,
                  targetController,
                  options,
                  retryCount + 1,
                  timeoutMs,
                ),
              ),
            retryDelay * 2 ** retryCount,
          ),
        );
      }
    }

    return { jsonData, error, status };
  }

  // Convenience methods for common API endpoints.
  //
  // `options` may carry `timeoutMs` (per-request fetch timeout) and
  // `maxRetries` (retry-ladder cap); both are forwarded to fetchApi.
  async getConfig(controller = null, options = {}) {
    const { timeoutMs = requestTimeout, ...rest } = options;
    return this.fetchApi("config", controller, rest, 0, timeoutMs);
  }

  async systemCommand(data, controller = null) {
    return this.fetchApi("system", controller, {
      method: "POST",
      body: data,
    });
  }

  async setColor(data, controller = null) {
    return this.fetchApi("color", controller, {
      method: "POST",
      body: data,
    });
  }

  async setOn(data = {}, controller = null) {
    return this.fetchApi("on", controller, { method: "POST", body: data });
  }

  async setOff(data = {}, controller = null) {
    return this.fetchApi("off", controller, { method: "POST", body: data });
  }

  async getInfo(controller = null, options = {}) {
    const { timeoutMs = requestTimeout, ...rest } = options;
    const preference = this._getInfoEndpointPreference(controller);

    if (preference === "legacy") {
      return this.fetchApi("info", controller, rest, 0, timeoutMs);
    }

    const v2Response = await this.fetchApi("info?v=2", controller, rest, 0, timeoutMs);

    if (v2Response?.jsonData && !v2Response?.error) {
      this._setInfoEndpointPreference(controller, "v2");
      return v2Response;
    }

    // Transitional compatibility: prefer /info?v=2 but fall back to /info when
    // older firmware does not support the versioned endpoint. Only fall back
    // when the server actually answered (404 or another HTTP error without a
    // body): a network failure or timeout says nothing about the legacy
    // endpoint, and retrying it would double the wait for unreachable
    // controllers.
    if (
      v2Response?.error?.status === 404 ||
      (v2Response?.error?.status && !v2Response?.jsonData)
    ) {
      const legacyResponse = await this.fetchApi("info", controller, rest, 0, timeoutMs);
      if (legacyResponse?.jsonData && !legacyResponse?.error) {
        this._setInfoEndpointPreference(controller, "legacy");
      }
      return legacyResponse;
    }

    return v2Response;
  }

  async getData(controller = null) {
    return this.fetchApi("data", controller);
  }

  async postColorData(data, controller = null) {
    return this.setColor(data, controller);
  }

  async postConfig(data, controller = null) {
    const normalizedData = this.normalizeConfigPayload(data);
    return this.fetchApi("config", controller, {
      method: "POST",
      body: normalizedData,
    });
  }

  async getConfigBackups(controller = null) {
    return this.fetchApi("config/backups", controller);
  }

  async restoreConfigBackup(id, options = {}, controller = null) {
    const { force = false, reboot = true } = options;
    return this.fetchApi("config/backups/restore", controller, {
      method: "POST",
      body: { id, force, reboot },
    });
  }

  // Legacy method support
  async getHosts(showAll = false) {
    return this.fetchApi(`hosts?all=${showAll}`);
  }

  /**
   * Read /data from a specific controller by IP address.
   * Routes through fetchApi so the request benefits from Basic-auth handling,
   * 429 retry and per-controller request queueing.
   * @returns {Promise<Object>} { jsonData, error, status } - never throws for HTTP errors
   */
  async getDataFromController(ipAddress, options = {}) {
    const controller = { ip_address: ipAddress };
    const { timeout, ...requestOptions } = options;
    return this.fetchApi(
      "data",
      controller,
      requestOptions,
      0,
      timeout || requestTimeout,
    );
  }

  /**
   * Write a sparse-patch payload to /data on a specific controller by IP.
   * @param {Object} options.atomic - set true to send the payload as a single
   *   request instead of splitting it into MTU-sized chunks
   * @returns {Promise<Object>} { jsonData, error, status } - never throws for HTTP errors
   */
  async updateDataOnController(ipAddress, data, options = {}) {
    const controller = { ip_address: ipAddress };
    const { timeout, ...requestOptions } = options;
    return this.fetchApi(
      "data",
      controller,
      {
        method: "POST",
        body: data,
        ...requestOptions,
      },
      0,
      timeout || requestTimeout,
    );
  }
}

// Create and export a singleton instance
export const apiService = new ApiService();
