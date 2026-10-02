import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

function fixture(options = {}) {
  const c = vm.createContext({ window: {}, console, AbortController, setTimeout, clearTimeout,
    Float64Array, Float32Array, Uint32Array });
  for (const path of ['world', 'terrain/height-grid', 'terrain/runtime-patch',
    'terrain/regional-stream', 'terrain/patch-collection', 'terrain/lattice-residency']) {
    vm.runInContext(readFileSync(new URL(`../engine/${path}.js`, import.meta.url), 'utf8'), c);
  }
  const a = c.window;
  const body = { center: { x: 0, y: 0, z: 0 }, radius: 6371000 };
  const frame = a.EngineWorld.geographicFrame({ lat: 23, lon: 0, height: 0 }, body);
  function patch(offsetEast = 0, offsetSouth = 0) {
    const h = a.EngineTerrainHeightGrid;
    const factory = h.createGeographicPatch({ lat: 23, lon: 0, body, world: a.EngineWorld,
      halfExtent: 16, spacing: 4, sampleHeight: () => 0,
      lattice: { frame, anchorHeight: 0, offsetEast, offsetSouth } });
    const encoded = h.encodeMeshBinary(factory.mesh);
    return a.EngineTerrainRuntimePatch.load(a.EngineTerrainRegionalStream.buildManifest(factory, encoded, body, h), encoded.buffer, { heightGrid: h });
  }
  const initialPatch = patch();
  let meshes = 0;
  const calls = [];
  const controller = a.EngineTerrainLatticeResidency.create({ initialPatch,
    collection: { create(args) { meshes++; return a.EngineTerrainPatchCollection.create(args); } },
    makePatch(args) { calls.push(args); return options.makePatch ? options.makePatch(args, patch) : patch(args.offsetEast, args.offsetSouth); } });
  const point = (x, z = 0, y = 2) => initialPatch.localToWorld({ x, y, z });
  const request = (x = 0, requiredPoints = [point(x), point(0)]) => controller.request({ focus: point(x), requiredPoints });
  return { a, initialPatch, patch, point, controller, request, calls, meshes: () => meshes };
}
const tick = () => new Promise(resolve => setImmediate(resolve));
async function drain(f) {
  let last;
  for (let i = 0; i < 100; i++) {
    await tick();
    const ready = f.controller.peekReady();
    if (ready) { last = ready.patch; f.controller.consumeReady(ready.token); }
    if (!f.controller.stats().unsettledJobs && !f.controller.stats().hasReady) return last;
  }
  throw new Error('residency did not settle');
}

test('prefetches nine common-lattice chunks; steady frames never remesh', async () => {
  const f = fixture();
  f.request();
  const collection = await drain(f);
  assert.equal(f.controller.stats().residentCount, 9);
  assert.equal(f.calls.length, 8);
  assert.ok(collection.queryWorld(f.point(40, 40)));
  const count = f.meshes();
  for (let i = 0; i < 120; i++) f.request();
  assert.equal(f.meshes(), count);
  assert.equal(f.calls.length, 8);
  f.controller.dispose();
});

test('collection exposes a copied common anchor and rejects ambiguous geographic metadata', () => {
  const f = fixture();
  const right = f.patch(32);
  const entries = [{ patch: f.initialPatch, offsetEast: 0, offsetSouth: 0 },
    { patch: right, offsetEast: 32, offsetSouth: 0 }];
  const collection = f.a.EngineTerrainPatchCollection.create({ entries, referenceFrame: f.initialPatch.frame });
  assert.deepEqual({ ...collection.anchor }, { ...f.initialPatch.anchor });
  collection.anchor.lat = 24;
  assert.equal(f.initialPatch.anchor.lat, 23);
  right.anchor.lat = 24;
  assert.throws(() => f.a.EngineTerrainPatchCollection.create({ entries, referenceFrame: f.initialPatch.frame }), /anchor mismatch/);
});

