import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { prepareScreenSceneCandidate } from './helpers/screen-scene-candidate.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const stageFiles = {
  specularPrepare: 'specular-prepare.wgsl', specularExpand: 'specular-expand.wgsl',
  specularLighting: 'specular-lighting.wgsl', specularSolarLighting: 'specular-solar-lighting.wgsl',
  specularCompose: 'specular-compose.wgsl',
};

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

async function setup(t, options = {}) {
  const globals = new Map();
  const replace = (key, value) => {
    globals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  };
  let runner;
  const gates = [];
  t.after(async () => {
    for (const gate of gates) gate.resolve();
    try { await runner?.dispose(); }
    finally {
      for (const [key, descriptor] of globals) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete globalThis[key];
      }
    }
  });
  const gate = () => { const value = deferred(); gates.push(value); return value; };
  const calls = { dispatch: 0, passEnd: 0, copies: 0, queueWaits: 0, scopes: 0 };
  const textures = [], buffers = [], reports = [], failures = [];
  const mapStarted = deferred();
  const fault = where => { if (options.failAt === where) throw Error(`injected ${where}`); };
  const layouts = [{ original: 0 }, { original: 1 }];
  const sources = new Map(), bank = {};
  const originalCode = 'original Expand research source';
  for (const id of Object.keys(stageFiles)) {
    const pipeline = { getBindGroupLayout: n => layouts[n] };
    bank[id] = pipeline;
    sources.set(pipeline, { code: id === 'specularExpand' ? originalCode : `original ${id}` });
  }
  const candidateCode = 'candidate Expand research source', diagnosticCode = 'diagnostic source';
  const fixture = {
    originalStages: Object.fromEntries(Object.entries(stageFiles).map(([id, file]) => [file, hash(sources.get(bank[id]).code)])),
    productionPair: [
      { name: 'original', code: originalCode, sha256: hash(originalCode) },
      { name: 'candidate', code: candidateCode, sha256: hash(candidateCode) },
    ],
    diagnostic: { code: diagnosticCode, sha256: hash(diagnosticCode) },
  };
  replace('crypto', webcrypto);
  const functionRange = () => { throw Error('Injected variant should not parse WGSL'); };
  replace('window', { EngineWgslModuleSelector: { functionRange } });
  replace('fetch', async url => {
    assert.equal(url, '/tests/screen-reflection-fixture.json');
    return { json: async () => fixture };
  });
  const device = {
    pushErrorScope() { calls.scopes++; },
    popErrorScope() { calls.scopes--; return Promise.resolve(null); },
    createShaderModule() { return { getCompilationInfo: async () => ({ messages: [] }) }; },
    createBindGroupLayout: descriptor => ({ descriptor }),
    createPipelineLayout(descriptor) {
      assert.equal(descriptor.bindGroupLayouts[0], layouts[0]);
      assert.equal(descriptor.bindGroupLayouts[1], layouts[1]);
      return descriptor;
    },
    createComputePipelineAsync: async () => ({ diagnostic: true }),
    createTexture(descriptor) {
      fault('texture');
      const texture = { descriptor, destroyed: 0, createView: () => ({ texture }),
        destroy() { this.destroyed++; } };
      textures.push(texture);
      return texture;
    },
    createBuffer(descriptor) {
      fault('buffer');
      const buffer = {
        data: new ArrayBuffer(descriptor.size), destroyed: 0, unmapped: 0,
        async mapAsync() {
          mapStarted.resolve();
          if (options.mapGate) await options.mapGate.promise;
          if (options.mapError) throw options.mapError;
        },
        getMappedRange() { return this.data; },
        unmap() { this.unmapped++; }, destroy() { this.destroyed++; },
      };
      buffers.push(buffer);
      return buffer;
    },
    createBindGroup(descriptor) { fault('bindGroup'); return descriptor; },
    queue: {
      writeTexture(_target, data) {
        fault('writeTexture');
        assert.ok(Array.from(data).every(Number.isNaN));
      },
      writeBuffer(buffer, offset, data) {
        fault('writeBuffer');
        new Uint8Array(buffer.data).set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), offset);
      },
      async onSubmittedWorkDone() { calls.queueWaits++; },
    },
  };
  const encoder = {
    beginComputePass() {
      fault('beginPass');
      return {
        setPipeline() { fault('setPipeline'); }, setBindGroup() {},
        dispatchWorkgroups() { fault('dispatch'); calls.dispatch++; },
        end() { calls.passEnd++; },
      };
    },
    copyTextureToBuffer(_source, destination) {
      fault('copy'); calls.copies++;
      if (!options.omitCopy) new Float32Array(destination.buffer.data).set(options.pixel ?? [1, 3, 3, 0.1]);
    },
  };
  let comparison = 0, requested = false, mode = 'full', failed = false, variantOptions;
  const variant = {
    getStatus: () => ({ ready: !failed, mode, sourceFrames: { comparison } }),
    requestCompare(kind = 'candidate') { if (!failed) requested = kind; },
    setMode(value) { if (failed) return false; mode = value; comparison = 0; return true; },
    fail(error) { failures.push(String(error?.message ?? error)); failed = true; mode = 'full'; },
    afterSubmit() { return options.variantGate?.promise ?? Promise.resolve(); },
    async dispose() {},
  };
  const state = { device, sources, abort: new AbortController(),
    tap: { lastWorldArgs: [null, { pipelines: bank }], owner: { state: { targetWidth: 1, targetHeight: 1 } } } };
  runner = await prepareScreenSceneCandidate(state, report => reports.push(report), {
    createVariant: async value => { variantOptions = value; return variant; },
  });
  const args = [encoder, { pipelines: bank }, { scene: true }, { specular: { effects: true } }, {}];
  return {
    runner, calls, textures, buffers, reports, failures, variant, gate, mapStarted,
    get variantOptions() { return variantOptions; },
    emit(value) { variantOptions.onStatus(value); },
    forceCount(value) { comparison = value; },
    frame(overrides = {}) {
      if (requested && !overrides.outputOnly) { comparison++; requested = false; }
      runner.afterWorld([...args.slice(0, 4), overrides]);
    },
    async compare() { runner.requestCompare('candidate'); this.frame(); await runner.afterSubmit(); },
  };
}

