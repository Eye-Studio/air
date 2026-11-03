import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { boundPointFrameSegment, boundPointFrameRayBundle } from '../engine/terrain/point-frame-segment.mjs';
import { preparePointSourceBounds } from '../engine/terrain/point-source-bounds.mjs';
import { preparePointViewSource, createPointViewQualifier } from '../engine/terrain/point-view-qualification.mjs';
import { createPointSeedWriterWGSL } from '../shaders/webgpu/point-seed-writer.mjs';
import { createBracketedReliefRefinementWGSL } from '../shaders/webgpu/bracketed-relief-refinement.mjs';
import { createPointViewRootWGSL } from '../shaders/webgpu/point-view-root.mjs';
import { createPrimaryPlanetSeedWGSL } from '../shaders/webgpu/primary-planet-seed.mjs';
import { createPointSeedWriter } from '../rhi/point-seed-writer.mjs';
import { createPrimaryPointSeedResource, createLivePointSeedSource } from '../rhi/primary-point-seed-resource.mjs';

// Reviewed donor identities; resource owner additionally exposes a borrowed
// same-encoder diagnostic target and COPY_SRC usage (no root/math change).
const reviewed = {
  "engine/terrain/point-frame-segment.mjs": "f59747b7a6bf6b8314a79499893b468d89599701e2046f123991b2f7feed0738",
  "engine/terrain/point-source-bounds.mjs": "25c59112daf0744b53b0edba691c48229bf7576fd1b7a1f59f53669c5aa13834",
  "engine/terrain/primary-ray-envelope.mjs": "ef23e08a533b72e2c4e0dd62b3d00186e25218d7236c2f00a4ac22897c9af7bd",
  "engine/terrain/point-view-qualification.mjs": "a3093c1d034fe83a646e2294bf9f45edfc68a392b4866f7b68a6d1e1a47afecd",
  "engine/terrain/point-view-plan-packet.mjs": "31ac951830b9edf2ecddc9d9ff7bf5adb02084aba8d3fef302467bba6e237e6b",
  "shaders/webgpu/bracketed-relief-refinement.mjs": "2f75fce20790ba06861247e724eb7fa8697e2a1d80d0d1cb6deb2ecdb41a0121",
  "shaders/webgpu/point-view-root.mjs": "c8f6a35d6f7d18593258e24aa4dc79347144d7e25affb04f0334f9516c28eb17",
  "shaders/webgpu/point-seed-writer.mjs": "cfb4e6755bd4ff54395cec50852c94d59f621276f4e38432e7b6d5f0912bf56c",
  "shaders/webgpu/primary-planet-seed.mjs": "f2b63680d37caff64956f05e8a89b909565c82fa8f62c71536647ef5501ee362",
  "rhi/point-seed-writer.mjs": "f3d131c06b7fd5bcb69d4f033475fb6ab73f4daedc2cf6634d807bf76be7b063",
  "rhi/primary-point-seed-resource.mjs": "276e771449aa4959cdc95564131ae3157614e0834d5dcbee30e1e95ee4214956"
};

test('eleven modules retain pinned reviewed identities and link against main', async () => {
  for (const [path, sha256] of Object.entries(reviewed)) {
    const url = new URL('../' + path, import.meta.url);
    const source = readFileSync(url, 'utf8').replaceAll('\r\n', '\n');
    assert.equal(createHash('sha256').update(source).digest('hex'), sha256, path);
    await import(url.href);
    for (const match of source.matchAll(/(?:from\s*|import\s*)['"](\.[^'"]+)['"]/g))
      assert.ok(existsSync(new URL(match[1], url)), path + ' -> ' + match[1]);
  }
  await import('../engine/terrain/point-height-field.mjs');
});

// Small flat frame from donor point-view-qualification tests; no captured assets.
function fixture() {
  const frame = new Float32Array(32);
  frame.set([0, 0, 0, 6371000, 1, 0, 0, 65, 0, 1, 0, 65, 0, 0, 1, 4,
    32, 32, 1e5, -1e5, 0, 1, 0, 0, 0, 0, 0, 0, 1, 3855]);
  const samples = new Float32Array(65 * 65), uniforms = new Float32Array(124);
  uniforms[0] = 16; uniforms[1] = 16; uniforms[6] = 1000; uniforms[7] = 10;
  uniforms[58] = -6371000; uniforms[59] = 1000; uniforms[74] = -1;
  uniforms[76] = 1; uniforms[81] = 1; uniforms[89] = 6371000; uniforms[119] = -1;
  const source = preparePointViewSource({ frame, samples, generation: 'inline-flat' });
  return { frame, samples, uniforms, source };
}

