<template>
  <div>
    <scene-timeline
      v-if="openScene"
      :scene="openScene"
      @back="openScene = null"
    />
    <template v-else>
      <div class="row items-center q-gutter-sm q-mb-md">
        <q-btn color="primary">
          <template v-slot:default>
            <svgIcon name="photo" size="18px" />
            <span class="q-ml-sm">Capture Scene</span>
          </template>
        </q-btn>
        <q-btn>
          <template v-slot:default>
            <svgIcon name="add" size="18px" />
            <span class="q-ml-sm">New Scene</span>
          </template>
        </q-btn>
        <q-btn flat class="q-ml-auto">
          <template v-slot:default>
            <svgIcon name="refresh" size="18px" />
            <span class="q-ml-sm">Run Sync</span>
          </template>
        </q-btn>
      </div>
      <div class="text-caption text-grey q-mb-md">
        Apply sends the scene's settings to its group's lights without
        modifying the scene.
      </div>
      <div class="row q-col-gutter-md">
        <div v-for="s in scenes" :key="s.id" class="col-12 col-sm-6 col-md-4">
          <q-card flat bordered>
            <q-card-section>
              <div class="row items-center">
                <div class="text-subtitle1">{{ s.name }}</div>
                <svgIcon
                  v-if="s.favorite"
                  name="star_outlined"
                  :isSelected="s.favorite"
                  size="20px"
                  class="q-ml-xs"
                />
              </div>
              <div class="text-caption text-grey">{{ groupName(s.groupId) }}</div>
              <div class="row q-gutter-xs q-my-sm">
                <span
                  v-for="(t, i) in s.tracks"
                  :key="i"
                  class="preview-swatch"
                  :style="{ background: colorToHex(t.blocks[0].color) }"
                ></span>
              </div>
            </q-card-section>
            <q-separator />
            <q-card-actions class="row items-center q-gutter-sm">
              <q-btn color="primary">
                <template v-slot:default>
                  <svgIcon name="play_arrow" size="18px" />
                  <span class="q-ml-sm">Apply</span>
                </template>
              </q-btn>
              <q-btn flat @click="openScene = s">
                <template v-slot:default>
                  <svgIcon name="edit" size="18px" />
                  <span class="q-ml-sm">Edit</span>
                </template>
              </q-btn>
            </q-card-actions>
          </q-card>
        </div>
      </div>
    </template>
  </div>
</template>

<script>
import { ref } from "vue";
import SceneTimeline from "./SceneTimeline.vue";
import { mockScenes, mockGroups } from "./mockData";
import { colorToHex } from "./sceneCommands";

export default {
  name: "ScenesCard",
  components: { SceneTimeline },
  setup() {
    const openScene = ref(null);
    const scenes = mockScenes;
    const groupName = (id) =>
      mockGroups.find((g) => g.id === id)?.name ?? id;
    return { openScene, scenes, groupName, colorToHex };
  },
};
</script>

<style scoped>
.preview-swatch {
  width: 18px;
  height: 18px;
  border-radius: 4px;
  border: 1px solid rgba(128, 128, 128, 0.4);
  display: inline-block;
}
</style>