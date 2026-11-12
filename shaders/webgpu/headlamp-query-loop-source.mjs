const BLOCKED = `fn headlampShadowBlocked(ro: vec3f, lightDir: vec3f, distToLight: f32) -> bool {
  for (var i = 0; i < sphereCount(); i = i + 1) {
    let s = spheres[i];
    let tS = intersectSphere(ro, lightDir, s.centerRadius.xyz, s.centerRadius.w);
    if (tS > 0.015 && tS < distToLight - 0.02) { return true; }
  }
  for (var b = 0; b < boxCount(); b = b + 1) {
    if (boxes[b].axisZReflectivity.w < 0.0) { continue; }
    let h = intersectBox(ro, lightDir, boxes[b]);
    if (h.t > 0.015 && h.t < distToLight - 0.02) { return true; }
  }
  if (characterShadowBlocked(ro, lightDir, distToLight - 0.02)) { return true; }
  let tP = intersectGravityBody(ro, lightDir);
  if (tP > 0.015 && tP < distToLight - 0.02) { return true; }
  return false;
}`;

const ORIGINAL = `fn headlampShadow(pos: vec3f, normal: vec3f) -> f32 {
  if (u.flags0.y < 0.5) { return 1.0; }

  let lightPos = u.playerLightPosIntensity.xyz;
  let toLight = lightPos - pos;
  let distToLight = length(toLight);
  if (distToLight < 0.04) { return 1.0; }
  let lightDir = toLight / distToLight;
  let ro = shadowRayOrigin(pos, normal, lightDir);
  let lampRadius = max(uHeadlampRadius(), 0.01);

  if (u.flags0.z < 0.5) {
    if (headlampShadowBlocked(ro, lightDir, distToLight)) { return 0.0; }
    return 1.0;
  }

  if (u.flags0.z < 2.5) {
    var visibility = 0.0;
    let sampleCount = 4;
    let basis = diskBasis(lightDir);
    let diskRight = basis[0];
    let diskUp = basis[1];
    for (var i = 0; i < sampleCount; i = i + 1) {
      let ds = diskSample(i);
      let d = normalize(ds) * sqrt(length(ds));
      let lp = lightPos + (diskRight * d.x + diskUp * d.y) * lampRadius;
      let sampleL = lp - pos;
      let sampleDist = length(sampleL);
      let sampleDir = sampleL / sampleDist;
      let sampleRo = shadowRayOrigin(pos, normal, sampleDir);
      if (!headlampShadowBlocked(sampleRo, sampleDir, sampleDist)) {
        visibility = visibility + 1.0;
      }
    }
    return visibility / f32(sampleCount);
  }

  let lightAngularRadius = lampRadius / max(distToLight, lampRadius + 0.0001);
  var visibility = headlampSphereVisibilityAnalytic(pos, ro, lightDir, distToLight, lightAngularRadius);
  visibility = visibility * headlampBoxVisibilityAnalytic(pos, ro, lightDir, distToLight, lightAngularRadius);
  if (characterShadowBlocked(ro, lightDir, distToLight - 0.02)) { return 0.0; }
  let tP = intersectGravityBody(ro, lightDir);
  if (tP > 0.015 && tP < distToLight - 0.02) { return 0.0; }
  return clamp(visibility, 0.0, 1.0);
}`;

const prefix = ORIGINAL.slice(0, ORIGINAL.indexOf('  if (u.flags0.z < 0.5)'));
const samples = ORIGINAL.slice(ORIGINAL.indexOf('      let ds ='), ORIGINAL.indexOf('      if (!headlampShadowBlocked'));
const analytic = ORIGINAL.slice(ORIGINAL.indexOf('  let lightAngularRadius'), ORIGINAL.indexOf('  if (characterShadowBlocked'))
  .replace('var visibility =', 'headlampQueryAnalytic =').replace('visibility = visibility *', 'headlampQueryAnalytic = headlampQueryAnalytic *');
const primitive = BLOCKED.slice(BLOCKED.indexOf('  for ('), BLOCKED.indexOf('  if (characterShadowBlocked'))
  .replaceAll('return true;', 'headlampQueryBlocked = true; break;')
  .replace('  for (var b', '  if (!headlampQueryBlocked) {\n  for (var b') + '  }\n';
