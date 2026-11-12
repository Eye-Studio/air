import test from 'node:test';
import assert from 'node:assert/strict';
import {f32IntervalCoreWgsl} from '../shaders/webgpu/f32-interval-core.mjs';
import {compactIntervalEnclose} from '../tools/compact-interval-enclose.mjs';
import {wgslCallCost} from '../tools/wgsl-call-cost.mjs';

test('isolated transform retains guards and expansion source verbatim', () => {
  const after = compactIntervalEnclose(f32IntervalCoreWgsl);
  assert.equal(after.replace('airIvExpand(vec2f(lower.x, upper.y), steps)', 'airIvExpand(airIvHull(lower, upper), steps)'), f32IntervalCoreWgsl);
  assert.throws(() => compactIntervalEnclose(after));
  assert.throws(() => compactIntervalEnclose(f32IntervalCoreWgsl.replace('lo > hi', 'lo >= hi')));
  assert.throws(() => compactIntervalEnclose(f32IntervalCoreWgsl.replace('return vec2f(value);', 'return vec2f(1.0, 2.0);')));
  assert.throws(() => compactIntervalEnclose(f32IntervalCoreWgsl.replace('if (!airIvFinite(lo)', '/* if (!airIvFinite(lo) */ if (false')));
  const beforeCost = wgslCallCost(f32IntervalCoreWgsl, 'airIvEnclose');
  const afterCost = wgslCallCost(after, 'airIvEnclose');
  assert.ok(BigInt(afterCost.expandedFunctionInstances) < BigInt(beforeCost.expandedFunctionInstances));
});
test('CPU endpoint proof controls cover signed zero, subnormals, normals and extremes', () => {
  const data = new DataView(new ArrayBuffer(4)), f = bits => {data.setUint32(0, bits); return data.getFloat32(0);};
  const n = 2 ** -126;
  const computed = x => x === 0 ? [-n, n] : Math.abs(x) < n ? x < 0 ? [-n, 0] : [0, n] : [x, x];
  const words = [0,1,2,0x007ffffe,0x007fffff,0x00800000,0x00800001,0x3f800000,0x7f7ffffe,0x7f7fffff];
  let seed = 1;
  for (let i = 0; i < 200; i++) {seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; words.push(seed & 0x7f7fffff);}
  const values = words.flatMap(w => [f(w), f((w | 0x80000000) >>> 0)]);
  for (const lo of values) for (const hi of values) if (lo <= hi) {
    const a = computed(lo), b = computed(hi);
    assert.deepEqual([Math.min(a[0], b[0]), Math.max(a[1], b[1])], [a[0], b[1]]);
  }
});
