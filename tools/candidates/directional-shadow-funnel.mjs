// Tools-only source candidate; no GPU equivalence or compile-cost acceptance.
// Locked to createRayShadowDirectionalWGSL and the independent pre-funnel
// literal in tests/directional-shadow-funnel.test.mjs by the transform tests.
export const DIRECTIONAL_SHADOW_FUNNEL_WGSL = `fn directionalShadow(pos: vec3f, normal: vec3f, lightDir: vec3f, receiverIsGravityBody: f32) -> f32 {
  if (u.flags0.y < 0.5) { return 1.0; }
  let ro = pos + normal * 0.025 + lightDir * 0.002;
  let hardShadow = u.flags0.z < 0.5;
  if (u.flags0.z < 2.5) {
    var visibility = 0.0;
    let sampleCount = select(10, 1, hardShadow);
    let boxThreshold = select(0.015, 0.0, hardShadow);
    var sunRadius = 0.0;
    var diskRight = vec3f(0.0);
    var diskUp = vec3f(0.0);
    if (!hardShadow) {
      sunRadius = max(u.atmosphereParams.y, 0.00001);
      let basis = diskBasis(lightDir);
      diskRight = basis[0];
      diskUp = basis[1];
    }
    for (var i = 0; i < 12; i = i + 1) {
      if (i >= sampleCount) { break; }
      var dir = lightDir;
      var sampleRo = ro;
      if (!hardShadow) {
        var d: vec2f;
        let ds = diskSample(i);
        d = normalize(ds) * sqrt(length(ds));
        dir = normalize(lightDir + (diskRight * d.x + diskUp * d.y) * sunRadius);
        sampleRo = pos + normal * 0.025 + dir * 0.002;
      }
      var blocked = false;
      for (var b = 0; b < boxCount(); b = b + 1) {
        let h = intersectBox(sampleRo, dir, boxes[b]);
        if (h.t > boxThreshold) { blocked = true; break; }
      }
      if (!blocked) {
        for (var sIdx = 0; sIdx < sphereCount(); sIdx = sIdx + 1) {
          let s = spheres[sIdx];
          if (receiverIsGravityBody > 0.5) {
            if (directionalSphereBlock(pos, dir, s.centerRadius.xyz, s.centerRadius.w)) { blocked = true; break; }
          } else {
            let tS = intersectSphere(sampleRo, dir, s.centerRadius.xyz, s.centerRadius.w);
            if (tS > 0.0) { blocked = true; break; }
          }
        }
      }
      if (!blocked && receiverIsGravityBody < 0.5) {
        let tP = intersectGravityBody(sampleRo, dir);
        if (tP > 0.0) { blocked = true; }
      }
      if (!blocked && characterShadowBlocked(sampleRo, dir, 1.0e20)) {
        blocked = true;
      }
      if (!blocked) { visibility = visibility + 1.0; }
    }
    return visibility / f32(sampleCount);
  }
  let sunRadius = max(u.atmosphereParams.y, 0.00001);
  var visibility = 1.0;
  var boxVisibility = 0.0;
  let basis = diskBasis(lightDir);
  let diskRight = basis[0];
  let diskUp = basis[1];
  for (var sampleIdx = 0; sampleIdx < 12; sampleIdx = sampleIdx + 1) {
    let ds = diskSample(sampleIdx);
    let d = normalize(ds) * sqrt(length(ds));
    let dir = normalize(lightDir + (diskRight * d.x + diskUp * d.y) * sunRadius);
    let sampleRo = pos + normal * 0.025 + dir * 0.002;
    var blocked = false;
    for (var b = 0; b < boxCount(); b = b + 1) {
      let h = intersectBox(sampleRo, dir, boxes[b]);
      if (h.t > 0.015) { blocked = true; break; }
    }
    if (!blocked) { boxVisibility = boxVisibility + 1.0; }
  }
  visibility = visibility * (boxVisibility / 12.0);
  if (visibility <= 0.001) { return 0.0; }
  for (var i = 0; i < sphereCount(); i = i + 1) {
    let s = spheres[i];
    let toSphere = s.centerRadius.xyz - ro;
    let dist = length(toSphere);
    let radius = s.centerRadius.w;
    if (dist < radius * 0.85) { continue; }
    let sphereDir = toSphere / dist;
    let forward = dot(sphereDir, lightDir);
    if (forward <= 0.0) { continue; }
    let blockerRadius = radius / max(dist, radius + 0.0001);
    let separation = sqrt(max(0.0, 2.0 * (1.0 - clamp(forward, -1.0, 1.0))));
    let inner = abs(blockerRadius - sunRadius);
    let outer = blockerRadius + sunRadius;
    let covered = 1.0 - smoothstep(inner, outer, separation);
    visibility = visibility * (1.0 - clamp(covered, 0.0, 1.0));
    if (visibility <= 0.001) { return 0.0; }
  }
  if (characterShadowBlocked(ro, lightDir, 1.0e20)) {
    return 0.0;
  }
  return clamp(visibility, 0.0, 1.0);
}`;

