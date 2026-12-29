import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { ApiService } from "../api.js";

// Mock storeConstants before importing (avoids window.location.hostname error)
vi.mock("../../stores/storeConstants.js", () => ({
  requestTimeout: 10000,
  retryDelay: 1000,
  maxRetries: 3,
  sync_phases: [],
}));

// Mock the controllersStore
vi.mock("../../stores/controllersStore.js", () => ({
  useControllersStore: vi.fn(),
}));

// Mock the authStore (HTTP Basic auth credentials)
vi.mock("../../stores/authStore.js", () => ({
  useAuthStore: vi.fn(() => ({
    password: "",
    hasCredentials: false,
    basicAuthHeader: null,
    promptLogin: vi.fn(),
    setCredentials: vi.fn(),
    clear: vi.fn(),
    setAuthError: vi.fn(),
  })),
}));

const { useControllersStore } =
  await import("../../stores/controllersStore.js");
const { retryDelay } =
  await import("../../stores/storeConstants.js");

describe("ApiService", () => {
  let apiService;
  let mockControllersStore;
  let mockFetch;
  let originalFetch;

  beforeEach(() => {
    // Reset timers before each test
    vi.useFakeTimers();

    // Create mock controllers store
    mockControllersStore = {
      currentController: {
        ip_address: "192.168.1.100",
        name: "Test Controller",
      },
    };
    useControllersStore.mockReturnValue(mockControllersStore);

    // Mock global fetch
    originalFetch = global.fetch;
    mockFetch = vi.fn();
    global.fetch = mockFetch;

    // Create fresh ApiService instance
    apiService = new ApiService();
  });

  afterEach(() => {
    // Restore real timers
    vi.useRealTimers();
    // Restore original fetch
    global.fetch = originalFetch;
    // Clear all mocks
    vi.clearAllMocks();
  });

  describe("Constructor and Store Access", () => {
    it("does not chunk an atomic hardware configuration write", async () => {
      const direct = vi.spyOn(apiService, "_executeFetchApi").mockResolvedValue({ jsonData: { success: true } });
      const chunked = vi.spyOn(apiService, "_executeChunkedPost");
      const controller = mockControllersStore.currentController;
      await apiService._executeApi("config", controller, { method: "POST", atomic: true, body: { hardware: { configuration: { lights: [] } } } }, 0, 1000);
      expect(direct).toHaveBeenCalledOnce();
      expect(chunked).not.toHaveBeenCalled();
    });

    it("should initialize with null controllers store", () => {
      expect(apiService._controllersStore).toBeNull();
    });

    it("should lazy-load controllers store on first access", () => {
      expect(apiService._controllersStore).toBeNull();
      const store = apiService.controllersStore;
      expect(store).toBe(mockControllersStore);
      expect(apiService._controllersStore).toBe(mockControllersStore);
    });

    it("should initialize empty request tracking maps", () => {
      expect(apiService._activeRequests).toBeInstanceOf(Map);
      expect(apiService._requestQueue).toBeInstanceOf(Map);
      expect(apiService._activeRequests.size).toBe(0);
      expect(apiService._requestQueue.size).toBe(0);
    });
  });

  describe("fetchApi - Basic Requests", () => {
    it("should make successful GET request to current controller", async () => {
      const mockData = { status: "ok", data: { value: 42 } };
      mockFetch.mockResolvedValueOnce({
        status: 200,
        json: async () => mockData,
      });

      const result = await apiService.fetchApi("data");

      expect(mockFetch).toHaveBeenCalledWith(
        "http://192.168.1.100/data",
        expect.objectContaining({
          method: "GET",
          headers: expect.objectContaining({}),
          signal: expect.any(AbortSignal),
        }),
      );
      expect(result).toEqual({
        jsonData: mockData,
        error: null,
        status: 200,
      });
    });

    it("should make POST request with JSON body", async () => {
      const requestBody = { presets: { id: "test", name: "Test Preset" } };
      const mockData = { status: "ok" };
      mockFetch.mockResolvedValueOnce({
        status: 200,
        json: async () => mockData,
      });

      const result = await apiService.fetchApi("data", null, {
        method: "POST",
        body: requestBody,
      });

      expect(mockFetch).toHaveBeenCalledWith(
        "http://192.168.1.100/data",
        expect.objectContaining({
          method: "POST",
          headers: expect.objectContaining({
            "Content-Type": "application/json",
          }),
          body: JSON.stringify(requestBody),
        }),
      );
      expect(result.jsonData).toEqual(mockData);
    });

    it("should use specified controller instead of current", async () => {
      const specificController = {
        ip_address: "192.168.1.200",
        name: "Other Controller",
      };
      mockFetch.mockResolvedValueOnce({
        status: 200,
        json: async () => ({ status: "ok" }),
      });

      await apiService.fetchApi("color", specificController);

      expect(mockFetch).toHaveBeenCalledWith(
        "http://192.168.1.200/color",
        expect.any(Object),
      );
    });

    it("should return error when no controller available", async () => {
      mockControllersStore.currentController = null;

      const result = await apiService.fetchApi("data");

      expect(result).toEqual({
        jsonData: null,
        error: { message: "No controller available" },
        status: null,
      });
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it("should add custom headers to request", async () => {
      mockFetch.mockResolvedValueOnce({
        status: 200,
        json: async () => ({ status: "ok" }),
      });

      await apiService.fetchApi("data", null, {
        headers: { "X-Custom-Header": "test-value" },
      });

      // 1. Verify the fetch was called
      expect(mockFetch).toHaveBeenCalled();

      // 2. Extract the options from the first call
      const options = mockFetch.mock.calls[0][1];

      // 3. Assert on the headers property specifically
      expect(options.headers).toMatchObject({
        "X-Custom-Header": "test-value",
      });
    });

    it("should split large /data POST payloads into throttled chunks", async () => {
      apiService._chunking.maxPayloadBytes = 220;
      apiService._chunking.interChunkDelayMs = 0;

      const largePayload = {
        scenes: Array.from({ length: 8 }, (_, i) => ({
          id: `scene-${i}`,
          name: `Scene ${i}`,
          ts: Date.now() + i,
          group_id: "group-1",
        })),
        groups: [
          {
            id: "group-1",
            name: "Group 1",
            ts: Date.now(),
            controller_ids: ["1"],
          },
        ],
      };

      mockFetch.mockImplementation(async () => ({
        status: 200,
        json: async () => ({ success: true }),
      }));

      const result = await apiService.fetchApi("data", null, {
        method: "POST",
        body: largePayload,
      });

      expect(mockFetch.mock.calls.length).toBeGreaterThan(1);

      for (const call of mockFetch.mock.calls) {
        const bodyString = call[1].body;
        expect(typeof bodyString).toBe("string");
        const bodyBytes = new TextEncoder().encode(bodyString).length;
        expect(bodyBytes).toBeLessThanOrEqual(
          apiService._chunking.maxPayloadBytes,
        );
      }

      expect(result.error).toBeNull();
      expect(result.status).toBe(200);
    });
  });

  describe("fetchApi - Timeout Handling", () => {
    it("should set up AbortController with timeout", async () => {
      mockFetch.mockImplementationOnce((url, options) => {
        // Verify AbortSignal is passed
        expect(options.signal).toBeInstanceOf(AbortSignal);
        return Promise.resolve({
          status: 200,
          json: async () => ({ status: "ok" }),
        });
      });

      await apiService.fetchApi("data");

      expect(mockFetch).toHaveBeenCalled();
    });

    it("should accept custom timeout parameter", async () => {
      const customTimeout = 5000;
      mockFetch.mockResolvedValueOnce({
        status: 200,
        json: async () => ({ status: "ok" }),
      });

      const result = await apiService.fetchApi(
        "data",
        null,
        {},
        0,
        customTimeout,
      );

      expect(result.jsonData).toEqual({ status: "ok" });
    });

    it("should clear timeout on successful response", async () => {
      const clearTimeoutSpy = vi.spyOn(global, "clearTimeout");
      mockFetch.mockResolvedValueOnce({
        status: 200,
        json: async () => ({ status: "ok" }),
      });

      await apiService.fetchApi("data");

      expect(clearTimeoutSpy).toHaveBeenCalled();
      clearTimeoutSpy.mockRestore();
    });
  });

  describe("fetchApi - Error Handling", () => {
    it("should handle 404 errors without retry", async () => {
      mockFetch.mockResolvedValueOnce({
        status: 404,
        statusText: "Not Found",
        json: async () => ({ error: "Endpoint not found" }),
      });

      const result = await apiService.fetchApi("invalid-endpoint");

      expect(result.status).toBe(404);
      expect(result.error).toEqual({ status: 404, statusText: "Not Found" });
      expect(result.jsonData).toBeNull();
      expect(mockFetch).toHaveBeenCalledTimes(1); // No retry
    });

    it("should retry on 429 errors with exponential backoff", async () => {
      mockFetch
        .mockResolvedValueOnce({
          status: 429,
          statusText: "Too Many Requests",
          json: async () => ({ error: "Rate limited" }),
        })
        .mockResolvedValueOnce({
          status: 429,
          statusText: "Too Many Requests",
          json: async () => ({ error: "Rate limited" }),
        })
        .mockResolvedValueOnce({
          status: 200,
          json: async () => ({ status: "ok" }),
        });

      const resultPromise = apiService.fetchApi("data");

      // Fast-forward through retry delays
      await vi.advanceTimersByTimeAsync(retryDelay * 2 ** 0); // First retry
      await vi.advanceTimersByTimeAsync(retryDelay * 2 ** 1); // Second retry

      const result = await resultPromise;

      expect(mockFetch).toHaveBeenCalledTimes(3);
      expect(result.jsonData).toEqual({ status: "ok" });
    });

    it("should retry on network errors", async () => {
      mockFetch
        .mockRejectedValueOnce(new Error("Network error"))
        .mockResolvedValueOnce({
          status: 200,
          json: async () => ({ status: "ok" }),
        });

      const resultPromise = apiService.fetchApi("data");

      // Fast-forward through retry delay
      await vi.advanceTimersByTimeAsync(retryDelay);

      const result = await resultPromise;

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(result.jsonData).toEqual({ status: "ok" });
    });

    it("should stop retrying after max retries", async () => {
      mockFetch.mockRejectedValue(new Error("Network error"));

      const resultPromise = apiService.fetchApi("data");

      // Fast-forward through all retry delays (maxRetries=3 retries from storeConstants)
      for (let i = 0; i < 3; i++) {
        await vi.advanceTimersByTimeAsync(retryDelay * 2 ** i);
      }

      const result = await resultPromise;

      expect(mockFetch).toHaveBeenCalledTimes(4); // Initial + 3 retries
      expect(result.error).toEqual(new Error("Network error"));
    });

    it("should handle JSON parse errors", async () => {
      // Mock multiple retries - all fail with JSON parse error (maxRetries=3 from storeConstants)
      for (let i = 0; i < 4; i++) {
        mockFetch.mockResolvedValueOnce({
          status: 200,
          json: async () => {
            throw new Error("Invalid JSON");
          },
        });
      }

      const resultPromise = apiService.fetchApi("data");

      // Fast-forward through all retry delays
      for (let i = 0; i < 3; i++) {
        await vi.advanceTimersByTimeAsync(retryDelay * 2 ** i);
      }

      const result = await resultPromise;

      expect(result.error).toBeDefined();
      expect(result.error.message).toContain("Invalid JSON");
    }, 15000);
  });

  describe("Request Queueing", () => {
    it("should execute single request immediately", async () => {
      mockFetch.mockResolvedValueOnce({
        status: 200,
        json: async () => ({ status: "ok" }),
      });

      const result = await apiService.fetchApi("data");

      expect(result.jsonData).toEqual({ status: "ok" });
      const activeSet = apiService._activeRequests.get("192.168.1.100");
      expect(activeSet.size).toBe(0); // Should be empty after completion
    });

    it("should queue concurrent requests to same controller", async () => {
      let resolveFirst;
      const firstRequest = new Promise((resolve) => {
        resolveFirst = resolve;
      });

      mockFetch
        .mockImplementationOnce(() => firstRequest)
        .mockResolvedValueOnce({
          status: 200,
          json: async () => ({ request: 2 }),
        });

      const promise1 = apiService.fetchApi("data");
      const promise2 = apiService.fetchApi("color");

      // Second request should be queued
      expect(apiService._requestQueue.get("192.168.1.100")).toBeDefined();
      expect(apiService._requestQueue.get("192.168.1.100").length).toBe(1);

      // Resolve first request
      resolveFirst({
        status: 200,
        json: async () => ({ request: 1 }),
      });

      await promise1;
      await promise2;

      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it("should handle requests to different controllers concurrently", async () => {
      const controller1 = { ip_address: "192.168.1.100", name: "Controller 1" };
      const controller2 = { ip_address: "192.168.1.200", name: "Controller 2" };

      mockFetch
        .mockResolvedValueOnce({
          status: 200,
          json: async () => ({ controller: 1 }),
        })
        .mockResolvedValueOnce({
          status: 200,
          json: async () => ({ controller: 2 }),
        });

      const [result1, result2] = await Promise.all([
        apiService.fetchApi("data", controller1),
        apiService.fetchApi("data", controller2),
      ]);

      expect(result1.jsonData).toEqual({ controller: 1 });
      expect(result2.jsonData).toEqual({ controller: 2 });
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });
  });

  describe("Convenience Methods", () => {
    it("should call fetchApi for the color endpoint", async () => {
      mockFetch.mockResolvedValueOnce({
        status: 200,
        json: async () => ({ color: { hsv: { h: 180, s: 100, v: 75 } } }),
      });

      const result = await apiService.fetchApi("color");

      expect(mockFetch).toHaveBeenCalledWith(
        "http://192.168.1.100/color",
        expect.any(Object),
      );
      expect(result.jsonData).toEqual({
        color: { hsv: { h: 180, s: 100, v: 75 } },
      });
    });

    it("should read /data from a specific controller via getDataFromController", async () => {
      mockFetch.mockResolvedValueOnce({
        status: 200,
        json: async () => ({ presets: [{ id: "p1" }] }),
      });

      const result = await apiService.getDataFromController("192.168.1.250", {
        timeout: 5000,
      });

      expect(mockFetch).toHaveBeenCalledWith(
        "http://192.168.1.250/data",
        expect.objectContaining({ method: "GET" }),
      );
      expect(result.jsonData).toEqual({ presets: [{ id: "p1" }] });
      expect(result.error).toBeNull();
    });

    it("should write /data to a specific controller via updateDataOnController", async () => {
      mockFetch.mockResolvedValueOnce({
        status: 200,
        json: async () => ({ status: "ok" }),
      });

      const payload = { "presets[id=p1]": [] };
      const result = await apiService.updateDataOnController(
        "192.168.1.250",
        payload,
        { timeout: 5000, atomic: true },
      );

      expect(mockFetch).toHaveBeenCalledWith(
        "http://192.168.1.250/data",
        expect.objectContaining({ method: "POST" }),
      );
      const sentBody = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(sentBody).toEqual(payload);
      expect(result.error).toBeNull();
    });

    it("should send atomic writes as a single request without chunking", async () => {
      mockFetch.mockResolvedValue({
        status: 200,
        json: async () => ({ status: "ok" }),
      });

      // Payload larger than the chunking budget (1200 bytes)
      const bigItem = { id: "p1", name: "x".repeat(1500) };
      await apiService.updateDataOnController(
        "192.168.1.250",
        { "presets[]": [bigItem] },
        { atomic: true },
      );

      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it("should report HTTP errors via error field instead of throwing", async () => {
      mockFetch.mockResolvedValue({
        status: 500,
        json: async () => ({ message: "server error" }),
      });

      const result = await apiService.updateDataOnController(
        "192.168.1.250",
        { "presets[id=p1]": [] },
        { atomic: true },
      );

      // Non-2xx responses surface the parsed error body in jsonData
      expect(result.jsonData).toEqual({ message: "server error" });
      expect(result.error).toMatchObject({ status: 500 });
      expect(result.status).toBe(500);
    });

    it("should remember v2 info support per controller after success", async () => {
      const v2Payload = {
        version: 2,
        device: { deviceid: 1 },
        app: { webapp_version: "V5.0" },
      };

      mockFetch
        .mockResolvedValueOnce({
          status: 200,
          json: async () => v2Payload,
        })
        .mockResolvedValueOnce({
          status: 200,
          json: async () => v2Payload,
        });

      const first = await apiService.getInfo();
      const second = await apiService.getInfo();

      expect(first.jsonData).toEqual(v2Payload);
      expect(second.jsonData).toEqual(v2Payload);
      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(mockFetch.mock.calls[0][0]).toBe("http://192.168.1.100/info?v=2");
      expect(mockFetch.mock.calls[1][0]).toBe("http://192.168.1.100/info?v=2");
    });

    it("should remember legacy info when v2 endpoint is not available", async () => {
      const legacyPayload = { deviceid: 1, sming: "6.2.0" };

      mockFetch
        .mockResolvedValueOnce({
          status: 404,
          statusText: "Not Found",
          json: async () => ({}),
        })
        .mockResolvedValueOnce({
          status: 200,
          json: async () => legacyPayload,
        })
        .mockResolvedValueOnce({
          status: 200,
          json: async () => legacyPayload,
        });

      const first = await apiService.getInfo();
      const second = await apiService.getInfo();

      expect(first.jsonData).toEqual(legacyPayload);
      expect(second.jsonData).toEqual(legacyPayload);
      expect(mockFetch).toHaveBeenCalledTimes(3);
      expect(mockFetch.mock.calls[0][0]).toBe("http://192.168.1.100/info?v=2");
      expect(mockFetch.mock.calls[1][0]).toBe("http://192.168.1.100/info");
      expect(mockFetch.mock.calls[2][0]).toBe("http://192.168.1.100/info");
    });
  });

  describe("getInfo/getConfig - probe options and fast-fail", () => {
    it("should forward timeoutMs and options from getInfo to fetchApi", async () => {
      const spy = vi
        .spyOn(apiService, "fetchApi")
        .mockResolvedValue({ jsonData: { version: 2 } });

      await apiService.getInfo(null, { timeoutMs: 2500, maxRetries: 0 });

      expect(spy).toHaveBeenCalledWith(
        "info?v=2",
        null,
        { maxRetries: 0 },
        0,
        2500,
      );
    });

    it("should forward timeoutMs and options from getConfig to fetchApi", async () => {
      const spy = vi
        .spyOn(apiService, "fetchApi")
        .mockResolvedValue({ jsonData: { hardware: {} } });

      await apiService.getConfig(null, { timeoutMs: 2500, maxRetries: 0 });

      expect(spy).toHaveBeenCalledWith(
        "config",
        null,
        { maxRetries: 0 },
        0,
        2500,
      );
    });

    it("should not retry when maxRetries is 0", async () => {
      mockFetch.mockRejectedValue(new Error("Network error"));

      const resultPromise = apiService.getInfo(null, { maxRetries: 0 });

      // Give any (incorrect) retry ladder time to run
      for (let i = 0; i < 3; i++) {
        await vi.advanceTimersByTimeAsync(retryDelay * 2 ** i);
      }

      const result = await resultPromise;

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(result.error).toEqual(new Error("Network error"));
    });

    it("should not fall back to legacy /info on network errors", async () => {
      mockFetch.mockRejectedValue(new Error("Network error"));

      const resultPromise = apiService.getInfo(null, { maxRetries: 0 });
      await vi.advanceTimersByTimeAsync(retryDelay);
      const result = await resultPromise;

      expect(result.error).toEqual(new Error("Network error"));
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch.mock.calls[0][0]).toBe("http://192.168.1.100/info?v=2");
    });

    it("should still fall back to legacy /info when the server answers 404", async () => {
      mockFetch
        .mockResolvedValueOnce({
          status: 404,
          statusText: "Not Found",
          json: async () => ({}),
        })
        .mockResolvedValueOnce({
          status: 200,
          json: async () => ({ deviceid: 1 }),
        });

      const result = await apiService.getInfo(null, { maxRetries: 0 });

      expect(result.jsonData).toEqual({ deviceid: 1 });
      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(mockFetch.mock.calls[1][0]).toBe("http://192.168.1.100/info");
    });
  });

  describe("Type Safety - HSV Float vs Integer", () => {
    it("should accept float HSV values for /color endpoint", async () => {
      const colorData = {
        hsv: { h: 180.5, s: 100.0, v: 75.3, ct: 3500 },
      };
      mockFetch.mockResolvedValueOnce({
        status: 200,
        json: async () => ({ status: "ok" }),
      });

      await apiService.fetchApi("color", null, {
        method: "POST",
        body: colorData,
      });

      expect(mockFetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          body: JSON.stringify(colorData),
        }),
      );
    });

    it("should handle GET /color response with float HSV values", async () => {
      const mockResponse = {
        color: {
          hsv: { h: 126.98, s: 96.97, v: 75.32, ct: 3500 },
        },
      };
      mockFetch.mockResolvedValueOnce({
        status: 200,
        json: async () => mockResponse,
      });

      const result = await apiService.fetchApi("color");

      expect(result.jsonData.color.hsv.h).toBeCloseTo(126.98);
      expect(result.jsonData.color.hsv.s).toBeCloseTo(96.97);
      expect(result.jsonData.color.hsv.v).toBeCloseTo(75.32);
    });

    it("should send preset with integer HSV values to /data endpoint", async () => {
      const presetData = {
        'presets[id="test"]': {
          id: "test",
          name: "Test Preset",
          color: {
            hsv: { h: 180, s: 100, v: 75, ct: 3500 },
          },
        },
      };
      mockFetch.mockResolvedValueOnce({
        status: 200,
        json: async () => ({ status: "ok" }),
      });

      await apiService.fetchApi("data", null, {
        method: "POST",
        body: presetData,
      });

      const sentBody = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(sentBody['presets[id="test"]'].color.hsv.h).toBe(180);
      expect(Number.isInteger(sentBody['presets[id="test"]'].color.hsv.h)).toBe(
        true,
      );
    });

    it("should handle FormatError::BadType when floats sent to /data", async () => {
      mockFetch.mockResolvedValueOnce({
        status: 400,
        json: async () => ({
          error: "FormatError::BadType: Expected integer, got float",
        }),
      });

      const result = await apiService.fetchApi("data", null, {
        method: "POST",
        body: {
          'presets[id="test"]': {
            color: { hsv: { h: 180.5, s: 100.0, v: 75.3 } },
          },
        },
      });

      expect(result.status).toBe(400);
      expect(result.jsonData.error).toContain("FormatError::BadType");
    });
  });
});
