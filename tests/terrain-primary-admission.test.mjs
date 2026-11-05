import test from 'node:test';
import assert from 'node:assert/strict';
import { assessTerrainPrimaryAdmission as assess } from '../rhi/terrain-primary-admission.mjs';
import { createProRayProjection } from '../rhi/pro-ray-projection.mjs';

function fixture() {
  const scenePatch = {
    grid: { cells: 1, count: 2, spacing: 2, halfExtent: 1,
      minX: -1, minZ: -1, maxX: 1, maxZ: 1 },
    frame: { origin: { x: 0, y: 0, z: 0 }, east: { x: 1, y: 0, z: 0 },
      up: { x: 0, y: 1, z: 0 }, south: { x: 0, y: 0, z: 1 } },
    mesh: { positions: new Float64Array([-1, 0, -1, 1, 0, -1, -1, 0, 1, 1, 0, 1]),
      indices: new Uint32Array([0, 2, 1, 1, 2, 3]), vertexCount: 4, triangleCount: 2 },
  };
  return { scenePatch, meshMetadata: { source: scenePatch, lod: 0, errorMeters: 1e-4 },
    projectionOptions: {
      camera: { position: [100, -200, 300], right: [1, 0, 0], up: [0, 1, 0], forward: [0, 0, -1] },
      view: { width: 13, height: 9, eyeOffsetX: 0, framebufferWidth: 13, framebufferHeight: 9 },
      fovDegrees: 67, coverageOffset: [0, 0], rayYSign: -1,
      near: 1e-7, far: Infinity, depthMode: 'reverse',
    } };
}

test('immutable coverage-only result snapshot, fixed initial positional budget', () => {
  const f = fixture(), r = assess(f);
  assert.deepEqual(r, { accepted: true, reason: 'coverage-only' });
  assert.ok(Object.isFrozen(r));
  f.meshMetadata.errorMeters = Infinity;
  f.projectionOptions.near = 1;
  assert.deepEqual(r, { accepted: true, reason: 'coverage-only' });
  assert.equal(assess(f).accepted, false);
});

function countMeshReads(f) {
  const mesh = f.scenePatch.mesh, reads = { positions: 0, indices: 0 };
  for (const name of Object.keys(reads)) {
    const value = mesh[name];
    Object.defineProperty(mesh, name, { get() { reads[name]++; return value; } });
  }
  return reads;
}

test('frozen revision metadata scans once while source identity and projection stay live', () => {
  const f = fixture(), reads = countMeshReads(f);
  f.meshMetadata = Object.freeze({ ...f.meshMetadata, revision: 0 });
  for (let i = 0; i < 3; i++) assert.equal(assess(f).accepted, true);
  assert.deepEqual(reads, { positions: 1, indices: 1 });
  for (const mutate of [o => { o.near = 1; }, o => { o.camera.forward = [0, 0, 0]; },
    o => { o.far = 100; }, o => { o.view.width = 0; }]) {
    f.projectionOptions = fixture().projectionOptions;
    mutate(f.projectionOptions);
    assert.equal(assess(f).accepted, false);
  }
  const original = f.scenePatch;
  f.scenePatch = fixture().scenePatch;
  assert.equal(assess(f).reason, 'source-mismatch');
  f.scenePatch = original;
  assert.deepEqual(reads, { positions: 1, indices: 1 });
});

test('each new frozen metadata identity/revision validates anew, including cached invalid results', () => {
  const f = fixture(), reads = countMeshReads(f);
  f.meshMetadata = Object.freeze({ ...f.meshMetadata, revision: 0 });
  assert.equal(assess(f).accepted, true);
  f.meshMetadata = Object.freeze({ ...f.meshMetadata });
  assert.equal(assess(f).accepted, true);
  assert.deepEqual(reads, { positions: 2, indices: 2 });
  // New publication revision is required after changing the source payload.
  f.scenePatch.mesh.indices[0] = 3;
  f.meshMetadata = Object.freeze({ ...f.meshMetadata, revision: 1 });
  assert.equal(assess(f).reason, 'single-regular-patch-required');
  assert.equal(assess(f).accepted, false);
  assert.deepEqual(reads, { positions: 3, indices: 4 });
  const changed = fixture().scenePatch;
  changed.mesh.positions[1] = NaN;
  f.scenePatch = changed;
  assert.equal(assess(f).reason, 'source-mismatch');
  f.meshMetadata = Object.freeze({ ...f.meshMetadata, source: changed, revision: 2 });
  assert.equal(assess(f).reason, 'single-regular-patch-required');
});

