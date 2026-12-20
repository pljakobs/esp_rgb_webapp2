<template>
  <div>
    <scene-timeline
      v-if="openScene"
      :scene="openScene"
      @back="openScene = null"
    />
    <template v-else>
      <div class="row items-center q-gutter-sm q-mb-md">
        <q-btn color="primary" icon="photo_camera" label="Capture Scene" />
        <q-btn icon="add" label="New Scene" />
        <q-btn flat icon="sync" label="Run Sync" class="q-ml-auto" />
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
                <q-icon
                  v-if="s.favorite"
                  name="star"
                  color="warning"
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
                  :style="{ background: t.blocks[0].color }"
                ></span>
              </div>
            </q-card-section>
            <q-separator />
            <q-card-actions>
              <q-btn color="primary" label="Apply" class="full-width" />
              <q-btn flat label="Edit" @click="openScene = s" />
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

export default {
  name: "ScenesCard",
  components: { SceneTimeline },
  setup() {
    const openScene = ref(null);
    const scenes = mockScenes;
    const groupName = (id) =>
      mockGroups.find((g) => g.id === id)?.name ?? id;
    return { openScene, scenes, groupName };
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