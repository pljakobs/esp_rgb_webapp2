<template>
  <div class="interaction-page">
    <div class="row items-center q-mb-md">
      <div class="text-h6">Groups &amp; Scenes — redesign prototype</div>
      <q-btn
        flat
        dense
        label="old UI"
        class="q-ml-auto"
        @click="$router.push('/GroupsAndScenes')"
      >
        <template v-slot:default>
          <svgIcon name="article" size="18px" />
          <span class="q-ml-sm">old UI</span>
        </template>
      </q-btn>
    </div>

    <q-tabs v-model="card" dense class="text-primary q-mb-md">
      <q-tab name="groups" no-caps>
        <div class="tab-label-content">
          <svgIcon name="light_group" size="18px" />
          <span>Groups</span>
        </div>
      </q-tab>
      <q-tab name="scenes" no-caps>
        <div class="tab-label-content">
          <svgIcon name="scene" size="18px" />
          <span>Scenes</span>
        </div>
      </q-tab>
      <q-tab name="controllers" no-caps>
        <div class="tab-label-content">
          <svgIcon name="hub_outlined" size="18px" />
          <span>Controllers</span>
        </div>
      </q-tab>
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

.tab-label-content {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
</style>