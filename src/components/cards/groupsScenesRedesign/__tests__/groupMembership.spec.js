import { describe, it, expect, vi, beforeEach } from "vitest";

// Mutable mock state hoisted so vi.mock factories can reference it.
const { controllersStoreMock, appDataStoreMock, apiServiceMock } = vi.hoisted(
  () => ({
    controllersStoreMock: { data: [], fetchData: vi.fn() },
    appDataStoreMock: {
      data: { groups: [], scenes: [], presets: [] },
      saveGroup: vi.fn(),
      saveScene: vi.fn(),
      deleteGroup: vi.fn(),
    },
    apiServiceMock: {
      getInfo: vi.fn(),
      getConfig: vi.fn(),
      getHosts: vi.fn(),
      updateDataOnController: vi.fn(),
    },
  }),
);

vi.mock("src/stores/controllersStore", () => ({
  useControllersStore: () => controllersStoreMock,
}));
vi.mock("src/stores/appDataStore", () => ({
  useAppDataStore: () => appDataStoreMock,
}));
vi.mock("src/stores/infoDataStore", () => ({
  infoDataStore: () => ({ data: {} }),
}));
vi.mock("src/services/api", () => ({
  apiService: apiServiceMock,
}));

import { useGroupsScenesData } from "../useGroupsScenesData";

// The user's real /data group: controller_ids are decimal chip IDs.
const WIRED_GROUP = {
  id: "group-1798481607690",
  name: "Büro",
  ts: 2147483647,
  icon: "light_groups",
  status: "active",
  controller_ids: ["10964360", "4599343"],
};

// /hosts returns numeric chip IDs (parseControllerId -> unsigned int).
const HOSTS = [
  { id: 10964360, hostname: "led-bu", ip_address: "192.168.29.101" },
  { id: 4599343, hostname: "led-facelight", ip_address: "192.168.29.122" },
];

const LIGHTS_BY_HOST = {
  "192.168.29.101": [
    { id: "l1", index: 0, name: "Büro Decke", type: "WWCW", is_default: true },
    { id: "l2", index: 1, name: "Büro Fenster", type: "RGB", is_default: false },
  ],
  "192.168.29.122": [
    { id: "l3", index: 0, name: "Facelight", type: "WWCW", is_default: true },
  ],
};

describe("group membership reconstruction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    controllersStoreMock.data = HOSTS.map((h) => ({ ...h }));
    appDataStoreMock.data = {
      groups: [JSON.parse(JSON.stringify(WIRED_GROUP))],
      scenes: [],
      presets: [],
    };
    // Probe every host successfully with its lights.
    apiServiceMock.getInfo.mockImplementation(async () => ({
      jsonData: { app: { git_version: "5.1.0" }, device: { soc: "esp32" } },
      error: null,
    }));
    apiServiceMock.getConfig.mockImplementation(async (controller) => ({
      jsonData: {
        hardware: {
          configuration: { lights: LIGHTS_BY_HOST[controller.ip_address] ?? [] },
        },
      },
      error: null,
    }));
  });

  it("reconstructs group lights from controller_ids after load", async () => {
    const { groups, load } = useGroupsScenesData();
    await load();

    expect(groups.value).toHaveLength(1);
    const lights = groups.value[0].lights;
    // Both member controllers' lights must be present.
    expect(lights).toContain("Büro Decke");
    expect(lights).toContain("Büro Fenster");
    expect(lights).toContain("Facelight");
  });

  it("probes controllers with a short timeout and no retry ladder", async () => {
    const { load } = useGroupsScenesData();
    await load();

    expect(apiServiceMock.getInfo).toHaveBeenCalled();
    for (const [, options] of apiServiceMock.getInfo.mock.calls) {
      expect(options).toMatchObject({ maxRetries: 0 });
      expect(options.timeoutMs).toBeLessThanOrEqual(2500);
    }
    expect(apiServiceMock.getConfig).toHaveBeenCalled();
    for (const [, options] of apiServiceMock.getConfig.mock.calls) {
      expect(options).toMatchObject({ maxRetries: 0 });
      expect(options.timeoutMs).toBeLessThanOrEqual(2500);
    }
  });

  it("saveGroup derives controller_ids from selected lights", async () => {
    const { load, saveGroup } = useGroupsScenesData();
    await load();

    await saveGroup({
      id: "group-new",
      name: "Test",
      lights: ["Büro Decke", "Facelight"],
    });

    expect(appDataStoreMock.saveGroup).toHaveBeenCalledTimes(1);
    const saved = appDataStoreMock.saveGroup.mock.calls[0][0];
    expect(saved.controller_ids.sort()).toEqual(["10964360", "4599343"]);
  });
});