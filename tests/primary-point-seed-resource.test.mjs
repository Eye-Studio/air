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
