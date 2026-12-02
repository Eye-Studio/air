(function () {
  function createRayShadowDirectionalWGSL() {
    return `
fn directionalShadow(pos: vec3f, normal: vec3f, lightDir: vec3f, receiverIsGravityBody: f32) -> f32 {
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
}
`;
  }

  function sha256(text) {
    if (typeof window.EngineDirectionalShadowQaDigest === 'function') {
      return window.EngineDirectionalShadowQaDigest(text);
    }
    throw new Error('Directional shadow QA digest hook missing in native assembly');
  }

  const DIRECTIONAL_SHADOW_POLICY_PIN = Object.freeze({
    sha256: '2d4ae667d1d8eea8d1e219c5633327473e6adfdcf7cf735c438e81bbff2b427f',
    igbPerFn: 2,
  });
  const SOLAR_LIGHTING_FILES = Object.freeze(['glass-solar-lighting.wgsl', 'specular-solar-lighting.wgsl']);
  const ANALYTIC_HEAD = `  let sunRadius = max(u.atmosphereParams.y, 0.00001);
  var visibility = 1.0;
  var boxVisibility = 0.0;`;
  const HARD_SOFT_HEAD = 'if (u.flags0.z < 0.5) {';
  const MARK = 'let hardShadow = u.flags0.z < 0.5;';

  const MERGED_HARD_SOFT = `${MARK}
    var sampleCount = select(10, 1, hardShadow);
    var visibility = 0.0;
    let sunRadius = max(u.atmosphereParams.y, 0.00001);
    let basis = diskBasis(lightDir);
    let diskRight = basis[0];
    let diskUp = basis[1];
    for (var i = 0; i < 12; i = i + 1) {
      if (i >= sampleCount) { break; }
      var d: vec2f;
      let ds = diskSample(i);
      d = normalize(ds) * sqrt(length(ds));
      let dir = select(normalize(lightDir + (diskRight * d.x + diskUp * d.y) * sunRadius), lightDir, hardShadow);
      let sampleRo = select(pos + normal * 0.025 + dir * 0.002, ro, hardShadow);
      let boxThreshold = select(0.015, 0.0, hardShadow);
      var blocked = false;
      for (var b = 0; b < boxCount(); b = b + 1) {
        let h = intersectBox(sampleRo, dir, boxes[b]);
        if (h.t > boxThreshold) {
          blocked = true;
          if (hardShadow) { return 0.0; }
          break;
        }
      }
      if (!blocked) {
        for (var sIdx = 0; sIdx < sphereCount(); sIdx = sIdx + 1) {
          let s = spheres[sIdx];
          if (receiverIsGravityBody > 0.5) {
            if (directionalSphereBlock(pos, select(dir, lightDir, hardShadow), s.centerRadius.xyz, s.centerRadius.w)) {
              blocked = true;
              if (hardShadow) { return 0.0; }
              break;
            }
          } else {
            let tS = intersectSphere(sampleRo, dir, s.centerRadius.xyz, s.centerRadius.w);
            if (tS > 0.0) {
              blocked = true;
              if (hardShadow) { return 0.0; }
              break;
            }
          }
        }
      }
      if (!blocked && receiverIsGravityBody < 0.5) {
        let tP = intersectGravityBody(select(sampleRo, ro, hardShadow), select(dir, lightDir, hardShadow));
        if (tP > 0.0) {
          blocked = true;
          if (hardShadow) { return 0.0; }
        }
      }
      if (!hardShadow && !blocked) {
        if (characterShadowBlocked(sampleRo, dir, 1.0e20)) {
          blocked = true;
        }
      }
      if (hardShadow) {
        if (blocked) { return 0.0; }
        if (characterShadowBlocked(ro, lightDir, 1.0e20)) {
          return 0.0;
        }
        return 1.0;
      }
      if (!blocked) { visibility = visibility + 1.0; }
    }
    return visibility / f32(sampleCount);
  }`;

  function assertDirectionalShadowPolicy(fnText) {
    if (typeof fnText !== 'string' || fnText.includes(MARK)) throw new Error('directional shadow policy changed');
    if (sha256(fnText) !== DIRECTIONAL_SHADOW_POLICY_PIN.sha256) throw new Error('directional shadow canonical drift');
    const igb = (fnText.match(/\bintersectGravityBody\b/g) || []).length;
    if (igb !== DIRECTIONAL_SHADOW_POLICY_PIN.igbPerFn) throw new Error('directional shadow gravity query count drift');
    if (fnText.split(HARD_SOFT_HEAD).length !== 2) throw new Error('directional shadow hard branch drift');
    const analyticAt = fnText.indexOf(ANALYTIC_HEAD);
    if (analyticAt < 0 || fnText.indexOf(ANALYTIC_HEAD, analyticAt + 1) >= 0) {
      throw new Error('directional shadow analytic head drift');
    }
    const softHead = 'if (u.flags0.z < 2.5) {';
    if (fnText.split(softHead).length !== 2) throw new Error('directional shadow sampled branch drift');
  }

  function orbitDirectionalShadowCandidate(fnText) {
    assertDirectionalShadowPolicy(fnText);
    const head = fnText.indexOf(HARD_SOFT_HEAD);
    const analytic = fnText.indexOf(ANALYTIC_HEAD);
    if (head < 0 || analytic < head) throw new Error('directional shadow branch ordering drift');
    const prefix = fnText.slice(0, head);
    const tail = fnText.slice(analytic);
    if (!prefix.includes('let ro = pos + normal * 0.025 + lightDir * 0.002;')) {
      throw new Error('directional shadow bias drift');
    }
    return `${prefix}  if (u.flags0.z < 2.5) {
    ${MERGED_HARD_SOFT}
${tail}`;
  }

  function applyOrbitDirectionalShadowCandidate(source, functionRange) {
    if (typeof source !== 'string' || source.includes(MARK)) throw new Error('directional shadow policy changed');
    const range = functionRange(source, 'directionalShadow');
    const next = orbitDirectionalShadowCandidate(range.text);
    return source.slice(0, range.start) + next + source.slice(range.end);
  }

  function applyOrbitDirectionalShadowGraph(graph, functionRange, files = SOLAR_LIGHTING_FILES) {
    const out = { ...graph, files: { ...graph.files } };
    for (const file of files) {
      const code = out.files[file];
      if (typeof code === 'string' && code.includes('fn directionalShadow(')) {
        out.files[file] = applyOrbitDirectionalShadowCandidate(code, functionRange);
      }
    }
    return out;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, { createRayShadowDirectionalWGSL });
  window.EngineDirectionalShadowQa = Object.freeze({
    DIRECTIONAL_SHADOW_POLICY_PIN,
    SOLAR_LIGHTING_FILES,
    orbitDirectionalShadowCandidate,
    applyOrbitDirectionalShadowCandidate,
    applyOrbitDirectionalShadowGraph,
  });
})();
