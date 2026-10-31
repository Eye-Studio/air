/** Shared explicit-terrain query candidate; no active renderer binding/install.
 * Requires read-only terrainBvhData: array<f32> and canonical terrain triangle,
 * normal and AABB helpers. Coordinates are patch-local, not planetary f32.
 */
export const TERRAIN_TRIANGLE_BVH_WGSL = `
struct TerrainTriangleBvhResult {
  hit: vec4f,
  triangle: u32,
  status: u32,
  nodeTests: u32,
  triangleTests: u32,
}

fn terrainTriangleBvhQuery(ro: vec3f, rd: vec3f, tMin: f32, tMax: f32,
  nodeCount: u32, triangleOffset: u32, triangleCount: u32) -> TerrainTriangleBvhResult {
  var out = TerrainTriangleBvhResult(vec4f(-1.0), 0xffffffffu, 2u, 0u, 0u);
  let finiteMax = bitcast<f32>(0x7f7fffffu);
  let rayLengthSquared = dot(rd, rd);
  if (nodeCount == 0u || triangleCount == 0u || triangleCount > 524288u
      || nodeCount != 2u * triangleCount - 1u || triangleOffset != nodeCount * 8u
      || triangleOffset + triangleCount * 16u > arrayLength(&terrainBvhData)
      || !(tMin >= 0.0 && tMax >= tMin && tMax <= finiteMax)
      || !all(abs(ro) <= vec3f(finiteMax)) || !all(abs(rd) <= vec3f(finiteMax))
      || !(rayLengthSquared > 0.0 && rayLengthSquared <= finiteMax)) { return out; }
  var node = 0u;
  var bestT = tMax;
  var bestTriangle = 0xffffffffu;
  loop {
    if (node >= nodeCount) { break; }
    out.nodeTests += 1u;
    if (out.nodeTests > nodeCount) { return out; }
    let offset = node * 8u;
    let escapeFloat = terrainBvhData[offset + 3u];
    let triangleFloat = terrainBvhData[offset + 7u];
    if (!(escapeFloat > f32(node) && escapeFloat <= f32(nodeCount)
        && escapeFloat == floor(escapeFloat))) { return out; }
    let escape = u32(escapeFloat);
    let lo = vec3f(terrainBvhData[offset], terrainBvhData[offset + 1u], terrainBvhData[offset + 2u]);
    let hi = vec3f(terrainBvhData[offset + 4u], terrainBvhData[offset + 5u], terrainBvhData[offset + 6u]);
    if (!all(lo <= hi) || !all(abs(lo) <= vec3f(finiteMax))
        || !all(abs(hi) <= vec3f(finiteMax))) { return out; }
    let clip = clipTerrainRayAabb(ro.x, ro.y, ro.z, rd.x, rd.y, rd.z, lo, hi, tMin, bestT);
    if (clip.x > clip.y) { node = escape; continue; }
    if (triangleFloat == -1.0) { node += 1u; continue; }
    if (!(triangleFloat >= 0.0 && triangleFloat < f32(triangleCount)
        && triangleFloat == floor(triangleFloat))) { return out; }
    let triangle = u32(triangleFloat);
    let start = triangleOffset + triangle * 16u;
    let a = vec3f(terrainBvhData[start], terrainBvhData[start + 1u], terrainBvhData[start + 2u]);
    let b = vec3f(terrainBvhData[start + 3u], terrainBvhData[start + 4u], terrainBvhData[start + 5u]);
    let c = vec3f(terrainBvhData[start + 6u], terrainBvhData[start + 7u], terrainBvhData[start + 8u]);
    out.triangleTests += 1u;
    let t = terrainIntersectTriangle(ro.x, ro.y, ro.z, rd.x, rd.y, rd.z,
      a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    if (t >= tMin && t <= tMax && (bestTriangle == 0xffffffffu
        || t < bestT || (t == bestT && triangle < bestTriangle))) {
      bestT = t;
      bestTriangle = triangle;
    }
    node = escape;
  }
  out.status = 1u;
  out.triangle = bestTriangle;
  if (bestTriangle != 0xffffffffu) {
    let start = triangleOffset + bestTriangle * 16u;
    let n = terrainTriangleNormalLocal(terrainBvhData[start], terrainBvhData[start + 1u], terrainBvhData[start + 2u],
      terrainBvhData[start + 3u], terrainBvhData[start + 4u], terrainBvhData[start + 5u],
      terrainBvhData[start + 6u], terrainBvhData[start + 7u], terrainBvhData[start + 8u]);
    out.hit = vec4f(bestT, n);
  }
  return out;
}
`;
