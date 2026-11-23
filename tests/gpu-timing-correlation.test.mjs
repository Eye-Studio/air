import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../env/browser/presenter.js', import.meta.url), 'utf8');
const rhiSource = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');

function load(search = '') {
  const window = {};
  const document = {
    visibilityState: 'visible',
    hasFocus: () => true,
    body: { appendChild() {} },
    createElement() {
      return { style: {}, textContent: '', setAttribute() {}, remove() {}, addEventListener() {} };
    },
  };
  vm.runInNewContext(source, {
    window,
    document,
    performance: { now: () => 1000 },
    URLSearchParams,
    location: { search },
  });
  return window.EngineFramePerf;
}

function loadActualSceneDrawWitness() {
  const start = rhiSource.indexOf('function resolveActualSceneDrawWitness');
  const end = rhiSource.indexOf('function resolveAtmosphereAssembledWgslSha256Submit', start);
  assert.ok(start > 0 && end > start);
  const context = {};
  vm.runInNewContext(
    `${rhiSource.slice(start, end)}\nthis.resolve = resolveActualSceneDrawWitness;`,
    context,
  );
  return context.resolve;
}

function loadAtmosphereAssembledWgslSha256Submit() {
  const start = rhiSource.indexOf('function resolveAtmosphereAssembledWgslSha256Submit');
  const end = rhiSource.indexOf('function snapshotGpuTimingSubmitContext', start);
  assert.ok(start > 0 && end > start);
  const context = {};
  vm.runInNewContext(
    `${rhiSource.slice(start, end)}\nthis.resolve = resolveAtmosphereAssembledWgslSha256Submit;`,
    context,
  );
  return context.resolve;
}

function loadSnapshotGpuTimingSubmitContext() {
  const start = rhiSource.indexOf('function snapshotGpuTimingSubmitContext');
  const end = rhiSource.indexOf('function framePerfPassLimit', start);
  assert.ok(start > 0 && end > start);
  const context = {};
  vm.runInNewContext(
    `${rhiSource.slice(start, end)}\nthis.snapshot = snapshotGpuTimingSubmitContext;`,
    context,
  );
  return context.snapshot;
}

const DIGEST_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const DIGEST_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

test('default session allocates no correlation ring and preserves independent pass stats API', () => {
  const api = load();
  const session = api.createFramePerfSession({ capacity: 8 });
  session.noteGpuSample({
    gpuFrameMs: 10,
    gpuPassMs: { 'pro-atmosphere': 4, 'pro-trace': 3 },
    gpuPassTruncated: false,
  });
  const snap = session.snapshot();
  assert.equal(snap.gpuTimingCorrelation, null);
  assert.equal(snap.gpuFrame.median, 10);
  assert.equal(snap.gpuPasses['pro-atmosphere'].median, 4);
  assert.equal(snap.gpuPasses['pro-trace'].median, 3);
  assert.doesNotMatch(api.formatFramePerfPanel(snap), /timing correlation/);
  session.dispose();
});

test('opt-in correlation stores same-query frame+pass maps with sequence and truncation', () => {
  const api = load();
  const session = api.createFramePerfSession({ capacity: 8, correlateGpuTimings: true });
  session.noteGpuSample({
    gpuFrameMs: 12.5,
    gpuPassMs: { 'pro-atmosphere': 7, 'pro-trace': 2.5 },
    gpuPassTruncated: false,
  });
  session.noteGpuSample({
    gpuFrameMs: 20,
    gpuPassMs: { 'pro-atmosphere': 15 },
    gpuPassTruncated: true,
  });
  const corr = session.snapshot().gpuTimingCorrelation;
  assert.equal(corr.capacity, 8);
  assert.equal(corr.count, 2);
  assert.equal(corr.dropped, 0);
  assert.equal(corr.samples[0].sequence, 0);
  assert.equal(corr.samples[0].gpuFrameMs, 12.5);
  assert.deepEqual({ ...corr.samples[0].gpuPassMs }, { 'pro-atmosphere': 7, 'pro-trace': 2.5 });
  assert.equal(corr.samples[0].gpuPassTruncated, false);
  assert.equal(corr.samples[0].context, null);
  assert.equal(corr.samples[0].phases, null);
  assert.equal(corr.samples[1].sequence, 1);
  assert.equal(corr.samples[1].gpuPassTruncated, true);
  assert.ok(Object.isFrozen(corr.samples[0]));
  assert.ok(Object.isFrozen(corr.samples[0].gpuPassMs));
  assert.match(api.formatFramePerfPanel(session.snapshot()), /GPU timing correlation  n=2\/8 dropped=0/);
  // Independent percentile rings remain available and unchanged in meaning.
  assert.equal(session.snapshot().gpuFrame.count, 2);
  session.dispose();
});

