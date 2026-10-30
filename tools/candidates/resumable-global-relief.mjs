// Private function-local continuation, no storage ABI or scheduler admission.
export function createResumableGlobalReliefSource(source, functionRange) {
  if (typeof source !== 'string' || typeof functionRange !== 'function'
    || source.includes('struct GlobalReliefCursor')) throw Error('Unmodified scalar relief source required');
  const original = functionRange(source, 'intersectGlobalReliefDistance');
  let hash = 2166136261;
  for (const c of original.text) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
  if (hash !== 0xb3525c92 || source.slice(original.start, original.end) !== original.text)
    throw Error('Canonical scalar relief solver drift');
  const loop = '  for (var i = 0; i < stepLimit; i = i + 1) {';
  const at = original.text.indexOf(loop), open = at + loop.length;
  const end = original.text.lastIndexOf('\n  }\n  return miss;');
  if (at < 0 || end <= open) throw Error('Canonical relief loop shape');
  let init = original.text.slice(original.text.indexOf('{') + 1, at);
  init = init.replaceAll('return miss;', 'return state;')
    .replace('return t;', 'state.result = t; state.status = 1u; return state;');
  let step = original.text.slice(open, end);
  const fields = new Set(['tEnter', 'tExit', 'rdLen', 'tangentSpeed', 't', 'f', 'trace', 'retryConservative']);
  step = step.replace(/\b[A-Za-z_]\w*\b/g, word => fields.has(word) ? `state.${word}` : word);
  step = step.replaceAll('continue;', 'return state;')
    .replaceAll('return tNext;', 'state.result = tNext; state.status = 1u; return state;')
    .replaceAll('return tHit;', 'state.result = tHit; state.status = 1u; return state;')
    .replaceAll('return miss;', 'state.status = 2u; return state;');
  const replacement = `struct GlobalReliefCursor {
  tEnter: f32, tExit: f32, rdLen: f32, tangentSpeed: f32,
  t: f32, f: f32, trace: vec4f, retryConservative: bool,
  stepLimit: u32, iteration: u32, result: f32, status: u32,
}
fn beginGlobalReliefTrace(ro: vec3f, rd: vec3f, minT: f32, maxT: f32) -> GlobalReliefCursor {
  var state = GlobalReliefCursor();
  state.status = 2u;
  state.result = -1.0;
${init}
  state.tEnter = tEnter; state.tExit = tExit;
  state.rdLen = rdLen; state.tangentSpeed = tangentSpeed;
  state.t = t; state.f = f; state.trace = trace;
  state.retryConservative = retryConservative;
  state.stepLimit = u32(stepLimit);
  state.status = 0u;
  return state;
}
fn advanceGlobalReliefTrace(initial: GlobalReliefCursor, ro: vec3f, rd: vec3f) -> GlobalReliefCursor {
  var state = initial;
  if (state.status != 0u) { return state; }
  if (state.iteration >= state.stepLimit) { state.status = 2u; return state; }
  state.iteration += 1u;
${step}
  return state;
}
fn intersectGlobalReliefDistance(ro: vec3f, rd: vec3f, minT: f32, maxT: f32) -> f32 {
  var state = beginGlobalReliefTrace(ro, rd, minT, maxT);
  loop {
    if (state.status != 0u) { break; }
    state = advanceGlobalReliefTrace(state, ro, rd);
  }
  return state.result;
}`;
  return source.slice(0, original.start) + replacement + source.slice(original.end);
}
