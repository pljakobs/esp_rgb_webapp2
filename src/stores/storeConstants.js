import { DEMO_HOST, isDemoMode } from "../services/demoMode";
import { homeControllerFromLocation } from "../services/homeController";

const localOverrideModules = import.meta.glob("../config/localOverrides.js", {
  eager: true,
});

const localOverrides = Object.values(localOverrideModules)[0]?.default ?? {};

const localhostOverride = localOverrides.localhost ?? {};

export const localhost = {
  hostname: localhostOverride.hostname ?? "localhost",
  ip_address: isDemoMode() ? DEMO_HOST : homeControllerFromLocation(window.location) ?? (import.meta.env.DEV
    ? (localhostOverride.ip_address ?? "127.0.0.1")
    : window.location.hostname),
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
// Fade time (firmware "t" parameter, milliseconds) attached to interactive
// slider color updates. Roughly matches the ~80ms coalesced send cadence so
// the light glides between throttled updates (several steps on the firmware
// fade raster) instead of visibly stepping; with the firmware's default
// "single" queue policy each new fade supersedes the previous one.
export const sliderFadeMs = 100;
