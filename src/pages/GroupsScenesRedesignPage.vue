<template>
  <div class="interaction-page">
    <div class="row items-center q-mb-md">
      <div class="text-h6">Groups &amp; Scenes — redesign prototype</div>
      <q-btn
        flat
        dense
        icon="science"
        label="old UI"
        class="q-ml-auto"
        @click="$router.push('/GroupsAndScenes')"
      />
    </div>

    <q-tabs v-model="card" dense class="text-primary q-mb-md">
      <q-tab name="groups" icon="folder" label="Groups" />
      <q-tab name="scenes" icon="movie" label="Scenes" />
      <q-tab name="controllers" icon="router" label="Controllers" />
    </q-tabs>

    <q-separator class="q-mb-md" />

    <groups-card v-if="card === 'groups'" />
    <scenes-card v-else-if="card === 'scenes'" />
    <controllers-card v-else />
  </div>
</template>

<script>
import { ref } from "vue";
import GroupsCard from "src/components/cards/groupsScenesRedesign/GroupsCard.vue";
import ScenesCard from "src/components/cards/groupsScenesRedesign/ScenesCard.vue";
import ControllersCard from "src/components/cards/groupsScenesRedesign/ControllersCard.vue";

export default {
  name: "GroupsScenesRedesignPage",
  components: { GroupsCard, ScenesCard, ControllersCard },
  setup() {
    const card = ref("scenes");
    return { card };
  },
};
</script>

<style scoped>
.interaction-page {
  min-height: 80vh;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  justify-content: flex-start;
}
</style>