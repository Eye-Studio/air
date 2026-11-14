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
