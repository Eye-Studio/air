import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';

const context = vm.createContext({
  window: {},
  Math,
  setTimeout,
  AbortController,
  AbortSignal,
  Promise,
});
for (const file of [
  'world',
  'world/terrain-cell',
  'terrain/height-grid',
  'terrain/runtime-patch',
  'terrain/regional-stream',
]) {
  vm.runInContext(readFileSync(new URL(`../engine/${file}.js`, import.meta.url), 'utf8'), context);
}

const World = context.window.EngineWorld;
const HeightGrid = context.window.EngineTerrainHeightGrid;
const Runtime = context.window.EngineTerrainRuntimePatch;
const Stream = context.window.EngineTerrainRegionalStream;

const BODY = {
  radius: 6371000,
  center: { x: 1e12, y: -6371000, z: -1e12 },
  geodeticModel: 'sphere',
};

function sampleHeight(lat, lon) {
  return 120 + (lat - 23) * 40 + lon * 15;
}

function focusAt(lat, lon, height = 120) {
  return World.latLonToWorld({ lat, lon, height }, BODY);
}

function makeController(extra = {}) {
  return Stream.create({
    world: World,
    heightGrid: extra.heightGrid || HeightGrid,
    runtime: Runtime,
    body: BODY,
    sampleHeight: extra.sampleHeight || sampleHeight,
    halfExtent: extra.halfExtent ?? 64,
    spacing: extra.spacing ?? 16,
    initialPatch: extra.initialPatch,
    initialFocus: extra.initialFocus,
    verticalDatum: extra.verticalDatum,
    cellAddressing: extra.cellAddressing,
    terrainCell: context.window.EngineTerrainCell,
  });
}

async function waitUntil(pred, { timeoutMs = 5000, label = 'condition' } = {}) {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 0));
  }
}

async function awaitReady(ctrl, opts) {
  const status = ctrl.request(opts);
  assert.equal(status.status, 'loading');
  await waitUntil(() => ctrl.peekReady() != null || ctrl.stats().failedKey != null, {
    label: 'ready or failed',
  });
  const failed = ctrl.stats().failedKey;
  if (failed) {
    const again = ctrl.request(opts);
    assert.equal(again.status, 'failed');
    throw again.error || new Error('request failed');
  }
  return ctrl.peekReady();
}

test('global EGM2008 source preserves its datum at both poles and dateline', async () => {
  for (const [lat, lon] of [[90, 0], [-90, 0], [0, 179.9999], [0, -179.9999]]) {
    const ctrl = makeController({
      verticalDatum: HeightGrid.EGM2008_VERTICAL_DATUM,
      sampleHeight: () => 321,
    });
    const focus = focusAt(lat, lon, 321);
    const result = await awaitReady(ctrl, { focus });
    assert.equal(result.manifest.verticalDatum.input, 'egm2008-orthometric');
    assert.equal(result.manifest.algorithm, 'egm2008-orthometric-metres');
    assert.equal(result.manifest.projection.name, 'geographic-source');
    assert.equal(result.manifest.source.format, 'egm2008-stream-controller');
    assert.ok(Math.abs(result.manifest.anchor.height - 321) < 1e-8);
    assert.ok(result.patch.queryWorld(focus));
    ctrl.consumeReady(result.token);
    assert.equal(ctrl.request({ focus }).status, 'noop');
    ctrl.dispose();
  }
});

test('stream rejects unknown datums before scheduling work', () => {
  assert.throws(() => makeController({ verticalDatum: {
    input: 'unlabelled-height', application: 'authored-sphere-radial-offset',
  } }), /unsupported source vertical datum/);
});

test('cube-sphere stream reanchors across the globe with stable cell centers', async () => {
  const ctrl = makeController({
    verticalDatum: HeightGrid.EGM2008_VERTICAL_DATUM,
    cellAddressing: 'cube-sphere',
    sampleHeight: () => 321,
  });
  for (const [lat, lon] of [[23, 0], [45, 90], [90, 123], [-90, -45], [0, 180]]) {
    const focus = focusAt(lat, lon, 321);
    const result = await awaitReady(ctrl, { focus });
    // World coordinates at 1e12 have sub-mm rounding at exact cube seams.
    const recovered = World.worldToGeodetic(focus, BODY);
    const cell = context.window.EngineTerrainCell.at(recovered.lat, recovered.lon, {
      radius: BODY.radius, cellMeters: 16,
    });
    assert.equal(result.key, cell.key);
    assert.ok(Math.abs(result.geo.lat - cell.anchor.lat) < 1e-9);
    assert.ok(Math.abs(result.geo.lon - cell.anchor.lon) < 1e-9);
    assert.ok(result.patch.queryWorld(focus));
    assert.equal(ctrl.stats().activeKey === result.key, false);
    ctrl.consumeReady(result.token);
    assert.equal(ctrl.stats().activeKey, cell.key);
    assert.equal(ctrl.request({ focus }).status, 'noop');
  }
  ctrl.dispose();
});

