const CHARACTER = `fn characterLineLightVisibilityAnalytic(pos: vec3f, normal: vec3f, a: vec3f, b: vec3f) -> f32 {
  let ba = b - a;
  let t0 = 0.05;
  let t1 = 0.25;
  let t2 = 0.50;
  let t3 = 0.75;
  let t4 = 0.95;
  let p0 = a + ba * t0;
  let p1 = a + ba * t1;
  let p2 = a + ba * t2;
  let p3 = a + ba * t3;
  let p4 = a + ba * t4;
  return (
    characterBlocksLineLight(pos, normal, p0) +
    characterBlocksLineLight(pos, normal, p1) +
    characterBlocksLineLight(pos, normal, p2) +
    characterBlocksLineLight(pos, normal, p3) +
    characterBlocksLineLight(pos, normal, p4)
  ) / 5.0;
}`;

const IRRADIANCE = `fn lineLightIrradiance(pos: vec3f, normal: vec3f, a: vec3f, b: vec3f, lampCol: vec3f, physicalRadius: f32, allowShadows: f32) -> vec3f {
  let ba = b - a;
  let segLen = length(ba);
  if (segLen < 0.0001) { return vec3f(0.0); }

  let axis = ba / segLen;
  let ap = a - pos;
  let x0 = dot(ap, axis);
  let x1 = x0 + segLen;
  let perp = ap - axis * x0;
  let d = sqrt(max(dot(perp, perp), physicalRadius * physicalRadius));
  let integral = (atan(x1 / d) - atan(x0 / d)) / d;
  let closest = closestPointOnLineSegment(pos, a, b);
  let toClosest = closest - pos;
  let dist = length(toClosest);
  if (dist < 0.04) { return vec3f(0.0); }
  let ndotl = max(dot(normal, toClosest / dist), 0.0);
  if (ndotl <= 0.0) { return vec3f(0.0); }

  var visibility = 1.0;
    if (allowShadows > 0.5 && u.flags0.y >= 0.5) {
      if (u.flags0.z > 2.5) {
        visibility = sphereLineLightVisibilityAnalytic(pos, a, b);
        if (visibility > 0.0) {
          visibility = visibility * boxLineLightVisibilityAnalytic(pos, normal, a, b, physicalRadius);
        }
        if (visibility > 0.0) {
          visibility = visibility * characterLineLightVisibilityAnalytic(pos, normal, a, b);
        }
      } else if (u.flags0.z > 1.5) {
      let q0 = a + ba * 0.18;
      let q1 = a + ba * 0.50;
      let q2 = a + ba * 0.82;
      visibility = (lineLightSampleVisibility(pos, normal, q0) +
        lineLightSampleVisibility(pos, normal, q1) +
        lineLightSampleVisibility(pos, normal, q2)) / 3.0;
    } else {
      visibility = lineLightSampleVisibility(pos, normal, closest);
    }
  }

  // Projected emitter width and Lambert's 1/pi convert radiance to diffuse
  // outgoing radiance. The line approximation cannot subtend more than a hemisphere.
  let viewFactor = min(2.0 * physicalRadius * ndotl * integral / 3.14159265359, 1.0);
  return lampCol * viewFactor * visibility;
}`;

