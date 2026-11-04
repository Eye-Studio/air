import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { planResourceSnapshot, unpackResourceSnapshot, createResourceSnapshot } from '../rhi/gpu-resource-snapshot.mjs';

const globals = { GPUBufferUsage: { COPY_SRC: 4, COPY_DST: 8, MAP_READ: 1 },
  GPUTextureUsage: { COPY_SRC: 1 }, GPUMapMode: { READ: 1 } };
const originalGlobals = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, value });
after(() => {
  for (const [key, descriptor] of originalGlobals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete globalThis[key];
  }
});

function buffer(overrides = {}) {
  return { size: 32, usage: 4, destroyed: 0, destroy() { this.destroyed++; },
    data: Uint8Array.from({ length: 32 }, (_, i) => i), ...overrides };
}
function texture(overrides = {}) {
  return { width: 5, height: 3, depthOrArrayLayers: 2, mipLevelCount: 3,
    dimension: '2d', format: 'rgba8unorm-srgb', sampleCount: 1, usage: 1,
    destroyed: 0, destroy() { this.destroyed++; }, ...overrides };
}
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function harness({ map = () => Promise.resolve(), copyError = null } = {}) {
  const allocations = [], copies = [];
  const device = { limits: { maxBufferSize: 16384 }, createBuffer(descriptor) {
    const staging = { ...descriptor, data: new Uint8Array(descriptor.size).fill(0xed),
      destroyed: 0, unmapped: 0, mapCalls: [],
      mapAsync(mode) { this.mapCalls.push(mode); return map(); },
      getMappedRange() { return this.data.buffer; },
      unmap() { this.unmapped++; }, destroy() { this.destroyed++; } };
    allocations.push(staging);
    return staging;
  } };
  const encoder = {
    copyBufferToBuffer(source, offset, target, destination, size) {
      if (copyError) throw copyError;
      copies.push({ source, offset, destination, size });
      target.data.set(source.data.subarray(offset, offset + size), destination);
    },
    copyTextureToBuffer(source, target, extent) {
      if (copyError) throw copyError;
      copies.push({ source, target, extent });
      // Deliberately leave every padded byte poisoned.
      for (let row = 0; row < extent[1]; row++) {
        for (let x = 0; x < extent[0] * 4; x++) {
          target.buffer.data[target.offset + row * target.bytesPerRow + x] =
            source.mipLevel * 50 + source.origin[2] * 20 + row * 5 + x;
        }
      }
    },
  };
  return { device, encoder, allocations, copies };
}

test('odd-width mip/layer capture strips padding and honors effective buffer offset', async () => {
  const h = harness(), b = buffer(), t = texture();
  const snapshot = createResourceSnapshot({ device: h.device, resources: [
    { id: 'range', kind: 'buffer', buffer: b, offset: 8, size: 12 },
    { id: 'image', kind: 'texture', texture: t },
  ] });
  assert.equal(snapshot.state, 'planned');
  snapshot.encode(h.encoder);
  assert.equal(snapshot.state, 'encoded');
  const pending = snapshot.submitted();
  assert.equal(snapshot.state, 'mapping');
  const result = await pending;
  assert.equal(snapshot.state, 'complete');
  assert.deepEqual(result[0].parts[0].bytes, b.data.slice(8, 20));
  assert.deepEqual(h.copies[0], { source: b, offset: 8, destination: 0, size: 12 });
  assert.deepEqual(snapshot.plan.entries[1].parts.map(p => [p.mip, p.layer, p.width, p.height, p.offset]),
    [[0, 0, 5, 3, 256], [0, 1, 5, 3, 1024], [1, 0, 2, 1, 1792],
      [1, 1, 2, 1, 2048], [2, 0, 1, 1, 2304], [2, 1, 1, 1, 2560]]);
  for (const part of result[1].parts) {
    const expected = Uint8Array.from({ length: part.width * part.height * 4 }, (_, i) =>
      part.mip * 50 + part.layer * 20 + Math.floor(i / (part.width * 4)) * 5 + i % (part.width * 4));
    assert.deepEqual(part.bytes, expected);
  }
  const staging = h.allocations[0];
  assert.equal(staging.usage, 9);
  assert.deepEqual(staging.mapCalls, [1]);
  assert.equal(staging.unmapped, 1);
  assert.equal(staging.destroyed, 1);
  staging.data.fill(0);
  assert.deepEqual(result[0].parts[0].bytes, b.data.slice(8, 20));
  await snapshot.close();
  assert.equal(staging.destroyed, 1);
  assert.equal(b.destroyed + t.destroyed, 0);
});