test('permanent global ETOPO generates the same local render/collider mesh at remote sites', async () => {
  const relief = decodeGlobalRelief(readFileSync(new URL(
    '../assets/world/terrain/global/relief-10min.airdem', import.meta.url,
  )));
  const ctrl = makeController({
    verticalDatum: HeightGrid.EGM2008_VERTICAL_DATUM,
    cellAddressing: 'cube-sphere',
    sampleHeight: (lat, lon) => relief.sampleHeight(lat, lon),
  });
  for (const [lat, lon] of [[46.5, 9.5], [28, 86.9], [90, 0], [-90, 0], [0, 180]]) {
    const focus = focusAt(lat, lon, relief.sampleHeight(lat, lon));
    const result = await awaitReady(ctrl, { focus });
    assert.ok(Math.abs(result.manifest.anchor.height
      - relief.sampleHeight(result.geo.lat, result.geo.lon)) < 1e-8);
    assert.ok(result.patch.queryWorld(focus));
    assert.equal(result.patch.verticalDatum.input, 'egm2008-orthometric');
    ctrl.consumeReady(result.token);
  }
  ctrl.dispose();
});

test('synthetic curved 1e12 mesh converts with Terrarium datum preserved', async () => {
  const ctrl = makeController({ halfExtent: 64, spacing: 32 });
  const focus = focusAt(23, 10, 200);
  const near = [
    focus,
    focusAt(23.0002, 10.0002, 200),
    focusAt(22.9998, 9.9998, 180),
  ];
  const peeked = await awaitReady(ctrl, { focus, requiredPoints: near });
  assert.ok(peeked);
  assert.equal(peeked.manifest.verticalDatum.input, 'terrarium-orthometric-mixed');
  assert.equal(peeked.manifest.verticalDatum.application, 'authored-sphere-radial-offset');
  assert.equal(peeked.patch.verticalDatum.input, HeightGrid.VERTICAL_DATUM.input);
  assert.notEqual(peeked.manifest.anchor.height, 0);
  assert.ok(Number.isFinite(peeked.manifest.anchor.height));
  // Curved constant-height DEM: corner local Y is nonzero at planet radius.
  const corner = peeked.patch.queryLocal(64, 64);
  assert.ok(corner);
  assert.ok(Math.abs(corner.height) > 1e-4);
  assert.ok(Math.abs(peeked.patch.frame.origin.x) > 1e11);

  const before = ctrl.stats().activeKey;
  assert.equal(before, null);
  const consumed = ctrl.consumeReady(peeked.token);
  assert.equal(consumed.patch, peeked.patch);
  assert.equal(ctrl.stats().activeKey, peeked.key);
  assert.equal(ctrl.peekReady(), null);
  // Still covered → no new job.
  const noop = ctrl.request({ focus, requiredPoints: near });
  assert.equal(noop.status, 'noop');
  assert.equal(noop.reason, 'within-inner-radius');
  ctrl.dispose();
});

test('async generation race: latest generation wins, stale cannot publish', async () => {
  let gate = null;
  const release = new Promise((resolve) => { gate = resolve; });
  let calls = 0;
  const ctrl = makeController({
    halfExtent: 48,
    spacing: 16,
    sampleHeight: async (lat, lon) => {
      calls += 1;
      if (calls === 1) await release;
      return sampleHeight(lat, lon);
    },
  });
  const focusA = focusAt(10, 0, 100);
  const focusB = focusAt(10.02, 0.02, 100);
  const first = ctrl.request({ focus: focusA, requiredPoints: [focusA] });
  assert.equal(first.status, 'loading');
  const gen1 = first.generation;
  // Allow first sampler to block, then supersede.
  await new Promise((r) => setTimeout(r, 5));
  const second = ctrl.request({ focus: focusB, requiredPoints: [focusB] });
  assert.equal(second.status, 'loading');
  assert.ok(second.generation > gen1);
  assert.equal(ctrl.stats().unsettledJobs, 1);
  gate();
  await waitUntil(() => ctrl.peekReady() != null, { label: 'second ready' });
  const peeked = ctrl.peekReady();
  assert.equal(peeked.key, second.key);
  assert.equal(peeked.generation, second.generation);
  ctrl.dispose();
});

