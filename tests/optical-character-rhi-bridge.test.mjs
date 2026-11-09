import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createWebGPUOpticalCharacterInputs } from '../rhi/webgpu-optical-character-inputs.mjs';
import { createCharacterPreviousGeometry } from '../engine/character/previous-geometry.mjs';

globalThis.GPUBufferUsage = { STORAGE: 1, UNIFORM: 2, COPY_DST: 4 };
const source = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
const methods = source.slice(source.indexOf('      prepareOpticalCharacterInputs('), source.indexOf('      dispose() {', source.indexOf('      prepareOpticalCharacterInputs(')));
const abort = source.slice(source.indexOf('    function abortOpticalCharacterInputs()'), source.indexOf('    let rigidPass='));
const submitBegin = source.indexOf('        try { device.queue.submit([encoder.finish()]);');
const submitEnd = source.indexOf('        if (dofHistory?.frameOpen) dofHistory.afterSubmit();', submitBegin);
assert.ok(methods.length > 100 && abort.length > 100 && submitBegin > 0 && submitEnd > submitBegin);
const pose = () => {
  const packet = createCharacterPreviousGeometry({ vertexCount: 3, indices: new Uint32Array([0, 1, 2]) });
  packet.update({ positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), poseGeneration: 0 });
  return { generation: 1, previousGeneration: 0, previousValid: false, previousGeometry: packet };
};
function fixture() {
  const events = [], fences = []; let creates = 0, fail = false, lose;
  const device = { lost: new Promise(resolve => { lose = resolve; }), limits: { maxStorageBufferBindingSize: 4 * 1024 ** 2, maxBufferSize: 4 * 1024 ** 2 },
    createBuffer(d) { events.push('allocate'); return { ...d, destroy() { events.push('destroy'); } }; },
    queue: { writeBuffer() { events.push('write'); }, onSubmittedWorkDone() { events.push('fence'); return new Promise(resolve => fences.push(resolve)); },
      submit() { events.push('submit'); if (fail) throw Error('submission rejected'); } } };
  const context = { device, targets: {}, exposureMeter: null, characterPass: null, dofOwner: null, dofHistory: null,
    localFogPass: null,
    staticSunPass:null,staticSunPreparation:null,staticSunSnapshot:null,grassPass:null,grassCover:null,
    opticalViewTicket: null, frameSubmitted: false, abortOpticalView() {},proPipelines:{},
    abortTransmissionSample() {}, console: { error: (...args) => events.push(args[0]) },
    window: { EngineOpticalCharacterInputs: { create(options) { creates++; return createWebGPUOpticalCharacterInputs(options); } } } };
  const api = vm.runInNewContext(`(() => {
    let disposed = false, encoder = null, frame = null, opticalCharacterInputs = null, opticalCharacterTicket = null;
    ${abort}
    return { ${methods}
      begin(skip = false) { frame = { skipSceneRender: skip }; encoder = { finish() { return {}; } }; },
      submit() { ${source.slice(submitBegin, submitEnd)} encoder = null; frame = null; },
      async shutdown() { abortOpticalCharacterInputs(); encoder = null; await opticalCharacterInputs?.dispose(); }
    };
  })()`, context);
  return { api, events, creates: () => creates, fail() { fail = true; },
    async lose() { lose({ reason: 'destroyed' }); await new Promise(resolve => setImmediate(resolve)); },
    async settle() { await new Promise(resolve => setImmediate(resolve)); fences.splice(0).forEach(resolve => resolve()); await new Promise(resolve => setImmediate(resolve)); } };
}

test('ordinary RHI Off creates no GPU owner and prepare/stage enforce real scene-frame boundaries', async () => {
  const f = fixture(); assert.equal(await f.api.prepareOpticalCharacterInputs(), false);
  assert.equal(f.creates(), 0); assert.equal(f.api.getOpticalCharacterInputStatus(), null);
  assert.throws(() => f.api.stageOpticalCharacterSnapshot(pose()), /active scene frame/);
  f.api.begin(); assert.throws(() => f.api.prepareOpticalCharacterInputs({ enabled: true }), /outside/);
  assert.equal(f.creates(), 0); await f.api.shutdown();
});

test('production RHI stages explicit policy and retires its private ticket only after actual queue submission', async () => {
  const f = fixture(); await f.api.prepareOpticalCharacterInputs({ enabled: true });
  assert.deepEqual(f.events, []); f.api.begin();
  const inputs = f.api.stageOpticalCharacterSnapshot(pose(), { staticWorld: true, spheres: true });
  assert.equal(typeof inputs.previousGeometryBuffer.destroy, 'function');
  assert.equal(inputs.afterSubmit, undefined); assert.equal(inputs.discard, undefined);
  assert.equal(f.api.getOpticalCharacterInputStatus().pending, true);
  assert.throws(() => f.api.stageOpticalCharacterSnapshot(pose()), /one prepared/);
  f.api.submit(); assert.equal(f.api.getOpticalCharacterInputStatus().pending, false);
  await f.settle(); assert.ok(f.events.indexOf('submit') < f.events.indexOf('fence'));
  const off = f.api.prepareOpticalCharacterInputs({ enabled: false }); await f.settle(); await off;
  assert.equal(f.api.getOpticalCharacterInputStatus().bytes, 0);
  const closed = f.api.shutdown(); await f.settle(); await closed;
});

test('failed submission discards staged GPU inputs, and skipped frames never stage them', async () => {
  const f = fixture(); await f.api.prepareOpticalCharacterInputs({ enabled: true });
  f.api.begin(true); assert.throws(() => f.api.stageOpticalCharacterSnapshot(pose()), /active scene frame/);
  const firstClosed = f.api.shutdown(); await f.settle(); await firstClosed;
  const g = fixture(); await g.api.prepareOpticalCharacterInputs({ enabled: true }); g.api.begin();
  g.api.stageOpticalCharacterSnapshot(pose()); g.fail(); assert.throws(() => g.api.submit(), /submission rejected/);
  assert.equal(g.api.getOpticalCharacterInputStatus().pending, false);
  assert.equal(g.api.getOpticalCharacterInputStatus().lastSubmittedGeneration, 0);
  const closed = g.api.shutdown(); await g.settle(); await closed;
});

test('device loss invalidates a pending input ticket without preventing the RHI cleanup path', async () => {
  const f = fixture(); await f.api.prepareOpticalCharacterInputs({ enabled: true }); f.api.begin();
  f.api.stageOpticalCharacterSnapshot(pose()); await f.lose();
  assert.equal(f.api.getOpticalCharacterInputStatus().lost, true);
  await f.api.shutdown(); assert.equal(f.api.getOpticalCharacterInputStatus().bytes, 0);
  assert.equal(f.api.getOpticalCharacterInputStatus().closed, true);
});
