import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { preparePointViewSource, POINT_VIEW_RAY_SIGNATURE_WORDS } from '../engine/terrain/point-view-qualification.mjs';
import { createPointSeedWriterWGSL } from '../shaders/webgpu/point-seed-writer.mjs';
import { createPointSeedWriter } from '../rhi/point-seed-writer.mjs';
import { createPrimaryPointSeedResource } from '../rhi/primary-point-seed-resource.mjs';

const { ray } = await loadRayTransport('direct');
const code = createPointSeedWriterWGSL({
  pointFieldWGSL: ray.createPointHeightFieldWGSL('globalRelief'),
  globalReliefWGSL: ray.createGlobalReliefWGSL(),
  cameraWGSL: ray.createRayProGBufferCommonWGSL(),
  coverageWGSL: ray.createCoverageSamplePatternWGSL(),
});

function fixture(generation = 'moving-flat') {
  const frame = new Float32Array(32);
  frame.set([0, 0, 0, 6371000, 1, 0, 0, 65, 0, 1, 0, 65, 0, 0, 1, 4,
    32, 32, 1e5, -1e5, 0, 1, 0, 0, 0, 0, 0, 0, 1, 3855]);
  const uniforms = new Float32Array(124);
  uniforms[0] = 16; uniforms[1] = 16; uniforms[6] = 1000; uniforms[7] = 10;
  uniforms[58] = -6371000; uniforms[59] = 1000; uniforms[74] = -1;
  uniforms[76] = 1; uniforms[81] = 1; uniforms[89] = 6371000; uniforms[119] = -1;
  const source = preparePointViewSource({ frame, samples: new Float32Array(65 * 65), generation });
  const records = [], packets = [];
  // Observe real preparation/packing without replacing either implementation.
  const observed = { ...source,
    prepareView(options) { const record = source.prepareView(options); records.push(record); return record; },
    packPrepared(record, inputs) {
      const packet = source.packPrepared(record, inputs);
      packets.push(packet); return packet;
    },
  };
  return { frame, uniforms, source, observed, records, packets };
}

function mockGPU() {
  const writes = [], buffers = [], textures = [], dispatches = [], fences = [];
  let held = false;
  const device = {
    limits: { maxTextureDimension2D: 8192 },
    createBindGroupLayout: spec => spec, createPipelineLayout: spec => spec,
    createShaderModule: spec => spec, async createComputePipelineAsync() { return {}; },
    createBindGroup: spec => spec,
    createBuffer(spec) {
      const buffer = { ...spec, destroyed: 0, destroy() { this.destroyed++; } };
      buffers.push(buffer); return buffer;
    },
    createTexture(spec) {
      const texture = { ...spec, width: spec.size[0], height: spec.size[1], destroyed: 0,
        createView() { return { texture: this }; }, destroy() { this.destroyed++; } };
      textures.push(texture); return texture;
    },
    queue: {
      writeBuffer(buffer, offset, data) { writes.push({ buffer, offset, bytes: data.slice() }); },
      onSubmittedWorkDone() { return held ? new Promise(resolve => fences.push(resolve)) : Promise.resolve(); },
    },
  };
  const encoder = { beginComputePass() {
    const groups = [];
    return { setPipeline() {}, setBindGroup(i, group) { groups[i] = group; },
      dispatchWorkgroups(...size) { dispatches.push({ size, groups }); }, end() {} };
  } };
  return { device, encoder, writes, buffers, textures, dispatches, fences,
    hold() { held = true; }, release() { held = false; fences.splice(0).forEach(resolve => resolve()); } };
}

async function harness(t) {
  const f = fixture(), gpu = mockGPU(), sources = [f.source];
  let writerCreations = 0;
  const owner = await createPrimaryPointSeedResource(gpu.device, { layout: {}, code,
    createWriter(device, options) { writerCreations++; return createPointSeedWriter(device, options); } });
  const token = {}; owner.setSource(token);
  const base = { encoder: gpu.encoder, token, pointSource: { source: f.observed, frame: f.frame },
    uniforms: f.uniforms, uniformBuffer: { size: 496, usage: 64 },
    reliefBuffer: { size: 20000, usage: 128 }, targetWidth: 16, targetHeight: 16,
    viewport: { x: 0, y: 0, width: 16, height: 16 } };
  function render(options = {}) {
    owner.beginFrame(gpu.encoder);
    try { return owner.encodeView({ ...base, ...options }); }
    finally { owner.finishFrame(gpu.encoder); }
  }
  t.after(async () => {
    gpu.release(); await owner.dispose();
    for (const source of sources) {
      assert.equal(source.status().indexBuilds, 1);
      assert.equal(source.status().activeViews, 0);
      assert.equal(source.status().closed, false, 'resource borrows its source');
      source.close();
    }
    assert.equal(writerCreations, 1);
    assert.ok(gpu.buffers.every(buffer => buffer.destroyed === 1));
    assert.ok(gpu.textures.every(texture => texture.destroyed === 1));
    assert.equal(gpu.writes.length, gpu.dispatches.length);
    gpu.writes.forEach((write, i) => {
      assert.equal(write.offset, 0);
      assert.equal(write.buffer, gpu.dispatches[i].groups[1].entries[1].resource.buffer);
    });
  });
  return { f, gpu, owner, base, render, sources };
}

