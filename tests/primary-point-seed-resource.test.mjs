import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createLivePointSeedSource, createPrimaryPointSeedResource } from '../rhi/primary-point-seed-resource.mjs';
import { buildPointSeedWriterFixture } from '../tools/point-seed-writer-fixture.mjs';

const fixture = await buildPointSeedWriterFixture();
const packet = () => new Float32Array(fixture.bytes.relief.buffer.slice(0));
const uniforms = () => new Float32Array(fixture.packet.metadata.view.uniforms);
function sceneHarness() {
  const scope = { window: {
    EngineTerrainGpuPacket: { CAPACITY_BYTES: 64, pack() {}, packDisabled: () => new Float32Array(16), createUploadState: () => ({}) },
    EngineWaterGpuPacket: { CAPACITY_BYTES: 128, pack() {}, packDisabled: () => new Float32Array(32) },
  }, Float32Array, GPUBufferUsage: { STORAGE: 128, COPY_DST: 8, COPY_SRC: 4 } };
  vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-scene-buffers.js', import.meta.url), 'utf8'), scope);
  let fail = false;
  const device = { createBuffer: options => ({ ...options, destroy() {} }),
    queue: { writeBuffer() { if (fail) throw Error('injected write'); } } };
  const owner = scope.window.EngineWebGPUSceneBuffers.createWebGPUSceneBuffers(device,
    { maxSpheres: 1, globalRelief: true, pointSeedSourceFactory: createLivePointSeedSource });
  return { owner, fail() { fail = true; } };
}

test('live point source follows actual buffer commit, rollback, frame rebase and retirement', () => {
  const { owner } = sceneHarness();
  assert.equal(owner.getPointSeedSource(), null);
  owner.uploadGlobalRelief(packet());
  const first = owner.getPointSeedSource(), oldBuffer = owner.globalReliefBuffer;
  const tx = owner.prepareGlobalRelief(packet());
  assert.equal(owner.getPointSeedSource().source, first.source);
  tx.commit();
  const second = owner.getPointSeedSource();
  assert.notEqual(second.source, first.source);
  assert.equal(first.source.status().closed, false);
  assert.equal(owner.globalReliefBuffer, tx.buffer);
  tx.rollback();
  assert.equal(owner.getPointSeedSource().source, first.source);
  assert.equal(owner.globalReliefBuffer, oldBuffer);
  tx.dispose();
  assert.equal(second.source.status().closed, true);
  const moved = first.frame.slice(); moved[0] += 32;
  assert.equal(owner.updateGlobalReliefPointFrame(moved), true);
  assert.equal(owner.getPointSeedSource().frame[0], moved[0]);
  const record = first.source.prepareView({ frame: moved, uniforms: uniforms() }); record.close();
  const committed = owner.prepareGlobalRelief(packet()); committed.commit(); committed.dispose();
  assert.equal(first.source.status().closed, true);
  const last = owner.getPointSeedSource().source;
  owner.dispose(); assert.equal(last.status().closed, true);
});

test('failed source upload preserves currently published source', () => {
  const h = sceneHarness(); h.owner.uploadGlobalRelief(packet());
  const first = h.owner.getPointSeedSource().source; h.fail();
  assert.throws(() => h.owner.uploadGlobalRelief(packet()), /injected write/);
  assert.equal(h.owner.getPointSeedSource().source, first);
  assert.equal(first.status().closed, false); h.owner.dispose();
});

