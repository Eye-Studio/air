import {createHash} from 'node:crypto';
const sha = source => createHash('sha256').update(source).digest('hex');
const targets = [
  ['integrateAtmosphereSegment', 0, 'cae0fa8db32fbb589f455e86eb510899fbceece718051d80b5589a8db8535100'],
  ['integrateAtmosphereSegmentBounded', 1, '09c299a48f87ed65539ee7aa2b4ecaf059bc99cc3e7712f163c0a910da66c8f3'],
  ['integrateAtmosphereSegmentUnoccluded', 2, '7e7ffbc431a27403e50e3db3394055da8ffe12f5f2ba6d929ddaab793baaddb5'],
  ['opticalDepthToSun', 3, '4e9d4429b5ced2c813c4e2887849a572568b18bf7611d1e4deb58f3e9bd3d00d'],
  ['opticalDepthToSunUnoccluded', 4, '4d28995ce79ab13cbbb556141a4e9bc8762b3ecb701ec9559110c6e6125f05d3'],
  ['intersectGravityBody', 5, 'd21c67da808849e27cdcc1b09d9bec9488452423f2b7b2442f3f517725f8a198'],
  ['intersectGlobalReliefDistance', 6, '8f853b2ed3fcae1cb620fce66f65a5c36feffb94f2d07400446a8277a562e01c'],
  ['globalReliefTraceSample', 7, '8cb4e86e478207f51d247764f538d6213a22daf9773d80ab129b4fc20c7a7dee'],
  ['globalReliefField', 8, 'd17d4e8429b9ad94afcec5cd9085d2929d8eeb3c779167eea4cd581923fa8257'],
  ['globalReliefPointLocalTrace', 10, 'd53dce1165f36a7d60e950caf4454833975a20d504439a5f5d018b1cec5e745f'],
  ['atmosphereMain', null, '0cad3dbfa5a62164e4e240dd6a50bb9bde86654696557dbe8a352b8caf5fa61a'],
];
const labels = Object.freeze([
  'canonicalSegmentCalls', 'boundedSegmentCalls', 'unoccludedSegmentCalls',
  'opticalDepthToSunCalls', 'unoccludedOpticalDepthCalls', 'gravityBodyCalls',
  'globalReliefDistanceCalls', 'reliefTraceSampleCalls', 'reliefFieldCalls',
  'reliefLoopIterations', 'pointLocalTraceCalls', 'tangentRateBranch',
  'supportClampedSteps', 'budgetAcceptedContributions', 'retainedVisibilityQueries',
  'canonicalTraceBodyBranches',
]);
const declarations = `
// QA-only per-invocation work counts, not performance measurements.
var<private> qaAtmosphereQueryCounters: array<u32, 16>;
@group(2) @binding(0) var qaAtmosphereQueryCounterTexture: texture_storage_2d_array<rgba32uint, write>;
`;
function require(condition, message) { if (!condition) throw Error(`Atmosphere query counters: ${message}`); }
function once(source, from, to) {
  require(source.split(from).length === 2, `anchor drift: ${from}`);
  return source.replace(from, to);
}
const count = (slot, indent = '  ') => `\n${indent}qaAtmosphereQueryCounters[${slot}u] += 1u;`;

/** Explicit QA-only frozen-source instrumentation. No automatic registration.
 * Host owns a matching full-resolution four-layer rgba32uint texture at group2.
 * Private variables initialize to zero per invocation; out-of-bounds invocations
 * retain the original early return and do not publish. No atomics/extra dispatch.
 * u32 work counts are not saturation counters or a GPU-time attribution proof.
 */
export function buildAtmosphereQueryCounters(source, {selector} = {}) {
  require(typeof source === 'string', 'source required');
  require(typeof selector?.functionRange === 'function' && typeof selector?.maskStageComments === 'function'
    && typeof selector?.selectStageModuleSource === 'function', 'complete selector required');
  const syntax = selector.maskStageComments(source);
  require(!/\bqaAtmosphereQuery\w*\b/.test(syntax), 'namespace collision or already instrumented');
  for (const match of syntax.matchAll(/@group\s*\(([^)]*)\)/g)) {
    const value = match[1].trim();
    require(/^(?:0x[0-9a-f]+|\d+)[ui]?$/i.test(value), 'unknown group expression');
    require(Number(value.replace(/[ui]$/i, '')) !== 2, 'group2 collision');
  }
  selector.selectStageModuleSource(source, 'atmosphereMain');
  const edits = targets.map(([name, slot, expected]) => {
    const range = selector.functionRange(source, name);
    require(source.slice(range.start, range.end) === range.text && sha(range.text) === expected, `function drift: ${name}`);
    let text = range.text;
    if (slot !== null) {
      const open = text.indexOf('{') + 1;
      text = text.slice(0, open) + count(slot) + text.slice(open);
    }
    if (name === 'integrateAtmosphereSegment')
      text = once(text, '  if (traceBody) {', '  if (traceBody) {' + count(15, '    '));
    if (name === 'intersectGlobalReliefDistance') {
      text = once(text, '  for (var i = 0; i < stepLimit; i = i + 1) {',
        '  for (var i = 0; i < stepLimit; i = i + 1) {' + count(9, '    '));
      text = once(text, '    if (globalRelief[0] >= 3.0 && trace.w < 0.5) {',
        '    if (globalRelief[0] >= 3.0 && trace.w < 0.5) {' + count(11, '      '));
      const step = '    let stepT = min(abs(f) / rate * factor, trace.z / rdLen);';
      text = once(text, step, step + '\n    if (trace.z / rdLen < abs(f) / rate * factor) { qaAtmosphereQueryCounters[12u] += 1u; }');
    }
    if (name === 'integrateAtmosphereSegmentBounded') {
      text = once(text, '          visible = true;', '          visible = true;' + count(13, '          '));
      text = once(text, '      if (!visible) {', '      if (!visible) {' + count(14, '        '));
    }
    if (name === 'atmosphereMain') {
      const stores = Array.from({length: 4}, (_, layer) =>
        `  textureStore(qaAtmosphereQueryCounterTexture, pixel, ${layer}, vec4u(${Array.from({length: 4}, (_, lane) => `qaAtmosphereQueryCounters[${layer * 4 + lane}u]`).join(', ')}));`).join('\n');
      const original = '  textureStore(fxColor, pixel, vec4f(color, 1.0));';
      text = once(text, original, stores + '\n' + original);
    }
    return {...range, text};
  });
  let output = source;
  for (const edit of edits.sort((a, b) => b.start - a.start)) output = output.slice(0, edit.start) + edit.text + output.slice(edit.end);
  output += declarations;
  selector.selectStageModuleSource(output, 'atmosphereMain');
  return {source: output, labels: [...labels]};
}
