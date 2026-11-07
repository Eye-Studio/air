import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReliefCoreRectangleStage as build } from '../tools/relief-core-rectangle-stage.mjs';

const grid = () => ({ width: 32, height: 16, stride: 8, coordinate: { x: [33, 479], y: [33, 479] } });

test('exact standalone 32B/64B/32B ABI and shape-only shader identity', () => {
  const input = grid(), before = JSON.stringify(input), stage = build(input);
  assert.deepEqual(stage.bindGroups, [{ entries: [
    { binding: 0, visibility: 4, buffer: { type: 'read-only-storage', minBindingSize: 32 } },
    { binding: 1, visibility: 4, buffer: { type: 'read-only-storage', minBindingSize: 64 } },
    { binding: 2, visibility: 4, buffer: { type: 'storage', minBindingSize: 32 } },
  ] }]);
  assert.equal(stage.manifest.inputStride, 64); assert.equal(stage.manifest.outputStride, 32);
  assert.equal(stage.entryPoint, 'qaReliefCoreRectangleMain');
  const other = { ...grid(), coordinate: { x: [-128, 1024], y: [0, 512] }, values: Float32Array.of(999) };
  assert.equal(stage.code, build(other).code);
  assert.notEqual(stage.code, build({ ...grid(), width: 16 }).code);
  assert.equal(stage.manifest.compileKey, '32x16'); assert.equal(JSON.stringify(input), before);
  Object.defineProperty(other, 'values', { get() { throw Error('payload access'); } });
  assert.equal(build(other).code, stage.code);
});

test('bounds precede reads, fallback is all zero and input status/finite/pad guards are explicit', () => {
  const code = build(grid()).code;
  const entry = code.slice(code.indexOf('fn qaReliefCoreRectangleMain'));
  assert.ok(entry.indexOf('id >= min(arrayLength(&qaRectWorlds), arrayLength(&qaRectOutputs))') < entry.indexOf('qaRectOutputs[id] ='));
  assert.ok(entry.indexOf('arrayLength(&qaRectCells) != 512u') < entry.indexOf('qaRectCells[0u]'));
  for (const text of ['QaRectOutput(vec4f(0.0), vec4f(0.0))', 'query.positionLo.w != 1.0', 'query.positionHi.w != 1.0',
    'query.radial.z != 1.0', 'query.radial.w != 0.0', 'query.coordinate.x > query.coordinate.y',
    'query.coordinate.z > query.coordinate.w', 'query.radial.x > query.radial.y', 'cell.height.z != 0.0',
    'cell.height.w != 0.0', 'cell.height.x > cell.height.y', '0x7f800000u', 'abs(v) <= 1e30']) assert.ok(code.includes(text), text);
});

test('binary searches use exact closed-edge predicates and only candidate rectangles are gathered', () => {
  const code = build(grid()).code;
  for (const text of ['var advance = edge < value;', 'if (lower) { advance = edge <= value; }',
    'qaRectFind(queryLo.x, 0u, false)', 'qaRectFind(queryHi.x, 0u, true)',
    'qaRectFind(queryLo.y, 1u, false)', 'qaRectFind(queryHi.y, 1u, true)',
    'for (var y = begin.y; y < end.y; y++)', 'for (var x = begin.x; x < end.x; x++)',
    'heightLo = min(heightLo, cell.height.x); heightHi = max(heightHi, cell.height.y);', 'count++;',
    'cell.bounds.x != previousRight', 'rowLo != previousTop', 'previousRight < queryHi.x',
    'previousTop < queryHi.y', 'any(cell.bounds.xy > queryHi)', 'any(cell.bounds.zw < queryLo)']) assert.ok(code.includes(text), text);
  assert.doesNotMatch(code, /\b(?:floor|ceil)\s*\(/);
  assert.doesNotMatch(code, /for\s*\([^;]+;[^;]*<\s*(?:512u|1024u|arrayLength)/);
});

test('independent CPU selection oracle checks points, faces, corners and whole rectangles', () => {
  // This checks the search predicates, not shader execution or mapping validity.
  const width = 4, height = 2;
  const find = (value, size, lower) => {
    let lo = 0, hi = size;
    while (lo < hi) { const mid = lo + Math.floor((hi - lo) / 2), edge = lower ? mid : mid + 1;
      if (lower ? edge <= value : edge < value) lo = mid + 1; else hi = mid;
    } return lo;
  };
  for (const q of [[0, 0, 0, 0], [1, 1, 1, 1], [4, 4, 2, 2], [0, 4, 0, 2], [.5, 2.5, .25, 1.25], [1, 2, 0, 1]]) {
    const gathered = [], reference = [];
    for (let y = find(q[2], height, false); y < find(q[3], height, true); y++) {
      for (let x = find(q[0], width, false); x < find(q[1], width, true); x++) gathered.push(y * width + x);
    }
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (x <= q[1] && x + 1 >= q[0] && y <= q[3] && y + 1 >= q[2]) reference.push(y * width + x);
    }
    assert.deepEqual(gathered, reference);
  }
  assert.equal(find(1, width, false), 0); assert.equal(find(1, width, true), 2);
});

test('normal/zero operands and small-result fallback protect outward subtraction', () => {
  const code = build(grid()).code;
  for (const text of ['qaRectNormalOrZero(query.radial.x)', 'qaRectNormalOrZero(cell.height.x)',
    'let lo = query.radial.x - heightHi;', 'let hi = query.radial.y - heightLo;',
    'abs(lo) <= 2.350988701644575e-38', 'abs(hi) <= 2.350988701644575e-38',
    'vec2f(qaRectDown(lo), qaRectUp(hi))', 'vec4f(heightLo, heightHi, f32(count), 1.0)']) assert.ok(code.includes(text), text);
  assert.ok(code.includes('if (v > 0.0) { return bitcast<f32>(bits - 1u); }'));
  assert.ok(code.includes('if (v > 0.0) { return bitcast<f32>(bits + 1u); }'));
});

test('malformed metadata rejects; assumptions and all acceptance flags remain explicit', () => {
  for (const value of [null, {}, { ...grid(), width: 3 }, { ...grid(), height: 64 }, { ...grid(), stride: 4 },
    { ...grid(), coordinate: { x: Array(2), y: [0, 1] } }, { ...grid(), coordinate: { x: [1, 1], y: [0, 1] } },
    { ...grid(), coordinate: { x: [.1, 1], y: [0, 1] } }, { ...grid(), coordinate: { x: [0, Infinity], y: [0, 1] } }]) assert.throws(() => build(value), TypeError);
  assert.throws(() => build(grid(), {}), TypeError);
  const manifest = build(grid()).manifest;
  assert.equal(manifest.conditionalFiniteParentRequired, true);
  assert.match(manifest.hostUploadInvariant, /Complete immutable ordered regular row-major/);
  assert.match(manifest.countMeaning, /excludes binary-search/);
  for (const [key, value] of Object.entries(manifest)) if (key === 'canRejectRay' || /Certificate$|Accepted$/.test(key)) assert.equal(value, false);
});
