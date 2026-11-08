// Historical entry-v0 receipts: hashes and raw outputs remain immutable.
// Current exit-v1 kernel is checked separately; this is not current GPU/image proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { verifiedEvidence } from './helpers/verified-evidence.mjs';
import { coverPointMeridianTree } from '../tools/point-meridian-tree-envelope.mjs';
import { loadEntryNormalV0Transport as loadRayTransport } from './helpers/ray-transport.mjs';
import { CURRENT_SPECULAR_PARAMS } from '../tools/current-specular-capture.mjs';
import { buildPointShellObserverStage } from '../tools/point-shell-observer-stage.mjs';

const evidence = verifiedEvidence(new URL('../docs/evidence/point-shell-observer-20261107/', import.meta.url));
const sha = b => createHash('sha256').update(b).digest('hex');

test('entry-v0 historical: actual shell readback retains current-source/frame, bounded owner and negative controls', async () => {
  const report = evidence.json('report.json'), stage = evidence.json('stage.json'), guard = evidence.json('guard.json');
  const { window, manifest, ray } = await loadRayTransport('specular');
  const solar = manifest.buildSpecularTransportWGSL(ray, CURRENT_SPECULAR_PARAMS).files['specular-solar-lighting.wgsl'];
  assert.equal(sha(solar), report.selectedCodeSHA256);
  const rebuilt = buildPointShellObserverStage(solar, window.EngineWgslModuleSelector, stage.bindGroups.slice(0, 3));
  assert.equal(rebuilt.code, stage.code); assert.equal(sha(stage.code), report.stageSha256);
  assert.equal(sha(evidence.get('scene.bin')), '7285741b890d249a56d545edfeea3e989a88b35b415c719361d660582ca0fc53');
  assert.equal(report.sceneSha256, sha(evidence.get('scene.bin')));
  assert.equal(report.queriesSha256, sha(evidence.get('queries.bin')));
  assert.equal(report.adapter.isFallbackAdapter, false); assert.equal(report.adapter.vendor, 'nvidia');
  assert.ok(report.pipelineMs > 0); assert.equal(report.maximumHeight, 6258.6552734375);
  assert.equal(guard.childId, 25412); assert.equal(guard.exitCode, 0); assert.equal(guard.failure, null);
  assert.deepEqual(guard.cleanupErrors, []); assert.deepEqual(evidence.json('cleanup.json'), {errors: []});
  assert.equal(guard.jobBytes, 6 * 1024 ** 3); assert.equal(guard.wallSeconds, 120);
  assert.equal(guard.outputBytes, 256 * 1024 ** 2); assert.equal(guard.clockPolicy, 'unaltered');
  assert.equal(guard.captureSha256, 'bedb82a5c29a9902aed0dd931e0006b9ff75cfb18a15ad23937730e2ca50d68b');
  assert.equal(guard.binarySha256, '58e74bf02fc5bbacc41dcb8bef089961cd5bddd37830b87784e4fc624d145d1f');
  assert.equal(guard.compileOnly, false); assert.equal(guard.image, false); assert.equal(guard.fps, null);
  assert.equal(evidence.get('stderr.log').length, 0);
  assert.deepEqual(JSON.parse(evidence.get('stdout.log')), report);
  assert.equal(report.outputs.length, 4);
  for (const [i, name] of ['normal', 'repeat', 'changed-height', 'omitted'].entries()) {
    const raw = evidence.get(name + '.bin'), output = report.outputs[i];
    assert.equal(raw.length, 64); assert.equal(output.mode, name); assert.equal(sha(raw), output.sha256);
    assert.deepEqual(Array.from({length: 16}, (_, k) => raw.readUInt32LE(k * 4)), output.words);
    for (let k = name === 'omitted' ? 0 : 8; k < 16; k++) assert.equal(raw.readUInt32LE(k * 4), 0x7fc0a111);
    if (name !== 'omitted') {
      const values = Array.from({length: 8}, (_, k) => raw.readFloatLE(k * 4));
      assert.ok(values.every(Number.isFinite)); assert.deepEqual(values, output.values);
    }
  }
  assert.ok(evidence.get('normal.bin').equals(evidence.get('repeat.bin')));
  assert.ok(!evidence.get('normal.bin').equals(evidence.get('changed-height.bin')));
  assert.equal(report.readbackAccepted, true); assert.equal(report.negativeControlsPassed, true);
  for (const key of ['performanceAccepted', 'portableWgslCertificate', 'ordinaryAccepted']) assert.equal(report[key], false);
});

test('entry-v0 historical: query words match actual root arguments and only second observed shell interval is tree-excluded', () => {
  const inputs = JSON.parse(readFileSync(new URL('../docs/evidence/point-meridian-qualification-20261107/inputs.json', import.meta.url)));
  const frame = Buffer.alloc(128); inputs.frameWords.forEach((w, i) => frame.writeUInt32LE(w, i * 4));
  assert.equal(sha(frame), inputs.frameSha256);
  const f = Array.from({length:32}, (_, k) => frame.readFloatLE(k * 4));
  const roots = verifiedEvidence(new URL('../docs/evidence/solar-root-arguments-20261107/', import.meta.url)).get('arguments.bin');
  const queries = evidence.get('queries.bin'), result = evidence.get('normal.bin'), header = evidence.get('header.bin');
  assert.equal(queries.length, 64); assert.equal(header.length, 16); assert.equal(header.readFloatLE(0), 6258.6552734375);
  assert.ok(header.subarray(4).equals(Buffer.alloc(12)));
  for (let i = 0; i < 2; i++) {
    const q = queries.subarray(i*32, i*32+32), args = roots.subarray(i*88, i*88+88);
    assert.ok(q.subarray(0,12).equals(args.subarray(0,12))); assert.ok(q.subarray(16,28).equals(args.subarray(12,24)));
    assert.equal(q.readUInt32LE(12), args.readUInt32LE(80)); assert.equal(q.readUInt32LE(28), args.readUInt32LE(84));
    const lo = result.readFloatLE(i*16+8), hi = result.readFloatLE(i*16+12);
    assert.equal(lo, Math.fround(.01)); assert.equal(hi, [1770.6461181640625,1769.1612548828125][i]);
    assert.equal(hi, result.readFloatLE(i*16+4)); assert.ok(hi > args.readFloatLE(28));
    const cover = coverPointMeridianTree(f, [0,1,2].map(k=>q.readFloatLE(k*4)), [0,1,2].map(k=>q.readFloatLE(16+k*4)), lo, hi);
    assert.equal(cover.conditionalTreeNoEntry, i === 1);
    assert.equal(cover.portableWgslCertificate, false); assert.equal(cover.canRejectRay, false);
    if (i === 1) {
      assert.equal(cover.leaves.length, 2); assert.equal(cover.evaluations, 3); assert.equal(cover.unresolvedLeaves, 0);
      assert.equal(Math.max(...cover.leaves.map(x=>x.envelope.coordinate[1])), -0.011230467818677425);
    }
  }
});
