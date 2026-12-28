<template>
  <div class="timeline-root">
    <div class="row items-center q-gutter-sm q-mb-md">
      <q-btn flat dense @click="emit('back')">
        <template v-slot:default>
          <svgIcon name="arrow_drop_down" size="18px" class="rotate-90" />
          <span class="q-ml-sm">Back</span>
        </template>
      </q-btn>
      <q-btn color="primary" @click="togglePlay">
        <template v-slot:default>
          <svgIcon
            :name="playing ? 'timer' : 'play_arrow'"
            size="18px"
          />
          <span class="q-ml-sm">{{ playing ? "Pause" : "Preview" }}</span>
        </template>
      </q-btn>
      <q-btn flat dense :disable="!playing" @click="stopPlay">
        <template v-slot:default>
          <svgIcon name="close" size="18px" />
          <span class="q-ml-sm">Stop</span>
        </template>
      </q-btn>
      <div class="text-caption text-grey">
        t = {{ playhead.toFixed(1) }}s / {{ duration }}s
      </div>
      <q-select
        v-if="groups.length"
        :model-value="scene.groupId || null"
        :options="groupOptions"
        label="Group"
        dense
        outlined
        emit-value
        map-options
        clearable
        class="group-select"
        @update:model-value="setGroup"
      >
        <template v-slot:prepend>
          <svgIcon name="light_group" size="18px" />
        </template>
      </q-select>
      <q-btn color="primary" label="Apply" class="q-ml-auto" @click="apply" />
      <q-btn flat label="Capture as new…" />
      <q-btn flat label="Duplicate" />
    </div>

    <q-menu
      v-model="blockMenu"
      :context-menu="true"
      self="top start"
      anchor="bottom start"
    >
      <q-list dense style="min-width: 140px">
        <q-item clickable v-close-popup @click="menuDelete">
          <q-item-section avatar>
            <svgIcon name="delete" size="18px" />
          </q-item-section>
          <q-item-section>Delete block</q-item-section>
        </q-item>
        <q-item
          clickable
          v-close-popup
          :disable="!blockMenuSel || blockMenuSel.i === 0"
          @click="moveBlock(-1)"
        >
          <q-item-section avatar>
            <svgIcon name="arrow_drop_down" size="18px" class="rotate-90" />
          </q-item-section>
          <q-item-section>Move earlier</q-item-section>
        </q-item>
        <q-item
          clickable
          v-close-popup
          :disable="!blockMenuSel || blockMenuSel.i === lastIndexOfTrack"
          @click="moveBlock(1)"
        >
          <q-item-section avatar>
            <svgIcon name="arrow_drop_down" size="18px" class="-rotate-90" />
          </q-item-section>
          <q-item-section>Move later</q-item-section>
        </q-item>
      </q-list>
    </q-menu>

    <div>
      <div>
        <div class="timeline-scroll">
          <div class="tl-grid">
            <div></div>
            <div class="ruler">
              <div
                v-for="s in rulerTicks"
                :key="s"
                class="tick"
                :style="{ left: pct(s) }"
              >
                {{ s }}s
              </div>
            </div>
            <template v-for="t in scene.tracks" :key="t.light">
              <div class="track-label">
                <span class="swatch" :style="{ background: lightColor(t.light) }"></span>
                {{ t.light }}
              </div>
              <div>
              <div class="lane">
                <div
                  v-for="s in rulerTicks"
                  :key="s"
                  class="gridline"
                  :style="{ left: pct(s) }"
                ></div>
                <div
                  v-for="(b, i) in t.blocks"
                  :key="i"
                  class="block"
                  :class="{
                    selected:
                      sel && sel.light === t.light && sel.i === i,
                    active: playing && playhead >= b.start && playhead < b.start + b.dur,
                    dragging: drag && drag.light === t.light && drag.i === i,
                    'open-end': i === t.blocks.length - 1,
                  }"
                  :style="{ background: colorToHex(b.color), left: pct(b.start), width: pct(blockEnd(t, i, duration) - b.start) }"
                  @click="selectBlock(t.light, i)"
                  @pointerdown="onBlockPointerDown($event, t.light, i)"
                  @contextmenu.prevent="openBlockMenu($event, t.light, i)"
                >
                  <div
                    v-if="b.trans"
                    class="fadezone"
                    :style="{ width: pct(b.trans) }"
                  ></div>
                  <div class="block-label">{{ b.label }}</div>
                  <div class="block-sub">
                    {{ b.trans ? "fade " + b.trans + "s" : "instant" }}<template v-if="i === t.blocks.length - 1"> · holds</template>
                  </div>
                </div>
                <div
                  v-if="playing"
                  class="playhead"
                  :style="{ left: pct(playhead) }"
                ></div>
                <q-btn
                  flat
                  dense
                  size="sm"
                  class="add-block-btn"
                  :disable="atQueueLimit(t)"
                  @click="addBlock(t.light)"
                >
                  <template v-slot:default>
                    <svgIcon name="add" size="16px" />
                    <q-tooltip>
                      {{
                        atQueueLimit(t)
                          ? "Queue limit reached (" + queueLimit(t) + " blocks)"
                          : "Add block to this track"
                      }}
                    </q-tooltip>
                  </template>
                </q-btn>
              </div>
              <div class="cmd-preview">
                <code
                  v-for="(c, ci) in trackCmds(t)"
                  :key="ci"
                  class="cmd-chip"
                  :class="{ selected: sel && sel.light === t.light && sel.i === ci }"
                  @click="selectBlock(t.light, ci)"
                >{{ formatCmd(c) }}</code>
              </div>
              </div>
            </template>
          </div>
        </div>
        <div class="text-caption text-grey q-mt-sm">
          Scene transition: <strong>{{ scene.transition }}s crossfade</strong>
          · total duration: <strong>{{ duration }}s</strong>
        </div>
      </div>

      <!-- Sliding right sidebar: overlays the timeline on wide screens,
           slides in as a fixed right pane on narrow ones (a
           right-positioned dialog would not fit on small screens). -->
      <transition name="sidebar-slide">
        <div v-if="editorOpen && sel" class="block-editor">
          <div class="editor-backdrop" @click="editorOpen = false"></div>
          <q-card class="editor-pane">
          <div class="row items-center">
            <div class="text-subtitle2">
              Block
              <q-badge outline color="grey">
                {{ sel.light }} · pos {{ sel.i + 1 }}
              </q-badge>
            </div>
            <q-btn
              flat
              dense
              round
              class="q-ml-auto"
              aria-label="Close block editor"
              @click="editorOpen = false"
            >
              <template v-slot:default>
                <svgIcon name="close" size="18px" />
              </template>
            </q-btn>
          </div>
          <div class="editor-body">
          <!-- Profile-aware color controls, mirroring ColorPickerCard:
               single-channel lights get one brightness control, tunable
               whites brightness + color balance plus a ww/cw raw picker. -->
          <div v-if="selProfile" class="q-mt-md">
            <div class="text-caption text-grey">
              Color controls
              <q-tooltip>
                The controls follow the light's profile, like the color picker
                card: single-channel lights only offer brightness, tunable
                whites brightness and color balance plus raw ww/cw sliders.
              </q-tooltip>
            </div>
            <div class="q-mt-xs">
              <HsvSection
                :key="`hsv-${sel.light}`"
                :profile="selProfile"
                :model-value="endpointColor('to')"
                dialog-height="220px"
                @update:model-value="onSectionColor('to', $event)"
              />
              <RawSection
                v-if="selProfile.channels.length > 1"
                :key="`raw-${sel.light}`"
                :profile="selProfile"
                :model-value="endpointColor('to')"
                dialog-height="220px"
                @update:model-value="onSectionColor('to', $event)"
              />
            </div>
          </div>
          <div class="q-mt-md">
            <div class="text-caption text-grey">Label</div>
            <q-input
              v-model="sel.b.label"
              dense
              outlined
              class="q-mt-xs"
              @update:model-value="onEdited"
            />
          </div>
          <div class="q-mt-md">
            <div class="text-caption text-grey">
              From color
              <q-tooltip>
                Explicit start point (from/to fade). Empty = fade from the
                light's current color (firmware default). Must use the same
                format (hsvct or raw) as the end point: there is no direct
                conversion between them.
              </q-tooltip>
            </div>
            <div class="row q-gutter-xs q-mt-xs items-center">
              <div
                class="picker cursor-pointer"
                :class="{ 'picker-empty': !sel.b.from }"
                :style="{ background: colorToHex(sel.b.from) ?? 'transparent' }"
                :title="sel.b.from ? 'Pick from color' : 'Set from color'"
                @click="openColorPicker('from')"
              ></div>
              <div class="text-caption col">
                {{ colorSummary(sel.b.from) ?? "current color" }}
              </div>
              <q-btn
                v-if="sel.b.from"
                dense
                flat
                color="negative"
                :aria-label="'Clear from color'"
                @click="setFrom(null)"
              >
                <template v-slot:default>
                  <svgIcon name="close" size="16px" />
                </template>
              </q-btn>
              <q-btn
                dense
                outline
                color="primary"
                :aria-label="'Pick from color'"
                @click="openColorPicker('from')"
              >
                <template v-slot:default>
                  <svgIcon name="palette_outlined" size="16px" />
                </template>
              </q-btn>
            </div>
          </div>
          <div class="q-mt-md">
            <div class="text-caption text-grey">
              To color (end point)
            </div>
            <div class="row q-gutter-xs q-mt-xs items-center">
              <div
                class="picker cursor-pointer"
                :style="{ background: colorToHex(sel.b.color) }"
                title="Pick to color"
                @click="openColorPicker('to')"
              ></div>
              <div class="text-caption col">
                {{ colorSummary(sel.b.color) }}
              </div>
              <q-btn
                dense
                outline
                color="primary"
                :aria-label="'Pick to color'"
                @click="openColorPicker('to')"
              >
                <template v-slot:default>
                  <svgIcon name="palette_outlined" size="16px" />
                </template>
              </q-btn>
            </div>
          </div>
          <div class="q-mt-md">
            <div class="text-caption text-grey">
              Direction
              <q-tooltip>
                Reverse flips the hue-rotation direction of the fade
                (firmware `direction` field).
              </q-tooltip>
            </div>
            <q-btn-toggle
              :model-value="sel.b.dir ?? 0"
              spread
              dense
              no-caps
              class="q-mt-xs"
              toggle-color="primary"
              color="grey-8"
              text-color="white"
              :options="[
                { label: 'Forward', value: 0 },
                { label: 'Reverse', value: 1 },
              ]"
              @update:model-value="setDir($event)"
            />
          </div>
          <div class="q-mt-md">
            <div class="text-caption text-grey">From Preset</div>
            <div class="row q-gutter-xs q-mt-xs">
              <q-badge
                v-for="p in presets"
                :key="p.name"
                :color="colorToHex(p.color)"
                clickable
                class="preset-swatch"
                @click="applyPreset(p)"
              >
                <q-tooltip>{{ p.name }}</q-tooltip>
              </q-badge>
            </div>
          </div>
          <div class="q-mt-md">
            <div class="text-caption text-grey">
              Duration (s)
              <q-tooltip>
                Measured time of the block, including its fade-in. Editing the
                fade does not change this: the fade overlaps the previous
                block's hold.
              </q-tooltip>
            </div>
            <q-input
              v-model.number="sel.b.dur"
              type="number"
              min="0"
              dense
              outlined
              class="q-mt-xs"
              @update:model-value="onEdited"
            />
          </div>
          <div class="q-mt-md">
            <div class="text-caption text-grey">
              Fade in (s)
              <q-tooltip>
                Crossfade from the previous block. It overlaps the previous
                block's hold, so it never shifts this block or later ones.
              </q-tooltip>
            </div>
            <q-input
              v-model.number="sel.b.trans"
              type="number"
              min="0"
              dense
              outlined
              class="q-mt-xs"
              @update:model-value="onEdited"
            />
          </div>
          <div class="q-mt-md row q-gutter-sm">
            <q-btn
              flat
              dense
              color="negative"
              :disable="sel.i === 0"
              @click="moveBlock(-1)"
            >
              <template v-slot:default>
                <svgIcon name="arrow_drop_down" size="16px" class="rotate-90" />
                <span class="q-ml-xs">Earlier</span>
              </template>
            </q-btn>
            <q-btn flat dense @click="moveBlock(1)">
              <template v-slot:default>
                <svgIcon name="arrow_drop_down" size="16px" class="-rotate-90" />
                <span class="q-ml-xs">Later</span>
              </template>
            </q-btn>
            <q-btn
              flat
              dense
              color="negative"
              class="q-ml-auto"
              @click="removeBlock"
            >
              <template v-slot:default>
                <svgIcon name="delete" size="16px" />
                <span class="q-ml-xs">Delete</span>
              </template>
            </q-btn>
          </div>
          </div>
          </q-card>
        </div>
      </transition>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onUnmounted } from "vue";
