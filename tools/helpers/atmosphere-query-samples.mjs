import {buildAtmosphereQueryCounters} from './atmosphere-query-counters.mjs';
import {createHash} from 'node:crypto';

const sourceHash = '2d14fd82f81cd8877a164afb9edbb1ad147623ba33c3313f08ea80f1040f1ed5';

const returnClasses = Object.freeze({disabled: 1, invalidRadius: 2, emptyInterval: 3, invalidDirection: 4,
  initialHit: 5, toleranceHit: 6, bracketHit: 7, intervalComplete: 8, iterationLimit: 9});
const begin = '/* QA_ATMOSPHERE_SAMPLE_BEGIN */', end = '/* QA_ATMOSPHERE_SAMPLE_END */';
const addition = code => `${begin}${code}${end}`;
function require(condition, message) { if (!condition) throw Error(`Atmosphere query samples: ${message}`); }
function once(source, from, to) {
  require(source.split(from).length === 2, `anchor drift: ${from}`); return source.replace(from, to);
}
const declarations = `
// Record rows: ray/minT; direction/maxT; initial interval/t/f;
// return-site t/f/result/class; iteration/retry/equal/backwards counts;
// initial trace; latest evaluated trace (can be an uncommitted retry);
// pixel x/y, zero-based query ordinal, publication magic.
struct QaAtmosphereSampleRecord { data: array<vec4u, 8>, }
@group(2) @binding(1) var<storage, read_write> qaAtmosphereSampleRecords: array<QaAtmosphereSampleRecord>;
var<private> qaAtmosphereSamplePixel: vec2u;
var<private> qaAtmosphereSampleEnabled: bool;
var<private> qaAtmosphereSampleNext: u32;
var<private> qaAtmosphereSampleActive: bool;
var<private> qaAtmosphereSampleIndex: u32;
var<private> qaAtmosphereSampleRecord: QaAtmosphereSampleRecord;
fn qaAtmosphereSampleBegin(ro: vec3f, rd: vec3f, minT: f32, maxT: f32) {
  let ordinal = qaAtmosphereSampleNext;
  qaAtmosphereSampleNext += 1u;
  qaAtmosphereSampleActive = qaAtmosphereSampleEnabled && ordinal < 12u;
  if (!qaAtmosphereSampleActive) { return; }
  qaAtmosphereSampleIndex = ((qaAtmosphereSamplePixel.y / 20u) * 16u + qaAtmosphereSamplePixel.x / 32u) * 12u + ordinal;
  qaAtmosphereSampleActive = qaAtmosphereSampleIndex < 3072u && qaAtmosphereSampleIndex < arrayLength(&qaAtmosphereSampleRecords);
  if (!qaAtmosphereSampleActive) { return; }
  for (var i = 0u; i < 8u; i++) { qaAtmosphereSampleRecord.data[i] = vec4u(0x7fc00000u); }
  qaAtmosphereSampleRecord.data[0] = bitcast<vec4u>(vec4f(ro, minT));
  qaAtmosphereSampleRecord.data[1] = bitcast<vec4u>(vec4f(rd, maxT));
  qaAtmosphereSampleRecord.data[4] = vec4u(0u);
  qaAtmosphereSampleRecord.data[7] = vec4u(qaAtmosphereSamplePixel, ordinal, 0x41515259u);
}
fn qaAtmosphereSampleFinish(result: f32, kind: u32, finalT: f32, finalF: f32) {
  if (!qaAtmosphereSampleActive) { return; }
  qaAtmosphereSampleRecord.data[3] = vec4u(bitcast<u32>(finalT), bitcast<u32>(finalF), bitcast<u32>(result), kind);
  qaAtmosphereSampleRecords[qaAtmosphereSampleIndex] = qaAtmosphereSampleRecord;
}
`;

/** Explicit frozen-source QA. Host owns 3072*128 bytes at group2/binding1 and
 * clears/poisons it per capture; unused pixel/query slots are never published.
 * finalT/F are the ORIGINAL variables at the return site, not tHit/tNext.
 * lastTrace is the last evaluated sample, including a rejected retry endpoint.
 * No atomics, additional dispatch, altered result, or timing/quality claim.
 */
