import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { buildResumableReliefFixture } from '../tools/resumable-relief-fixture.mjs';
const fixture = await buildResumableReliefFixture();
const queued = await buildResumableReliefFixture({ queued: true });
const queueVsCursor = await buildResumableReliefFixture({ queued: true, cursorReference: true });
test('timing admission requires the explicit queue/cursor pair without changing rays or shader equations', async () => {
  await assert.rejects(buildResumableReliefFixture({ timing: true }), /requires queue vs cursor/);
  const timed = await buildResumableReliefFixture({ queued: true, cursorReference: true, timing: true });
  assert.equal(timed.timing, true);
  assert.deepEqual(timed.sources, queueVsCursor.sources);
  assert.deepEqual(timed.cases, queueVsCursor.cases);
  assert.deepEqual(timed.scenarios, queueVsCursor.scenarios);
  const withScalar = await buildResumableReliefFixture({ queued: true, cursorReference: true, timing: true, scalarCost: true });
  assert.equal(withScalar.originalScalarSource, fixture.sources[0]);
});
test('actual fixture covers unchanged parent and v3/v4 packets and four scheduling quanta', () => {
  assert.equal(fixture.scenarios.length, 5);
  assert.deepEqual(fixture.scenarios.map(s => s.packet[0]), [1, 3, 3, 4, 4]);
  assert.equal(fixture.cases.length, fixture.labels.length);
  assert.equal(fixture.cases.length, 1152);
  for (const c of fixture.cases) {
    assert.equal(c.length, 8); assert.ok(c.every(Number.isFinite));
    assert.ok([1, 7, 32, 128].includes(c[3]));
    assert.ok(Math.abs(Math.hypot(...c.slice(4, 7)) - 1) < 1e-12);
  }
  assert.match(fixture.sources[0], /queryCount\+\+/);
  assert.match(fixture.sources[1], /advanceCount\+\+/);
  assert.match(fixture.sources[1], /quantum==0u/);
  assert.doesNotMatch(fixture.sources[0], /struct GlobalReliefCursor/);
  assert.deepEqual(queued.dispatchDivisors, [32, 256]);
  assert.deepEqual(queued.cases, fixture.cases);
  assert.deepEqual(queued.scenarios, fixture.scenarios);
  assert.match(queueVsCursor.scope, /resumable vs workgroup-queued/);
  assert.match(queueVsCursor.sources[0], /struct GlobalReliefCursor/);
  assert.match(queueVsCursor.sources[0], /f32\(queryCount\),0\.0,1234\./);
});
const validator = process.env.AIR_WGSL_VALIDATOR;
test('both actual full fixture modules pass Naga', {
  skip: !validator || !existsSync(validator) ? 'AIR_WGSL_VALIDATOR unavailable' : false,
}, () => {
  for (const source of [...fixture.sources, queued.sources[1], queueVsCursor.sources[0]]) {
    const result = spawnSync(validator, [], { input: source, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(result.error); assert.equal(result.status, 0, result.stdout + result.stderr);
  }
});