import { Dialog, Notify } from "quasar";
import colorPickerDialog from "src/components/Dialogs/colorPickerDialog.vue";
import HsvSection from "src/components/cards/colorPickerSections/HsvSection.vue";
import RawSection from "src/components/cards/colorPickerSections/RawSection.vue";
import { lightProfile } from "src/services/virtualLights";
import {
  mockPresets as fallbackPresets,
  mockControllers as fallbackControllers,
  lightColor as fallbackLightColor,
} from "./mockData";
import {
  recomputeStarts,
  sceneEnd,
  blockEnd,
  resolveLight,
  queueLimitFor,
  trackToCmds,
  pickerResultToColor,
  colorToHex,
  expandTracksForGroup,
} from "./sceneCommands";
import { applySceneToControllers } from "./scenePlayback";

const props = defineProps({
  scene: { type: Object, required: true },
  // Real-data injection (useGroupsScenesData); falls back to the prototype
  // fixtures so the component stays usable standalone.
  controllers: { type: Array, default: null },
  presets: { type: Array, default: null },
  groups: { type: Array, default: null },
  lightColor: { type: Function, default: null },
});
const emit = defineEmits(["back", "apply", "saved"]);

const controllers = computed(() => props.controllers ?? fallbackControllers);
const presets = computed(() => props.presets ?? fallbackPresets);
const groups = computed(() => props.groups ?? []);
const lightColor = (name) => (props.lightColor ?? fallbackLightColor)(name);

