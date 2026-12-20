import { defineStore } from "pinia";
import { useControllersStore } from "src/stores/controllersStore";
import { storeStatus } from "src/stores/storeConstants";
import { createAbortTimeout } from "src/services/tools";
import { apiService } from "src/services/api.js";
import { syncService } from "src/services/syncService.js";

export const useAppDataStore = defineStore("appData", {
  state: () => ({
    data: {
      "last-color": {},
      presets: [],
      scenes: [],
      groups: [],
      controllers: [], // Add controllers metadata
      "sync-lock": null, // Object with {id, ts} structure for distributed sync lock
    },
    storeStatus: storeStatus.store.IDLE,
    syncStatus: storeStatus.sync.NOT_STARTED,
    abortSaveOperation: false,
  }),

  getters: {
    // Legacy compatibility getter
    status: (state) => {
      // Map the new dual status system to old single status for backward compatibility
      if (state.storeStatus === storeStatus.store.LOADING) {
        return storeStatus.LOADING;
      }
      if (state.storeStatus === storeStatus.store.ERROR) {
        return storeStatus.ERROR;
      }
      if (state.storeStatus === storeStatus.store.READY) {
        if (state.syncStatus === storeStatus.sync.RUNNING) {
          return storeStatus.SYNCING;
        }
        if (state.syncStatus === storeStatus.sync.COMPLETED) {
          return storeStatus.SYNCED;
        }
        return storeStatus.READY;
      }
      return storeStatus.IDLE;
    },
  },

  actions: {
    async fetchData({ replace = false } = {}) {
      try {
        this.storeStatus = storeStatus.store.LOADING;
        const { jsonData } = await apiService.getData();

        if (!jsonData) {
          this.storeStatus = storeStatus.store.ERROR;
          return;
        }

        // Merge fetched data with local data based on timestamps instead of blindly overwriting
        // This preserves optimistic updates and prevents race conditions when switching controllers
        if (!replace && this.data && (this.data.presets || this.data.controllers)) {
          console.log("Merging fetched data with local data...");

          // Helper for timestamp comparison and merging
          const mergeItems = (localList, remoteList, type) => {
            if (!remoteList) return localList || [];
            if (!localList) return remoteList;

            const itemMap = new Map();

            // Add local items (with optimistic updates)
            for (const item of localList) {
              if (item.id) itemMap.set(item.id, item);
            }

            // Merge remote items only if they are newer
            for (const item of remoteList) {
              if (!item.id) continue;

              const localItem = itemMap.get(item.id);
              // Sanitizing remote item timestamp if it's 0 (invalid)
              if (!item.ts) item.ts = 0;

              if (!localItem) {
                // New item from remote
                itemMap.set(item.id, item);
              } else {
                // Determine which one is newer
                const localTs = localItem.ts || 0;
                const remoteTs = item.ts || 0;

                if (remoteTs > localTs) {
                  // Remote is newer, update local
                  itemMap.set(item.id, item);
                  console.log(
                    `Updated ${type} ${item.id} from remote (newer timestamp: ${remoteTs} > ${localTs})`,
                  );
                } else if (remoteTs < localTs) {
                  // Keep local (optimistic update or unsynced change)
                  console.log(
                    `Kept local ${type} ${item.id} (newer timestamp: ${localTs} > ${remoteTs})`,
                  );
                }
              }
            }

            return Array.from(itemMap.values());
          };

          // Merge collections
          this.data["last-color"] =
            jsonData["last-color"] || this.data["last-color"];
          this.data["sync-lock"] =
            jsonData["sync-lock"] || this.data["sync-lock"];

          this.data.presets = mergeItems(
            this.data.presets,
            jsonData.presets,
            "preset",
          );
          this.data.scenes = mergeItems(
            this.data.scenes,
            jsonData.scenes,
            "scene",
          );
          this.data.groups = mergeItems(
            this.data.groups,
            jsonData.groups,
            "group",
          );

          // Special handling for controllers: use hostname as key if id is missing or for deduplication
          // But strict merging usually uses IDs. Let's assume ID presence for consistency with other collections
          // However, controllers array structure might differ. Let's strictly merge by ID if present
          this.data.controllers = mergeItems(
            this.data.controllers,
            jsonData.controllers,
            "controller",
          );
        } else {
          // No local data yet, just use fetched data
          this.data = jsonData;
        }

        this.storeStatus = storeStatus.store.READY;

        console.log("Data fetch completed and merged");
      } catch (error) {
        console.error("Failed to fetch app data:", error);
        this.storeStatus = storeStatus.store.ERROR;
      }
    },

    /*************************************************************
     *
     * preset functions
     *
     **************************************************************/

    // Toggle favorite status (local only)
    async toggleFavorite(preset) {
      const controllers = useControllersStore();
      if (!controllers.currentController) {
        console.warn("toggleFavorite: no current controller selected");
        return;
      }
      const presetIndex = this.data.presets.findIndex(
        (p) => p.id === preset.id,
      );

      if (presetIndex !== -1) {
        const newFavorite = !this.data.presets[presetIndex].favorite;
        const payload = {
          [`presets[id=${preset.id}]`]: { favorite: newFavorite },
        };

        const { error } = await apiService.updateDataOnController(
          controllers.currentController.ip_address,
          payload,
          { timeout: 5000 },
        );
        if (error) {
          throw new Error(`toggleFavorite failed: ${JSON.stringify(error)}`);
        }
        this.data.presets[presetIndex] = {
          ...this.data.presets[presetIndex],
          favorite: newFavorite,
        };
      }
    },

    /*************************************************************
     *
     * controller metadata functions
     *
     **************************************************************/

    async saveControllerMetadata(controllerId, metadata, progressCallback) {
      const controllers = useControllersStore();
      this.abortSaveOperation = false;

      // Ensure we have a valid controller ID
      if (!controllerId) {
        console.error("No controller ID provided for metadata save");
        return false;
      }

      // Add timestamp to the metadata
      // Use standard Unix timestamp (milliseconds)
      metadata.ts = Date.now();
      metadata.id = controllerId;

      console.log(
        "Saving controller metadata:",
        JSON.stringify(metadata, null, 2),
      );

      const existingControllerIndex = this.data.controllers.findIndex(
        (c) => c.id === controllerId,
      );

      // Optimistic Update: Update local store immediately for instant UI feedback
      // instead of waiting for the slow network sync loop to complete.
      if (existingControllerIndex !== -1) {
        this.data.controllers[existingControllerIndex] = metadata;
        console.log(
          "Updated existing controller metadata locally (Optimistic)",
        );
      } else {
        this.data.controllers.push(metadata);
        console.log("Added new controller metadata locally (Optimistic)");
      }

      try {
        let completed = 0;
        // Snapshot the list of controllers to ensure the process continues correctly
        // even if the user switches controllers (which updates controllers.data)
        const targetControllers = [...controllers.data];
        const totalControllers = targetControllers.length;

        console.log(
          `🔄 Saving controller metadata for '${metadata.name || metadata.hostname}' to ${totalControllers} controllers`,
        );

        for (const controller of targetControllers) {
          if (this.abortSaveOperation) {
            console.log("Save operation aborted");
            break;
          }

          if (!controller.ip_address) {
            console.warn(
              `Controller ${controller.name || controller.hostname} has no IP address, skipping`,
            );
            completed++;
            if (progressCallback) {
              progressCallback(completed, totalControllers);
            }
            continue;
          }

          // Check if the controller already has this metadata
          let existingMetadata = null;
          try {
            const readAbort = createAbortTimeout(5000, () => {
              console.warn(
                `Timeout reading metadata from ${controller.name || controller.hostname} (5s)`,
              );
            });
            const response = await fetch(
              `http://${controller.ip_address}/data`,
              {
                method: "GET",
                headers: {
                  "Content-Type": "application/json",
                },
                signal: readAbort.signal,
              },
            );
            readAbort.clear();

            if (response.ok) {
              const data = await response.json();
              if (data.controllers && Array.isArray(data.controllers)) {
                existingMetadata = data.controllers.find(
                  (c) => c.id === controllerId,
                );
              }
            }
          } catch (fetchError) {
            console.warn(
              `Failed to fetch existing metadata from ${controller.name || controller.hostname}: ${fetchError.message}`,
            );
          }

          if (existingMetadata) {
            console.log(
              `Controller ${controller.name || controller.hostname} has existing metadata with ts: ${existingMetadata.ts}`,
            );
          } else {
            console.log(
              `Controller ${controller.name || controller.hostname} has no existing metadata`,
            );
          }

          if (
            !existingMetadata ||
            existingMetadata.ts < metadata.ts ||
            existingMetadata.ts > metadata.ts + 60
          ) {
            let payload;
            if (existingMetadata) {
              // Update existing metadata
              payload = { [`controllers[id=${controllerId}]`]: metadata };
            } else {
              // Add new metadata
              payload = { controllers: [metadata] };
            }

            console.log(
              `Sending metadata to ${controller.name || controller.hostname}: ${JSON.stringify(payload)}`,
            );

            try {
              const writeAbort = createAbortTimeout(5000, () => {
                console.warn(
                  `Timeout saving metadata to ${controller.name || controller.hostname} (5s)`,
                );
              });
              const response = await fetch(
                `http://${controller.ip_address}/data`,
                {
                  method: "POST",
                  headers: {
                    "Content-Type": "application/json",
                  },
                  body: JSON.stringify(payload),
                  signal: writeAbort.signal,
                },
              );
              writeAbort.clear();

              if (!response.ok) {
                console.error(
                  `Failed to save metadata to ${controller.name || controller.hostname}: ${response.status} ${response.statusText}`,
                );
              } else {
                console.log(
                  `Successfully saved metadata to ${controller.name || controller.hostname}`,
                );
              }
            } catch (saveError) {
              console.error(
                `Error saving metadata to ${controller.name || controller.hostname}: ${saveError.message}`,
              );
            }
          } else {
            console.log(
              `Controller ${controller.name || controller.hostname} already has newer metadata (${existingMetadata.ts} >= ${metadata.ts})`,
            );
          }

          completed++;
          if (progressCallback) {
            progressCallback(completed, totalControllers);
          }
        }

        console.log("Controller metadata save operation completed");
        return true;
      } catch (error) {
        console.error("Error saving controller metadata:", error);
        return false;
      }
    },

    /*************************************************************
     *
     * sync function
     *
     **************************************************************/

    // Utility function to normalize controller ID for sync lock timing
    normalizeControllerId(controllerId) {
      // Convert controller ID to a consistent format for timing calculations
      // ESP32 IDs are longer, ESP8266 IDs are shorter - normalize to 8 digits
      const idStr = String(controllerId);
      const hash = idStr.split("").reduce((a, b) => {
        a = (a << 5) - a + b.charCodeAt(0);
        return a & a; // Convert to 32-bit integer
      }, 0);
      return Math.abs(hash) % 100000000; // 8-digit normalized ID
    },

    // Get the current controller ID (this would be determined by the context)
    getCurrentControllerId() {
      const controllers = useControllersStore();

      // Use the current controller from the store
      if (controllers.currentController?.id) {
        return controllers.currentController.id;
      }

      // Fallback: try URL parameter
      const urlParams = new URLSearchParams(window.location.search);
      const controllerIdFromUrl = urlParams.get("controller_id");
      if (controllerIdFromUrl) {
        return controllerIdFromUrl;
      }

      // Last resort: use the first available visible controller
      const firstController = controllers.data.find(
        (c) => c.id && c.ip_address && c.visible === true,
      );

      if (firstController?.id) {
        console.log(`Using fallback controller ID: ${firstController.id}`);
        return firstController.id;
      }

      console.warn("⚠️ Could not determine current controller ID");
      return "unknown";
    },


    async synchronizeAllData(progressCallback) {
      // Manual synchronization can be repeated after data changes.
      if (this.syncStatus === storeStatus.sync.RUNNING) {
        console.log("🔄 Synchronization already in progress, skipping");
        return false;
      }

      console.log("🔄 Starting simplified synchronization...");
      this.syncStatus = storeStatus.sync.RUNNING;

      try {
        // Use the simplified sync service (no distributed locking to avoid HTTP 400 errors)
        const success = await syncService.synchronizeData(progressCallback);

        if (success) {
          // Refresh local data after sync
          await this.fetchData();
          if (this.storeStatus !== storeStatus.store.READY) {
            throw new Error("Synchronization completed, but refreshing controller data failed");
          }
          console.log("✅ Sync completed successfully");
          this.syncStatus = storeStatus.sync.COMPLETED;
          return true;
        } else {
          console.error("❌ Sync failed");
          this.syncStatus = storeStatus.sync.FAILED;
          return false;
        }

      } catch (error) {
        console.error("❌ Critical error during synchronization:", error);
        this.syncStatus = storeStatus.sync.FAILED;
        return false;
      }
    },
  },
});
