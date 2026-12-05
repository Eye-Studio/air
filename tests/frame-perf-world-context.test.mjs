import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../env/browser/presenter.js', import.meta.url), 'utf8');
const phases = ['rocket', 'terrain', 'physics', 'camera-relief', 'imagery'];
const stringKeys = ['scene', 'backend', 'solver', 'cameraMode', 'reliefCurrent',
  'reliefRequested', 'reliefState'];
const numberKeys = ['renderWidth', 'renderHeight', 'displayWidth', 'displayHeight',
  'pixelScale', 'viewReliefSchema', 'cameraHeight', 'fov'];

function fixture() {
  const children = [];
  let created = 0;
  let removed = 0;
  const document = {
    visibilityState: 'visible', hasFocus: () => true,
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

function context() {
  return {
    scene: 'rocket', backend: 'webgpu', solver: 'jolt', cameraMode: 'third-person',
    reliefCurrent: 'local', reliefRequested: 'global', reliefState: 'loading',
    renderWidth: 512, renderHeight: 320, displayWidth: 1024, displayHeight: 640,
    pixelScale: 0.5, viewReliefSchema: 3, cameraHeight: 12.5, fov: 60, stereo: false,
  };
}

test('frame context is an owned frozen primitive whitelist, not the caller object', () => {
  const f = fixture();
  const owner = f.api.createFramePerfSession();
  const input = context();
  Object.defineProperty(input, 'unknown', { get() { throw Error('unknown key read'); } });
  owner.noteCpuFrame({ context: input }, 10);
  const saved = owner.snapshot().context;
  assert.notEqual(saved, input);
  assert.deepEqual({ ...saved }, context());
  assert.deepEqual(Object.keys(saved).sort(), [...stringKeys, ...numberKeys, 'stereo'].sort());
  assert.ok(Object.isFrozen(saved));
  assert.throws(() => { saved.scene = 'changed'; }, TypeError);
  input.scene = 'earth';
  input.renderWidth = 1;
  assert.equal(owner.snapshot().context, saved);
  assert.equal(saved.scene, 'rocket');
  assert.equal(saved.renderWidth, 512);
  owner.noteCpuFrame({}, 20);
  assert.equal(owner.snapshot().context, saved);
  owner.noteCpuFrame({ context: { scene: 'earth', stereo: true } }, 30);
  assert.equal(owner.snapshot().context.scene, 'earth');
  assert.equal(owner.snapshot().context.stereo, true);
  assert.equal(owner.snapshot().context.renderWidth, null);
  assert.equal(saved.scene, 'rocket');
});

test('context cleans and bounds strings and rejects nonprimitive or nonfinite values without coercion', () => {
  const f = fixture();
  const owner = f.api.createFramePerfSession();
  const hostile = { toString() { throw Error('string coercion'); },
    valueOf() { throw Error('number coercion'); } };
  const text = `a\r\nb\tc${'x'.repeat(80)}`;
  owner.noteCpuFrame({ context: {
    ...Object.fromEntries(stringKeys.map(key => [key, text])),
    ...Object.fromEntries(numberKeys.map((key, i) => [key, i - 2.5])), stereo: true,
  } }, 10);
  const clean = owner.snapshot().context;
  for (const key of stringKeys) {
    assert.equal(clean[key], text.replace(/[\r\n\t]/g, ' ').slice(0, 64));
    assert.equal(clean[key].length, 64);
    assert.doesNotMatch(clean[key], /[\r\n\t]/);
  }
  for (const [i, key] of numberKeys.entries()) assert.equal(clean[key], i - 2.5);
  for (const invalid of [undefined, null, NaN, Infinity, -Infinity, '12', true, hostile, [], 1n]) {
    owner.noteCpuFrame({ context: {
      ...Object.fromEntries([...stringKeys, ...numberKeys].map(key => [key, invalid])),
      stereo: invalid,
    } }, 20);
    const saved = owner.snapshot().context;
    for (const key of stringKeys) assert.equal(saved[key], typeof invalid === 'string' ? invalid : null);
    for (const key of numberKeys) assert.equal(saved[key], null);
    assert.equal(saved.stereo, typeof invalid === 'boolean' ? invalid : null);
    assert.ok(Object.values(saved).every(value => value === null ||
      ['string', 'number', 'boolean'].includes(typeof value)));
  }
});

test('world phase inventory and sample rings are bounded and accept zero', () => {
  const f = fixture();
  const owner = f.api.createFramePerfSession({ capacity: 8 });
  for (let i = 0; i < 20; i++) {
    const worldPhases = Object.fromEntries(phases.map(label => [label, i]));
    Object.defineProperty(worldPhases, 'injected', { enumerable: true,
      get() { throw Error('unknown phase read'); } });
    owner.noteCpuFrame({ worldPhases }, i + 1);
  }
  const snapshot = owner.snapshot();
  assert.deepEqual(Object.keys(snapshot.cpuWorldPhases), phases);
  for (const label of phases) {
    assert.deepEqual({ ...snapshot.cpuWorldPhases[label] }, { count: 8, median: 15.5, p95: 18.65 });
  }
  owner.noteCpuFrame({}, 21);
  owner.noteCpuFrame({ worldPhases: Object.fromEntries(phases.map(label => [label, 0])) }, 22);
  for (const label of phases) {
    assert.deepEqual({ ...owner.snapshot().cpuWorldPhases[label] }, { count: 1, median: 0, p95: 0 });
  }
});

test('each missing or invalid world phase retires its stale ring before reappearance', () => {
  const f = fixture();
  const owner = f.api.createFramePerfSession();
  const invalids = [undefined, null, NaN, Infinity, -Infinity, -1, '2', true, {}, []];
  for (const label of phases) for (const invalid of invalids) {
    owner.noteCpuFrame({ worldPhases: Object.fromEntries(phases.map(key => [key, 9])) }, 10);
    owner.noteCpuFrame({ worldPhases: {
      ...Object.fromEntries(phases.filter(key => key !== label).map(key => [key, 1])),
      ...(invalid === undefined ? {} : { [label]: invalid }),
    } }, 20);
    assert.equal(owner.snapshot().cpuWorldPhases[label], undefined);
    assert.equal(Object.keys(owner.snapshot().cpuWorldPhases).length, phases.length - 1);
    owner.noteCpuFrame({ worldPhases: { [label]: 2 } }, 30);
    assert.deepEqual({ ...owner.snapshot().cpuWorldPhases[label] }, { count: 1, median: 2, p95: 2 });
  }
  for (const sample of [{}, { worldPhases: null }, { worldPhases: {} }]) {
    owner.noteCpuFrame({ worldPhases: Object.fromEntries(phases.map(label => [label, 1])) }, 40);
    owner.noteCpuFrame(sample, 50);
    assert.deepEqual(Object.keys(owner.snapshot().cpuWorldPhases), []);
  }
});

test('presentation reset clears context and world phases and starts fresh samples', () => {
  const f = fixture();
  const owner = f.api.createFramePerfSession();
  owner.noteCpuFrame({ context: context(), worldPhases: { rocket: 7 }, totalMs: 10 }, 10);
  owner.resetPresentationSamples();
  const reset = owner.snapshot();
  assert.equal(reset.context, null);
  assert.deepEqual(Object.keys(reset.cpuWorldPhases), []);
  assert.equal(reset.cpuFrameCount, 0);
  assert.equal(reset.cpuTotal.count, 0);
  owner.noteCpuFrame({ context: { scene: 'earth' }, worldPhases: { rocket: 1 } }, 20);
  assert.equal(owner.snapshot().context.scene, 'earth');
  assert.equal(owner.snapshot().cpuWorldPhases.rocket.count, 1);
  assert.equal(owner.snapshot().cpuWorldPhases.rocket.median, 1);
});

test('disposed world context and phase snapshots are frozen and late hostile calls are inert', () => {
  const f = fixture();
  const owner = f.api.createFramePerfSession();
  owner.noteCpuFrame({ context: context(), worldPhases: { rocket: 2 } }, 10, f.document);
  owner.dispose();
  const final = owner.snapshot();
  for (const value of [final, final.context, final.cpuWorldPhases, final.cpuWorldPhases.rocket]) {
    assert.ok(Object.isFrozen(value));
  }
  const hostile = new Proxy({}, { get() { throw Error('late argument read'); } });
  owner.noteCpuFrame(hostile, hostile, hostile);
  owner.noteCpuFrame({ context: hostile, worldPhases: hostile }, hostile, hostile);
  owner.resetPresentationSamples();
  owner.dispose();
  assert.equal(owner.snapshot(hostile), final);
  assert.equal(final.context.scene, 'rocket');
  assert.equal(final.cpuWorldPhases.rocket.median, 2);
  assert.equal(f.created, 1);
  assert.equal(f.removed, 1);
  assert.equal(f.children.length, 0);
});

test('snapshotActive observes only the existing owner and old disposal cannot clear a successor', () => {
  const f = fixture();
  const hostile = new Proxy({}, { get() { throw Error('inactive document read'); } });
  assert.equal(f.api.snapshotActive(hostile), null);
  assert.equal(f.created, 0);
  const old = f.api.createFramePerfSession();
  old.noteCpuFrame({ context: context(), worldPhases: { rocket: 1 } }, 10);
  const observed = f.api.snapshotActive({ visibilityState: 'hidden', hasFocus: () => false });
  assert.equal(observed.context, old.snapshot().context);
  assert.equal(observed.visibilityState, 'hidden');
  assert.equal(observed.documentFocused, false);
  assert.equal(observed.cpuFrameCount, 1);
  assert.equal(f.created, 0);
  f.api.noteGpuSample({ gpuFrameMs: 3 });
  assert.equal(old.snapshot().gpuFrame.median, 3);
  const successor = f.api.createFramePerfSession();
  successor.noteCpuFrame({ context: { scene: 'earth' } }, 20);
  old.dispose();
  old.dispose();
  assert.equal(f.api.snapshotActive(f.document).context, successor.snapshot().context);
  assert.equal(f.api.snapshotActive(f.document).context.scene, 'earth');
  f.api.noteGpuSample({ gpuFrameMs: 7 });
  assert.equal(successor.snapshot().gpuFrame.median, 7);
  assert.equal(old.snapshot().gpuFrame.median, 3);
  successor.dispose();
  assert.equal(f.api.snapshotActive(hostile), null);
  assert.equal(f.api.snapshotActive(f.document), null);
  assert.equal(f.children.length, 0);
});

test('panel reports context dimensions and relief cohort; world subsets do not alter totals or counts', () => {
  const f = fixture();
  const owner = f.api.createFramePerfSession({ panelIntervalMs: 0 });
  const control = f.api.createFramePerfSession();
  for (const session of [owner, control]) {
    session.noteRaf(10);
    session.noteThrottled(11);
    session.noteBackgroundSkip(12);
    session.noteUploadBusy(13, undefined, 2);
  }
  for (let i = 0; i < 2; i++) {
    const sample = { totalMs: 10, simMs: 4, packetMs: 2, presentMs: 4,
      characterMs: 1, characterPresent: { rasterViews: 1, culledViews: 2 }, skipSceneRender: i === 1 };
    control.noteCpuFrame(sample, 20 + i);
    owner.noteCpuFrame({ ...sample, context: context(),
      worldPhases: Object.fromEntries(phases.map(label => [label, 20])) }, 20 + i, f.document);
  }
  const snapshot = owner.snapshot();
  const { context: ignoredContext, cpuWorldPhases: ignoredPhases, ...actual } = snapshot;
  const { context: controlContext, cpuWorldPhases: controlPhases, ...expected } = control.snapshot();
  assert.deepEqual(actual, expected);
  assert.equal(snapshot.cpuFrameCount, 2);
  assert.equal(snapshot.sceneFrameCount, 1);
  assert.equal(snapshot.fgSkipCount, 1);
  assert.equal(snapshot.cpuTotal.median, 10);
  const panel = owner.formatPanel(snapshot);
  assert.equal(f.children[0].textContent, panel);
  assert.match(panel, /scene=rocket backend=webgpu solver=jolt camera=third-person/);
  assert.match(panel, /render=512x320 display=1024x640 scale=0\.5 stereo=false/);
  assert.match(panel, /relief=local requested=global state=loading viewSchema=3/);
  for (const label of phases) assert.ok(panel.includes(`CPU world ${label} subset ms  med=20.00 p95=20.00 n=2`));
  assert.match(panel, /counts raf=1 cpuFrames=2 scene=1 fgSkip=1 throttled=1 backgroundSkip=1 uploadBusy=1 charRaster=2 charCulled=4/);
});

test('forest tile coverage keeps trusted accepted witness and drops hostile copies', () => {
  const f = fixture();
  const owner = f.api.createFramePerfSession();
  const range = Object.freeze({ firstIndex: 0, indexCount: 3 });
  const tile = Object.freeze({
    tileId: 'tile-0-0',
    runs: 1,
    high: Object.freeze([range]),
    simplified: Object.freeze([]),
    voxel: Object.freeze([]),
    aggregate: Object.freeze([]),
  });
  const trusted = Object.freeze({
    source: 'accepted-forest-tile-draws',
    ok: true,
    plannedTiles: 1,
    coveredTrees: 10,
    totalRuns: 1,
    distinctModels: 1,
    commands: Object.freeze([tile]),
  });
  owner.noteCpuFrame({
    context: {
      scene: 'forest',
      forestTileCoverage: [{
        ok: true,
        tileCount: 16,
        plannedTiles: 1,
        coveredTrees: 10,
        totalRuns: 1,
        distinctModels: 1,
        commands: trusted,
      }],
    },
  }, 10);
  const saved = owner.snapshot().context;
  assert.equal(saved.forestTileCoverage[0].commands, trusted);
  const hostile = {
    ok: true,
    tileCount: 16,
    plannedTiles: 1,
    coveredTrees: 10,
    totalRuns: 1,
    distinctModels: 1,
    commands: {
      source: 'accepted-forest-tile-draws',
      ok: true,
      plannedTiles: 1,
      coveredTrees: 10,
      totalRuns: 1,
      distinctModels: 1,
      commands: [{ tileId: 'tile-0-0', runs: 1, high: [{ firstIndex: 0, indexCount: 4 }], simplified: [], voxel: [], aggregate: [] }],
    },
  };
  owner.noteCpuFrame({ context: { scene: 'forest', forestTileCoverage: [hostile] } }, 20);
  assert.equal(owner.snapshot().context.forestTileCoverage[0].commands, undefined);
  owner.noteCpuFrame({
    context: {
      scene: 'forest',
      forestTileCoverage: [{
        ok: false,
        reason: 'range-budget',
        tileCount: 16,
        plannedTiles: 0,
        coveredTrees: 0,
        totalRuns: 0,
        distinctModels: 0,
        commands: null,
      }],
    },
  }, 30);
  const failed = owner.snapshot().context.forestTileCoverage[0];
  assert.equal(failed.ok, false);
  assert.equal(failed.reason, 'range-budget');
  assert.equal(failed.commands, null);
});
