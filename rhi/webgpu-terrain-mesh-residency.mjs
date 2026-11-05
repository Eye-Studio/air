import { createTerrainMeshResidency } from './terrain-mesh-residency.mjs';

/** GPU errors remain the caller's scoped validation responsibility. No device ownership. */
export function createWebGPUTerrainMeshResidency({ device, maxBytes } = {}) {
  if (typeof device?.createBuffer !== 'function'
      || !Number.isSafeInteger(device.limits?.maxStorageBufferBindingSize)
      || !Number.isSafeInteger(device.limits?.maxBufferSize)) {
    throw TypeError('Terrain mesh owner requires a WebGPU device and limits');
  }
  const perBufferLimit = Math.min(device.limits.maxStorageBufferBindingSize, device.limits.maxBufferSize);
  return createTerrainMeshResidency({ maxBytes,
    allocate(packet) {
      if (packet.byteLength > perBufferLimit) throw RangeError('Terrain mesh exceeds device storage buffer limit');
      const buffer = device.createBuffer({ label: 'terrain-resident-triangles',
        size: packet.byteLength, usage: GPUBufferUsage.STORAGE, mappedAtCreation: true });
      try {
        new Float32Array(buffer.getMappedRange()).set(packet.data);
        buffer.unmap();
        return buffer;
      } catch (error) { buffer.destroy(); throw error; }
    },
    destroy(buffer) { buffer.destroy(); },
  });
}
