import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { decodeHalf } from '../tools/dof-prefilter-gpu.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { planDofView } from '../engine/render/dof-view-plan.mjs';

test('split owner preserves odd eye isolation and raw alpha with coarse blur active', async () => {
  const base = new URL('../docs/evidence/dof-split-odd-owner-20261107/', import.meta.url);
  const report = JSON.parse(readFileSync(new URL('report.json', base)));
  assert.equal(report.passed, true); assert.equal(report.variant, 'split'); assert.deepEqual(report.errors, []);
  const owner = readFileSync(new URL('../rhi/webgpu-dof-owner.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  assert.equal(createHash('sha256').update(owner).digest('hex'), report.ownerSourceSha256);
  const { ray } = await loadRayTransport('glass');
  for (const [id, factory] of Object.entries({ prefilter: 'createRayDofCoherentPrefilterWGSL', reduce: 'createRayDofCoherentReduceWGSL',
    gather: 'createRayDofSplitGatherWGSL', coarseGather: 'createRayDofSplitCoarseGatherWGSL',
    reconstruct: 'createRayDofSplitReconstructWGSL', composite: 'createRayDofCompositeWGSL' })) {
    assert.equal(createHash('sha256').update(ray[factory]()).digest('hex'), report.sourceSha256[id]);
  }
  for (const name of ['left-only', 'both-eyes']) {
    const bytes = readFileSync(new URL(name + '.bin', base));
    assert.equal(bytes.length, 128 * 80 * 8);
    for (let y = 0; y < 80; y++) for (let x = 0; x < 128; x++) for (let c = 0; c < 4; c++) {
      const word = bytes.readUInt16LE((y * 128 + x) * 8 + c * 2);
      if (name === 'left-only' && x >= 63) assert.equal(word, 0x7e00);
      else assert.ok(Math.abs(decodeHalf(word) - (x < 63 ? [8, 0, 0, .375][c] : [0, 0, 8, .625][c])) < .008);
    }
  }
  assert.ok(report.modes.every(m => m.finiteAndAlphaPreserved && !m.exactStandaloneBytes));
  assert.equal(report.offViews, 0); assert.equal(report.disposedRetainedBytes, 0);
});

test('retained production owner GPU roundtrip is exact and odd eyes remain isolated', async () => {
  const base = new URL('../docs/evidence/dof-owner-default-after-split-20261107/', import.meta.url);
  const report = JSON.parse(readFileSync(new URL('report.json', base), 'utf8'));
  assert.equal(report.passed, true); assert.deepEqual(report.errors, []);
  for (const [path, file, hash] of [
    ['../rhi/webgpu-dof-owner.mjs', 'owner.mjs.txt', report.ownerSourceSha256],
    ['../engine/render/dof-view-plan.mjs', 'view-plan.mjs.txt', report.planSourceSha256],
  ]) {
    const source = readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
    assert.equal(source, readFileSync(new URL(file, base), 'utf8'));
    assert.equal(createHash('sha256').update(source).digest('hex'), hash);
  }
  const { ray } = await loadRayTransport('glass');
  const sources = { prefilter: ray.createRayDofLayerPrefilterWGSL(), reduce: ray.createRayDofReduceWGSL(),
    gather: ray.createRayDofBinnedGatherWGSL(), composite: ray.createRayDofCompositeWGSL() };
  for (const [name, source] of Object.entries(sources)) {
    assert.equal(source, readFileSync(new URL(name + '.wgsl', base), 'utf8'));
    assert.equal(createHash('sha256').update(source).digest('hex'), report.sourceSha256[name]);
  }
  for (const mode of [1, 2, 3]) {
    const actual = readFileSync(new URL(`mode${mode}.bin`, base));
    assert.deepEqual(actual, readFileSync(new URL(`../dof-binned-image-20261107/mode${mode}.bin`, base)));
    const plan = planDofView({ sourceSize: [128, 80], inputRect: [0, 0, 128, 80], mode,
      apertureDiameter: .4, focusDistance: 2, fovScale: Math.tan(Math.PI / 6) });
    assert.equal(report.modes[mode - 1].retainedBytes, plan.textureBytes + plan.uniformBytes);
    assert.equal(report.modes[mode - 1].exactStandaloneBytes, true);
  }
  for (const name of ['left-only', 'both-eyes']) {
    const bytes = readFileSync(new URL(name + '.bin', base)); assert.equal(bytes.length, 81920);
    for (let y = 0; y < 80; y++) for (let x = 0; x < 128; x++) for (let c = 0; c < 4; c++) {
      const word = bytes.readUInt16LE(((y * 128 + x) * 4 + c) * 2);
      if (name === 'left-only' && x >= 63) assert.equal(word, 0x7e00);
      else {
        const expected = x < 63 ? [8, 0, 0, .375][c] : [0, 0, 8, .625][c];
        assert.ok(Math.abs(decodeHalf(word) - expected) < .008);
        if (c === 3) assert.equal(decodeHalf(word), expected);
      }
    }
  }
  assert.deepEqual(report.preparedStages.map(s => s.id), ['prefilter', 'reduce', 'gather', 'composite']);
  assert.ok(report.preparedStages.every(s => s.state === 'ready' && s.milliseconds >= 0));
  assert.equal(report.offViews, 0); assert.equal(report.disposedRetainedBytes, 0);
});
