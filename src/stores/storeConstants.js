import { DEMO_HOST, isDemoMode } from "../services/demoMode";
import { homeControllerFromLocation } from "../services/homeController";

const localOverrideModules = import.meta.glob("../config/localOverrides.js", {
  eager: true,
});

const localOverrides = Object.values(localOverrideModules)[0]?.default ?? {};

const localhostOverride = localOverrides.localhost ?? {};

export const localhost = {
  hostname: localhostOverride.hostname ?? "localhost",
  ip_address: isDemoMode()
    ? DEMO_HOST
    : (homeControllerFromLocation(window.location) ??
      (import.meta.env.DEV
        ? (localhostOverride.ip_address ?? "127.0.0.1")
        : window.location.hostname)),
};

export const storeStatus = {
  // New two-status system
  store: {
    IDLE: "idle",
    LOADING: "loading",
    READY: "ready",
    ERROR: "error",
  },
  sync: {
    NOT_STARTED: "not_started",
    RUNNING: "running",
    COMPLETED: "completed",
    FAILED: "failed",
  },

  // Legacy single-status system (deprecated)
  IDLE: "idle",
  LOADING: "loading",
  READY: "ready",
  ERROR: "error",
  SYNCING: "syncing",
  SYNCED: "synced",
};

export const maxRetries = 3; // Maximum number of retries
export const retryDelay = 500; // Delay for the first retry in milliseconds
export const requestTimeout = 6000;

// The firmware consumes colour/fade updates on a fixed ~12 ms raster. Slider
// drags are therefore sent as short 10 ms fades on that cadence instead of
// instantaneous steps: the fade interpolates across the raster so the light
// glides instead of jumping, and superseding fades stay responsive.
export const sliderFadeMs = 10;
export const sliderRasterMs = 12;
// Ordinary colour changes (presets, non-slider controls) on firmware that
// does not advertise color.default_fade_ms keep the previous gentle fade
// instead of inheriting the much shorter slider cadence.
export const defaultFadeFallbackMs = 100;
