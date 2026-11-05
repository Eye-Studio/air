import { createHash } from 'node:crypto';
import { createIndexedTerrainFixture } from './indexed-terrain-fixture.mjs';
import { createIndexedTerrainHitWGSL } from '../shaders/webgpu/terrain-indexed-hit.mjs';
import { createProRayProjection } from '../rhi/pro-ray-projection.mjs';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const sub = (a, b) => a.map((v, i) => v - b[i]);
const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => { const length = Math.hypot(...a); return a.map(v => v / length); };

export async function createIndexedTerrainHitFixture() {
  const base = await createIndexedTerrainFixture(), source = base.plan.variants[0].meshes[0];
  const positions = [], indices = [], remap = new Map();
  for (let i = 0; i < source.positions.length; i += 3) {
    const [x, y, z] = source.positions.slice(i, i + 3);
    if (x >= -144 && x <= -112 && z >= -16 && z <= 16) {
      remap.set(i / 3, positions.length / 3); positions.push(x + 128, y, z);
    }
  }
  for (let i = 0; i < source.indices.length; i += 3) {
    const triangle = source.indices.slice(i, i + 3);
    if (triangle.every(id => remap.has(id))) indices.push(...triangle.map(id => remap.get(id)));
  }
  if (positions.length !== 81 * 3 || indices.length !== 128 * 3) throw Error('Actual eight-cell crop required');
  const width = 32, height = 24, tan = Math.tan(Math.PI / 6);
  const camera = [0, Math.max(...positions.filter((_, i) => i % 3 === 1)) + 20, 0];
  const projection = createProRayProjection({ camera: { position: camera, right: [1, 0, 0],
    up: [0, 0, -1], forward: [0, -1, 0] }, fovDegrees: 60, rayYSign: -1,
    coverageOffset: [0, 0], near: .1, far: 100,
    view: { width, height, eyeOffsetX: 0, framebufferWidth: width, framebufferHeight: height } });
  const uniforms = [...projection.matrix, 0, 0, width, height];
  const localPositions = positions.map((v, i) => Math.fround(v - camera[i % 3]));
  const reference = { positions: localPositions, indices, uniforms };
  const reverse = { ...reference, indices: indices.map((v, i) => indices[i - i % 3 + (2 - i % 3)]) };
  const raised = { ...reference, positions: localPositions.map((v, i) => Math.fround(v + (i % 3 === 1 ? 1 : 0))) };
  const plan = { schema: 1, width, height, wgsl: createIndexedTerrainHitWGSL(), variants: [
    { id: 'reference', meshes: [reference] }, { id: 'reverse-winding', meshes: [reverse] },
    { id: 'raised-control', meshes: [raised] }, { id: 'restored', meshes: [reference] },
  ] };
  function oracle(mesh, x, y) {
    const rd = unit([((x + .5 - width / 2) / height) * tan, -1,
      ((y + .5 - height / 2) / height) * tan]);
    let closest = null;
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const vertex = id => mesh.positions.slice(id * 3, id * 3 + 3);
      const p = vertex(mesh.indices[i]), e1 = sub(vertex(mesh.indices[i + 1]), p),
        e2 = sub(vertex(mesh.indices[i + 2]), p), h = cross(rd, e2), det = dot(e1, h);
      if (Math.abs(det) < 1e-10) continue;
      const s = p.map(v => -v), u = dot(s, h) / det, q = cross(s, e1), v = dot(rd, q) / det,
        distance = dot(e2, q) / det;
      if (u >= 0 && v >= 0 && u + v <= 1 && distance > 0 && (!closest || distance < closest[3]))
        closest = [...unit(cross(e1, e2)), distance];
    }
    if (!closest) throw Error(`Oracle missing terrain at ${x},${y}`);
    return closest;
  }
  return { plan, oracle, sourceHeightSha256: base.sourceHeightSha256,
    distanceTolerance: 1e-4, normalTolerance: 2e-4 };
}

export function analyzeIndexedTerrainHits(result, fixture) {
  const { plan } = fixture;
  if (result?.schema !== 1 || result.width !== plan.width || result.height !== plan.height
      || result.adapter?.backend !== 'Vulkan' || result.shaderSha256 !== sha(plan.wgsl)
      || !Array.isArray(result.errors) || result.errors.length
      || !Array.isArray(result.variants) || JSON.stringify(result.variants.map(v => v.id))
        !== JSON.stringify(plan.variants.map(v => v.id))) throw Error('Complete matching GPU hit report required');
  const arrays = result.variants.map(v => {
    if (!Array.isArray(v.words) || v.words.length !== plan.width * plan.height * 4
        || !v.words.every(w => Number.isInteger(w) && w >= 0 && w <= 0xffffffff)) throw Error('Complete words required');
    const words = Uint32Array.from(v.words);
    if (sha(words) !== v.sha256) throw Error('Word identity');
    return new Float32Array(words.buffer);
  });
  let maxDistanceError = 0, maxNormalError = 0, changedDistances = 0;
  for (let variant = 0; variant < arrays.length; variant++) {
    const values = arrays[variant], mesh = plan.variants[variant].meshes[0];
    for (let y = 0; y < plan.height; y++) for (let x = 0; x < plan.width; x++) {
      const i = (y * plan.width + x) * 4, expected = fixture.oracle(mesh, x, y);
      if (!values.subarray(i, i + 4).every(Number.isFinite) || values[i + 3] <= 0) throw Error('Missing/invalid GPU hit');
      const normalError = Math.hypot(...expected.slice(0, 3).map((v, c) => v - values[i + c]));
      const distanceError = Math.abs(expected[3] - values[i + 3]);
      maxNormalError = Math.max(maxNormalError, normalError);
      maxDistanceError = Math.max(maxDistanceError, distanceError);
      if (normalError > fixture.normalTolerance || distanceError > fixture.distanceTolerance)
        throw Error(`Hit oracle failed at variant${variant}/${x},${y}: normal${normalError},distance${distanceError}`);
      if (variant === 2 && Math.abs(values[i + 3] - arrays[0][i + 3]) > .5) changedDistances++;
    }
  }
  if (changedDistances !== plan.width * plan.height) throw Error('Raised control did not change every distance');
  if (result.variants[0].sha256 !== result.variants[3].sha256) throw Error('Restored output differs');
  return { pixelsPerVariant: plan.width * plan.height, maxDistanceError, maxNormalError,
    raisedChangedDistances: changedDistances, restoredExact: true };
}
