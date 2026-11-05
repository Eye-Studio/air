import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { createBoundaryLockedGridLods } from '../engine/terrain/boundary-locked-lod.mjs';
import { packIndexedTerrainMesh } from '../rhi/indexed-terrain-mesh.mjs';
import { createIndexedTerrainDepthWGSL } from '../shaders/webgpu/terrain-indexed-depth.mjs';
const sha = b => createHash('sha256').update(b).digest('hex');

export async function createIndexedTerrainFixture() {
  const raw = gunzipSync(await readFile(new URL('../docs/evidence/regular-grid-lod-frame217-20261105.f32.gz', import.meta.url)));
  if (sha(raw) !== '6bb9185bc2d7adc8d80ffca412fb11d67104ffc1c9769bcdaa63b673d72297bd') throw Error('Terrain source identity');
  const source = new DataView(raw.buffer, raw.byteOffset, raw.byteLength), cells = 64, spacing = 4;
  const heights = new Float32Array(65 ** 2), mirrored = new Float32Array(heights.length);
  for (let z = 0; z <= cells; z++) for (let x = 0; x <= cells; x++)
    heights[z * 65 + x] = source.getFloat32(((z + 96) * 257 + x + 96) * 4, true);
  for (let z = 0; z <= cells; z++) for (let x = 0; x <= cells; x++) mirrored[z * 65 + x] = heights[z * 65 + cells - x];
  const left = createBoundaryLockedGridLods({ cells, spacing, heights });
  const right = createBoundaryLockedGridLods({ cells, spacing, heights: mirrored });
  const frame = { cells, spacing, cellOriginZ: 0,
    regionOrigin: { x: 0, y: 6371000, z: -128 }, renderOrigin: { x: 256, y: 6371000, z: 0 },
    east: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 }, south: { x: 0, y: 0, z: 1 } };
  const errors = {};
  function mesh(producer, id, origin, tag, name) {
    const packed = packIndexedTerrainMesh(producer.copyMesh(id), { ...frame, cellOriginX: origin });
    errors[name] = packed.errorMeters;
    return { positions: Array.from(packed.positions), indices: Array.from(packed.indices), uniforms:
      [1 / 256, 0, 0, 0, 0, 0, -1 / 20, 0, 0, 1 / 128, 0, 0, 0, 0, .5, 1, tag, 0, 0, 0] };
  }
  const a = mesh(left, 'stride-1', 0, 1, 'left');
  const b = mesh(right, 'stride-1', cells, 2, 'rightReference');
  const c = mesh(right, 'stride-64', cells, 2, 'rightCoarse');
  const gap = mesh(right, 'stride-64', cells + 1, 2, 'rightGap');
  // Dyadic projection puts every mesh vertex exactly on an integer pixel.
  // This isolates geometry/depth from implementation-dependent subpixel snapping.
  const worldPoint = (pixel, row) => [((pixel + .5) / 256 * 2 - 1) * 256,
    (1 - (row + .5) / 128 * 2) * 128];
  function referenceDepthAt(pixel, row) {
    const [x, z] = worldPoint(pixel, row), data = x < 0 ? heights : mirrored;
    const gx = (x < 0 ? x + 256 : x) / 4, gz = (z + 128) / 4;
    const ix = Math.floor(gx), iz = Math.floor(gz), u = gx - ix, v = gz - iz;
    const a = data[iz * 65 + ix], b = data[iz * 65 + ix + 1];
    const c = data[(iz + 1) * 65 + ix], d = data[(iz + 1) * 65 + ix + 1];
    const height = u + v <= 1 ? a * (1 - u - v) + b * u + c * v
      : b * (1 - v) + c * (1 - u) + d * (u + v - 1);
    return .5 + Math.fround(-1 / 20) * height;
  }
  function triangleDepthAt(m, pixel, row) {
    const [x, z] = worldPoint(pixel, row), p = m.positions;
    for (let i = 0; i < m.indices.length; i += 3) {
      const a = m.indices[i] * 3, b = m.indices[i + 1] * 3, c = m.indices[i + 2] * 3;
      const det = (p[b + 2] - p[c + 2]) * (p[a] - p[c]) + (p[c] - p[b]) * (p[a + 2] - p[c + 2]);
      const u = ((p[b + 2] - p[c + 2]) * (x - p[c]) + (p[c] - p[b]) * (z - p[c + 2])) / det;
      const v = ((p[c + 2] - p[a + 2]) * (x - p[c]) + (p[a] - p[c]) * (z - p[c + 2])) / det;
      if (u >= -1e-10 && v >= -1e-10 && u + v <= 1 + 1e-10)
        return .5 + Math.fround(-1 / 20) * (u * p[a + 1] + v * p[b + 1] + (1 - u - v) * p[c + 1]);
    }
    throw Error('CPU fixture mesh coverage');
  }
  const plan = { schema: 1, width: 256, height: 128, wgsl: createIndexedTerrainDepthWGSL(), variants: [
    { id: 'reference', meshes: [a, b] }, { id: 'mixed', meshes: [a, c] },
    { id: 'gap-control', meshes: [a, gap] }, { id: 'restored', meshes: [a, b] }] };
  return { plan, errors, depthPerMetre: 1 / 20, sourceHeightSha256: sha(raw), referenceDepthAt,
    coarseDepthAt: (x, y) => triangleDepthAt(c, x, y), gapDepthAt: (x, y) => triangleDepthAt(gap, x, y),
    isGap: x => { const wx = worldPoint(x, 0)[0]; return wx >= 0 && wx < 4; },
    scope: 'Actual central64x64-cell crop plus mirrored neighbor; orthographic coverage/depth fixture, not whole planet/stereo/lighting/FPS' };
}