test('planner rejects invalid resources, ranges, formats and padded budgets', () => {
  const valid = { id: 'b', kind: 'buffer', buffer: buffer() };
  for (const resources of [[], null, [{ ...valid, id: '' }], [valid, valid],
    [{ ...valid, kind: 'sampler' }], [{ ...valid, buffer: buffer({ usage: 8 }) }],
    ...[[-4, 4], [2, 4], [0, 6], [0, 0], [28, 8], [0.5, 4]].map(([offset, size]) => [{ ...valid, offset, size }])]) {
    assert.throws(() => planResourceSnapshot(resources));
  }
  for (const override of [{ usage: 0 }, { format: 'bc1-rgba-unorm' }, { sampleCount: 4 },
    { dimension: '3d' }, { width: 0 }, { height: 1.5 }, { depthOrArrayLayers: 0 }, { mipLevelCount: 4 }]) {
    assert.throws(() => planResourceSnapshot([{ id: 't', kind: 'texture', texture: texture(override) }]));
  }
  for (const maxBytes of [0, -1, NaN, 1.5, 31]) assert.throws(() => planResourceSnapshot([valid], { maxBytes }));
  const image = [{ id: 't', kind: 'texture', texture: texture({ width: 1, height: 1, mipLevelCount: 1, depthOrArrayLayers: 1 }) }];
  assert.throws(() => planResourceSnapshot(image, { maxBytes: 255 }), /budget/);
  assert.equal(planResourceSnapshot(image, { maxBytes: 256 }).size, 256);
  assert.throws(() => planResourceSnapshot([valid, { ...valid, id: 'b2' }], { maxBytes: 287 }), /budget/);
  const h = harness(); h.device.limits.maxBufferSize = 16;
  assert.throws(() => createResourceSnapshot({ device: h.device, resources: [valid], maxBytes: 1000 }), /budget/);
  assert.equal(h.allocations.length, 0);
  assert.equal(planResourceSnapshot([{ ...valid, buffer: buffer({ usage: 16 }) }], { bufferCopySrc: 16 }).size, 32);
  assert.equal(planResourceSnapshot([{ ...image[0], texture: texture({ usage: 2 }) }], { textureCopySrc: 2 }).entries.length, 1);
});

test('supported format byte sizes and mapped extent are explicit', () => {
  for (const [format, bytes] of [['r32float', 4], ['rgba8unorm', 4], ['rgba8unorm-srgb', 4], ['rgba16float', 8], ['rgba32float', 16]]) {
    const plan = planResourceSnapshot([{ id: 't', kind: 'texture', texture: texture({ format }) }]);
    assert.equal(plan.entries[0].parts[0].rowBytes, 5 * bytes);
    assert.throws(() => unpackResourceSnapshot(plan, new Uint8Array(plan.size - 1)), /extent/);
    assert.throws(() => unpackResourceSnapshot(plan, new ArrayBuffer(plan.size)), /extent/);
  }
});

