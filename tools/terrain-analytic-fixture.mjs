import { createIndexedTerrainHitFixture } from './indexed-terrain-hit-fixture.mjs';
import { createTerrainAnalyticCoverageWGSL } from '../shaders/webgpu/terrain-analytic-coverage.mjs';
import { rayTriangleNearestSet } from './terrain-triangle-oracle.mjs';
import { createHash } from 'node:crypto';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

export async function createTerrainAnalyticFixture() {
  const fixture = await createIndexedTerrainHitFixture();
  const { source } = await loadRayTransport('specular');
  const triangle = source.match(/^fn terrainIntersectTriangle\([\s\S]*?^\}/m)?.[0];
  if (!triangle) throw Error('Canonical triangle function missing');
  return { ...fixture, plan: { ...fixture.plan, analytic_coverage: true,
    wgsl: createTerrainAnalyticCoverageWGSL(triangle) } };
}

// Geometric nearest SET only; does not establish canonical f32 DDA tie policy.
export function analyzeTerrainAnalyticGeometry(result, fixture) {
  const { plan } = fixture;
  if (result?.schema !== 1 || result.width !== plan.width || result.height !== plan.height
      || result.adapter?.backend !== 'Vulkan' || result.shaderSha256 !== sha(plan.wgsl)
      || !Array.isArray(result.errors) || result.errors.length || !Array.isArray(result.variants)
      || JSON.stringify(result.variants.map(v => v.id)) !== JSON.stringify(plan.variants.map(v => v.id)))
    throw Error('Complete matching analytic report required');
  let maxDistanceError = 0, maxNormalError = 0, tiePixels = 0, invalidHits = 0, failures = 0;
  const tan = Math.tan(Math.PI / 6);
  for (let variant = 0; variant < plan.variants.length; variant++) {
    const raw = result.variants[variant];
    if (!Array.isArray(raw.words) || raw.words.length !== plan.width * plan.height * 4
        || !raw.words.every(v => Number.isInteger(v) && v >= 0 && v <= 0xffffffff)) throw Error('Complete words required');
    const words = Uint32Array.from(raw.words);
    if (sha(words) !== raw.sha256) throw Error('Readback identity');
    const values = new Float32Array(words.buffer);
    for (let y = 0; y < plan.height; y++) for (let x = 0; x < plan.width; x++) {
      const d = [(x + .5 - plan.width / 2) / plan.height * tan, -1,
        (y + .5 - plan.height / 2) / plan.height * tan];
      const length = Math.hypot(...d), direction = d.map(v => v / length);
      const set = rayTriangleNearestSet(plan.variants[variant].meshes[0], [0, 0, 0], direction);
      if (!set.length) throw Error('Fixture oracle expected covered geometry');
      tiePixels += Number(set.length > 1);
      const i = (y * plan.width + x) * 4;
      if (!values.subarray(i, i + 4).every(Number.isFinite) || values[i + 3] <= 0) {
        invalidHits++; continue;
      }
      const distanceError = Math.abs(set[0].t - values[i + 3]);
      const normalError = Math.min(...set.map(hit => Math.hypot(...hit.normal.map((v, c) => v - values[i + c]))));
      maxDistanceError = Math.max(maxDistanceError, distanceError);
      maxNormalError = Math.max(maxNormalError, normalError);
      failures += Number(distanceError > fixture.distanceTolerance || normalError > fixture.normalTolerance);
    }
  }
  const restoredExact = result.variants[0].sha256 === result.variants[3].sha256;
  return { geometricNearestSetPass: invalidHits === 0 && failures === 0 && restoredExact,
    invalidHits, failures, tiePixels, maxDistanceError, maxNormalError, restoredExact,
    canonicalF32OwnershipAccepted: false };
}
