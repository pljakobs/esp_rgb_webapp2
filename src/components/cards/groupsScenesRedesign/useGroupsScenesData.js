import { ref, computed, watch } from "vue";
import { useControllersStore } from "src/stores/controllersStore";
import { useAppDataStore } from "src/stores/appDataStore";
import { infoDataStore } from "src/stores/infoDataStore";
import { apiService } from "src/services/api";
import { supportsVirtualLights } from "src/services/virtualLights";
import { makeID } from "src/services/tools";
import { sceneToUi, uiToWire } from "./sceneWire";
import { resolveLight } from "./sceneCommands";

// Real-data adapter for the groups & scenes redesign (#361/#363).
//
// Maps the live stores to the prototype's shapes:
//   controllersStore.data + per-controller /info + /config  ->  controllers
//   appDataStore.data.scenes (wire `blocks`)                ->  UI scenes
//   appDataStore.data.groups (wire `controller_ids`)        ->  UI groups
//   appDataStore.data.presets                               ->  presets
//
// Controllers without virtual lights (5.0) expose a single implicit light
// (index 0); its handle is the controller's hostname.

const unwrap = ({ jsonData, error }) => {
  if (error)
    throw new Error(
      typeof jsonData?.error === "string" && jsonData.error
        ? jsonData.error
        : error.message || "Controller request failed.",
    );
  if (jsonData?.success === false)
    throw new Error(jsonData.error || "Controller rejected the request.");
  return jsonData;
};

// Load one controller's lights. 5.1+ virtual lights come from the hardware
// configuration; older firmware gets a single implicit default light.
// `timeoutMs` + `maxRetries: 0` keep unreachable controllers from burning
// the full retry ladder (4 attempts x 6s default) during the initial load;
// the background refresh re-probes them later.
export async function loadControllerLights(controller, timeoutMs = 2500) {
  const info = unwrap(
    await apiService.getInfo(controller, { timeoutMs, maxRetries: 0 }),
  );
  const version = info?.app?.git_version ?? info?.git_version;
  const soc = info?.device?.soc ?? info?.soc ?? null;
  if (!supportsVirtualLights(info, version)) {
    return { info, version, soc, lights: [] };
  }
  const config = unwrap(
    await apiService.getConfig(controller, { timeoutMs, maxRetries: 0 }),
  );
  const lights = config?.hardware?.configuration?.lights;
  if (!Array.isArray(lights))
    throw new Error("Virtual-light configuration is unavailable.");
  return { info, version, soc, lights };
}

// hosts entry + loaded lights -> the prototype's controller shape.
export function toPrototypeController(host, loaded) {
  const lights = loaded.lights.length
    ? loaded.lights.map((l) => ({
        id: l.id,
        index: l.index,
        name: l.name,
        type: l.type,
        is_default: Boolean(l.is_default),
      }))
    : [
        {
          id: null,
          index: 0,
          name: host.hostname || host.name || host.ip_address,
          type: null,
          is_default: true,
        },
      ];
  return {
    id: String(host.id),
    name: host.hostname || host.name || host.ip_address,
    version: loaded.version ?? "",
    soc: loaded.soc,
    addr: host.ip_address,
    online: true,
    lights,
    info: loaded.info,
  };
}

// A wire block's light handle: prefer the persistent light UUID, fall back to
// the controller-local index. Returns null when neither resolves.
function blockLightHandle(block, controllers) {
  const controller = controllers.find(
    (c) => c.id === String(block.controller_id),
  );
  if (!controller) return null;
  if (block.light_id) {
    const light = controller.lights.find((l) => l.id === block.light_id);
    if (light) return light.name;
  }
  if (Number.isInteger(block.light) && block.light >= 0) {
    const light = controller.lights.find((l) => l.index === block.light);
    if (light) return light.name;
  }
  // No explicit target: the controller's default light.
  const def = controller.lights.find((l) => l.is_default) ?? controller.lights[0];
  return def?.name ?? null;
}

// A track's light handle -> wire targets for persistence.
function trackWireTarget(lightName, controllers) {
  const resolved = resolveLight(lightName, controllers);
  if (!resolved) return null;
  const light = resolved.controller.lights[resolved.lightIndex];
  return {
    controllerId: resolved.controller.id,
    lightId: light?.id ?? null,
    light: resolved.lightIndex,
  };
}

