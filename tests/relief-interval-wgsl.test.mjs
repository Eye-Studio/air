import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { RELIEF_INTERVAL_WGSL as source } from '../tools/candidates/relief-interval-wgsl.mjs';

const normal = 2 ** -126;
const valid = a => a.length === 2 && a.every(v => Number.isFinite(v) && Math.abs(v) < Math.fround(1e29)) && a[0] <= a[1];
const divDomain = b => valid(b) && (b[0] >= normal || b[1] <= -normal);
const atanDomain = (y, x) => valid(y) && valid(x) && x[0] > normal && (y[0] >= normal || y[1] <= -normal);

function body(name) {
  const start = source.indexOf(`fn ${name}(`);
  assert.ok(start >= 0);
  const end = source.indexOf('\nfn ', start + 1);
  return source.slice(start, end < 0 ? source.length : end);
}

test('pure diagnostic string exposes the requested API without bindings or solver code', () => {
  for (const suffix of ['Scalar', 'Add', 'Sub', 'Mul', 'Div', 'Square', 'Sqrt', 'Atan2', 'Valid']) {
    assert.match(source, new RegExp(`fn reliefRange${suffix}\\(`));
  }
  assert.doesNotMatch(source, /@group|@binding|@compute|intersectGlobalRelief|pointHeightCoordinate|var<storage/);
  assert.match(source, /vec2f\(-1e30, 1e30\)/);
  assert.match(body('reliefRangeValid'), /all\(a == a\).*abs\(a\) < vec2f\(1e29\).*a.x <= a.y/);
  const module = readFileSync(new URL('../tools/candidates/relief-interval-wgsl.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(module, /\bimport\b|\bfetch\b|\bprocess\b|\bdocument\b/);
});

test('source uses fixed neighbor padding and FTZ hulls with nonnegative square/sqrt results', () => {
  assert.match(source, /fn reliefRangePad\(low: f32, high: f32, ulps: u32\) -> vec2f/);
  assert.match(body('reliefRangePad'), /ulps > 65536u/);
  for (const name of ['Add', 'Sub', 'Mul', 'Div', 'Square']) assert.match(body('reliefRange' + name), /4u\)/);
  assert.match(body('reliefRangeSqrt'), /16u\)/);
  assert.match(body('reliefRangeAtan2'), /16384u\)/);
  assert.match(body('reliefRangeNeighbor'), /abs\(value\) < reliefRangeMinNormal[\s\S]*?bitcast<u32>/);
  assert.match(body('reliefRangeScalar'), /vec2f\(-reliefRangeMinNormal, reliefRangeMinNormal\)/);
  for (const name of ['Add', 'Sub', 'Mul', 'Div', 'Square']) {
    assert.match(body('reliefRange' + name), /let a = reliefRangeFtz\(aInput\)/);
  }
  assert.match(body('reliefRangeFtz'), /abs\(lo\) < reliefRangeMinNormal\) \{ lo = -reliefRangeMinNormal/);
  assert.match(body('reliefRangeFtz'), /abs\(hi\) < reliefRangeMinNormal\) \{ hi = reliefRangeMinNormal/);
  assert.match(body('reliefRangeSquare'), /a.x <= 0.0 && a.y >= 0.0\) \{ lo = 0.0/);
  assert.match(body('reliefRangeSqrt'), /a.x < 0.0\) \{ return reliefRangeInvalid/);
  for (const name of ['Square', 'Sqrt']) assert.match(body('reliefRange' + name), /vec2f\(max\(0.0, result.x\), result.y\)/);
});

test('division/atan domains reject crossings, zero, subnormals and invalid ranges before builtins', () => {
  for (const a of [[-1e30, 1e30], [NaN, 1], [0, Infinity], [2, 1]]) assert.equal(valid(a), false);
  for (const denominator of [[-1, 1], [0, 1], [-1, 0], [2 ** -149, normal], [-normal, -(2 ** -149)]]) {
    assert.equal(divDomain(denominator), false);
  }
  for (const denominator of [[normal, 1], [-1, -normal], [2, 4]]) assert.equal(divDomain(denominator), true);
  for (const y of [[0, 1], [-1, 0], [-1, 1], [2 ** -149, 1], [NaN, 1]]) assert.equal(atanDomain(y, [1, 2]), false);
  for (const x of [[0, 1], [normal, 1], [-2, -1], [2, 1]]) assert.equal(atanDomain([1, 2], x), false);
  assert.equal(atanDomain([normal, 1], [1, 2]), true);
  assert.equal(atanDomain([-2, -normal], [1, 2]), true);
  assert.ok(body('reliefRangeDiv').indexOf('return reliefRangeInvalid') < body('reliefRangeDiv').indexOf('a.x / b.x'));
  assert.ok(body('reliefRangeAtan2').indexOf('return reliefRangeInvalid') < body('reliefRangeAtan2').indexOf('atan2(y.x'));
  assert.match(body('reliefRangeMul'), /aa > 1.0 && bb > 1e28 \/ aa/);
  assert.match(body('reliefRangeDiv'), /smallest < 1.0 && largest > 1e28 \* smallest/);
});

const validator = process.env.AIR_WGSL_VALIDATOR;
test('complete small compute module using every primitive passes actual Naga only', {
  skip: !validator || !existsSync(validator) ? 'AIR_WGSL_VALIDATOR unavailable' : false,
}, () => {
  const module = source + `
@group(0) @binding(0) var<storage, read> inputs: array<vec2f>;
@group(0) @binding(1) var<storage, read_write> outputs: array<vec2f>;
@compute @workgroup_size(1) fn checkMain() {
  let a = inputs[0]; let b = inputs[1];
  outputs[0] = reliefRangeScalar(a.x);
  outputs[1] = reliefRangeAdd(a,b);
  outputs[2] = reliefRangeSub(a,b);
  outputs[3] = reliefRangeMul(a,b);
  outputs[4] = reliefRangeDiv(a,b);
  outputs[5] = reliefRangeSquare(a);
  outputs[6] = reliefRangeSqrt(a);
  outputs[7] = reliefRangeAtan2(a,b);
  outputs[8] = vec2f(select(0.0, 1.0, reliefRangeValid(a)));
  outputs[9] = reliefRangePad(a.x, a.y, 128u);
}`;
  const result = spawnSync(validator, [], { input: module, encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.ifError(result.error); assert.equal(result.status, 0, result.stdout + result.stderr);
});
