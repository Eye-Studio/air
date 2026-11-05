import test from 'node:test';
import assert from 'node:assert/strict';
import { createWebGPUTerrainMeshResidency } from '../rhi/webgpu-terrain-mesh-residency.mjs';
const packed = () => ({ positions: new Float32Array([0, 0, -2, 1, 0, -2, 0, 1, -2]),
  indices: new Uint32Array([0, 1, 2]), errorMeters: 0, sourceErrorMeters: 0,
  quantizationErrorMeters: 0, constructionErrorMeters: 0, linearErrorScale: 1 });
const key = () => ({ source: {}, revision: 0, lod: 0, renderOrigin: [6371000, 0, 0] });
function fixture({ failMapping = false, limit = 96 } = {}) {
  const buffers = [];
  const device = { limits: { maxBufferSize: limit, maxStorageBufferBindingSize: limit },
    createBuffer(descriptor) {
      const data = new ArrayBuffer(descriptor.size);
      const buffer = { descriptor, data, unmapped: false, destroyed: false,
        getMappedRange() { if (failMapping) throw Error('mapping failed'); return data; },
        unmap() { this.unmapped = true; }, destroy() { this.destroyed = true; } };
      buffers.push(buffer); return buffer;
    } };
  return { device, buffers };
}

test('WebGPU adapter uploads one owned expanded buffer and reuses it across frame leases', async () => {
  const oldUsage = globalThis.GPUBufferUsage;
  globalThis.GPUBufferUsage = { STORAGE: 128 };
  try {
    const { device, buffers } = fixture();
    const owner = createWebGPUTerrainMeshResidency({ device, maxBytes: 192 }), descriptor = key();
    const tx = owner.prepare(descriptor, packed()); tx.commit(); tx.dispose();
    assert.equal(buffers[0].unmapped, true);
    assert.deepEqual(buffers[0].descriptor, { label: 'terrain-resident-triangles', size: 48, usage: 128, mappedAtCreation: true });
    assert.deepEqual(Array.from(new Float32Array(buffers[0].data)), [0, 0, -2, 1, 1, 0, -2, 1, 0, 1, -2, 1]);
    const cached = owner.prepare(descriptor, packed()); cached.commit(); cached.dispose();
    const lease = owner.acquire(); assert.equal(lease.resource, buffers[0]);
    assert.equal(buffers.length, 1);
    lease.release(Promise.resolve()); owner.dispose(); await owner.whenIdle();
    assert.equal(buffers[0].destroyed, true);
  } finally {
    if (oldUsage === undefined) delete globalThis.GPUBufferUsage;
    else globalThis.GPUBufferUsage = oldUsage;
  }
});

test('device-limit failure precedes allocation and partial mapping failure destroys candidate', () => {
  const oldUsage = globalThis.GPUBufferUsage;
  globalThis.GPUBufferUsage = { STORAGE: 128 };
  try {
    const small = fixture({ limit: 32 });
    const limited = createWebGPUTerrainMeshResidency({ device: small.device, maxBytes: 192 });
    assert.throws(() => limited.prepare(key(), packed()), /device storage/);
    assert.equal(small.buffers.length, 0);
    const broken = fixture({ failMapping: true });
    const owner = createWebGPUTerrainMeshResidency({ device: broken.device, maxBytes: 192 });
    assert.throws(() => owner.prepare(key(), packed()), /mapping failed/);
    assert.equal(broken.buffers[0].destroyed, true);
    assert.equal(owner.stats().bytes, 0);
    assert.equal(owner.acquire(), null);
  } finally {
    if (oldUsage === undefined) delete globalThis.GPUBufferUsage;
    else globalThis.GPUBufferUsage = oldUsage;
  }
});
