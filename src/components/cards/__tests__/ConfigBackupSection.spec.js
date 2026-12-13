import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";

const mocks = vi.hoisted(() => ({
  api: { getConfigBackups: vi.fn(), restoreConfigBackup: vi.fn() },
  dialog: vi.fn(),
  controllers: { currentController: { ip_address: "192.0.2.1" } },
  info: { data: { app: { git_version: "V5.1.0-46-develop" } } },
}));

vi.mock("src/services/api.js", () => ({ apiService: mocks.api }));
vi.mock("src/stores/controllersStore", () => ({
  useControllersStore: () => mocks.controllers,
}));
vi.mock("src/stores/infoDataStore", () => ({
  infoDataStore: () => mocks.info,
}));
vi.mock("vue-i18n", () => ({
  useI18n: () => ({
    t: (key, params) =>
      params?.version ? `${key} ${params.version}` : key,
  }),
}));
vi.mock("quasar", async (original) => ({
  ...(await original()),
  Dialog: { create: mocks.dialog },
}));

import ConfigBackupSection from "../ConfigBackupSection.vue";

const backup = {
  id: "cfg-1",
  firmware: "V5.1-1",
  apiVersion: "1",
  schemaHash: "abcdef1234567890",
  created: 1700000000,
  compatible: true,
};

describe("Config backup section", () => {
  const mountCard = () =>
    mount(ConfigBackupSection, {
      global: {
        config: {
          globalProperties: {
            $t: (key, params) =>
              params?.version ? `${key} ${params.version}` : key,
          },
        },
        stubs: {
          QCardSection: { template: "<div><slot /></div>" },
          QBtn: { template: "<button><slot /></button>" },
          QList: { template: "<div><slot /></div>" },
          QItem: { template: "<div><slot /></div>" },
          QItemSection: { template: "<div><slot /></div>" },
          QItemLabel: { template: "<div><slot /></div>" },
          QBadge: { template: "<span><slot /></span>" },
          SvgIcon: true,
        },
      },
    });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.controllers.currentController = { ip_address: "192.0.2.1" };
    mocks.info.data = { app: { git_version: "V5.1.0-46-develop" } };
    mocks.api.getConfigBackups.mockResolvedValue({
      jsonData: { success: true, backups: [backup] },
      error: null,
    });
    mocks.api.restoreConfigBackup.mockResolvedValue({
      jsonData: { success: true },
      error: null,
    });
  });

  it("loads and lists controller snapshots", async () => {
    const wrapper = mountCard();
    await flushPromises();

    expect(mocks.api.getConfigBackups).toHaveBeenCalled();
    expect(wrapper.text()).toContain("V5.1-1");
    expect(wrapper.text()).toContain("abcdef123456");
  });

  it("states the firmware requirement instead of probing an older controller", async () => {
    mocks.info.data = { app: { git_version: "V5.1.0-44-develop" } };
    const wrapper = mountCard();
    await flushPromises();

    expect(wrapper.vm.featureUnsupported).toBe(true);
    expect(mocks.api.getConfigBackups).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain(
      "cards.configBackup.requiresFirmware V5.1.0-45",
    );
    expect(wrapper.text()).not.toContain("cards.configBackup.refresh");
    expect(wrapper.text()).not.toContain("cards.configBackup.restore");
  });

  it("hides restore controls and states the firmware requirement when the API is absent", async () => {
    mocks.api.getConfigBackups.mockResolvedValue({
      jsonData: null,
      error: { status: 404, statusText: "Not Found" },
      status: 404,
    });
    const wrapper = mountCard();
    await flushPromises();

    expect(wrapper.vm.featureUnsupported).toBe(true);
    expect(wrapper.text()).toContain(
      "cards.configBackup.requiresFirmware V5.1.0-45",
    );
    expect(wrapper.text()).not.toContain("cards.configBackup.refresh");
    expect(wrapper.text()).not.toContain("cards.configBackup.restore");
  });

  it("restores a compatible snapshot and reboots", async () => {
    mocks.dialog.mockReturnValue({ onOk: (callback) => callback() });
    const wrapper = mountCard();
    await flushPromises();

    wrapper.vm.confirmRestore(backup);
    await flushPromises();

    expect(mocks.api.restoreConfigBackup).toHaveBeenCalledWith("cfg-1", {
      force: false,
      reboot: true,
    });
  });

  it("requires force for a cross-generation snapshot", async () => {
    const incompatible = { ...backup, compatible: false };
    mocks.dialog.mockReturnValue({ onOk: (callback) => callback() });
    const wrapper = mountCard();
    await flushPromises();

    wrapper.vm.confirmRestore(incompatible);
    await flushPromises();

    expect(mocks.api.restoreConfigBackup).toHaveBeenCalledWith("cfg-1", {
      force: true,
      reboot: true,
    });
  });
});
