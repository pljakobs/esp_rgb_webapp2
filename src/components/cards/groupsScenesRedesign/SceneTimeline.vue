<template>
  <div>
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
      <q-btn color="primary" label="Apply" class="q-ml-auto" />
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
                  :style="{ background: b.color, left: pct(b.start), width: pct(blockEnd(t, i, duration) - b.start) }"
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

      <q-dialog v-model="editorOpen" position="right" :max-width="420">
        <q-card v-if="sel" class="block-editor">
          <q-card-section class="q-pb-none">
            <div class="text-subtitle2">
              Block
              <q-badge outline color="grey">
                {{ sel.light }} · pos {{ sel.i + 1 }}
              </q-badge>
            </div>
          </q-card-section>
          <q-card-section>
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
                light's current color (firmware default).
              </q-tooltip>
            </div>
            <div class="row q-gutter-xs q-mt-xs">
              <q-input
                :model-value="sel.b.from ?? ''"
                dense
                outlined
                placeholder="current color"
                clearable
                class="col"
                @update:model-value="setFrom($event)"
              />
              <q-btn
                dense
                outline
                color="primary"
                :aria-label="'Pick from color'"
                @click="openColorPicker('from')"
              >
                <template v-slot:default>
                  <svgIcon name="palette" size="16px" />
                </template>
              </q-btn>
            </div>
            <div
              v-if="sel.b.from"
              class="picker q-mt-xs"
              :style="{ background: sel.b.from }"
            ></div>
          </div>
          <div class="q-mt-md">
            <div class="text-caption text-grey">
              To color (end point)
            </div>
            <div class="row q-gutter-xs q-mt-xs">
              <q-input
                v-model="sel.b.color"
                dense
                outlined
                placeholder="#rrggbb"
                class="col"
                @update:model-value="onEdited"
              />
              <q-btn
                dense
                outline
                color="primary"
                :aria-label="'Pick to color'"
                @click="openColorPicker('to')"
              >
                <template v-slot:default>
                  <svgIcon name="palette" size="16px" />
                </template>
              </q-btn>
            </div>
            <div
              class="picker q-mt-xs"
              :style="{ background: sel.b.color }"
            ></div>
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
                :color="p.color"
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
          </q-card-section>
          <q-card-actions align="right">
            <q-btn flat dense color="primary" v-close-popup>Done</q-btn>
          </q-card-actions>
        </q-card>
      </q-dialog>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onUnmounted } from "vue";
import { Dialog, colors } from "quasar";
import colorPickerDialog from "src/components/Dialogs/colorPickerDialog.vue";
import { lightProfile } from "src/services/virtualLights";
import { mockPresets, mockControllers, lightColor } from "./mockData";
import {
  recomputeStarts,
  sceneEnd,
  blockEnd,
  resolveLight,
  queueLimitFor,
  trackToCmds,
  pickerResultToHex,
} from "./sceneCommands";

const { hexToRgb, rgbToHsv } = colors;

const props = defineProps({
  scene: { type: Object, required: true },
});
const emit = defineEmits(["back"]);
    const sel = ref(null);
    const editorOpen = ref(false);
    const presets = mockPresets;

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
        label: "New",
        color: last?.color ?? "#fff3d6",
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
    // sliders, single-channel lights a brightness-only control. The picked
    // result is converted back to the block's hex swatch.
    const trackProfile = (lightName) => {
      const resolved = resolveLight(lightName, mockControllers);
      const light = resolved?.controller?.lights?.[resolved.lightIndex];
      return lightProfile(light);
    };
    const pickerInitialColor = (target) => {
      const hex = target === "from" ? sel.value?.b.from : sel.value?.b.color;
      const rgb = hexToRgb(hex ?? "#ffffff");
      const hsv = rgbToHsv(rgb);
      return { hsv: { h: hsv.h, s: hsv.s, v: hsv.v } };
    };
    const openColorPicker = (target) => {
      if (!sel.value) return;
      const profile = trackProfile(sel.value.light);
      const singleChannel = profile.channels.length === 1;
      Dialog.create({
        component: colorPickerDialog,
        componentProps: {
          type: singleChannel ? "RAW" : "HSV",
          initialColor: pickerInitialColor(target),
        },
      }).onOk((result) => {
        const hex = pickerResultToHex(result);
        if (!hex || !sel.value) return;
        if (target === "from") setFrom(hex);
        else {
          sel.value.b.color = hex;
          onEdited();
        }
      });
    };
    const setDir = (val) => {
      if (!sel.value) return;
      sel.value.b.dir = val;
      onEdited();
    };

    // Testing aid: show the firmware `cmds` entries generated for each track
    // below its lane, so the wire format is visible while authoring.
    const trackCmds = (t) => {
      const resolved = resolveLight(t.light, mockControllers);
      return trackToCmds(t, resolved?.lightIndex ?? -1);
    };
    const formatCmd = (c) => {
      const raw = c.raw;
      const target = `rgb(${raw.r},${raw.g},${raw.b})`;
      const from = c.rawFrom
        ? ` from rgb(${c.rawFrom.r},${c.rawFrom.g},${c.rawFrom.b})`
        : "";
      const dir = c.direction === 1 ? " dir:rev" : "";
      const light = c.light !== undefined ? ` light:${c.light}` : "";
      return `${c.name ?? "?"}: ${target}${from} ramp ${c.ramp}ms${dir}${light}`;
    };

    // Firmware queue ceiling per controller SoC (ESP32: 100, ESP8266: 20).
    const queueLimit = (t) => {
      const resolved = resolveLight(t.light, mockControllers);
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

</script>

<style scoped>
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
  height: 90px;
  border-radius: 8px;
  border: 1px solid rgba(128, 128, 128, 0.4);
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