<template>
  <div>
    <div class="row items-center q-mb-md">
      <div class="text-subtitle1">Groups</div>
      <q-btn
        color="primary"
        label="New Group"
        dense
        class="q-ml-auto"
      >
        <template v-slot:default>
          <svgIcon name="add" size="18px" />
          <span class="q-ml-sm">New Group</span>
        </template>
      </q-btn>
    </div>
    <div class="row q-col-gutter-md">
      <!-- Light inventory, grouped by controller -->
      <div class="col-12 col-md-4">
        <div class="text-caption text-grey q-mb-sm">
          Light inventory (by controller)
        </div>
        <div v-for="c in controllers" :key="c.id" class="q-mb-md">
          <div class="row items-center text-caption text-grey">
            {{ c.name }}
            <span class="text-caption">({{ c.version }})</span>
            <q-badge
              :color="c.online ? 'positive' : 'grey'"
              class="q-ml-sm"
              rounded
            />
          </div>
          <div
            v-for="l in c.lights"
            :key="l.name"
            class="row items-center q-px-sm q-py-xs rounded-borders light-chip"
          >
            <svgIcon name="drag_indicator" size="18px" color="grey" />
            <span
              class="swatch q-mx-sm"
              :style="{ background: l.color }"
            ></span>
            {{ l.name }}
          </div>
        </div>
      </div>

      <!-- Group containers -->
      <div class="col-12 col-md-8">
        <div class="text-caption text-grey q-mb-sm">
          Groups — a group has no state of its own
        </div>
        <div
          v-for="g in groups"
          :key="g.id"
          class="group-box q-mb-md q-pa-md rounded-borders"
        >
          <div class="row items-center">
            <div class="text-subtitle2">{{ g.name }}</div>
            <div class="text-caption text-grey q-ml-sm">
              {{ g.lights.length }} lights · ordered
            </div>
          </div>
          <div class="row q-gutter-sm q-mt-sm">
            <div
              v-for="name in g.lights"
              :key="name"
              class="row items-center q-px-sm q-py-xs rounded-borders light-chip"
            >
              <svgIcon name="drag_indicator" size="18px" color="grey" />
              <span
                class="swatch q-mx-sm"
                :style="{ background: lightColor(name) }"
              ></span>
              {{ name }}
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import { mockControllers, mockGroups, lightColor } from "./mockData";

export default {
  name: "GroupsCard",
  setup() {
    return { controllers: mockControllers, groups: mockGroups, lightColor };
  },
};
</script>

<style scoped>
.swatch {
  width: 16px;
  height: 16px;
  border-radius: 4px;
  border: 1px solid rgba(255, 255, 255, 0.15);
  display: inline-block;
}
.light-chip {
  border: 1px solid rgba(128, 128, 128, 0.3);
  cursor: grab;
}
.group-box {
  border: 1px dashed #4f8cff;
}
</style>