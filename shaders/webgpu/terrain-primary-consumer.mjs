const bindings = `
struct TerrainPrimaryAdmission { header: vec4u, };
@group(2) @binding(0) var terrainPrimaryTexture: texture_2d<f32>;
@group(2) @binding(1) var<uniform> terrainPrimaryAdmission: TerrainPrimaryAdmission;
fn terrainPrimaryHint(pixel: vec2i, ro: vec3f) -> vec4f {
  let dims = textureDimensions(terrainPrimaryTexture);
  let header = terrainPrimaryAdmission.header;
  if (header.x != 1u || header.w != 1u || any(header.yz != dims)
      || any(pixel < vec2i(0)) || any(vec2u(pixel) >= dims)) { return vec4f(-1.0); }
  let value = textureLoad(terrainPrimaryTexture, pixel, 0);
  let finite = all((bitcast<vec4u>(value) & vec4u(0x7f800000u)) != vec4u(0x7f800000u));
  let n2 = dot(value.xyz, value.xyz);
  if (!finite || !(value.w > terrainExplicitRayMinT(ro) && value.w < 1.0e12)
      || !(abs(n2 - 1.0) < 1.0e-4)) { return vec4f(-1.0); }
  return vec4f(value.w, value.xyz);
}
`;
function once(source, from, to) {
  if (source.split(from).length !== 2) throw Error(`Terrain primary consumer assembly drift: ${from}`);
  return source.replace(from, to);
}

/** Explicit primary-only specialization. Complete-source coverage and source /
 * view identity must be admitted by the host. A texture miss is NOT a world miss.
 * Global query/masking, object ordering, water and material code stay canonical.
 */
export function createTerrainPrimaryConsumerWGSL(source, selector) {
  if (typeof source !== 'string' || typeof selector?.functionRange !== 'function'
      || typeof selector?.selectStageModuleSource !== 'function'
      || /@group\(2\)/.test(source)) throw TypeError('Closed canonical trace source and selector required');
  const extract = name => selector.functionRange(source, name).text;
  let body = once(extract('intersectGravityBodyHit'),
    'fn intersectGravityBodyHit(ro: vec3f, rd: vec3f)',
    'fn terrainPrimaryGravityBodyHit(ro: vec3f, rd: vec3f, terrainHint: vec4f)');
  body = once(body, '  let terrain = intersectTerrainPatch(ro, rd, terrainMinT, 1.0e12);',
    `  var terrain = terrainHint;
  if (!(terrain.x > terrainMinT && terrain.x < 1.0e12)) {
    terrain = intersectTerrainPatch(ro, rd, terrainMinT, 1.0e12);
  }`);
  let opaque = once(extract('traceOpaqueSceneResult'),
    'fn traceOpaqueSceneResult(ro: vec3f, rd: vec3f, skipRing: f32)',
    'fn terrainPrimaryOpaqueResult(ro: vec3f, rd: vec3f, skipRing: f32, terrainHint: vec4f)');
  opaque = once(opaque, 'intersectGravityBodyHit(ro, rd)', 'terrainPrimaryGravityBodyHit(ro, rd, terrainHint)');
  let scene = once(extract('traceSceneResult'),
    'fn traceSceneResult(ro: vec3f, rd: vec3f, skipRing: f32)',
    'fn terrainPrimarySceneResult(ro: vec3f, rd: vec3f, skipRing: f32, terrainHint: vec4f)');
  scene = once(scene, 'traceOpaqueSceneResult(ro, rd, skipRing)', 'terrainPrimaryOpaqueResult(ro, rd, skipRing, terrainHint)');
  const range = selector.functionRange(source, 'traceMain');
  const entry = once(range.text, '  let hit = traceScene(camPos, rd);',
    '  let hit = terrainPrimarySceneResult(camPos, rd, 0.0, terrainPrimaryHint(pixel, camPos)).hit;');
  const candidate = source.slice(0, range.start) + entry + source.slice(range.end)
    + bindings + '\n' + body + '\n' + opaque + '\n' + scene;
  return selector.selectStageModuleSource(candidate, 'traceMain');
}
