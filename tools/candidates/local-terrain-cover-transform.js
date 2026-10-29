(function () {
const functionText = (source, name) => window.EngineWgslModuleSelector.functionRange(source, name).text;

const certificate=`
// A single convex patch must own the whole interval, not just its endpoint union.
fn terrainCoversBodyInterval(ro: vec3f, rd: vec3f, endT: f32) -> bool {
  if (!(endT > 0.01)) { return false; }
  let atlas = terrainAtlasActive();
  var count = 1;
  if (atlas) { count = i32(terrainPatch[TERRAIN_DIR_PATCH_COUNT] + 0.5); }
  let first = ro + rd * 0.01;
  let last = ro + rd * endT;
  if (!(all(abs(first) <= vec3f(1.0e12)) && all(abs(last) <= vec3f(1.0e12))
    && all(abs(uBodyCenter()) <= vec3f(1.0e12)))) { return false; }
  for (var p = 0; p < count; p++) {
    var base = 0;
    if (atlas) { base = terrainAtlasPatchBase(p); }
    if (base < 0 || !terrainPatchPayloadOkAt(base)) { continue; }
    let origin = terrainPatchOriginAt(base);
    let east = terrainPatchEastAt(base);
    let up = terrainPatchUpAt(base);
    let south = terrainPatchSouthAt(base);
    if (!(dot(east, east) >= 0.25 && dot(east, east) <= 4.0
      && dot(up, up) >= 0.25 && dot(up, up) <= 4.0
      && dot(south, south) >= 0.25 && dot(south, south) <= 4.0)) { continue; }
    // Enclose roundoff in ray evaluation, subtraction and the three-term dots.
    // Generous margins deliberately reject boundary/large-coordinate cases.
    let magnitude = vec3f(1.0) + abs(ro) + abs(rd) * max(endT, 0.01) + abs(origin);
    let marginX = dot(magnitude, abs(east)) * 0.00002;
    let marginZ = dot(magnitude, abs(south)) * 0.00002;
    let a = sceneToTerrainLocalAt(base, first);
    let b = sceneToTerrainLocalAt(base, last);
    let lo = vec2f(terrainReadAt(base, TERRAIN_HDR_MIN_X), terrainReadAt(base, TERRAIN_HDR_MIN_Z));
    let hi = vec2f(terrainReadAt(base, TERRAIN_HDR_MAX_X), terrainReadAt(base, TERRAIN_HDR_MAX_Z));
    let margin = vec2f(marginX, marginZ);
    if (!(all(min(a.xz, b.xz) > lo + margin) && all(max(a.xz, b.xz) < hi - margin))) { continue; }
    let hemisphereMargin = dot(vec3f(1.0) + abs(ro) + abs(rd) * endT + abs(uBodyCenter()), abs(up)) * 0.00002;
    if (dot(first - uBodyCenter(), up) > hemisphereMargin
      && dot(last - uBodyCenter(), up) > hemisphereMargin) { return true; }
  }
  return false;
}
`;

function installLocalTerrainCover(source){
  if(source.includes('fn terrainCoversBodyInterval('))throw Error('Terrain cover already installed');
  let result=source;
  for(const name of ['intersectGravityBodyHit','intersectGravityBodyDistanceHit']){
    if(!source.includes(`fn ${name}(`))continue;
    const before=functionText(source,name);
    const queries='  let terrainMinT = terrainExplicitRayMinT(ro);\n  let terrain = intersectTerrainPatch(ro, rd, terrainMinT, 1.0e12);\n';
    const guard='  if (uGravityBodyRadius() < 0.5) { return out; }\n';
    if(before.split(queries).length!==2||before.split(guard).length!==2)throw Error(`Terrain cover root policy changed: ${name}`);
    const after=before.replace(queries,'').replace(guard,guard+queries+`  if (terrain.x > terrainMinT && terrainCoversBodyInterval(ro, rd, terrain.x)) {
    out.t = terrain.x;
    out.isTerrain = 1.0;
    out.normal = terrain.yzw;
    return out;
  }
`);
    result=result.replace(before,after);
  }
  if(result===source)throw Error('No body root consumer');
  return result+'\n'+certificate;
}
window.EngineShaderChunks = window.EngineShaderChunks || {};
window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, { installLocalTerrainCoverWGSL: installLocalTerrainCover });
})();
