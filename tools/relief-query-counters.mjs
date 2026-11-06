import { createHash } from 'node:crypto';

const sourcePins = new Set([
  '69a59569559cfde237529e48cd6511d69e5555a3f2296f754e8347087009b2cc',
  'b70c26077588dc1df6c5d0eb3aadc077c65e6b315209ea58bb0fb5e526b485c5',
]);
const lanes = ['rootCalls', 'rootLoopSteps', 'erpRowVisits', 'pointRowVisits'];
const fail = message => { throw Error(`Relief query counters: ${message}`); };
function once(text, before, after) {
  if (text.split(before).length !== 2) fail('source replacement boundary drift');
  return text.replace(before, after);
}

/** Instrument only the two reviewed complete canonical body-query sources. */
export function buildReliefQueryCounters(stage, selector) {
  if (!stage || typeof stage.code !== 'string' || stage.code.length > 16 * 1024 * 1024
    || stage.entryPoint !== 'bodyQueryMain' || !Array.isArray(stage.bindGroups)
    || stage.bindGroups.length !== 4 || !stage.bindGroups.every(group => Array.isArray(group?.entries))
    || typeof selector?.maskStageComments !== 'function' || typeof selector?.functionRange !== 'function') {
    fail('complete canonical bodyQueryMain stage required');
  }
  const code = stage.code, masked = selector.maskStageComments(code);
  if (masked.length !== code.length) fail('comment mask offset drift');
  if (/\b(?:qaReliefQueryCounters|qaReliefQueryStats)\b/.test(masked)) fail('namespace collision');
  const entries = stage.bindGroups[3].entries;
  if (entries.some(entry => entry?.binding === 4)
    || /@group\(3\)\s*@binding\(4\)/.test(masked)) fail('group3 binding4 collision');
  const sourceSHA256 = createHash('sha256').update(code).digest('hex');
  if (!sourcePins.has(sourceSHA256)) fail('canonical full-stage source drift');
  for (const [binding, type] of [[0, 'read-only-storage'], [1, 'storage']]) {
    const matches = entries.filter(entry => entry?.binding === binding);
    if (matches.length !== 1 || matches[0].buffer?.type !== type || matches[0].texture || matches[0].storageTexture
      || matches[0].visibility !== 4
      || (matches[0].buffer.hasDynamicOffset !== undefined && matches[0].buffer.hasDynamicOffset !== false)) {
      fail('canonical query/result layout required');
    }
  }
  if (entries.length !== 2) fail('canonical query group layout required');
  const edits = [];
  const get = name => {
    const matches = [...masked.matchAll(new RegExp('\\bfn\\s+' + name + '\\s*\\(', 'g'))];
    const range = selector.functionRange(code, name);
    if (matches.length !== 1 || !range || !Number.isInteger(range.start) || !Number.isInteger(range.end)
      || range.start < 0 || range.end <= range.start || range.end > code.length
      || matches[0].index !== range.start || code.slice(range.start, range.end) !== range.text
      || !range.text.startsWith(`fn ${name}(`)) fail(`function range drift: ${name}`);
    return range;
  };
  const root = get('intersectGlobalReliefDistance');
  let text = once(root.text, '-> f32 {', '-> f32 {\n  qaReliefQueryCounters.x += 1u;');
  text = once(text, 'for (var i = 0; i < stepLimit; i = i + 1) {',
    'for (var i = 0; i < stepLimit; i = i + 1) {\n    qaReliefQueryCounters.y += 1u;');
  edits.push({ ...root, text });
  for (const [name, lane] of [['parentERPDirectionalTrace', 'z'], ['pointFusionLocalTrace', 'w']]) {
    const range = get(name);
    edits.push({ ...range, text: once(range.text, 'for (var y = 0u; y < 4u; y++) {',
      `for (var y = 0u; y < 4u; y++) {\n    qaReliefQueryCounters.${lane} += 1u;`) });
  }
  const entry = get('bodyQueryMain');
  text = once(entry.text, '  if (gid.x >= count) { return; }',
    '  if (gid.x >= count) { return; }\n  if (gid.x >= arrayLength(&qaReliefQueryStats)) { return; }');
  text = once(text, '  bodyQueryResults[gid.x] = intersectGravityBody(query.origin, query.direction);',
    `  qaReliefQueryCounters = vec4u(0u);
  bodyQueryResults[gid.x] = intersectGravityBody(query.origin, query.direction);
  qaReliefQueryStats[gid.x] = qaReliefQueryCounters;`);
  edits.push({ ...entry, text });
  edits.sort((a, b) => b.start - a.start);
  for (let i = 1; i < edits.length; i++) if (edits[i].end > edits[i - 1].start) fail('overlapping function ranges');
  const candidate = structuredClone(stage);
  for (const edit of edits) candidate.code = candidate.code.slice(0, edit.start) + edit.text + candidate.code.slice(edit.end);
  candidate.code += `
var<private> qaReliefQueryCounters: vec4u;
@group(3) @binding(4) var<storage, read_write> qaReliefQueryStats: array<vec4u>;
`;
  candidate.bindGroups[3].entries.push({ binding: 4, visibility: 4, buffer: { type: 'storage', minBindingSize: 16 } });
  candidate.manifest = { ...candidate.manifest, activation: 'QA diagnostic only; no ordinary activation',
    qaOnly: true, diagnosticOnly: true, sourceSHA256, counters: [...lanes], counterStride: 16,
    counterGroup: 3, counterBinding: 4, counterName: 'qaReliefQueryStats',
    perInvocationPrivate: true, qualityAccepted: false, performanceAccepted: false, fullSceneAccepted: false };
  return candidate;
}

