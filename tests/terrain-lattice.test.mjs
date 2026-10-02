import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const context = vm.createContext({ window: {}, Math });
for (const file of ['world', 'terrain/height-grid']) {
  vm.runInContext(readFileSync(new URL(`../engine/${file}.js`, import.meta.url), 'utf8'), context);
}
const world = context.window.EngineWorld;
const terrain = context.window.EngineTerrainHeightGrid;
const radius = 6371000;
const axes = ['x', 'y', 'z'];
const plain = (value) => JSON.parse(JSON.stringify(value));
const bytes = (patch) => Buffer.from(terrain.encodeMeshBinary(patch.mesh).buffer);

test('body-relative lattice sampling keeps full nonlinear DEM binary identical at 1e12', () => {
  for (const offsetEast of [0, 512]) {
    const local = terrain.createGeographicPatch(options({ lat: 23, lon: 37, offsetEast, demScale: 1 }));
    const distant = terrain.createGeographicPatch(options({ lat: 23, lon: 37, offsetEast, demScale: 1,
      center: { x: 1e12, y: -1e12, z: 1e12 } }));
    assert.deepEqual(bytes(distant), bytes(local));
  }
});

function options({ lat = 0, lon = 0, center = { x: 0, y: -radius, z: 0 },
  offsetEast = 0, offsetSouth = 0, demScale = 1 } = {}) {
  const body = { center, radius };
  const sampleHeight = (a, b) => {
    const height = 300 + 4 * Math.sin((a - lat) * 100)
      + 3 * Math.cos((b - lon) * 120) + 2 * Math.sin((a - lat) * (b - lon) * 10000);
    return demScale === 1 ? height : 300 + demScale * (height - 300);
  };
  const anchorHeight = sampleHeight(lat, lon);
  const frame = world.geographicFrame({ lat, lon, height: anchorHeight }, body);
  return { world, body, lat, lon, halfExtent: 256, spacing: 8, sampleHeight,
    lattice: { frame, anchorHeight, offsetEast, offsetSouth } };
}

function pointFromFrame(patch, vertex) {
  const [east, y, south] = patch.mesh.positions.slice(vertex * 3, vertex * 3 + 3);
  const point = {};
  for (const axis of axes) {
    point[axis] = patch.frame.origin[axis] + east * patch.frame.east[axis]
      - south * patch.frame.north[axis] + y * patch.frame.up[axis];
  }
  return point;
}

function pointFromReference(patch, vertex) {
  const [east, y, south] = patch.mesh.positions.slice(vertex * 3, vertex * 3 + 3);
  const { referenceFrame: frame, offsetEast, offsetSouth } = patch.descriptor.lattice;
  const point = {};
  for (const axis of axes) {
    point[axis] = frame.origin[axis] + (east + offsetEast) * frame.east[axis]
      + (-(south + offsetSouth)) * frame.north[axis] + y * frame.up[axis];
  }
  return point;
}

function ulp(value) {
  return 2 ** (Math.floor(Math.log2(Math.abs(value))) - 52);
}

for (const scenario of [
  { name: 'ordinary axis-aligned anchor', config: {}, exactWorld: true },
  { name: 'ordinary oblique anchor', config: { lat: 23, lon: 37 }, exactWorld: false },
  { name: 'oblique anchor translated to 1e12m',
    // Shallow nonlinear relief avoids the existing 1e-8 convergence guard
    // oscillating as true worldToGeodetic samples quantize at this origin scale.
    config: { lat: 23, lon: 37, center: { x: 1e12, y: -1e12, z: 1e12 }, demScale: 0.001 }, exactWorld: false },
]) {
  test(`adjacent east patches share nonlinear DEM seam: ${scenario.name}`, () => {
    const base = options(scenario.config);
    const a = terrain.createGeographicPatch(base);
    const b = terrain.createGeographicPatch({ ...base, lattice: { ...base.lattice, offsetEast: 512 } });
    assert.equal(a.grid.count, 65);
    for (let j = 0; j < a.grid.count; j++) {
      const ai = j * a.grid.count + a.grid.cells;
      const bi = j * b.grid.count;
      assert.equal(a.grid.heights[ai], b.grid.heights[bi], 'seam Y must be bit-equivalent');
      assert.deepEqual(plain(a.grid.geos[ai]), plain(b.grid.geos[bi]));
      const canonicalA = pointFromReference(a, ai);
      const canonicalB = pointFromReference(b, bi);
      assert.deepEqual(canonicalA, canonicalB, 'base-anchor world positions must be bit-equivalent');
      const pa = pointFromFrame(a, ai);
      const pb = pointFromFrame(b, bi);
      for (const axis of axes) {
        if (scenario.exactWorld) assert.equal(pa[axis], pb[axis]);
        else {
          assert.ok(Math.abs(pa[axis] - pb[axis]) <= ulp(canonicalA[axis]), `${axis}: seam exceeds one f64 ULP`);
          assert.ok(Math.abs(pb[axis] - canonicalB[axis]) <= ulp(canonicalB[axis]), `${axis}: output exceeds one f64 ULP`);
        }
      }
    }
    assert.notEqual(a.grid.heights[a.grid.cells], a.grid.heights[a.grid.cells * a.grid.count + a.grid.cells]);
  });
}

