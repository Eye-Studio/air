import test from 'node:test';
import assert from 'node:assert/strict';
import { IMPLICIT_FLOOR_SLOTS, packImplicitFloorParameters as pack } from '../engine/water/implicit-floor-parameters.mjs';

const settings = { countF: 483, countB: 631, capacity: 1114, spacing: .008, epsilon: .05,
  gammaFV: .072, gammaFB: .031, gammaBV: .092, gammaBF: .047, floorY: -.01 };

test('96B implicit floor ABI counts only actual fluid and glass', () => {
  const words = pack(settings), floats = new Float32Array(words.buffer);
  assert.equal(words.byteLength, 96);
  assert.deepEqual([...words.slice(0, 4)], [483, 631, 1114, 0]);
  assert.deepEqual([...words.slice(12, 16)], [0, 0, 0, 0]);
  assert.deepEqual([...floats.slice(16, 20)], [Math.fround(-.01), 0, 0, 0]);
  assert.deepEqual([...words.slice(20)], [1114, 729, 0, 0]);
  assert.equal(IMPLICIT_FLOOR_SLOTS, 729);
});

test('floor metrics and gamma preserve f32 packing without mutation', () => {
  const anchorXZ = Float64Array.of(.0017, -.0023);
  const input = { ...settings, anchorXZ };
  const words = pack(input), floats = new Float32Array(words.buffer);
  assert.deepEqual([...floats.slice(17, 19)], [...anchorXZ].map(Math.fround));
  assert.deepEqual([...floats.slice(8, 12)], [.072, .031, .092, .047].map(Math.fround));
  assert.equal(input.anchorXZ, anchorXZ);
});

test('invalid count, scalar, frame and query budgets fail closed', () => {
  for (const patch of [{ countF: 513 }, { countB: 632 }, { countF: -.1 }, { capacity: 2049 },
    { maxRealVisits: 1113 }, { maxRealVisits: 0 }, { spacing: 0 }, { spacing: 1e-6 },
    { epsilon: 0 }, { gammaFB: -1e-50 }, { gammaBF: Infinity }, { floorY: 4097 },
    { floorY: NaN }, { floorY: '0' }, { anchorXZ: [0] }, { anchorXZ: [0, Infinity] },
    { floorY: 4096, spacing: .008 }]) {
    assert.throws(() => pack({ ...settings, ...patch }), JSON.stringify(patch));
  }
  assert.equal(pack({ ...settings, countF: 0, countB: 0 }).length, 24);
});