const REPLACEMENT = prefix + `  // headlampQueryLoopSource:v1 (OFF source candidate)
  let headlampQueryHard = u.flags0.z < 0.5;
  let headlampQuerySampled = !headlampQueryHard && u.flags0.z < 2.5;
  var headlampQueryCount = 1;
  if (headlampQuerySampled) { headlampQueryCount = 4; }
  var diskRight = vec3f(0.0);
  var diskUp = vec3f(0.0);
  if (headlampQuerySampled) {
    let basis = diskBasis(lightDir);
    diskRight = basis[0];
    diskUp = basis[1];
  }
  var headlampQueryAnalytic = 1.0;
  if (!headlampQueryHard && !headlampQuerySampled) {
${analytic}  }
  var visibility = 0.0;
  for (var i = 0; i < headlampQueryCount; i = i + 1) {
    var headlampQueryRo = ro;
    var headlampQueryDir = lightDir;
    var headlampQueryDist = distToLight;
    if (headlampQuerySampled) {
${samples}      headlampQueryRo = sampleRo;
      headlampQueryDir = sampleDir;
      headlampQueryDist = sampleDist;
    }
    var headlampQueryBlocked = false;
    if (headlampQueryHard || headlampQuerySampled) {
${primitive.replaceAll('lightDir', 'headlampQueryDir').replaceAll('distToLight', 'headlampQueryDist').replaceAll('(ro,', '(headlampQueryRo,')}    }
    if (!headlampQueryBlocked) {
      headlampQueryBlocked = characterShadowBlocked(headlampQueryRo, headlampQueryDir, headlampQueryDist - 0.02);
    }
    if (!headlampQueryBlocked) {
      let tP = intersectGravityBody(headlampQueryRo, headlampQueryDir);
      headlampQueryBlocked = tP > 0.015 && tP < headlampQueryDist - 0.02;
    }
    if (headlampQuerySampled) {
      if (!headlampQueryBlocked) { visibility = visibility + 1.0; }
    } else {
      if (headlampQueryBlocked) { return 0.0; }
      if (headlampQueryHard) { return 1.0; }
      return clamp(headlampQueryAnalytic, 0.0, 1.0);
    }
  }
  return visibility / 4.0;
}`;

function codeOnly(source) {
  let result = '', depth = 0, line = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i], n = source[i + 1], newline = c === '\n' || c === '\r';
    if (line) { if (newline) line = false; result += newline ? c : ' '; }
    else if (depth) {
      if (c === '/' && n === '*') { depth++; result += '  '; i++; }
      else if (c === '*' && n === '/') { depth--; result += '  '; i++; }
      else result += newline ? c : ' ';
    } else if (c === '/' && n === '/') { line = true; result += '  '; i++; }
    else if (c === '/' && n === '*') { depth = 1; result += '  '; i++; }
    else result += c;
  }
  if (depth) throw Error('Headlamp source unclosed comment');
  return result;
}

/** Explicit OFF candidate, no bindings or registration. The unused original
 * blocked helper remains API-compatible; normal dependency pruning removes it.
 * One reachable character/gravity site is not a promise against driver unrolling
 * or FMA changes. Requires independent compiler/output/cost qualification.
 */
export function buildHeadlampQueryLoopSource(source, functionRange) {
  if (typeof source !== 'string' || source.length > 4 * 1024 * 1024 || typeof functionRange !== 'function')
    throw TypeError('Headlamp source and selector required');
  const code = codeOnly(source);
  if (/\bheadlampQuery\w*\b/.test(code) || source.includes('headlampQueryLoopSource:'))
    throw Error('Headlamp query collision or reapplication');
  let target;
  for (const [name, text] of [['headlampShadowBlocked', BLOCKED], ['headlampShadow', ORIGINAL]]) {
    const declarations = [...code.matchAll(new RegExp(`\\bfn\\s+${name}\\s*\\(`, 'g'))];
    if (declarations.length !== 1) throw Error('Headlamp unique function required: ' + name);
    const r = functionRange(source, name);
    if (!r || !Number.isSafeInteger(r.start) || !Number.isSafeInteger(r.end)
      || r.start !== declarations[0].index || r.end <= r.start || r.end > source.length
      || source.slice(r.start, r.end) !== r.text || r.text !== text)
      throw Error('Headlamp function/range drift: ' + name);
    if (name === 'headlampShadow') target = r;
  }
  return source.slice(0, target.start) + REPLACEMENT + source.slice(target.end);
}
