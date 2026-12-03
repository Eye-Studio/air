import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../env/browser/presenter.js', import.meta.url), 'utf8');

function fixture() {
  const children = [];
  let created = 0;
  let removed = 0;
  const document = {
    visibilityState: 'visible',
    hasFocus: () => true,
    body: { appendChild(el) { children.push(el); } },
    createElement(tag) {
      assert.equal(tag, 'pre');
      created++;
      return {
        style: {}, textContent: '', setAttribute() {},
        remove() {
          removed++;
          const index = children.indexOf(this);
          if (index >= 0) children.splice(index, 1);
        },
      };
    },
  };
  const window = {};
  vm.runInNewContext(source, { window, document, performance: { now: () => 1000 } });
  return { api: window.EngineFramePerf, document, children,
    get created() { return created; }, get removed() { return removed; } };
}

function assertDeepFrozen(value) {
  if (!value || typeof value !== 'object') return;
  assert.ok(Object.isFrozen(value));
  for (const child of Object.values(value)) assertDeepFrozen(child);
}

test('owner disposal removes its panel once and disconnects global delivery', () => {
  const f = fixture();
  const owner = f.api.createFramePerfSession();
  owner.noteRaf(10, f.document);
  owner.noteCpuFrame({ totalMs: 4, shadowBvhMs: 1,
    presentPhases: { begin: 2 }, characterPresent: { prepare: 1 } }, 20, f.document);
  f.api.setGpuTimingCapability({ available: true });
  f.api.noteGpuSample({ gpuFrameMs: 3, gpuPassMs: { direct: 2 } });
  owner.dispose();
  const final = owner.snapshot();
  assert.equal(final.rafCount, 1);
  assert.equal(final.cpuTotal.median, 4);
  assert.equal(final.gpuFrame.median, 3);
  assertDeepFrozen(final);
  assert.throws(() => { final.cpuTotal.count = 99; }, TypeError);
  owner.dispose();
  f.document.visibilityState = 'hidden';
  f.api.noteGpuSample({ gpuFrameMs: 99 });
  f.api.setGpuTimingCapability({ available: false, reason: 'late' });
  assert.equal(owner.snapshot(f.document), final);
  assert.equal(final.visibilityState, 'visible');
  assert.equal(f.children.length, 0);
  assert.equal(f.created, 1);
  assert.equal(f.removed, 1);
});

test('paired aerial timers persist separately and reject partial captures', () => {
  const { api } = fixture();
  const owner = api.createFramePerfSession();
  owner.noteGpuSample({ gpuFrameMs: 99, gpuPassMs: {
    'aerial-comparison-canonical': 13, 'aerial-comparison-produce': 3, 'aerial-comparison-resolve': 6,
  } });
  owner.noteGpuSample({ gpuFrameMs: 88, gpuPassMs: { 'aerial-comparison-canonical': 5 } });
  owner.noteGpuSample({ gpuFrameMs: 20, gpuPassMs: { 'pro-atmosphere': 13 } });
  const snapshot = owner.snapshot();
  assert.equal(snapshot.gpuFrame.count, 1);
  assert.equal(snapshot.gpuFrame.median, 20);
  assert.deepEqual(Object.keys(snapshot.gpuPasses), ['pro-atmosphere']);
  assert.equal(snapshot.aerialComparison.canonical, 13);
  assert.match(owner.formatPanel(snapshot), /canonical 13\.00, field 9\.00/);
  owner.resetPresentationSamples();
  assert.equal(owner.snapshot().aerialComparison, null);
});

test('all late mutators are inert, including resets and hostile arguments', () => {
  const f = fixture();
  const owner = f.api.createFramePerfSession();
  owner.noteCpuFrame({ shadowBvhMs: 3, characterPresent: { prepare: 2 } }, 10, f.document);
  owner.dispose();
  const final = owner.snapshot();
  const hostile = new Proxy({}, { get() { throw Error('late argument accessed'); } });
  const calls = {
    noteRaf: [20, hostile], noteThrottled: [20, hostile],
    noteBackgroundSkip: [20, hostile], noteUploadBusy: [20, hostile, 9],
    noteCpuFrame: [hostile, 20, hostile], noteGpuSample: [hostile],
    setGpuCapability: [hostile], resetCharacterPhases: [], resetPresentationSamples: [],
    captureGpuSampleSink: [],
  };
  assert.deepEqual(Object.keys(owner).filter(key => !['snapshot', 'dispose', 'formatPanel'].includes(key)).sort(),
    Object.keys(calls).sort());
  for (const [method, args] of Object.entries(calls)) owner[method](...args);
  assert.equal(owner.snapshot(hostile), final);
  assert.equal(final.cpuShadowBvh.count, 1);
  assert.equal(final.cpuCharacterPresent.prepare.count, 1);
  assert.match(owner.formatPanel(final), /CPU shadow BVH/);
  assert.equal(f.created, 1);
  assert.equal(f.children.length, 0);
});

test('disposing an older owner preserves successor panel and global routing', () => {
  const f = fixture();
  const old = f.api.createFramePerfSession();
  old.noteRaf(10, f.document);
  const oldPanel = f.children[0];
  const successor = f.api.createFramePerfSession();
  successor.noteRaf(20, f.document);
  const successorPanel = f.children[1];
  old.dispose();
  old.dispose();
  assert.deepEqual(f.children, [successorPanel]);
  assert.ok(!f.children.includes(oldPanel));
  f.api.setGpuTimingCapability({ available: true });
  f.api.noteGpuSample({ gpuFrameMs: 7 });
  assert.equal(successor.snapshot().gpuFrame.median, 7);
  assert.equal(successor.snapshot().gpuCapability.available, true);
  assert.equal(old.snapshot().gpuFrame.count, 0);
  successor.dispose();
  assert.equal(f.children.length, 0);
  assert.equal(f.removed, 2);
});

test('dispose before any panel prevents late creation, including after a body appears', () => {
  const f = fixture();
  const body = f.document.body;
  f.document.body = null;
  const owner = f.api.createFramePerfSession();
  owner.noteRaf(10, f.document);
  owner.dispose();
  f.document.body = body;
  owner.noteRaf(20, f.document);
  owner.noteGpuSample({ gpuFrameMs: 4 });
  owner.setGpuCapability({ available: true });
  f.api.noteGpuSample({ gpuFrameMs: 5 });
  f.api.setGpuTimingCapability({ available: true });
  assert.equal(f.created, 0);
  assert.equal(f.removed, 0);
  assert.equal(owner.snapshot().rafCount, 1);
});

test('disabled profiling (no session) creates no panel; capability survives for next owner', () => {
  const f = fixture();
  f.api.noteGpuSample({ gpuFrameMs: 9 });
  f.api.setGpuTimingCapability({ available: false, reason: 'unsupported' });
  assert.equal(f.created, 0);
  const owner = f.api.createFramePerfSession();
  assert.equal(owner.snapshot().gpuCapability.reason, 'unsupported');
  assert.equal(owner.snapshot().gpuFrame.count, 0);
  owner.dispose();
  const successor = f.api.createFramePerfSession();
  owner.dispose();
  f.api.noteGpuSample({ gpuFrameMs: 6 });
  assert.equal(successor.snapshot().gpuFrame.median, 6);
  successor.dispose();
});
