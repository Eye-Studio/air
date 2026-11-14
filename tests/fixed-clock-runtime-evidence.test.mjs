import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('actual browser exports retain fixed UTC while the same pipeline progresses', async () => {
  const load = async name => JSON.parse(await readFile(new URL(
    `../docs/evidence/rocket-ui-recheck-20261114/${name}.json`, import.meta.url), 'utf8'));
  const a = await load('fixed-clock-compiling');
  const b = await load('fixed-clock-core-ready');
  const clock = { mode: 'fixed-qa', utcISO: '2026-11-14T13:00:00.000Z', rate: 0 };
  assert.deepEqual(a.worldClock, clock);
  assert.deepEqual(b.worldClock, clock);
  assert.equal(a.renderer.core.state, 'compiling');
  assert.equal(b.renderer.core.state, 'ready');
  const record = j => j.renderer.deviceSession.cache.compilationPhases.records.find(x => x.id === 28);
  const pending = record(a);
  const ready = record(b);
  assert.equal(pending.status, 'pending');
  assert.equal(ready.status, 'fulfilled');
  assert.equal(ready.entryPoint, 'directMain');
  assert.equal(ready.sourceChars, 87397);
  assert.equal(pending.startedMs, ready.startedMs);
  assert.equal(ready.durationMs, 63831.39999999991);
  assert.equal(b.renderer.deviceSession.cache.rejectedBuilds, 0);
  assert.equal(b.renderer.deviceSession.cache.peakActiveBuilds, 1);
});

test('fixed-clock ready/off/restored captures isolate atmospheric transport without disabling terrain', async () => {
  const load = async name => JSON.parse(await readFile(new URL(
    `../docs/evidence/rocket-ui-recheck-20261114/fixed-clock-${name}.json`, import.meta.url), 'utf8'));
  const captures = await Promise.all(['ready', 'atmosphere-off', 'atmosphere-restored'].map(load));
  const [a,b,c] = captures;
  assert.deepEqual(captures.map(j => j.uiControls.enableAtmosphere), [true,false,true]);
  for (const j of captures) {
    assert.deepEqual(j.worldClock, a.worldClock);
    assert.deepEqual(j.framePerformance.context, a.framePerformance.context);
    assert.equal(j.renderer.core.state, 'ready');
    assert.equal(j.renderer.reflections.base, 'ready');
    assert.equal(j.renderer.reliefSource.state, 'ready');
    assert.equal(j.framePerformance.context.viewReliefSchema, 4);
    assert.equal(j.framePerformance.gpuFrame.count, 120);
    assert.equal(j.renderer.deviceSession.cache.pending, 0);
  }
  assert.ok(a.framePerformance.gpuFrame.median > b.framePerformance.gpuFrame.median + 10);
  assert.ok(c.framePerformance.gpuFrame.median > b.framePerformance.gpuFrame.median + 10);
  assert.ok(b.framePerformance.gpuPasses['pro-atmosphere'].median < 0.2);
  assert.ok(a.framePerformance.gpuPasses['pro-atmosphere'].median > 10);
  assert.ok(c.framePerformance.gpuPasses['pro-atmosphere'].median > 10);
});