function assertPacket(gpu, f) {
  const packet = f.packets.at(-1), write = gpu.writes.at(-1);
  assert.ok(packet);
  assert.deepEqual(write.bytes, packet.data);
  const header = new DataView(write.bytes.buffer);
  assert.equal(header.getUint32(0, true), 0x50565731);
  assert.equal(header.getUint32(8, true), packet.width);
  assert.equal(header.getUint32(12, true), packet.height);
  assert.equal(header.getUint32(16, true), 31);
}

function assertUnknown(gpu) {
  assert.deepEqual(gpu.writes.at(-1).bytes, new Uint8Array(80));
}

test('same resource reuses one CPU plan across repeated views and coverage phases, then moves', async t => {
  const { f, gpu, owner, render } = await harness(t);
  render(); const record = f.records[0], slot = gpu.writes[0].buffer;
  assertPacket(gpu, f);
  for (const phase of [0, 1, 2, 3, 4, 0]) {
    const uniforms = f.uniforms.slice(); uniforms[107] = phase; uniforms[3] = phase + 10;
    assert.equal(render({ uniforms }).planMetrics.preparationCount, 1);
    assertPacket(gpu, f);
    assert.equal(gpu.writes.at(-1).buffer, slot);
  }
  assert.equal(f.source.status().createdViews, 1);
  const uniforms = f.uniforms.slice(); uniforms[4] += 1;
  assert.equal(render({ uniforms }).planMetrics.preparationCount, 2);
  assertPacket(gpu, f);
  assert.notEqual(f.records.at(-1), record);
  assert.equal(f.source.matchesPrepared(record, { generation: f.source.generation, frame: f.frame, uniforms: f.uniforms }), false);
  assert.equal(f.source.status().activeViews, 1);
  assert.equal(owner.status().sourceIndexBuilds, 1);
});

test('every ray-signature word invalidates the same resource plan, with explicit unsupported fallback', async t => {
  const { f, gpu, render } = await harness(t);
  render();
  for (const word of POINT_VIEW_RAY_SIGNATURE_WORDS) {
    const baselineCount = render().planMetrics.preparationCount;
    const old = f.records.at(-1), before = f.records.length;
    const uniforms = f.uniforms.slice();
    uniforms[word] = word === 119 ? 1 : uniforms[word] + 1;
    const result = render({ uniforms,
      targetWidth: uniforms[0], targetHeight: uniforms[1],
      viewport: { x: 0, y: 0, width: uniforms[0], height: uniforms[1] } });
    assert.equal(result.planMetrics.preparationCount, baselineCount + 1, `invalidated word ${word}`);
    const inputs = { generation: f.source.generation, frame: f.frame, uniforms: f.uniforms };
    assert.equal(f.source.matchesPrepared(old, inputs), false, `retired word ${word}`);
    if (result.planMetrics.preparationFallback) {
      assert.equal(result.admitted, false);
      assert.equal(f.records.length, before);
      assert.equal(f.source.status().activeViews, 0);
      assertUnknown(gpu);
    } else {
      assert.equal(f.records.length, before + 1, `reprepared word ${word}`);
      assert.equal(f.source.status().activeViews, 1);
      assertPacket(gpu, f);
    }
    const count = result.planMetrics.preparationCount;
    assert.equal(render({ uniforms, targetWidth: uniforms[0], targetHeight: uniforms[1],
      viewport: { x: 0, y: 0, width: uniforms[0], height: uniforms[1] } }).planMetrics.preparationCount, count);
  }
  render(); assertPacket(gpu, f);
  assert.equal(f.source.status().indexBuilds, 1);
});

test('render-origin translation shifts frame, camera and body together without rebuilding source', async t => {
  const { f, gpu, render } = await harness(t);
  render(); const original = gpu.writes.at(-1).bytes;
  const frame = f.frame.slice(), uniforms = f.uniforms.slice();
  [128, -64, 256].forEach((shift, axis) => {
    frame[axis] -= shift; uniforms[4 + axis] -= shift; uniforms[56 + axis] -= shift;
  });
  const result = render({ uniforms, pointSource: { source: f.observed, frame } });
  assert.equal(result.planMetrics.preparationCount, 2);
  assert.equal(result.planMetrics.preparationFallback, false);
  assertPacket(gpu, f);
  assert.deepEqual(gpu.writes.at(-1).bytes, original, 'relative geometry yields the same CPU interval packet');
  assert.equal(f.source.status().createdViews, 2);
  assert.equal(f.source.status().activeViews, 1);
});

