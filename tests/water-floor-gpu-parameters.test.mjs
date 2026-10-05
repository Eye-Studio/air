import test from 'node:test';
import assert from 'node:assert/strict';
import { packFloorBoundaryParameters, FLOOR_CANDIDATES_PER_PARTICLE,
  FLOOR_BOUNDARY_ENTRIES } from '../engine/water/floor-boundary-gpu-parameters.mjs';

const base = { count: 483, fluidCapacity: 512, spacing: .008, floorY: -.01 };
test('floor GPU authoring admits full glass particle count without truncated candidate allocation', () => {
  const words = packFloorBoundaryParameters(base), f = new Float32Array(words.buffer);
  assert.equal(words.byteLength, 64);
  assert.equal(words[1], 512 * FLOOR_CANDIDATES_PER_PARTICLE);
  assert.ok(words[1] > 2000000);
  assert.equal(f[4], Math.fround(.008));
  assert.deepEqual(Array.from(words.slice(10)), [0, 0, 0, 0, 0, 0]);
  assert.equal(FLOOR_BOUNDARY_ENTRIES.length, 5);
});
test('floor GPU parameters fail closed on count, precision and allocation budgets', () => {
  for (const extra of [{count:513}, {fluidCapacity:0}, {spacing:1e-9}, {floorY:5000},
    {anchorXZ:[0,NaN]}, {hashCapacity:63}, {hashCapacity:65}, {sampleCapacity:65537},
    {maxChain:0}, {spacing:'0.008'}, {floorY:4096}, {anchorXZ:[4096,0]}]) {
    assert.throws(() => packFloorBoundaryParameters({...base,...extra}));
  }
  assert.equal(packFloorBoundaryParameters({...base,count:0})[0], 0);
  assert.equal(new Float32Array(packFloorBoundaryParameters({...base,spacing:1e-5}).buffer)[4], Math.fround(1e-5));
  const bits = new Uint32Array(new Float32Array([Math.fround(1e-5)]).buffer);
  bits[0]--;
  assert.throws(() => packFloorBoundaryParameters({...base,spacing:new Float32Array(bits.buffer)[0]}));
});