test('retains remote occupied props when moving the neighborhood, evicts only unoccupied chunks', async () => {
  const f = fixture();
  f.request(); await drain(f);
  f.request(128);
  const collection = await drain(f);
  assert.equal(f.controller.stats().residentCount, 10);
  assert.ok(collection.queryWorld(f.point(0)), 'original house remains covered');
  assert.ok(collection.queryWorld(f.point(128)), 'moving player remains covered');
  assert.equal(collection.queryWorld(f.point(-32)), null, 'unoccupied old neighbor evicted');
  assert.ok(f.controller.stats().cachedCount <= 32);
  f.controller.dispose();
});

test('advisory abort never frees an unsettled mesher slot', async () => {
  const pending = [];
  const f = fixture({ makePatch(args, patch) {
    return new Promise(resolve => pending.push({ args, resolve: () => resolve(patch(args.offsetEast, args.offsetSouth)) }));
  } });
  f.request(); await tick();
  assert.equal(pending.length, 1);
  f.request(128);
  assert.equal(pending[0].args.signal.aborted, true);
  await tick();
  assert.equal(f.controller.stats().unsettledJobs, 1);
  assert.equal(pending.length, 1);
  pending[0].resolve(); await tick();
  assert.equal(pending.length, 2);
  assert.equal(f.controller.peekReady(), null, 'stale completion not published');
  f.controller.dispose();
  pending[1].resolve(); await tick();
  assert.equal(f.controller.stats().unsettledJobs, 0);
});

test('failed asset keys are bounded and are not retried every frame', async () => {
  const f = fixture({ makePatch() { throw new Error('missing asset'); } });
  f.request(); await drain(f);
  assert.equal(f.calls.length, 8);
  assert.equal(f.controller.stats().failedCount, 8);
  for (let i = 0; i < 120; i++) f.request();
  await tick();
  assert.equal(f.calls.length, 8);
  assert.match(f.controller.stats().error, /missing asset/);
  assert.equal(f.controller.stats().residentCount, 1);
  f.controller.dispose();
});

test('explicit retry recovers transient asset failures without automatic per-frame retries', async () => {
  let fail = true;
  const f = fixture({ makePatch(args, patch) {
    if (fail) throw new Error('temporary HTTP failure');
    return patch(args.offsetEast, args.offsetSouth);
  } });
  f.request(); await drain(f);
  assert.equal(f.controller.stats().residentCount, 1);
  fail = false;
  f.controller.retryFailed(); await drain(f);
  assert.equal(f.controller.stats().residentCount, 9);
  assert.equal(f.controller.stats().failedCount, 0);
  f.controller.dispose();
});

test('full occupied footprints retain interior chunks, not just their vertices', async () => {
  const f = fixture();
  const corners = [-32, 32].flatMap(x => [-32, 32].map(z => f.point(x, z)));
  f.controller.request({ focus: f.point(64), requiredPoints: [...corners, f.point(64)],
    requiredFootprints: [{ minX: -32, minZ: -32, maxX: 32, maxZ: 32 }] });
  const collection = await drain(f);
  assert.equal(f.controller.stats().residentCount, 15);
  for (const x of [-32, 0, 32]) for (const z of [-32, 0, 32]) assert.ok(collection.queryWorld(f.point(x, z)));
  assert.equal(f.controller.request({ focus: f.point(0), requiredPoints: [],
    requiredFootprints: [{ minX: -100, minZ: -100, maxX: 100, maxZ: 100 }] }).status, 'failed');
  assert.equal(f.controller.stats().residentCount, 15, 'over-budget footprint never evicts occupied collider');
  f.controller.dispose();
});

test('live coverage and neighborhood changes invalidate stale ready snapshots', async () => {
  const f = fixture();
  f.request(); await tick();
  const ready = f.controller.peekReady();
  assert.ok(ready);
  f.request(128);
  assert.throws(() => f.controller.consumeReady(ready.token), /stale/);
  const collection = await drain(f);
  assert.ok(collection.queryWorld(f.point(0)) && collection.queryWorld(f.point(128)));
  f.controller.dispose();
});

