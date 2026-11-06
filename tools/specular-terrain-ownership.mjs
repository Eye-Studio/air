// QA-only ownership shortcut. Original global root arithmetic is untouched.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { assertAuditedSingleRayExpand } from './specular-relief-queue.mjs';
import { transformDryExpandCapture } from './dry-specular-capture.mjs';

const ownership = `
fn terrainOwnedMaxAbs(v: vec3f) -> f32 { return max(max(abs(v.x), abs(v.y)), abs(v.z)); }
fn terrainOwnsPrefixAt(base: i32, ro: vec3f, delta: vec3f) -> bool {
  if (!terrainPatchPayloadOkAt(base)) { return false; }
  let origin = terrainPatchOriginAt(base);
  let east = terrainPatchEastAt(base);
  let up = terrainPatchUpAt(base);
  let south = terrainPatchSouthAt(base);
  let center = uBodyCenter();
  if (!(all(abs(ro) <= vec3f(1e6)) && all(abs(delta) <= vec3f(1e6))
    && all(abs(origin) <= vec3f(1e6)) && all(abs(center) <= vec3f(1e8))
    && all(abs(east) <= vec3f(2.0)) && all(abs(up) <= vec3f(2.0))
    && all(abs(south) <= vec3f(2.0)))) { return false; }
  let end = ro + delta;
  let local0 = sceneToTerrainLocalAt(base, ro);
  let local1 = sceneToTerrainLocalAt(base, end);
  let bounds = vec4f(terrainReadAt(base, TERRAIN_HDR_MIN_X), terrainReadAt(base, TERRAIN_HDR_MAX_X),
    terrainReadAt(base, TERRAIN_HDR_MIN_Z), terrainReadAt(base, TERRAIN_HDR_MAX_Z));
  if (!all(abs(bounds) <= vec4f(1e6))) { return false; }
  // The same affine mask rectangle owns the whole segment, not two different tiles.
  let localScale = max(1.0, terrainOwnedMaxAbs(ro) + terrainOwnedMaxAbs(delta) + terrainOwnedMaxAbs(origin));
  let margin = max(1.0, localScale * 1e-4);
  if (!(min(local0.x, local1.x) > bounds.x + margin && max(local0.x, local1.x) < bounds.y - margin
    && min(local0.z, local1.z) > bounds.z + margin && max(local0.z, local1.z) < bounds.w - margin)) { return false; }
  let bodyScale = max(1.0, terrainOwnedMaxAbs(ro) + terrainOwnedMaxAbs(delta) + terrainOwnedMaxAbs(center));
  let hemisphereMargin = bodyScale * 1e-4;
  return dot(ro - center, up) > hemisphereMargin && dot(end - center, up) > hemisphereMargin;
}
fn terrainOwnsPrefix(ro: vec3f, rd: vec3f, t: f32) -> bool {
  if (!(t > 0.0 && t < 1e6)) { return false; }
  let delta = rd * t;
  if (!terrainAtlasActive()) { return terrainOwnsPrefixAt(0, ro, delta); }
  let count = i32(terrainPatch[TERRAIN_DIR_PATCH_COUNT] + 0.5);
  for (var p = 0; p < count; p += 1) {
    let base = terrainAtlasPatchBase(p);
    if (base >= 0 && terrainOwnsPrefixAt(base, ro, delta)) { return true; }
  }
  return false;
}
`;

export function ownedTerrainExpand(source, range) {
  assertAuditedSingleRayExpand(source);
  const body = range(source, 'intersectGravityBodyHit');
  const query = '  let terrainMinT = terrainExplicitRayMinT(ro);\n  let terrain = intersectTerrainPatch(ro, rd, terrainMinT, 1.0e12);\n';
  const guard = '  if (uGravityBodyRadius() < 0.5) { return out; }';
  if (body.text.split(query).length !== 2 || body.text.split(guard).length !== 2) throw Error('Body ownership boundary changed');
  const replacement = body.text.replace(query, '').replace(guard, guard + '\n' + query + `
  if (terrain.x > terrainMinT && terrainOwnsPrefix(ro, rd, terrain.x)) {
    out.t = terrain.x; out.isTerrain = 1.0; out.normal = terrain.yzw;
    return out;
  }`);
  return source.slice(0, body.start) + replacement + source.slice(body.end) + ownership;
}

export function ownedTerrainCapture(bytes, range) {
  return transformDryExpandCapture(bytes, source => ownedTerrainExpand(source, range));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4 || process.argv[2] === process.argv[3]) throw Error('Usage: SOURCE.airspc NEW.airspc');
  const loaded = await loadRayTransport('specular');
  writeFileSync(process.argv[3], ownedTerrainCapture(readFileSync(process.argv[2]), loaded.builder.functionRange), { flag: 'wx' });
}
