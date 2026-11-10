import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeRegionalProfileTicks as decode } from '../tools/helpers/regional-profile.mjs';
const stages = [{ name: 'primary', begin: 2, end: 3 }, { name: 'direct', begin: 4, end: 5 }];
const ticks = values => { const b = Buffer.alloc(values.length * 8); values.forEach((x, i) => b.writeBigUInt64LE(BigInt(x), i * 8)); return b; };
test('profile decoding preserves raw nested durations and quantized-zero small passes', () => {
  const result = decode(ticks([100, 1000100, 100, 100, 200, 300]), stages);
  assert.equal(result.totalMs, 1); assert.equal(result.stages[0].ms, 0); assert.equal(result.stages[1].ms, .0001);
});
test('zero/reversed/escaped intervals and aliased or incomplete query slots reject', () => {
  for (const values of [[0, 0, 0, 0, 0, 0], [200, 100, 100, 100, 100, 100],
    [100, 1000, 200, 199, 300, 400], [100, 1000, 99, 200, 300, 400],
    [100, 1000, 100, 1001, 300, 400]]) assert.throws(() => decode(ticks(values), stages));
  assert.throws(() => decode(ticks([100, 1000, 200, 300]), stages));
  assert.throws(() => decode(ticks([100, 1000, 200, 300, 400, 500]), [stages[0], stages[0]]));
});
