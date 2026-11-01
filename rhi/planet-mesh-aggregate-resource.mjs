import { createPlanetMeshAggregateLayout, packPlanetMeshAggregateView } from './planet-mesh-aggregate-layout.mjs';

/** One binding-16 buffer: unchanged terrain prefix, independent view regions,
 * one immutable BLAS suffix. Caller publishes bind groups at an idle encoder
 * boundary. Queue ordering protects submitted work, not unsubmitted encoders.
 */
export function createPlanetMeshAggregateResource(device, scene, {
  terrainFloats, viewSlots = 3, generation,
} = {}) {
  if (!scene || !(scene.data instanceof Float32Array) || !(scene.data.buffer instanceof ArrayBuffer)
    || !scene.data.every(Number.isFinite) || typeof scene.frame !== 'function') throw TypeError('Planet aggregate scene payload');
  if (!Number.isInteger(generation) || generation < 1 || generation >= 2 ** 24) throw RangeError('Planet aggregate generation');
  const layout = createPlanetMeshAggregateLayout({ terrainFloats, geometryFloats: scene.data.length,
    chunkCount: scene.chunkCount, sourceGeneration: scene.generation, viewSlots,
    maxBufferBytes: Math.min(device.limits?.maxBufferSize ?? 268435456, device.limits?.maxStorageBufferBindingSize ?? 134217728) });
  const buildFrame = scene.frame;
  const buffer = device.createBuffer({ label: 'terrain-planet-aggregate', size: layout.totalBytes, usage: 128 | 8 | 4 });
  let closed = false, destroyed = false, retirement = null;
  try { device.queue.writeBuffer(buffer, layout.geometryBase * 4, scene.data); }
  catch (error) { buffer.destroy(); throw error; }
  const alive = () => { if (closed) throw Error('Planet aggregate resource closed'); };
  return Object.freeze({ buffer, layout, generation,
    copyTerrainPrefix(source) {
      alive();
      if (!source || source === buffer || source.size < terrainFloats * 4 || !(source.usage & 4)) {
        throw TypeError('Planet aggregate prefix copy source');
      }
      const encoder = device.createCommandEncoder({ label: 'planet-aggregate-prefix' });
      encoder.copyBufferToBuffer(source, 0, buffer, 0, terrainFloats * 4);
      device.queue.submit([encoder.finish()]);
    },
    writeView(slot, camera, bodyCenter) {
      alive();
      const frame = buildFrame.call(scene, camera, bodyCenter);
      const packet = packPlanetMeshAggregateView(layout, frame, { slot, generation });
      // One owned region per view. No write can reach the terrain or BLAS area.
      device.queue.writeBuffer(buffer, packet.headerOffset * 4, packet.data);
      return packet.headerOffset;
    },
    dispose() {
      closed = true;
      if (destroyed) return Promise.resolve();
      if (retirement) return retirement;
      retirement = Promise.resolve().then(() => device.queue.onSubmittedWorkDone()).then(() => {
        buffer.destroy(); destroyed = true;
      }, error => { retirement = null; throw error; });
      return retirement;
    },
  });
}