function released(h) {
  for (const resource of [...h.textures, ...h.buffers]) assert.equal(resource.destroyed, 1);
}

test('injected variant receives explicit transform and quality callback; ordinary frames have no diagnostics', async t => {
  const h = await setup(t);
  assert.equal(h.variantOptions.transform('original Expand research source'), 'candidate Expand research source');
  assert.equal(h.variantOptions.transform('unchanged stage'), 'unchanged stage');
  assert.equal(typeof h.variantOptions.analyzeField, 'function');
  h.frame(); h.frame();
  assert.equal(h.runner.setMode('candidate'), true);
  h.frame();
  await h.runner.afterSubmit();
  assert.equal(h.calls.dispatch, 0);
  assert.equal(h.textures.length, 0);
  assert.equal(h.buffers.length, 0);
  assert.equal(h.calls.scopes, 0);
});

test('mode reset has no ordinary diagnostic and permits an immediate comparison', async t => {
  const h = await setup(t);
  await h.compare();
  assert.equal(h.calls.dispatch, 1);
  assert.equal(h.runner.setMode('candidate'), true);
  h.frame();
  assert.equal(h.calls.dispatch, 1);
  await h.compare();
  assert.equal(h.calls.dispatch, 2);
  assert.equal(h.runner.getStatus().geometry.comparison, 1);
  assert.equal(h.runner.setMode('full'), true);
  // No intervening ordinary frame to synchronize the reset counter.
  await h.compare();
  assert.equal(h.calls.dispatch, 3);
  assert.equal(h.runner.getStatus().diagnosticFrames, 3);
  released(h);
});

test('equal/decreased counters and output-only calls cannot trigger a diagnostic', async t => {
  const h = await setup(t);
  h.forceCount(2); h.frame(); await h.runner.afterSubmit();
  assert.equal(h.calls.dispatch, 1);
  h.frame();
  h.forceCount(1); h.frame();
  h.forceCount(2); h.frame({ outputOnly: true });
  assert.equal(h.calls.dispatch, 1);
  h.frame(); await h.runner.afterSubmit();
  assert.equal(h.calls.dispatch, 2);
});

