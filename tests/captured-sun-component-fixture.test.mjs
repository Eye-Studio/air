import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { buildCapturedSunComponentFixture, analyzeSunComponents } from '../tools/captured-sun-component-fixture.mjs';
const hash = value => createHash('sha256').update(value).digest('hex');

test('Sun component metrics are observations, not whole-ray MISS admission', () => {
  const fixture = { cases: [{ name: 'sun', count: 1, seeds: [10] }], source: { capture: 'synthetic' }, shaderSha256: 'shader' };
  const report = { schema: 1, status: 'GPU_COMPLETE', phase: 'complete', errors: [],
    source: fixture.source, shaderSha256: fixture.shaderSha256, fixtureSha256: hash(JSON.stringify(fixture, null, 2)),
    cases: [{ name: 'sun', count: 1, omittedWords: 12, values: [-1, 3, 2, .7, .003, .35, 1, 350, 1234567, 0, 10, 1] }] };
  const result = analyzeSunComponents(report, fixture);
  assert.equal(result.active, 1); assert.equal(result.misses, 1); assert.equal(result.positiveComponents, 1);
  assert.equal(result.positiveMargins, 1); assert.equal(result.pointCore, 1); assert.equal(result.runtimeAdmission, false);
  for (const mutate of [r => r.errors.push('validation'), r => r.fixtureSha256 = 'wrong',
    r => r.cases[0].values[8] = 0, r => r.cases[0].values[5] = NaN, r => r.cases[0].omittedWords = 0]) {
    const changed = structuredClone(report); mutate(changed);
    assert.throws(() => analyzeSunComponents(changed, fixture), /provenance|marker/);
  }
  const skipped = structuredClone(report); skipped.cases[0].values[0] = -2;
  assert.equal(analyzeSunComponents(skipped, fixture).active, 0);
  const blocked = structuredClone(report); blocked.cases[0].values[0] = 20;
  assert.equal(analyzeSunComponents(blocked, fixture).misses, 0, 'a real blocker must not disappear from metrics');
});

test('actual Sun fixture preserves captured biased caller and one compute annotation',
  { skip: !process.env.AIR_CAPTURE_FRAME75 }, async () => {
    const built = await buildCapturedSunComponentFixture(await readFile(process.env.AIR_CAPTURE_FRAME75));
    assert.equal(built.fixture.cases[0].count, 3418);
    assert.equal(built.buffers.rays.byteLength, 3418 * 64);
    assert.equal((built.code.match(/@compute/g) || []).length, 1);
    assert.match(built.code, /position\+normalize\(position-uBodyCenter\(\)\)\*2.0/);
    assert.match(built.code, /dot\(q.normal.xyz,rd\)>0.0001/);
    assert.match(built.code, /let root=intersectGlobalReliefDistance\(ro,rd,.01,1.e12\)/);
    assert.equal(built.fixture.shaderSha256, '01c6f5bff1261d48f1b9d5e4cefedd1fd7594e05ea5c400c7c28bd9c2d6fde6e');
  });