test('dropped non-finite results increment counter without entering the ring', () => {
  const api = load();
  const session = api.createFramePerfSession({ capacity: 4, correlateGpuTimings: true });
  session.noteGpuSample({ gpuFrameMs: 5, gpuPassMs: { a: 1 } });
  for (const bad of [NaN, Infinity, -Infinity, undefined, null, '3']) {
    session.noteGpuSample({ gpuFrameMs: bad, gpuPassMs: { a: 9 } });
  }
  api.noteGpuSample({ gpuFrameMs: NaN });
  const corr = session.snapshot().gpuTimingCorrelation;
  assert.equal(corr.count, 1);
  assert.equal(corr.dropped, 7);
  assert.equal(corr.samples[0].gpuFrameMs, 5);
  assert.equal(session.snapshot().gpuFrame.count, 1);
  session.dispose();
});

test('correlation ring is bounded and overwrites oldest while sequence continues', () => {
  const api = load();
  const session = api.createFramePerfSession({ capacity: 3, correlateGpuTimings: true });
  for (let i = 0; i < 5; i++) {
    session.noteGpuSample({ gpuFrameMs: i + 1, gpuPassMs: { pass: i }, gpuPassTruncated: false });
  }
  const corr = session.snapshot().gpuTimingCorrelation;
  assert.equal(corr.capacity, 3);
  assert.equal(corr.count, 3);
  assert.equal(corr.samples[0].gpuFrameMs, 3);
  assert.equal(corr.samples[1].gpuFrameMs, 4);
  assert.equal(corr.samples[2].gpuFrameMs, 5);
  assert.equal(corr.samples[0].sequence, 2);
  assert.equal(corr.samples[1].sequence, 3);
  assert.equal(corr.samples[2].sequence, 4);
  assert.equal(corr.samples[0].gpuPassMs.pass, 2);
  assert.equal(corr.samples[1].gpuPassMs.pass, 3);
  assert.equal(corr.samples[2].gpuPassMs.pass, 4);
  session.resetPresentationSamples();
  assert.equal(session.snapshot().gpuTimingCorrelation.count, 0);
  assert.equal(session.snapshot().gpuTimingCorrelation.dropped, 0);
  session.dispose();
});

test('same-frame maps stay independent of sparse or renamed pass inventories', () => {
  const api = load();
  const session = api.createFramePerfSession({ capacity: 8, correlateGpuTimings: true });
  session.noteGpuSample({
    gpuFrameMs: 10,
    gpuPassMs: { 'pro-atmosphere': 6, 'pro-trace': 4 },
    gpuPassTruncated: false,
  });
  session.noteGpuSample({
    gpuFrameMs: 11,
    gpuPassMs: { 'pro-atmosphere': 5, 'direct-tiled-light-transport': 3 },
    gpuPassTruncated: false,
  });
  session.noteGpuSample({
    gpuFrameMs: 9,
    gpuPassMs: { 'renamed-atmosphere': 8 },
    gpuPassTruncated: false,
  });
  const samples = session.snapshot().gpuTimingCorrelation.samples;
  assert.deepEqual(Object.keys(samples[0].gpuPassMs).sort(), ['pro-atmosphere', 'pro-trace']);
  assert.deepEqual(Object.keys(samples[1].gpuPassMs).sort(),
    ['direct-tiled-light-transport', 'pro-atmosphere']);
  assert.deepEqual(Object.keys(samples[2].gpuPassMs), ['renamed-atmosphere']);
  assert.equal(samples[0].gpuPassMs['pro-trace'], 4);
  assert.equal(samples[1].gpuPassMs['pro-trace'], undefined);
  assert.equal(samples[2].gpuPassMs['pro-atmosphere'], undefined);
  // Independent rings retire missing labels; correlated samples do not rewrite history.
  assert.equal(session.snapshot().gpuPasses['pro-trace'], undefined);
  assert.equal(session.snapshot().gpuPasses['renamed-atmosphere'].median, 8);
  session.dispose();
});

