// One WGSL source for browser/native indexed-terrain depth/coverage validation.
export function createIndexedTerrainDepthWGSL() {
  return `
struct TerrainView { viewProjection: mat4x4f, tag: vec4f, };
@group(0) @binding(0) var<uniform> terrainView: TerrainView;
@vertex fn terrainMeshVertex(@location(0) position: vec3f) -> @builtin(position) vec4f {
  return terrainView.viewProjection * vec4f(position, 1.0);
}
@fragment fn terrainMeshFragment(@builtin(position) position: vec4f) -> @location(0) vec4f {
  return vec4f(position.z, terrainView.tag.x, 0.0, 1.0);
}
`;
}
