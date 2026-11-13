/** OFF far-only triangle prototype. No source-resolution, LOD-error or scalar
 * field equivalence claim. Arrays are caller-owned; normals are radial, not DEM
 * slope normals. Numeric positions are NOT metres unless metersPerUnit is one.
 */
export function buildPlanetOverviewMesh({ world, radius, sampleHeight,
  longitudeSegments = 128, latitudeSegments = 64, metersPerUnit = 1000 } = {}) {
  if (!world || typeof world.latLonToWorld !== 'function' || typeof sampleHeight !== 'function')
    throw TypeError('World mapping and synchronous height sampler required');
  if (!Number.isFinite(radius) || radius <= 0 || !Number.isFinite(metersPerUnit) || metersPerUnit <= 0
    || !Number.isFinite(radius / metersPerUnit) || radius / metersPerUnit <= 0)
    throw RangeError('Finite positive radius and unit scale required');
  const w = longitudeSegments, h = latitudeSegments;
  if (!Number.isSafeInteger(w) || w < 3 || !Number.isSafeInteger(h) || h < 2
    || w > 131072 || h > 131072) throw RangeError('Invalid overview subdivisions');
  const vertices = (w + 1) * (h + 1), triangles = 2 * w * (h - 1);
  if (vertices > 393216 || triangles > 131072) throw RangeError('Overview mesh budget exceeded');
  const body = { center: { x: 0, y: 0, z: 0 }, radius, geodeticModel: 'sphere' };
  const positions = new Float64Array(vertices * 3), normals = new Float32Array(vertices * 3);
  const uvs = new Float32Array(vertices * 2), indices = new Uint32Array(triangles * 3);
  let sampledMinimum = Infinity, sampledMaximum = -Infinity, sampleCount = 0;
  for (let y = 0; y <= h; y++) {
    const lat = 90 - y * 180 / h, pole = y === 0 || y === h;
    for (let x = 0; x <= w; x++) {
      const i = y * (w + 1) + x, p = i * 3, first = y * (w + 1) * 3;
      uvs[i * 2] = x / w; uvs[i * 2 + 1] = y / h;
      if (x > 0 && (pole || x === w)) {
        positions.set(positions.subarray(first, first + 3), p);
        normals.set(normals.subarray(first, first + 3), p);
        continue;
      }
      const lon = pole ? 0 : -180 + x * 360 / w;
      const height = sampleHeight(lat, lon); sampleCount++;
      if (!Number.isFinite(height) || !(radius + height > 0) || !Number.isFinite(radius + height))
        throw RangeError('Finite height outside positive radial domain');
      sampledMinimum = Math.min(sampledMinimum, height); sampledMaximum = Math.max(sampledMaximum, height);
      const point = world.latLonToWorld({ lat, lon, height }, body);
      const values = pole ? [0, (y === 0 ? 1 : -1) * (radius + height), 0]
        : [point?.x, point?.y, point?.z];
      const length = Math.hypot(...values);
      if (!(length > 0) || !Number.isFinite(length)) throw RangeError('Invalid world mapping');
      for (let k = 0; k < 3; k++) {
        const scaled = values[k] / metersPerUnit;
        if (!Number.isFinite(scaled)) throw RangeError('Overview coordinate overflow');
        positions[p + k] = scaled; normals[p + k] = values[k] / length;
      }
    }
  }
  let next = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const a = y * (w + 1) + x, b = a + 1, c = a + w + 1, d = c + 1;
    if (y > 0) { indices.set([a, c, b], next); next += 3; }
    if (y < h - 1) { indices.set([b, c, d], next); next += 3; }
  }
  return { mesh: { positions, normals, uvs, indices }, metadata: Object.freeze({
    farOnly: true, metersPerUnit, queryMinDistanceMeters: .001 * metersPerUnit,
    radiusMeters: radius, longitudeSegments: w, latitudeSegments: h,
    vertexCount: vertices, triangleCount: triangles, sampleCount, sampledMinimum, sampledMaximum,
    frame: 'body-centric center-zero; north +Y, Greenwich +Z, east +X',
    model: 'sphere plus sampled radial heights', normals: 'radial approximation, not terrain slope',
    scope: 'Far prototype only; not metre-based rebased-owner input. No continuous error, canonical-field equivalence, native/physics or runtime activation.'
  }) };
}