test('duplicate pass labels are summed inside the owned correlation map', () => {
  const api = load();
  assert.deepEqual({ ...api.ownGpuPassMs([
    { label: 'pro-atmosphere', ms: 3 },
    { label: 'pro-atmosphere', ms: 2 },
    { label: 'pro-trace', ms: 1 },
  ]) }, { 'pro-atmosphere': 5, 'pro-trace': 1 });
  const session = api.createFramePerfSession({ correlateGpuTimings: true, capacity: 2 });
  session.noteGpuSample({
    gpuFrameMs: 8,
    gpuPassMs: [
      { label: 'pro-atmosphere', ms: 3 },
      { label: 'pro-atmosphere', ms: 4 },
    ],
  });
  assert.equal(session.snapshot().gpuTimingCorrelation.samples[0].gpuPassMs['pro-atmosphere'], 7);
  session.dispose();
});

test('URL gpuTimingCorrelation=1 opts in; producer submit context remains unattached unless sampled', () => {
  assert.equal(load('').resolveCorrelateGpuTimings({}), false);
  assert.equal(load('?gpuTimingCorrelation=1').resolveCorrelateGpuTimings({}), true);
  assert.equal(load('?gpuTimingCorrelation=1&gpuTimingCorrelation=1').resolveCorrelateGpuTimings({}), false);
  assert.equal(load('?gpuTimingCorrelation=1').resolveCorrelateGpuTimings({ correlateGpuTimings: false }), false);
  const api = load('?gpuTimingCorrelation=1');
  const session = api.createFramePerfSession({ capacity: 2 });
  session.noteCpuFrame({
    context: { scene: 'rocket', renderWidth: 632, renderHeight: 352 },
    worldPhases: { rocket: 1 },
  }, 10);
  session.noteGpuSample({ gpuFrameMs: 4, gpuPassMs: { 'pro-atmosphere': 2 } });
  const row = session.snapshot().gpuTimingCorrelation.samples[0];
  // Live session context/phases are not fabricated as submit association.
  assert.equal(row.context, null);
  assert.equal(row.phases, null);
  session.noteGpuSample({
    gpuFrameMs: 5,
    gpuPassMs: { 'pro-atmosphere': 1 },
    context: { scene: 'rocket', renderWidth: 632, renderHeight: 352, stereo: false },
    worldPhases: { rocket: 2, terrain: 1 },
  });
  const stamped = session.snapshot().gpuTimingCorrelation.samples[1];
  assert.equal(stamped.context.scene, 'rocket');
  assert.equal(stamped.context.renderWidth, 632);
  assert.deepEqual({ ...stamped.phases }, { rocket: 2, terrain: 1 });
  session.dispose();
});

test('owned submit context keeps RHI cohort fields and does not copy live session context', () => {
  const api = load('?gpuTimingCorrelation=1');
  assert.equal(api.ownGpuTimingSubmitContext(null), null);
  const owned = api.ownGpuTimingSubmitContext({
    renderWidth: 512,
    renderHeight: 320,
    reliefCurrent: 'single-point-v3',
    reliefState: 'ready',
    reliefPublication: 7,
    actualSceneDraw: true,
    atmosphereReady: true,
    reflectionBase: 'ready',
    atmosphereAssembledWgslSha256: DIGEST_A,
    viewReliefSchema: 4,
    unknown: 'drop-me',
  });
  assert.equal(owned.renderWidth, 512);
  assert.equal(owned.atmosphereReady, true);
  assert.equal(owned.reflectionBase, 'ready');
  assert.equal(owned.viewReliefSchema, 4);
  assert.equal(owned.reliefPublication, 7);
  assert.equal(owned.actualSceneDraw, true);
  assert.equal(owned.atmosphereAssembledWgslSha256, DIGEST_A);
  assert.equal(owned.scene, null);
  assert.equal(owned.unknown, undefined);
  assert.ok(Object.isFrozen(owned));
  assert.equal(api.ownGpuTimingSubmitContext({ reliefPublication: 1.5 }).reliefPublication, null);
  assert.equal(api.ownGpuTimingSubmitContext({ actualSceneDraw: 'yes' }).actualSceneDraw, null);
  // Pending/invalid assembled-WGSL digests stay unknown; never coerce.
  assert.equal(api.ownGpuTimingSubmitContext({ atmosphereAssembledWgslSha256: null })
    .atmosphereAssembledWgslSha256, null);
  assert.equal(api.ownGpuTimingSubmitContext({ atmosphereAssembledWgslSha256: 'pending' })
    .atmosphereAssembledWgslSha256, null);
  assert.equal(api.ownGpuTimingSubmitContext({ atmosphereAssembledWgslSha256: DIGEST_A.toUpperCase() })
    .atmosphereAssembledWgslSha256, null);

  const session = api.createFramePerfSession({ capacity: 2 });
  session.noteCpuFrame({
    context: { scene: 'rocket', renderWidth: 999, renderHeight: 999 },
    worldPhases: { rocket: 9 },
  }, 10);
  session.noteGpuSample({
    gpuFrameMs: 6,
    gpuPassMs: { 'pro-atmosphere': 3 },
    context: {
      renderWidth: 512,
      renderHeight: 320,
      reliefCurrent: 'single-point-v3',
      reliefPublication: 7,
      actualSceneDraw: true,
      atmosphereReady: false,
      reflectionBase: 'compiling',
      atmosphereAssembledWgslSha256: DIGEST_A,
    },
  });
  const sample = session.snapshot().gpuTimingCorrelation.samples[0];
  assert.equal(sample.context.renderWidth, 512);
  assert.equal(sample.context.atmosphereReady, false);
  assert.equal(sample.context.reflectionBase, 'compiling');
  assert.equal(sample.context.reliefPublication, 7);
  assert.equal(sample.context.actualSceneDraw, true);
  assert.equal(sample.context.atmosphereAssembledWgslSha256, DIGEST_A);
  assert.equal(sample.context.scene, null);
  assert.equal(sample.phases, null);
  assert.equal(session.snapshot().context.scene, 'rocket');
  assert.equal(session.snapshot().context.renderWidth, 999);
  session.dispose();
});

