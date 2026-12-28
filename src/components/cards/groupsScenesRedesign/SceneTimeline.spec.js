import { mount } from "@vue/test-utils";
import { reactive } from "vue";
import { vi } from "vitest";

const mocks = vi.hoisted(() => ({ dialogCreate: vi.fn() }));
vi.mock("quasar", async (importOriginal) => ({
  ...(await importOriginal()),
  Dialog: { create: mocks.dialogCreate },
}));
// The inline editor sections are covered by their own suites; here only their
// presence per light profile matters.
vi.mock("src/components/cards/colorPickerSections/HsvSection.vue", () => ({
  default: { name: "HsvSection", props: ["profile", "modelValue"], template: "<div class='hsv-stub' />" },
}));
vi.mock("src/components/cards/colorPickerSections/RawSection.vue", () => ({
  default: { name: "RawSection", props: ["profile", "modelValue"], template: "<div class='raw-stub' />" },
}));

import SceneTimeline from "./SceneTimeline.vue";
import { describe, it, expect, beforeEach, afterEach } from "vitest";

beforeEach(() => {
  mocks.dialogCreate.mockReset();
});
afterEach(() => {
  mocks.dialogCreate.mockReset();
});

function timeline(scene) {
  return mount(SceneTimeline, {
    props: { scene },
    global: {
      stubs: ["q-btn", "q-tooltip", "q-badge", "q-input", "svgIcon"],
    },
  });
}

// Capture the onOk callback passed to Dialog.create so tests can simulate the
// picker dialog's result.
function captureDialogOk() {
  const okCallbacks = [];
  mocks.dialogCreate.mockImplementation(() => ({
    onOk: (cb) => {
      okCallbacks.push(cb);
      return { onOk: () => {} };
    },
  }));
  return (i = okCallbacks.length - 1) => okCallbacks[i];
}

function makeScene() {
  // Reactive like the real store (mockScenes): computed durations must
  // re-evaluate when blocks are added or edited.
  return reactive({
    name: "test",
    transition: 2,
    tracks: [
      {
        light: "led-tr:1",
        blocks: [
          { label: "a", color: { hsv: { h: 0, s: 100, v: 100 } }, start: 0, dur: 10, trans: 1 },
          { label: "b", color: { hsv: { h: 120, s: 100, v: 100 } }, start: 10, dur: 10, trans: 1 },
          { label: "c", color: { hsv: { h: 240, s: 100, v: 100 } }, start: 20, dur: 10, trans: 1 },
        ],
      },
    ],
  });
}

// jsdom has no layout: give the lane a fixed width so midpoint math works.
function stubLane(wrapper, width) {
  const lane = wrapper.find(".lane").element;
  lane.getBoundingClientRect = () => ({
    left: 0,
    top: 0,
    width,
    height: 60,
    right: width,
    bottom: 60,
    x: 0,
    y: 0,
  });
  lane.setPointerCapture = vi.fn();
  lane.releasePointerCapture = vi.fn();
  return lane;
}

function pointerEvent(type, x) {
  const ev = new MouseEvent(type, { bubbles: true, clientX: x });
  // jsdom lacks PointerEvent; define the pointer-only fields.
  Object.defineProperty(ev, "pointerId", { value: 1 });
  return ev;
}

function dragBlock(wrapper, lane, blockIndex, fromX, toX) {
  const blockEl = wrapper.findAll(".block")[blockIndex].element;
  blockEl.dispatchEvent(pointerEvent("pointerdown", fromX));
  lane.dispatchEvent(pointerEvent("pointermove", toX));
  lane.dispatchEvent(pointerEvent("pointerup", toX));
}

