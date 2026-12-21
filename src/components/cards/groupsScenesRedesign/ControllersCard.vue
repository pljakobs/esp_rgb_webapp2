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
          <q-badge :color="c.online ? 'positive' : 'grey'">
            {{ c.online ? "online" : "offline" }}
          </q-badge>
        </q-item-section>
      </q-item>
    </q-list>
    <div class="row q-gutter-sm q-mt-md">
      <q-btn color="primary">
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
import { useGroupsScenesData } from "./useGroupsScenesData";

export default {
  name: "ControllersCard",
  setup() {
    const { controllers, load } = useGroupsScenesData();
    load();
    return { controllers };
  },
};
</script>