test('async snapshot preserves stamped reliefPublication, actualSceneDraw, and atmosphere digest', () => {
  const api = load('?gpuTimingCorrelation=1');
  const session = api.createFramePerfSession({ capacity: 4, correlateGpuTimings: true });
  const mutable = {
    reliefCurrent: 'single-point-v3',
    reliefPublication: 11,
    actualSceneDraw: true,
    atmosphereAssembledWgslSha256: DIGEST_A,
    renderWidth: 788,
    renderHeight: 559,
  };
  session.noteGpuSample({
    gpuFrameMs: 8.25,
    gpuPassMs: { 'pro-atmosphere': 3 },
    context: mutable,
  });
  // Stale publication / bank digest must not rewrite the owned sample.
  mutable.reliefPublication = 99;
  mutable.actualSceneDraw = false;
  mutable.reliefCurrent = 'regional-v1';
  mutable.atmosphereAssembledWgslSha256 = DIGEST_B;
  const live = session.snapshot().gpuTimingCorrelation.samples[0];
  assert.equal(live.context.reliefPublication, 11);
  assert.equal(live.context.actualSceneDraw, true);
  assert.equal(live.context.reliefCurrent, 'single-point-v3');
  assert.equal(live.context.atmosphereAssembledWgslSha256, DIGEST_A);
  assert.ok(Object.isFrozen(live.context));
  session.dispose();
  const frozen = session.snapshot().gpuTimingCorrelation.samples[0];
  assert.equal(frozen.context.reliefPublication, 11);
  assert.equal(frozen.context.actualSceneDraw, true);
  assert.equal(frozen.context.atmosphereAssembledWgslSha256, DIGEST_A);
  assert.equal(frozen.gpuFrameMs, 8.25);
});

test('producer snapshot allowlists atmosphereAssembledWgslSha256 and drops foreign banks', () => {
  const snapshot = loadSnapshotGpuTimingSubmitContext();
  assert.equal(snapshot(null), null);
  const owned = snapshot({
    reliefCurrent: 'single-point-v3',
    reliefPublication: 3,
    actualSceneDraw: true,
    atmosphereReady: true,
    atmosphereAssembledWgslSha256: DIGEST_A,
    otherBankDigest: DIGEST_B,
  });
  assert.equal(owned.atmosphereAssembledWgslSha256, DIGEST_A);
  assert.equal(owned.otherBankDigest, undefined);
  assert.equal(snapshot({ atmosphereAssembledWgslSha256: 'not-a-digest' })
    .atmosphereAssembledWgslSha256, null);
  assert.equal(snapshot({ atmosphereAssembledWgslSha256: DIGEST_B }).atmosphereAssembledWgslSha256, DIGEST_B);
  assert.match(rhiSource, /getAtmosphereAssembledWgslSha256/);
  assert.match(rhiSource, /qaAtmosphereAssembledWgslDigest/);
  assert.match(rhiSource, /atmosphereAssembledWgslSha256/);
});