test('coverage failure is observable and sticky until focus key changes', async () => {
  const ctrl = makeController({ halfExtent: 32, spacing: 16 });
  const focus = focusAt(5, 20, 100);
  const outside = focusAt(6, 21, 100); // far outside 32m patch
  ctrl.request({ focus, requiredPoints: [focus, outside] });
  await waitUntil(() => ctrl.stats().failedKey != null, { label: 'coverage fail' });
  assert.equal(ctrl.peekReady(), null);
  const sticky = ctrl.request({ focus, requiredPoints: [focus, outside] });
  assert.equal(sticky.status, 'failed');
  assert.equal(sticky.reason, 'failed-request-key');
  assert.match(String(sticky.error?.message || ''), /outside candidate footprint/);

  // Move focus enough to change key → retry allowed.
  const focus2 = focusAt(5.01, 20.01, 100);
  const retry = ctrl.request({ focus: focus2, requiredPoints: [focus2] });
  assert.equal(retry.status, 'loading');
  await waitUntil(() => ctrl.peekReady() != null, { label: 'retry ready' });
  assert.equal(ctrl.stats().failedKey, null);
  ctrl.dispose();
});

test('dedup loading/ready same key; consume requires peeked token', async () => {
  const ctrl = makeController({ halfExtent: 48, spacing: 16 });
  const focus = focusAt(-12, 40, 150);
  const a = ctrl.request({ focus, requiredPoints: [focus] });
  const b = ctrl.request({ focus, requiredPoints: [focus] });
  assert.equal(a.status, 'loading');
  assert.equal(b.status, 'loading');
  assert.equal(a.key, b.key);
  assert.equal(a.generation, b.generation);
  assert.equal(ctrl.stats().unsettledJobs, 1);

  await waitUntil(() => ctrl.peekReady() != null, { label: 'ready' });
  const dedupReady = ctrl.request({ focus, requiredPoints: [focus] });
  assert.equal(dedupReady.status, 'ready');

  assert.throws(() => ctrl.consumeReady('wrong-token'), /peeked token/);
  const peeked = ctrl.peekReady();
  const out = ctrl.consumeReady(peeked.token);
  assert.equal(out.key, peeked.key);
  assert.equal(ctrl.stats().readyKey, null);
  // Active unchanged by mere async completion before consume — already consumed.
  assert.equal(ctrl.stats().activeKey, peeked.key);
  ctrl.dispose();
});

test('dispose aborts unsettled work and blocks further use', async () => {
  let resolveSample;
  const ctrl = makeController({
    halfExtent: 32,
    spacing: 16,
    sampleHeight: () => new Promise((resolve) => { resolveSample = resolve; }),
  });
  const focus = focusAt(0, 0, 50);
  ctrl.request({ focus, requiredPoints: [focus] });
  assert.equal(ctrl.stats().unsettledJobs, 1);
  await waitUntil(() => resolveSample != null);
  ctrl.dispose();
  assert.equal(ctrl.stats().disposed, true);
  assert.equal(ctrl.stats().unsettledJobs, 1);
  assert.throws(() => ctrl.request({ focus, requiredPoints: [focus] }), /disposed/);
  if (resolveSample) resolveSample(50);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(ctrl.stats().unsettledJobs, 0);
  assert.equal(ctrl.peekReady(), null);
});

function controlledBuilder() {
  const jobs = [];
  let unresolved = 0;
  let maximum = 0;
  const heightGrid = {
    ...HeightGrid,
    createGeographicPatchAsync(opts) {
      unresolved += 1;
      maximum = Math.max(maximum, unresolved);
      return new Promise((resolve, reject) => {
        jobs.push({
          signal: opts.signal,
          resolve() {
            unresolved -= 1;
            resolve(HeightGrid.createGeographicPatch({ ...opts, sampleHeight }));
          },
          reject(error) { unresolved -= 1; reject(error); },
        });
      });
    },
  };
  return { heightGrid, jobs, unresolved: () => unresolved, maximum: () => maximum };
}