const characterStart = CHARACTER.indexOf('  return (');
const CHARACTER_LOOP = CHARACTER.slice(0, characterStart) + `  // localVisibilityLoopSource:v1
  let localVisibilityPoints = array<vec3f, 5>(p0, p1, p2, p3, p4);
  var localVisibilitySum = 0.0;
  for (var localVisibilityIndex = 0; localVisibilityIndex < 5; localVisibilityIndex = localVisibilityIndex + 1) {
    let localVisibilityValue = characterBlocksLineLight(pos, normal, localVisibilityPoints[localVisibilityIndex]);
    if (localVisibilityIndex == 0) { localVisibilitySum = localVisibilityValue; }
    else { localVisibilitySum = localVisibilitySum + localVisibilityValue; }
  }
  return localVisibilitySum / 5.0;
}`;
const sampleStart = IRRADIANCE.indexOf('      } else if (u.flags0.z > 1.5) {');
const sampleEnd = IRRADIANCE.indexOf('\n  }\n\n  // Projected', sampleStart);
const IRRADIANCE_LOOP = IRRADIANCE.slice(0, sampleStart) + `      } else {
      let localVisibilityCount = select(1, 3, u.flags0.z > 1.5);
      var localVisibilityPoints = array<vec3f, 3>(closest, closest, closest);
      if (localVisibilityCount == 3) {
        let q0 = a + ba * 0.18;
        let q1 = a + ba * 0.50;
        let q2 = a + ba * 0.82;
        localVisibilityPoints = array<vec3f, 3>(q0, q1, q2);
      }
      for (var localVisibilityIndex = 0; localVisibilityIndex < localVisibilityCount; localVisibilityIndex = localVisibilityIndex + 1) {
        let localVisibilityValue = lineLightSampleVisibility(pos, normal, localVisibilityPoints[localVisibilityIndex]);
        if (localVisibilityIndex == 0) { visibility = localVisibilityValue; }
        else { visibility = visibility + localVisibilityValue; }
      }
      if (localVisibilityCount == 3) { visibility = visibility / 3.0; }
    }` + IRRADIANCE.slice(sampleEnd);

// Mask comments without changing offsets, including nested WGSL block comments.
function codeOnly(source) {
  let result = '', depth = 0, line = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i], next = source[i + 1], nl = c === '\n' || c === '\r';
    if (line) { if (nl) line = false; result += nl ? c : ' '; }
    else if (depth) {
      if (c === '/' && next === '*') { depth++; result += '  '; i++; }
      else if (c === '*' && next === '/') { depth--; result += '  '; i++; }
      else result += nl ? c : ' ';
    } else if (c === '/' && next === '/') { line = true; result += '  '; i++; }
    else if (c === '/' && next === '*') { depth = 1; result += '  '; i++; }
    else result += c;
  }
  if (depth) throw Error('Local visibility source has unclosed comment');
  return result;
}

/** OFF, explicit source-only candidate. Requires both exact historical functions
 * in combined shared chunks or an assembled module, plus the shared selector.
 * Missing/pruned/specialized functions reject rather than silently doing nothing.
 * No helper APIs, primitive queries, samples, thresholds or bindings are changed.
 * First-value assignment preserves the original left-associated additions (no
 * extra zero addition). Loops may still be unrolled/inlined by the driver; this
 * is not compile-time, F32 compiler-equivalence or runtime acceptance evidence.
 */
export function buildLocalVisibilityLoopSource(source, functionRange) {
  if (typeof source !== 'string' || source.length > 4 * 1024 * 1024 || typeof functionRange !== 'function')
    throw TypeError('Local visibility source and function selector required');
  const code = codeOnly(source);
  if (/\blocalVisibility\w*\b/.test(code) || source.includes('localVisibilityLoopSource:'))
    throw Error('Local visibility loop collision or already transformed source');
  const replacements = [
    ['characterLineLightVisibilityAnalytic', CHARACTER, CHARACTER_LOOP],
    ['lineLightIrradiance', IRRADIANCE, IRRADIANCE_LOOP],
  ].map(([name, original, replacement]) => {
    const declarations = [...code.matchAll(new RegExp(`\\bfn\\s+${name}\\s*\\(`, 'g'))];
    if (declarations.length !== 1) throw Error(`Local visibility unique function required: ${name}`);
    const r = functionRange(source, name);
    if (!r || !Number.isSafeInteger(r.start) || !Number.isSafeInteger(r.end)
      || r.start !== declarations[0].index || r.end <= r.start || r.end > source.length
      || source.slice(r.start, r.end) !== r.text || r.text !== original)
      throw Error(`Local visibility function/range drift: ${name}`);
    return {...r, replacement};
  }).sort((a, b) => b.start - a.start);
  if (replacements[1].end > replacements[0].start) throw Error('Local visibility overlapping ranges');
  let output = source;
  for (const r of replacements) output = output.slice(0, r.start) + r.replacement + output.slice(r.end);
  return output;
}
