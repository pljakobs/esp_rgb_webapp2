<template>
  <div>
    <div class="row items-center q-mb-md">
      <div class="text-subtitle1">Groups</div>
      <q-btn color="primary" dense class="q-ml-auto" @click="startNewGroup">
        <template v-slot:default>
          <svgIcon name="add" size="18px" />
          <span class="q-ml-sm">New Group</span>
        </template>
      </q-btn>
    </div>
    <div v-if="newGroup" class="group-box q-mb-md q-pa-md rounded-borders">
      <div class="row items-center q-gutter-sm">
        <q-input v-model="newGroup.name" dense label="Group name" />
        <q-btn color="primary" dense label="Save" @click="saveNewGroup" />
        <q-btn flat dense label="Cancel" @click="newGroup = null" />
      </div>
      <div class="text-caption text-grey q-mt-sm">
        Pick the lights that belong to this group. Membership is stored as the
        controllers owning those lights.
      </div>
      <div v-if="!controllers.length" class="text-caption text-grey q-mt-sm">
        No controllers with lights available — check the Controllers tab.
      </div>
      <div v-for="c in controllers" :key="c.id" class="q-mt-sm">
        <div class="row items-center text-caption text-grey">
          {{ c.name }}
          <span class="text-caption">({{ c.version }})</span>
          <q-badge
            :color="c.online ? 'positive' : 'grey'"
            class="q-ml-sm"
            rounded
          />
        </div>
        <div class="row q-gutter-sm q-mt-xs">
          <div
            v-for="l in c.lights"
            :key="l.name"
            class="row items-center q-px-sm q-py-xs rounded-borders light-chip selectable"
            :class="{ selected: newGroup.lights.includes(l.name) }"
            @click="toggleLight(l.name)"
          >
            <span
              class="swatch q-mx-sm"
              :style="{ background: l.color }"
            ></span>
            {{ l.name }}
            <svgIcon
              v-if="newGroup.lights.includes(l.name)"
              name="check_circle"
              size="16px"
              class="q-ml-xs"
            />
          </div>
        </div>
      </div>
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
        <!-- Known controllers whose lights are not loaded yet -->
        <div v-for="c in pendingControllers" :key="c.id" class="q-mb-md">
          <div class="row items-center text-caption text-grey">
            {{ c.name }}
            <q-badge color="grey" class="q-ml-sm" rounded>probing…</q-badge>
          </div>
          <div class="text-caption text-grey q-px-sm">
            lights unavailable — controller not reachable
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
            <q-btn
              flat
              dense
              round
              class="q-ml-auto"
              @click="startEditGroup(g)"
            >
              <svgIcon name="edit" size="18px" />
              <q-tooltip>Edit group</q-tooltip>
            </q-btn>
            <q-btn flat dense round @click="deleteGroup(g)">
              <svgIcon name="delete" size="18px" />
              <q-tooltip>Delete group</q-tooltip>
            </q-btn>
          </div>
          <div v-if="editingGroup?.id === g.id" class="q-mt-sm">
            <div class="row items-center q-gutter-sm">
              <q-input v-model="editingGroup.name" dense label="Group name" />
              <q-btn color="primary" dense label="Save" @click="saveEditedGroup" />
              <q-btn flat dense label="Cancel" @click="editingGroup = null" />
            </div>
            <div v-for="c in controllers" :key="c.id" class="q-mt-sm">
              <div class="row items-center text-caption text-grey">
                {{ c.name }}
                <q-badge
                  :color="c.online ? 'positive' : 'grey'"
                  class="q-ml-sm"
                  rounded
                />
              </div>
              <div class="row q-gutter-sm q-mt-xs">
                <div
                  v-for="l in c.lights"
                  :key="l.name"
                  class="row items-center q-px-sm q-py-xs rounded-borders light-chip selectable"
                  :class="{ selected: editingGroup.lights.includes(l.name) }"
                  @click="toggleEditLight(l.name)"
                >
                  <span
                    class="swatch q-mx-sm"
                    :style="{ background: l.color }"
                  ></span>
                  {{ l.name }}
                  <svgIcon
                    v-if="editingGroup.lights.includes(l.name)"
                    name="check_circle"
                    size="16px"
                    class="q-ml-xs"
                  />
                </div>
              </div>
            </div>
          </div>
          <div v-else class="row q-gutter-sm q-mt-sm">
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
import { ref } from "vue";
import { Notify } from "quasar";
import { useGroupsScenesData } from "./useGroupsScenesData";

export default {
  name: "GroupsCard",
  setup() {
    const { controllers, pendingControllers, groups, lightColor, load, saveGroup, deleteGroup: deleteWireGroup } =
      useGroupsScenesData();
    const newGroup = ref(null);
    const editingGroup = ref(null);

    const startNewGroup = () => {
      newGroup.value = { id: "", name: "New Group", lights: [] };
    };

    const toggleLight = (name) => {
      if (!newGroup.value) return;
      const lights = newGroup.value.lights;
      const i = lights.indexOf(name);
      if (i >= 0) lights.splice(i, 1);
      else lights.push(name);
    };

    const saveNewGroup = async () => {
      const g = newGroup.value;
      if (!g) return;
      try {
        await saveGroup({ ...g, id: g.id || `group-${Date.now()}` });
        Notify.create({ type: "positive", message: `Group "${g.name}" saved` });
        newGroup.value = null;
      } catch (e) {
        Notify.create({ type: "negative", message: `Save failed: ${e.message ?? e}` });
      }
    };

    const startEditGroup = (g) => {
      editingGroup.value = { id: g.id, name: g.name, lights: [...g.lights] };
    };

    const toggleEditLight = (name) => {
      if (!editingGroup.value) return;
      const lights = editingGroup.value.lights;
      const i = lights.indexOf(name);
      if (i >= 0) lights.splice(i, 1);
      else lights.push(name);
    };

    const saveEditedGroup = async () => {
      const g = editingGroup.value;
      if (!g) return;
      try {
        await saveGroup(g);
        Notify.create({ type: "positive", message: `Group "${g.name}" saved` });
        editingGroup.value = null;
      } catch (e) {
        Notify.create({ type: "negative", message: `Save failed: ${e.message ?? e}` });
      }
    };

    const deleteGroup = async (g) => {
      try {
        await deleteWireGroup(g);
        Notify.create({ type: "positive", message: `Group "${g.name}" deleted` });
      } catch (e) {
        Notify.create({ type: "negative", message: `Delete failed: ${e.message ?? e}` });
      }
    };

    load();

    return {
      controllers,
      pendingControllers,
      groups,
      lightColor,
      newGroup,
      editingGroup,
      startNewGroup,
      toggleLight,
      saveNewGroup,
      startEditGroup,
      toggleEditLight,
      saveEditedGroup,
      deleteGroup,
    };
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
.light-chip.selectable {
  cursor: pointer;
}
.light-chip.selected {
  border-color: #4f8cff;
  background: rgba(79, 140, 255, 0.12);
}
.group-box {
  border: 1px dashed #4f8cff;
}
</style>