test('supersedes coalesce without overlapping uncooperative builders', async () => {
  const builder = controlledBuilder();
  const ctrl = makeController({ heightGrid: builder.heightGrid });
  const a = focusAt(10, 0);
  const b = focusAt(10.01, 0);
  const c = focusAt(10.02, 0);
  ctrl.request({ focus: a });
  await waitUntil(() => builder.jobs.length === 1);
  ctrl.request({ focus: b });
  const latest = ctrl.request({ focus: c });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(builder.jobs[0].signal.aborted, true);
  assert.equal(builder.jobs.length, 1);
  assert.equal(builder.unresolved(), 1);
  assert.equal(ctrl.stats().unsettledJobs, 1);
  assert.equal(ctrl.stats().pendingKey, latest.key);
  builder.jobs[0].resolve();
  await waitUntil(() => builder.jobs.length === 2);
  assert.equal(ctrl.peekReady(), null);
  builder.jobs[1].resolve();
  await waitUntil(() => ctrl.peekReady() != null);
  assert.equal(ctrl.peekReady().key, latest.key);
  assert.equal(builder.maximum(), 1);
  ctrl.dispose();
});

test('dispose retains an unresolved builder and drops its queued replacement', async () => {
  const builder = controlledBuilder();
  const ctrl = makeController({ heightGrid: builder.heightGrid });
  ctrl.request({ focus: focusAt(10, 0) });
  await waitUntil(() => builder.jobs.length === 1);
  ctrl.request({ focus: focusAt(10.01, 0) });
  ctrl.dispose();
  assert.equal(ctrl.stats().unsettledJobs, 1);
  assert.equal(ctrl.stats().pendingKey, null);
  builder.jobs[0].reject(new Error('arbitrary cancellation reason'));
  await waitUntil(() => ctrl.stats().unsettledJobs === 0);
  assert.equal(builder.jobs.length, 1);
  assert.equal(ctrl.peekReady(), null);
});

test('returning to a cancelled loading key queues a fresh job, not the aborted job', async () => {
  const builder = controlledBuilder();
  const ctrl = makeController({ heightGrid: builder.heightGrid });
  const focus = focusAt(10, 0);
  const first = ctrl.request({ focus });
  await waitUntil(() => builder.jobs.length === 1);
  ctrl.request({ focus: focusAt(11, 0) });
  const latest = ctrl.request({ focus });
  assert.ok(latest.generation > first.generation);
  assert.equal(ctrl.stats().pendingKey, first.key);
  builder.jobs[0].reject(new Error('cancelled without AbortError name'));
  await waitUntil(() => builder.jobs.length === 2);
  assert.equal(ctrl.stats().failedKey, null);
  builder.jobs[1].resolve();
  await waitUntil(() => ctrl.peekReady() != null);
  assert.equal(ctrl.peekReady().generation, latest.generation);
  assert.equal(builder.maximum(), 1);
  ctrl.dispose();
});

test('queued requests snapshot points and same-key updates use latest coverage', async () => {
  const builder = controlledBuilder();
  const ctrl = makeController({ heightGrid: builder.heightGrid });
  ctrl.request({ focus: focusAt(10, 0) });
  await waitUntil(() => builder.jobs.length === 1);
  const focus = focusAt(11, 0);
  const points = [{ ...focus }];
  const queued = ctrl.request({ focus, requiredPoints: points });
  points[0].x = Infinity;
  points.length = 0;
  builder.jobs[0].resolve();
  await waitUntil(() => builder.jobs.length === 2);
  const latestPoints = [focusAt(12, 0)];
  const dedup = ctrl.request({ focus, requiredPoints: latestPoints });
  assert.equal(dedup.generation, queued.generation);
  latestPoints[0] = focus;
  builder.jobs[1].resolve();
  await waitUntil(() => ctrl.stats().failedKey != null);
  assert.equal(ctrl.peekReady(), null);
  assert.equal(ctrl.stats().failedKey, queued.key);
  ctrl.dispose();
});

test('an error merely mentioning abort is still a sticky failure without signal cancellation', async () => {
  const builder = controlledBuilder();
  const ctrl = makeController({ heightGrid: builder.heightGrid });
  const focus = focusAt(10, 0);
  ctrl.request({ focus });
  await waitUntil(() => builder.jobs.length === 1);
  builder.jobs[0].reject(new Error('source aborted its transaction'));
  await waitUntil(() => ctrl.stats().unsettledJobs === 0);
  assert.equal(ctrl.request({ focus }).status, 'failed');
  ctrl.dispose();
});

