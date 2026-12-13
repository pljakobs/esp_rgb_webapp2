<template>
  <MyCard icon="tune_outlined" :title="$t('cards.transitionMode.title')">
    <q-card-section>
      <div class="text-h6 col-auto self-center q-gutter-md">
        <mySelect
          v-model="transitionModel"
          :options="transitionOptions"
          :label="$t('cards.transitionMode.modeLabel')"
          style="width: 200px"
          @update:model-value="updateTransitionMode"
        >
        </mySelect>
      </div>
    </q-card-section>

    <q-card-section v-if="transitionModel !== 'Rainbow'" style="width: 80%">
      <ColorSlider
        v-for="colorGain in colorGains"
        :key="colorGain.label"
        :min="colorGain.min"
        :max="colorGain.max"
        :label="colorGain.label"
        :value="colorGain.value"
        :color="colorGain.color"
        @update:model="
          ($event) => {
            console.log('in function:', $event);
            updateColorSlider(colorGain.model, $event);
          }
        "
      />
    </q-card-section>

    <q-card-section v-if="defaultFadeSupported" class="q-pt-none">
      <q-input
        v-model.number="defaultFadeMs"
        type="number"
        :label="$t('cards.transitionMode.defaultFade')"
        :min="0"
        :max="60000"
        :error="!defaultFadeValid"
        :error-message="$t('cards.transitionMode.defaultFadeRange')"
        :hint="$t('cards.transitionMode.defaultFadeHint')"
        style="width: 240px"
        @change="applyDefaultFade"
      />
    </q-card-section>
    <q-card-section v-else-if="defaultFadeUnsupported" class="q-pt-none">
      <div class="text-caption text-grey-7">
        {{
          $t("cards.transitionMode.defaultFadeRequires", {
            version: defaultFadeMinimum,
          })
        }}
      </div>
    </q-card-section>
  </MyCard>
</template>

<script>
import { ref, computed, watch, onMounted } from "vue";
import { useI18n } from "vue-i18n";
import { configDataStore } from "src/stores/configDataStore";
import { storeStatus } from "src/stores/storeConstants";
import { firmwareFeatureMinimums } from "src/services/firmwareFeatures";
import ColorSlider from "src/components/ColorSlider.vue";
import MyCard from "src/components/myCard.vue";

export default {
  components: {
    MyCard,
    ColorSlider,
  },
  setup() {
    const { t } = useI18n();
    const configData = configDataStore();

    const transitionOptions = [
      { label: t("cards.transitionMode.options.normal"), value: "Normal" },
      { label: t("cards.transitionMode.options.spektrum"), value: "Spektrum" },
      { label: t("cards.transitionMode.options.rainbow"), value: "Rainbow" },
    ];
    const transitionModel = ref(
      transitionOptions[configData.data.color.hsv.model]?.value || "Normal",
    );

    const colorGains = ref([
      {
        label: t("cards.transitionMode.gains.red"),
        model: "color.hsv.red",
        min: -30,
        max: 30,
        color: "red",
        value: configData.data.color.hsv.red,
      },
      {
        label: t("cards.transitionMode.gains.yellow"),
        model: "color.hsv.yellow",
        min: -30,
        max: 30,
        color: "yellow",
        value: configData.data.color.hsv.yellow,
      },
      {
        label: t("cards.transitionMode.gains.green"),
        model: "color.hsv.green",
        min: -30,
        max: 30,
        color: "green",
        value: configData.data.color.hsv.green,
      },
      {
        label: t("cards.transitionMode.gains.cyan"),
        model: "color.hsv.cyan",
        min: -30,
        max: 30,
        color: "cyan",
        value: configData.data.color.hsv.cyan,
      },
      {
        label: t("cards.transitionMode.gains.blue"),
        model: "color.hsv.blue",
        min: -30,
        max: 30,
        color: "blue",
        value: configData.data.color.hsv.blue,
      },
      {
        label: t("cards.transitionMode.gains.magenta"),
        model: "color.hsv.magenta",
        min: -30,
        max: 30,
        color: "#ff0090",
        value: configData.data.color.hsv.magenta,
      },
    ]);

    // The controller stores the default fade time under
    // color.default_fade_ms. Pre-5.1 firmware does not know the key, and
    // writing unknown ConfigDB keys is destructive on some firmware paths,
    // so the control is only shown (and the key only written) when the
    // fetched config actually reports it.
    const defaultFadeSupported = computed(() =>
      Object.prototype.hasOwnProperty.call(
        configData.data.color ?? {},
        "default_fade_ms",
      ),
    );
    // Config data starts out mostly empty, so only call the feature missing
    // once the controller has actually answered. Showing the requirement
    // instead of silently hiding the control tells users why it is gone.
    const defaultFadeUnsupported = computed(
      () =>
        configData.status === storeStatus.READY &&
        !defaultFadeSupported.value,
    );
    const defaultFadeMinimum = firmwareFeatureMinimums.defaultFade;
    const defaultFadeMs = ref(configData.data.color?.default_fade_ms ?? 0);
    const defaultFadeValid = computed(
      () =>
        Number.isInteger(defaultFadeMs.value) &&
        defaultFadeMs.value >= 0 &&
        defaultFadeMs.value <= 60000,
    );

    const applyDefaultFade = async () => {
      if (!defaultFadeSupported.value || !defaultFadeValid.value) {
        return;
      }
      if (defaultFadeMs.value === configData.data.color.default_fade_ms) {
        return;
      }
      await configData.updateData("color.default_fade_ms", defaultFadeMs.value);
    };

    // The config may arrive after this card mounts; keep the field in sync
    // until the user edits it.
    watch(
      () => configData.data.color?.default_fade_ms,
      (value) => {
        if (Number.isInteger(value)) {
          defaultFadeMs.value = value;
        }
      },
    );

    const updateColorSlider = (model, value) => {
      console.log("update for", model);
      console.log("new value", value);
      configData.updateData(model, value);
    };

    const updateTransitionMode = (newTransitionModel) => {
      console.log(
        `from update trigger: \nTransition model changed to ${newTransitionModel}`,
      );
      const modelIndex = transitionOptions.findIndex(
        (option) => option.value === newTransitionModel,
      );
      console.log(
        "old transition model:",
        configData.data.color.hsv.model,
        " new transition model: ",
        modelIndex,
      );
      configData.updateData("color.hsv.model", modelIndex);
    };

    watch(transitionModel, (newModel) => {
      console.log("transition model change to ", newModel);
      updateTransitionMode(newModel);
    });

    onMounted(() => {
      // Initialize transition model and color gains
      transitionModel.value =
        transitionOptions[configData.data.color.hsv.model]?.value || "Normal";
      colorGains.value.forEach((gain) => {
        gain.value = configData.data.color.hsv[gain.model.split(".").pop()];
      });
      defaultFadeMs.value = configData.data.color?.default_fade_ms ?? 0;
    });

    return {
      transitionModel,
      transitionOptions,
      colorGains,
      updateColorSlider,
      updateTransitionMode,
      defaultFadeSupported,
      defaultFadeUnsupported,
      defaultFadeMinimum,
      defaultFadeMs,
      defaultFadeValid,
      applyDefaultFade,
    };
  },
};
</script>

<style scoped>
.icon {
  color: var(--icon-color);
  fill: var(--icon-color);
}
</style>
