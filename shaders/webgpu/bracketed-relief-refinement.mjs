/** Local root refinement only. The caller must independently establish that
 * the bracket contains the FIRST visible crossing. A bracket and a low field
 * residual alone do not establish nearest-hit or pure-point ownership. */
export function createBracketedReliefRefinementWGSL({ maxBracketMeters = 32, fieldSampleFunction = null } = {}) {
  if (!Number.isInteger(maxBracketMeters) || maxBracketMeters < 1 || maxBracketMeters > 128)
    throw Error('Bracketed relief refinement width budget');
  if (fieldSampleFunction !== null && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(fieldSampleFunction))
    throw Error('Bracketed relief sample function');
  let source = `
fn refineBracketedReliefRoot(ro: vec3f, rd: vec3f, bracket: vec2f) -> vec2f {
  if (!(bracket.x >= 0.01 && bracket.y > bracket.x && bracket.y - bracket.x <= ${maxBracketMeters}.0)) {
    return vec2f(-1.0);
  }
  var a = bracket.x;
  var b = bracket.y;
  var fa = globalReliefField(ro + rd * a);
  var fb = globalReliefField(ro + rd * b);
  if (!(fa > 0.0 && fb < 0.0)) { return vec2f(-1.0); }
  for (var i = 0; i < 4; i = i + 1) {
    let denominator = fb - fa;
    if (!(abs(denominator) > 1.0e-20)) { return vec2f(-1.0); }
    let t = clamp(a - fa * (b - a) / denominator, a, b);
    let f = globalReliefField(ro + rd * t);
    if (abs(f) <= max(0.001, abs(t) * 2.0e-7)) { return vec2f(t, abs(f)); }
    if (f > 0.0) { a = t; fa = f; }
    else if (f < 0.0) { b = t; fb = f; }
    else { return vec2f(-1.0); }
  }
  return vec2f(-1.0);
}
`;
  if (fieldSampleFunction) {
    source = source.replace('  var fa = globalReliefField(ro + rd * a);',
      `  let sampleA = ${fieldSampleFunction}(ro + rd * a);\n  if (sampleA.y != 1.0) { return vec2f(-1.0); }\n  var fa = sampleA.x;`)
      .replace('  var fb = globalReliefField(ro + rd * b);',
        `  let sampleB = ${fieldSampleFunction}(ro + rd * b);\n  if (sampleB.y != 1.0) { return vec2f(-1.0); }\n  var fb = sampleB.x;`)
      .replace('    let f = globalReliefField(ro + rd * t);',
        `    let sample = ${fieldSampleFunction}(ro + rd * t);\n    if (sample.y != 1.0) { return vec2f(-1.0); }\n    let f = sample.x;`);
  }
  return source;
}
