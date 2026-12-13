<template>
  <q-card-section v-if="featureUnsupported">
    <div class="text-caption">
      {{
        $t("cards.configBackup.requiresFirmware", {
          version: minimumFirmware,
        })
      }}
    </div>
  </q-card-section>

  <q-card-section v-else>
    <div class="text-caption q-mb-md">
      {{ $t("cards.configBackup.description") }}
    </div>

    <div class="row items-center q-gutter-sm q-mb-md">
      <q-btn
        color="primary"
        outline
        no-caps
        :loading="loading"
        @click="loadBackups"
      >
        <svgIcon name="refresh" />
        <span class="q-ml-sm">{{ $t("cards.configBackup.refresh") }}</span>
      </q-btn>
      <span v-if="!available && loaded" class="text-negative text-caption">
        {{ $t("cards.configBackup.unavailable") }}
      </span>
    </div>

    <q-list v-if="backups.length > 0" bordered separator>
      <q-item v-for="entry in backups" :key="entry.id">
        <q-item-section>
          <q-item-label>
            {{ formatCreated(entry.created) }}
            <q-badge
              v-if="!entry.compatible"
              color="orange"
              text-color="black"
              class="q-ml-sm"
            >
              {{ $t("cards.configBackup.differentVersion") }}
            </q-badge>
          </q-item-label>
          <q-item-label caption>
            {{ $t("cards.configBackup.firmware") }}: {{ entry.firmware || "—" }}
            · {{ $t("cards.configBackup.apiVersion") }}: {{ entry.apiVersion || "—" }}
          </q-item-label>
          <q-item-label caption class="ellipsis">
            {{ $t("cards.configBackup.id") }}: {{ entry.id }}
          </q-item-label>
          <q-item-label caption class="ellipsis">
            {{ $t("cards.configBackup.schema") }}: {{ shortHash(entry.schemaHash) }}
          </q-item-label>
        </q-item-section>
        <q-item-section side>
          <q-btn
            color="primary"
            flat
            no-caps
            :loading="restoringId === entry.id"
            @click="confirmRestore(entry)"
          >
            {{ $t("cards.configBackup.restore") }}
          </q-btn>
        </q-item-section>
      </q-item>
    </q-list>
    <div v-else-if="loaded && available" class="text-caption text-grey-7">
      {{ $t("cards.configBackup.empty") }}
    </div>

    <div v-if="message" class="q-mt-md text-positive text-caption">
      {{ message }}
    </div>
    <div v-if="error" class="q-mt-md text-negative text-caption">
      {{ error }}
    </div>
  </q-card-section>
</template>

<script>
import { ref, computed, watch, onMounted } from "vue";
import { Dialog } from "quasar";
import { useI18n } from "vue-i18n";
import { apiService } from "src/services/api.js";
import {
  firmwareFeatureMinimums,
  supportsFirmwareFeature,
} from "src/services/firmwareFeatures";
import { useControllersStore } from "src/stores/controllersStore";
import { infoDataStore } from "src/stores/infoDataStore";

