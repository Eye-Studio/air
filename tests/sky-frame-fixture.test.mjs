import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSkyFrameFixture } from '../tools/sky-frame-fixture.mjs';

test('fixture retains actual production root closure separately from controlled cache math', async () => {
  const fixture = await buildSkyFrameFixture();
  assert.match(fixture.production, /fn intersectGlobalReliefDistance/);
  assert.match(fixture.production, /fn terrainIntersectTriangle/);
  assert.doesNotMatch(fixture.production, /var<storage,read_write> queries/);
  assert.match(fixture.numericProducer, /atomicAdd\(&queries\[0\],1u\)/);
  assert.match(fixture.consumer, /fn reference_getPrimarySkyColor/);
  assert.match(fixture.consumer, /@binding\(19\) var<uniform> skyFrameData/);
  assert.equal(fixture.cases.length, 36);
  assert.ok(fixture.cases.every(values=>values.length===20&&values.every(Number.isFinite)));
  assert.equal(fixture.directions.length, 16);
  for (const rd of fixture.directions) assert.ok(Math.abs(Math.hypot(...rd.slice(0,3))-1)<1e-12);
  assert.deepEqual([...new Set(fixture.cases.map(v=>v[6]))], [0,1]);
  assert.deepEqual([...new Set(fixture.cases.map(v=>v[14]))], [-1,0,8000]);
});