test('geometry numeric failures latch the variant and remain visible after later publication', async t => {
  for (const pixel of [[3, 3, 3, 0], [1, 3, 3, 1.01], [NaN, 3, 3, 0]]) {
    await t.test(`reject ${String(pixel)}`, async t => {
      const h = await setup(t, { pixel });
      await h.compare();
      assert.equal(h.runner.getStatus().geometry.pass, false);
      assert.match(h.runner.getStatus().geometryFailure, /geometry gate failed/);
      assert.equal(h.runner.setMode('candidate'), false);
      assert.equal(h.failures.length, 1);
      h.emit({ comparison: true, pass: true });
      h.emit({ ready: true });
      assert.equal(h.reports.at(-1).disabled, true);
      assert.match(h.reports.at(-1).error, /geometry gate failed/);
      released(h);
    });
  }
});

test('omitted diagnostic copy is detected by independently poisoned readback', async t => {
  const h = await setup(t, { omitCopy: true });
  await h.compare();
  assert.equal(h.runner.getStatus().geometry.counts.invalid, 1);
  assert.equal(h.runner.getStatus().source.ready, false);
  released(h);
});

test('partial allocation and synchronous encoding failures release ownership and latch failure', async t => {
  for (const failAt of ['texture', 'buffer', 'writeTexture', 'writeBuffer', 'bindGroup', 'beginPass', 'setPipeline', 'dispatch', 'copy']) {
    await t.test(failAt, async t => {
      const h = await setup(t, { failAt });
      h.runner.requestCompare();
      assert.throws(() => h.frame(), new RegExp(`injected ${failAt}`));
      assert.equal(h.runner.getStatus().source.ready, false);
      assert.equal(h.runner.setMode('candidate'), false);
      assert.match(h.runner.getStatus().geometryFailure, new RegExp(failAt));
      if (['setPipeline', 'dispatch', 'copy'].includes(failAt)) assert.equal(h.calls.passEnd, 1);
      released(h);
      await h.runner.afterSubmit();
      await h.runner.dispose();
      released(h);
    });
  }
});

test('map rejection latches failure, releases resources, and stays sticky', async t => {
  const h = await setup(t, { mapError: Error('injected map rejection') });
  h.runner.requestCompare(); h.frame();
  await assert.rejects(h.runner.afterSubmit(), /injected map rejection/);
  assert.equal(h.runner.getStatus().source.ready, false);
  assert.match(h.runner.getStatus().geometryFailure, /injected map rejection/);
  h.emit({ ready: true });
  assert.equal(h.reports.at(-1).disabled, true);
  assert.equal(h.runner.setMode('candidate'), false);
  released(h);
});

test('variant rejection cannot retire the flight while a geometry map is pending', async t => {
  const mapGate = deferred(), variantGate = deferred();
  t.after(() => { mapGate.resolve(); variantGate.resolve(); });
  const h = await setup(t, { mapGate, variantGate });
  h.runner.requestCompare(); h.frame();
  let submitted = false, disposed = false;
  const submission = h.runner.afterSubmit();
  const rejected = assert.rejects(submission, /variant read failed/);
  submission.then(() => { submitted = true; }, () => { submitted = true; });
  await h.mapStarted.promise;
  variantGate.reject(Error('variant read failed'));
  // Drain promise reactions without clocks, sleeps, or real GPU work.
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  const disposal = h.runner.dispose().then(() => { disposed = true; });
  await Promise.resolve(); await Promise.resolve();
  assert.equal(submitted, false);
  assert.equal(disposed, false);
  assert.equal(h.buffers[0].destroyed, 0);
  mapGate.resolve();
  await rejected; await disposal;
  assert.equal(disposed, true);
  released(h);
});

test('geometry rejection cannot retire the flight while the variant child is pending', async t => {
  const variantGate = deferred();
  t.after(() => variantGate.resolve());
  const h = await setup(t, { variantGate, mapError: Error('geometry map failed') });
  h.runner.requestCompare(); h.frame();
  const submission = h.runner.afterSubmit();
  const rejected = assert.rejects(submission, /geometry map failed/);
  await h.mapStarted.promise;
  let disposed = false;
  const disposal = h.runner.dispose().then(() => { disposed = true; });
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  assert.equal(disposed, false);
  variantGate.resolve();
  await rejected; await disposal;
  released(h);
});

test('dispose releases queued captures without readback and disables later diagnostics', async t => {
  const h = await setup(t);
  h.runner.requestCompare(); h.frame();
  assert.equal(h.buffers[0].destroyed, 0);
  await h.runner.dispose();
  released(h);
  const dispatches = h.calls.dispatch;
  h.forceCount(2); h.frame();
  assert.equal(h.calls.dispatch, dispatches);
});
