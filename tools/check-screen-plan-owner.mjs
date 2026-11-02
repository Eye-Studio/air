import { Worker } from 'node:worker_threads';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { loadPlanetMeshFixtureField } from './planet-mesh-seed-fixture.mjs';
import { createBrowserPlanetMeshScene } from '../env/browser/planet-mesh-scene-port.mjs';

const [assetRoot, output, ...extra] = process.argv.slice(2);
if (!assetRoot || !output || extra.length) throw Error('Expected existing assets and new report');
const input = await loadPlanetMeshFixtureField({ assetRoot });
if (input.source.packetSha256 !== '32168675e507c0e122230b312d36a0cfa4726db3542f113c648470cfdd5164da') throw Error('Owner source identity');
const posts = [], exits = []; let workers = 0, terminations = 0, prepares = 0, commits = 0, invalidations = 0;
const owner = createBrowserPlanetMeshScene({ createWorker() {
  workers++; const worker = new Worker(new URL('./planet-screen-plan-node-worker.mjs', import.meta.url));
  exits.push(new Promise(resolve => worker.once('exit', resolve)));
  return {
    addEventListener(type, fn) { worker.on(type, value => fn(type === 'message' ? { data: value } : value)); },
    postMessage(message, transfer) {
      const lengths = transfer.map(b => b.byteLength); worker.postMessage(message, transfer);
      posts.push({ operation: message.request.operation, sourceId: message.request.sourceId, lengths,
        detached: transfer.every(b => b.byteLength === 0) });
    },
    terminate() { terminations++; return worker.terminate(); },
  };
}, rhi: {
  invalidatePlanetMeshScene() { invalidations++; },
  preparePlanetMeshScene() { prepares++; return { commit() { commits++; }, rollback() {}, dispose() {} }; },
} });
const source = { relief: input.relief }, radius = input.source.radius;
const view = { position: { x: 0, y: 0, z: radius + 200000 }, forward: { x: 0, y: 0, z: -1 }, width: 1280, height: 720, verticalFovDegrees: 60 };
const demand = v => ({ source, radius, views: [v], cells: 16, pixelError: .75, maxLeaves: 512 });
const waitPost = async n => {
  const deadline = Date.now() + 30000;
  while (posts.length < n) { if (Date.now() > deadline) throw Error('Owner worker post timeout'); await new Promise(resolve => setTimeout(resolve, 1)); }
};
const watchdog = setTimeout(() => { void owner.dispose(); }, 90000);
let report;
try {
  owner.request({ source, radius, cells: 2, maxLeaves: 32 }); await owner.whenIdle();
  assert.equal(owner.publish(), false); await owner.whenIdle(); assert.equal(owner.publish(), true); await owner.whenIdle();
  const activeGeneration = owner.getStatus().activeGeneration;
  assert.ok(activeGeneration); assert.equal(prepares, 1); assert.equal(commits, 1);
  owner.requestPlan(demand(view)); await waitPost(2);
  owner.requestPlan(demand({ ...view, forward: { x: .1, y: 0, z: -1 } }));
  owner.requestPlan(demand({ ...view, forward: { x: 0, y: 0, z: 1 } }));
  assert.equal(owner.getPlan(), null); await owner.whenIdle();
  const latest = owner.getPlan();
  assert.equal(latest.plan.cells.length, 69); assert.equal(latest.maximumPixelError, 0);
  assert.equal(owner.getStatus().activeGeneration, activeGeneration); assert.equal(owner.getStatus().serving, true);
  assert.equal(owner.getStatus().snapshotCount, 1); assert.equal(owner.getPlanStatus().planCount, 2);
  assert.equal(prepares, 1); assert.equal(commits, 1); assert.equal(workers, 1); assert.equal(posts.length, 3);
  assert.deepEqual(posts.map(p => p.operation), ['cook', 'screen-plan', 'screen-plan']);
  assert.ok(posts[0].lengths.length === 6 && posts[0].detached); assert.ok(posts.slice(1).every(p => p.lengths.length === 0));
  const lease = owner.acquireSource(); assert.ok(lease); await lease.whenIdle();
  assert.equal(owner.getPlan(), null); assert.equal(owner.requestPlan(demand(view)), false); lease.dispose();
  owner.requestPlan(demand(view)); await owner.whenIdle();
  const restored = owner.getPlan(); assert.equal(restored.plan.cells.length, 489); assert.ok(restored.maximumPixelError <= .75);
  assert.equal(owner.getStatus().snapshotCount, 2); assert.equal(prepares, 1); assert.equal(commits, 1);
  assert.equal(posts[3].lengths.length, 6); assert.ok(posts[3].sourceId > posts[2].sourceId);
  report = { status: 'PASS', source: input.source, workers, posts, prepares, commits, activeGeneration,
    finalActiveGeneration: owner.getStatus().activeGeneration, snapshots: owner.getStatus().snapshotCount,
    latest: { leaves: latest.plan.cells.length, maximumPixelError: latest.maximumPixelError },
    restored: { leaves: restored.plan.cells.length, maximumPixelError: restored.maximumPixelError },
    scope: 'Actual browser facade/worker body in Node worker_threads, synthetic RHI transactions ONLY; not GPU/ordinary browser/public FPS or coarse mesh admission' };
} finally { clearTimeout(watchdog); await owner.dispose(); await Promise.all(exits); }
report.terminations = terminations; report.invalidations = invalidations;
assert.equal(terminations, 1);
await writeFile(resolve(output), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify(report));
