export const ACTUAL_RELIEF_TRACE_ROWS = 4100;

/** Store-only, selected-ray diagnostic. Never use its cost as a benchmark. */
export function instrumentActualReliefTrace(source, functionRange) {
  const sampleRange = functionRange(source, 'globalReliefTraceSample');
  let sample = sampleRange.text.replace('{', '{ capturedTraceBranch=0u;');
  for (const [from, to] of [
    ['return vec4f(globalReliefRadialAltitude(pos) - globalReliefSampleHeight(ll.x, ll.y),',
      'capturedTraceBranch=1u; return vec4f(globalReliefRadialAltitude(pos) - globalReliefSampleHeight(ll.x, ll.y),'],
    ['if (local.x > 0.0 && local.y > 1.0) { return vec4f(field, min(bound, local.x), local.y, local.z); }',
      'if (local.x > 0.0 && local.y > 1.0) { capturedTraceBranch=select(3u,2u,local.z>0.5); return vec4f(field, min(bound, local.x), local.y, local.z); }'],
    ['return vec4f(field, bound, 1e30, 0.0);', 'capturedTraceBranch=4u; return vec4f(field, bound, 1e30, 0.0);'],
  ]) {
    if (sample.split(from).length !== 2) throw Error('Trace branch anchor drift');
    sample = sample.replace(from, to);
  }
  source = source.slice(0, sampleRange.start) + sample + source.slice(sampleRange.end);
  const range = functionRange(source, 'intersectGlobalReliefDistance');
  let body = range.text;
  function once(from, to) {
    if (body.split(from).length !== 2) throw Error('Trace instrumentation anchor drift: ' + from);
    body = body.replace(from, to);
  }
  once('  var f = trace.x;', `  var f = trace.x;
  var traceBranch=capturedTraceBranch;
  capturedTraceStore(0u, vec4f(tEnter,tExit,tangentSpeed,f32(stepLimit)));
  capturedTraceStore(1u, trace);
  capturedTraceStore(2u,vec4f(f32(traceBranch),0.0,0.0,0.0));`);
  once('    return t;', '    capturedTraceTerminal=1u; return t;');
  once('    let fNext = nextTrace.x;', `    let fNext = nextTrace.x;
    let nextBranch=capturedTraceBranch;
    capturedTraceStore(4u+u32(i)*4u,vec4f(f32(i),t,tNext,f));
    capturedTraceStore(5u+u32(i)*4u,vec4f(fNext,max(0.05,abs(tNext)*1.0e-6),rate,factor));
    capturedTraceStore(6u+u32(i)*4u,vec4f(trace.yzw,f32(traceBranch)));
    capturedTraceStore(7u+u32(i)*4u,nextTrace);`);
  once('      retryConservative = true;', `      capturedTraceRetries++;
      capturedTraceStore(6u+u32(i)*4u,vec4f(trace.yzw,-f32(traceBranch)));
      retryConservative = true;`);
  once('    retryConservative = false;', '    capturedTraceAccepted++;\n    retryConservative = false;');
  once('    trace = nextTrace;', '    trace = nextTrace; traceBranch=nextBranch;');
  once('      return tNext;', '      capturedTraceTerminal=2u; return tNext;');
  once('      return tHit;', '      capturedTraceTerminal=3u; return tHit;');
  once('    if (tNext >= tExit - 1.0e-12) { return miss; }',
    '    if (tNext >= tExit - 1.0e-12) { capturedTraceTerminal=4u; return miss; }');
  if (!body.endsWith('  return miss;\n}')) throw Error('Trace exhaustion anchor drift');
  body = body.slice(0, -'  return miss;\n}'.length) + '  capturedTraceTerminal=5u; return miss;\n}';
  const helpers = `
var<private> capturedTraceCase:u32;
var<private> capturedTraceBranch:u32;
var<private> capturedTraceTerminal:u32;
var<private> capturedTraceAccepted:u32;
var<private> capturedTraceRetries:u32;
@group(3) @binding(2) var<storage,read_write> capturedTraceRows:array<vec4f>;
fn capturedTraceStore(row:u32,value:vec4f){
 if(row<4100u){capturedTraceRows[capturedTraceCase*4100u+row]=value;}
}
`;
  return { source: source.slice(0, range.start) + body + source.slice(range.end), helpers,
    before: 'capturedTraceCase=id.x; capturedTraceTerminal=0u; capturedTraceAccepted=0u; capturedTraceRetries=0u;',
    after: 'capturedTraceStore(3u,vec4f(f32(capturedTraceTerminal),f32(capturedTraceAccepted),f32(capturedTraceRetries),f32(capturedReliefQueries)));',
    rowsPerRay: ACTUAL_RELIEF_TRACE_ROWS,
    layout: { header: ['tEnter,tExit,tangentSpeed,stepLimit', 'initialTrace', 'initialBranch,reserved,reserved,reserved', 'terminal,acceptedProbes,retries,queries'],
      step: ['iteration,t,tNext,f', 'fNext,tolerance,rate,factor', 'bound,reach,directional,branchNegativeIfRejected', 'nextTrace'],
      branches: { 0: 'other-unclassified', 1: 'parent-only', 2: 'point-directional', 3: 'point-blend', 4: 'point-global-fallback' },
      terminals: { 0: 'early-miss', 1: 'initial-hit', 2: 'tolerance-hit', 3: 'bracket-hit', 4: 'shell-exit', 5: 'budget-exhausted' } } };
}
