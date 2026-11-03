import { createBracketedReliefRefinementWGSL } from '../../shaders/webgpu/bracketed-relief-refinement.mjs';

/** Existing bounded root refiner; this helper does NOT authorize a prefix. */
export function createLocalMonotoneRefinementWGSL() {
  return `
fn localMonotoneField(pos: vec3f) -> vec2f {
  let sample = globalReliefPointSample(pos);
  if (sample.y != 1.0) { return vec2f(0.0); }
  let field = globalReliefRadialAltitude(pos) - sample.x;
  if (!(abs(field) < 1.0e20)) { return vec2f(0.0); }
  return vec2f(field, 1.0);
}
` + createBracketedReliefRefinementWGSL({ maxBracketMeters: 128, fieldSampleFunction: 'localMonotoneField' })
    .replace('fn refineBracketedReliefRoot(', 'fn localMonotoneRefine(');
}
