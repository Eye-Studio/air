import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { loadRayTransport } from './helpers/ray-transport.mjs';

test('retained reactive GPU chain rejects vacated halos without disabling safe history', async () => {
  const base = new URL('../docs/evidence/dof-split-history-20261107/', import.meta.url);
  const report = JSON.parse(readFileSync(new URL('report.json', base)));
  const index = JSON.parse(readFileSync(new URL('packet-index.json', base)));
  const archive = readFileSync(new URL('packets.json.gz', base));
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  assert.equal(hash(archive), index.packetArchive.sha256);
  const packets = JSON.parse(gunzipSync(archive));
  for (const pin of index.files) {
    const bytes = pin.file.endsWith('.bin') ? Buffer.from(packets[pin.file], 'base64') : readFileSync(new URL(pin.file, base));
    assert.equal(bytes.length, pin.bytes); assert.equal(hash(bytes), pin.sha256);
  }
  for (const path of ['rhi/webgpu-dof-owner.mjs', 'engine/render/dof-view-plan.mjs', 'engine/render/dof-reactive-plan.mjs']) {
    const source = readFileSync(new URL('../' + path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
    assert.equal(source, readFileSync(new URL(path.replaceAll('/', '_') + '.txt', base), 'utf8'));
  }
  const { ray, manifest } = await loadRayTransport('specular');
  const sources = { prefilter: ray.createRayDofCoherentPrefilterWGSL(), reduce: ray.createRayDofCoherentReduceWGSL(),
    gather: ray.createRayDofSplitGatherWGSL(), composite: ray.createRayDofCompositeWGSL(),
    coarseGather: ray.createRayDofSplitCoarseGatherWGSL(), reconstruct: ray.createRayDofSplitReconstructWGSL(),
    reactiveSeed: ray.createRayDofReactiveSeedWGSL(),
    reactiveHorizontal: ray.createRayDofReactiveDilateWGSL('horizontal'),
    reactiveVertical: ray.createRayDofReactiveDilateWGSL('vertical') };
  for (const [id, pass] of [['control', 'outputResolved'], ['reactive', 'outputResolvedReactive']]) {
    sources[id] = manifest.buildRayPassWGSL(ray, pass, { maxSpheres: 32, worldGeometry: true,
      primaryWater: false, globalRelief: false, cloudTransport: false });
  }
  for (const [id, source] of Object.entries(sources)) {
    assert.equal(hash(source), report.sourceHashes[id]);
    assert.equal(source, readFileSync(new URL(id + '.wgsl', base), 'utf8'));
  }
  assert.equal(report.passed, true); assert.deepEqual(report.errors, []); assert.deepEqual(report.cleanupErrors, []);
  assert.equal(report.variant, 'split');
  assert.equal(report.offAndDisposedRetainedBytes, 0);
  assert.equal(report.frames.length, 3);
  for (const frame of report.frames) {
    const safe = frame.probes[2]; assert.equal(safe.mask, 0);
    assert.equal(safe.reactivePost[0], [.125, .15625, .1796875][frame.frame]);
    if (frame.frame > 0) {
      const vacated = frame.probes[frame.frame - 1];
      assert.equal(vacated.mask, 0);
      assert.deepEqual(vacated.reactivePost.slice(0, 3), vacated.current.slice(0, 3));
      assert.ok(vacated.controlPost[0] > vacated.current[0]);
    }
  }
  assert.ok(report.frames[0].maskedCount > 0 && report.frames[0].maskedCount < 512 * 256);
  assert.equal(report.frames[2].maskedCount, 0);
  assert.equal(report.ordinaryAccepted, false); assert.equal(report.performanceAccepted, false);
});
