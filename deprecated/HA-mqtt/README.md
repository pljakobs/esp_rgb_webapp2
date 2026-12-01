# Parked: Home Assistant MQTT integration UI

The firmware's native Home Assistant MQTT discovery integration was neither
complete nor tested and has been removed from the firmware
(`esp_rgbww_firmware`, see its `deprecated/HA-mqtt/README.md`) and from this
webapp. Home Assistant support is provided by the dedicated custom component
([Lightinator_HA_module](https://github.com/pljakobs/Lightinator_HA_module)),
which uses the JSON-RPC WebSocket and HTTP REST APIs.

## Removed pieces

| File | What was removed |
|---|---|
| `src/components/cards/MqttSettingsCard.vue` | "Home Assistant Integration" card section and the `network.mqtt.homeassistant.*` config bindings — see [MqttSettingsCard-ha-section.vue.frag](MqttSettingsCard-ha-section.vue.frag) |
| `src/i18n/*.json` | `cards.mqtt.haIntegration`, `enableHa`, `discoveryPrefix`, `discoveryPrefixHint`, `nodeId`, `nodeIdHint` keys (all locales) — English reference below |
| `src/stores/infoDataStore.js` | `homeassistant: raw.homeassistant,` field in the normalized info document (the firmware no longer reports it) |

## English i18n reference

```json
"haIntegration": "Home Assistant Integration",
"enableHa": "Enable Home Assistant Integration",
"discoveryPrefix": "Discovery Prefix",
"discoveryPrefixHint": "MQTT discovery topic prefix",
"nodeId": "Node ID",
"nodeIdHint": "Unique identifier for this device (defaults to controller name)"
```

Translations for de, el, es, fr, it, nl, pt existed in the respective
`src/i18n/*.json` files; recover them from git history if the feature is
revived (removed in the same commit as this directory was added).
