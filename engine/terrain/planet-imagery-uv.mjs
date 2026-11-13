/** Equirectangular day-map coordinates for the resident triangle mesh.
 * Longitude is unwrapped around the patch anchor; U must use repeat sampling.
 * Polar/seam triangles that cannot share one continuous chart fail closed. */
export function createPlanetImageryUvs({ patch, world, body } = {}) {
  const positions = patch?.mesh?.positions, indices = patch?.mesh?.indices;
  if (!positions || positions.length % 3 || !indices || indices.length % 3
      || typeof patch.localToWorld !== 'function' || typeof world?.worldToGeodetic !== 'function'
      || !Number.isFinite(patch.anchor?.lon)) throw TypeError('Resident geographic patch and world mapping required');
  const count = positions.length / 3, anchor = patch.anchor.lon;
  if (count < 3 || count > 393216 || indices.length < 3 || indices.length > 393216 || Math.abs(anchor) > 180)
    throw RangeError('Bounded geographic imagery mesh required');
  const result = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const point = patch.localToWorld({ x: positions[i * 3], y: positions[i * 3 + 1], z: positions[i * 3 + 2] });
    const geo = world.worldToGeodetic(point, body);
    if (!Number.isFinite(geo.lat) || !Number.isFinite(geo.lon) || Math.abs(geo.lat) > 90)
      throw RangeError('Finite geographic vertex required');
    const delta = ((geo.lon - anchor + 180) % 360 + 360) % 360 - 180;
    result[i * 2] = (anchor + delta + 180) / 360;
    result[i * 2 + 1] = (90 - geo.lat) / 180;
  }
  for (let i = 0; i < indices.length; i += 3) {
    const values = [];
    for (let j = 0; j < 3; j++) {
      const index = indices[i + j];
      if (!Number.isSafeInteger(index) || index < 0 || index >= count) throw RangeError('Imagery triangle index');
      values.push(result[index * 2]);
    }
    if (Math.max(...values) - Math.min(...values) > .5) throw RangeError('Imagery triangle crosses chart discontinuity');
  }
  return result;
}
