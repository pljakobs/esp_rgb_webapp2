<template>
  <q-dialog ref="dialogRef" @hide="onDialogHide">
    <q-card class="q-dialog-plugin">
      <q-card-section>
        <q-item>
          <q-item-section>
            <q-item-label class="text-h6">New Scene</q-item-label>
            <q-item-label>
              Pick the group this scene is for. The timeline opens with one
              track per light of the group.
            </q-item-label>
          </q-item-section>
          <q-item-section avatar side>
            <svgIcon name="light_group" />
          </q-item-section>
        </q-item>
        <q-select
          v-model="groupId"
          :options="groupOptions"
          label="Group"
          dense
          outlined
          emit-value
          map-options
          clearable
          class="q-mt-md"
        />
        <q-item-label class="q-mt-sm text-caption text-grey">
          Leave empty for a scene without a group — you can then pick lights
          manually in the timeline.
        </q-item-label>
      </q-card-section>
      <q-card-actions align="right">
        <q-btn flat label="Cancel" color="primary" @click="onDialogCancel()" />
        <q-btn flat label="Create" color="primary" @click="onOKClick()" />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>

<script>
import { ref, computed, onMounted } from "vue";
import { useDialogPluginComponent } from "quasar";

export default {
  name: "sceneGroupPickerDialog",
  props: {
    groups: {
      type: Array,
      required: true,
    },
  },
  emits: [...useDialogPluginComponent.emits],
  setup(props) {
    const { dialogRef, onDialogHide, onDialogOK, onDialogCancel } =
      useDialogPluginComponent();

    const groupId = ref(null);

    const groupOptions = computed(() =>
      props.groups.map((g) => ({ label: g.name, value: g.id })),
    );

    const onOKClick = () => {
      onDialogOK({ groupId: groupId.value ?? "" });
    };

    onMounted(() => {
      // Preselect the only group when there is exactly one.
      if (props.groups.length === 1) groupId.value = props.groups[0].id;
    });

    return {
      dialogRef,
      onDialogHide,
      onDialogCancel,
      onOKClick,
      groupId,
      groupOptions,
    };
  },
};
</script>