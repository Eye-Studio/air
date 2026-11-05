import { createHash } from 'node:crypto';
import { createTerrainAnalyticFixture } from './terrain-analytic-fixture.mjs';
import { createTerrainCanonicalCamera } from './terrain-canonical-camera.mjs';
import { createTerrainAnalyticCoverageWGSL } from '../shaders/webgpu/terrain-analytic-coverage.mjs';
import { createProRayProjection } from '../rhi/pro-ray-projection.mjs';
import { rayTriangleNearestSet } from './terrain-triangle-oracle.mjs';
const sha = value => createHash('sha256').update(value).digest('hex');

export async function createTerrainDepthClipFixture() {
  const base = await createTerrainAnalyticFixture(), camera = await createTerrainCanonicalCamera();
  const triangle = base.plan.wgsl.match(/^fn terrainIntersectTriangle\([\s\S]*?^\}/m)[0];
  const source = createTerrainAnalyticCoverageWGSL(triangle, camera.wgsl, { clipDepth: true });
  const uncutSource = createTerrainAnalyticCoverageWGSL(triangle, camera.wgsl);
  const width = 32, height = 24;
  const phases = [[0, 0], ...[...camera.wgsl.matchAll(/vec2f\((-?0\.25),\s*(-?0\.25)\)/g)]
    .map(m => [Number(m[1]), Number(m[2])])];
  if (phases.length !== 5) throw Error('Canonical coverage table required');
  const crossing = { positions: [-4, -4, -2, 4, -4, -2, 0, 5, 2], indices: [0, 1, 2] };
  const behind = { ...crossing, positions: crossing.positions.map((v, i) => v + (i % 3 === 2 ? 20 : 0)) };
  const original = base.plan.variants[0].meshes[0];
  const ground = { positions: original.positions.map((v, i) => Math.fround(v + (i % 3 === 1 ? 18.3 : 0))),
    indices: [...original.indices] };
  const square = z => [-2e6, -2e6, z, 2e6, -2e6, z, -2e6, 2e6, z, 2e6, 2e6, z];
  // Far layer is deliberately drawn first with the opposite winding normal.
  const layers = { positions: [...square(-1001000), ...square(-1000000)],
    indices: [2, 1, 0, 2, 3, 1, 4, 5, 6, 5, 7, 6] };
  const specs = new Map(), groups = [];
  function group(name, reverse, entries, { uncut = false, negative = false } = {}) {
    const variants = entries.map(([id, geometry, opts = {}]) => {
      const near = opts.near ?? .1, far = reverse ? Infinity : 8;
      const eyeOffsetX = opts.eyeOffsetX ?? 0, eyeWidth = opts.eyeWidth ?? width, phase = opts.phase ?? 0;
      const forward = opts.ground ? [0, -.2, -Math.sqrt(.96)] : [0, 0, -1];
      const up = opts.ground ? [0, Math.sqrt(.96), -.2] : [0, 1, 0], right = [1, 0, 0];
      const selectedFar = opts.far ?? far;
      const projection = createProRayProjection({ camera: { position: [0, 0, 0], right, up, forward },
        fovDegrees: 60, view: { width: eyeWidth, height, eyeOffsetX, framebufferWidth: width, framebufferHeight: height },
        coverageOffset: phases[phase], rayYSign: -1, near, far: selectedFar,
        depthMode: reverse ? 'reverse' : 'forward' });
      const mesh = { positions: [...geometry.positions], indices: [...geometry.indices],
        uniforms: [...projection.matrix, eyeOffsetX, 0, eyeWidth, height],
        camera_uniforms: Array.from(camera.makeUniforms({ width: eyeWidth, height, eyeOffsetX,
          fovDegrees: 60, phase, right, up, forward })) };
      specs.set(id, { id, mesh, near, far: selectedFar, eyeOffsetX, eyeWidth, phase,
        right, up, forward, negative, expectedEmpty: opts.empty ?? false, large: opts.large ?? false });
      return { id, meshes: [mesh] };
    });
    groups.push({ name, negative, plan: { schema: 1, width, height, analytic_coverage: true,
      clip_depth: true, reverse_depth: reverse, wgsl: uncut ? uncutSource : source, variants } });
  }
  group('forward-clipped', false, [['crossing', crossing], ['ground-far-cut', ground, { ground: true }],
    ['behind', behind, { empty: true }], ['crossing-restored', crossing]]);
  group('reverse-infinite', true, [['ground-reverse', ground, { ground: true, eyeOffsetX: 16, eyeWidth: 16, phase: 2 }],
    ['crossing-reverse', crossing], ['near-cut', crossing, { near: .5, empty: true }],
    ['ground-reverse-restored', ground, { ground: true, eyeOffsetX: 16, eyeWidth: 16, phase: 2 }]]);
  group('unclipped-control', false, [['uncut-crossing', crossing]], { uncut: true, negative: true });
  group('reverse-large', true, [['large-near', layers, { near: 1, large: true }],
    ['large-restored', layers, { near: 1, large: true }]]);
  group('forward-large-control', false, [['large-forward', layers, { near: 1, far: 1002000, large: true }]], { negative: true });
  return { groups, specs, width, height, phases };
}

