import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";

const mocks = vi.hoisted(() => ({
  api: { getConfigBackups: vi.fn(), restoreConfigBackup: vi.fn() },
  dialog: vi.fn(),
}));

vi.mock("src/services/api.js", () => ({ apiService: mocks.api }));
vi.mock("src/components/myCard.vue", () => ({
  default: { props: ["title"], template: "<div><slot /></div>" },
}));
vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (key) => key }) }));
vi.mock("quasar", async (original) => ({
  ...(await original()),
  Dialog: { create: mocks.dialog },
}));

import ConfigBackupCard from "../ConfigBackupCard.vue";

const backup = {
  id: "cfg-1",
  firmware: "V5.1-1",
  apiVersion: "1",
  schemaHash: "abcdef1234567890",
  created: 1700000000,
  compatible: true,
};

describe("Config backup card", () => {
  const mountCard = () =>
    mount(ConfigBackupCard, {
      global: {
        config: { globalProperties: { $t: (key) => key } },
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
