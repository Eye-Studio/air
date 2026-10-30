import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { installReliefRangeLoopJump } from '../tools/candidates/relief-range-loop-jump.mjs';
import { RELIEF_INTERVAL_WGSL } from '../tools/candidates/relief-interval-wgsl.mjs';
import { RELIEF_RANGE_PROBE_HELPERS } from '../tools/relief-range-probe-fixture.mjs';
import { buildResumableReliefFixture } from '../tools/resumable-relief-fixture.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { builder, ray, manifest } = await loadRayTransport('specular');
const fixture = await buildResumableReliefFixture();
const source = fixture.sources[0], changed = installReliefRangeLoopJump(source, builder.functionRange);
const original = builder.functionRange(source, 'intersectGlobalReliefDistance');
const solver = builder.functionRange(changed, 'intersectGlobalReliefDistance').text;
const start = solver.indexOf('    // range-loop-jump:'), end = solver.indexOf('    var tNext =', start);
assert.ok(start > 0 && end > start);
const block = solver.slice(start, end);

test('reuses shared pins and preserves every canonical field function and complete loop fallback', () => {
  assert.equal(installReliefRangeLoopJump(source, builder.functionRange), changed);
  assert.equal(solver.slice(0, start) + solver.slice(end), original.text);
  assert.ok(solver.indexOf('let stepT =') < start && end < solver.indexOf('let nextTrace ='));
  for (const name of ['pointHeightCoordinate', 'pointHeightSample', 'globalReliefField',
    'globalReliefSampleHeight', 'globalReliefRadialAltitude', 'globalReliefTraceSample', 'globalReliefPointLocalTrace']) {
    assert.equal(builder.functionRange(changed, name).text, builder.functionRange(source, name).text);
  }
  assert.doesNotMatch(block, /trace\.[yzw]\s*=|rate\s*=|factor\s*=|stepT\s*=|stepLimit\s*=/);
  assert.doesNotMatch(changed.slice(0, changed.indexOf(source.slice(0, 40))), /@group|@binding|var<storage/);
  const module = readFileSync(new URL('../tools/candidates/relief-range-loop-jump.mjs', import.meta.url), 'utf8');
  assert.match(module, /assertReliefRangeScalarSource\(source, functionRange\)/);
  assert.doesNotMatch(module, /2166136261|Math\.imul|0xb3525c92/);
  assert.throws(() => installReliefRangeLoopJump(changed, builder.functionRange), /Unmodified/);
  assert.throws(() => installReliefRangeLoopJump(source.replace('var t = tEnter;', 'var t = tEnter + 1.0;'), builder.functionRange), /drift/);
  assert.throws(() => installReliefRangeLoopJump(source.replace('let tt = dot(tangent, tangent);', 'let tt = 0.0;'), builder.functionRange), /drift/);
});

test('explicit four-argument helper hook retains matching interval position without globals or new storage', () => {
  assert.match(block, /reliefRangeLoopField\(frame, coordinateRange, altitudeRange, intervalPosition\)/);
  const wrapper = builder.functionRange(changed, 'reliefRangeLoopField').text;
  assert.match(wrapper, /p: ReliefRangePosition/);
  assert.match(wrapper, /return reliefRangeField\(frame, coords, altitude\)/);
  assert.match(RELIEF_RANGE_PROBE_HELPERS, /globalRelief\[0\]!=3.0/);
  const helpersWGSL = RELIEF_RANGE_PROBE_HELPERS + `
fn reliefRangeLoopField(frame: PointHeightFrame, coords: vec4f, altitude: vec2f,
  p: ReliefRangePosition) -> vec2f {
  if (!reliefRangeValid(p.x)) { return reliefRangeInvalid; }
  return reliefRangeField(frame, coords, altitude);
}`;
  const custom = installReliefRangeLoopJump(source, builder.functionRange, { helpersWGSL });
  assert.ok(custom.startsWith(RELIEF_INTERVAL_WGSL + helpersWGSL));
  assert.equal(builder.functionRange(custom, 'intersectGlobalReliefDistance').text, solver);
  for (const bad of [null, 1, '', RELIEF_RANGE_PROBE_HELPERS]) {
    assert.throws(() => installReliefRangeLoopJump(source, builder.functionRange, { helpersWGSL: bad }), /helpersWGSL/);
  }
});