async function resourceHarness() {
  const calls = [], textures = [];
  const writer = { beginFrame() {}, finishFrame() {}, async dispose() {}, encodeView(args) {
    calls.push(args); return { planMatched: !!args.source?.packPrepared(args.prepared, args.inputs) };
  } };
  const device = { limits: { maxTextureDimension2D: 8192 }, queue: { onSubmittedWorkDone: () => Promise.resolve() },
    createTexture(spec) { const t = { width: spec.size[0], height: spec.size[1], ...spec, destroyed: 0,
      createView() { return { texture: this }; }, destroy() { this.destroyed++; } }; textures.push(t); return t; },
    createBindGroup: spec => spec };
  const owner = await createPrimaryPointSeedResource(device, { layout: {}, code: 'test', createWriter: async () => writer });
  const source = createLivePointSeedSource(packet());
  const token = {}; owner.setSource(token);
  const encoder = { beginRenderPass() { return { end() {} }; } };
  const args = { encoder, token, pointSource: { source, frame: fixture.frame }, uniforms: uniforms(),
    viewport: { x: 0, y: 0, width: fixture.fixture.width, height: fixture.fixture.height },
    targetWidth: fixture.fixture.width, targetHeight: fixture.fixture.height };
  return { owner, source, encoder, args, calls, textures };
}

test('private mono consumer caches matching plan, requalifies movement, never owns source, disables to UNKNOWN', async () => {
  const h = await resourceHarness();
  h.owner.beginFrame(h.encoder);
  const first = h.owner.encodeView(h.args), record = h.calls[0].prepared;
  assert.equal(first.admitted, true);
  assert.equal(first.planMetrics.preparationCount, 1);
  assert.equal(first.planMetrics.sourceIndexBuilds, 1);
  assert.ok(first.planMetrics.lastPreparationMs >= 0);
  assert.equal(record.plan.maxLeaves, 16);
  h.owner.encodeView(h.args); assert.equal(h.calls[1].prepared, record);
  assert.equal(h.owner.status().preparationCount, 1);
  const moved = uniforms(); moved[7] += 1;
  const result = h.owner.encodeView({ ...h.args, uniforms: moved });
  assert.notEqual(h.calls[2].prepared, record);
  assert.equal(result.planMetrics.preparationCount, 2);
  assert.equal(result.generation, first.generation);
  assert.equal(result.revision, first.revision);
  h.owner.finishFrame(h.encoder);
  assert.equal(h.source.status().activeViews, 1);
  h.owner.setEnabled(false); h.owner.beginFrame(h.encoder);
  assert.equal(h.owner.encodeView(h.args).admitted, false);
  assert.equal(h.calls.at(-1).source, null);
  h.owner.finishFrame(h.encoder);
  assert.equal(h.source.status().activeViews, 0);
  await h.owner.dispose();
  assert.equal(h.textures.length, 1); assert.equal(h.textures[0].destroyed, 1);
  assert.equal(h.source.status().closed, false); h.source.close();
});

test('moving horizon view has bounded preparation and keeps UNKNOWN canonical fallback', async () => {
  const h = await resourceHarness(), u = uniforms(), base = u.slice();
  const pitch = Math.PI / 3;
  for (let k = 0; k < 3; k++) {
    u[72+k] = base[72+k]*Math.cos(pitch)+base[80+k]*Math.sin(pitch);
    u[80+k] = base[80+k]*Math.cos(pitch)-base[72+k]*Math.sin(pitch);
  }
  h.owner.beginFrame(h.encoder);
  const result = h.owner.encodeView({ ...h.args, uniforms: u });
  assert.equal(result.admitted, false);
  assert.equal(result.planMetrics.qualifiedPixels, 0);
  assert.ok(result.planMetrics.inspections <= 21);
  assert.equal(h.calls[0].prepared.plan.maxLeaves, 16);
  h.owner.finishFrame(h.encoder); await h.owner.dispose(); h.source.close();
});

test('stale token and non-mono consumer never admit source', async () => {
  const h = await resourceHarness(); h.owner.beginFrame(h.encoder);
  assert.equal(h.owner.encodeView({ ...h.args, token: {} }).admitted, false);
  assert.equal(h.calls.at(-1).source, null);
  const count = h.calls.length;
  assert.equal(h.owner.encodeView({ ...h.args, viewport: { ...h.args.viewport, x: 1 } }).admitted, false);
  assert.equal(h.calls.length, count);
  assert.throws(() => h.owner.setEnabled(false), /idle/);
  h.owner.finishFrame(h.encoder); await h.owner.dispose(); h.source.close();
});

