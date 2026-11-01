/** Research-only certificate: all possibly winning global roots are masked by
 * one resident patch. Does not cap/rewrite the canonical root solver.
 */
export function createTerrainMaskPrefixWGSL() {
  return `
fn terrainPrefixFinite3(value: vec3f) -> bool {
  return all((bitcast<vec3u>(value) & vec3u(0x7f800000u)) != vec3u(0x7f800000u));
}
fn terrainPrefixMaskedAt(base: i32, ro: vec3f, rd: vec3f, end: f32) -> bool {
  if (!terrainPatchPayloadOkAt(base) || !terrainPrefixFinite3(ro) || !terrainPrefixFinite3(rd)
    || any(abs(ro) > vec3f(1.0e15)) || any(abs(rd) > vec3f(1.0e15))
    || !(end >= 0.01 && end <= 1.0e12)) { return false; }
  let origin = terrainPatchOriginAt(base);
  let east = terrainPatchEastAt(base); let up = terrainPatchUpAt(base); let south = terrainPatchSouthAt(base);
  if (!terrainPrefixFinite3(origin) || any(abs(origin) > vec3f(1.0e15)) || !terrainPrefixFinite3(east) || !terrainPrefixFinite3(up)
    || !terrainPrefixFinite3(south) || any(abs(east) > vec3f(2.0)) || any(abs(up) > vec3f(2.0))
    || any(abs(south) > vec3f(2.0))) { return false; }
  let first = ro + rd * 0.01; let last = ro + rd * end;
  let a = sceneToTerrainLocalAt(base, first); let b = sceneToTerrainLocalAt(base, last);
  if (!terrainPrefixFinite3(first) || !terrainPrefixFinite3(last)
    || !terrainPrefixFinite3(a) || !terrainPrefixFinite3(b)) { return false; }
  let gamma = 0.00000762939453125;
  let magnitude = abs(ro) + abs(rd) * end + abs(origin) + vec3f(1.0);
  let limits = vec4f(terrainReadAt(base, TERRAIN_HDR_MIN_X), terrainReadAt(base, TERRAIN_HDR_MAX_X),
    terrainReadAt(base, TERRAIN_HDR_MIN_Z), terrainReadAt(base, TERRAIN_HDR_MAX_Z));
  if (any((bitcast<vec4u>(limits) & vec4u(0x7f800000u)) == vec4u(0x7f800000u))
    || any(abs(limits) > vec4f(1.0e15))) { return false; }
  let errorX = gamma * (dot(abs(east), magnitude) + max(abs(a.x), abs(b.x)) + max(abs(limits.x),abs(limits.y)) + 1.0);
  let errorZ = gamma * (dot(abs(south), magnitude) + max(abs(a.z), abs(b.z)) + max(abs(limits.z),abs(limits.w)) + 1.0);
  if (!(min(a.x, b.x) > limits.x + errorX && max(a.x, b.x) < limits.y - errorX
    && min(a.z, b.z) > limits.z + errorZ && max(a.z, b.z) < limits.w - errorZ)) { return false; }
  let center = uBodyCenter();
  if (!terrainPrefixFinite3(center) || any(abs(center) > vec3f(1.0e15))) { return false; }
  let q0 = first - center; let q1 = last - center;
  // Keep the canonical normalize() predicate finite and away from underflow.
  if (!terrainPrefixFinite3(q0) || !terrainPrefixFinite3(q1)
    || any(abs(q0) > vec3f(1.0e15)) || any(abs(q1) > vec3f(1.0e15))
    || dot(q0,q0) < 1.0e-6 || dot(q1,q1) < 1.0e-6) { return false; }
  let hemiError = gamma * (dot(abs(up), abs(ro) + abs(rd) * end + abs(center) + vec3f(1.0)) + 1.0);
  return min(dot(q0, up), dot(q1, up)) > hemiError;
}
fn terrainPrefixMasked(ro: vec3f, rd: vec3f, end: f32) -> bool {
  if (terrainAtlasActive()) {
    let count = i32(terrainPatch[TERRAIN_DIR_PATCH_COUNT] + 0.5);
    if (count < 1 || count > TERRAIN_MAX_PATCHES) { return false; }
    for (var patchIndex = 0; patchIndex < count; patchIndex++) {
      let base = terrainAtlasPatchBase(patchIndex);
      if (base >= 0 && terrainPrefixMaskedAt(base, ro, rd, end)) { return true; }
    }
    return false;
  }
  return terrainPrefixMaskedAt(0, ro, rd, end);
}
`;
}

export function applyTerrainMaskPrefix(source, functionRange, { names = ['intersectGravityBodyHit', 'intersectGravityBodyDistanceHit'] } = {}) {
  if (typeof source !== 'string' || typeof functionRange !== 'function' || source.includes('fn terrainPrefixMasked')) throw TypeError('Fresh canonical terrain body source required');
  if (!Array.isArray(names) || !names.length || new Set(names).size !== names.length
    || names.some(name => !['intersectGravityBodyHit', 'intersectGravityBodyDistanceHit'].includes(name))) throw TypeError('Explicit body function selection required');
  const terrain = '  let terrainMinT = terrainExplicitRayMinT(ro);\n  let terrain = intersectTerrainPatch(ro, rd, terrainMinT, 1.0e12);';
  const guard = '  if (uGravityBodyRadius() < 0.5) { return out; }';
  for (const name of names) {
    const range = functionRange(source, name), body = range.text;
    if (!Number.isSafeInteger(range.start) || !Number.isSafeInteger(range.end) || range.start < 0 || range.end > source.length
      || range.end <= range.start || source.slice(range.start, range.end) !== body || !body.startsWith('fn ' + name + '(')) throw Error('Body function range drift');
    if (body.split(terrain).length !== 2 || body.split(guard).length !== 2
      || !body.includes('var out: GravityBodyHit;') || !body.includes('var sphereT = -1.0;')) throw Error('Canonical body ownership drift: ' + name);
    const next = body.replace(terrain, '').replace(guard, guard + '\n' + terrain + `
  if (terrain.x > terrainMinT && terrainPrefixMasked(ro, rd, terrain.x)) {
    out.t = terrain.x; out.isTerrain = 1.0; out.normal = terrain.yzw;
    return out;
  }`);
    source = source.slice(0, range.start) + next + source.slice(range.end);
  }
  return source + createTerrainMaskPrefixWGSL();
}
