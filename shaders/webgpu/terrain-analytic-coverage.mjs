import { createTerrainClippedVertexWGSL } from './terrain-clip-polygon.mjs';

// Explicit triangle candidates; not authoritative world/global visibility.
export function createTerrainAnalyticCoverageWGSL(triangleIntersectionWGSL, canonicalCameraWGSL = null, options = {}) {
  const { clipDepth = false, residentOrigin = false } = options;
  if (typeof clipDepth !== 'boolean') throw TypeError('clipDepth must be boolean');
  if (typeof residentOrigin !== 'boolean') throw TypeError('residentOrigin must be boolean');
  if (typeof triangleIntersectionWGSL !== 'string'
      || !triangleIntersectionWGSL.startsWith('fn terrainIntersectTriangle('))
    throw TypeError('Canonical triangle intersection WGSL is required');
  let source = `
${triangleIntersectionWGSL}
struct TerrainView { viewProjection: mat4x4f, viewport: vec4f, };
@group(0) @binding(0) var<uniform> terrainView: TerrainView;
@group(0) @binding(1) var<storage, read> triangleVertices: array<vec4f>;
struct TriangleSurface {
  @builtin(position) clip: vec4f,
  @location(0) @interpolate(flat) a: vec3f,
  @location(1) @interpolate(flat) b: vec3f,
  @location(2) @interpolate(flat) c: vec3f,
};
@vertex fn terrainMeshVertex(@builtin(vertex_index) corner: u32,
  @builtin(instance_index) triangle: u32) -> TriangleSurface {
  let a = triangleVertices[triangle * 3u].xyz;
  let b = triangleVertices[triangle * 3u + 1u].xyz;
  let c = triangleVertices[triangle * 3u + 2u].xyz;
  let pa = terrainView.viewProjection * vec4f(a, 1.0);
  let pb = terrainView.viewProjection * vec4f(b, 1.0);
  let pc = terrainView.viewProjection * vec4f(c, 1.0);
  // Host rejects near/far crossings. One pixel covers raster subpixel snapping.
  let padding = 2.0 / terrainView.viewport.zw;
  let lo = max(vec2f(-1.0), min(pa.xy / pa.w, min(pb.xy / pb.w, pc.xy / pc.w)) - padding);
  let hi = min(vec2f(1.0), max(pa.xy / pa.w, max(pb.xy / pb.w, pc.xy / pc.w)) + padding);
  let corners = array<vec2f, 6>(vec2f(0.0, 0.0), vec2f(1.0, 0.0), vec2f(0.0, 1.0),
    vec2f(0.0, 1.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0));
  var out: TriangleSurface;
  out.clip = vec4f(mix(lo, hi, corners[corner]), 0.0, 1.0);
  out.a = a; out.b = b; out.c = c;
  return out;
}
struct TriangleHit { @location(0) hit: vec4f, @builtin(frag_depth) depth: f32, };
@fragment fn terrainMeshFragment(input: TriangleSurface) -> TriangleHit {
  let matrix = terrainView.viewProjection;
  let rowX = vec3f(matrix[0].x, matrix[1].x, matrix[2].x);
  let rowY = vec3f(matrix[0].y, matrix[1].y, matrix[2].y);
  let rowW = vec3f(matrix[0].w, matrix[1].w, matrix[2].w);
  let uv = (input.clip.xy - terrainView.viewport.xy) / terrainView.viewport.zw;
  let ndc = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  let line = cross(rowX - ndc.x * rowW, rowY - ndc.y * rowW);
  let lineSquared = dot(line, line);
  if (!(lineSquared > 1.0e-30 && lineSquared < 3.4e38)) { discard; }
  let ray = normalize(select(-line, line, dot(line, rowW) > 0.0));
  let e1 = input.b - input.a;
  let e2 = input.c - input.a;
  let distance = terrainIntersectTriangle(0.0, 0.0, 0.0, ray.x, ray.y, ray.z,
    input.a.x, input.a.y, input.a.z, input.b.x, input.b.y, input.b.z,
    input.c.x, input.c.y, input.c.z);
  if (!(distance > 0.0 && distance < 1.0e12)) { discard; }
  let clip = matrix * vec4f(ray * distance, 1.0);
  let normal = cross(e1, e2);
  let normalSquared = dot(normal, normal);
  let depth = clip.z / clip.w;
  if (!(normalSquared > 1.0e-30 && normalSquared < 3.4e38 && depth >= 0.0 && depth <= 1.0)) { discard; }
  var out: TriangleHit;
  out.hit = vec4f(normalize(normal), distance);
  out.depth = depth;
  return out;
}
`;
  if (clipDepth) {
    const vertex = source.match(/@vertex fn terrainMeshVertex\([\s\S]*?^\}/m)?.[0];
    if (!vertex) throw Error('Analytic vertex assembly drift');
    source = source.replace(vertex, createTerrainClippedVertexWGSL());
  }
  if (residentOrigin) {
    source = source.replace('viewport: vec4f, };', 'viewport: vec4f, cameraOffset: vec4f, };');
    for (const index of ['triangle * 3u', 'triangle * 3u + 1u', 'triangle * 3u + 2u']) {
      const fetch = `triangleVertices[${index}].xyz`;
      if (source.split(fetch).length !== 2) throw Error('Resident vertex assembly drift');
      source = source.replace(fetch, `${fetch} - terrainView.cameraOffset.xyz`);
    }
  }
  if (canonicalCameraWGSL === null) return source;
  if (typeof canonicalCameraWGSL !== 'string'
      || canonicalCameraWGSL.split('fn terrainPrimaryPixelRay(').length !== 2)
    throw TypeError('Closed canonical primary-camera WGSL is required');
  const begin = source.indexOf('  let rowX = vec3f(matrix[0].x');
  const end = source.indexOf('  let e1 = input.b - input.a;', begin);
  if (begin < 0 || end < begin) throw Error('Analytic camera assembly drift');
  return canonicalCameraWGSL + '\n' + source.slice(0, begin)
    + '  let ray = terrainPrimaryPixelRay(vec2i(input.clip.xy));\n' + source.slice(end);
}