test('atmosphere digest stamps only for timed base pro-atmosphere; ready bank is not enough', () => {
  const resolve = loadAtmosphereAssembledWgslSha256Submit();
  // Base key present → stamp bank digest.
  assert.equal(resolve({
    digest: DIGEST_A,
    encodedPassLabels: ['pro-trace', 'pro-atmosphere', 'pro-output'],
  }), DIGEST_A);
  // Stereo may encode base twice; still base.
  assert.equal(resolve({
    digest: DIGEST_A,
    encodedPassLabels: ['pro-atmosphere', 'pro-atmosphere'],
  }), DIGEST_A);
  // Absent / empty / non-array labels → fail closed (preview, disabled, no-view).
  assert.equal(resolve({ digest: DIGEST_A, encodedPassLabels: null }), null);
  assert.equal(resolve({ digest: DIGEST_A, encodedPassLabels: [] }), null);
  assert.equal(resolve({ digest: DIGEST_A, encodedPassLabels: ['pro-trace', 'pro-output'] }), null);
  // Cloud substitute is not base atmosphere.
  assert.equal(resolve({
    digest: DIGEST_A,
    encodedPassLabels: ['pro-atmosphereClouds'],
  }), null);
  assert.equal(resolve({
    digest: DIGEST_A,
    encodedPassLabels: ['pro-atmosphere', 'pro-atmosphereClouds'],
  }), null);
  // Aerial compare / field ambiguity → fail closed even if base also appears.
  assert.equal(resolve({
    digest: DIGEST_A,
    encodedPassLabels: ['aerial-comparison-canonical', 'pro-atmosphere'],
  }), null);
  assert.equal(resolve({
    digest: DIGEST_A,
    encodedPassLabels: ['aerial-field-produce', 'aerial-field-resolve'],
  }), null);
  // Invalid digest still unknown.
  assert.equal(resolve({
    digest: 'pending',
    encodedPassLabels: ['pro-atmosphere'],
  }), null);

  // Submit stamp must gate on encoded pass labels — not ready-bank digest alone.
  const stamp = rhiSource.slice(
    rhiSource.indexOf('if (timingSlot >= 0)'),
    rhiSource.indexOf('gpuTimer.afterSubmit'),
  );
  assert.match(stamp, /resolveAtmosphereAssembledWgslSha256Submit\(/);
  assert.match(stamp, /encodedPassLabels:\s*gpuTimer\.encodedPassLabels\?\.\(timingSlot\)/);
  assert.doesNotMatch(
    stamp,
    /atmosphereAssembledWgslSha256:\s*\n?\s*proPipelines\.getAtmosphereAssembledWgslSha256/,
  );
  assert.match(rhiSource, /encodedPassLabels\(slot\)/);
  assert.match(rhiSource, /resolveAtmosphereAssembledWgslSha256Submit,/);
});

test('actualSceneDraw witness requires completed canonical drawView, not !skip alone', () => {
  const resolve = loadActualSceneDrawWitness();
  const real = { skipSceneRender: false };
  assert.equal(resolve({ frame: real, coreReady: true, drawnViewCount: 1 }), true);
  assert.equal(resolve({ frame: real, coreReady: true, drawnViewCount: 2 }), true);
  // no-view: endFrame may synthesize post without drawView
  assert.equal(resolve({ frame: real, coreReady: true, drawnViewCount: 0 }), false);
  // progressive preview
  assert.equal(resolve({ frame: real, coreReady: false, drawnViewCount: 1 }), false);
  // hold / framegen / reset skip
  assert.equal(resolve({ frame: { skipSceneRender: true }, coreReady: true, drawnViewCount: 1 }), false);
  assert.equal(resolve({ frame: null, coreReady: true, drawnViewCount: 1 }), null);
  assert.equal(resolve({ frame: real, coreReady: true, drawnViewCount: -1 }), false);

  // Submit stamp must call the witness with overlayViews + isCoreReady — not !skip alone.
  assert.match(rhiSource, /resolveActualSceneDrawWitness\(/);
  assert.match(rhiSource, /drawnViewCount:\s*overlayViews\.length/);
  assert.match(rhiSource, /coreReady:\s*proPipelines\.isCoreReady\?\.\(\)\s*===\s*true/);
  assert.doesNotMatch(
    rhiSource.slice(rhiSource.indexOf('if (timingSlot >= 0)'), rhiSource.indexOf('gpuTimer.afterSubmit')),
    /actualSceneDraw:\s*frame\s*\?\s*frame\.skipSceneRender\s*!==\s*true/,
  );
  assert.match(rhiSource, /resolveActualSceneDrawWitness,/);
});