test('preparation failure writes UNKNOWN, is cached across time/AA, and retries a changed view', async () => {
  const h = await resourceHarness(); let attempts = 0;
  const source = { ...h.source, prepareView(options) {
    attempts++; if (attempts === 1) throw Error('injected optional preparation');
    return h.source.prepareView(options);
  } };
  const args = { ...h.args, pointSource: { ...h.args.pointSource, source } };
  h.owner.beginFrame(h.encoder);
  const first = h.owner.encodeView(args);
  assert.equal(first.admitted, false); assert.equal(first.planMetrics.preparationFailures, 1);
  assert.equal(first.planMetrics.preparationFallback, true);
  assert.equal(h.calls.at(-1).source, null); assert.equal(h.calls.at(-1).prepared, null);
  h.owner.finishFrame(h.encoder);
  for (const phase of [0,1,2,3,4]) {
    const u = args.uniforms.slice(); u[3] += 10; u[107] = phase;
    h.owner.beginFrame(h.encoder);
    assert.equal(h.owner.encodeView({ ...args, uniforms: u }).admitted, false);
    h.owner.finishFrame(h.encoder);
  }
  assert.equal(attempts, 1); assert.equal(h.source.status().activeViews, 0);
  const changed = args.uniforms.slice(); changed[7] += 1;
  h.owner.beginFrame(h.encoder);
  const recovered = h.owner.encodeView({ ...args, uniforms: changed });
  assert.equal(recovered.admitted, true); assert.equal(attempts, 2);
  assert.equal(recovered.planMetrics.preparationFallback, false);
  assert.equal(recovered.planMetrics.preparationCount, 2);
  assert.equal(recovered.planMetrics.sourceIndexBuilds, 1);
  h.owner.finishFrame(h.encoder); await h.owner.dispose(); h.source.close();
});

test('failed replacement retires prior plan and recovers after a frame rebase', async () => {
  const h = await resourceHarness(); let shouldFail = false, attempts = 0;
  const source = { ...h.source, prepareView(options) {
    attempts++; if (shouldFail) throw Error('injected replacement');
    return h.source.prepareView(options);
  } };
  const args = { ...h.args, pointSource: { ...h.args.pointSource, source } };
  h.owner.beginFrame(h.encoder); assert.equal(h.owner.encodeView(args).admitted, true);
  shouldFail = true; const moved = args.uniforms.slice(); moved[7] += 1;
  assert.equal(h.owner.encodeView({ ...args, uniforms: moved }).admitted, false);
  assert.equal(h.source.status().activeViews, 0);
  assert.equal(h.calls.at(-1).prepared, null);
  shouldFail = false;
  const frame = args.pointSource.frame.slice(); frame[0] += 32;
  assert.equal(h.owner.encodeView({ ...args, uniforms: moved, pointSource: { source, frame } }).admitted, true);
  assert.equal(attempts, 3);
  h.owner.finishFrame(h.encoder); await h.owner.dispose(); h.source.close();
});

test('failed malformed phase or non-ray uniform recovers without moving the camera', async () => {
  for (const [word, value] of [[107, 99], [3, NaN]]) {
    const h = await resourceHarness(), bad = h.args.uniforms.slice(); bad[word] = value;
    h.owner.beginFrame(h.encoder);
    assert.equal(h.owner.encodeView({ ...h.args, uniforms: bad }).admitted, false);
    assert.equal(h.owner.encodeView({ ...h.args, uniforms: bad }).admitted, false);
    assert.equal(h.owner.status().preparationCount, 1);
    assert.equal(h.owner.encodeView(h.args).admitted, true);
    assert.equal(h.owner.status().preparationCount, 2);
    h.owner.finishFrame(h.encoder); await h.owner.dispose(); h.source.close();
  }
});

