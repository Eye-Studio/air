import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { buildReliefRangeLoopFixture } from '../tools/relief-range-loop-fixture.mjs';
import { buildResumableReliefFixture } from '../tools/resumable-relief-fixture.mjs';
import { buildReliefRangeV4ProbeFixture } from '../tools/relief-range-v4-probe-fixture.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const fixture = await buildReliefRangeLoopFixture({ timing: true });
test('loop comparison retains scalar reference and all v4 packets/rays; counters are bounded and strict failure remains', async () => {
  const base = await buildResumableReliefFixture(), probe = await buildReliefRangeV4ProbeFixture();
  assert.equal(fixture.sources[0], base.sources[0]);
  assert.deepEqual(fixture.scenarios, probe.scenarios); assert.deepEqual(fixture.cases, probe.cases);
  assert.equal(fixture.loopRangeProbe, true); assert.equal(fixture.timeDespiteBitDifferences, true);
  const { builder } = await loadRayTransport('specular');
  for (const name of ['globalReliefField', 'pointHeightCoordinate', 'pointHeightSample']) {
    assert.equal(builder.functionRange(fixture.sources[1], name).text, builder.functionRange(base.sources[0], name).text);
  }
  assert.match(fixture.sources[1], /f32\(rangeLoopJumps \+ 16u \* rangeLoopAttempts\)/);
});

const validator = process.env.AIR_WGSL_VALIDATOR;
test('actual v4-loop standalone candidate validates with Naga, not GPU or geometry acceptance', {
  skip: !validator || !existsSync(validator) ? 'AIR_WGSL_VALIDATOR unavailable' : false,
}, () => {
  const result = spawnSync(validator, [], { input: fixture.sources[1], encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.ifError(result.error); assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('reason instrumentation is opt-in and forbids performance attribution', async () => {
  await assert.rejects(buildReliefRangeLoopFixture({ timing: true, reasons: true }), /not a timing/);
  const diagnostic = await buildReliefRangeLoopFixture({ reasons: true });
  assert.equal(diagnostic.loopRangeReasons, true); assert.equal(diagnostic.timing, undefined);
  assert.match(diagnostic.sources[1], /rangeLoopRejectionMask \|= 1u/);
  assert.match(diagnostic.sources[1], /rangeLoopRejectionMask \|= 2u/);
  assert.ok(!fixture.sources[1].includes('rangeLoopRejectionMask'));
  if (validator && existsSync(validator)) {
    const result = spawnSync(validator, [], { input: diagnostic.sources[1], encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(result.error); assert.equal(result.status, 0, result.stdout + result.stderr);
  }
});