test('plan is deeply frozen and borrowed handles survive caller list mutation', async () => {
  const h = harness(), b = buffer(), t = texture(), replacement = buffer();
  const resources = [{ id: 'b', kind: 'buffer', buffer: b, offset: 4, size: 8 },
    { id: 't', kind: 'texture', texture: t }];
  const snapshot = createResourceSnapshot({ device: h.device, resources });
  for (const object of [snapshot.plan, snapshot.plan.entries, ...snapshot.plan.entries.flatMap(e =>
    [e, e.descriptor, e.parts, ...e.parts])]) assert.ok(Object.isFrozen(object));
  assert.throws(() => { snapshot.plan.entries[0].descriptor.offset = 0; }, TypeError);
  resources[0].buffer = replacement; resources[0].offset = 0;
  resources[1].texture = texture(); resources.reverse(); resources.length = 0;
  snapshot.encode(h.encoder);
  assert.equal(h.copies[0].source, b);
  assert.equal(h.copies[0].offset, 4);
  assert.equal(h.copies[1].source.texture, t);
  await snapshot.submitted();
  assert.equal(b.destroyed + t.destroyed + replacement.destroyed, 0);
});

test('encode and submission are one-shot; close retires only owned staging', async () => {
  const h = harness(), b = buffer();
  const snapshot = createResourceSnapshot({ device: h.device, resources: [{ id: 'b', kind: 'buffer', buffer: b }] });
  assert.throws(() => snapshot.submitted(), /Submit/);
  snapshot.encode(h.encoder);
  assert.throws(() => snapshot.encode(h.encoder), /one-shot/);
  const pending = snapshot.submitted();
  assert.throws(() => snapshot.submitted(), /Submit/);
  await pending;
  assert.throws(() => snapshot.encode(h.encoder), /one-shot/);
  for (const encoded of [false, true]) {
    const other = createResourceSnapshot({ device: h.device, resources: [{ id: 'b', kind: 'buffer', buffer: b }] });
    if (encoded) other.encode(h.encoder);
    await other.close(); await other.close();
    assert.equal(other.state, 'closed');
    assert.throws(() => other.encode(h.encoder), /one-shot/);
    assert.throws(() => other.submitted(), /Submit/);
  }
  assert.ok(h.allocations.every(s => s.destroyed === 1));
  assert.equal(b.destroyed, 0);
});

test('buffer and texture copy failures clean staging without destroying sources', async () => {
  for (const kind of ['buffer', 'texture']) {
    const error = Error('copy failed'), h = harness({ copyError: error });
    const source = kind === 'buffer' ? buffer() : texture();
    const snapshot = createResourceSnapshot({ device: h.device, resources: [{ id: kind, kind, [kind]: source }] });
    assert.throws(() => snapshot.encode(h.encoder), e => e === error);
    assert.equal(snapshot.state, 'failed');
    assert.equal(h.allocations[0].destroyed, 1);
    assert.equal(h.allocations[0].mapCalls.length, 0);
    assert.throws(() => snapshot.encode(h.encoder), /one-shot/);
    await snapshot.close();
    assert.equal(h.allocations[0].destroyed, 1);
    assert.equal(source.destroyed, 0);
  }
});

test('close drains pending successful or failed maps before destroying staging', async () => {
  for (const fail of [false, true]) {
    const gate = deferred(), h = harness({ map: () => gate.promise }), b = buffer();
    const snapshot = createResourceSnapshot({ device: h.device, resources: [{ id: 'b', kind: 'buffer', buffer: b }] });
    snapshot.encode(h.encoder);
    const pending = snapshot.submitted();
    const error = Error('map failed');
    const checked = fail ? assert.rejects(pending, e => e === error) : pending;
    let closed = false;
    const closing = snapshot.close().then(() => { closed = true; });
    await Promise.resolve();
    assert.equal(closed, false);
    assert.equal(snapshot.state, 'mapping');
    assert.equal(h.allocations[0].destroyed, 0);
    assert.equal(h.allocations[0].unmapped, 0);
    if (fail) gate.reject(error); else gate.resolve();
    await checked; await closing;
    assert.equal(snapshot.state, fail ? 'failed' : 'complete');
    assert.equal(h.allocations[0].destroyed, 1);
    assert.equal(h.allocations[0].unmapped, fail ? 0 : 1);
    await snapshot.close();
    assert.equal(h.allocations[0].destroyed, 1);
    assert.equal(b.destroyed, 0);
  }
});