test('regional/budget failure retains old membership and prevents unsafe publication', async () => {
  const f = fixture();
  f.request(); await drain(f);
  assert.equal(f.request(5000).status, 'failed');
  assert.equal(f.controller.peekReady(), null);
  assert.equal(f.controller.stats().residentCount, 9);
  assert.throws(() => f.request(0, [{ x: NaN, y: 0, z: 0 }]), /finite/);
  f.controller.dispose();
});

test('swept guard respects sphere extent, preserves vertical motion and does not tunnel over gaps', () => {
  const f = fixture();
  const guard = f.a.EngineTerrainLatticeResidency.constrainMotion;
  const single = guard(f.initialPatch, f.point(0), f.point(30, 0, 8), 1);
  assert.ok(Math.abs(f.initialPatch.worldToLocal(single.point).x - 14.999) < 1e-7);
  assert.ok(Math.abs(f.initialPatch.worldToLocal(single.point).y - 8) < 1e-7);
  const adjacent = f.a.EngineTerrainPatchCollection.create({ referenceFrame: f.initialPatch.frame,
    entries: [{ patch: f.initialPatch, offsetEast: 0, offsetSouth: 0 },
      { patch: f.patch(32), offsetEast: 32, offsetSouth: 0 }] });
  assert.equal(guard(adjacent, f.point(0), f.point(32), 1).fraction, 1);
  const disconnected = f.a.EngineTerrainPatchCollection.create({ referenceFrame: f.initialPatch.frame,
    entries: [{ patch: f.initialPatch, offsetEast: 0, offsetSouth: 0 },
      { patch: f.patch(64), offsetEast: 64, offsetSouth: 0 }] });
  assert.ok(guard(disconnected, f.point(0), f.point(64), 1).fraction < 0.25);
  const downhill = guard(f.initialPatch, f.point(0, 0, 1), f.point(30, 0, -10), 1);
  const local = f.initialPatch.worldToLocal(downhill.point);
  assert.ok(local.y >= f.initialPatch.queryLocal(local.x, local.z).height + 1);
  assert.equal(downhill.lifted, true, 'rollback rechecks support instead of retaining underground endpoint');
});

test('blocked sphere clearance follows finite triangles on steep slopes and ridges', () => {
  const f = fixture();
  function terrain(height) {
    const positions = f.initialPatch.mesh.positions.slice();
    let min = Infinity, max = -Infinity;
    for (let i = 0; i < positions.length; i += 3) {
      positions[i + 1] = height(positions[i], positions[i + 2]);
      min = Math.min(min, positions[i + 1]); max = Math.max(max, positions[i + 1]);
    }
    return f.a.EngineTerrainRuntimePatch.createAuthored({ body: f.initialPatch.body,
      anchor: f.initialPatch.anchor, frame: f.initialPatch.frame,
      grid: { halfExtent: 16, spacing: 4, cells: 8 },
      mesh: { positions, indices: f.initialPatch.mesh.indices,
        bounds: { min: { x: -16, y: min, z: -16 }, max: { x: 16, y: max, z: 16 } } } });
  }
  const slope = terrain(x => -x);
  const result = f.a.EngineTerrainLatticeResidency.constrainMotion(slope,
    slope.localToWorld({ x: 0, y: 2, z: 0 }), slope.localToWorld({ x: 30, y: -100, z: 0 }), 1);
  const p = slope.worldToLocal(result.point);
  assert.ok((p.y + p.x) / Math.SQRT2 >= 1, 'actual normal clearance, not merely vertical radius');
  assert.ok(Math.abs(f.a.EngineTerrainLatticeResidency.sphereSupportHeight(slope, 0, 0, 1) - Math.SQRT2) < 1e-10);
  const ridge = terrain(x => -Math.abs(x));
  assert.ok(Math.abs(f.a.EngineTerrainLatticeResidency.sphereSupportHeight(ridge, 0, 0, 1) - 1) < 1e-10,
    'finite ridge edges do not extend neighboring planes to false sqrt(2) support');
  const trough = terrain(x => Math.abs(x));
  assert.ok(Math.abs(f.a.EngineTerrainLatticeResidency.sphereSupportHeight(trough, 0, 0, 1) - Math.SQRT2) < 1e-10,
    'adjacent faces contribute clearance beyond the center triangle');
});