export default {
  name: "ConfigBackupSection",
  setup() {
    const { t } = useI18n();
    const controllers = useControllersStore();
    const infoData = infoDataStore();

    const backups = ref([]);
    const loading = ref(false);
    const loaded = ref(false);
    const available = ref(true);
    // Set when the endpoint itself answers 404, even if the reported
    // firmware version looked new enough.
    const probeUnsupported = ref(false);
    const restoringId = ref(null);
    const message = ref("");
    const error = ref("");

    const minimumFirmware = firmwareFeatureMinimums.configBackup;
    const versionUnsupported = computed(
      () =>
        supportsFirmwareFeature(
          "configBackup",
          infoData.data?.app?.git_version,
        ) === false,
    );
    // Feature detection, in order of authority: version only short-circuits
    // requests that cannot succeed, while an absent endpoint always wins.
    const featureUnsupported = computed(
      () => probeUnsupported.value || versionUnsupported.value,
    );

    const shortHash = (value) => {
      if (!value || typeof value !== "string") return "—";
      return value.length > 12 ? `${value.slice(0, 12)}…` : value;
    };

    const formatCreated = (epochSeconds) => {
      const ts = Number(epochSeconds);
      if (!Number.isFinite(ts) || ts <= 0) {
        return t("cards.configBackup.unknownTime");
      }
      return new Date(ts * 1000).toLocaleString();
    };

    const loadBackups = async () => {
      if (versionUnsupported.value) {
        backups.value = [];
        loaded.value = true;
        return;
      }
      loading.value = true;
      error.value = "";
      message.value = "";
      try {
        const { jsonData, error: err, status } =
          await apiService.getConfigBackups();
        if (err) {
          // A 404 means this firmware does not expose the backup API at all.
          // Do not offer restore controls for an endpoint that is absent.
          if (err.status === 404 || status === 404) {
            probeUnsupported.value = true;
            available.value = true;
            backups.value = [];
            loaded.value = true;
            return;
          }
          throw new Error(err.message || "Request failed");
        }
        probeUnsupported.value = false;
        available.value = jsonData?.success !== false;
        backups.value = Array.isArray(jsonData?.backups)
          ? [...jsonData.backups]
          : [];
        loaded.value = true;
        if (jsonData?.success === false && jsonData?.error) {
          error.value = String(jsonData.error);
        }
      } catch (e) {
        error.value = e?.message || String(e);
        loaded.value = true;
      } finally {
        loading.value = false;
      }
    };

    const doRestore = async (entry, force) => {
      restoringId.value = entry.id;
      error.value = "";
      message.value = "";
      try {
        const { jsonData, error: err } = await apiService.restoreConfigBackup(
          entry.id,
          { force, reboot: true },
        );
        if (err) {
          throw new Error(
            jsonData?.error ||
              jsonData?.message ||
              err.message ||
              "Request failed",
          );
        }
        if (jsonData?.success === false) {
          throw new Error(
            jsonData?.message || jsonData?.error || "Restore refused",
          );
        }
        message.value =
          jsonData?.message ||
          t("cards.configBackup.restoreQueued");
      } catch (e) {
        error.value = e?.message || String(e);
      } finally {
        restoringId.value = null;
      }
    };

    const confirmRestore = (entry) => {
      const crossGen = !entry.compatible;
      Dialog.create({
        title: t("cards.configBackup.confirmTitle"),
        message: crossGen
          ? t("cards.configBackup.confirmCrossGen", {
              fw: entry.firmware || "—",
              api: entry.apiVersion || "—",
            })
          : t("cards.configBackup.confirmMessage", {
              time: formatCreated(entry.created),
            }),
        cancel: true,
        persistent: true,
        ok: {
          label: crossGen
            ? t("cards.configBackup.forceRestore")
            : t("cards.configBackup.restore"),
          color: crossGen ? "negative" : "primary",
        },
      }).onOk(() => {
        doRestore(entry, crossGen);
      });
    };

    onMounted(() => {
      loadBackups();
    });

    // Backup IDs are controller-local; never leave another controller's
    // snapshot list on screen after the active controller changes.
    watch(
      () => controllers.currentController?.ip_address,
      () => {
        probeUnsupported.value = false;
        backups.value = [];
        loaded.value = false;
        message.value = "";
        error.value = "";
        loadBackups();
      },
    );

    // The firmware version often arrives after the first render. Re-evaluate
    // as soon as it is known so an old controller is never probed for an
    // endpoint it cannot have.
    watch(
      () => infoData.data?.app?.git_version,
      () => {
        if (versionUnsupported.value) {
          backups.value = [];
          loaded.value = true;
          return;
        }
        probeUnsupported.value = false;
        loadBackups();
      },
    );

    return {
      backups,
      loading,
      loaded,
      available,
      featureUnsupported,
      minimumFirmware,
      restoringId,
      message,
      error,
      loadBackups,
      confirmRestore,
      formatCreated,
      shortHash,
    };
  },
};
</script>