// Group assignment: picking a group expands the timeline with the group's
// lights (empty tracks) so blocks can be added to them; clearing keeps the
// existing tracks.
const groupOptions = computed(() =>
  groups.value.map((g) => ({ label: g.name, value: g.id })),
);
const setGroup = (groupId) => {
  // The scene object is owned by the parent/store and mutated in place
  // throughout this editor (same pattern as block edits).
  // eslint-disable-next-line vue/no-mutating-props
  props.scene.groupId = groupId ?? "";
  // eslint-disable-next-line vue/no-mutating-props
  props.scene.tracks = expandTracksForGroup(
    props.scene,
    groups.value,
    controllers.value,
  );
};

const sel = ref(null);
const editorOpen = ref(false);

    const duration = computed(() => sceneEnd(props.scene));
    const rulerTicks = computed(() => {
      const ticks = [];
      for (let s = 0; s <= duration.value; s += 5) ticks.push(s);
      return ticks;
    });
    const pct = (sec) =>
      (duration.value ? (sec / duration.value) * 100 : 0) + "%";

    const trackOf = (lightName) =>
      props.scene.tracks.find((t) => t.light === lightName);

    // Edits mutate the scene's tracks in place (prototype store = mockScenes),
    // then block starts are recomputed from cumulative fade+hold so the ruler
    // stays consistent — the wire format has no absolute timestamps.
    const onEdited = () => {
      if (!sel.value) return;
      const t = trackOf(sel.value.light);
      if (t) t.blocks = recomputeStarts(t);
      sel.value = sel.value && trackOf(sel.value.light)
        ? { light: sel.value.light, i: sel.value.i, b: trackOf(sel.value.light).blocks[sel.value.i] }
        : null;
    };

    const selectBlock = (lightName, i) => {
      const t = trackOf(lightName);
      sel.value = { light: lightName, i, b: t.blocks[i] };
      editorOpen.value = true;
    };

    const addBlock = (lightName) => {
      const t = trackOf(lightName);
      if (!t || atQueueLimit(t)) return;
      const last = t.blocks[t.blocks.length - 1];
      t.blocks.push({
        id: `blk-${Math.random().toString(36).slice(2, 10)}`,
        label: "New",
        color: last?.color ?? { hsv: { h: 45, s: 16, v: 100, ct: 3000 } },
        from: null,
        dir: 0,
        start: 0,
        dur: 5,
        trans: 1,
      });
      // Rebind the track's blocks so the prop-driven render sees the change.
      Object.assign(t, { blocks: recomputeStarts(t) });
      selectBlock(lightName, t.blocks.length - 1);
    };

    const removeBlock = () => {
      if (!sel.value) return;
      deleteBlockAt(sel.value.light, sel.value.i);
    };

    // Right-click context menu on a block. Quasar's context-menu mode
    // positions the menu at the mouse event itself, so no anchor is needed.
    const blockMenu = ref(false);
    const blockMenuSel = ref(null);
    const openBlockMenu = (ev, lightName, i) => {
      selectBlock(lightName, i);
      blockMenuSel.value = sel.value;
      blockMenu.value = true;
    };
    const lastIndexOfTrack = computed(() => {
      if (!blockMenuSel.value) return -1;
      const t = trackOf(blockMenuSel.value.light);
      return t ? t.blocks.length - 1 : -1;
    });
    const menuDelete = () => {
      if (blockMenuSel.value)
        deleteBlockAt(blockMenuSel.value.light, blockMenuSel.value.i);
    };

    const deleteBlockAt = (lightName, i) => {
      const t = trackOf(lightName);
      if (!t || i < 0 || i >= t.blocks.length) return;
      t.blocks.splice(i, 1);
      t.blocks = recomputeStarts(t);
      // Drop or shift the selection so it never points at a stale block.
      if (sel.value && sel.value.light === lightName) {
        if (t.blocks.length === 0) {
          sel.value = null;
          editorOpen.value = false;
        } else if (sel.value.i >= t.blocks.length)
          sel.value = { light: lightName, i: t.blocks.length - 1, b: t.blocks[t.blocks.length - 1] };
        else if (sel.value.i === i)
          sel.value = { light: lightName, i: Math.max(0, i - 1), b: t.blocks[Math.max(0, i - 1)] };
      }
    };

    const moveBlock = (dir) => {
      if (!sel.value) return;
      const t = trackOf(sel.value.light);
      const j = sel.value.i + dir;
      if (j < 0 || j >= t.blocks.length) return;
      const [b] = t.blocks.splice(sel.value.i, 1);
      t.blocks.splice(j, 0, b);
      t.blocks = recomputeStarts(t);
      selectBlock(sel.value.light, j);
    };

    // Drag & drop reordering within one track, video-timeline style:
    // press a block, move past a threshold, then the block swaps with the
    // neighbour whose midpoint it crosses. Sequence order is what matters
    // (starts are recomputed), so swapping neighbours is enough.
    const drag = ref(null);
    const DRAG_THRESHOLD_PX = 6;

    const onBlockPointerDown = (ev, lightName, i) => {
      if (ev.button !== 0) return;
      const lane = ev.currentTarget.parentElement;
      drag.value = {
        light: lightName,
        i,
        startX: ev.clientX,
        lane,
        moved: false,
      };
      lane.setPointerCapture(ev.pointerId);
      lane.addEventListener("pointermove", onDragMove);
      lane.addEventListener("pointerup", onDragEnd, { once: true });
      lane.addEventListener("pointercancel", onDragEnd, { once: true });
    };

    const onDragMove = (ev) => {
      const d = drag.value;
      if (!d) return;
      if (!d.moved) {
        if (Math.abs(ev.clientX - d.startX) < DRAG_THRESHOLD_PX) return;
        d.moved = true;
      }
      const t = trackOf(d.light);
      const blocks = t.blocks;
      if (blocks.length < 2) return;
      const rect = d.lane.getBoundingClientRect();
      const x = ev.clientX - rect.left;
      const midpoints = blocks.map((b) => ((b.start + b.dur / 2) / duration.value) * rect.width);
      let j = d.i;
      while (j > 0 && x < midpoints[j - 1]) j--;
      while (j < blocks.length - 1 && x > midpoints[j + 1]) j++;
      if (j !== d.i) {
        const [b] = blocks.splice(d.i, 1);
        blocks.splice(j, 0, b);
        // recomputeStarts returns a new array; rebind the track before
        // re-reading it so the next pointermove sees the updated blocks.
        t.blocks = recomputeStarts(t);
        d.i = j;
        if (sel.value && sel.value.light === d.light) {
          sel.value = { light: d.light, i: j, b: t.blocks[j] };
        }
      }
    };

    const onDragEnd = () => {
      const d = drag.value;
      drag.value = null;
      if (!d) return;
      const lane = d.lane;
      lane.removeEventListener("pointermove", onDragMove);
      // Keep the dragged block selected after a drag; select on plain click.
      selectBlock(d.light, d.i);
    };

    // A preset applies its native color (hsvct or raw) to the block.
    const applyPreset = (p) => {
      if (!sel.value) return;
      sel.value.b.color = p.color;
      onEdited();
    };

    const setFrom = (val) => {
      if (!sel.value) return;
      sel.value.b.from = val || null;
      onEdited();
    };

    // Color picking reuses the app's picker sections (HsvSection /
    // RawSection) via colorPickerDialog, driven by the track light's profile:
    // RGB lights get the HSV wheel, tunable-white lights the brightness + CT
    // sliders plus a ww/cw raw picker, single-channel lights a brightness-only
    // control. The picked result is stored in the block in the picker's native
    // format (hsvct or raw) — no hex round-trip.
    const trackProfile = (lightName) => {
      const resolved = resolveLight(lightName, controllers.value);
      const light = resolved?.controller?.lights?.[resolved.lightIndex];
      return lightProfile(light);
    };
    // Profile of the selected block's light (null when unresolved, e.g. the
    // legacy picker path). Drives the inline color controls in the editor.
    const selProfile = computed(() => {
      if (!sel.value) return null;
      const resolved = resolveLight(sel.value.light, controllers.value);
      if (!resolved) return null;
      return lightProfile(resolved.controller.lights[resolved.lightIndex]);
    });
    // Seed value for the inline sections: the endpoint's native color, or a
    // neutral default when the endpoint is empty.
    const endpointColor = (target) => {
      const color =
        target === "from" ? sel.value?.b.from : sel.value?.b.color;
      if (color?.hsv) return { hsv: { ...color.hsv } };
      if (color?.raw) return { raw: { ...color.raw } };
      return { hsv: { h: 0, s: 0, v: 100 } };
    };
    // Inline section edits write straight into the block's end point, keeping
    // the section's native format (hsvct or raw).
    const onSectionColor = (target, result) => {
      const color = pickerResultToColor(result);
      if (!color || !sel.value) return;
      if (target === "from") setFrom(color);
      else {
        sel.value.b.color = color;
        onEdited();
      }
    };
    // Seed the picker from the endpoint's current color, keeping its format:
    // an hsvct endpoint seeds the HSV picker, a raw endpoint the RAW picker.
    const pickerInitialColor = (target) => {
      const color =
        target === "from" ? sel.value?.b.from : sel.value?.b.color;
      if (color?.hsv) {
        return { hsv: { h: color.hsv.h ?? 0, s: color.hsv.s ?? 0, v: color.hsv.v ?? 0, ...(color.hsv.ct !== undefined ? { ct: color.hsv.ct } : {}) } };
      }
      if (color?.raw) return { raw: color.raw };
      return { hsv: { h: 0, s: 0, v: 100 } };
    };
    const openColorPicker = (target) => {
      if (!sel.value) return;
      const resolved = resolveLight(sel.value.light, controllers.value);
      const profile = trackProfile(sel.value.light);
      const singleChannel = profile.channels.length === 1;
      const current =
        target === "from" ? sel.value?.b.from : sel.value?.b.color;
      // A raw endpoint keeps the RAW picker; otherwise the profile decides
      // (single-channel lights use the brightness-only HSV control). The
      // dialog offers HSV / RAW / Presets tabs, so a preset pick is possible
      // from here too.
      const type = current?.raw || singleChannel ? "RAW" : "HSV";
      const dialogProps = {
        type,
        initialColor: pickerInitialColor(target),
      };
      // When the track light resolves to a real controller light, hand the
      // dialog the advanced-mode props so the result carries light_id and the
      // live light color can seed the picker.
      if (resolved?.controller && resolved.controller.lights?.[resolved.lightIndex]) {
        const light = resolved.controller.lights[resolved.lightIndex];
        dialogProps.controller = resolved.controller;
        dialogProps.info = resolved.controller.info;
        dialogProps.lights = resolved.controller.lights;
        dialogProps.initialLightId = light.id;
      }
      Dialog.create({
        component: colorPickerDialog,
        componentProps: dialogProps,
      }).onOk((result) => {
        const color = pickerResultToColor(result);
        if (!color || !sel.value) return;
        if (target === "from") setFrom(color);
        else {
          sel.value.b.color = color;
          onEdited();
        }
      });
    };
    // Short human-readable summary of a block color for the editor rows.
    const colorSummary = (color) => {
      if (!color) return null;
      if (color.hsv) {
        const { h, s, v, ct } = color.hsv;
        const base = `hsv(${Math.round(h)}, ${Math.round(s)}, ${Math.round(v)})`;
        return ct !== undefined ? `${base} · ${Math.round(ct)}K` : base;
      }
      if (color.raw) {
        const { r, g, b, ww, cw } = color.raw;
        return `raw(${r}, ${g}, ${b}, ${ww}, ${cw})`;
      }
      return null;
    };
    const setDir = (val) => {
      if (!sel.value) return;
      sel.value.b.dir = val;
      onEdited();
    };

    // Testing aid: show the firmware `cmds` entries generated for each track
    // below its lane, so the wire format is visible while authoring.
    const trackCmds = (t) => {
      const resolved = resolveLight(t.light, controllers.value);
      return trackToCmds(t, resolved?.lightIndex ?? -1);
    };
    const formatCmd = (c) => {
      const fmt = (v) =>
        v.hsv
          ? `hsv(${v.hsv.h},${v.hsv.s},${v.hsv.v}${v.hsv.ct !== undefined ? "," + v.hsv.ct : ""})`
          : `raw(${v.r},${v.g},${v.b},${v.ww},${v.cw})`;
      const fromSrc = c.hsv?.from ?? c.raw?.from;
      const target = c.hsv ? fmt({ hsv: c.hsv }) : fmt(c.raw);
      const from = fromSrc ? ` from ${fmt({ hsv: fromSrc })}` : "";
      const dir = c.d === 1 ? " dir:rev" : "";
      const light = c.light !== undefined ? ` light:${c.light}` : "";
      return `${c.name ?? "?"}: ${target}${from} ramp ${c.t}ms${dir}${light}`;
    };

    // Firmware queue ceiling per controller SoC (ESP32: 100, ESP8266: 20).
    const queueLimit = (t) => {
      const resolved = resolveLight(t.light, controllers.value);
      return queueLimitFor(resolved?.controller);
    };
    const atQueueLimit = (t) => t.blocks.length >= queueLimit(t);

    const playhead = ref(0);
    const playing = ref(false);
    let timer = null;
    const togglePlay = () => {
      if (playing.value) {
        clearInterval(timer);
        playing.value = false;
        return;
      }
      playhead.value = 0;
      playing.value = true;
      timer = setInterval(() => {
        playhead.value += 0.1;
        if (playhead.value >= duration.value) {
          playhead.value = duration.value;
          clearInterval(timer);
          playing.value = false;
        }
      }, 100);
    };
    const stopPlay = () => {
      clearInterval(timer);
      playing.value = false;
      playhead.value = 0;
    };
    onUnmounted(() => clearInterval(timer));

    // Apply: send the scene's commands to every controller that owns a track
    // light. The parent owns persistence; we only emit so it can save first.
    const applying = ref(false);
    const apply = async () => {
      if (applying.value) return;
      applying.value = true;
      try {
        const results = await applySceneToControllers(props.scene, controllers.value);
        const failed = results.filter((r) => !r.ok);
        if (failed.length === 0) {
          Notify.create({
            type: "positive",
            message: `Applied "${props.scene.name}" to ${results.length} controller${results.length === 1 ? "" : "s"}`,
          });
        } else {
          Notify.create({
            type: "warning",
            message: `Applied to ${results.length - failed.length}, failed on ${failed.length}: ${failed
              .map((f) => f.error ?? f.controllerId)
              .join(", ")}`,
          });
        }
        emit("apply", results);
      } catch (e) {
        Notify.create({ type: "negative", message: `Apply failed: ${e.message ?? e}` });
      } finally {
        applying.value = false;
      }
    };