test('mutable metadata and missing/invalid revisions never cache source validation', () => {
  for (const revision of [undefined, -1, .5, NaN, Infinity, 2 ** 53, '0', 0]) {
    for (const frozen of [false, true]) {
      if (revision === 0 && frozen) continue;
      const f = fixture(), reads = countMeshReads(f);
      if (revision !== undefined) f.meshMetadata.revision = revision;
      if (frozen) Object.freeze(f.meshMetadata);
      assert.equal(assess(f).accepted, true);
      assert.equal(assess(f).accepted, true);
      assert.deepEqual(reads, { positions: 2, indices: 2 });
      f.scenePatch.mesh.positions[1] = NaN;
      assert.equal(assess(f).accepted, false);
      assert.deepEqual(reads, { positions: 4, indices: 3 });
    }
  }
});

test('exhaustive finite pixels/phases/eyes/rotations: accepted near is strictly below floor', () => {
  let admitted = 0, pixels = 0;
  const phases = [[0, 0], [-.25, -.25], [.25, -.25], [-.25, .25], [.25, .25], [-.5, .5], [.5, -.5]];
  for (const [w, h] of [[1, 1], [13, 9], [31, 3], [3, 31]])
    for (const eye of [0, 1, 2]) for (const angle of [0, .37, 1.9])
      for (const sign of [-1, 1]) for (const phase of phases) for (const fov of [1, 67, 150]) {
        const f = fixture(), o = f.projectionOptions;
        o.view = { width: w, height: h, eyeOffsetX: eye === 2 ? w : 0,
          framebufferWidth: eye ? w * 2 : w, framebufferHeight: h + 2 };
        o.camera.right = [Math.cos(angle), 0, Math.sin(angle)];
        o.camera.up = [-Math.sin(angle) * Math.sin(.4), Math.cos(.4), Math.cos(angle) * Math.sin(.4)];
        o.camera.forward = [Math.sin(angle) * Math.cos(.4), Math.sin(.4), -Math.cos(angle) * Math.cos(.4)];
        o.coverageOffset = phase; o.rayYSign = sign; o.fovDegrees = fov;
        // Search the admission boundary, independently of its implementation.
        let low = 1e-12, high = 1e-4;
        for (let i = 0; i < 35; i++) {
          o.near = (low + high) / 2;
          if (assess(f).accepted) low = o.near; else high = o.near;
        }
        o.near = low;
        assert.equal(assess(f).accepted, true); admitted++;
        const projection = createProRayProjection(o);
        // Independent F64 canonical direction, every framebuffer pixel, not
        // merely the active eye or the four corners used by an analytical bound.
        for (let y = 0; y < o.view.framebufferHeight; y++)
          for (let x = 0; x < o.view.framebufferWidth; x++) {
            const u = (x + .5 - o.view.eyeOffsetX - w / 2 + phase[0]) / h;
            const v = sign * (y + .5 - h / 2 + phase[1]) / h;
            const s = Math.tan(fov * Math.PI / 360);
            const d = o.camera.forward.map((a, i) => a + s * u * o.camera.right[i] + s * v * o.camera.up[i]);
            const len = Math.hypot(...d), rd = d.map(a => a / len);
            const cos = rd.reduce((sum, a, i) => sum + a * o.camera.forward[i], 0);
            assert.ok(o.near / cos < Math.fround(1e-4));
            assert.ok(o.near / cos <= .5 * Math.fround(1e-4));
            const matrixCos = rd.reduce((sum, a, i) => sum + a * projection.matrix[i * 4 + 3], 0);
            assert.ok(projection.matrix[14] / matrixCos < Math.fround(1e-4)); pixels++;
          }
      }
  assert.equal(admitted, 1512);
  assert.ok(pixels > 100000);
});

