/** Unaccepted compile-cost candidate; never imported by the ordinary renderer. */
export function createReliefHeaderCacheCandidate(source) {
  const declaration = 'const GLOBAL_RELIEF_OVERRELAX: f32 = 1.5;\n';
  const policy = 'fn globalReliefEnabled() -> bool {\n  return globalReliefHeaderOk();\n}';
  if (typeof source !== 'string' || source.includes('globalReliefHeaderState')
    || source.split(declaration).length !== 2 || source.split(policy).length !== 2
    || !source.includes('var<storage, read> globalRelief: array<f32>;')) {
    throw Error('Actual readonly relief/header policy changed');
  }
  return source.replace(declaration, declaration + `
// Immutable storage during a dispatch; private state belongs to ONE invocation.
// Cache both valid and invalid headers, never a height/ray result or CPU generation.
var<private> globalReliefHeaderState: i32 = 0;
`)
    .replace(policy, `fn globalReliefEnabled() -> bool {
  if (globalReliefHeaderState == 0) {
    globalReliefHeaderState = select(-1, 1, globalReliefHeaderOk());
  }
  return globalReliefHeaderState > 0;
}`);
}