function bytes(input, max, label) {
  if (!(input instanceof Uint8Array) || input.byteLength > max || input.buffer instanceof SharedArrayBuffer) {
    fail(`bounded nonshared ${label} bytes required`);
  }
  return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
}
function summarize(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const percentile = p => sorted.length ? sorted[Math.ceil(sorted.length * p) - 1] : 0;
  return { sum: values.reduce((sum, value) => sum + value, 0), max: sorted.at(-1) ?? 0,
    p50: percentile(0.5), p95: percentile(0.95) };
}

/** Exact-count CPU packet arithmetic, not hardware occupancy or a cost model. */
export function analyzeReliefQueryCounters(statsBytes, rootsBytes) {
  const roots = bytes(rootsBytes, 65536 * 4, 'root');
  const stats = bytes(statsBytes, (65536 + 4) * 16, 'counter');
  if (roots.length % 4 !== 0) fail('exact f32 root extent required');
  const count = roots.length / 4;
  if (stats.length !== count * 16 && stats.length !== (count + 4) * 16) fail('exact counter extent or four tail records required');
  const tailRecords = stats.length / 16 - count;
  for (let offset = count * 16; offset < stats.length; offset += 4) {
    if (stats.readUInt32LE(offset) !== 0x7fc0a111) fail('counter tail poison changed');
  }
  const values = lanes.map(() => []), hitValues = lanes.map(() => []), missValues = lanes.map(() => []);
  const histogram = {}, hitHistogram = {}, missHistogram = {};
  let hitCount = 0, positiveRoots = 0;
  for (let i = 0; i < count; i++) {
    const root = roots.readFloatLE(i * 4);
    if (!Number.isFinite(root)) fail(`nonfinite root at ${i}`);
    const row = lanes.map((_, lane) => stats.readUInt32LE(i * 16 + lane * 4));
    const [calls, steps, erp, point] = row;
    if (calls > 1 || steps > 1024 * calls) fail(`invalid root call/step counts at ${i}`);
    const rowLimit = 4 * (steps + calls) * 3;
    if (erp > rowLimit || point > rowLimit) fail(`implausible row counts at ${i}`);
    const hit = root >= 0;
    hitCount += Number(hit); positiveRoots += Number(root > 0);
    for (let lane = 0; lane < 4; lane++) {
      values[lane].push(row[lane]); (hit ? hitValues : missValues)[lane].push(row[lane]);
    }
    histogram[steps] = (histogram[steps] ?? 0) + 1;
    const split = hit ? hitHistogram : missHistogram;
    split[steps] = (split[steps] ?? 0) + 1;
  }
  const reportLanes = arrays => Object.fromEntries(lanes.map((name, i) => [name, summarize(arrays[i])]));
  const packetUtilization = [32, 64].map(width => {
    let sumBlockMax = 0;
    for (let start = 0; start < count; start += width) sumBlockMax += Math.max(...values[1].slice(start, start + width));
    const sumSteps = values[1].reduce((sum, value) => sum + value, 0);
    const denominator = sumBlockMax * width;
    return { width, groups: Math.ceil(count / width), paddedLaneSlots: Math.ceil(count / width) * width,
      sumSteps, sumBlockMax, denominator, utilization: denominator ? sumSteps / denominator : null };
  });
  const laneSummary = reportLanes(values);
  return { count, tailRecords, totals: lanes.map(name => laneSummary[name].sum), lanes: laneSummary,
    percentileMethod: 'nearest rank; empty set reports zero', rootStepsHistogram: histogram,
    hits: { count: hitCount, lanes: reportLanes(hitValues), rootStepsHistogram: hitHistogram },
    misses: { count: count - hitCount, lanes: reportLanes(missValues), rootStepsHistogram: missHistogram },
    positiveRoots, hitDefinition: 'finite root >= 0 (including zero)', packetUtilization,
    packetInterpretation: 'Contiguous hypothetical lane-group arithmetic proxy; NOT measured hardware occupancy or runtime cost. Partial groups use full width; zero denominator is null.',
    diagnosticOnly: true, qualityAccepted: false, performanceAccepted: false, fullSceneAccepted: false };
}
