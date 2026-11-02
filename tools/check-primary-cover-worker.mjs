import { Worker } from 'node:worker_threads';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { loadPlanetMeshFixtureField, hash } from './planet-mesh-seed-fixture.mjs';
import { createBrowserPlanetMeshScene } from '../env/browser/planet-mesh-scene-port.mjs';
import { createPlanetMeshRayScene, restorePlanetMeshRayScene } from '../engine/terrain/planet-mesh-ray-scene.mjs';

const [assetRoot, output, ...extra] = process.argv.slice(2);
if (!assetRoot || !output || extra.length) throw Error('Expected existing assets and new report');
const input = await loadPlanetMeshFixtureField({ assetRoot });
const golden = JSON.parse(await readFile(new URL('../docs/evidence/primary-view-cover-2026-11-03/served/fixture.json', import.meta.url), 'utf8'));
assert.equal(input.source.packetSha256, golden.source.packetSha256);
const posts = [], receipts = [], exits = []; let workers = 0, terminations = 0, prepares = 0, commits = 0;
const owner = createBrowserPlanetMeshScene({ createWorker() {
  workers++;
  const worker = new Worker(new URL('./planet-screen-plan-node-worker.mjs', import.meta.url), { workerData: { reportTransfers: true } });
  exits.push(new Promise(resolve => worker.once('exit', resolve)));
  worker.on('message', data => { if (data.transferReceipt) receipts.push(data.transferReceipt); });
  return {
    addEventListener(type, fn) { worker.on(type, value => fn(type === 'message' ? { data: value } : value)); },
    postMessage(message, transfer) {
      const sizes = transfer.map(b => b.byteLength); worker.postMessage(message, transfer);
      posts.push({ operation: message.request.operation, sourceId: message.request.sourceId, sizes, detached: transfer.every(b => b.byteLength === 0) });
    },
    terminate() { terminations++; return worker.terminate(); },
  };
}, rhi: {
  invalidatePlanetMeshScene() {},
  preparePlanetMeshScene() { prepares++; return { commit() { commits++; }, rollback() {}, dispose() {} }; },
} });
let report;
const watchdog = setTimeout(() => { void owner.dispose(); }, 90000);
try {
  const source = { relief: input.relief }, radius = input.source.radius;
  owner.request({ source, radius, cells: 2, maxLeaves: 32 }); await owner.whenIdle();
  owner.publish(); await owner.whenIdle(); assert.equal(owner.publish(), true); await owner.whenIdle();
  const activeGeneration = owner.getStatus().activeGeneration;
  owner.requestPlan({ source, radius, views: [golden.view], cells: 16, maxLeaves: 512, pixelError: .75, primaryGeometry: true });
  await owner.whenIdle(); const primary = owner.getPlan();
  assert.equal(primary.kind, 'air-primary-planet-cover'); assert.equal(primary.meshes.length, golden.meshes.length);
  assert.equal(primary.maximumPixelError, golden.maximumPixelError); assert.deepEqual(primary.views, [golden.view]);
  assert.equal(primary.gpuAdmitted, false); assert.equal(primary.visibilityCertified, false); assert.equal(primary.normalsCertified, false);
  assert.throws(() => restorePlanetMeshRayScene(primary), /packet/);
  assert.throws(() => createPlanetMeshRayScene(primary), /Primary-only/);
  const streams = {};
  for (const field of ['positions', 'bodyHigh', 'bodyLow', 'indices']) {
    const buffer = primary.meshes[0][field].buffer, sha256 = hash(new Uint8Array(buffer));
    assert.equal(buffer.byteLength, golden.streams[field].bytes); assert.equal(sha256, golden.streams[field].sha256);
    assert.ok(primary.meshes.every(m => m[field].buffer === buffer)); streams[field] = { bytes: buffer.byteLength, sha256 };
  }
  const deadline = Date.now() + 30000;
  while (receipts.length < 2) { if (Date.now() > deadline) throw Error('Worker transfer receipt timeout'); await new Promise(resolve => setTimeout(resolve, 1)); }
  assert.equal(workers, 1); assert.deepEqual(posts.map(p => p.operation), ['cook', 'primary-cover']);
  assert.equal(posts[1].sizes.length, 0); assert.equal(posts[1].sourceId, posts[0].sourceId);
  assert.equal(receipts[1].buffers, 4); assert.equal(receipts[1].detached, true);
  assert.equal(owner.getStatus().activeGeneration, activeGeneration); assert.equal(prepares, 1); assert.equal(commits, 1);
  report = { status: 'PASS', source: input.source, workers, posts, receipts, streams, meshes: primary.meshes.length,
    maximumPixelError: primary.maximumPixelError, payloadBytes: primary.payloadBytes, prepares, commits, activeGeneration,
    finalActiveGeneration: owner.getStatus().activeGeneration,
    scope: 'Actual shared owner/facade/worker transfer, exact four stream matches to archived GPU cover; synthetic RHI only, NOT fresh GPU/FPS or main rendering admission' };
} finally { clearTimeout(watchdog); await owner.dispose(); await Promise.all(exits); }
report.terminations = terminations; assert.equal(terminations, 1);
await writeFile(resolve(output), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify(report));