</script>

<style scoped>
.timeline-root {
  position: relative;
}
/* Sliding right sidebar for the block editor. The wrapper is the modal
   layer (backdrop + pane); the pane itself is an opaque q-card. */
.block-editor {
  position: absolute;
  inset: 0;
  z-index: 10;
}
.editor-backdrop {
  position: absolute;
  inset: 0;
  background: rgba(0, 0, 0, 0.45);
}
.editor-pane {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  width: min(420px, 100%);
  display: flex;
  flex-direction: column;
  border-radius: 8px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
}
.editor-body {
  flex: 1;
  overflow-y: auto;
  min-height: 0;
}
.sidebar-slide-enter-active,
.sidebar-slide-leave-active {
  transition: transform 0.25s ease;
}
.sidebar-slide-enter-from,
.sidebar-slide-leave-to {
  transform: translateX(100%);
}
/* Narrow screens: the editor slides in over the whole viewport (the
   timeline column is too narrow to host it). */
@media (max-width: 600px) {
  .block-editor {
    position: fixed;
    z-index: 3000; /* above q-layout drawers */
  }
  .editor-pane {
    width: min(420px, 92vw);
    border-radius: 0;
  }
}
.timeline-scroll {
  overflow-x: auto;
  padding-bottom: 6px;
}
.tl-grid {
  display: grid;
  grid-template-columns: 130px 1fr;
  gap: 10px;
  /* Fill the full available width; the per-second minimum only kicks in
     when the container is too narrow to stay readable. */
  width: 100%;
  min-width: min(560px, 100%);
}
/* Very wide screens: give the timeline more room per second so long
   scenes stay readable instead of compressing into the column. */