export function analyzeTerrainDepthClip(reports, fixture) {
  if (!Array.isArray(reports) || reports.length !== fixture.groups.length) throw Error('All clipping reports required');
  let positiveFailures = 0, outsideWrites = 0, expectedPixels = 0, visiblePixels = 0,
    maxLocalDistanceError = 0, maxLargeDistanceError = 0, maxNormalError = 0;
  const negativeFailures = {}, hashes = new Map(), coverage = {};
  for (let run = 0; run < reports.length; run++) {
    const r = reports[run], group = fixture.groups[run], plan = group.plan;
    if (r?.schema !== 1 || r.width !== plan.width || r.height !== plan.height || r.adapter?.backend !== 'Vulkan'
        || r.shaderSha256 !== sha(plan.wgsl) || r.inputSha256 !== sha(JSON.stringify(plan))
        || !Array.isArray(r.errors) || r.errors.length || !Array.isArray(r.variants)
        || JSON.stringify(r.variants.map(v => v.id)) !== JSON.stringify(plan.variants.map(v => v.id)))
      throw Error('Complete source/input-matched clipping reports required');
    let groupFailures = 0;
    for (const v of r.variants) {
      const spec = fixture.specs.get(v.id);
      if (!Array.isArray(v.words) || v.words.length !== plan.width * plan.height * 4
          || !v.words.every(n => Number.isInteger(n) && n >= 0 && n <= 0xffffffff)) throw Error('Complete clipping words required');
      const words = Uint32Array.from(v.words);
      if (sha(words) !== v.sha256) throw Error('Clipping word hash mismatch');
      hashes.set(v.id, v.sha256);
      const data = new Float32Array(words.buffer);
      let visible = 0;
      for (let y = 0; y < plan.height; y++) for (let x = 0; x < plan.width; x++) {
        const i = (y * plan.width + x) * 4;
        if (x < spec.eyeOffsetX || x >= spec.eyeOffsetX + spec.eyeWidth) {
          outsideWrites += Number(words.subarray(i, i + 4).some(n => n !== 0)); continue;
        }
        const offset = fixture.phases[spec.phase];
        const bx = (x - spec.eyeOffsetX + .5 - spec.eyeWidth / 2 + offset[0]) / plan.height;
        const by = -(y + .5 - plan.height / 2 + offset[1]) / plan.height;
        const d = spec.forward.map((f, axis) => f + Math.tan(Math.PI / 6) * (bx * spec.right[axis] + by * spec.up[axis]));
        const length = Math.hypot(...d), rd = d.map(n => n / length);
        const speed = rd.reduce((sum, n, axis) => sum + n * spec.forward[axis], 0);
        const set = rayTriangleNearestSet(spec.mesh, [0, 0, 0], rd, { minT: spec.near / speed, maxT: spec.far / speed });
        if (!spec.negative) expectedPixels++;
        if (!set.length) { groupFailures += Number(words.subarray(i, i + 4).some(n => n !== 0)); continue; }
        visible++;
        const valid = data.subarray(i, i + 4).every(Number.isFinite) && data[i + 3] > 0;
        const normalError = valid ? Math.min(...set.map(h => Math.hypot(...h.normal.map((n, axis) => n - data[i + axis])))) : Infinity;
        const distanceError = valid ? Math.abs(set[0].t - data[i + 3]) : Infinity;
        // Eight f32 metric ULPs at large distance, declared before GPU execution.
        const allowance = spec.large ? Math.max(1e-4, 8 * 2 ** (Math.floor(Math.log2(set[0].t)) - 23)) : 1e-4;
        groupFailures += Number(normalError > 2e-4 || distanceError > allowance);
        if (!spec.negative) {
          maxNormalError = Math.max(maxNormalError, normalError);
          if (spec.large) maxLargeDistanceError = Math.max(maxLargeDistanceError, distanceError);
          else maxLocalDistanceError = Math.max(maxLocalDistanceError, distanceError);
        }
      }
      coverage[v.id] = visible;
      if (spec.expectedEmpty !== (visible === 0)) throw Error('Fixture empty/visible oracle contract failed');
      if (!spec.negative) visiblePixels += visible;
    }
    if (group.negative) negativeFailures[group.name] = groupFailures;
    else positiveFailures += groupFailures;
  }
  const restoredExact = (fixture.restorePairs ?? [['crossing', 'crossing-restored'], ['ground-reverse', 'ground-reverse-restored'],
    ['large-near', 'large-restored']]).every(([a, b]) => hashes.has(a) && hashes.has(b) && hashes.get(a) === hashes.get(b));
  return { clipDepthGeometryPass: positiveFailures === 0 && outsideWrites === 0 && restoredExact
      && Object.values(negativeFailures).every(n => n > 0), positiveFailures, outsideWrites, restoredExact,
    expectedPixels, visiblePixels, negativeFailures, coverage, maxLocalDistanceError, maxLargeDistanceError,
    maxNormalError, ordinarySceneAccepted: false };
}
