const COHORT = '// pointPairReliefSource:v3-v4-parent1\n';
const RECEIPT = '// pointZeroAngleSource:v1\n';
const NAME = 'pointHeightAngleFinite';
const ORIGINAL = `fn pointHeightCoordinate(frame: PointHeightFrame, position: vec3f) -> vec2f {
  let q = position - frame.anchor.xyz;
  let x = dot(q, frame.east.xyz);
  let y = dot(q, frame.north.xyz);
  let z = frame.anchor.w + dot(q, frame.up.xyz);
  let s = frame.projection.x;
  let c = frame.projection.y;
  let h = c * z - s * y;
  if (h <= 0.0) { return vec2f(-1e20); }
  let correction = x * x / (sqrt(h * h + x * x) + h);
  return frame.grid.xy + vec2f(atan2(x, h), atan2(y - s * correction, z + c * correction)) * frame.grid.zw;
}`;
const HELPER = `fn pointHeightAngleFinite(y: f32, x: f32) -> f32 {
  if (x >= 1.0 && abs(y) <= x * 0.000244140625) { return y / x; }
  return atan2(y, x);
}`;

function codeOnly(source) {
  let code = '', depth = 0, line = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i], next = source[i + 1], nl = c === '\n' || c === '\r';
    if (line) { if (nl) line = false; code += nl ? c : ' '; }
    else if (depth) {
      if (c === '/' && next === '*') { depth++; code += '  '; i++; }
      else if (c === '*' && next === '/') { depth--; code += '  '; i++; }
      else code += nl ? c : ' ';
    } else if (c === '/' && next === '/') { line = true; code += '  '; i++; }
    else if (c === '/' && next === '*') { depth = 1; code += '  '; i++; }
    else code += c;
  }
  if (depth) throw Error('Point zero angle unclosed comment');
  return code;
}

/** Explicit OFF source candidate for the pinned point-pair coordinate graph.
 * Callers must admit finite helper inputs independently. For real z=y/x and
 * positive x, |atan(z)-z| <= |z|^3/3; the branch targets |z|<=2^-12.
 * This is an approximation, not bit-exact canonical behavior. Rounded branch
 * tests/division, FTZ, coordinate propagation and compiler behavior need their
 * own bounds/qualification. No general atan2 zero/subnormal guarantee follows.
 * Missing/pruned/drifted coordinate functions reject. No registration or ABI.
 */
export function buildPointZeroAngleSource(source, functionRange) {
  if (typeof source !== 'string' || source.length > 4 * 1024 * 1024 || typeof functionRange !== 'function'
    || !source.startsWith(COHORT) || source.split('pointPairReliefSource:').length !== 2)
    throw TypeError('Pinned point-pair v3/v4 parent1 source and selector required');
  const code = codeOnly(source);
  if (source.includes('pointZeroAngleSource:') || new RegExp(`\\b${NAME}\\b`).test(code))
    throw Error('Point zero angle collision or already transformed source');
  const declarations = [...code.matchAll(/\bfn\s+pointHeightCoordinate\s*\(/g)];
  if (declarations.length !== 1) throw Error('Unique pointHeightCoordinate required');
  const r = functionRange(source, 'pointHeightCoordinate');
  if (!r || !Number.isSafeInteger(r.start) || !Number.isSafeInteger(r.end)
    || r.start !== declarations[0].index || r.end <= r.start || r.end > source.length
    || source.slice(r.start, r.end) !== r.text || r.text !== ORIGINAL)
    throw Error('Point zero angle coordinate body/range drift');
  const coordinate = ORIGINAL.replaceAll('atan2(', `${NAME}(`);
  return source.slice(0, r.start) + RECEIPT + HELPER + '\n' + coordinate + source.slice(r.end);
}