@media (min-width: 1920px) {
  .tl-grid {
    min-width: min(1100px, 100%);
  }
}
.ruler {
  position: relative;
  height: 22px;
  border-bottom: 1px solid rgba(128, 128, 128, 0.4);
}
.tick {
  position: absolute;
  top: 0;
  height: 100%;
  border-left: 1px solid rgba(128, 128, 128, 0.4);
  padding-left: 4px;
  font-size: 10px;
  color: grey;
}
.track-label {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  padding: 8px 0;
  border-bottom: 1px solid rgba(128, 128, 128, 0.3);
}
.lane {
  position: relative;
  height: 60px;
}
.cmd-preview {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  padding: 4px 0 8px;
  border-bottom: 1px solid rgba(128, 128, 128, 0.3);
}
.cmd-chip {
  font-size: 10px;
  line-height: 1.4;
  padding: 2px 6px;
  border-radius: 4px;
  border: 1px solid rgba(128, 128, 128, 0.35);
  background: rgba(128, 128, 128, 0.12);
  cursor: pointer;
  white-space: nowrap;
}
.cmd-chip.selected {
  outline: 2px solid #4f8cff;
}
.gridline {
  position: absolute;
  top: 0;
  height: 100%;
  border-left: 1px solid rgba(128, 128, 128, 0.1);
}
.block {
  position: absolute;
  top: 8px;
  height: 44px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.2);
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 4px 8px;
  font-size: 11px;
  cursor: pointer;
  color: #10131a;
  font-weight: 600;
  overflow: hidden;
  white-space: nowrap;
}
.block.selected {
  outline: 2px solid #4f8cff;
}
/* The last block of a track is open-ended (the light holds its last color),
   so its open end gets square corners. */
