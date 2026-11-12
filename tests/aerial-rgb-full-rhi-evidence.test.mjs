import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { loadRocketEvidence } from './helpers/rocket-evidence-cas.mjs';
import { verifyAerialRgbStates } from '../tools/verify-aerial-rgb-rhi.mjs';

const evidence = loadRocketEvidence(new URL('../docs/evidence/aerial-rgb-full-rhi-20261112/', import.meta.url), []);
const files = evidence.archive.cases.rhi.files;
const read = name => { assert.ok(files[name], name); return evidence.blob(files[name]); };
const json = name => JSON.parse(read(name).toString('utf8'));

test('terminal full-RHI HDR evidence binds actual v4 source, packet and original capture helper', () => {
  for (const ref of Object.values(files)) evidence.blob(ref);
  const owner = json('owner.json');
  assert.equal(owner.passed, true); assert.equal(owner.code, 0); assert.equal(owner.deadlineExpired, false);
  const prepared = json('probe/prepared-status.json');
  assert.equal(prepared.core.state, 'ready'); assert.equal(prepared.reflection.base, 'ready');
  assert.equal(prepared.reliefSource.current, 'point-pair-v3-v4');
  assert.equal(read('probe/global-relief.bin').readFloatLE(0), 4);
  const final = json('probe/final-progress.json');
  assert.deepEqual(final.errors, []); assert.deepEqual(final.diagnostics, []);
  const comparisons = final.samples.filter(sample => Object.hasOwn(sample.gpuPassMs ?? {}, 'aerial-comparison-canonical'));
  assert.equal(comparisons.length, 12);
  for (const sample of comparisons) {
    assert.equal(sample.gpuPassTruncated, false);
    for (const name of ['aerial-field-produce', 'aerial-field-resolve'])
      assert.ok(Number.isFinite(sample.gpuPassMs[name]) && sample.gpuPassMs[name] >= 0);
  }
  const settings = json('probe/input-settings.json');
  assert.equal(settings.aerialRgbHDRComparison, true); assert.equal(settings.diagnosticOnly, true);
  for (const row of json('probe/source-provenance.json').files)
    assert.equal(createHash('sha256').update(read('runtime-source/' + row.relativePath)).digest('hex'), row.sha256);
  const helper = json('helper-restoration.json');
  assert.equal(helper.revision, 'c14a6b83f');
  assert.equal(createHash('sha256').update(read('executed-helper-restored-from-c14.mjs')).digest('hex'), helper.sha256);
  assert.equal(evidence.manifest.promotion.approved, false);
});

test('all twelve raw HDR pairs reproduce reported metrics without relaxing the threshold', async () => {
  const result = await verifyAerialRgbStates(json('probe/aerial-rgb-hdr.json'), async name => read('probe/' + name));
  assert.equal(result.evidenceValid, true); assert.equal(result.hdrAccepted, true);
  assert.equal(result.states.length, 12);
  for (const state of result.states) assert.equal(state.analysis.failedComponents, 0);
  let previous = -1;
  for (const state of json('probe/aerial-rgb-hdr.json').states) {
    assert.ok(state.metadata.serial > previous); previous = state.metadata.serial;
    assert.equal(state.metadata.generation, 1); assert.equal(state.metadata.viewSlot, 0);
    assert.equal(state.metadata.source, 'point-pair-v3-v4');
    assert.equal(state.metadata.view.atmosphereEnabled, true);
    assert.equal(state.metadata.view.cloudsEnabled, false); assert.equal(state.metadata.view.waterEnabled, false);
  }
});
