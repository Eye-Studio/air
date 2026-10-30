import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { extractSpecularTileRays } from '../tools/candidates/transport-workload-binary.mjs';
import { buildActualReliefReplay } from '../tools/candidates/actual-relief-replay.mjs';
import { ACTUAL_RELIEF_TRACE_ROWS, instrumentActualReliefTrace } from '../tools/candidates/actual-relief-trace.mjs';

const { manifest: factory, ray, builder } = await loadRayTransport('specular');
const graph = factory.buildSpecularTransportWGSL(ray,
  { maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false });
const range = builder.functionRange;
const expand = graph.files['specular-expand.wgsl'];
const words = array => Array.from(new Uint32Array(array.buffer, array.byteOffset, array.byteLength / 4));

function fixture() {
  const scratch = new Uint8Array(12 * 384), tile = new Uint8Array(new Uint32Array([100, 200, 4, 3]).buffer);
  const view = new DataView(scratch.buffer), active = [0, 2, 3, 5, 6, 8, 9, 11];
  const field = (type, name) => graph.manifest.layouts[type].members.find(m => m.name === name).offset;
  const base = field('SpecularCompactPixel', 'base'), specular = field('SpecularCompactPixel', 'isSpecular');
  const apply = base + field('SpecularStageBase', 'applyReflection');
  const origin = base + field('SpecularStageBase', 'reflOrigin'), direction = base + field('SpecularStageBase', 'reflDir');
  // Poison inactive payloads, but leave eligibility markers explicitly inactive.
  for (let i = 0; i < scratch.byteLength; i += 4) view.setUint32(i, 0x7fc12345, true);
  for (let i = 0; i < 12; i++) {
    view.setFloat32(i * 384 + specular, 0, true); view.setFloat32(i * 384 + apply, 0, true);
  }
  for (const index of active) {
    const at = index * 384;
    view.setFloat32(at + specular, 1, true); view.setFloat32(at + apply, 1, true);
    view.setUint32(at + origin, 0x80000000, true);
    view.setUint32(at + origin + 4, 1, true);
    view.setFloat32(at + origin + 8, index + .25, true);
    view.setFloat32(at + direction, index * .01, true);
    view.setFloat32(at + direction + 4, -1, true);
    view.setUint32(at + direction + 8, 0x80000001, true);
  }
  const uniforms = new Uint8Array(496), relief = new Uint8Array(64);
  new Uint32Array(uniforms.buffer).set([0x80000000, 1]);
  new Uint32Array(relief.buffer).set([0x40400000, 0x3f800000]);
  return { metadata: { manifest: graph.manifest }, sections: { scratch, tile, uniforms, relief,
    expand: new TextEncoder().encode(expand) } };
}

test('instrumentation changes only diagnostic statements in the canonical solver and TraceSample', () => {
  const before = range(expand, 'intersectGlobalReliefDistance');
  const trace = instrumentActualReliefTrace(expand, range);
  const after = range(trace.source, 'intersectGlobalReliefDistance');
  const restored = after.text
    .replace('\n  var traceBranch=capturedTraceBranch;\n  capturedTraceStore(0u, vec4f(tEnter,tExit,tangentSpeed,f32(stepLimit)));\n  capturedTraceStore(1u, trace);\n  capturedTraceStore(2u,vec4f(f32(traceBranch),0.0,0.0,0.0));', '')
    .replace('\n    let nextBranch=capturedTraceBranch;', '')
    .replace(/\n    capturedTraceStore\([457]u\+u32\(i\)\*4u,[^\n]+\);/g, '')
    .replace('\n    capturedTraceStore(6u+u32(i)*4u,vec4f(trace.yzw,f32(traceBranch)));', '')
    .replace('      capturedTraceRetries++;\n      capturedTraceStore(6u+u32(i)*4u,vec4f(trace.yzw,-f32(traceBranch)));\n', '')
    .replace('    capturedTraceAccepted++;\n', '')
    .replace('trace = nextTrace; traceBranch=nextBranch;', 'trace = nextTrace;')
    .replace(/capturedTraceTerminal=[1-5]u; /g, '');
  assert.equal(restored, before.text, 'diagnostic must not alter arithmetic, fallback or return values');
  const sample = range(trace.source, 'globalReliefTraceSample').text;
  const restoredSample = sample.replace(' capturedTraceBranch=0u;', '')
    .replace(/capturedTraceBranch=(?:1u|4u|select\(3u,2u,local.z>0.5\)); /g, '');
  assert.equal(restoredSample, range(expand, 'globalReliefTraceSample').text);
  assert.equal(trace.source.replace(after.text, restored).replace(sample, restoredSample), expand,
    'all other functions and declarations must remain byte-identical');
  assert.match(trace.before, /capturedTraceTerminal=0u; capturedTraceAccepted=0u; capturedTraceRetries=0u;/);
  assert.match(trace.after, /f32\(capturedReliefQueries\)/);
  assert.throws(() => instrumentActualReliefTrace(trace.source, range), /anchor drift/);
});