test('resize replaces the target and fence-retires its old submitted use', async t => {
  const { f, gpu, render } = await harness(t);
  render(); const old = gpu.textures[0];
  gpu.hold();
  const uniforms = f.uniforms.slice(); uniforms[0] = 24; uniforms[1] = 8;
  render({ uniforms, targetWidth: 24, targetHeight: 8, viewport: { x: 0, y: 0, width: 24, height: 8 } });
  assertPacket(gpu, f);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(gpu.fences.length, 1);
  assert.equal(gpu.textures.length, 2);
  assert.equal(old.destroyed, 0);
  const current = gpu.textures[1];
  assert.equal(gpu.dispatches.at(-1).groups[1].entries[0].resource.texture, current);
  assert.deepEqual(gpu.dispatches.at(-1).size, [3, 1]);
  gpu.release(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(old.destroyed, 1);
  assert.equal(current.destroyed, 0);
  assert.equal(f.source.status().activeViews, 1);
});

test('v3 source swap, no-source fallback and recovery retire views but retain borrowed indices', async t => {
  const { f, gpu, render, sources } = await harness(t);
  render(); assertPacket(gpu, f);
  const next = fixture('moving-flat-v3-B'); sources.push(next.source);
  const pointSource = { source: next.observed, frame: next.frame };
  assert.equal(render({ pointSource }).generation, next.source.generation);
  assert.equal(f.source.status().activeViews, 0);
  assertPacket(gpu, next);
  assert.equal(render({ pointSource: null }).admitted, false);
  assertUnknown(gpu);
  assert.equal(next.source.status().activeViews, 0);
  const recovered = render({ pointSource });
  assert.equal(recovered.generation, next.source.generation);
  assertPacket(gpu, next);
  assert.equal(next.source.status().createdViews, 2);
  assert.equal(next.source.status().activeViews, 1);
  assert.equal(f.source.status().createdViews, 1);
});

test('disabled and invalid-token frames overwrite a prior valid slot with UNKNOWN, then recover', async t => {
  const { f, gpu, owner, render } = await harness(t);
  render(); assertPacket(gpu, f); const slot = gpu.writes.at(-1).buffer;
  owner.setEnabled(false);
  assert.equal(render().admitted, false); assertUnknown(gpu);
  assert.equal(f.source.status().activeViews, 0);
  owner.setEnabled(true);
  render(); assertPacket(gpu, f);
  assert.equal(render({ token: {} }).admitted, false); assertUnknown(gpu);
  assert.equal(f.source.status().activeViews, 0);
  render(); assertPacket(gpu, f);
  assert.ok(gpu.writes.every(write => write.buffer === slot));
  assert.equal(f.source.status().createdViews, 3);
});

test('actual writer uses distinct per-view slots and writes UNKNOWN over a reused slot', async t => {
  const f = fixture(), gpu = mockGPU();
  const writer = await createPointSeedWriter(gpu.device, { code });
  const prepared = f.observed.prepareView({ frame: f.frame, uniforms: f.uniforms,
    plannerOptions: { maxLeaves: 16, coveragePhases: [0, 1, 2, 3, 4] } });
  t.after(async () => {
    await writer.dispose(); prepared.close();
    assert.equal(f.source.status().activeViews, 0);
    assert.equal(f.source.status().indexBuilds, 1);
    f.source.close();
    assert.ok(gpu.buffers.every(buffer => buffer.destroyed === 1));
  });
  const target = gpu.device.createTexture({ size: [16, 16], format: 'rgba32float', usage: 8 });
  t.after(() => target.destroy());
  const options = { encoder: gpu.encoder, source: f.observed, prepared,
    inputs: { generation: f.source.generation, frame: f.frame, uniforms: f.uniforms },
    uniformBuffer: { size: 496, usage: 64 }, reliefBuffer: { size: 20000, usage: 128 },
    target, width: 16, height: 16 };
  writer.beginFrame(gpu.encoder);
  try {
    for (let slot = 0; slot < 3; slot++) {
      assert.deepEqual(writer.encodeView(options), { planMatched: true, slot });
      assertPacket(gpu, f);
      assert.equal(gpu.writes.at(-1).buffer, gpu.buffers[slot]);
      assert.equal(gpu.dispatches.at(-1).groups[1].entries[1].resource.buffer, gpu.buffers[slot]);
    }
  } finally { writer.finishFrame(gpu.encoder); }
  writer.beginFrame(gpu.encoder);
  try {
    assert.deepEqual(writer.encodeView({ ...options, source: null }), { planMatched: false, slot: 0 });
    assertUnknown(gpu);
    assert.equal(gpu.writes.at(-1).buffer, gpu.buffers[0]);
  } finally { writer.finishFrame(gpu.encoder); }
});
