import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPointSeedWriterFixture } from '../tools/point-seed-writer-fixture.mjs';
import { preparePointViewSource, planPointViewQualification } from '../engine/terrain/point-view-qualification.mjs';
import { packPointViewPlanPacket } from '../engine/terrain/point-view-plan-packet.mjs';

const candidate = 'continuous-ray-bundle-candidate';
const options = { maxDepth: 3, maxLeaves: 64, coveragePhases: [0, 1, 2, 3, 4] };
const normalize = v => v.map(x => x / Math.hypot(...v));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function camera(built, x, pitch) {
  const u = Array.from(built.packet.metadata.view.uniforms);
  u[0] = 79; u[1] = 57; u[4] = x;
  const relative = u.slice(4, 7).map((v, i) => v - u[56 + i]);
  const up = normalize(relative), right = normalize(cross(up, u.slice(80, 83)));
  const tangent = normalize(cross(right, up)), angle = pitch * Math.PI / 180;
  const forward = tangent.map((v, i) => v * Math.cos(angle) - up[i] * Math.sin(angle));
  u.splice(72, 3, ...forward); u.splice(76, 3, ...right);
  u.splice(80, 3, ...normalize(cross(right, forward)));
  u[59] = Math.hypot(...relative) - u[89];
  return { uniforms: u, camera: { position: u.slice(4, 7), up, height: u[59] } };
}

function qualifiedMask(plan, width, height) {
  const mask = new Uint8Array(width * height), owners = new Uint8Array(mask.length);
  for (const { rectangle: r, result } of plan.leaves) {
    for (let y = r.y0; y < r.y1; y++) for (let x = r.x0; x < r.x1; x++) {
      const i = y * width + x;
      owners[i]++; mask[i] = Number(result.status === candidate);
    }
  }
  assert.ok(owners.every(n => n === 1), 'leaves partition every pixel exactly once');
  assert.equal(mask.reduce((a, b) => a + b, 0), plan.qualifiedPixels);
  return mask;
}

function cellIndex(pixel, extent, grid) {
  let low = 0, high = extent, index = 0;
  for (let size = 1; size < grid; size *= 2) {
    const mid = Math.floor((low + high) / 2), right = pixel >= mid;
    index = index * 2 + Number(right);
    if (right) low = mid; else high = mid;
  }
  return index;
}

test('planner stops only for explicit false; generic and other falsy metadata still subdivide', () => {
  const u = Array(124).fill(0);
  u[0] = 79; u[1] = 57; u[7] = 70; u[74] = -1; u[76] = 1; u[81] = 1;
  for (const metadata of [{}, { subdivide: undefined }, { subdivide: null }, { subdivide: 0 }, { subdivide: true }, { subdivide: false }]) {
    const plan = planPointViewQualification({ inspect: () => ({ status: 'fallback', reason: 'control', ...metadata }) }, u);
    assert.equal(plan.inspections, metadata.subdivide === false ? 1 : 85);
    assert.equal(plan.leaves.length, metadata.subdivide === false ? 1 : 64);
    assert.equal(plan.qualifiedPixels, 0);
  }
});

test('archived source terminal fallbacks preserve exhaustive qualified pixels across camera matrix', async t => {
  const built = await buildPointSeedWriterFixture();
  const source = preparePointViewSource({ frame: built.frame, samples: built.samples, generation: built.packet.sha256 });
  t.after(() => source.close());
  for (const x of [0, 20000]) {
    const { uniforms: u, camera: c } = camera(built, x, 90);
    const view = source.createView({ radius: u[89], camera: c });
    try {
      for (const [low, high, terminal] of [[0, 1, true], [-5e-5, 0, true], [-.1, .1, false]]) {
        const directionBounds = c.up.map(v => [Math.min(v * low, v * high), Math.max(v * low, v * high)]);
        const result = view.inspect({ directionBounds });
        assert.equal(result.reason, x === 0 ? 'not-inward-ray-bundle' : 'camera-not-outside-pure-point');
        if (x !== 0 || terminal) assert.equal(result.subdivide, false);
        else assert.notEqual(result.subdivide, false, 'mixed interval is not a terminal proof');
      }
    } finally { view.close(); }
  }
  let positiveCases = 0, reducedInvalidCases = 0, mixedBundles = 0;
  for (const x of [0, 7500, 20000]) for (const pitch of [0, 30, 60, 85, 90]) {
    const { uniforms: u, camera: c } = camera(built, x, pitch), label = `x=${x}, pitch=${pitch}`;
    const view = source.createView({ radius: u[89], camera: c });
    try {
      const optimized = planPointViewQualification(view, u, options);
      const reference = planPointViewQualification({ inspect(request) {
        const result = { ...view.inspect(request) };
        delete result.subdivide;
        return result;
      } }, u, options);
      const mask = qualifiedMask(optimized, u[0], u[1]), baseline = qualifiedMask(reference, u[0], u[1]);
      for (let i = 0; i < mask.length; i++) assert.ok(!baseline[i] || mask[i], `${label}: lost qualified pixel ${i}`);
      if (reference.qualifiedPixels > 0) positiveCases++;
      if (optimized.leaves.length === 1 && optimized.leaves[0].result.subdivide === false) {
        assert.equal(reference.qualifiedPixels, 0, `${label}: terminal proof rejected a qualifying descendant`);
        assert.ok(optimized.inspections < reference.inspections, `${label}: terminal proof must save inspections`);
        reducedInvalidCases++;
      }
      for (const leaf of optimized.leaves) {
        if (leaf.result.reason !== 'not-inward-ray-bundle') continue;
        const lowerRate = leaf.directionBounds.reduce((sum, [lo, hi], i) => sum + Math.min(lo * c.up[i], hi * c.up[i]), 0);
        if (lowerRate < -1e-4) {
          assert.notEqual(leaf.result.subdivide, false, `${label}: mixed inward/outward interval must remain splittable`);
          mixedBundles++;
        }
      }
      const packet = packPointViewPlanPacket(optimized);
      assert.deepEqual([packet.width, packet.height], [79, 57]);
      const bytes = new DataView(packet.data.buffer, packet.data.byteOffset, packet.data.byteLength);
      for (let y = 0; y < u[1]; y++) for (let x = 0; x < u[0]; x++) {
        const cell = cellIndex(y, u[1], packet.gridSize) * packet.gridSize + cellIndex(x, u[0], packet.gridSize);
        assert.equal(bytes.getFloat32(32 + cell * 48 + 32, true), mask[y * u[0] + x], `${label}: packed mask at ${x},${y}`);
      }
    } finally { view.close(); }
  }
  assert.ok(positiveCases > 0, 'matrix must include nonempty qualification witnesses');
  assert.ok(reducedInvalidCases > 0, 'matrix must include provably all-invalid inspection savings');
  assert.ok(mixedBundles > 0, 'matrix must exercise mixed ray intervals');
  t.diagnostic(`${positiveCases} positive cases; ${reducedInvalidCases} terminal all-invalid cases; ${mixedBundles} mixed fallback leaves`);
});
