import { createHash } from 'node:crypto';
import { createTerrainCanonicalCamera } from './terrain-canonical-camera.mjs';
import { createTerrainAnalyticFixture } from './terrain-analytic-fixture.mjs';
import { createTerrainAnalyticCoverageWGSL } from '../shaders/webgpu/terrain-analytic-coverage.mjs';
import { createProRayProjection } from '../rhi/pro-ray-projection.mjs';
import { rayTriangleNearestSet } from './terrain-triangle-oracle.mjs';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

export async function createTerrainPrimaryCameraFixture() {
  const base = await createTerrainAnalyticFixture(), camera = await createTerrainCanonicalCamera();
  const triangle = base.plan.wgsl.match(/^fn terrainIntersectTriangle\([\s\S]*?^\}/m)?.[0];
  const pattern = [...camera.wgsl.matchAll(/vec2f\((-?0\.25),\s*(-?0\.25)\)/g)]
    .map(m => [Number(m[1]), Number(m[2])]);
  if (pattern.length !== 4) throw Error('Actual canonical coverage table required');
  const phases = [[0, 0], ...pattern], width = 64, height = 24, eyeWidth = 32;
  const shader = createTerrainAnalyticCoverageWGSL(triangle, camera.wgsl);
  const original = base.plan.variants[0].meshes[0], specs = [];
  function variant(id, phase, eyeOffsetX = 0, moved = false, badEye = false) {
    const angle = moved ? .3 : 0, c = Math.cos(angle), s = Math.sin(angle);
    const right = [c, 0, s], up = [s, 0, -c], forward = [0, -1, 0];
    const shift = moved ? [.75, .25, -.5] : [0, 0, 0];
    const projection = createProRayProjection({ camera: { position: [0, 0, 0], right, up, forward },
      fovDegrees: 60, view: { width: eyeWidth, height, eyeOffsetX, framebufferWidth: width, framebufferHeight: height },
      coverageOffset: phases[phase], rayYSign: -1, near: .1, far: 100 });
    const mesh = { positions: original.positions.map((v, i) => Math.fround(v - shift[i % 3])),
      indices: [...original.indices], uniforms: [...projection.matrix, eyeOffsetX, 0, eyeWidth, height],
      camera_uniforms: Array.from(camera.makeUniforms({ width: eyeWidth, height,
        eyeOffsetX: badEye ? 0 : eyeOffsetX, fovDegrees: 60, phase, rayYSign: -1, right, up, forward })) };
    const spec = { id, phase, eyeOffsetX, right, up, forward, mesh, negative: badEye };
    specs.push(spec);
    return { id, meshes: [mesh] };
  }
  const make = variants => ({ schema: 1, width, height, analytic_coverage: true, wgsl: shader, variants });
  const plans = [
    make([0, 1, 2, 3].map(p => variant(`phase-${p}`, p))),
    make([variant('phase-4', 4), variant('right-rolled', 2, eyeWidth, true),
      variant('wrong-eye-control', 2, eyeWidth, true, true), variant('right-restored', 2, eyeWidth, true)]),
  ];
  return { plans, specs, width, height, eyeWidth, phases,
    normalTolerance: base.normalTolerance, distanceTolerance: base.distanceTolerance };
}

export function analyzeTerrainPrimaryCamera(reports, fixture) {
  if (!Array.isArray(reports) || reports.length !== fixture.plans.length) throw Error('All camera reports required');
  let maxNormalError = 0, maxDistanceError = 0, positiveFailures = 0, positiveHoles = 0,
    outsideWrites = 0, negativeFailures = 0, positivePixels = 0;
  const hashes = new Map();
  for (let run = 0; run < reports.length; run++) {
    const r = reports[run], plan = fixture.plans[run];
    if (r?.schema !== 1 || r.width !== plan.width || r.height !== plan.height
        || r.shaderSha256 !== sha(plan.wgsl) || r.inputSha256 !== sha(JSON.stringify(plan))
        || r.adapter?.backend !== 'Vulkan'
        || !Array.isArray(r.errors) || r.errors.length || !Array.isArray(r.variants)
        || JSON.stringify(r.variants.map(v => v.id)) !== JSON.stringify(plan.variants.map(v => v.id)))
      throw Error('Complete source-matched camera reports required');
    for (const variant of r.variants) {
      const spec = fixture.specs.find(s => s.id === variant.id);
      if (!Array.isArray(variant.words) || variant.words.length !== plan.width * plan.height * 4
          || !variant.words.every(v => Number.isInteger(v) && v >= 0 && v <= 0xffffffff)) throw Error('Complete camera words required');
      const words = Uint32Array.from(variant.words);
      if (sha(words) !== variant.sha256) throw Error('Camera readback hash');
      hashes.set(spec.id, variant.sha256);
      const values = new Float32Array(words.buffer), offset = fixture.phases[spec.phase];
      for (let y = 0; y < plan.height; y++) for (let x = 0; x < plan.width; x++) {
        const index = (y * plan.width + x) * 4;
        if (x < spec.eyeOffsetX || x >= spec.eyeOffsetX + fixture.eyeWidth) {
          outsideWrites += Number(words.subarray(index, index + 4).some(v => v !== 0)); continue;
        }
        const bx = (x - spec.eyeOffsetX + .5 - fixture.eyeWidth / 2 + offset[0]) / plan.height;
        const by = -(y + .5 - plan.height / 2 + offset[1]) / plan.height;
        const scale = Math.tan(Math.PI / 6);
        const d = spec.forward.map((v, i) => v + scale * (bx * spec.right[i] + by * spec.up[i]));
        const length = Math.hypot(...d), ray = d.map(v => v / length);
        const set = rayTriangleNearestSet(spec.mesh, [0, 0, 0], ray);
        if (!set.length) throw Error('Camera fixture expected covered source geometry');
        const valid = values.subarray(index, index + 4).every(Number.isFinite) && values[index + 3] > 0;
        const normalError = valid ? Math.min(...set.map(h => Math.hypot(...h.normal.map((v, i) => v - values[index + i])))) : Infinity;
        const distanceError = valid ? Math.abs(set[0].t - values[index + 3]) : Infinity;
        const failed = normalError > fixture.normalTolerance || distanceError > fixture.distanceTolerance;
        if (spec.negative) { negativeFailures += Number(failed); continue; }
        positivePixels++; positiveHoles += Number(!valid); positiveFailures += Number(failed);
        maxNormalError = Math.max(maxNormalError, normalError);
        maxDistanceError = Math.max(maxDistanceError, distanceError);
      }
    }
  }
  const restoredExact = hashes.get('right-rolled') === hashes.get('right-restored');
  return { primaryCameraGeometryPass: positiveFailures === 0 && outsideWrites === 0 && negativeFailures > 0 && restoredExact,
    positivePixels, positiveFailures, positiveHoles, outsideWrites, negativeFailures, restoredExact,
    maxNormalError, maxDistanceError, canonicalBodyOwnershipAccepted: false };
}
