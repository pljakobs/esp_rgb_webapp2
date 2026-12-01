<!--
  PARKED CODE — "Home Assistant Integration" section removed from
  src/components/cards/MqttSettingsCard.vue. See README.md in this directory.
-->

<!-- ===== template: card section (was between the server-config and sync sections) ===== -->

    <!-- Home Assistant Integration -->
    <q-card-section v-if="mqttEnabled" class="q-pt-none">
      <q-separator class="q-mb-md" />
      <div class="text-h6 q-mb-md">{{ $t("cards.mqtt.haIntegration") }}</div>
      <q-toggle
        v-model="haEnabled"
        :label="$t('cards.mqtt.enableHa')"
        left-label
        @update:model-value="updateHaEnabled"
      />

      <div v-if="haEnabled" class="q-mt-sm">
        <div class="row q-gutter-md" style="max-width: 500px">
          <div style="width: 180px">
            <q-input
              v-model="haDiscoveryPrefix"
              :label="$t('cards.mqtt.discoveryPrefix')"
              :hint="$t('cards.mqtt.discoveryPrefixHint')"
              @blur="updateHaDiscoveryPrefix"
            />
          </div>
          <div style="width: 180px">
            <q-input
              v-model="haNodeId"
              :label="$t('cards.mqtt.nodeId')"
              :hint="$t('cards.mqtt.nodeIdHint')"
              @blur="updateHaNodeId"
            />
          </div>
        </div>
      </div>
    </q-card-section>

<!-- ===== script: config bindings (setup()) ===== -->
<!--
    const { model: haEnabled, save: updateHaEnabled } = useConfigBinding(
      configData,
      "network.mqtt.homeassistant.enable",
      {
        fallback: false,
        persist: true,
      },
    );

    const { model: haDiscoveryPrefix, save: updateHaDiscoveryPrefix } =
      useConfigBinding(
        configData,
        "network.mqtt.homeassistant.discovery_prefix",
        {
          fallback: "",
          persist: true,
        },
      );

    const { model: haNodeId, save: updateHaNodeId } = useConfigBinding(
      configData,
      "network.mqtt.homeassistant.node_id",
      {
        fallback: configData.data?.general?.device_name || "",
        persist: true,
      },
    );

    // ...and in the returned object:
      haEnabled,
      haDiscoveryPrefix,
      haNodeId,
      updateHaEnabled,
      updateHaDiscoveryPrefix,
      updateHaNodeId,
-->