test('CPU interval, owned-source, plan-packet and view identity contracts', () => {
  const f = fixture(), origin = { x: 0, y: 0, z: 1000 }, tRange = [0, 1010];
  const scalar = boundPointFrameSegment({ frame: f.frame, origin, direction: { x: 0, y: 0, z: -1 }, tRange });
  assert.deepEqual(scalar, boundPointFrameRayBundle({ frame: f.frame, origin,
    directionBounds: [[0, 0], [0, 0], [-1, -1]], tRange }));
  const index = preparePointSourceBounds(f.samples, 65, 65);
  assert.deepEqual(index.query({ x0: 1, y0: 1, x1: 8, y1: 8 }).height, [0, 0]);
  const record = f.source.prepareView({ frame: f.frame, uniforms: f.uniforms,
    plannerOptions: { maxLeaves: 16, coveragePhases: [0, 1, 2, 3, 4] } });
  assert.equal(record.plan.qualifiedPixels, 256);
  assert.ok(record.plan.inspections <= 21);
  const inputs = { generation: f.source.generation, frame: f.frame, uniforms: f.uniforms };
  const packet = f.source.packPrepared(record, inputs);
  assert.equal(new DataView(packet.data.buffer).getUint32(0, true), 0x50565731);
  packet.data.fill(0);
  assert.equal(new DataView(f.source.packPrepared(record, inputs).data.buffer).getUint32(0, true), 0x50565731);
  for (const phase of [0, 1, 2, 3, 4]) {
    const uniforms = f.uniforms.slice(); uniforms[107] = phase; uniforms[3] = 99;
    assert.equal(f.source.matchesPrepared(record, { ...inputs, uniforms }), true);
  }
  const moved = f.uniforms.slice(); moved[7] += 1;
  assert.equal(f.source.packPrepared(record, { ...inputs, uniforms: moved }), null);
  f.samples.fill(9999); f.frame[0] = 50;
  assert.equal(f.source.status().indexBuilds, 1);
  assert.equal(f.source.matchesPrepared(record, inputs), false);
  record.close(); assert.equal(f.source.status().activeViews, 0);
  f.source.close(); assert.throws(() => f.source.prepareView(), /closed/);
});

test('constructor guards reject unsupported source, budgets and shader contracts', async () => {
  const f = fixture();
  for (const options of [{ version: 4 }, { generation: '' }, { maxBytes: 1 },
    { maxActiveViews: 0 }, { samples: new Float32Array(3) }])
    assert.throws(() => preparePointViewSource({ ...f, generation: 'guard', ...options }));
  assert.throws(() => createPointViewQualifier({ ...f, version: 4 }), /pure v3/);
  assert.throws(() => preparePointSourceBounds(new Float32Array(9).fill(NaN), 3, 3), /finite/);
  assert.throws(() => createPointSeedWriterWGSL(), /canonical/);
  assert.throws(() => createBracketedReliefRefinementWGSL({ maxBracketMeters: 129 }), /width budget/);
  assert.throws(() => createPointViewRootWGSL({ sourceHeights: 1 }), /capability/);
  assert.throws(() => createPrimaryPlanetSeedWGSL(''), /capability/);
  await assert.rejects(createPointSeedWriter({}, { code: '' }), /contract/);
  await assert.rejects(createPointSeedWriter({}, { code: 'test', maxViews: 9 }), /contract/);
  await assert.rejects(createPointSeedWriter({}, { code: 'test', signal: { aborted: true } }), /aborted/);
  await assert.rejects(createPrimaryPointSeedResource({}), /sampled layout/);
  await assert.rejects(createPrimaryPointSeedResource({}, { layout: {}, now: null }), /clock/);
  assert.equal(createLivePointSeedSource(new Float32Array([4])), null);
  f.source.close();
});

const { ray } = await loadRayTransport('direct');
const writerCode = createPointSeedWriterWGSL({
  pointFieldWGSL: ray.createPointHeightFieldWGSL('globalRelief'),
  globalReliefWGSL: ray.createGlobalReliefWGSL(),
  cameraWGSL: ray.createRayProGBufferCommonWGSL(),
  coverageWGSL: ray.createCoverageSamplePatternWGSL(),
});
test('main canonical sources generate the small standalone writer without a parent march', () => {
  assert.ok(Buffer.byteLength(writerCode) > 10000 && Buffer.byteLength(writerCode) < 12000,
    'writer bytes: ' + Buffer.byteLength(writerCode));
  assert.match(writerCode, /sampleA.y != 1.0/);
  assert.match(writerCode, /sample.y!=1.0/);
  assert.match(writerCode, /cellIndex=cellIndex\*2u/);
  assert.doesNotMatch(writerCode, /fn intersectGlobalReliefDistance|fn globalReliefField|globalReliefCoarseHeight/);
});
test('optional CPU Naga validates the unchanged generated writer',
  { skip: !process.env.AIR_WGSL_VALIDATOR }, () => {
    const result = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], {
      input: writerCode, encoding: 'utf8', windowsHide: true, timeout: 30000,
    });
    assert.equal(result.status, 0, String(result.error ?? '') + result.stdout + result.stderr);
  });

