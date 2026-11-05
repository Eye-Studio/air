// Replacement vertex stage only; the caller supplies TriangleSurface and existing bindings.
export function createTerrainClippedVertexWGSL() {
  return `
struct TerrainClipPolygon { points: array<vec4f, 8>, count: u32, };
fn terrainClipFinite(p: vec4f) -> bool {
  return all((bitcast<vec4u>(p) & vec4u(0x7f800000u)) != vec4u(0x7f800000u));
}
fn terrainClipDistance(p: vec4f, plane: u32) -> f32 {
  if (plane == 0u) { return p.z; }
  return p.w - p.z;
}
fn terrainClipPlane(input: TerrainClipPolygon, plane: u32) -> TerrainClipPolygon {
  var result: TerrainClipPolygon;
  if (input.count == 0u) { return result; }
  var previous = input.points[input.count - 1u];
  var previousDistance = terrainClipDistance(previous, plane);
  for (var i = 0u; i < input.count; i++) {
    let current = input.points[i];
    let distance = terrainClipDistance(current, plane);
    if ((distance >= 0.0) != (previousDistance >= 0.0)) {
      // Opposite signs guarantee a nonzero denominator; scaling avoids overflow.
      let scale = max(abs(previousDistance), abs(distance));
      let d0 = previousDistance / scale;
      let d1 = distance / scale;
      let t = d0 / (d0 - d1);
      var crossing = previous * (1.0 - t) + current * t;
      if (plane == 0u) { crossing.z = 0.0; }
      else { crossing.z = crossing.w; }
      result.points[result.count] = crossing;
      result.count++;
    }
    if (distance >= 0.0) {
      result.points[result.count] = current;
      result.count++;
    }
    previous = current;
    previousDistance = distance;
  }
  return result;
}
@vertex fn terrainMeshVertex(@builtin(vertex_index) corner: u32,
  @builtin(instance_index) triangle: u32) -> TriangleSurface {
  let a = triangleVertices[triangle * 3u].xyz;
  let b = triangleVertices[triangle * 3u + 1u].xyz;
  let c = triangleVertices[triangle * 3u + 2u].xyz;
  var out: TriangleSurface;
  out.a = a; out.b = b; out.c = c;
  // Every corner returns the same offscreen point on empty/invalid input.
  out.clip = vec4f(2.0, 2.0, 0.0, 1.0);
  var polygon: TerrainClipPolygon;
  polygon.points[0] = terrainView.viewProjection * vec4f(a, 1.0);
  polygon.points[1] = terrainView.viewProjection * vec4f(b, 1.0);
  polygon.points[2] = terrainView.viewProjection * vec4f(c, 1.0);
  polygon.count = 3u;
  for (var i = 0u; i < 3u; i++) {
    let p = polygon.points[i];
    if (!terrainClipFinite(p) || !terrainClipFinite(vec4f(p.w - p.z))) { return out; }
  }
  polygon = terrainClipPlane(polygon, 0u);
  polygon = terrainClipPlane(polygon, 1u);
  if (polygon.count == 0u) { return out; }
  var lo = vec2f(1.0);
  var hi = vec2f(-1.0);
  var hasPositiveW = false;
  for (var i = 0u; i < polygon.count; i++) {
    let p = polygon.points[i];
    if (!terrainClipFinite(p) || p.w < 0.0) { return out; }
    var projected = sign(p.xy);
    if (p.w > 0.0) {
      // Saturation before division prevents overflow, preserving viewport bounds.
      projected = clamp(p.xy, vec2f(-p.w), vec2f(p.w)) / p.w;
      hasPositiveW = true;
    } else if (all(p.xy == vec2f(0.0))) {
      // The homogeneous origin contributes no additional projected extent.
      continue;
    }
    lo = min(lo, projected);
    hi = max(hi, projected);
  }
  if (!hasPositiveW) { return out; }
  let padding = 2.0 / terrainView.viewport.zw;
  lo = max(vec2f(-1.0), lo - padding);
  hi = min(vec2f(1.0), hi + padding);
  let corners = array<vec2f, 6>(vec2f(0.0, 0.0), vec2f(1.0, 0.0), vec2f(0.0, 1.0),
    vec2f(0.0, 1.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0));
  out.clip = vec4f(mix(lo, hi, corners[corner]), 0.0, 1.0);
  return out;
}
`;
}