describe("SceneTimeline block drag & drop", () => {
  it("reorders blocks when dragged past a neighbour midpoint", () => {
    const scene = makeScene();
    const wrapper = timeline(scene);
    // 300px lane, 30s scene -> 10px/s; block midpoints at 5s/15s/25s
    const lane = stubLane(wrapper, 300);

    // Drag block "a" (midpoint 50px) to 260px: past b's midpoint (150px)
    // and c's midpoint (250px) -> moves to the end.
    dragBlock(wrapper, lane, 0, 50, 260);

    expect(scene.tracks[0].blocks.map((b) => b.label)).toEqual(["b", "c", "a"]);
    // Starts recomputed from cumulative hold (dur 10s each; fade overlaps).
    expect(scene.tracks[0].blocks.map((b) => b.start)).toEqual([0, 10, 20]);
    wrapper.unmount();
  });

  it("does not reorder on a plain click (below threshold)", () => {
    const scene = makeScene();
    const wrapper = timeline(scene);
    const lane = stubLane(wrapper, 300);

    dragBlock(wrapper, lane, 0, 50, 52); // 2px < 6px threshold

    expect(scene.tracks[0].blocks.map((b) => b.label)).toEqual(["a", "b", "c"]);
    // A plain click still selects the block.
    expect(wrapper.vm.sel).toMatchObject({ light: "led-tr:1", i: 0 });
    wrapper.unmount();
  });

  it("edits from-color and direction on the selected block", async () => {
    const scene = makeScene();
    const wrapper = timeline(scene);

    wrapper.vm.selectBlock("led-tr:1", 0);
    wrapper.vm.setFrom({ hsv: { h: 210, s: 80, v: 34 } });
    wrapper.vm.setDir(1);

    const b = scene.tracks[0].blocks[0];
    expect(b.from).toEqual({ hsv: { h: 210, s: 80, v: 34 } });
    expect(b.dir).toBe(1);
    // The cmd chip reflects the from/to fade and reverse direction.
    await wrapper.vm.$nextTick();
    const chip = wrapper.findAll(".cmd-chip")[0].text();
    expect(chip).toContain("from hsv(210,80,34)");
    expect(chip).toContain("dir:rev");

    // Clearing the from color removes the nested from again.
    wrapper.vm.setFrom(null);
    expect(scene.tracks[0].blocks[0].from).toBe(null);
    wrapper.unmount();
  });

  it("shows the generated firmware cmds below each track", () => {
    const scene = makeScene();
    const wrapper = timeline(scene);

    const chips = wrapper.findAll(".cmd-chip");
    expect(chips).toHaveLength(3);
    expect(chips[0].text()).toContain("a: hsv(0,100,100) ramp 1000ms");
    expect(chips[2].text()).toContain("c: hsv(240,100,100) ramp 1000ms");
    wrapper.unmount();
  });

  it("opens the context menu on right-click and selects the block", () => {
    const scene = makeScene();
    const wrapper = timeline(scene);

    wrapper.findAll(".block")[1].element.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true })
    );

    expect(wrapper.vm.blockMenu).toBe(true);
    expect(wrapper.vm.blockMenuSel).toMatchObject({ light: "led-tr:1", i: 1 });
    expect(wrapper.vm.sel).toMatchObject({ light: "led-tr:1", i: 1 });
    // The menu alone must not delete anything.
    expect(scene.tracks[0].blocks).toHaveLength(3);
    wrapper.unmount();
  });

  it("deletes the menu-targeted block via menuDelete", () => {
    const scene = makeScene();
    const wrapper = timeline(scene);

    wrapper.findAll(".block")[1].element.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true })
    );
    wrapper.vm.menuDelete();

    expect(scene.tracks[0].blocks.map((b) => b.label)).toEqual(["a", "c"]);
    expect(scene.tracks[0].blocks.map((b) => b.start)).toEqual([0, 10]);
    wrapper.unmount();
  });

  it("deletes the selected block via the Delete button path", () => {
    const scene = makeScene();
    const wrapper = timeline(scene);

    wrapper.vm.selectBlock("led-tr:1", 0);
    wrapper.vm.removeBlock();

    expect(scene.tracks[0].blocks.map((b) => b.label)).toEqual(["b", "c"]);
    // Selection shifts to the previous index (clamped to 0).
    expect(wrapper.vm.sel).toMatchObject({ light: "led-tr:1", i: 0 });
    expect(wrapper.vm.sel.b.label).toBe("b");
    wrapper.unmount();
  });

  it("renders the last block open-ended with square right corners", () => {
    const scene = makeScene();
    const wrapper = timeline(scene);

    const blocks = wrapper.findAll(".block");
    expect(blocks[0].classes()).not.toContain("open-end");
    expect(blocks[2].classes()).toContain("open-end");
    // The open-end block shows its hold state.
    expect(blocks[2].text()).toContain("holds");
    wrapper.unmount();
  });

  it("extends shorter tracks to the new timeline end when a block is added", async () => {
    const scene = makeScene();
    scene.tracks.push({
      light: "Window",
      blocks: [{ label: "x", color: { hsv: { h: 0, s: 0, v: 100 } }, start: 0, dur: 5, trans: 0 }],
    });
    const wrapper = timeline(scene);

    // Before: the shorter track's last block ends at the scene end (30s).
    const before = wrapper.findAll(".block");
    expect(before[3].element.style.width).toBe("100%");

    // Adding a block to the longer track pushes the timeline end to 35s.
    wrapper.vm.addBlock("led-tr:1");
    await wrapper.vm.$nextTick();
    expect(wrapper.vm.duration).toBe(35);

    // The shorter track's open end now extends to the new end: the block is
    // 5s long starting at 0, but holds until the scene end (35s), so its
    // rendered width is (blockEnd - start)/duration = 35/35 = 100%.
    // (The new block on track 1 sorts after it in the DOM.)
    const after = wrapper.findAll(".block");
    expect(after[4].element.style.width).toBe("100%");
    wrapper.unmount();
  });

  it("opens the block editor dialog on selection and closes it when the track empties", async () => {
    const scene = makeScene();
    const wrapper = timeline(scene);

    expect(wrapper.vm.editorOpen).toBe(false);
    expect(wrapper.find(".block-editor").exists()).toBe(false);
    wrapper.vm.selectBlock("led-tr:1", 1);
    expect(wrapper.vm.editorOpen).toBe(true);
    // The editor is a sliding sidebar rendered inline (not a dialog), so it
    // is present in the component tree on every screen size. The slide-in
    // transition inserts it on the next tick.
    await wrapper.vm.$nextTick();
    expect(wrapper.find(".block-editor").exists()).toBe(true);

    wrapper.vm.deleteBlockAt("led-tr:1", 0);
    wrapper.vm.deleteBlockAt("led-tr:1", 0);
    wrapper.vm.deleteBlockAt("led-tr:1", 0);
    expect(scene.tracks[0].blocks).toHaveLength(0);
    expect(wrapper.vm.sel).toBeNull();
    expect(wrapper.vm.editorOpen).toBe(false);
    wrapper.unmount();
  });

  it("opens the profile-aware picker and stores the picked color natively", async () => {
    const scene = makeScene();
    const wrapper = timeline(scene);
    const getOnOk = captureDialogOk();

    // "led-tr:1" is not a mock light -> legacy picker (no profile).
    wrapper.vm.selectBlock("led-tr:1", 0);
    wrapper.vm.openColorPicker("to");
    expect(mocks.dialogCreate).toHaveBeenCalledTimes(1);
    expect(mocks.dialogCreate.mock.calls[0][0].componentProps.type).toBe("HSV");
    getOnOk()({ hsv: { h: 120, s: 100, v: 100 } });
    // The block stores the picker's native hsvct format, not a hex swatch.
    expect(scene.tracks[0].blocks[0].color).toEqual({
      hsv: { h: 120, s: 100, v: 100 },
    });

    // A tunable-white light keeps the HSV picker (brightness + CT sliders);
    // the emitted ct rides along in the stored hsvct color.
    wrapper.vm.openColorPicker("from");
    expect(mocks.dialogCreate.mock.calls[1][0].componentProps.type).toBe("HSV");
    getOnOk()({ hsv: { h: 0, s: 0, v: 80 }, ct: 3000 });
    expect(scene.tracks[0].blocks[0].from).toEqual({
      hsv: { h: 0, s: 0, v: 80, ct: 3000 },
    });

    // A single-channel light (Strip A) gets the brightness-only RAW picker;
    // the indexed raw result is normalized to named channels.
    scene.tracks.push({
      light: "Strip A",
      blocks: [{ label: "s", color: { raw: { r: 102, g: 224, b: 194, ww: 0, cw: 0 } }, start: 0, dur: 5, trans: 0 }],
    });
    wrapper.vm.selectBlock("Strip A", 0);
    wrapper.vm.openColorPicker("to");
    expect(mocks.dialogCreate.mock.calls[2][0].componentProps.type).toBe("RAW");
    getOnOk()({ raw: [512] });
    expect(scene.tracks[1].blocks[0].color).toEqual({
      raw: { r: 512, g: 0, b: 0, ww: 0, cw: 0 },
    });
    wrapper.unmount();
  });

  it("seeds the picker from the block's current color, keeping its format", () => {
    const scene = makeScene();
    const wrapper = timeline(scene);
    captureDialogOk();

    wrapper.vm.selectBlock("led-tr:1", 0);
    wrapper.vm.openColorPicker("to");
    // Block color hsv(0, 100, 100) seeds the HSV picker directly.
    expect(mocks.dialogCreate.mock.calls[0][0].componentProps.initialColor).toEqual({
      hsv: { h: 0, s: 100, v: 100 },
    });

    // The from-color seeds from `from` when set, else neutral white.
    wrapper.vm.setFrom({ hsv: { h: 240, s: 100, v: 100 } });
    wrapper.vm.openColorPicker("from");
    expect(mocks.dialogCreate.mock.calls[1][0].componentProps.initialColor).toEqual({
      hsv: { h: 240, s: 100, v: 100 },
    });

    // A raw endpoint seeds the RAW picker and keeps the RAW picker type.
    wrapper.vm.setFrom({ raw: { r: 10, g: 20, b: 30, ww: 0, cw: 0 } });
    wrapper.vm.openColorPicker("from");
    expect(mocks.dialogCreate.mock.calls[2][0].componentProps.type).toBe("RAW");
    expect(mocks.dialogCreate.mock.calls[2][0].componentProps.initialColor).toEqual({
      raw: { r: 10, g: 20, b: 30, ww: 0, cw: 0 },
    });
    wrapper.unmount();
  });

  it("shows profile-aware inline color controls in the block editor", async () => {
    const scene = makeScene();
    const wrapper = timeline(scene);

    // Unresolved light (legacy path): no inline controls.
    wrapper.vm.selectBlock("led-tr:1", 0);
    await wrapper.vm.$nextTick();
    expect(wrapper.vm.selProfile).toBeNull();
    expect(wrapper.find(".hsv-stub").exists()).toBe(false);
    expect(wrapper.find(".raw-stub").exists()).toBe(false);

    // Tunable white: brightness + CT section, plus the ww/cw raw picker.
    scene.tracks.push({
      light: "Desk Panel",
      blocks: [{ label: "w", color: { hsv: { h: 0, s: 0, v: 100, ct: 4000 } }, start: 0, dur: 5, trans: 0 }],
    });
    wrapper.vm.selectBlock("Desk Panel", 0);
    await wrapper.vm.$nextTick();
    expect(wrapper.vm.selProfile.ct).toBe(true);
    expect(wrapper.find(".hsv-stub").exists()).toBe(true);
    expect(wrapper.find(".raw-stub").exists()).toBe(true);

    // Single channel: brightness-only control, no raw picker.
    scene.tracks.push({
      light: "Accent LED",
      blocks: [{ label: "a", color: { raw: { r: 512, g: 0, b: 0, ww: 0, cw: 0 } }, start: 0, dur: 5, trans: 0 }],
    });
    wrapper.vm.selectBlock("Accent LED", 0);
    await wrapper.vm.$nextTick();
    expect(wrapper.vm.selProfile.channels).toEqual(["output"]);
    expect(wrapper.find(".hsv-stub").exists()).toBe(true);
    expect(wrapper.find(".raw-stub").exists()).toBe(false);
    wrapper.unmount();
  });

  it("writes inline section edits into the block's end point natively", () => {
    const scene = makeScene();
    const wrapper = timeline(scene);
    scene.tracks.push({
      light: "Desk Panel",
      blocks: [{ label: "w", color: { hsv: { h: 0, s: 0, v: 100, ct: 4000 } }, start: 0, dur: 5, trans: 0 }],
    });
    wrapper.vm.selectBlock("Desk Panel", 0);

    // HsvSection emits { hsv, ct } as siblings; the block stores hsvct.
    wrapper.vm.onSectionColor("to", { hsv: { h: 0, s: 0, v: 60 }, ct: 3000 });
    expect(scene.tracks[1].blocks[0].color).toEqual({
      hsv: { h: 0, s: 0, v: 60, ct: 3000 },
    });

    // RawSection emits named raw channels; stored as raw.
    wrapper.vm.onSectionColor("to", { raw: { r: 100, g: 0, b: 0, ww: 200, cw: 50 } });
    expect(scene.tracks[1].blocks[0].color).toEqual({
      raw: { r: 100, g: 0, b: 0, ww: 200, cw: 50 },
    });
    wrapper.unmount();
  });

  it("keeps the selection following the dragged block", () => {
    const scene = makeScene();
    const wrapper = timeline(scene);
    const lane = stubLane(wrapper, 300);

    dragBlock(wrapper, lane, 0, 50, 260);

    // The block element is re-rendered at its new index; selection follows it.
    const blocks = wrapper.findAll(".block");
    expect(blocks[2].text()).toContain("a");
    expect(wrapper.vm.sel).toMatchObject({ light: "led-tr:1", i: 2 });
    expect(wrapper.vm.sel.b.label).toBe("a");
    wrapper.unmount();
  });
});

