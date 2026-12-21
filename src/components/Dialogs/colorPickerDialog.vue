<template>
  <q-dialog ref="dialogRef" @hide="onDialogHide" persistent>
    <q-card class="q-dialog-plugin" style="width: 400px; max-height: 600px">
      <q-toolbar :class="getToolbarClass">
        <q-toolbar-title>
          {{ dialogTitle }}
        </q-toolbar-title>
      </q-toolbar>
      <q-card-section v-if="advanced">
        <mySelect v-model="selectedLightId" :options="lightOptions" emit-value map-options outlined dense label="Light" :disable="loading" />
        <q-linear-progress v-if="loading" indeterminate class="q-mt-sm" />
        <q-banner v-if="error" class="bg-negative text-white q-mt-sm">{{ error }}</q-banner>
      </q-card-section>

      <!-- Carousel of selector tabs, mirroring ColorPickerCard -->
      <q-card-section v-if="!singleChannel" class="row justify-center no-padding">
        <q-btn-group class="btn-group w-100">
          <q-btn
            v-for="tab in visibleTabs"
            :key="tab.name"
            :name="tab.name"
            :color="activeTab === tab.name ? 'secondary' : 'primary'"
            class="equal-btn"
            no-caps
            @click="activeTab = tab.name"
          >
            <template v-slot:default>
              <svgIcon :name="tab.icon" />
              <span>{{ tab.label }}</span>
            </template>
          </q-btn>
        </q-btn-group>
      </q-card-section>
      <q-separator v-if="!singleChannel" />

      <!-- Increased height to match the component height -->
      <q-card-section style="height: 420px; padding: 10px">
        <q-tab-panels v-model="activeTab" animated>
          <q-tab-panel name="hsv">
            <HsvSection
              :key="selectedLightId || 'legacy-hsv'"
              :profile="advanced ? profile : null"
              :model-value="colorValue"
              :is-dialog="true"
              dialog-height="400px"
              @update:model-value="updateColorValue"
            />
          </q-tab-panel>
          <q-tab-panel v-if="!singleChannel" name="raw">
            <RawSection
              :key="selectedLightId || 'legacy-raw'"
              :profile="advanced ? profile : null"
              :model-value="colorValue"
              :is-dialog="true"
              dialog-height="400px"
              @update:model-value="updateColorValue"
            />
          </q-tab-panel>
          <q-tab-panel name="presets">
            <PresetSection
              :model-value="colorValue"
              :is-dialog="true"
              dialog-height="400px"
              @update:model-value="updateColorValue"
            />
          </q-tab-panel>
        </q-tab-panels>
      </q-card-section>

      <q-card-actions align="right">
        <q-btn flat label="Cancel" color="primary" @click="onCancelClick" />
        <q-btn flat label="OK" color="primary" :disable="advanced && (loading || !!error || !selectedLight)" @click="onOkClick" />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>
<script>
import { ref, watch, onMounted, computed } from "vue";
import { useI18n } from "vue-i18n";
import { useDialogPluginComponent } from "quasar";
import HsvSection from "src/components/cards/colorPickerSections/HsvSection.vue";
import RawSection from "src/components/cards/colorPickerSections/RawSection.vue";
import PresetSection from "src/components/cards/colorPickerSections/PresetSection.vue";
import { useAppDataStore } from "src/stores/appDataStore";
import { apiService } from "src/services/api";
import { supportsVirtualLights, lightProfile } from "src/services/virtualLights";