test('local grid stays symmetric; global XZ drives sag and true geographic sampling', () => {
  const opts = options({ lat: 23, lon: 37, offsetEast: 512, offsetSouth: -512 });
  const patch = terrain.createGeographicPatch(opts);
  assert.equal(patch.grid.minX, -256);
  assert.equal(patch.grid.minZ, -256);
  assert.deepEqual(plain(patch.descriptor.lattice.referenceAnchor), { lat: 23, lon: 37, height: 303 });
  assert.equal(patch.descriptor.lattice.outputOrigin, 'laterally-shifted-reference-origin');
  assert.equal(patch.descriptor.anchorHeight, 303);
  assert.equal(patch.verticalDatum, terrain.VERTICAL_DATUM);
  assert.equal(patch.descriptor.verticalDatum.input, 'terrarium-orthometric-mixed');
  for (const name of ['east', 'north', 'up']) {
    assert.deepEqual(plain(patch.frame[name]), plain(opts.lattice.frame[name]));
  }
  for (const axis of axes) {
    assert.equal(patch.frame.origin[axis], opts.lattice.frame.origin[axis]
      + 512 * opts.lattice.frame.east[axis] - (-512) * opts.lattice.frame.north[axis]);
  }
  assert.notDeepEqual(plain(patch.frame.origin), plain(opts.lattice.frame.origin));
  for (let j = 0; j < patch.grid.count; j++) {
    for (let i = 0; i < patch.grid.count; i++) {
      const vertex = j * patch.grid.count + i;
      const x = -256 + i * 8;
      const z = -256 + j * 8;
      assert.equal(patch.mesh.positions[vertex * 3], x);
      assert.equal(patch.mesh.positions[vertex * 3 + 2], z);
      const q = (x + 512) ** 2 + (z - 512) ** 2;
      const r = radius + patch.grid.geos[vertex].demHeight;
      const expected = patch.grid.geos[vertex].demHeight - 303 - q / (r + Math.sqrt(r * r - q));
      assert.equal(patch.grid.heights[vertex], expected);
      assert.equal(patch.sampleMeshHeight(x, z), patch.grid.heights[vertex]);
      const geo = world.worldToGeodetic(pointFromReference(patch, vertex), opts.body);
      assert.ok(Math.abs(geo.lat - patch.grid.geos[vertex].lat) < 1e-11);
      assert.ok(Math.abs(geo.lon - patch.grid.geos[vertex].lon) < 1e-11);
    }
  }
});

test('south-adjacent patches also have bit-equivalent shared samples', () => {
  const opts = options({ lat: -40, lon: 179.999, offsetEast: -512 });
  const a = terrain.createGeographicPatch(opts);
  const b = terrain.createGeographicPatch({ ...opts, lattice: { ...opts.lattice, offsetSouth: 512 } });
  for (let i = 0; i < a.grid.count; i++) {
    const ai = a.grid.cells * a.grid.count + i;
    assert.equal(a.grid.heights[ai], b.grid.heights[i]);
    assert.deepEqual(pointFromReference(a, ai), pointFromReference(b, i));
  }
});

test('explicit lattice height is a shared reference, not a sampled DEM height or new tangent anchor', () => {
  const opts = options({ lat: 23, lon: 37, offsetEast: 512 });
  const anchorHeight = 280;
  const frame = world.geographicFrame({ lat: opts.lat, lon: opts.lon, height: anchorHeight }, opts.body);
  const patch = terrain.createGeographicPatch({ ...opts,
    lattice: { ...opts.lattice, anchorHeight, frame } });
  assert.equal(patch.descriptor.anchorHeight, anchorHeight);
  assert.equal(patch.descriptor.lattice.referenceAnchor.height, anchorHeight);
  const vertex = (patch.grid.count ** 2 - 1) / 2;
  const demHeight = patch.grid.geos[vertex].demHeight;
  const r = radius + demHeight;
  const expected = demHeight - anchorHeight - 512 ** 2 / (r + Math.sqrt(r * r - 512 ** 2));
  assert.equal(patch.grid.heights[vertex], expected);
  assert.ok(patch.grid.heights[vertex] > 20);
  const shiftedGeo = world.worldToGeodetic(patch.frame.origin, opts.body);
  const newTangent = world.geographicFrame(shiftedGeo, opts.body);
  assert.notDeepEqual(plain(patch.frame.up), plain(newTangent.up));
  assert.deepEqual(plain(patch.frame.up), plain(frame.up));
});