test('focus changes invalidate ready tokens, including return to active patch', async () => {
  const ctrl = makeController();
  const a = focusAt(10, 0);
  const b = focusAt(10.01, 0);
  const c = focusAt(10.02, 0);
  const initial = await awaitReady(ctrl, { focus: a });
  ctrl.consumeReady(initial.token);
  const old = await awaitReady(ctrl, { focus: b });
  assert.equal(ctrl.request({ focus: a }).status, 'noop');
  assert.equal(ctrl.peekReady(), null);
  assert.equal(ctrl.consumeReady(old.token), null);
  assert.equal(ctrl.stats().activeKey, initial.key);
  const newer = await awaitReady(ctrl, { focus: b });
  ctrl.request({ focus: c });
  assert.equal(ctrl.peekReady(), null);
  assert.equal(ctrl.consumeReady(newer.token), null);
  await waitUntil(() => ctrl.peekReady() != null);
  assert.throws(() => ctrl.consumeReady(newer.token), /peeked token/);
  ctrl.dispose();
});

test('requiredPoints are validated synchronously and deeply snapshotted', async () => {
  const builder = controlledBuilder();
  const ctrl = makeController({ heightGrid: builder.heightGrid });
  const focus = focusAt(10, 0);
  const point = { ...focus };
  const points = [point];
  ctrl.request({ focus, requiredPoints: points });
  point.x = Infinity;
  points.push(focusAt(11, 1));
  await waitUntil(() => builder.jobs.length === 1);
  const before = ctrl.stats();
  assert.throws(() => ctrl.request({ focus: focusAt(12, 0), requiredPoints: [{ x: NaN }] }), /finite/);
  assert.throws(() => ctrl.request({ focus, requiredPoints: new Array(1) }), /required/);
  assert.deepEqual(ctrl.stats(), before);
  assert.equal(builder.jobs[0].signal.aborted, false);
  builder.jobs[0].resolve();
  await waitUntil(() => ctrl.peekReady() != null);
  ctrl.dispose();
});

test('malformed and pre-aborted signals do not mutate existing work', async () => {
  const builder = controlledBuilder();
  const ctrl = makeController({ heightGrid: builder.heightGrid });
  ctrl.request({ focus: focusAt(10, 0) });
  await waitUntil(() => builder.jobs.length === 1);
  const before = ctrl.stats();
  const focus = focusAt(11, 0);
  assert.throws(() => ctrl.request({ focus, signal: { aborted: false, addEventListener() {} } }), /AbortSignal/);
  assert.throws(() => ctrl.request({ focus, signal: {
    aborted: false, addEventListener() { throw new Error('registration failed'); }, removeEventListener() {},
  } }), /registration failed/);
  const aborted = new AbortController();
  aborted.abort('stop');
  assert.equal(ctrl.request({ focus, signal: aborted.signal }).status, 'aborted');
  assert.deepEqual(ctrl.stats(), before);
  assert.equal(builder.jobs[0].signal.aborted, false);
  ctrl.dispose();
  builder.jobs[0].resolve();
  await waitUntil(() => ctrl.stats().unsettledJobs === 0);
});

test('external abort with arbitrary reason cannot publish or become sticky failure', async () => {
  const builder = controlledBuilder();
  const ctrl = makeController({ heightGrid: builder.heightGrid });
  const signal = new AbortController();
  const focus = focusAt(10, 0);
  ctrl.request({ focus, signal: signal.signal });
  await waitUntil(() => builder.jobs.length === 1);
  signal.abort(new Error('stop requested'));
  builder.jobs[0].resolve();
  await waitUntil(() => ctrl.stats().unsettledJobs === 0);
  assert.equal(ctrl.peekReady(), null);
  assert.equal(ctrl.stats().failedKey, null);
  ctrl.dispose();
});

test('inner threshold uses resident 256m extent, not requested 512m extent', async () => {
  const seed = makeController({ halfExtent: 256, spacing: 64 });
  const center = focusAt(15, -30);
  const candidate = await awaitReady(seed, { focus: center });
  const ctrl = makeController({ halfExtent: 512, spacing: 64, initialPatch: candidate.patch });
  assert.equal(ctrl.stats().innerRadius, 128);
  const near = candidate.patch.localToWorld({ x: 120, y: 0, z: 0 });
  assert.equal(ctrl.request({ focus: near }).status, 'noop');
  const far = candidate.patch.localToWorld({ x: 200, y: 0, z: 0 });
  assert.equal(ctrl.request({ focus: far }).status, 'loading');
  ctrl.dispose();
  seed.dispose();
});