export function useGroupsScenesData() {
  const controllersStore = useControllersStore();
  const appData = useAppDataStore();
  const infoStore = infoDataStore();

  const controllers = ref([]);
  const loading = ref(false);
  const error = ref(null);

  const presets = computed(() => appData.data.presets ?? []);

  // Wire scenes -> UI scenes, grouped into tracks per light.
  const scenes = computed(() =>
    (appData.data.scenes ?? []).map((wire) =>
      sceneToUi(wire, (block) => blockLightHandle(block, controllers.value)),
    ),
  );

  // Wire groups persist only the derived controller_ids; the light-level
  // membership is reconstructed from the lights on those controllers.
  const groups = computed(() =>
    (appData.data.groups ?? []).map((wire) => {
      const ids = (wire.controller_ids ?? []).map(String);
      const lights = [];
      for (const c of controllers.value) {
        if (!ids.includes(c.id)) continue;
        for (const l of c.lights) lights.push(l.name);
      }
      return { id: wire.id, name: wire.name, lights };
    }),
  );

  const lightColor = (lightName) => {
    for (const c of controllers.value) {
      const l = c.lights.find((x) => x.name === lightName);
      if (l) return l.color ?? "#8a93a3";
    }
    return "#8a93a3";
  };

  // Load lights for every known controller. Offline/unreachable controllers
  // keep an empty light list (their lights cannot be resolved).
  async function load() {
    loading.value = true;
    error.value = null;
    // The store may still be loading on first mount; wait for it so we don't
    // silently render an empty controller list.
    if (!controllersStore.data?.length) {
      try {
        await controllersStore.fetchData();
      } catch (e) {
        console.warn("groupsScenes: controller list unavailable:", e.message);
      }
    }
    const hosts = controllersStore.data ?? [];
    const results = await Promise.all(
      hosts.map(async (host) => {
        if (!host.ip_address) return null;
        try {
          // Host entries carry no `online` flag; reachability is decided by
          // the getInfo probe inside loadControllerLights.
          return toPrototypeController(
            host,
            await loadControllerLights(host, 2500),
          );
        } catch (e) {
          console.warn(
            `groupsScenes: lights unavailable for ${host.hostname}:`,
            e.message,
          );
          return null;
        }
      }),
    );
    controllers.value = results.filter(Boolean);
    loading.value = false;
    // Render whatever is known immediately, then fill in the lights in the
    // background so the page never sits empty while controllers are probed.
    if (results.some(Boolean)) {
      scheduleLightRefresh();
    }
  }

  // Known controllers without loaded lights yet (probe failed or still
  // running). Shown immediately so the inventory is never empty.
  const pendingControllers = computed(() => {
    const loadedIds = new Set(controllers.value.map((c) => c.id));
    return (controllersStore.data ?? [])
      .filter((h) => h.ip_address && !loadedIds.has(String(h.id)))
      .map((h) => ({
        id: String(h.id),
        name: h.hostname,
        version: "?",
        soc: null,
        addr: h.ip_address,
        online: false,
        lights: [],
        info: null,
      }));
  });

  // Re-probe unreachable controllers periodically (bounded: stops once all
  // are reachable or after MAX_REFRESH attempts).
  const MAX_REFRESH = 3;
  let refreshTimer = null;
  let refreshCount = 0;
  function scheduleLightRefresh() {
    if (refreshTimer || refreshCount >= MAX_REFRESH) return;
    refreshCount += 1;
    refreshTimer = setTimeout(async () => {
      refreshTimer = null;
      await load();
    }, 10000);
  }

  // Persist a UI scene: convert to the wire `blocks` shape and save via
  // appDataStore (broadcast to all controllers + local store update).
  async function saveScene(uiScene) {
    const wire = uiToWire(uiScene, (lightName) =>
      trackWireTarget(lightName, controllers.value),
    );
    return appData.saveScene(wire);
  }

  // Persist a UI group: derive controller_ids from its lights and save.
  async function saveGroup(uiGroup) {
    const ids = [];
    for (const name of uiGroup.lights ?? []) {
      const resolved = resolveLight(name, controllers.value);
      if (resolved && !ids.includes(resolved.controller.id)) {
        ids.push(resolved.controller.id);
      }
    }
    return appData.saveGroup({
      id: uiGroup.id,
      name: uiGroup.name,
      controller_ids: ids,
    });
  }

  // Delete a group on all controllers (empty payload removes the entry).
  async function deleteGroup(uiGroup) {
    return appData.deleteGroup(uiGroup);
  }

  // A new empty scene ready for the timeline editor.
  function newScene() {
    return {
      id: makeID(),
      name: "New Scene",
      groupId: "",
      favorite: false,
      transition: 0,
      tracks: [],
    };
  }

  // The current controller's /info payload (for the advanced color picker).
  const currentInfo = computed(() => infoStore.data);

  // Reload when the controller list changes (WS new_host/removed_host) or
  // when a host comes online after the initial load.
  watch(
    () => (controllersStore.data ?? []).map((c) => `${c.id}:${c.ip_address}`).join(","),
    () => load(),
  );

  return {
    controllers,
    pendingControllers,
    scenes,
    groups,
    presets,
    loading,
    error,
    load,
    saveScene,
    saveGroup,
    deleteGroup,
    newScene,
    lightColor,
    currentInfo,
  };
}