// Execute the actual inserted block after a narrow scalar-only transcription.
// This models control flow, not WGSL numerical accuracy or enclosure soundness.
const jsBlock = block
  .replace(/let finiteTrace = all\(\(bitcast<vec4u>\(proposedTrace\)[\s\S]*?;\n/, 'let finiteTrace = traceFinite(proposedTrace);\n')
  .replace(/\b(\d+)u\b/g, '$1')
  .replace('return miss;', 'return { action: "miss", t, f, trace, retryConservative };')
  .replace('continue;', 'return { action: "jump", t, f, trace, retryConservative };');
const run = new Function('env', 'state', `with(env) {
  let {t,f,trace,retryConservative,i,stepT,rdLen,tExit,ro,rd,tangentSpeed} = state;
  ${jsBlock}
  return { action: 'fallback', t, f, trace, retryConservative };
}`);
function host(options = {}) {
  const state = { t: 10, f: 20, trace: { x: 20, y: 2, z: 100, w: 0 }, retryConservative: true,
    i: 0, stepT: 2, rdLen: 1, tExit: 1000, ro: 0, rd: 1, tangentSpeed: 0 };
  const calls = [];
  const env = { rangeLoopJumps: 0, rangeLoopAttempts: 0, globalRelief: [3],
    min: Math.min, max: Math.max, abs: Math.abs, vec2f: (x, y) => [x, y],
    reliefRangePosition(ro, rd, range) { calls.push(['position', range]); return { range }; },
    globalReliefPointFrame: () => ({}), reliefRangeCoordinate: () => ({}), reliefRangeAltitude: () => ({}),
    reliefRangeLoopField(_frame, _coordinate, _altitude, position) {
      assert.deepEqual(position.range, calls[0][1]); return options.unknown ? null : { x: 10, y: 30 };
    },
    reliefRangeValid: value => value !== null, reliefRangePad: value => ({ y: value + 1e-6 }),
    globalReliefTraceSample(pos) { calls.push(['trace', pos]); return options.proposedTrace ?? { x: 10, y: 1, z: 200, w: 1 }; },
    traceFinite: value => Object.values(value).every(Number.isFinite),
  };
  return { state, env, calls, execute() { return run(env, state); } };
}

test('cheap gates and every-fourth cadence prevent attempts before evaluating helpers', () => {
  for (const version of [1, 2, 5]) {
    const h = host(); h.env.globalRelief[0] = version; assert.equal(h.execute().action, 'fallback'); assert.equal(h.calls.length, 0);
  }
  for (const change of [h => { h.state.f = .1; }, h => { h.state.f = -20; },
    h => { h.state.i = 1; }, h => { h.state.i = 2; }, h => { h.state.i = 3; },
    h => { h.state.stepT = 16; }, h => { h.state.tExit = h.state.t + h.state.stepT; },
    h => { h.env.rangeLoopAttempts = 8; }, h => { h.env.rangeLoopJumps = 1025; }]) {
    const h = host(); change(h);
    assert.equal(h.execute().action, 'fallback'); assert.equal(h.calls.length, 0);
  }
  for (const version of [3, 4]) {
    const h = host(); h.env.globalRelief[0] = version; h.state.i = 4;
    assert.equal(h.execute().action, 'jump'); assert.equal(h.env.rangeLoopAttempts, 1);
  }
});

test('proposals clamp 4..64 metre reach and tExit, and successful jumps reset retry and consume the loop turn', () => {
  for (const [reach, rdLen, distance] of [[1000, 1, 64], [20, 2, 10], [2, 1, 4]]) {
    const h = host(); h.state.trace.z = reach; h.state.rdLen = rdLen; h.state.stepT = 1;
    const result = h.execute();
    assert.equal(result.action, 'jump'); assert.equal(result.t, 10 + distance / rdLen);
    assert.equal(result.f, 10); assert.equal(result.trace.w, 1); assert.equal(result.retryConservative, false);
    assert.equal(h.env.rangeLoopJumps, 1);
  }
  const h = host(); h.state.tExit = 20;
  assert.equal(h.execute().action, 'miss'); assert.equal(h.env.rangeLoopJumps, 1);
  assert.match(solver.slice(end), /var tNext = min\(t \+ stepT, tExit\)/);
  assert.match(solver, /for \(var i = 0; i < stepLimit; i = i \+ 1\)/);
});

test('UNKNOWN preserves canonical state, counts attempts once, and stops after eight attempts', () => {
  const h = host({ unknown: true });
  const old = structuredClone(h.state);
  for (let turn = 0; turn < 40; turn++) {
    h.state.i = turn;
    const result = h.execute();
    assert.equal(result.action, 'fallback'); assert.equal(result.t, old.t); assert.equal(result.f, old.f);
    assert.equal(result.trace, h.state.trace); assert.equal(result.retryConservative, true);
  }
  assert.equal(h.env.rangeLoopAttempts, 8); assert.equal(h.env.rangeLoopJumps, 0);
  assert.equal(h.calls.filter(call => call[0] === 'position').length, 8);
  assert.equal(h.calls.filter(call => call[0] === 'trace').length, 0);
});

test('endpoint contradictions preserve t/f/trace/retry, mark invalid count, and prohibit later attempts', () => {
  for (const proposedTrace of [{ x: -.1, y: 1, z: 100, w: 0 }, { x: .01, y: 1, z: 100, w: 0 },
    { x: 10, y: NaN, z: 100, w: 0 }, { x: 10, y: 1, z: Infinity, w: 0 },
    { x: 10, y: 0, z: 100, w: 0 }, { x: 10, y: 1, z: 0, w: 0 }, { x: 10, y: 1, z: 100, w: 2 }]) {
    const h = host({ proposedTrace }), result = h.execute();
    assert.equal(result.action, 'fallback'); assert.equal(result.t, h.state.t); assert.equal(result.f, h.state.f);
    assert.equal(result.trace, h.state.trace); assert.equal(result.retryConservative, true);
    assert.equal(h.env.rangeLoopJumps, 1025); assert.equal(h.env.rangeLoopAttempts, 1);
    const count = h.calls.length; h.state.i = 4; h.execute(); assert.equal(h.calls.length, count);
  }
  assert.match(block, /bitcast<vec4u>\(proposedTrace\)/);
  assert.ok(block.indexOf('let proposedTrace') < block.indexOf('t = proposed;'));
});

const validator = process.env.AIR_WGSL_VALIDATOR;
test('full standalone fixture and complete derived SpecularExpand pass actual Naga only', {
  skip: !validator || !existsSync(validator) ? 'AIR_WGSL_VALIDATOR unavailable' : false,
}, () => {
  const graph = manifest.buildSpecularTransportWGSL(ray,
    { maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false });
  const expand = installReliefRangeLoopJump(graph.files['specular-expand.wgsl'], builder.functionRange);
  for (const code of [changed, expand]) {
    const result = spawnSync(validator, [], { input: code, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(result.error); assert.equal(result.status, 0, result.stdout + result.stderr);
  }
});