test('near bound includes tolerated nonexact camera basis and extreme aspect/FOV', () => {
  for (const fov of [67, 179.9]) for (const width of [1, 8192]) {
    const f = fixture(), o = f.projectionOptions;
    o.camera.forward = [4e-7, -4e-7, -Math.sqrt(1 - 8e-7)];
    o.view = { width, height: 1, eyeOffsetX: width,
      framebufferWidth: width * 2, framebufferHeight: 3 };
    o.fovDegrees = fov; o.coverageOffset = [.5, -.5];
    o.near = 1e-12;
    createProRayProjection(o); // Basis is valid under the shared helper's tolerance.
    const r = assess(f);
    if (!r.accepted) {
      assert.equal(r.reason, 'near-clips-terrain-floor');
      continue; // A nonpositive conservative cosine must reject, not be repaired.
    }
    for (const x of [0, width - 1, width, width * 2 - 1]) for (const y of [0, 1, 2]) {
      const u = x + .5 - width - width / 2 + .5;
      const v = -(y + .5 - .5 - .5);
      const s = Math.tan(fov * Math.PI / 360);
      const d = o.camera.forward.map((a, i) => a + s * (u * o.camera.right[i] + v * o.camera.up[i]));
      const cosine = d.reduce((sum, a, i) => sum + a / Math.hypot(...d) * o.camera.forward[i], 0);
      assert.ok(o.near / cosine <= .5 * Math.fround(1e-4));
    }
  }
});

test('reject source/LOD/budget/collections and malformed patches without throwing', () => {
  const cases = [
    f => { f.meshMetadata = undefined; },
    f => { f.meshMetadata.source = { ...f.scenePatch }; },
    ...[undefined, -1, 1, '0', NaN].map(v => f => { f.meshMetadata.lod = v; }),
    ...[undefined, -1, NaN, Infinity, 1.0000001e-4, '0'].map(v => f => { f.meshMetadata.errorMeters = v; }),
    f => { f.scenePatch.kind = 'regional-terrain-collection'; },
    f => { f.scenePatch.patches = []; }, f => { f.scenePatch.entries = []; },
    f => { f.scenePatch.grid = null; }, f => { f.scenePatch.mesh = null; },
    f => { f.scenePatch.frame = null; }, f => { f.scenePatch.grid.spacing = NaN; },
    f => { f.scenePatch.mesh.positions[1] = Infinity; },
    f => { f.scenePatch.mesh.positions[0] = 3; },
    f => { f.scenePatch.mesh.indices[0] = 3; },
  ];
  for (const mutate of cases) {
    const f = fixture(); mutate(f);
    const r = assess(f); assert.equal(r.accepted, false, mutate.toString());
    assert.equal(typeof r.reason, 'string');
  }
  for (const input of [undefined, null, 1, [], {}, { scenePatch: {} }])
    assert.equal(assess(input).accepted, false);
});

test('reject finite far, ordinary near, forward depth and malformed projection', () => {
  const cases = [
    o => { o.far = 1e30; }, o => { o.far = undefined; }, o => { o.near = 1e-4; },
    o => { o.depthMode = 'forward'; }, o => { delete o.depthMode; },
    o => { o.camera = null; }, o => { o.camera.forward = [0, 0, 0]; },
    o => { o.camera.position[0] = Infinity; }, o => { o.fovDegrees = 180; },
    o => { o.view = null; }, o => { o.view.eyeOffsetX = 1; },
    o => { o.view.width = 0; }, o => { o.view.framebufferWidth = 2 ** 24; },
    o => { o.coverageOffset = [.51, 0]; }, o => { o.coverageOffset = null; },
    o => { o.rayYSign = 0; }, o => { o.near = NaN; }, o => { o.near = 1e-50; },
  ];
  for (const mutate of cases) {
    const f = fixture(); mutate(f.projectionOptions);
    assert.equal(assess(f).accepted, false, mutate.toString());
  }
  for (const o of [null, undefined, [], 3]) {
    const f = fixture(); f.projectionOptions = o;
    assert.equal(assess(f).accepted, false);
  }
});
