import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createPointSeedWriter } from '../rhi/point-seed-writer.mjs';
import { buildPointSeedWriterFixture, analyzePointSeedWriter } from '../tools/point-seed-writer-fixture.mjs';
const gate = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
function mock({ pendingPipeline = false, failBuffer = -1, fenceThrow = false } = {}) {
  const buffers = [], writes = [], passes = [], pipeline = gate(), fence = gate();
  const device = {
    limits: { maxTextureDimension2D: 8192, maxStorageBufferBindingSize: 128 * 1024 * 1024 },
    createBindGroupLayout: x => x, createPipelineLayout: x => x, createShaderModule: x => x,
    createComputePipelineAsync: () => pendingPipeline ? pipeline.promise : Promise.resolve({ pipeline: true }),
    createBuffer(spec) { if (buffers.length === failBuffer) throw Error('allocation failed'); const b = { ...spec, bytes: new Uint8Array(spec.size), destroyed: 0, destroy() { this.destroyed++; } }; buffers.push(b); return b; },
    createBindGroup: x => x,
    queue: { writeBuffer(buffer, offset, data) { buffer.bytes.set(data, offset); writes.push({ buffer, bytes: Uint8Array.from(data) }); },
      onSubmittedWorkDone() { if (fenceThrow) throw Error('lost queue'); return fence.promise; } },
  };
  const encoder = { beginComputePass() { const p = { groups: [], setPipeline() {}, setBindGroup(i, group) { this.groups[i] = group; },
    dispatchWorkgroups(...args) { this.dispatch = args; }, end() { this.ended = true; } }; passes.push(p); return p; } };
  let matched = true;
  const source = { packPrepared: () => matched ? { data: new Uint8Array(80).fill(1), width: 17, height: 9 } : null };
  const target = { width: 17, height: 9, format: 'rgba32float', usage: 8, borrowed: true, createView() { return { target: this }; } };
  const inputs = { encoder, source, target, width: 17, height: 9, uniformBuffer: { size: 496, usage: 64 }, reliefBuffer: { size: 128, usage: 128 } };
  return { device, buffers, writes, passes, encoder, inputs, pipeline, fence, mismatch() { matched = false; } };
}
test('writer has bounded distinct slots, current-source fallback clears old header, and borrowed resources stay borrowed', async () => {
  const f = mock(), writer = await createPointSeedWriter(f.device, { code: 'test', maxViews: 2 });
  writer.beginFrame(f.encoder);
  assert.deepEqual(writer.encodeView(f.inputs), { planMatched: true, slot: 0 }); writer.encodeView(f.inputs);
  assert.notEqual(f.writes[0].buffer, f.writes[1].buffer);
  assert.deepEqual(f.passes[0].dispatch, [3, 2]); assert.ok(f.passes.every(p => p.ended));
  assert.throws(() => writer.encodeView(f.inputs), /view budget/);
  assert.throws(() => writer.dispose(), /idle/); writer.finishFrame(f.encoder);
  f.mismatch(); writer.beginFrame(f.encoder);
  assert.equal(writer.encodeView(f.inputs).planMatched, false);
  assert.ok(f.writes[2].bytes.every(v => v === 0)); assert.equal(f.writes[2].bytes.length, 80);
  writer.finishFrame(f.encoder);
  const disposal = writer.dispose(); assert.equal(writer.dispose(), disposal);
  await Promise.resolve(); assert.ok(f.buffers.every(b => b.destroyed === 0));
  f.fence.resolve(); await disposal; assert.ok(f.buffers.every(b => b.destroyed === 1));
  assert.throws(() => writer.beginFrame(f.encoder), /closed/);
});
test('invalid resources and encoder never record passes or write plans', async () => {
  const f = mock(), writer = await createPointSeedWriter(f.device, { code: 'test' });
  assert.throws(() => writer.encodeView(f.inputs), /encoder/); writer.beginFrame(f.encoder);
  assert.throws(() => writer.encodeView({ ...f.inputs, encoder: {} }), /encoder/);
  assert.throws(() => writer.encodeView({ ...f.inputs, target: { ...f.inputs.target, usage: 4 } }), /storage target/);
  assert.throws(() => writer.encodeView({ ...f.inputs, uniformBuffer: { size: 192, usage: 64 } }), /source buffers/);
  assert.throws(() => writer.encodeView({ ...f.inputs, reliefBuffer: null }), /source buffers/);
  assert.equal(f.writes.length, 0); assert.equal(f.passes.length, 0); writer.finishFrame(f.encoder);
  const done = writer.dispose(); f.fence.resolve(); await done;
});
test('initialization abort/allocation failure and synchronous queue loss retire safely', async () => {
  const f = mock({ pendingPipeline: true }), signal = { aborted: false };
  const job = createPointSeedWriter(f.device, { code: 'test', signal }); signal.aborted = true; f.pipeline.resolve({});
  await assert.rejects(job, /aborted/); assert.equal(f.buffers.length, 0);
  const broken = mock({ failBuffer: 1 }); await assert.rejects(createPointSeedWriter(broken.device, { code: 'test' }), /allocation/);
  assert.equal(broken.buffers[0].destroyed, 1);
  const lost = mock({ fenceThrow: true }), owner = await createPointSeedWriter(lost.device, { code: 'test' });
  await owner.dispose(); assert.ok(lost.buffers.every(b => b.destroyed === 1));
  await assert.rejects(createPointSeedWriter(lost.device, { code: 'a'.repeat(65537) }), /contract/);
});
test('small shader has explicit sample validity, constant-time lookup, and no parent/global march', async () => {
  const { fixture } = await buildPointSeedWriterFixture();
  assert.ok(Buffer.byteLength(fixture.code) < 16384);
  assert.match(fixture.code, /sampleA.y != 1.0/); assert.match(fixture.code, /sample.y!=1.0/);
  assert.doesNotMatch(fixture.code, /fn intersectGlobalReliefDistance|fn globalReliefField|globalReliefCoarseHeight/);
  assert.match(fixture.code, /cellIndex=cellIndex\*2u/);
});
for (const mode of ['valid', 'unknown-plan', 'wrong-source', 'outside-point', 'partial']) test(`actual rgba32float ${mode} evidence remains reproducible`, async () => {
  const built = await buildPointSeedWriterFixture({ mode });
  const path = '../docs/evidence/point-seed-writer-live-2026-11-03/' + mode + '/';
  assert.deepEqual(JSON.parse(await readFile(new URL(path + 'fixture.json', import.meta.url), 'utf8')), built.fixture);
  const report = JSON.parse(await readFile(new URL(path + 'report.json', import.meta.url), 'utf8'));
  const result = analyzePointSeedWriter(report, built); assert.equal(result.ok, true);
  assert.equal(result.invalid, 0);
  if (mode === 'valid') { assert.equal(result.positive, 440492); assert.ok(result.maximumSampleDepthErrorMeters < .001); }
  else if (mode === 'partial') { assert.equal(result.positive, 330172); assert.equal(result.unknown, 110320); }
  else assert.equal(result.unknown, 440492);
  assert.equal(analyzePointSeedWriter({ ...report, invalid: report.invalid + 1, positive: report.positive > 0 ? report.positive - 1 : 0,
    unknown: report.positive > 0 ? report.unknown : report.unknown - 1 }, built).ok, false);
});
test('actual texture-writer source passes Naga without shader surgery', { skip: !process.env.AIR_WGSL_VALIDATOR || !existsSync(process.env.AIR_WGSL_VALIDATOR) }, async () => {
  const { fixture } = await buildPointSeedWriterFixture();
  const r = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], { input: fixture.code, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stdout || r.stderr);
});