test('lattice sync/async share binary output, samples, and explicit unsampled anchor height', async () => {
  const opts = options({ lat: 23, lon: 37, offsetEast: 512 });
  const syncCalls = [];
  const asyncCalls = [];
  const sync = terrain.createGeographicPatch({ ...opts, sampleHeight(lat, lon) {
    syncCalls.push([lat, lon]);
    return opts.sampleHeight(lat, lon);
  } });
  let checkpoints = 0;
  const asyncPatch = await terrain.createGeographicPatchAsync({ ...opts,
    sampleHeight: async (lat, lon) => {
      asyncCalls.push([lat, lon]);
      return opts.sampleHeight(lat, lon);
    }, yieldControl: async () => { checkpoints++; } });
  assert.deepEqual(bytes(sync), bytes(asyncPatch));
  assert.deepEqual(syncCalls, asyncCalls);
  assert.notDeepEqual(syncCalls[0], [opts.lat, opts.lon], 'explicit anchor must not trigger a DEM anchor request');
  assert.deepEqual(plain(sync.descriptor), plain(asyncPatch.descriptor));
  assert.deepEqual(plain(sync.grid.geos), plain(asyncPatch.grid.geos));
  assert.ok(checkpoints > 0);
});

test('legacy non-lattice binary remains identical to pre-change fixture', () => {
  const { lattice, ...opts } = options({ lat: 23, lon: 37 });
  const patch = terrain.createGeographicPatch(opts);
  assert.equal(createHash('sha256').update(bytes(patch)).digest('hex'),
    '7705e0adcd98f918028b95acec4a78bba4a9fb114e4f8209a2760b710fdf1184');
  assert.equal(Object.hasOwn(patch.descriptor, 'lattice'), false);
  assert.deepEqual(bytes(patch), bytes(terrain.createGeographicPatch({ ...opts, lattice })));
});

test('invalid, non-unit, rotated, shifted and out-of-region lattice inputs fail before sampling', async () => {
  const opts = options({ lat: 23, lon: 37 });
  const alteredFrame = (name, axis, amount) => {
    const frame = plain(opts.lattice.frame);
    frame[name][axis] += amount;
    return frame;
  };
  const cases = [null, {}, { ...opts.lattice, anchorHeight: NaN },
    { ...opts.lattice, anchorHeight: -radius },
    { ...opts.lattice, offsetEast: Infinity }, { ...opts.lattice, offsetSouth: NaN },
    { ...opts.lattice, offsetEast: 3841 }, { ...opts.lattice, offsetSouth: -3841 },
    { ...opts.lattice, frame: alteredFrame('origin', 'x', 0.01) },
    { ...opts.lattice, frame: alteredFrame('east', 'x', 1e-7) },
    { ...opts.lattice, frame: alteredFrame('north', 'z', 1e-7) },
    { ...opts.lattice, frame: world.geographicFrame({ lat: 23.001, lon: 37, height: 303 }, opts.body) },
    { ...opts.lattice, frame: world.geographicFrame({ lat: 23, lon: 37, height: 304 }, opts.body) }];
  let calls = 0;
  for (const lattice of cases) {
    const invalid = { ...opts, lattice, sampleHeight: () => { calls++; return 303; } };
    assert.throws(() => terrain.createGeographicPatch(invalid), /lattice/);
    await assert.rejects(terrain.createGeographicPatchAsync(invalid), /lattice/);
  }
  assert.equal(calls, 0);
  const far = options({ center: { x: 1e12, y: 1e12, z: 1e12 } });
  const frame = plain(far.lattice.frame);
  frame.origin.x += 0.01;
  assert.throws(() => terrain.createGeographicPatch({ ...far, lattice: { ...far.lattice, frame } }), /anchor frame/);
});

test('regional footprint boundary is inclusive and f64 frame noise is accepted', () => {
  const opts = options({ offsetEast: 3840, offsetSouth: -3840 });
  const frame = plain(opts.lattice.frame);
  frame.east.x += Number.EPSILON;
  const patch = terrain.createGeographicPatch({ ...opts, lattice: { ...opts.lattice, frame } });
  assert.equal(patch.mesh.vertexCount, 4225);
  assert.equal(patch.frame.east.x, frame.east.x);
  assert.throws(() => terrain.createGeographicPatch({ ...opts,
    lattice: { ...opts.lattice, offsetEast: 3840 + 1e-8 } }), /footprint/);
});
