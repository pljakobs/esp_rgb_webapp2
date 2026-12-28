import { apiService } from "src/services/api";
import { getControllerInfo } from "src/services/tools";
import { sceneToControllerPayloads } from "./sceneCommands";

// Scene playback (#361/#363): send a UI scene's tracks to the controllers.
//
// The firmware `/color` endpoint accepts a `cmds` batch executed in sequence;
// blocks of all lights on one controller are concatenated into a single batch
// (light targeting rides on each entry). Batches are chunked to stay within
// the request size limit, mirroring the legacy applyScene chunking.

const CHUNK_LIMIT_BYTES = 200;

// Split a command batch into chunks that fit the size limit.
export function chunkCmds(cmds, limit = CHUNK_LIMIT_BYTES) {
  const chunks = [];
  let current = [];
  let size = 0;
  for (const item of cmds) {
    const itemSize = JSON.stringify(item).length + 10;
    if (size + itemSize > limit && current.length > 0) {
      chunks.push(current);
      current = [];
      size = 0;
    }
    current.push(item);
    size += itemSize;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

// Send one controller's command batch, chunked, queueing after the first.
export async function sendControllerCmds(addr, cmds) {
  const chunks = chunkCmds(cmds);
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    if (i > 0) {
      for (const item of chunk) item.q = "back";
    }
    const { error, status } = await apiService.setColor(
      { cmds: chunk },
      { ip_address: addr },
    );
    if (error) {
      throw new Error(
        `Chunk ${i + 1}/${chunks.length} to ${addr} failed: ${status || error.message || error}`,
      );
    }
  }
}

// Apply a UI scene: resolve every track's light, build the per-controller
// batches and send them. Returns per-controller results.
export async function applySceneToControllers(scene, controllers) {
  const payloads = sceneToControllerPayloads(scene, controllers);
  const results = [];
  for (const [controllerId, payload] of Object.entries(payloads)) {
    const info = getControllerInfo(controllerId);
    const addr = info?.ip_address || payload.addr;
    if (!addr) {
      results.push({ controllerId, ok: false, error: "No IP address found." });
      continue;
    }
    try {
      await sendControllerCmds(addr, payload.cmds);
      results.push({ controllerId, ok: true, count: payload.cmds.length });
    } catch (e) {
      results.push({ controllerId, ok: false, error: e.message });
    }
  }
  return results;
}