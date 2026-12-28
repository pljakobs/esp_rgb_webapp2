<template>
  <div>
    <scene-timeline
      v-if="openScene"
      :scene="openScene"
      :controllers="controllers"
      :presets="presets"
      :groups="groups"
      :light-color="lightColor"
      @back="onBack"
      @apply="onApplied"
    />
    <template v-else>
      <div class="row items-center q-gutter-sm q-mb-md">
        <q-btn color="primary">
          <template v-slot:default>
            <svgIcon name="photo" size="18px" />
            <span class="q-ml-sm">Capture Scene</span>
          </template>
        </q-btn>
        <q-btn @click="createScene">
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
        Apply sends the scene's blocks to its group's lights without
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
              <div class="text-caption text-grey">
                {{ groupName(s.groupId) || "No group" }}
              </div>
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
              <q-btn color="primary" @click="applyScene(s)">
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
              <q-btn flat color="negative" class="q-ml-auto" @click="deleteScene(s)">
                <template v-slot:default>
                  <svgIcon name="delete" size="18px" />
                  <span class="q-ml-sm">Delete</span>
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
import { Dialog, Notify } from "quasar";
import deleteItemDialog from "src/components/Dialogs/deleteItemDialog.vue";
import sceneGroupPickerDialog from "src/components/Dialogs/sceneGroupPickerDialog.vue";
import SceneTimeline from "./SceneTimeline.vue";
import { colorToHex, expandTracksForGroup } from "./sceneCommands";
import { useGroupsScenesData } from "./useGroupsScenesData";
import { applySceneToControllers } from "./scenePlayback";

export default {
  name: "ScenesCard",
  components: { SceneTimeline },
  setup() {
    const {
      controllers,
      scenes,
      groups,
      presets,
      loading,
      error,
      load,
      saveScene,
      newScene,
      lightColor,
    } = useGroupsScenesData();
    const openScene = ref(null);
    const groupName = (id) => groups.value.find((g) => g.id === id)?.name ?? id;

    // A new scene picks its group up front: the timeline then opens with
    // that group's lights as tracks. Leaving the group empty creates a
    // groupless scene whose lights are picked manually in the timeline.
    const createScene = () => {
      Dialog.create({
        component: sceneGroupPickerDialog,
        componentProps: { groups: groups.value },
      }).onOk((result) => {
        const scene = newScene();
        scene.groupId = result.groupId;
        scene.tracks = expandTracksForGroup(
          scene,
          groups.value,
          controllers.value,
        );
        openScene.value = scene;
      });
    };

    // Delete goes through the shared confirmation dialog, which broadcasts
    // the delete to all controllers and updates the local store.
    const deleteScene = (scene) => {
      Dialog.create({
        component: deleteItemDialog,
        componentProps: { item: scene, itemType: "scene" },
      });
    };

    const applyScene = async (scene) => {
      try {
        const results = await applySceneToControllers(scene, controllers.value);
        const failed = results.filter((r) => !r.ok);
        if (failed.length === 0) {
          Notify.create({
            type: "positive",
            message: `Applied "${scene.name}" to ${results.length} controller${results.length === 1 ? "" : "s"}`,
          });
        } else {
          Notify.create({
            type: "warning",
            message: `Applied to ${results.length - failed.length}, failed on ${failed.length}: ${failed
              .map((f) => f.error ?? f.controllerId)
              .join(", ")}`,
          });
        }
      } catch (e) {
        Notify.create({ type: "negative", message: `Apply failed: ${e.message ?? e}` });
      }
    };

    const onBack = async () => {
      const scene = openScene.value;
      openScene.value = null;
      if (!scene) return;
      try {
        const result = await saveScene(scene);
        if (result?.success === false) {
          Notify.create({ type: "warning", message: `Saved locally only: ${result.error ?? "sync failed"}` });
        }
      } catch (e) {
        Notify.create({ type: "negative", message: `Save failed: ${e.message ?? e}` });
      }
    };

    const onApplied = () => {
      // The timeline already notified; nothing else to do here.
    };

    load();

    return {
      openScene,
      scenes,
      controllers,
      presets,
      lightColor,
      loading,
      error,
      groupName,
      colorToHex,
      createScene,
      deleteScene,
      applyScene,
      onBack,
      onApplied,
    };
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