function mockDevice() {
  const writes = [], buffers = [], textures = [], dispatches = [];
  const device = {
    limits: { maxTextureDimension2D: 8192 },
    createBindGroupLayout: x => x, createPipelineLayout: x => x, createShaderModule: x => x,
    async createComputePipelineAsync() { return {}; },
    createBindGroup: x => x,
    createBuffer(spec) {
      const buffer = { ...spec, destroyed: 0, destroy() { this.destroyed++; } };
      buffers.push(buffer); return buffer;
    },
    createTexture(spec) {
      const texture = { ...spec, width: spec.size[0], height: spec.size[1], destroyed: 0,
        createView() { return {}; }, destroy() { this.destroyed++; } };
      textures.push(texture); return texture;
    },
    queue: { onSubmittedWorkDone: async () => {},
      writeBuffer(buffer, offset, data) { writes.push({ buffer, offset, bytes: data.slice() }); } },
  };
  const encoder = { beginComputePass() { return { setPipeline() {}, setBindGroup() {},
    dispatchWorkgroups(...values) { dispatches.push(values); }, end() {} }; } };
  return { device, encoder, writes, buffers, textures, dispatches };
}

test('actual owner/writer clear stale plans, cache failures across frames, and retry source/view repairs', async () => {
  const f = fixture(), h = mockDevice();
  let fail = false, attempts = 0;
  const exposed = { ...f.source, prepareView(options) {
    attempts++; if (fail) throw Error('optional preparation');
    return f.source.prepareView(options);
  } };
  const owner = await createPrimaryPointSeedResource(h.device, { layout: {}, code: writerCode });
  const token = {}; owner.setSource(token);
  const base = { encoder: h.encoder, token, pointSource: { source: exposed, frame: f.frame },
    uniforms: f.uniforms, uniformBuffer: { size: 496, usage: 64 },
    reliefBuffer: { size: 20000, usage: 128 }, targetWidth: 16, targetHeight: 16,
    viewport: { x: 0, y: 0, width: 16, height: 16 } };
  function render(options = {}) {
    owner.beginFrame(h.encoder);
    try { return owner.encodeView({ ...base, ...options }); }
    finally { owner.finishFrame(h.encoder); }
  }
  assert.equal(render().admitted, true);
  assert.equal(render().planMetrics.preparationCount, 1);
  fail = true;
  const moved = f.uniforms.slice(); moved[7] += 1;
  assert.equal(render({ uniforms: moved }).planMetrics.preparationFallback, true);
  assert.equal(f.source.status().activeViews, 0);
  for (const phase of [0, 1, 2, 3, 4]) {
    const uniforms = moved.slice(); uniforms[107] = phase; uniforms[3] = phase + 10;
    assert.equal(render({ uniforms }).admitted, false);
  }
  assert.equal(attempts, 2);
  assert.ok(h.writes[0].bytes.some(v => v !== 0));
  assert.ok(h.writes.slice(2).every(w => w.buffer === h.writes[0].buffer
    && w.bytes.length === 80 && w.bytes.every(v => v === 0)));
  fail = false;
  assert.equal(render({ uniforms: moved, pointSource: { source: f.source, frame: f.frame } }).admitted, true);
  assert.equal(owner.status().preparationFailures, 1);
  assert.equal(owner.status().preparationFallback, false);
  for (const [word, value] of [[107, 99], [3, NaN]]) {
    // Exercise failed preparation, not reuse of an already successful ray plan.
    base.token = {}; owner.setSource(base.token);
    const bad = moved.slice(); bad[word] = value;
    const before = owner.status().preparationCount;
    assert.equal(render({ uniforms: bad }).admitted, false);
    assert.equal(render({ uniforms: bad }).admitted, false);
    assert.equal(owner.status().preparationCount, before + 1);
    assert.equal(render({ uniforms: moved }).admitted, true);
  }
  fail = true;
  const changed = moved.slice(); changed[7] += 1;
  assert.equal(render({ uniforms: changed }).admitted, false);
  fail = false;
  const frame = f.frame.slice(); frame[0] += 1;
  assert.equal(render({ uniforms: changed, pointSource: { source: exposed, frame } }).admitted, true);
  assert.equal(render({ token: {} }).admitted, false);
  assert.equal(h.dispatches.length, h.writes.length);
  await owner.dispose();
  assert.ok(h.buffers.every(b => b.destroyed === 1));
  assert.ok(h.textures.every(t => t.destroyed === 1));
  assert.equal(f.source.status().activeViews, 0);
  assert.equal(f.source.status().closed, false);
  f.source.close();
});
