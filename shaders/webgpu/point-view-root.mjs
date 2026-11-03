import { createBracketedReliefRefinementWGSL } from './bracketed-relief-refinement.mjs';

/** ONLY for an independently qualified immutable source/view ray-bundle.
 * This helper does not verify that publication, first-prefix or coverage.
 * Uncertain bracket/convergence returns UNKNOWN for canonical fallback. */
export function createPointViewRootWGSL({ fieldSampleFunction = null, sourceHeights = false, sourceGuardFunction = 'globalReliefEnabled' } = {}) {
  if (typeof sourceHeights !== 'boolean' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(sourceGuardFunction)) throw Error('Point view root capability');
  let source = createBracketedReliefRefinementWGSL({ maxBracketMeters: 128, fieldSampleFunction }) + `
fn pointViewHeightShellRange(ro: vec3f, rd: vec3f, height: f32) -> vec2f {
  let radius = uGravityBodyRadius();
  let up = normalize(uCamPos() - uBodyCenter());
  let relative = ro - uCamPos();
  let vertical = dot(relative, up);
  let tangent = relative - up * vertical;
  let cameraHeight = uCameraHeight() + vertical;
  // Do NOT form radius + height before subtraction: at planet scale that
  // would discard sub-metre shell margins before the stable small root.
  let c = (cameraHeight - height) * (2.0 * radius + cameraHeight + height) + dot(tangent, tangent);
  let b = (radius + cameraHeight) * dot(up, rd) + dot(tangent, rd);
  let a = dot(rd, rd);
  let discriminant = b * b - a * c;
  if (!(a > 1.0e-12 && discriminant >= 0.0)) { return vec2f(-1.0); }
  let q = -b - select(-sqrt(discriminant), sqrt(discriminant), b >= 0.0);
  if (abs(q) < 1.0e-12) { return vec2f(-b / a); }
  let t0 = q / a;
  let t1 = c / q;
  return vec2f(min(t0, t1), max(t0, t1));
}
fn pointViewQualifiedRoot(ro: vec3f, rd: vec3f) -> vec4f {
  if (!globalReliefEnabled() || globalRelief[0] != 3.0) { return vec4f(-1.0); }
  let frame = globalReliefPointFrame();
  let heights = frame.projection.zw;
  let outer = pointViewHeightShellRange(ro, rd, heights.y + 0.25);
  let inner = pointViewHeightShellRange(ro, rd, heights.x - 0.25);
  let bracket = vec2f(max(0.01, outer.x), inner.x);
  if (!(outer.y > bracket.x && bracket.y > bracket.x)) { return vec4f(-1.0); }
  let result = refineBracketedReliefRoot(ro, rd, bracket);
  return vec4f(result, bracket);
}
`;
  if (sourceHeights) source = source.replace('fn pointViewQualifiedRoot(ro: vec3f, rd: vec3f)',
    'fn pointViewQualifiedRoot(ro: vec3f, rd: vec3f, heights: vec2f)')
    .replace('  let frame = globalReliefPointFrame();\n  let heights = frame.projection.zw;\n', '');
  if (sourceGuardFunction !== 'globalReliefEnabled') source = source.replace('!globalReliefEnabled()', '!' + sourceGuardFunction + '()');
  return source;
}