export function buildAtmosphereQuerySamples(plainBoundedSource, {selector} = {}) {
  const counted = buildAtmosphereQueryCounters(plainBoundedSource, {selector});
  const syntax = selector.maskStageComments(counted.source);
  require(!/\b(?:QaAtmosphereSample\w*|qaAtmosphereSample\w*)\b/.test(syntax), 'namespace collision');
  require(!plainBoundedSource.includes('QA_ATMOSPHERE_SAMPLE_BEGIN') && !plainBoundedSource.includes('QA_ATMOSPHERE_SAMPLE_END'), 'marker collision');
  require(createHash('sha256').update(plainBoundedSource).digest('hex') === sourceHash, 'complete source drift');
  const query = selector.functionRange(counted.source, 'intersectGlobalReliefDistance');
  let text = query.text;
  require((selector.maskStageComments(text).match(/\breturn\b/g) || []).length === 9, 'return-site count drift');
  // WGSL constant expressions cannot materialize NaN f32 values. Unavailable
  // return-site values use a finite sentinel; untouched raw record rows keep NaN bits.
  const finish = (result, kind, t = '-1.0e30', f = '-1.0e30') =>
    addition(`\n  qaAtmosphereSampleFinish(${result}, ${returnClasses[kind]}u, ${t}, ${f});\n  `);
  // Each original return expression survives literally, with a side-effect-only
  // publication immediately before it. No early return reads unavailable locals.
  for (const [anchor, result, kind] of [
    ['  if (!globalReliefEnabled()) { return miss; }', 'miss', 'disabled'],
    ['  if (R < 0.5) { return miss; }', 'miss', 'invalidRadius'],
    ['  if (!(tEnter <= tExit)) { return miss; }', 'miss', 'emptyInterval'],
    ['  if (!(rdLen > 1.0e-12)) { return miss; }', 'miss', 'invalidDirection'],
  ]) text = once(text, anchor, anchor.replace(`return ${result};`, finish(result, kind) + `return ${result};`));
  for (const [anchor, result, kind] of [
    ['    return t;', 't', 'initialHit'], ['      return tNext;', 'tNext', 'toleranceHit'],
    ['      return tHit;', 'tHit', 'bracketHit'],
    ['    if (tNext >= tExit - 1.0e-12) { return miss; }', 'miss', 'intervalComplete'],
    ['  return miss;\n}', 'miss', 'iterationLimit'],
  ]) text = once(text, anchor, anchor.replace(`return ${result};`, finish(result, kind, 't', 'f') + `return ${result};`));
  const editAfter = (anchor, code) => { text = once(text, anchor, anchor + addition('\n' + code + '\n')); };
  const open = text.indexOf('{') + 1;
  text = text.slice(0, open) + addition('\n  qaAtmosphereSampleBegin(ro, rd, minT, maxT);\n') + text.slice(open);
  editAfter('  if (tEnter < 0.0) { tEnter = 0.0; }', `  if (qaAtmosphereSampleActive) {
    qaAtmosphereSampleRecord.data[2].x = bitcast<u32>(tEnter);
    qaAtmosphereSampleRecord.data[2].y = bitcast<u32>(tExit);
  }`);
  editAfter('  var f = trace.x;', `  if (qaAtmosphereSampleActive) {
    qaAtmosphereSampleRecord.data[2] = bitcast<vec4u>(vec4f(tEnter, tExit, t, f));
    qaAtmosphereSampleRecord.data[5] = bitcast<vec4u>(trace);
    qaAtmosphereSampleRecord.data[6] = bitcast<vec4u>(trace);
  }`);
  editAfter('  for (var i = 0; i < stepLimit; i = i + 1) {', '    if (qaAtmosphereSampleActive) { qaAtmosphereSampleRecord.data[4].x += 1u; }');
  editAfter('      retryConservative = true;', '      if (qaAtmosphereSampleActive) { qaAtmosphereSampleRecord.data[4].y += 1u; }');
  editAfter('    var tNext = min(t + stepT, tExit);', `    if (qaAtmosphereSampleActive) {
      if (tNext == t) { qaAtmosphereSampleRecord.data[4].z += 1u; }
      if (tNext < t) { qaAtmosphereSampleRecord.data[4].w += 1u; }
    }`);
  editAfter('    let fNext = nextTrace.x;', '    if (qaAtmosphereSampleActive) { qaAtmosphereSampleRecord.data[6] = bitcast<vec4u>(nextTrace); }');
  const main = selector.functionRange(counted.source, 'atmosphereMain');
  const mainText = once(main.text, '  let baseUv = proScreenUv(pixel, dims);', addition(`
  qaAtmosphereSamplePixel = vec2u(pixel);
  qaAtmosphereSampleNext = 0u;
  qaAtmosphereSampleEnabled = qaAtmosphereSamplePixel.x < 512u && qaAtmosphereSamplePixel.y < 320u
    && qaAtmosphereSamplePixel.x % 32u == 16u && qaAtmosphereSamplePixel.y % 20u == 10u;
`) + '  let baseUv = proScreenUv(pixel, dims);');
  let source = counted.source;
  for (const edit of [{...query, text}, {...main, text: mainText}].sort((a, b) => b.start - a.start))
    source = source.slice(0, edit.start) + edit.text + source.slice(edit.end);
  source += addition(declarations);
  selector.selectStageModuleSource(source, 'atmosphereMain');
  return {source, labels: counted.labels, recordBytes: 128, recordCount: 3072, returnClasses: {...returnClasses}};
}