export default {
  name: "ColorPickerDialog",
  components: {
    HsvSection,
    RawSection,
    PresetSection,
  },
  props: {
    controller: { type: Object, default: null },
    info: { type: Object, default: null },
    lights: { type: Array, default: () => [] },
    initialLightId: { type: String, default: null },
    modelValue: {
      type: Boolean,
      default: false,
    },
    type: {
      type: String,
      required: true,
      validator: (val) => ["HSV", "RAW", "Preset"].includes(val),
    },
    initialColor: {
      type: Object,
      default: () => ({}),
    },
  },
  emits: [
    ...useDialogPluginComponent.emits,
    "update:model-value",
    "ok",
    "cancel",
  ],
  setup(props, { emit }) {
    const { t } = useI18n();
    const { dialogRef, onDialogHide, onDialogOK, onDialogCancel } =
      useDialogPluginComponent();
    const appData = useAppDataStore();
    const advanced = computed(() => !!props.controller && supportsVirtualLights(props.info));
    const selectedLightId = ref(props.initialLightId);
    const selectedLight = computed(() => props.lights.find((light) => light.id === selectedLightId.value));
    const lightOptions = computed(() => props.lights.map((light) => ({ label: light.name || light.id, value: light.id })));
    const profile = computed(() => lightProfile(selectedLight.value));
    const singleChannel = computed(() => advanced.value && profile.value.channels.length === 1);
    const pickerType = computed(() => singleChannel.value ? "HSV" : props.type);
    // Carousel of selector tabs (like ColorPickerCard): the requested type
    // opens on its tab, the user can switch between HSV / RAW / Presets.
    const activeTab = ref(props.type === "Preset" ? "presets" : props.type === "RAW" ? "raw" : "hsv");
    const visibleTabs = computed(() => {
      const tabs = [{ name: "hsv", label: "HSV", icon: "palette_outlined" }];
      if (!singleChannel.value) tabs.push({ name: "raw", label: "RAW", icon: "palette_outlined" });
      tabs.push({ name: "presets", label: "Presets", icon: "star_outlined" });
      return tabs;
    });
    const loading = ref(false);
    const error = ref(null);
    let readToken = 0;

    // Default colors for each type with safe values
    const defaultHsv = { hsv: { h: 0, s: 100, v: 100 } };
    const defaultRaw = { raw: { r: 255, g: 0, b: 0, ww: 0, cw: 0 } };

    // Get first preset if available for default
    const getDefaultPreset = () => {
      const firstPreset = appData.data.presets?.[0];
      return { Preset: { id: firstPreset?.id || null } };
    };

    const dialogTitle = computed(() => {
      if (singleChannel.value) return t("color.brightness");
      if (advanced.value && !profile.value.rgb && profile.value.ct && activeTab.value === "hsv") return t("color.tunableWhite");
      switch (activeTab.value) {
        case "hsv":
          return "HSV Color Picker";
        case "raw":
          return "RAW Color Values";
        case "presets":
          return "Select Preset";
        default:
          return "Color Picker";
      }
    });

    const getToolbarClass = computed(() => {
      switch (activeTab.value) {
        case "hsv":
          return "bg-primary";
        case "raw":
          return "bg-secondary";
        case "presets":
          return "bg-tertiary";
        default:
          return "bg-primary";
      }
    });

    // Initialize colorValue with appropriate default based on type
    const colorValue = ref(
      props.type === "HSV"
        ? defaultHsv
        : props.type === "RAW"
          ? defaultRaw
          : getDefaultPreset(),
    );

    // Helper function to ensure HSV values are valid
    const ensureValidHsv = (hsvObj) => {
      if (!hsvObj) return { h: 0, s: 100, v: 100 };

      const result = {
        h: Number(hsvObj.h ?? 0),
        s: Number(hsvObj.s ?? 100),
        v: Number(hsvObj.v ?? 100),
      };
      if (advanced.value && profile.value.ct && hsvObj.ct !== undefined) result.ct = Number(hsvObj.ct);
      return result;
    };

    // Helper function to ensure RAW values are valid
    const ensureValidRaw = (rawObj) => {
      if (advanced.value) {
        if (!profile.value.rgb) return Array.isArray(rawObj) ? [...rawObj] : profile.value.channels.map(() => null);
        return Object.fromEntries(profile.value.channels.map((channel) => [channel, rawObj?.[channel] ?? null]));
      }
      if (!rawObj) return { r: 255, g: 0, b: 0, ww: 0, cw: 0 };

      return {
        r: Number(rawObj.r ?? 255),
        g: Number(rawObj.g ?? 0),
        b: Number(rawObj.b ?? 0),
        ww: Number(rawObj.ww ?? 0),
        cw: Number(rawObj.cw ?? 0),
      };
    };

    // Helper function to ensure Preset is valid
    const ensureValidPreset = (presetObj) => {
      if (!presetObj || !presetObj.id) {
        const defaultPreset = getDefaultPreset();
        return defaultPreset.Preset;
      }
      return { id: presetObj.id };
    };

    // Initialize with any provided initial colors
    onMounted(() => {
      try {
        if (props.initialColor) {
          if (props.type === "HSV") {
            const validHsv = ensureValidHsv(props.initialColor.hsv);
            colorValue.value = { hsv: validHsv };
          } else if (props.type === "RAW") {
            const validRaw = ensureValidRaw(props.initialColor.raw);
            colorValue.value = { raw: validRaw };
          } else if (props.type === "Preset") {
            const validPreset = ensureValidPreset(props.initialColor.Preset);
            colorValue.value = { Preset: validPreset };
          }
        }
      } catch (error) {
        console.error("Error initializing color picker:", error);
        // Set safe defaults on error
        if (props.type === "HSV") {
          colorValue.value = defaultHsv;
        } else if (props.type === "RAW") {
          colorValue.value = defaultRaw;
        } else if (props.type === "Preset") {
          colorValue.value = getDefaultPreset();
        }
      }
    });

    watch(selectedLightId, async () => {
      if (!advanced.value) return;
      const token = ++readToken;
      colorValue.value = {};
      error.value = null;
      if (!selectedLight.value) { error.value = "The selected light no longer exists."; return; }
      loading.value = true;
      try {
        const response = await apiService.fetchApi(`color?light=${selectedLight.value.index}`, props.controller);
        if (token !== readToken) return;
        if (response.error) throw new Error(response.error.message || "Color read failed.");
        colorValue.value = response.jsonData;
      } catch (failure) { if (token === readToken) error.value = failure.message; }
      finally { if (token === readToken) loading.value = false; }
    }, { immediate: true });

    // Update the internal color value when a section emits an update
    const updateColorValue = (newValue) => {
      try {
        if (newValue.hsv) {
          colorValue.value = {
            hsv: ensureValidHsv({ ...newValue.hsv, ...(advanced.value && profile.value.ct ? { ct: newValue.ct } : {}) }),
          };
        } else if (newValue.raw !== undefined) {
          colorValue.value = {
            raw: ensureValidRaw(newValue.raw),
          };
        } else if (newValue.Preset) {
          colorValue.value = {
            Preset: ensureValidPreset(newValue.Preset),
          };
        } else {
          colorValue.value = newValue;
        }
      } catch (error) {
        console.error("Error updating color value:", error);
      }
    };

    // Watch for the modelValue prop to control dialog visibility
    watch(
      () => props.modelValue,
      (val) => {
        if (val) {
          dialogRef.value.show();
        } else {
          dialogRef.value.hide();
        }
      },
    );

    // Handle OK button click
    const onOkClick = () => {
      if (advanced.value && (loading.value || error.value || !selectedLight.value)) return;
      try {
        let resultValue;

        if (singleChannel.value && colorValue.value.raw) {
          resultValue = { raw: ensureValidRaw(colorValue.value.raw) };
        } else if (activeTab.value === "hsv" && colorValue.value.hsv) {
          resultValue = {
            hsv: ensureValidHsv(colorValue.value.hsv),
          };
        } else if (activeTab.value === "raw" && colorValue.value.raw !== undefined) {
          resultValue = {
            raw: ensureValidRaw(colorValue.value.raw),
          };
        } else if (activeTab.value === "presets" && colorValue.value.Preset) {
          resultValue = {
            Preset: ensureValidPreset(colorValue.value.Preset),
          };
        } else {
          resultValue = colorValue.value;
        }

        if (advanced.value) {
          resultValue.light_id = selectedLightId.value;
          emit("update:model-value", false);
          onDialogOK(resultValue);
          return;
        }
        emit("ok", resultValue);
        emit("update:model-value", false);
        onDialogOK(resultValue);
      } catch (error) {
        console.error("Error in onOkClick:", error);
        if (advanced.value) return;
        // Send fallback values on error
        if (props.type === "HSV") {
          emit("ok", defaultHsv);
        } else if (props.type === "RAW") {
          emit("ok", defaultRaw);
        } else {
          emit("ok", getDefaultPreset());
        }
        emit("update:model-value", false);
        onDialogOK();
      }
    };

    // Handle Cancel button click
    const onCancelClick = () => {
      emit("cancel");
      emit("update:model-value", false);
      onDialogCancel();
    };

    // Handle dialog hide (e.g., clicking outside the dialog)
    watch(dialogRef, () => {
      emit("update:model-value", false);
    });

    return {
      advanced,
      selectedLightId,
      selectedLight,
      lightOptions,
      profile,
      pickerType,
      activeTab,
      visibleTabs,
      loading,
      error,
      dialogRef,
      onDialogHide,
      onOkClick,
      onCancelClick,
      colorValue,
      updateColorValue,
      dialogTitle,
      getToolbarClass,
    };
  },
};
</script>

<style scoped>
.full-width {
  width: 100%;
}

.equal-btn {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
}

.no-padding {
  padding-top: 0 !important;
  padding-bottom: 0 !important;
}

.w-100 {
  width: 100%;
}
</style>
