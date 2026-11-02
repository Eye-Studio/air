import { Worker } from 'node:worker_threads';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { loadPlanetMeshFixtureField } from './planet-mesh-seed-fixture.mjs';
import { snapshotMeshReliefSource } from '../engine/terrain/relief-mesh-source.mjs';
import { createPlanetMeshScenePort } from '../env/browser/planet-mesh-scene-port.mjs';

const [assetRoot, output, ...extra] = process.argv.slice(2);
if (!assetRoot || !output || extra.length) throw Error('Expected existing assets and new report');
const input = await loadPlanetMeshFixtureField({ assetRoot });
if (input.source.packetSha256 !== '32168675e507c0e122230b312d36a0cfa4726db3542f113c648470cfdd5164da') throw Error('Worker source identity');
const source = snapshotMeshReliefSource(input.relief, { radius: input.source.radius });
const posts = [], exits = []; let workers = 0, terminations = 0;
const port = createPlanetMeshScenePort({ createWorker() {
  workers++;
  const worker = new Worker(new URL('./planet-screen-plan-node-worker.mjs', import.meta.url));
  exits.push(new Promise(resolve => worker.once('exit', resolve)));
  return {
    addEventListener(type, fn) { worker.on(type, value => fn(type === 'message' ? { data: value } : value)); },
    postMessage(message, transfer) {
      const lengths = transfer.map(b => b.byteLength);
      worker.postMessage(message, transfer);
      posts.push({ operation: message.request.operation, sourceId: message.request.sourceId, lengths,
        detached: transfer.every(b => b.byteLength === 0) });
    },
    terminate() { terminations++; return worker.terminate(); },
  };
} });
const views = [{ position: { x: 0, y: 0, z: 6571000 }, forward: { x: 0, y: 0, z: -1 }, width: 1280, height: 720, verticalFovDegrees: 60 }];
const request = { source, radius: input.source.radius, generation: input.source.packetSha256, views, cells: 16, pixelError: .75, maxLeaves: 512 };
let pulses = 0, last = performance.now(), maxPulseGapMs = 0;
const timer = setInterval(() => { const now = performance.now(); maxPulseGapMs = Math.max(maxPulseGapMs, now - last); last = now; pulses++; }, 10);
const watchdog = setTimeout(() => port.dispose(), 90000);
let report;
try {
  const start = performance.now(), first = await port.plan(request), firstMs = performance.now() - start;
  assert.equal(first.plan.cells.length, 489); assert.ok(first.maximumPixelError <= .75); assert.ok(pulses > 0);
  const controller = new AbortController(), started = performance.now();
  let settled = false;
  const pending = port.plan(request, { signal: controller.signal });
  const cancelled = pending.then(() => { settled = true; throw Error('Cancelled plan published'); }, error => {
    settled = true; assert.equal(error.name, 'AbortError');
  });
  await new Promise(resolve => setTimeout(resolve, 10)); controller.abort();
  assert.equal(settled, false, 'abort must not pretend actual worker is idle');
  await assert.rejects(port.plan(request), /unavailable/);
  await assert.rejects(port.cook(request), /unavailable/);
  await cancelled;
  const cancellationDrainMs = performance.now() - started;
  const third = await port.plan({ ...request, views: [{ ...views[0], forward: { x: 0, y: 0, z: 1 } }] });
  assert.ok(third.maximumPixelError <= .75); assert.equal(workers, 1);
  assert.ok(posts[0].lengths.length > 0 && posts[0].detached);
  assert.ok(posts.slice(1).every(p => p.lengths.length === 0 && p.sourceId === posts[0].sourceId));
  report = { status: 'PASS', source: input.source, firstMs, cancellationDrainMs, pulses, maxPulseGapMs, workers,
    posts, first: { leaves: first.plan.cells.length, maximumPixelError: first.maximumPixelError },
    third: { leaves: third.plan.cells.length, maximumPixelError: third.maximumPixelError },
    scope: 'Actual shared browser-worker body on Node worker_threads with host pulse/transfer/cancellation checks, NOT browser UI/GPU/native/game FPS acceptance' };
} finally {
  clearInterval(timer); clearTimeout(watchdog); port.dispose(); await Promise.all(exits);
}
report.terminations = terminations;
assert.equal(terminations, 1);
await writeFile(resolve(output), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify(report));
