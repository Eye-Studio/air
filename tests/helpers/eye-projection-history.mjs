const compact = source => source.replace(/\s+/g, '');

// Exact WGSL delta from 4c6b8f30f, reversed only for the historical mono hash.
const changes = [
  [`// left, right, down, up eye tangents (presentation EyeProjection order); all zero => legacy symmetric uFov().
    eyeProjectionTangents: vec4f,`, ''],
  ['fn uEyeProjectionTangents() -> vec4f { return u.eyeProjectionTangents; }', ''],
  [`fn proPrimaryRayDirection(baseUv: vec2f) -> vec3f {
    let tangents = uEyeProjectionTangents();
    let legacy = max(abs(tangents.x), max(abs(tangents.y), max(abs(tangents.z), abs(tangents.w)))) < 1.0e-8;
    if (legacy) {
      let fovScale = tan(radians(uFov()) * 0.5);
      return normalize(uCamForward() + baseUv.x * fovScale * uCamRight() + baseUv.y * fovScale * uCamUp());
    }
    let res = uResolution();
    let u = baseUv.x * (res.y / res.x) + 0.5;
    let v = 0.5 - baseUv.y;
    let x = tangents.x + u * (tangents.y - tangents.x);
    let y = tangents.w - v * (tangents.w - tangents.z);
    return normalize(uCamForward() + x * uCamRight() + y * uCamUp());
  }`, ''],
  ['let rdIdeal = proPrimaryRayDirection(baseUv);', `let fovScale = tan(radians(uFov()) * 0.5);
    let rdIdeal = normalize(forward + baseUv.x * fovScale * right + baseUv.y * fovScale * up);`],
  ['let rdIdeal = proPrimaryRayDirection(uv);',
    'let rdIdeal = normalize(forward + uv.x * fovScale * right + uv.y * fovScale * up);'],
].map(pair => pair.map(compact));

export function restoreEyeProjectionHistory(source) {
  let restored = compact(source);
  for (const [actual, historical] of changes) {
    if (restored.split(actual).length > 2) throw Error('Duplicate stereo WGSL fragment');
    restored = restored.replace(actual, historical);
  }
  if (/eyeProjectionTangents|uEyeProjectionTangents|proPrimaryRayDirection/.test(restored)) {
    throw Error('Unexpected stereo WGSL fragment');
  }
  return restored;
}
