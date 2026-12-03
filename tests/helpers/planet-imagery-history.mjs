import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
const compact = source => source.replace(/\s+/g, '');
const original = compact(`
fn sampleGroundTexture(normal: vec3f) -> vec3f {
  let uTex = atan2(normal.z, normal.x) / 6.2831853 + 0.5;
  let vTex = 0.5 - asin(clamp(normal.y, -1.0, 1.0)) / 3.14159265;
  var groundColor = pow(textureSampleLevel(groundTexture, groundSampler, vec2f(uTex, vTex), 0.0).rgb, vec3f(1.04));
  if (u.terrainTile.x > 0.5) {
    let lon = atan2(normal.z, normal.x) * 180.0 / 3.14159265;
    let lat = asin(clamp(normal.y, -1.0, 1.0)) * 180.0 / 3.14159265;
    let inside = step(u.terrainTile.y, lon) * step(lon, u.terrainTile.z) *
      step(u.terrainTile.w, lat) * step(lat, u.terrainTile.x);
    if (inside > 0.5) {
      let tuv = vec2f(
        (lon - u.terrainTile.y) / max(0.0001, u.terrainTile.z - u.terrainTile.y),
        (u.terrainTile.x - lat) / max(0.0001, u.terrainTile.x - u.terrainTile.w)
      );
      let normalTile = textureSampleLevel(terrainTexture, groundSampler, clamp(tuv, vec2f(0.0), vec2f(1.0)), 0.0).rgb;
      let tileNormal = normalize(normalTile * 2.0 - 1.0);
      let hill = clamp(tileNormal.z * 0.55 + tileNormal.y * 0.30 + 0.35, 0.0, 1.0);
      let reliefCol = mix(vec3f(0.17, 0.20, 0.18), vec3f(0.75, 0.72, 0.61), hill);
      groundColor = mix(groundColor, reliefCol, 0.72);
    }
  }
  return groundColor;
}
fn sampleNightTexture(normal: vec3f) -> vec3f {
  let uTex = atan2(normal.z, normal.x) / 6.2831853 + 0.5;
  let vTex = 0.5 - asin(clamp(normal.y, -1.0, 1.0)) / 3.14159265;
  let lights = textureSampleLevel(nightTexture, groundSampler, vec2f(uTex, vTex), 0.0).rgb;
  return pow(max(lights, vec3f(0.0)), vec3f(1.55));
}
`);

// Isolate the GPU-verified photo/axis/partial-coverage change, retaining transport hashes.
export function restorePlanetImageryHistory(source) {
  const overviewBegin = source.indexOf('constOVERVIEW_PARENT_GRAZING_INCIDENCE_MIN');
  const begin = overviewBegin >= 0 ? overviewBegin : source.indexOf('fnsampleGroundTexture(');
  const end = source.indexOf('fnintersectBox(', begin);
  assert.ok(begin >= 0 && end > begin, 'one planetary material block');
  const current = source.slice(begin, end);
  assert.equal(createHash('sha256').update(current).digest('hex'),
    '04939ee34de724975d04525cc532f6cc40ad6d50d029f78e116b9c2cf56fa5af', 'exact reviewed planetary photo block');
  const callWithView = compact(`// Use the actual ray segment, not the camera's height above reference datum.
    let photoFootprint = dist * tan(radians(uFov()) * 0.5) / max(uResolution().y, 1.0);
    let groundTex = sampleGroundTexture(bodyN, photoFootprint, rd);`);
  const callFootprint = compact(`// Use the actual ray segment, not the camera's height above reference datum.
    let photoFootprint = dist * tan(radians(uFov()) * 0.5) / max(uResolution().y, 1.0);
    let groundTex = sampleGroundTexture(bodyN, photoFootprint);`);
  const restored = source.slice(0, begin) + original + source.slice(end);
  const call = restored.split(callWithView).length === 2 ? callWithView
    : restored.split(callFootprint).length === 2 ? callFootprint : null;
  assert.ok(call, 'one reviewed ray-footprint call site');
  return restored.replace(call, 'letgroundTex=sampleGroundTexture(bodyN);');
}
