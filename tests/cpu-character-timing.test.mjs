import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function session() {
  const context = { window: {}, performance: { now: () => 0 } };
  vm.createContext(context);
  vm.runInContext(readFileSync(new URL('../env/browser/presenter.js', import.meta.url), 'utf8'), context);
  return context.window.EngineFramePerf.createFramePerfSession({ capacity: 8 });
}

test('character packet subsets retain valid bounded samples without changing total', () => {
  const perf = session();
  perf.noteCpuFrame({ totalMs: 10, packetMs: 6, shadowBvhMs: 2, rayMeshMs: 1 }, 1);
  perf.noteCpuFrame({ totalMs: 12, packetMs: 8, shadowBvhMs: 4, rayMeshMs: 0 }, 2);
  perf.noteCpuFrame({ shadowBvhMs: NaN, rayMeshMs: -1 }, 3);
  const snapshot = perf.snapshot();
  assert.equal(snapshot.cpuTotal.median, 11);
  assert.equal(snapshot.cpuPacket.median, 7);
  assert.equal(snapshot.cpuShadowBvh.median, 3);
  assert.equal(snapshot.cpuShadowBvh.count, 2);
  assert.equal(snapshot.cpuRayMesh.median, 0.5);
  assert.equal(snapshot.cpuRayMesh.count, 2);
  assert.match(perf.formatPanel(snapshot), /CPU shadow BVH subset ms/);
  assert.match(perf.formatPanel(snapshot), /CPU ray mesh subset ms/);
  for (let i = 0; i < 20; i++) perf.noteCpuFrame({ shadowBvhMs: i, rayMeshMs: i }, i + 4);
  assert.equal(perf.snapshot().cpuShadowBvh.count, 8);
});

test('older hosts remain compatible and missing subset samples are not invented', () => {
  const perf = session();
  perf.noteCpuFrame({ totalMs: 5, packetMs: 2 }, 1);
  assert.equal(perf.snapshot().cpuShadowBvh.count, 0);
  assert.equal(perf.snapshot().cpuRayMesh.count, 0);
  assert.doesNotMatch(perf.formatPanel(perf.snapshot()), /BVH subset|ray mesh subset/);
});

test('app measures actual BVH and ray mesh calls only in opt-in diagnostics', () => {
  const source = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  const start = source.indexOf('let cpuShadowBvhMs = 0;');
  const end = source.indexOf('const centers = new Float32Array', start);
  const block = source.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(block, /const cpuBeforeShadowBvh = framePerf \? performance\.now\(\) : 0;\s+characterShadowBvh = characterLayer\.buildShadowBvh\(\);\s+if \(framePerf\) cpuShadowBvhMs = performance\.now\(\) - cpuBeforeShadowBvh;/);
  assert.match(block, /const cpuBeforeRayMesh = framePerf \? performance\.now\(\) : 0;\s+characterTris = characterLayer\.buildRayMesh/);
  assert.match(block, /if \(framePerf\) cpuRayMeshMs = performance\.now\(\) - cpuBeforeRayMesh;/);
  assert.match(source, /shadowBvhMs: cpuShadowBvhMs,\s+rayMeshMs: cpuRayMeshMs,/);
});
