import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const MiB = 1024 * 1024;
const plain = value => JSON.parse(JSON.stringify(value));

function load(search) {
  const context = { window: {}, URLSearchParams, GPUBufferUsage: { STORAGE: 128, UNIFORM: 64 } };
  if (search !== undefined) context.location = {search};
  vm.createContext(context);
  for (const file of ['glass-transport-plan.js', 'webgpu-glass-transport.js']) {
    vm.runInContext(readFileSync(new URL('../rhi/' + file, import.meta.url), 'utf8'), context,
      { filename: file });
  }
  return { ...context.window.EngineGlassTransportPlan,
    ...context.window.EngineWebGPUGlassTransport };
}

function options(overrides = {}) {
  return { viewWidth: 769, viewHeight: 385, recordStride: 1392, ...overrides };
}

function expected(api, input, edge) {
  return api.createPlan({ ...input, tileWidth: edge, tileHeight: edge });
}

function checkCoverage(plan, edge) {
  const seen = new Uint8Array(plan.width * plan.height);
  assert.equal(plan.capacity, Math.min(edge, plan.width) * Math.min(edge, plan.height));
  assert.equal(plan.scratchBytes, plan.capacity * plan.recordStride);
  assert.equal(plan.parameterBytes, plan.tiles.length * plan.parameterStride);
  for (const [index, tile] of plan.tiles.entries()) {
    assert.equal(tile.dynamicOffset, index * plan.parameterStride);
    assert.equal(tile.workgroupsX, Math.ceil(tile.width / 8));
    assert.equal(tile.workgroupsY, Math.ceil(tile.height / 8));
    assert.ok(tile.width > 0 && tile.width <= edge);
    assert.ok(tile.height > 0 && tile.height <= edge);
    assert.ok(tile.x + tile.width <= plan.width && tile.y + tile.height <= plan.height);
    assert.ok(tile.width * tile.height <= plan.capacity);
    for (let y = tile.y; y < tile.y + tile.height; y++) {
      for (let x = tile.x; x < tile.x + tile.width; x++) {
        assert.equal(seen[y * plan.width + x]++, 0, `overlap at ${x},${y}`);
      }
    }
  }
  assert.ok(seen.every(value => value === 1), 'every view pixel covered exactly once');
}

test('default and explicit 128 preserve the actual createPlan result', () => {
  const api = load();
  assert.equal(typeof api.selectTilePlan, 'function');
  for (const recordStride of [1104, 1392, 3024, 5344]) {
    const input = options({ recordStride });
    const baseline = plain(api.createPlan(input));
    assert.deepEqual(plain(api.selectTilePlan(input)), baseline);
    assert.deepEqual(plain(api.selectTilePlan({ ...input, preferredTileEdge: 128 })), baseline);
  }
});

test('compact 1392-byte records accept 256 below the default 128 MiB storage limit', () => {
  const api = load();
  const input = options({ preferredTileEdge: 256 });
  const plan = api.selectTilePlan(input);
  assert.deepEqual(plain(plan), plain(expected(api, input, 256)));
  assert.equal(plan.scratchBytes, 91_226_112);
  assert.ok(plan.scratchBytes < 128 * MiB);
  checkCoverage(plan, 256);
});

test('two legacy emitter records fit 30MiB at 256 without raising device limits',()=>{
  const api=load();
  const input=options({recordStride:480,preferredTileEdge:256});
  const plan=api.selectTilePlan(input);
  assert.equal(plan.scratchBytes,30*MiB);
  checkCoverage(plan,256);
  const constrained=api.selectTilePlan({...input,limits:{maxStorageBufferBindingSize:16*MiB}});
  assert.equal(constrained.scratchBytes,7.5*MiB);
  checkCoverage(constrained,128);
});

for (const recordStride of [3024, 5344]) {
  test(`${recordStride}-byte records fall back to 128 under default resource limits`, () => {
    const api = load();
    const input = options({ recordStride, preferredTileEdge: 256 });
    const plan = api.selectTilePlan(input);
    assert.deepEqual(plain(plan), plain(expected(api, input, 128)));
    checkCoverage(plan, 128);
  });
}

test('256 is accepted for full records when actual clamped view scratch fits', () => {
  const api = load();
  for (const recordStride of [3024, 5344]) {
    const input = options({ viewWidth: 63, viewHeight: 129, targetWidth: 1024,
      targetHeight: 512, recordStride, preferredTileEdge: 256 });
    const plan = api.selectTilePlan(input);
    assert.deepEqual(plain(plan), plain(expected(api, input, 256)));
    assert.equal(plan.tiles.length, 1);
    checkCoverage(plan, 256);
  }
});