test('every guarded solver anchor rejects deletion/duplication and exhaustion suffix drift', () => {
  const original = range(expand, 'intersectGlobalReliefDistance').text;
  const anchors = ['  var f = trace.x;', '    return t;', '    let fNext = nextTrace.x;',
    '      retryConservative = true;', '    retryConservative = false;', '      return tNext;',
    '      return tHit;', '    trace = nextTrace;', '    if (tNext >= tExit - 1.0e-12) { return miss; }'];
  for (const anchor of anchors) {
    assert.equal(original.split(anchor).length, 2, anchor);
    for (const replacement of ['', anchor + '\n' + anchor]) {
      const changed = expand.replace(original, original.replace(anchor, replacement));
      assert.throws(() => instrumentActualReliefTrace(changed, range), /anchor drift/, anchor);
    }
  }
  const ending = '  return miss;\n}';
  assert.ok(original.endsWith(ending));
  const changed = original.slice(0, -ending.length) + '  return miss;\n  // drift\n}';
  assert.throws(() => instrumentActualReliefTrace(expand.replace(original, changed), range), /exhaustion anchor drift/);
  assert.throws(() => instrumentActualReliefTrace(expand.replace('fn intersectGlobalReliefDistance(', 'fn unknownDistance('), range), /Expected one/);
});

