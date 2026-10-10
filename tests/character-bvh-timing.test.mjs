import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

test('character BVH timing is a packet subset; missing samples are not zero', () => {
  const ctx = { window: {}, performance: { now: () => 0 } };
  vm.runInNewContext(readFileSync(new URL('../env/browser/presenter.js', import.meta.url), 'utf8'), ctx);
  const api = ctx.window.EngineFramePerf;
  const session = api.createFramePerfSession({ capacity: 8 });
  session.noteCpuFrame({ totalMs: 10, packetMs: 5, characterBvhMs: 3 }, 1);
  session.noteCpuFrame({ totalMs: 12, packetMs: 6, characterBvhMs: 4 }, 2);
  session.noteCpuFrame({ totalMs: 8, packetMs: 4, characterBvhMs: null }, 3);
  session.noteCpuFrame({ characterBvhMs: NaN }, 4);
  const snap = session.snapshot();
  assert.equal(snap.cpuCharacterBvh.count, 2);
  assert.equal(snap.cpuCharacterBvh.median, 3.5);
  assert.equal(snap.cpuPacket.median, 5);
  assert.equal(snap.cpuTotal.median, 10);
  assert.match(api.formatFramePerfPanel(snap), /CPU character BVH subset ms.*med=3.50/);
  assert.equal(api.createFramePerfSession().snapshot().cpuCharacterBvh.count, 0);
  const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  assert.ok(app.includes('const bvhStarted = framePerf ? performance.now() : 0;'));
  assert.ok(app.includes('if (framePerf) cpuCharacterBvhMs = performance.now() - bvhStarted;'));
  assert.ok(app.includes('characterBvhMs: cpuCharacterBvhMs,'));
});
