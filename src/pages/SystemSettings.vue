<template>
  <div class="system-settings-layout">
    <div class="info-column">
      <InformationCard :collapsed="false" />
    </div>
    <div class="cards-column">
      <DemoFirmwareUpdateCard v-if="demoMode" />
      <FirmwareUpdateCard v-else />
      <WebappUpdateCard />
      <HostnameCard />
      <SensorsCard v-if="showSensors" initially-collapsed />
      <SaveRestoreConfig />
      <DebugFunctionCard v-if="infoData.data?.app?.build_type === 'debug'" />
      <LogViewerCard v-if="infoData.data?.app?.build_type === 'debug'" />
    </div>
  </div>
</template>

<script>
import { computed } from "vue";
import { infoDataStore } from "src/stores/infoDataStore";
import { supportsSensorExtensions } from "src/services/sensors";
import InformationCard from "src/components/cards/InformationCard.vue";
import FirmwareUpdateCard from "src/components/cards/FirmwareUpdateCard.vue";
import DemoFirmwareUpdateCard from "src/components/cards/DemoFirmwareUpdateCard.vue";
import { isDemoMode } from "src/services/demoMode";
import WebappUpdateCard from "src/components/cards/WebappUpdateCard.vue";
import LogViewerCard from "src/components/cards/LogViewerCard.vue";
import SaveRestoreConfig from "src/components/SaveRestoreConfig.vue";
import DebugFunctionCard from "src/components/cards/DebugFunctionCard.vue";
import HostnameCard from "src/components/cards/HostnameCard.vue";
import SensorsCard from "src/components/cards/SensorsCard.vue";

export default {
  components: {
    InformationCard,
    FirmwareUpdateCard,
    DemoFirmwareUpdateCard,
    WebappUpdateCard,
    DebugFunctionCard,
    SaveRestoreConfig,
    LogViewerCard,
    HostnameCard,
    SensorsCard,
  },
  setup() {
    const infoData = infoDataStore();
    const showSensors = computed(() =>
      supportsSensorExtensions(infoData.data?.app?.git_version),
    );

    return {
      infoData,
      demoMode: isDemoMode(),
      showSensors,
    };
  },
};
</script>

<style scoped>
.system-settings-layout {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.info-column,
.cards-column {
  width: 100%;
  min-width: 0;
}

.cards-column {
  display: grid;
  gap: 16px;
}

@media (min-width: 900px) {
  .system-settings-layout {
    display: grid;
    grid-template-columns: minmax(360px, 1fr) minmax(360px, 1fr);
    align-items: flex-start;
  }

  .info-column {
    position: sticky;
    top: 0;
  }
}
</style>
