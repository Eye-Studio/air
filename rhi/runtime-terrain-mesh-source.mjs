import { createBoundaryLockedGridLods } from '../engine/terrain/boundary-locked-lod.mjs';
import { packIndexedTerrainMesh } from './indexed-terrain-mesh.mjs';

const fail = message => { throw RangeError(`Runtime terrain mesh source: ${message}`); };
const vector = (v, name) => {
  if (!v || !['x', 'y', 'z'].every(k => typeof v[k] === 'number' && Number.isFinite(v[k])))
    fail(name);
  return Object.freeze({ x: v.x, y: v.y, z: v.z });
};
const typed = (v, name) => ArrayBuffer.isView(v)
  && Object.prototype.toString.call(v) === `[object ${name}]`;
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;

/** Owned render snapshot with measured, budgeted height conversion included in
 * every positional certificate, not a physics replacement. The host must revise its
 * source key when rebuilding a snapshot of the same mutable patch identity. */
export function createRuntimeTerrainMeshSource(patch, { maxHeightErrorMeters = 1e-4 } = {}) {
  if (!Number.isFinite(maxHeightErrorMeters) || maxHeightErrorMeters < 0)
    fail('maxHeightErrorMeters must be finite and nonnegative');
  const { cells, spacing, count, minX, minZ, maxX, maxZ, halfExtent } = patch?.grid ?? {};
  if (!Number.isInteger(cells) || cells < 1 || cells > 512 || (cells & (cells - 1)) !== 0
      || !Number.isFinite(spacing) || spacing < 1e-6 || cells * spacing > 8192
      || count !== cells + 1 || halfExtent !== cells * spacing / 2
      || !Number.isFinite(minX) || !Number.isFinite(minZ)
      || maxX !== minX + cells * spacing || maxZ !== minZ + cells * spacing)
    fail('regular lattice/dimensions');
  const cellOriginX = minX / spacing, cellOriginZ = minZ / spacing;
  if (![cellOriginX, cellOriginZ].every(v => Number.isSafeInteger(v) && Math.abs(v) <= 2 ** 26)
      || cellOriginX * spacing !== minX || cellOriginZ * spacing !== minZ)
    fail('integer cell origin');

  const frame = patch?.frame;
  const regionOrigin = vector(frame?.origin, 'frame.origin');
  const east = vector(frame?.east, 'frame.east');
  const up = vector(frame?.up, 'frame.up');
  const south = vector(frame?.south, 'frame.south');
  const axes = [east, up, south];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++)
    if (Math.abs(dot(axes[i], axes[j]) - Number(i === j)) > 1e-10)
      fail('orthonormal frame');
  const cross = { x: east.y * up.z - east.z * up.y,
    y: east.z * up.x - east.x * up.z, z: east.x * up.y - east.y * up.x };
  if (dot(cross, south) < 1 - 1e-10) fail('frame handedness');

  const { positions, indices, vertexCount, triangleCount } = patch?.mesh ?? {};
  if (!typed(positions, 'Float64Array') || !typed(indices, 'Uint32Array')
      || vertexCount !== count ** 2 || triangleCount !== 2 * cells ** 2
      || positions.length !== 3 * count ** 2 || indices.length !== 6 * cells ** 2)
    fail('mesh dimensions/typed arrays');
  const heights = new Float32Array(count ** 2);
  let heightConversionErrorMeters = 0;
  for (let id = 0; id < heights.length; id++) {
    const x = id % count, z = Math.floor(id / count), height = positions[id * 3 + 1];
    // Both expressions must agree: packing uses the shared integer lattice,
    // whereas runtime query geometry uses min + cell * spacing.
    if (positions[id * 3] !== minX + x * spacing
        || positions[id * 3] !== (cellOriginX + x) * spacing
        || positions[id * 3 + 2] !== minZ + z * spacing
        || positions[id * 3 + 2] !== (cellOriginZ + z) * spacing)
      fail('exact source X/Z lattice');
    const converted = Math.fround(height);
    if (!Number.isFinite(height) || !Number.isFinite(converted)) fail('finite f64/f32 height');
    heightConversionErrorMeters = Math.max(heightConversionErrorMeters, Math.abs(converted - height));
    heights[id] = converted;
  }
  if (heightConversionErrorMeters > maxHeightErrorMeters)
    fail(`height conversion error ${heightConversionErrorMeters} exceeds maxHeightErrorMeters ${maxHeightErrorMeters}`);
  for (let z = 0; z < cells; z++) for (let x = 0; x < cells; x++) {
    const a = z * count + x, b = a + 1, c = a + count, d = c + 1;
    const expected = [a, c, b, b, c, d], offset = (z * cells + x) * 6;
    for (let k = 0; k < 6; k++)
      if (indices[offset + k] !== expected[k]) fail('canonical acb/bcd topology or winding');
  }
  const lods = createBoundaryLockedGridLods({ cells, spacing, heights });
  // Conversion bounds the difference of the two fine triangle fields by
  // barycentric convexity. Add it to the LOD bound before world-space packing.
  const withConversion = error => {
    const sum = error + heightConversionErrorMeters;
    return error > 0 && heightConversionErrorMeters > 0 ? sum + sum * Number.EPSILON : sum;
  };
  const levels = Object.freeze(lods.levels.map(level => Object.freeze({
    ...level, errorMeters: withConversion(level.errorMeters),
  })));
  const renderOrigin = Object.freeze([regionOrigin.x, regionOrigin.y, regionOrigin.z]);
  return Object.freeze({ source: patch, renderOrigin, levels, heightConversionErrorMeters,
    pack(lodId, origin = renderOrigin) {
      if (!Array.isArray(origin) || origin.length !== 3 || !origin.every(Number.isFinite))
        fail('renderOrigin must be a finite xyz array');
      const mesh = lods.copyMesh(lodId);
      mesh.errorMeters = withConversion(mesh.errorMeters);
      return packIndexedTerrainMesh(mesh, {
        cells, spacing, cellOriginX, cellOriginZ, regionOrigin, east, up, south,
        renderOrigin: { x: origin[0], y: origin[1], z: origin[2] },
      });
    },
  });
}