test('independent storage, buffer and dispatch limits cause genuine 256 fallback', () => {
  const api = load();
  for (const limits of [
    { maxStorageBufferBindingSize: 64 * MiB },
    { maxBufferSize: 64 * MiB },
    { maxComputeWorkgroupsPerDimension: 31 },
    { maxComputeWorkgroupsPerDimension: 16 },
  ]) {
    const input = options({ preferredTileEdge: 256, limits });
    assert.deepEqual(plain(api.selectTilePlan(input)), plain(expected(api, input, 128)));
  }
  const exact = options({ preferredTileEdge: 256, limits: {
    maxStorageBufferBindingSize: 1392 * 256 * 256,
    maxBufferSize: 1392 * 256 * 256, maxComputeWorkgroupsPerDimension: 32 } });
  assert.deepEqual(plain(api.selectTilePlan(exact)), plain(expected(api, exact, 256)));
  const small = options({ viewWidth: 17, viewHeight: 9, preferredTileEdge: 256,
    limits: { maxComputeWorkgroupsPerDimension: 3 } });
  assert.deepEqual(plain(api.selectTilePlan(small)), plain(expected(api, small, 256)));
});

test('too-small 128 resource limits reject rather than silently shrinking further', () => {
  const api = load();
  for (const limits of [
    { maxStorageBufferBindingSize: 1392 * 128 * 128 - 1 },
    { maxBufferSize: 1392 * 128 * 128 - 1 },
    { maxComputeWorkgroupsPerDimension: 15 },
  ]) {
    for (const preferredTileEdge of [128, 256]) {
      assert.throws(() => api.selectTilePlan(options({ preferredTileEdge, limits })),
        /exceeds device limits/);
    }
  }
});

test('malformed preferences and normal plan inputs remain errors, not fallback success', () => {
  const api = load();
  const accepted = [];
  for (const preferredTileEdge of [0, 64, 129, 512, -128, 128.5, '256', null, NaN, Infinity]) {
    try { api.selectTilePlan(options({ preferredTileEdge })); accepted.push(`preferredTileEdge=${String(preferredTileEdge)}`); }
    catch (error) { assert.match(error.message, /invalid|preferred/i); }
  }
  for (const patch of [
    { viewWidth: 0 }, { viewHeight: 1.5 }, { viewOffsetX: -1 },
    { targetWidth: 768 }, { targetHeight: 384 }, { recordStride: 1393 },
    { tileWidth: 0 }, { tileHeight: -1 },
    { limits: { maxStorageBufferBindingSize: NaN } },
    { limits: { maxBufferSize: 1.5 } },
    { limits: { maxComputeWorkgroupsPerDimension: 0 } },
    { limits: { minUniformBufferOffsetAlignment: 48 } },
    { limits: { maxTextureDimension2D: 512 } },
  ]) {
    try { api.selectTilePlan(options({ preferredTileEdge: 256, ...patch })); accepted.push(JSON.stringify(patch)); }
    catch (error) { assert.match(error.message, /invalid|unaligned|outside target|texture limits/); }
  }
  assert.deepEqual(accepted, [], 'malformed descriptors must not be normalized into valid plans');
});

test('non-scratch parameter capacity errors still throw with preferred 256', () => {
  const api = load();
  const input = options({ viewWidth: 769, viewHeight: 385, preferredTileEdge: 256,
    limits: { minUniformBufferOffsetAlignment: 2 ** 30, maxBufferSize: 4 * 1024 * MiB } });
  assert.throws(() => api.selectTilePlan(input), /parameters exceed device limits/);
});

test('partial offset views use actual shape and pack all nonmultiple tile tails', () => {
  const api = load();
  const input = options({ viewWidth: 259, viewHeight: 263, viewOffsetX: 270,
    targetWidth: 769, targetHeight: 385, preferredTileEdge: 256 });
  const plan = api.selectTilePlan(input);
  assert.equal(plan.width, 259);
  assert.equal(plan.height, 263);
  assert.equal(plan.offsetX, 270);
  assert.equal(plan.targetWidth, 769);
  checkCoverage(plan, 256);
  const bytes = api.packParameters(plan);
  const packed = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (const tile of plan.tiles) {
    assert.deepEqual([0, 4, 8, 12].map(offset => packed.getUint32(tile.dynamicOffset + offset, true)),
      [tile.x, tile.y, tile.width, tile.height]);
  }
});