describe("SceneTimeline group assignment", () => {
  const groups = [
    { id: "g1", name: "Büro", lights: ["led-tr:1", "led-tr:2"] },
  ];
  const controllers = [
    {
      id: "led-tr",
      name: "led-tr",
      soc: "esp32",
      addr: "10.0.0.1",
      lights: [
        { name: "led-tr:1", index: 0 },
        { name: "led-tr:2", index: 1 },
      ],
    },
  ];

  function timelineWithGroups(scene) {
    return mount(SceneTimeline, {
      props: { scene, groups, controllers },
      global: {
        stubs: ["q-btn", "q-tooltip", "q-badge", "q-input", "q-select", "svgIcon"],
      },
    });
  }

  it("expands the timeline with the group's lights when a group is picked", () => {
    const scene = reactive({
      name: "test",
      groupId: "",
      tracks: [{ light: "led-tr:1", blocks: [] }],
    });
    const wrapper = timelineWithGroups(scene);

    wrapper.vm.setGroup("g1");

    expect(scene.groupId).toBe("g1");
    expect(scene.tracks.map((t) => t.light)).toEqual(["led-tr:1", "led-tr:2"]);
    wrapper.unmount();
  });

  it("keeps existing tracks when the group is cleared", () => {
    const scene = reactive({
      name: "test",
      groupId: "g1",
      tracks: [
        { light: "led-tr:1", blocks: [] },
        { light: "led-tr:2", blocks: [] },
      ],
    });
    const wrapper = timelineWithGroups(scene);

    wrapper.vm.setGroup(null);

    expect(scene.groupId).toBe("");
    expect(scene.tracks.map((t) => t.light)).toEqual(["led-tr:1", "led-tr:2"]);
    wrapper.unmount();
  });

  it("hides the group selector without groups", () => {
    const scene = makeScene();
    const wrapper = timeline(scene);
    expect(wrapper.find(".group-select").exists()).toBe(false);
    wrapper.unmount();
  });
});