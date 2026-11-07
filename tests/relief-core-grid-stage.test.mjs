import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildReliefCoreGridStage as build } from '../tools/relief-core-grid-stage.mjs';

const fixture = () => ({ width: 32, height: 16, stride: 8, coordinate: { x: [2, 510], y: [2, 510] } });
// Exported checks also permit CPU-only in-process execution without a test child.
export const cpuChecks = [
  ['standalone ABI and exact baked metadata do not alias caller', () => {
    const grid = fixture(), before = JSON.stringify(grid), stage = build(grid);
    assert.equal(stage.entryPoint, 'qaReliefCoreGridMain');
    assert.deepEqual(stage.bindGroups, [{ entries: [
      { binding: 0, visibility: 4, buffer: { type: 'read-only-storage', minBindingSize: 32 } },
      { binding: 1, visibility: 4, buffer: { type: 'read-only-storage', minBindingSize: 16 } },
      { binding: 2, visibility: 4, buffer: { type: 'storage', minBindingSize: 32 } },
    ] }]);
    assert.ok(stage.code.includes('vec2u(32u, 16u)'));
    assert.ok(stage.code.includes('const qaCoreLower = vec2f(2.0, 2.0);'));
    assert.ok(stage.code.includes('const qaCoreUpper = vec2f(510.0, 510.0);'));
    assert.equal(JSON.stringify(grid), before); stage.manifest.coordinate.x[0] = 99;
    assert.equal(JSON.stringify(grid), before);
  }],
  ['invocation, cell length and post-index membership guards precede reads', () => {
    const code = build(fixture()).code;
    assert.ok(code.indexOf('id >= min(arrayLength(&qaCoreQueries), arrayLength(&qaCoreOutputs))') < code.indexOf('qaCoreOutputs[id] ='));
    assert.ok(code.indexOf('arrayLength(&qaCoreCells) != 512u') < code.indexOf('let cell = qaCoreCells[cellIndex]'));
    assert.ok(code.includes('let cellIndex = cellXY.y * qaCoreDimensions.x + cellXY.x;'));
    assert.ok(code.includes('clamp(floor(scaled), vec2f(0.0), vec2f(qaCoreDimensions - vec2u(1u)))'));
    assert.ok(code.includes('any(query.xy < cell.bounds.xy) || any(query.xy > cell.bounds.zw)'));
    assert.ok(code.includes('QaCoreOutput(vec4f(0.0, 0.0, -1.0, 0.0), vec4f(0.0))'));
    assert.equal((code.match(/qaCoreOutputs\[id\] =/g) ?? []).length, 2);
  }],
  ['nonfinite, excessive, malformed and unsupported-small arithmetic fall back', () => {
    const code = build(fixture()).code;
    for (const text of ['0x7f800000u', 'abs(v) <= 1e30', '!qaCoreValid(query.w)',
      'cell.height.x > cell.height.y', 'cell.height.z != 0.0', 'cell.height.w != 0.0',
      'any(cell.bounds.xy >= cell.bounds.zw)', '!qaCoreNormalOrZero(query.z)',
      'abs(lo) <= 2.350988701644575e-38', 'abs(hi) <= 2.350988701644575e-38']) assert.ok(code.includes(text), text);
    assert.ok(code.includes('let lo = query.z - cell.height.y;'));
    assert.ok(code.includes('let hi = query.z - cell.height.x;'));
    assert.ok(code.includes('vec2f(qaCoreNextDown(lo), qaCoreNextUp(hi))'));
  }],
  ['nextafter signs and zero handling match one-bit outward subtraction bounds', () => {
    const code = build(fixture()).code;
    assert.ok(code.includes('if (v == 0.0) { return bitcast<f32>(0x80000001u); }'));
    assert.ok(code.includes('if (v == 0.0) { return bitcast<f32>(1u); }'));
    assert.ok(code.includes('if (v > 0.0) { return bitcast<f32>(bits - 1u); }'));
    assert.ok(code.includes('if (v > 0.0) { return bitcast<f32>(bits + 1u); }'));
    const bits = new DataView(new ArrayBuffer(4));
    const step = (v, up) => { bits.setFloat32(0, v); const raw = bits.getUint32(0); bits.setUint32(0, raw + ((v > 0) === up ? 1 : -1)); return bits.getFloat32(0); };
    for (const [a, b] of [[100, 3], [-100, 3], [2 ** 24, -1], [1, Math.fround(1 - 2 ** -23)]]) {
      const rounded = Math.fround(a - b); assert.ok(step(rounded, false) <= a - b && step(rounded, true) >= a - b);
    }
  }],
  ['invalid shapes, sparse domains and options are rejected without reading payload', () => {
    for (const edit of [g => { g.width = 3; }, g => { g.height = 64; }, g => { g.stride = 4; },
      g => { g.coordinate.x = Array(2); }, g => { g.coordinate.x = [2, 2]; }, g => { g.coordinate.y = [NaN, 3]; },
      g => { g.coordinate.y = [.1, 3]; }, g => { g.coordinate.y = [0, 2 ** -149]; }]) {
      const grid = fixture(); edit(grid); assert.throws(() => build(grid), TypeError);
    }
    for (const grid of [null, {}, { ...fixture(), width: 0 }]) assert.throws(() => build(grid), TypeError);
    assert.throws(() => build(fixture(), {}), TypeError);
    const grid = fixture(); Object.defineProperty(grid, 'values', { get() { throw Error('payload accessed'); } });
    assert.equal(build(grid).manifest.cellCount, 512);
  }],
  ['QA flags and source prohibit production dependencies or ordinary registration', () => {
    const stage = build(fixture()); assert.equal(stage.manifest.qaOnly, true);
    for (const [key, value] of Object.entries(stage.manifest)) if (key === 'canRejectRay' || /Certificate$|Accepted$/.test(key)) assert.equal(value, false);
    const source = readFileSync(new URL('../tools/relief-core-grid-stage.mjs', import.meta.url), 'utf8');
    assert.equal(/^import\s/m.test(source), false);
    assert.equal(/registerStage|navigator\.gpu|createComputePipeline|dispatchWorkgroups/.test(source), false);
  }],
];
for (const [name, check] of cpuChecks) test(name, check);