.block.open-end {
  border-top-right-radius: 0;
  border-bottom-right-radius: 0;
}
.block.dragging {
  opacity: 0.7;
  cursor: grabbing;
  z-index: 3;
}
.block.active {
  box-shadow: 0 0 0 2px #fff inset;
}
.block-sub {
  font-weight: 400;
  opacity: 0.75;
}
.fadezone {
  position: absolute;
  left: 0;
  top: 0;
  height: 100%;
  background: linear-gradient(90deg, rgba(0, 0, 0, 0.45), transparent);
  pointer-events: none;
}
.add-block-btn {
  position: absolute;
  right: 4px;
  top: 50%;
  transform: translateY(-50%);
  opacity: 0.55;
  z-index: 4;
}
.add-block-btn:hover {
  opacity: 1;
}
.playhead {
  position: absolute;
  top: 0;
  height: 100%;
  width: 2px;
  background: #ff5470;
  pointer-events: none;
  z-index: 5;
}
.playhead::before {
  content: "";
  position: absolute;
  top: -4px;
  left: -4px;
  border: 5px solid transparent;
  border-top-color: #ff5470;
}
.swatch {
  width: 16px;
  height: 16px;
  border-radius: 4px;
  border: 1px solid rgba(128, 128, 128, 0.4);
  display: inline-block;
}
.picker {
  width: 44px;
  height: 30px;
  flex: 0 0 auto;
  border-radius: 6px;
  border: 1px solid rgba(128, 128, 128, 0.4);
}
.picker-empty {
  border-style: dashed;
}
.preset-swatch {
  width: 30px;
  height: 30px;
  border-radius: 6px;
}
@media (max-width: 600px) {
  .tl-grid {
    grid-template-columns: 90px 1fr;
  }
}
</style>