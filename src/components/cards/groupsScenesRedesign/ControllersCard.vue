<template>
  <div>
    <div class="text-caption text-grey q-mb-md">
      Sync converges Groups, Scenes and Presets across all known Controllers —
      including deletions. A stale controller must not overwrite newer data.
    </div>
    <q-list bordered separator class="rounded-borders" style="max-width: 560px">
      <q-item v-for="c in controllers" :key="c.id">
        <q-item-section avatar>
          <svgIcon name="memory_outlined" size="28px" color="grey" />
        </q-item-section>
        <q-item-section>
          <q-item-label>{{ c.name }}</q-item-label>
          <q-item-label caption>
            {{ c.lights.length }} light(s) · {{ c.addr }} · v{{ c.version }}
          </q-item-label>
        </q-item-section>
        <q-item-section side>
          <q-badge :color="statusColor(c.syncStatus)">
            {{ c.syncStatus }}
          </q-badge>
        </q-item-section>
      </q-item>
    </q-list>
    <div class="row q-gutter-sm q-mt-md">
      <q-btn color="primary" label="Run Sync">
        <template v-slot:default>
          <svgIcon name="refresh" size="18px" />
          <span class="q-ml-sm">Run Sync</span>
        </template>
      </q-btn>
      <q-btn flat label="Review Synchronization" />
    </div>
  </div>
</template>

<script>
import { mockControllers } from "./mockData";

export default {
  name: "ControllersCard",
  setup() {
    const statusColor = (s) =>
      ({ synchronized: "positive", stale: "warning", offline: "grey" }[s] ??
        "grey");
    return { controllers: mockControllers, statusColor };
  },
};
</script>