<template>
  <div>
    <div class="row items-center q-gutter-sm q-mb-md">
      <q-btn flat dense label="Back" @click="$emit('back')">
        <template v-slot:default>
          <svgIcon name="arrow_drop_down" size="18px" class="rotate-90" />
          <span class="q-ml-sm">Back</span>
        </template>
      </q-btn>
      <q-btn
        color="primary"
        :label="playing ? 'Pause' : 'Preview'"
        @click="togglePlay"
      >
        <template v-slot:default>
          <svgIcon
            :name="playing ? 'timer' : 'play_arrow'"
            size="18px"
          />
          <span class="q-ml-sm">{{ playing ? "Pause" : "Preview" }}</span>
        </template>
      </q-btn>
      <q-btn
        flat
        dense
        label="Stop"
        :disable="!playing"
        @click="stopPlay"
      >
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

    <div class="row q-col-gutter-md">
      <div class="col-12 col-xl-9">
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
                  }"
                  :style="{ background: b.color, left: pct(b.start), width: pct(b.dur) }"
                  @click="sel = { light: t.light, i, b }"
                >
                  <div
                    v-if="b.trans"
                    class="fadezone"
                    :style="{ width: pct(b.trans) }"
                  ></div>
                  <div class="block-label">{{ b.label }}</div>
                  <div class="block-sub">
                    {{ b.trans ? "fade " + b.trans + "s" : "instant" }}
                  </div>
                </div>
                <div
                  v-if="playing"
                  class="playhead"
                  :style="{ left: pct(playhead) }"
                ></div>
              </div>
            </template>
          </div>
        </div>
        <div class="text-caption text-grey q-mt-sm">
          Scene transition: <strong>{{ scene.transition }}s crossfade</strong>
          · total duration: <strong>{{ duration }}s</strong>
        </div>
      </div>

      <div class="col-12 col-xl-3">
        <div v-if="sel">
          <div class="text-subtitle2">
            Setting
            <q-badge outline color="grey">
              {{ sel.light }} · pos {{ sel.i + 1 }}
            </q-badge>
          </div>
          <div class="q-mt-md">
            <div class="text-caption text-grey">Target color</div>
            <div class="picker q-mt-xs" :style="{ background: sel.b.color }"></div>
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
              >
                <q-tooltip>{{ p.name }}</q-tooltip>
              </q-badge>
            </div>
          </div>
          <div class="q-mt-md">
            <div class="text-caption text-grey">Timing</div>
            <div class="text-body2">
              starts at {{ sel.b.start }}s · holds {{ sel.b.dur }}s
            </div>
          </div>
          <div class="q-mt-md">
            <div class="text-caption text-grey">Transition</div>
            <div class="text-body2">fade {{ sel.b.trans || 0 }}s</div>
          </div>
        </div>
        <div v-else class="text-body2 text-grey">
          Click a setting block to edit its color, preset, and transition.
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import { ref, computed, onUnmounted } from "vue";
import { mockPresets, lightColor, sceneDuration } from "./mockData";

export default {
  name: "SceneTimeline",
  props: {
    scene: { type: Object, required: true },
  },
  emits: ["back"],
  setup(props) {
    const sel = ref(null);
    const presets = mockPresets;

    const duration = computed(() => sceneDuration(props.scene));
    const rulerTicks = computed(() => {
      const ticks = [];
      for (let s = 0; s <= duration.value; s += 5) ticks.push(s);
      return ticks;
    });
    const pct = (sec) =>
      (duration.value ? (sec / duration.value) * 100 : 0) + "%";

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

    return {
      sel,
      presets,
      duration,
      rulerTicks,
      pct,
      playhead,
      playing,
      togglePlay,
      stopPlay,
      lightColor,
    };
  },
};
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
  min-width: 560px;
}
/* Very wide screens: give the timeline more room per second so long
   scenes stay readable instead of compressing into the column. */
@media (min-width: 1920px) {
  .tl-grid {
    min-width: 1100px;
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
  border-bottom: 1px solid rgba(128, 128, 128, 0.3);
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