function mockTransport(api, overrides = {}) {
  const buffers = [];
  const device = {
    limits: overrides.limits ?? {},
    createBuffer(descriptor) {
      // Scratch is metadata only; mapped parameter packets are the only allocation.
      const data = new ArrayBuffer(descriptor.mappedAtCreation ? descriptor.size : 0);
      const buffer = { ...descriptor, data, destroyed: false,
        getMappedRange() { return data; }, unmap() {}, destroy() { this.destroyed = true; } };
      buffers.push(buffer);
      return buffer;
    },
    createBindGroup(descriptor) { return descriptor; },
  };
  const settings = { targetWidth: 769, targetHeight: 385, recordStride: 1392, ...overrides };
  const transport = api.createWebGPUTransport({ ...settings, device,
    layouts: { write: 'write', read: 'read' }, label: 'tile-policy',
    stages: [{ id: 'prepare' }, { id: 'compose', readonly: true }] });
  function encode(width, height, slot, edge) {
    const dispatches = [];
    const encoder = { beginComputePass() {
      let group, offset, pipeline;
      return {
        setPipeline(value) { pipeline = value; },
        setBindGroup(index, value, offsets) {
          if (index === 2) { group = value; offset = offsets[0]; }
        },
        dispatchWorkgroups(x, y, z) {
          const scratch = group.entries[0].resource.buffer;
          const parameters = group.entries[1].resource.buffer;
          const data = new DataView(parameters.data);
          const tile = [0, 4, 8, 12].map(n => data.getUint32(offset + n, true));
          assert.ok(!scratch.destroyed && !parameters.destroyed);
          assert.ok(tile[2] * tile[3] * settings.recordStride <= scratch.size);
          dispatches.push({ pipeline, tile, offset, groups: [x, y, z], parameters });
        }, end() {},
      };
    } };
    transport.encode(encoder, { prepare: 'prepare', compose: 'compose' }, {}, {}, width, height, slot);
    const plan = expected(api, { viewWidth: width, viewHeight: height,
      targetWidth: settings.targetWidth, targetHeight: settings.targetHeight,
      recordStride: settings.recordStride, limits: device.limits }, edge);
    const oracle = Array.from(plan.tiles).flatMap(tile => ['prepare', 'compose'].map(pipeline => ({
      pipeline, tile: [tile.x, tile.y, tile.width, tile.height], offset: tile.dynamicOffset,
      groups: [tile.workgroupsX, tile.workgroupsY, 1],
    })));
    assert.deepEqual(dispatches.map(({ parameters, ...entry }) => entry), oracle);
    checkCoverage(plan, edge);
    return dispatches[0].parameters;
  }
  return { transport, buffers, encode };
}

for (const preferredTileEdge of [undefined, 256]) {
  test(`transport explicit preference ${preferredTileEdge ?? 'default'} survives stereo slots and resize/reuse`, () => {
    const api = load();
    const edge = preferredTileEdge ?? 128;
    const { transport, buffers, encode } = mockTransport(api, { preferredTileEdge });
    assert.equal(buffers[0].size, edge * edge * 1392);
    const left = encode(385, 257, 0, edge);
    const right = encode(384, 257, 1, edge);
    assert.notEqual(left, right);
    const count = buffers.length;
    assert.equal(encode(385, 257, 0, edge), left);
    assert.equal(buffers.length, count, 'same slot/shape reuses its packet');
    const resized = encode(97, 33, 0, edge);
    assert.notEqual(resized, left);
    assert.equal(left.destroyed, false, 'old packet survives until next frame');
    transport.beginFrame();
    assert.equal(left.destroyed, true);
    assert.equal(right.destroyed, false);
    assert.equal(encode(384, 257, 1, edge), right);
    encode(385, 257, 0, edge);
    transport.dispose();
    assert.ok(buffers.every(buffer => buffer.destroyed));
  });
}

test('transport resource fallback keeps all full-stride view packets within shared scratch', () => {
  const api = load();
  for (const recordStride of [3024, 5344]) {
    const { transport, buffers, encode } = mockTransport(api, { recordStride, preferredTileEdge: 256 });
    assert.equal(buffers[0].size, 128 * 128 * recordStride);
    encode(385, 257, 0, 128);
    encode(384, 257, 1, 128);
    // A clamped preferred tile can fit the device but exceed the base fallback allocation.
    encode(129, 129, 0, 128);
    transport.dispose();
    assert.ok(buffers.every(buffer => buffer.destroyed));
  }
});

test('ordinary bounded compact policy keeps large records small and diagnostic overrides opt-in', () => {
  for (const recordStride of [16, 384, 512, 816, 1024, 1104, 1392, 3024, 5344]) {
    for (const search of [undefined, '', '?transportTileSize=128', '?transportTileSize=256',
      '?framePerf=1&transportTileSize=128', '?framePerf=1&transportTileSize=256',
      '?framePerf=1&transportTileSize=compact', '?framePerf=1&transportTileSize=invalid']) {
      const api = load(search);
      const isDiagnostic = search?.includes('framePerf=1');
      const force128 = isDiagnostic && search.includes('transportTileSize=128');
      const force256 = isDiagnostic && search.includes('transportTileSize=256');
      const preferredTileEdge = force128 ? 128 : force256 ? 256 : recordStride <= 512 ? 256 : 128;
      const expectedPlan = api.selectTilePlan(options({recordStride, preferredTileEdge}));
      const {transport, buffers} = mockTransport(api, {recordStride});
      assert.equal(buffers[0].size, expectedPlan.scratchBytes);
      transport.dispose();
    }
  }
});
