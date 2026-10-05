import { createLiquidBoundaryCountGpu, packBoundaryCountParameters } from './liquid-boundary-count-gpu.mjs';

const USAGE = { COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128 };

/** Glass-local prefix, stationary floor suffix. Caller fences borrowed output before reuse/destroy. */
export async function createLiquidMixedBoundaryGpu(device, source, options = {}) {
  const { bodyCount, floorCapacity } = options;
  const boundaryCapacity = bodyCount + floorCapacity;
  packBoundaryCountParameters({ countF: 0, staticB: bodyCount, producerCapacity: floorCapacity, boundaryCapacity });
  if (bodyCount < 1) throw RangeError('mixed boundary requires glass prefix');
  const usage = Object.freeze({ ...(options.bufferUsage ?? globalThis.GPUBufferUsage ?? USAGE) });
  const owned = [];
  let counts;
  try {
    counts = await createLiquidBoundaryCountGpu(device, source, { ...options, bufferUsage: usage });
    const allocate = (label, size) => {
      const b = device.createBuffer({ label, size, usage: usage.STORAGE | usage.COPY_SRC | usage.COPY_DST });
      owned.push(b); return b;
    };
    const positions = allocate('mixed glass-local and floor positions', boundaryCapacity * 16);
    const volumes = allocate('mixed glass and floor rest volumes', boundaryCapacity * 4);
    const pendingDestroy=new Set(owned);
    let dead = false;
    return Object.freeze({
      bodyCount, floorCapacity, boundaryCapacity, positions, volumes,
      encode(encoder, { bodyPositions, bodyVolumes, floorPositions, floorVolumes, floorStatus, countF } = {}) {
        if (dead) throw Error('mixed boundary destroyed');
        packBoundaryCountParameters({ countF, staticB: bodyCount, producerCapacity: floorCapacity, boundaryCapacity });
        if (!encoder || typeof encoder.copyBufferToBuffer !== 'function'
          || typeof encoder.beginComputePass !== 'function') throw TypeError('mixed boundary encoder');
        const inputs = [bodyPositions, bodyVolumes, floorPositions, floorVolumes, floorStatus];
        const sizes = [bodyCount * 16, bodyCount * 4, Math.max(16, floorCapacity * 16), Math.max(4, floorCapacity * 4), 16];
        inputs.forEach((b, i) => {
          if (!b || b.size !== sizes[i] || !(b.usage & usage.STORAGE)
            || (i < 4 && !(b.usage & usage.COPY_SRC))) throw RangeError('mixed boundary input ABI/usage');
        });
        if (new Set([...inputs, ...owned]).size !== inputs.length + owned.length)
          throw RangeError('mixed boundary input alias');
        const countSnapshot = counts.encode(encoder, floorStatus,
          { countF, staticB: bodyCount, producerCapacity: floorCapacity, boundaryCapacity });
        try {
          encoder.copyBufferToBuffer(bodyPositions, 0, positions, 0, bodyCount * 16);
          encoder.copyBufferToBuffer(bodyVolumes, 0, volumes, 0, bodyCount * 4);
          if (floorCapacity > 0) {
            encoder.copyBufferToBuffer(floorPositions, 0, positions, bodyCount * 16, floorCapacity * 16);
            encoder.copyBufferToBuffer(floorVolumes, 0, volumes, bodyCount * 4, floorCapacity * 4);
          }
          return Object.freeze({ positions, volumes, count: boundaryCapacity, bodyCount, countSnapshot,
            resources: countSnapshot.resources });
        } catch (error) {
          const failures = [error];
          for (const b of countSnapshot.resources) { try { b.destroy(); } catch (e) { failures.push(e); } }
          if (failures.length > 1) throw new AggregateError(failures, 'mixed boundary encode cleanup', { cause: error });
          throw error;
        }
      },
      destroy() {
        dead = true;
        counts.destroy();
        const failures = [];
        for (const b of pendingDestroy) { try { b.destroy();pendingDestroy.delete(b); } catch (e) { failures.push(e); } }
        if (failures.length) throw new AggregateError(failures, 'mixed boundary cleanup');
      },
    });
  } catch (error) {
    counts?.destroy();
    const failures = [error];
    for (const b of owned) { try { b.destroy(); } catch (e) { failures.push(e); } }
    if (failures.length > 1) throw new AggregateError(failures, 'mixed boundary creation cleanup', { cause: error });
    throw error;
  }
}