// Strict original-source admission, sharing only the unchanged analytic tail.
const ORIGINAL_PREFIX = `fn directionalShadow(pos: vec3f, normal: vec3f, lightDir: vec3f, receiverIsGravityBody: f32) -> f32 {
  if (u.flags0.y < 0.5) { return 1.0; }
  let ro = pos + normal * 0.025 + lightDir * 0.002;
  if (u.flags0.z < 0.5) {
    for (var b = 0; b < boxCount(); b = b + 1) {
      let h = intersectBox(ro, lightDir, boxes[b]);
      if (h.t > 0.0) { return 0.0; }
    }
    for (var i = 0; i < sphereCount(); i = i + 1) {
      let s = spheres[i];
      if (receiverIsGravityBody > 0.5) {
        if (directionalSphereBlock(pos, lightDir, s.centerRadius.xyz, s.centerRadius.w)) { return 0.0; }
      } else {
        let tS = intersectSphere(ro, lightDir, s.centerRadius.xyz, s.centerRadius.w);
        if (tS > 0.0) { return 0.0; }
      }
    }
    if (receiverIsGravityBody < 0.5) {
      let tP = intersectGravityBody(ro, lightDir);
      if (tP > 0.0) { return 0.0; }
    }
    if (characterShadowBlocked(ro, lightDir, 1.0e20)) {
      return 0.0;
    }
    return 1.0;
  }
  if (u.flags0.z < 2.5) {
    var visibility = 0.0;
    var sampleCount = 10;
    let sunRadius = max(u.atmosphereParams.y, 0.00001);
    let basis = diskBasis(lightDir);
    let diskRight = basis[0];
    let diskUp = basis[1];
    for (var i = 0; i < 12; i = i + 1) {
      if (i >= sampleCount) { break; }
      var d: vec2f;
      let ds = diskSample(i);
      d = normalize(ds) * sqrt(length(ds));
      let dir = normalize(lightDir + (diskRight * d.x + diskUp * d.y) * sunRadius);
      let sampleRo = pos + normal * 0.025 + dir * 0.002;
      var blocked = false;
      for (var b = 0; b < boxCount(); b = b + 1) {
        let h = intersectBox(sampleRo, dir, boxes[b]);
        if (h.t > 0.015) { blocked = true; break; }
      }
      if (!blocked) {
        for (var sIdx = 0; sIdx < sphereCount(); sIdx = sIdx + 1) {
          let s = spheres[sIdx];
          if (receiverIsGravityBody > 0.5) {
            if (directionalSphereBlock(pos, dir, s.centerRadius.xyz, s.centerRadius.w)) { blocked = true; break; }
          } else {
            let tS = intersectSphere(sampleRo, dir, s.centerRadius.xyz, s.centerRadius.w);
            if (tS > 0.0) { blocked = true; break; }
          }
        }
      }
      if (!blocked && receiverIsGravityBody < 0.5) {
        let tP = intersectGravityBody(sampleRo, dir);
        if (tP > 0.0) { blocked = true; }
      }
      if (!blocked && characterShadowBlocked(sampleRo, dir, 1.0e20)) {
        blocked = true;
      }
      if (!blocked) { visibility = visibility + 1.0; }
    }
    return visibility / f32(sampleCount);
  }
`;
const TAIL = '  let sunRadius = max(u.atmosphereParams.y, 0.00001);\n  var visibility = 1.0;';
const ORIGINAL = ORIGINAL_PREFIX + DIRECTIONAL_SHADOW_FUNNEL_WGSL.slice(DIRECTIONAL_SHADOW_FUNNEL_WGSL.indexOf(TAIL));
const FILE = 'specular-solar-lighting.wgsl';

/** Pure, synchronous QA graph transform. Only the admitted function may change;
 * untouched sources and the original manifest retain their identities.
 */
export function applyDirectionalShadowFunnel(graph, functionRange) {
  const source = graph?.files?.[FILE];
  if (typeof source !== 'string' || graph?.manifest?.entryPoint !== 'specularMain' || typeof functionRange !== 'function') {
    throw TypeError('Specular solar graph and functionRange required');
  }
  if ((source.match(/\bfn\s+directionalShadow\s*\(/g) || []).length !== 1) {
    throw Error('Expected one directionalShadow function');
  }
  const range = functionRange(source, 'directionalShadow');
  if (!range || !Number.isInteger(range.start) || !Number.isInteger(range.end)
    || range.start < 0 || range.end <= range.start || range.end > source.length
    || range.text !== source.slice(range.start, range.end)) throw Error('Invalid directionalShadow range');
  const text = range.text.replace(/\r\n/g, '\n');
  if (text === DIRECTIONAL_SHADOW_FUNNEL_WGSL) throw Error('Directional shadow funnel already applied');
  if (text !== ORIGINAL) throw Error('Unexpected directionalShadow source');
  return { ...graph, files: { ...graph.files,
    [FILE]: source.slice(0, range.start) + DIRECTIONAL_SHADOW_FUNNEL_WGSL + source.slice(range.end) } };
}