test('active no-op and same-key ready dedup must cover latest required points', async () => {
  const ctrl = makeController();
  const focus = focusAt(10, 0);
  const candidate = await awaitReady(ctrl, { focus });
  const outside = focusAt(11, 0);
  assert.equal(ctrl.request({ focus, requiredPoints: [outside] }).status, 'loading');
  assert.equal(ctrl.consumeReady(candidate.token), null);
  await waitUntil(() => ctrl.stats().failedKey != null);
  ctrl.dispose();

  const active = makeController();
  const seed = await awaitReady(active, { focus });
  active.consumeReady(seed.token);
  assert.equal(active.request({ focus, requiredPoints: [outside] }).status, 'loading');
  active.dispose();
});

test('requiredPoints coverage accepts in-footprint actors; inner radius skips jobs', async () => {
  const seedFocus = focusAt(15, -30, 100);
  const seedFactory = HeightGrid.createGeographicPatch({
    lat: 15,
    lon: -30,
    halfExtent: 64,
    spacing: 32,
    body: BODY,
    world: World,
    sampleHeight,
  });
  const encoded = HeightGrid.encodeMeshBinary(seedFactory.mesh);
  const manifest = {
    version: 1,
    axes: seedFactory.frame.axes,
    verticalDatum: HeightGrid.VERTICAL_DATUM,
    body: BODY,
    anchor: {
      lat: seedFactory.descriptor.lat,
      lon: seedFactory.descriptor.lon,
      height: seedFactory.descriptor.anchorHeight,
    },
    frame: {
      origin: seedFactory.frame.origin,
      east: seedFactory.frame.east,
      north: seedFactory.frame.north,
      up: seedFactory.frame.up,
    },
    bounds: seedFactory.mesh.bounds,
    grid: {
      halfExtent: seedFactory.descriptor.halfExtent,
      spacing: seedFactory.descriptor.spacing,
      cells: seedFactory.descriptor.cells,
      count: seedFactory.grid.count,
    },
    mesh: {
      endian: 'little',
      vertexCount: seedFactory.mesh.vertexCount,
      triangleCount: seedFactory.mesh.triangleCount,
      positions: encoded.layout.positions,
      normals: encoded.layout.normals,
      indices: encoded.layout.indices,
    },
  };
  const initial = Runtime.load(manifest, encoded.buffer, { heightGrid: HeightGrid });
  const ctrl = makeController({
    halfExtent: 64,
    spacing: 32,
    initialPatch: initial,
  });
  const nearFocus = focusAt(15.0001, -30.0001, 100);
  const noop = ctrl.request({ focus: nearFocus, requiredPoints: [nearFocus] });
  assert.equal(noop.status, 'noop');

  // ~0.0003° ≈ 33 m — inside a 64 m half-extent centered on `far`.
  const far = focusAt(15.02, -29.98, 100);
  const actors = [far, focusAt(15.0202, -29.9798, 90)];
  const peeked = await awaitReady(ctrl, { focus: far, requiredPoints: actors });
  for (const p of actors) assert.ok(peeked.patch.queryWorld(p));
  // Do not promote until host would publish — peek alone keeps prior active.
  assert.ok(ctrl.stats().activeKey);
  assert.notEqual(ctrl.stats().activeKey, peeked.key);
  ctrl.consumeReady(peeked.token);
  assert.equal(ctrl.stats().activeKey, peeked.key);
  ctrl.dispose();
});

test('default halfExtent/spacing match Earth residency budget and stay under runtime MAX', () => {
  assert.doesNotThrow(() => Stream.create({
    world: World,
    heightGrid: HeightGrid,
    runtime: Runtime,
    body: BODY,
    sampleHeight,
    // defaults: halfExtent 512, spacing 8 → 128 cells < MAX_CELLS 512
  }));
  assert.throws(() => Stream.create({
    world: World,
    heightGrid: HeightGrid,
    runtime: Runtime,
    body: BODY,
    sampleHeight,
    halfExtent: 4096,
    spacing: 8,
  }), /MAX_LOCAL_METERS|exceed/);
});
