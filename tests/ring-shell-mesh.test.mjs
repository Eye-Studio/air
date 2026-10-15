import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function loadShell() {
  const context = vm.createContext({ window: {}, Math });
  vm.runInContext(
    readFileSync(new URL('../engine/physics/ring-shell.js', import.meta.url), 'utf8'),
    context,
    { filename: 'engine/physics/ring-shell.js' }
  );
  return context.window.EngineRingShell;
}

function posAt(positions, i) {
  const o = i * 3;
  return { x: positions[o], y: positions[o + 1], z: positions[o + 2] };
}

function sub(a, b) {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function cross(a, b) {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function dot(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function len(a) {
  return Math.hypot(a.x, a.y, a.z);
}

function faceNormal(positions, ia, ib, ic) {
  const a = posAt(positions, ia);
  const b = posAt(positions, ib);
  const c = posAt(positions, ic);
  return cross(sub(b, a), sub(c, a));
}

function edgeKey(a, b) {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function assertManifold(indices) {
  const directed = new Map();
  for (let i = 0; i < indices.length; i += 3) {
    const tri = [indices[i], indices[i + 1], indices[i + 2]];
    for (let e = 0; e < 3; e++) {
      const a = tri[e];
      const b = tri[(e + 1) % 3];
      const key = edgeKey(a, b);
      const slot = directed.get(key) || { fwd: 0, rev: 0 };
      if (a < b) slot.fwd += 1;
      else slot.rev += 1;
      directed.set(key, slot);
    }
  }
  for (const [key, { fwd, rev }] of directed) {
    assert.equal(fwd, 1, `edge ${key} fwd count`);
    assert.equal(rev, 1, `edge ${key} rev count`);
  }
}

function assertNoPosDupes(positions, eps = 1e-9) {
  const n = positions.length / 3;
  for (let i = 0; i < n; i++) {
    const a = posAt(positions, i);
    for (let j = i + 1; j < n; j++) {
      const b = posAt(positions, j);
      const d = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
      assert.ok(d > eps, `duplicate verts ${i},${j} dist=${d}`);
    }
  }
}

function validateMesh(RS, ring, range, anchor, opts = {}) {
  const mesh = RS.tessellateRingShellMesh(ring, range, anchor);
  const { positions, indices } = mesh;
  assert.ok(Array.isArray(positions) && Array.isArray(indices));
  assert.equal(positions.length % 3, 0);
  assert.equal(indices.length % 3, 0);
  const vCount = positions.length / 3;
  const tubeN = RS.tubeSegments(ring.tubeRadius);
  const nTheta = range.i1 - range.i0 + 2;
  assert.equal(vCount, 2 * nTheta * tubeN);
  for (const v of positions) assert.ok(Number.isFinite(v));
  for (const ix of indices) {
    assert.ok(Number.isInteger(ix) && ix >= 0 && ix < vCount);
  }
  assertManifold(indices);
  assertNoPosDupes(positions, opts.posEps ?? 1e-7);

  const cell = RS.arcCellLength(ring.majorRadius);
  const dTheta = cell / Math.max(ring.majorRadius, 1);
  const ringCount = nTheta * tubeN;
  const vid = (layer, t, k) => layer * ringCount + t * tubeN + ((k % tubeN) + tubeN) % tubeN;

  // Neighbor θ/φ cells share edge endpoints by welded index (incl. φ wrap).
  for (let t = 0; t < nTheta - 1; t++) {
    for (let k = 0; k < tubeN; k++) {
      assert.equal(vid(0, t, k + 1), vid(0, t, (k + 1) % tubeN));
      assert.equal(vid(0, t + 1, k + 1), vid(0, t + 1, (k + 1) % tubeN));
    }
  }

  // Sample inner / outer / cap normals.
  const tMid = Math.floor((nTheta - 1) / 2);
  const k0 = 0;
  const k1 = 1;
  const a = vid(0, tMid, k0);
  const b = vid(0, tMid + 1, k0);
  const c = vid(0, tMid + 1, k1);
  const nIn = faceNormal(positions, a, b, c);
  const midIn = {
    x: (posAt(positions, a).x + posAt(positions, b).x + posAt(positions, c).x) / 3,
    y: (posAt(positions, a).y + posAt(positions, b).y + posAt(positions, c).y) / 3,
    z: (posAt(positions, a).z + posAt(positions, b).z + posAt(positions, c).z) / 3,
  };
  const ang = (range.i0 + tMid + 0.5) * dTheta;
  const cl = {
    x: (ring.center.x - anchor.x) + Math.cos(ang) * ring.majorRadius,
    y: ring.center.y - anchor.y,
    z: (ring.center.z - anchor.z) + Math.sin(ang) * ring.majorRadius,
  };
  const inward = sub(cl, midIn);
  assert.ok(dot(nIn, inward) > 0, 'inner normal into cavity');

  const ao = vid(1, tMid, k0);
  const bo = vid(1, tMid + 1, k0);
  const co = vid(1, tMid + 1, k1);
  // Outer winding is reversed: ao, co, bo
  const nOut = faceNormal(positions, ao, co, bo);
  const midOut = {
    x: (posAt(positions, ao).x + posAt(positions, bo).x + posAt(positions, co).x) / 3,
    y: (posAt(positions, ao).y + posAt(positions, bo).y + posAt(positions, co).y) / 3,
    z: (posAt(positions, ao).z + posAt(positions, bo).z + posAt(positions, co).z) / 3,
  };
  const outward = sub(midOut, cl);
  assert.ok(dot(nOut, outward) > 0, 'outer normal outward');

  const tangent = { x: -Math.sin(range.i0 * dTheta), y: 0, z: Math.cos(range.i0 * dTheta) };
  const iS = vid(0, 0, k0);
  const oS1 = vid(1, 0, k1);
  const oS0 = vid(1, 0, k0);
  const nStart = faceNormal(positions, iS, oS1, oS0);
  assert.ok(dot(nStart, tangent) < 0, 'start cap −tangent');

  const te = nTheta - 1;
  const angEnd = (range.i0 + te) * dTheta;
  const tangentEnd = { x: -Math.sin(angEnd), y: 0, z: Math.cos(angEnd) };
  const iE = vid(0, te, k0);
  const oE0 = vid(1, te, k0);
  const oE1 = vid(1, te, k1);
  const nEnd = faceNormal(positions, iE, oE0, oE1);
  assert.ok(dot(nEnd, tangentEnd) > 0, 'end cap +tangent');

  // Local magnitudes stay near shell scale, not absolute world.
  if (opts.maxLocal != null) {
    for (let i = 0; i < vCount; i++) {
      const p = posAt(positions, i);
      assert.ok(len(p) < opts.maxLocal, `local |p|=${len(p)}`);
    }
  }

  // Caps only at ends: triangle count matches surface + 2 annular caps.
  const cellsTheta = nTheta - 1;
  const expectedTris = 2 * cellsTheta * tubeN * 2 + 2 * tubeN * 2;
  assert.equal(indices.length / 3, expectedTris);

  return mesh;
}

test('welded ring shell mesh: modest radii', () => {
  const RS = loadShell();
  const ring = { center: { x: 0, y: 0, z: 0 }, majorRadius: 80, tubeRadius: 4 };
  const range = RS.patchRangeForAngle(ring.majorRadius, 0.1);
  validateMesh(RS, ring, range, { x: 0, y: 0, z: 0 });
});

test('welded ring shell mesh: production 125 m tube', () => {
  const RS = loadShell();
  assert.equal(RS.PRODUCTION_TUBE_RADIUS, 125);
  const ring = {
    center: { x: 0, y: -6371000, z: 0 },
    majorRadius: 6371000 + 200000,
    tubeRadius: RS.PRODUCTION_TUBE_RADIUS,
  };
  const range = RS.patchRangeForAngle(ring.majorRadius, 0);
  validateMesh(RS, ring, range, { x: ring.majorRadius, y: -6371000, z: 0 }, {
    maxLocal: 2000,
    posEps: 1e-4,
  });
});

test('welded ring shell mesh: translated 1.5e11 with near-shell anchor', () => {
  const RS = loadShell();
  const C = 1.5e11;
  const ring = {
    center: { x: C, y: C, z: C },
    majorRadius: 200,
    tubeRadius: 10,
  };
  const angle = 0.25;
  const range = RS.patchRangeForAngle(ring.majorRadius, angle);
  const cl = {
    x: C + Math.cos(angle) * ring.majorRadius,
    y: C,
    z: C + Math.sin(angle) * ring.majorRadius,
  };
  const mesh = validateMesh(RS, ring, range, cl, {
    maxLocal: ring.majorRadius + ring.tubeRadius + 50,
    posEps: 1e-6,
  });
  // Absolute world coords would be ~1.5e11; local must stay small.
  for (let i = 0; i < mesh.positions.length; i += 3) {
    assert.ok(Math.abs(mesh.positions[i]) < 1e6);
  }
});

test('hull helper retained; mesh exported on EngineRingShell', () => {
  const RS = loadShell();
  assert.equal(typeof RS.tessellateRingShellHulls, 'function');
  assert.equal(typeof RS.tessellateRingShellMesh, 'function');
  const ring = { center: { x: 0, y: 0, z: 0 }, majorRadius: 50, tubeRadius: 3 };
  const range = { i0: 0, i1: 0 };
  const hulls = RS.tessellateRingShellHulls(ring, range, { x: 0, y: 0, z: 0 });
  assert.ok(hulls.length > 0);
  assert.ok(hulls[0].points.length === 8);
});