export function analyzeIndexedTerrainFixture(result, fixture) {
  const plan = fixture.plan, expectedIds = plan.variants.map(v => v.id);
  if (result?.schema !== 1 || result.width !== plan.width || result.height !== plan.height
      || result.adapter?.backend !== 'Vulkan' || typeof result.adapter?.name !== 'string'
      || result.shaderSha256 !== sha(plan.wgsl) || !Array.isArray(result.errors) || result.errors.length
      || !Array.isArray(result.variants) || JSON.stringify(result.variants.map(v => v.id)) !== JSON.stringify(expectedIds)) throw Error('Complete matching terrain probe required');
  const words = result.variants.map(v => {
    if (!Array.isArray(v.words) || v.words.length !== plan.width * plan.height * 4
      || !v.words.every(x => Number.isInteger(x) && x >= 0 && x <= 0xffffffff)) throw Error('Complete word readback');
    const typed = Uint32Array.from(v.words);
    if (sha(typed) !== v.sha256) throw Error('Readback identity');
    return typed;
  });
  const [reference, mixed, negative, restored] = words.map(w => new Float32Array(w.buffer));
  let holes = 0, negativeHoles = 0, maxDepthDifference = 0, maxOracleError = 0;
  const tolerance = (fixture.errors.rightReference + fixture.errors.rightCoarse) * fixture.depthPerMetre + 1e-6;
  for (let p = 0; p < plan.width * plan.height; p++) {
    const i = p * 4, expectedTag = p % plan.width < plan.width / 2 ? 1 : 2;
    const x = p % plan.width, y = Math.floor(p / plan.width);
    if (![...reference.subarray(i, i + 4), ...mixed.subarray(i, i + 4), ...negative.subarray(i, i + 4)].every(Number.isFinite)) throw Error('Nonfinite terrain output');
    if (reference[i + 3] !== 1 || reference[i + 1] !== expectedTag) throw Error('Reference coverage/class');
    const referenceError = Math.abs(reference[i] - fixture.referenceDepthAt(x, y));
    if (referenceError > 1e-6) throw Error('Independent reference depth');
    maxOracleError = Math.max(maxOracleError, referenceError);
    if (mixed[i + 3] !== 1) holes++;
    else if (mixed[i + 1] !== expectedTag) throw Error('Mixed patch ownership');
    if (expectedTag === 1 && !words[0].subarray(i, i + 4).every((w, k) => w === words[1][i + k]))
      throw Error('Unchanged left patch changed');
    if (negative[i + 3] !== 1) negativeHoles++;
    if (fixture.isGap(x)) {
      if (!negative.subarray(i, i + 4).every(v => v === 0)) throw Error('Gap strip must be clear');
    } else {
      if (negative[i + 3] !== 1 || negative[i + 1] !== expectedTag) throw Error('Gap control lost unrelated coverage');
      const error = Math.abs(negative[i] - (expectedTag === 1 ? fixture.referenceDepthAt(x, y) : fixture.gapDepthAt(x, y)));
      if (error > 1e-6) throw Error('Independent gap depth');
      maxOracleError = Math.max(maxOracleError, error);
    }
    if (mixed[i + 3] === 1) {
      const error = Math.abs(mixed[i] - (expectedTag === 1 ? fixture.referenceDepthAt(x, y) : fixture.coarseDepthAt(x, y)));
      if (error > 1e-6) throw Error('Independent mixed depth');
      maxOracleError = Math.max(maxOracleError, error);
    }
    const difference = Math.abs(reference[i] - mixed[i]);
    maxDepthDifference = Math.max(maxDepthDifference, difference);
    if (mixed[i + 3] === 1 && difference > tolerance) throw Error('Depth exceeds position allowance');
  }
  if (holes || negativeHoles < plan.height || !words[0].every((w, i) => w === words[3][i])
      || !restored.every(Number.isFinite)) throw Error('Seam discrimination/restoration');
  return { holes, negativeHoles, maxDepthDifference, tolerance, maxOracleError,
    shaderSha256: sha(plan.wgsl), scope: fixture.scope, restoredExact: true };
}