test('explicit TraceSample branch tags distinguish parent, directional, blend and fallback without inferring from reach', () => {
  const trace = instrumentActualReliefTrace(expand, range);
  const sample = range(trace.source, 'globalReliefTraceSample').text;
  assert.match(sample, /\{ capturedTraceBranch=0u;/);
  assert.match(sample, /capturedTraceBranch=1u; return vec4f\(globalReliefRadialAltitude\(pos\) - globalReliefSampleHeight\(ll.x, ll.y\),/);
  assert.match(sample, /capturedTraceBranch=select\(3u,2u,local.z>0.5\); return vec4f\(field, min\(bound, local.x\), local.y, local.z\)/);
  assert.match(sample, /capturedTraceBranch=4u; return vec4f\(field, bound, 1e30, 0.0\)/);
  assert.doesNotMatch(sample, /capturedTraceBranch[^;]*(?:trace.z|isFinite|1e29)/);
  const originalSample = range(expand, 'globalReliefTraceSample').text;
  const anchors = [
    'return vec4f(globalReliefRadialAltitude(pos) - globalReliefSampleHeight(ll.x, ll.y),',
    'if (local.x > 0.0 && local.y > 1.0) { return vec4f(field, min(bound, local.x), local.y, local.z); }',
    'return vec4f(field, bound, 1e30, 0.0);',
  ];
  for (const anchor of anchors) {
    const from = originalSample.includes(anchor) ? anchor : assert.fail('missing branch anchor');
    for (const replacement of ['', from + '\n' + from]) {
      // Mutate only text matching, not execute the resulting diagnostic source.
      const changed = expand.replace(originalSample, originalSample.replace(from, replacement));
      assert.throws(() => instrumentActualReliefTrace(changed, range), /Trace branch anchor drift/);
    }
  }
});

test('initial/current branch ownership survives next-sample evaluation and conservative rejection', () => {
  const body = range(instrumentActualReliefTrace(expand, range).source, 'intersectGlobalReliefDistance').text;
  assert.match(body, /var traceBranch=capturedTraceBranch;/);
  assert.match(body, /capturedTraceStore\(2u,vec4f\(f32\(traceBranch\),0.0,0.0,0.0\)\)/);
  assert.match(body, /let nextBranch=capturedTraceBranch;/);
  assert.match(body, /capturedTraceStore\(6u\+u32\(i\)\*4u,vec4f\(trace.yzw,f32\(traceBranch\)\)\)/);
  assert.match(body, /capturedTraceRetries\+\+;\s*capturedTraceStore\(6u\+u32\(i\)\*4u,vec4f\(trace.yzw,-f32\(traceBranch\)\)\);\s*retryConservative = true;\s*continue;/);
  assert.equal((body.match(/traceBranch=nextBranch/g) || []).length, 1);
  assert.match(body, /trace = nextTrace; traceBranch=nextBranch;/);
  assert.ok(body.indexOf('continue;') < body.indexOf('traceBranch=nextBranch'));
});

test('trace selection uses eligible-ray indices in requested order, preserving exact bits, pixel IDs and owned packet bytes', async () => {
  const capture = fixture(), all = extractSpecularTileRays({ ...capture.sections, manifest: capture.metadata.manifest });
  const indices = [7, 0, 4], result = await buildActualReliefReplay(capture, { traceIndices: indices });
  const expected = new Float32Array(24);
  indices.forEach((index, i) => expected.set(all.rays.subarray(index * 8, index * 8 + 8), i * 8));
  assert.deepEqual(words(result.rays), words(expected));
  assert.deepEqual(Array.from(result.pixelIds), [103, 202, 100, 200, 102, 201]);
  assert.deepEqual(result.trace.indices, [7, 0, 4]);
  assert.deepEqual(result.counts, { records: 12, active: 8, inactive: 4 }, 'counts describe the original tile, not the selected subset');
  assert.equal(words(result.rays)[0], 0x80000000); assert.equal(words(result.rays)[1], 1);
  assert.equal(words(result.rays)[6], 0x80000001);
  const uniformCopy = result.uniforms.slice(), reliefCopy = result.relief.slice();
  capture.sections.uniforms.fill(99); capture.sections.relief.fill(77); capture.sections.scratch.fill(0); indices.reverse();
  assert.deepEqual(result.uniforms, uniformCopy); assert.deepEqual(result.relief, reliefCopy);
  assert.deepEqual(words(result.rays), words(expected)); assert.deepEqual(result.trace.indices, [7, 0, 4]);
});

test('selection rejects unknown/noninteger/duplicate/out-of-range indices and enforces the eight-ray cap', async () => {
  for (const traceIndices of [null, {}, '0', [], [0, 0], [-1], [8], [NaN], [Infinity], [.5], ['0'],
    [undefined], [0, 1, 2, 3, 4, 5, 6, 7, 8]]) {
    await assert.rejects(buildActualReliefReplay(fixture(), { traceIndices }), /Trace selection budget/);
  }
  const eight = await buildActualReliefReplay(fixture(), { traceIndices: [7, 6, 5, 4, 3, 2, 1, 0] });
  assert.equal(eight.rays.length, 64); assert.equal(eight.trace.indices.length, 8);
  const plain = await buildActualReliefReplay(fixture());
  assert.equal(plain.trace, undefined); assert.doesNotMatch(plain.source, /capturedTrace/);
});

test('sparse selections must fail rather than silently synthesizing a zero ray/pixel', async () => {
  await assert.rejects(buildActualReliefReplay(fixture(), { traceIndices: new Array(1) }), /Trace selection budget/);
});

test('selection metadata must snapshot the same indices as the selected rays before any await', async () => {
  const indices = [7, 0, 4];
  const pending = buildActualReliefReplay(fixture(), { traceIndices: indices });
  indices.reverse();
  const result = await pending;
  assert.deepEqual(Array.from(result.pixelIds), [103, 202, 100, 200, 102, 201]);
  assert.deepEqual(result.trace.indices, [7, 0, 4], 'metadata cannot relabel already selected rays after asynchronous source loading');
});

test('trace output layout covers all 1024 loop queries plus the initial header without aliasing selected-ray rows; no timing path', async () => {
  const result = await buildActualReliefReplay(fixture(), { traceIndices: [0, 7] });
  const trace = instrumentActualReliefTrace(expand, range), layout = result.trace.layout;
  assert.equal(ACTUAL_RELIEF_TRACE_ROWS, 4100); assert.equal(result.trace.rowsPerRay, 4100);
  assert.deepEqual(layout.header, ['tEnter,tExit,tangentSpeed,stepLimit', 'initialTrace', 'initialBranch,reserved,reserved,reserved', 'terminal,acceptedProbes,retries,queries']);
  assert.deepEqual(layout.step, ['iteration,t,tNext,f', 'fNext,tolerance,rate,factor', 'bound,reach,directional,branchNegativeIfRejected', 'nextTrace']);
  assert.deepEqual(layout.branches, { 0: 'other-unclassified', 1: 'parent-only', 2: 'point-directional', 3: 'point-blend', 4: 'point-global-fallback' });
  assert.deepEqual(layout.terminals, { 0: 'early-miss', 1: 'initial-hit', 2: 'tolerance-hit', 3: 'bracket-hit', 4: 'shell-exit', 5: 'budget-exhausted' });
  assert.equal(7 + 1023 * 4, 4099); assert.equal(8 * 4100 * 16, 524800);
  assert.match(trace.helpers, /capturedTraceCase\*4100u\+row/);
  assert.match(trace.helpers, /if\(row<4100u\)/);
  assert.match(result.source, /@group\(3\) @binding\(2\) var<storage,read_write> capturedTraceRows/);
  assert.match(result.source, /capturedTraceCase=id.x/);
  assert.match(result.source, /capturedTraceRetries\+\+/); assert.match(result.source, /capturedTraceAccepted\+\+/);
  assert.match(result.source, /@group\(0\) @binding\(18\)/);
  assert.match(result.source, /var<uniform> u: FrameUniforms/);
  assert.equal((result.source.match(/@compute/g) || []).length, 1);
  assert.doesNotMatch(result.source, /timestampWrites|writeTimestamp|timeReliefQueryPair|medianMs|rawMs/);
  assert.match(readFileSync(new URL('../tools/candidates/actual-relief-trace.mjs', import.meta.url), 'utf8'), /Never use its cost as a benchmark/);
});

const fallback = fileURLToPath(new URL('../../../native/target/debug/wgsl-validate.exe', new URL('../', import.meta.url)));
const validator = process.env.AIR_WGSL_VALIDATOR || (existsSync(fallback) ? fallback : null);
test('actual selected-source replay compiles through Naga with the representative production graph', { skip: !validator }, async () => {
  for (const traceIndices of [[0], [7, 0, 4], [7, 6, 5, 4, 3, 2, 1, 0]]) {
    const result = await buildActualReliefReplay(fixture(), { traceIndices });
    const validation = spawnSync(validator, [], { input: result.source,
      encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(validation.error); assert.equal(validation.status, 0, validation.stdout + validation.stderr);
  }
});
