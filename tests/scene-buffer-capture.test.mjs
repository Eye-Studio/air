import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../rhi/webgpu-scene-buffers.js', import.meta.url), 'utf8');
const usage = { STORAGE: 128, COPY_DST: 8, COPY_SRC: 4 };

function harness() {
  const buffers = [], writes = [];
  const disabled = new Float32Array(16);
  const window = {
    EngineTerrainGpuPacket: {
      CAPACITY_BYTES: 64, pack() {}, packDisabled: () => disabled,
      createUploadState: () => ({}),
    },
    EngineWaterGpuPacket: {
      CAPACITY_BYTES: 128, pack() {}, packDisabled: () => disabled,
    },
  };
  const device = {
    createBuffer(descriptor) {
      const buffer = { ...descriptor, destroyed: false, destroy() { this.destroyed = true; } };
      buffers.push(buffer);
      return buffer;
    },
    queue: { writeBuffer(buffer, offset, data) {
      assert.ok(buffers.includes(buffer));
      assert.ok(offset + data.byteLength <= buffer.size);
      writes.push({ buffer, offset, bytes: data.byteLength });
    } },
  };
  vm.runInNewContext(source, { window, Float32Array, GPUBufferUsage: usage });
  return {
    buffers, writes,
    create: options => window.EngineWebGPUSceneBuffers.createWebGPUSceneBuffers(device,
      { maxSpheres: 2, globalRelief: true, ...options }),
  };
}

function reliefPacket() {
  const packet = new Float32Array(16 + 2160 * 1080);
  packet.set([1, 1, 2160, 1080, 0, 0, 1]);
  return packet;
}

test('default and explicit false retain original usage on every allocation', () => {
  for (const options of [{}, { captureReadback: false }, { captureReadback: undefined }]) {
    const h = harness(), owner = h.create(options);
    assert.equal(h.buffers.length, 7);
    assert.equal(h.writes.length, 3);
    assert.throws(() => owner.getCaptureResources(), /capture.*disabled/);
    const transaction = owner.prepareGlobalRelief(reliefPacket());
    assert.equal(h.buffers.length, 8);
    for (const buffer of h.buffers) assert.equal(buffer.usage, usage.STORAGE | usage.COPY_DST);
    transaction.dispose();
    owner.dispose();
    assert.throws(() => owner.getCaptureResources(), /capture.*disposed/);
  }
});

test('capture opt-in adds only COPY_SRC to all buffers including transactional candidates', () => {
  const h = harness(), owner = h.create({ captureReadback: true });
  assert.equal(h.buffers.length, 7);
  const transaction = owner.prepareGlobalRelief(reliefPacket());
  assert.equal(h.buffers.length, 8);
  for (const buffer of h.buffers) {
    assert.equal(buffer.usage, usage.STORAGE | usage.COPY_DST | usage.COPY_SRC);
  }
  assert.equal(h.writes.length, 4, 'capture adds no uploads or readback work');
  transaction.dispose();
  owner.dispose();
});

test('non-boolean capture options reject before any GPU allocation or write', () => {
  const h = harness();
  for (const captureReadback of [null, 0, 1, '', 'false', [], {}, new Boolean(true), () => true, Symbol('true')]) {
    assert.throws(() => h.create({ captureReadback }),
      error => error.name === 'TypeError' && /captureReadback.*boolean/.test(error.message));
    assert.equal(h.buffers.length, 0);
    assert.equal(h.writes.length, 0);
  }
});

test('capture returns fresh detached records with exact binding handles and full sizes', () => {
  const h = harness(), owner = h.create({ captureReadback: true });
  const snapshot = owner.getCaptureResources(), again = owner.getCaptureResources();
  const expected = [owner.sphereBuffer, owner.boxBuffer, owner.characterBuffer,
    owner.lineLightBuffer, owner.terrainBuffer, owner.waterBuffer, owner.globalReliefBuffer];
  assert.deepEqual(Array.from(snapshot, entry => entry.id),
    [1, 6, 7, 12, 16, 17, 18].map(binding => `group0:${binding}`));
  assert.notEqual(snapshot, again);
  snapshot.forEach((entry, i) => {
    assert.notEqual(entry, again[i]);
    assert.deepEqual(Object.keys(entry).sort(), ['buffer', 'id', 'kind', 'offset', 'size']);
    assert.equal(entry.kind, 'buffer');
    assert.equal(entry.buffer, expected[i]);
    assert.equal(entry.offset, 0);
    assert.equal(entry.size, expected[i].size);
  });
  snapshot[0].buffer = null;
  snapshot[0].size = 0;
  snapshot[0].id = 'changed';
  snapshot.pop();
  const fresh = owner.getCaptureResources();
  assert.equal(fresh.length, 7);
  assert.equal(fresh[0].buffer, owner.sphereBuffer);
  assert.equal(fresh[0].size, owner.sphereBuffer.size);
  assert.equal(fresh[0].id, 'group0:1');
  owner.dispose();
});

test('global relief snapshots preserve handles across prepare, commit, rollback and retirement', () => {
  const h = harness(), owner = h.create({ captureReadback: true });
  const initial = owner.getCaptureResources(), previous = owner.globalReliefBuffer;
  const transaction = owner.prepareGlobalRelief(reliefPacket());
  const prepared = owner.getCaptureResources();
  assert.equal(prepared[6].buffer, previous);
  transaction.commit();
  const committed = owner.getCaptureResources();
  assert.equal(committed[6].buffer, transaction.buffer);
  assert.equal(owner.globalReliefBuffer, transaction.buffer);
  assert.equal(initial[6].buffer, previous);
  assert.equal(prepared[6].buffer, previous);
  transaction.rollback();
  assert.equal(owner.getCaptureResources()[6].buffer, previous);
  assert.equal(committed[6].buffer, transaction.buffer);
  transaction.dispose();
  assert.equal(transaction.buffer.destroyed, true);
  assert.equal(previous.destroyed, false);
  const replacement = owner.prepareGlobalRelief(reliefPacket());
  replacement.commit();
  replacement.dispose();
  assert.equal(previous.destroyed, true);
  assert.equal(replacement.buffer.destroyed, false);
  const current = owner.getCaptureResources();
  assert.equal(current[6].buffer, replacement.buffer);
  for (let i = 0; i < 6; i++) assert.equal(current[i].buffer, initial[i].buffer);
  owner.dispose();
  assert.throws(() => owner.getCaptureResources(), /capture.*disposed/);
  assert.ok(h.buffers.every(buffer => buffer.destroyed));
});

test('disposal rejects captures and closes an outstanding committed or uncommitted transaction', () => {
  for (const commit of [false, true]) {
    const h = harness(), owner = h.create({ captureReadback: true });
    const transaction = owner.prepareGlobalRelief(reliefPacket());
    if (commit) transaction.commit();
    const snapshot = owner.getCaptureResources();
    owner.dispose();
    assert.throws(() => owner.getCaptureResources(), /capture.*disposed/);
    assert.throws(() => transaction.commit(), /transaction closed/);
    assert.throws(() => transaction.rollback(), /transaction closed/);
    assert.ok(h.buffers.every(buffer => buffer.destroyed));
    assert.equal(snapshot[6].buffer, commit ? transaction.buffer : h.buffers[6]);
  }
});