test('a distinct source with identical view retries after a cached preparation failure', async () => {
  const h = await resourceHarness(), replacement = createLivePointSeedSource(packet());
  const failed = { ...h.source, prepareView() { throw Error('source A preparation'); } };
  h.owner.beginFrame(h.encoder);
  assert.equal(h.owner.encodeView({ ...h.args, pointSource: { source: failed, frame: h.args.pointSource.frame } }).admitted, false);
  h.owner.finishFrame(h.encoder); h.owner.beginFrame(h.encoder);
  const result = h.owner.encodeView({ ...h.args, pointSource: { source: replacement, frame: h.args.pointSource.frame } });
  assert.equal(result.admitted, true); assert.equal(result.planMetrics.preparationCount, 2);
  assert.equal(result.planMetrics.preparationFailures, 1); assert.equal(result.planMetrics.preparationFallback, false);
  assert.equal(result.generation, replacement.generation);
  h.owner.finishFrame(h.encoder); await h.owner.dispose(); h.source.close(); replacement.close();
});

test('real writer overwrites the same GPU plan header with UNKNOWN across failed frames', async () => {
  const writes = [], buffers = [], dispatches = [];
  const device = { limits: { maxTextureDimension2D: 8192 },
    createBindGroupLayout: spec => spec, createPipelineLayout: spec => spec,
    createShaderModule: spec => spec, async createComputePipelineAsync() { return {}; },
    createBuffer(spec) { const value = { ...spec, data: new Uint8Array(spec.size), destroyed: 0,
      destroy() { this.destroyed++; } }; buffers.push(value); return value; },
    createBindGroup: spec => spec,
    createTexture(spec) { return { ...spec, width: spec.size[0], height: spec.size[1], createView() { return {}; }, destroy() {} }; },
    queue: { onSubmittedWorkDone: () => Promise.resolve(), writeBuffer(buffer, offset, bytes) {
      buffer.data.set(bytes, offset); writes.push({ buffer, bytes: bytes.slice() });
    } },
  };
  const source = createLivePointSeedSource(packet()); let fail = false, attempts = 0;
  const exposed = { ...source, prepareView(options) { attempts++; if (fail) throw Error('injected'); return source.prepareView(options); } };
  const owner = await createPrimaryPointSeedResource(device, { layout: {}, code: fixture.fixture.code });
  const token = {}; owner.setSource(token);
  const base = { token, pointSource: { source: exposed, frame: fixture.frame }, uniforms: uniforms(),
    uniformBuffer: { size: 496, usage: 64 }, reliefBuffer: { size: fixture.bytes.relief.byteLength, usage: 128 },
    viewport: { x: 0, y: 0, width: fixture.fixture.width, height: fixture.fixture.height },
    targetWidth: fixture.fixture.width, targetHeight: fixture.fixture.height };
  function frame(u) {
    const encoder = { beginComputePass() { return { setPipeline() {}, setBindGroup() {},
      dispatchWorkgroups(...values) { dispatches.push(values); }, end() {} }; } };
    owner.beginFrame(encoder); const result = owner.encodeView({ ...base, encoder, uniforms: u });
    owner.finishFrame(encoder); return result;
  }
  assert.equal(frame(base.uniforms).admitted, true);
  fail = true; const moved = base.uniforms.slice(); moved[7] += 1;
  assert.equal(frame(moved).admitted, false); assert.equal(frame(moved).admitted, false);
  assert.equal(attempts, 2); assert.equal(writes.length, 3); assert.equal(dispatches.length, 3);
  assert.ok(writes[0].bytes.some(value => value !== 0));
  assert.ok(writes.slice(1).every(write => write.buffer === writes[0].buffer
    && write.bytes.length === 80 && write.bytes.every(value => value === 0)));
  assert.ok(writes[0].buffer.data.subarray(0, 80).every(value => value === 0));
  await owner.dispose(); assert.ok(buffers.every(buffer => buffer.destroyed === 1));
  assert.equal(source.status().activeViews, 0); assert.equal(source.status().closed, false); source.close();
});
