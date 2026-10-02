import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const context = vm.createContext({ window: {}, Math });
for (const file of ['world', 'terrain/height-grid', 'terrain/runtime-patch']) {
  vm.runInContext(readFileSync(new URL(`../engine/${file}.js`, import.meta.url), 'utf8'), context);
}
const world = context.window.EngineWorld;
const T = context.window.EngineTerrainHeightGrid;
const R = context.window.EngineTerrainRuntimePatch;

test('world and local ray entry points validate direction in their input coordinate space', () => {
  const patch = makePatch({});
  const encoded = T.encodeMeshBinary(patch.mesh);
  const manifest = manifestFrom(patch, encoded);
  manifest.frame.up = Object.fromEntries(Object.entries(manifest.frame.up).map(([k, v]) => [k, v * (1 + 5e-6)]));
  const runtime = R.load(manifest, encoded.buffer);
  const origin = runtime.localToWorld({ x: 0, y: 50, z: 0 });
  const dir = Object.fromEntries(Object.entries(patch.frame.up).map(([k, v]) => [k, -v]));
  assert.doesNotThrow(() => runtime.intersectRay(origin, dir, 0, 200));
  const short = Object.fromEntries(Object.entries(dir).map(([k, v]) => [k, v / (1 + 5e-6)]));
  assert.throws(() => runtime.intersectRay(origin, short, 0, 200), /normalized/);
  assert.throws(() => runtime.intersectLocalRay({ x: 0, y: 50, z: 0 }, { x: 0, y: -0.999995, z: 0 }, 0, 200), /normalized/);
});

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b} (tol ${tol})`);
const near3 = (p, q, tol = 1e-8) => {
  near(p.x, q.x, tol);
  near(p.y, q.y, tol);
  near(p.z, q.z, tol);
};

function makePatch(opts) {
  const radius = opts.radius ?? 6371000;
  const center = opts.center ?? { x: 0, y: -radius, z: 0 };
  return T.createGeographicPatch({
    lat: opts.lat ?? 23,
    lon: opts.lon ?? 10,
    halfExtent: opts.halfExtent ?? 64,
    spacing: opts.spacing ?? 32,
    body: { center, radius, geodeticModel: 'sphere' },
    world,
    sampleHeight: opts.sampleHeight ?? ((lat, lon) => 100 + (lat - 23) * 200 + lon * 50),
  });
}

function manifestFrom(patch, encoded, extra = {}) {
  return {
    version: extra.version ?? 1,
    axes: extra.axes ?? patch.frame.axes,
    verticalDatum: extra.verticalDatum ?? T.VERTICAL_DATUM,
    body: extra.body ?? patch.descriptor.body,
    anchor: extra.anchor ?? {
      lat: patch.descriptor.lat,
      lon: patch.descriptor.lon,
      height: patch.descriptor.anchorHeight,
    },
    frame: extra.frame ?? {
      origin: patch.frame.origin,
      east: patch.frame.east,
      north: patch.frame.north,
      up: patch.frame.up,
    },
    bounds: extra.bounds ?? patch.mesh.bounds,
    grid: extra.grid ?? {
      halfExtent: patch.descriptor.halfExtent,
      spacing: patch.descriptor.spacing,
      cells: patch.descriptor.cells,
      count: patch.grid.count,
    },
    mesh: extra.mesh ?? {
      endian: 'little',
      vertexCount: patch.mesh.vertexCount,
      triangleCount: patch.mesh.triangleCount,
      positions: encoded.layout.positions,
      normals: encoded.layout.normals,
      indices: encoded.layout.indices,
    },
  };
}

function loadCooked(patch, extra) {
  const encoded = T.encodeMeshBinary(patch.mesh);
  const runtime = R.load(manifestFrom(patch, encoded, extra), encoded.buffer);
  return { runtime, encoded, patch };
}

function barycentricOnFirstTri(patch, weights = [0.2, 0.3, 0.5]) {
  const ids = [patch.mesh.indices[0], patch.mesh.indices[1], patch.mesh.indices[2]];
  const point = { x: 0, y: 0, z: 0 };
  for (let axis of ['x', 'y', 'z']) {
    const ai = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
    point[axis] = 0;
    for (let k = 0; k < 3; k++) point[axis] += weights[k] * patch.mesh.positions[ids[k] * 3 + ai];
  }
  return { ids, point };
}

test('synthetic slope and curvature: local height/normal, outside is null', () => {
  const sloped = makePatch({
    lat: 12,
    lon: -40,
    halfExtent: 96,
    spacing: 32,
    sampleHeight: (lat, lon) => 400 + (lat - 12) * 80000 + lon * 200,
  });
  const { runtime } = loadCooked(sloped);
  const q0 = runtime.queryLocal(0, 0);
  assert.ok(q0);
  near(q0.height, sloped.sampleMeshHeight(0, 0), 1e-9);
  near(Math.hypot(q0.normal.x, q0.normal.y, q0.normal.z), 1, 1e-9);
  assert.ok(q0.normal.y > 0);
  const interior = runtime.queryLocal(20, -10);
  near(interior.height, sloped.sampleMeshHeight(20, -10), 1e-9);
  assert.equal(runtime.queryLocal(96.01, 0), null);
  assert.equal(runtime.queryLocal(0, -96.01), null);
  assert.equal(runtime.queryLocal(Number.NaN, 0), null);
  assert.notEqual(runtime.queryLocal(96.01, 0), 0);

  const curved = makePatch({
    lat: 0,
    lon: 0,
    halfExtent: 128,
    spacing: 32,
    sampleHeight: () => 80,
  });
  const { runtime: rc } = loadCooked(curved);
  const corner = rc.queryLocal(128, 128);
  assert.ok(corner);
  const r = 6371000 + 80;
  const expectedY = -(128 * 128 + 128 * 128) / (r + Math.sqrt(r * r - 2 * 128 * 128));
  near(corner.height, expectedY, 1e-8);
  assert.ok(Math.abs(corner.height) > 1e-4);
});

test('world surface query and f64 subtract round-trip; no Earth singleton', () => {
  const bodyCenter = { x: 4e6, y: -5e6, z: 2e6 };
  const patch = makePatch({ center: bodyCenter, lat: -15, lon: 110, halfExtent: 64, spacing: 32 });
  const { runtime } = loadCooked(patch);
  const local = { x: 12, y: runtime.queryLocal(12, -8).height, z: -8 };
  const w = runtime.localToWorld(local);
  const back = runtime.worldToLocal(w);
  near3(back, local, 1e-8);
  const surface = runtime.queryWorld({
    x: w.x + patch.frame.up.x * 30,
    y: w.y + patch.frame.up.y * 30,
    z: w.z + patch.frame.up.z * 30,
  });
  assert.ok(surface);
  near3(surface.point, w, 1e-6);
  near(Math.hypot(surface.normal.x, surface.normal.y, surface.normal.z), 1, 1e-6);
  assert.equal(runtime.queryWorld(runtime.localToWorld({ x: 90, y: 0, z: 0 })), null);
  assert.equal(runtime.mesh.positions, runtime.mesh.positions);
  assert.equal(runtime.transform.axes.z, 'south');
  near3(runtime.transform.south, {
    x: -patch.frame.north.x,
    y: -patch.frame.north.y,
    z: -patch.frame.north.z,
  });
  assert.notEqual(runtime.body.center.x, 0);
});

test('true triangle query consistency with barycentric Y', () => {
  const patch = makePatch({
    halfExtent: 64,
    spacing: 32,
    sampleHeight: (lat, lon) => 250 + (lat - 23) * 120000 + (lon - 10) * 80000,
  });
  const { runtime } = loadCooked(patch);
  const { point } = barycentricOnFirstTri(patch, [0.25, 0.35, 0.4]);
  const q = runtime.queryLocal(point.x, point.z);
  assert.ok(q);
  near(q.height, point.y, 1e-8);
  const w = runtime.localToWorld({ x: point.x, y: point.y, z: point.z });
  const s = runtime.queryWorld(w);
  near(s.height, point.y, 1e-8);
  near3(s.point, w, 1e-7);
});

test('grid-walk ray hits edges/diagonals, misses, up and down; not a base sphere', () => {
  const patch = makePatch({
    lat: 5,
    lon: 5,
    halfExtent: 64,
    spacing: 16,
    sampleHeight: () => 40,
  });
  const { runtime } = loadCooked(patch);
  const origin = runtime.localToWorld({ x: 0, y: 40, z: 0 });
  const down = {
    x: -patch.frame.up.x,
    y: -patch.frame.up.y,
    z: -patch.frame.up.z,
  };
  const hitDown = runtime.intersectRay(origin, down, 0, 80);
  assert.ok(hitDown);
  near(hitDown.t, 40, 2e-4);
  near(hitDown.distance, hitDown.t, 0);
  const q = runtime.queryLocal(0, 0);
  near(hitDown.localPoint.y, q.height, 2e-4);
  assert.ok(hitDown.trianglesTested < patch.mesh.triangleCount, 'must not scan every triangle');

  const below = runtime.localToWorld({ x: 8, y: -20, z: 8 });
  const up = { x: patch.frame.up.x, y: patch.frame.up.y, z: patch.frame.up.z };
  const hitUp = runtime.intersectRay(below, up, 0, 80);
  assert.ok(hitUp);
  near(hitUp.localPoint.x, 8, 1e-4);
  near(hitUp.localPoint.z, 8, 1e-4);

  const edgeLocal = { x: 0, y: 30, z: -64 };
  const edgeO = runtime.localToWorld(edgeLocal);
  const hitEdge = runtime.intersectRay(edgeO, down, 0, 80);
  assert.ok(hitEdge);
  near(hitEdge.localPoint.z, -64, 1e-3);

  const diag = runtime.localToWorld({ x: 16, y: 25, z: 16 });
  const hitDiag = runtime.intersectRay(diag, down, 0, 80);
  assert.ok(hitDiag);

  const missHigh = runtime.localToWorld({ x: 0, y: 50, z: 0 });
  const east = { x: patch.frame.east.x, y: patch.frame.east.y, z: patch.frame.east.z };
  assert.equal(runtime.intersectRay(missHigh, east, 0, 200), null);

  const missAside = runtime.localToWorld({ x: 200, y: 10, z: 0 });
  assert.equal(runtime.intersectRay(missAside, down, 0, 100), null);

  assert.throws(() => runtime.intersectRay(origin, down, 0, Number.POSITIVE_INFINITY), /tMax|finite/);
  assert.throws(() => runtime.intersectRay(origin, { x: 2, y: 0, z: 0 }, 0, 10), /normalized/);
});

test('translated and 1AU frame origins agree in local space', () => {
  const sampleHeight = (lat, lon) => 90 + 0.25 * lat;
  const a = makePatch({
    lat: 40,
    lon: -70,
    halfExtent: 64,
    spacing: 32,
    center: { x: 1e6, y: -6371000, z: -2e6 },
    sampleHeight,
  });
  const b = makePatch({
    lat: 40,
    lon: -70,
    halfExtent: 64,
    spacing: 32,
    center: { x: 149597870700, y: 0, z: 0 },
    sampleHeight,
  });
  const ra = loadCooked(a).runtime;
  const rb = loadCooked(b).runtime;
  for (const [x, z] of [[0, 0], [32, -32], [-64, 64], [16, 8]]) {
    const qa = ra.queryLocal(x, z);
    const qb = rb.queryLocal(x, z);
    near(qa.height, qb.height, 4e-5);
    near3(qa.normal, qb.normal, 2e-4);
  }
  const wa = ra.localToWorld({ x: 8, y: ra.queryLocal(8, 4).height, z: 4 });
  const wb = rb.localToWorld({ x: 8, y: rb.queryLocal(8, 4).height, z: 4 });
  const da = ra.worldToLocal(wa);
  const db = rb.worldToLocal(wb);
  near3(da, db, 4e-5);
  const hitA = ra.intersectRay(
    ra.localToWorld({ x: 8, y: 20, z: 4 }),
    { x: -a.frame.up.x, y: -a.frame.up.y, z: -a.frame.up.z },
    0,
    80
  );
  const hitB = rb.intersectRay(
    rb.localToWorld({ x: 8, y: 20, z: 4 }),
    { x: -b.frame.up.x, y: -b.frame.up.y, z: -b.frame.up.z },
    0,
    80
  );
  near(hitA.t, hitB.t, 4e-4);
  near3(hitA.localPoint, hitB.localPoint, 4e-4);
});

test('malformed binary and manifest are rejected', () => {
  const patch = makePatch({ halfExtent: 64, spacing: 32, sampleHeight: () => 12 });
  const encoded = T.encodeMeshBinary(patch.mesh);
  const good = manifestFrom(patch, encoded);

  const nanBuf = encoded.buffer.slice(0);
  new DataView(nanBuf).setFloat64(8, Number.NaN, true);
  assert.throws(() => R.load(good, nanBuf), /NaN|non-finite/);

  const huge = manifestFrom(patch, encoded, {
    grid: { halfExtent: 4096, spacing: 4, cells: 2048, count: 2049 },
    mesh: {
      ...good.mesh,
      vertexCount: 2049 * 2049,
      triangleCount: 2048 * 2048 * 2,
    },
  });
  assert.throws(() => R.load(huge, encoded.buffer), /huge grid|exceeds/);

  const reversed = manifestFrom(patch, encoded, {
    frame: {
      origin: patch.frame.origin,
      east: patch.frame.east,
      north: { x: -patch.frame.north.x, y: -patch.frame.north.y, z: -patch.frame.north.z },
      up: patch.frame.up,
    },
  });
  assert.throws(() => R.load(reversed, encoded.buffer), /right-handed|orthonormal|south/);

  const outPos = new Float64Array(patch.mesh.positions);
  outPos[0] = 9000;
  const outEnc = T.encodeMeshBinary({
    positions: outPos,
    normals: patch.mesh.normals,
    indices: patch.mesh.indices,
  });
  assert.throws(() => R.load(manifestFrom(patch, outEnc, {
    bounds: {
      min: { x: 9000, y: patch.mesh.bounds.min.y, z: patch.mesh.bounds.min.z },
      max: { x: Math.max(9000, patch.mesh.bounds.max.x), y: patch.mesh.bounds.max.y, z: patch.mesh.bounds.max.z },
    },
  }), outEnc.buffer), /out of local|regular local grid|range/);

  const badIdx = Uint32Array.from(patch.mesh.indices);
  badIdx[0] = 999999;
  const idxEnc = T.encodeMeshBinary({
    positions: patch.mesh.positions,
    normals: patch.mesh.normals,
    indices: badIdx,
  });
  assert.throws(() => R.load(manifestFrom(patch, idxEnc), idxEnc.buffer), /index out of range/);

  const differentTopology = Uint32Array.from(patch.mesh.indices);
  differentTopology[0] = differentTopology[3];
  const topologyEnc = T.encodeMeshBinary({ ...patch.mesh, indices: differentTopology });
  assert.throws(() => R.load(manifestFrom(patch, topologyEnc), topologyEnc.buffer), /topology/);

  assert.throws(() => R.load({ ...good, version: 2 }, encoded.buffer), /version/);
  assert.throws(() => R.load({ ...good, body: { ...good.body, geodeticModel: 'wgs84' } }, encoded.buffer), /sphere/);
  assert.throws(() => R.load({ ...good, axes: { x: 'east', y: 'up', z: 'north' } }, encoded.buffer), /axes/);
});

// Plane intersection + barycentric containment is independent of runtime's
// Moller-Trumbore and visits every triangle, including shared grid edges.
function referenceRay(mesh, o, d, tMin, tMax) {
  const sub = (a, b) => a.map((v, i) => v - b[i]);
  const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
  const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
  let best = null;
  for (let k = 0; k < mesh.indices.length; k += 3) {
    const vertex = j => Array.from(mesh.positions.slice(mesh.indices[k+j]*3, mesh.indices[k+j]*3+3));
    const a = vertex(0), e = sub(vertex(1), a), f = sub(vertex(2), a);
    const n = cross(e, f), denom = dot(n, d);
    if (Math.abs(denom) < 1e-12) continue;
    const t = dot(n, sub(a, o)) / denom;
    if (t < tMin || t > tMax || (best !== null && t >= best)) continue;
    const p = sub(o.map((v, i) => v + d[i] * t), a);
    const ee = dot(e, e), ff = dot(f, f), ef = dot(e, f);
    const det = ee*ff-ef*ef;
    const u = (dot(p, e)*ff-dot(p, f)*ef)/det;
    const v = (dot(p, f)*ee-dot(p, e)*ef)/det;
    if (u >= -1e-9 && v >= -1e-9 && u+v <= 1+1e-9) best = t;
  }
  return best;
}

test('accelerated rays agree with independent exhaustive triangles on corrugated terrain', () => {
  const patch = makePatch({ lat: 0, lon: 0, halfExtent: 64, spacing: 8,
    sampleHeight: (lat, lon) => 100 + 4*Math.sin(lat*5000)*Math.cos(lon*6000) });
  const { runtime } = loadCooked(patch);
  let seed = 0x74657272;
  const random = () => ((seed = (Math.imul(seed, 1664525)+1013904223) >>> 0)/4294967296);
  for (let k = 0; k < 250; k++) {
    const o = k < 12 ? [0, 10+k, 0] : [(random()-.5)*200, (random()-.5)*40, (random()-.5)*200];
    let d = k < 12 ? [k%2 ? 1 : -1, -1, k%3 ? 1 : -1] : [random()-.5, random()-.5, random()-.5];
    const len = Math.hypot(...d);
    d = d.map(v => v/len);
    const expected = referenceRay(patch.mesh, o, d, 0, 500);
    const f = runtime.transform;
    const wd = { x: d[0]*f.east.x+d[1]*f.up.x+d[2]*f.south.x,
      y: d[0]*f.east.y+d[1]*f.up.y+d[2]*f.south.y,
      z: d[0]*f.east.z+d[1]*f.up.z+d[2]*f.south.z };
    const hit = runtime.intersectRay(runtime.localToWorld({ x:o[0], y:o[1], z:o[2] }), wd, 0, 500);
    if (expected === null) assert.equal(hit, null, 'reference miss at ray '+k);
    else {
      assert.ok(hit, 'reference hit at ray '+k);
      near(hit.t, expected, 2e-7);
      assert.ok(hit.trianglesTested <= 4*patch.grid.cells+4, 'bounded traversal');
    }
  }
});
