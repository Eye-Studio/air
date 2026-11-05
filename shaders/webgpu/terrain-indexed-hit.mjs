// Geometry candidate only. A later owner must merge global/object visibility.
export function createIndexedTerrainHitWGSL() {
  return `
struct TerrainView { viewProjection: mat4x4f, viewport: vec4f, };
@group(0) @binding(0) var<uniform> terrainView: TerrainView;
struct TerrainSurface {
  @builtin(position) clip: vec4f,
  @location(0) position: vec3f,
};
@vertex fn terrainMeshVertex(@location(0) position: vec3f) -> TerrainSurface {
  var out: TerrainSurface;
  out.clip = terrainView.viewProjection * vec4f(position, 1.0);
  out.position = position;
  return out;
}
@fragment fn terrainMeshFragment(input: TerrainSurface,
  @builtin(front_facing) front: bool) -> @location(0) vec4f {
  // Framebuffer Y points down. Keep the indexed winding, including back faces.
  let screenNormal = cross(dpdx(input.position), dpdy(input.position));
  let normal = normalize(select(screenNormal, -screenNormal, front));
  let matrix = terrainView.viewProjection;
  let rowX = vec3f(matrix[0].x, matrix[1].x, matrix[2].x);
  let rowY = vec3f(matrix[0].y, matrix[1].y, matrix[2].y);
  let rowW = vec3f(matrix[0].w, matrix[1].w, matrix[2].w);
  let uv = (input.clip.xy - terrainView.viewport.xy) / terrainView.viewport.zw;
  let ndc = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  let line = cross(rowX - ndc.x * rowW, rowY - ndc.y * rowW);
  let ray = normalize(select(-line, line, dot(line, rowW) > 0.0));
  // Vertices and matrix are camera-relative. Raster interpolation lies on the
  // triangle plane but subpixel snapping need not put it on the canonical ray.
  let distance = dot(normal, input.position) / dot(normal, ray);
  return vec4f(normal, distance);
}
`;
}
