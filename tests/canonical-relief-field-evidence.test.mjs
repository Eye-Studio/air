import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyReliefFieldGpu} from '../tools/relief-field-gpu-evidence.mjs';
const load = name => loadRocketEvidence(new URL('../docs/evidence/' + name + '/', import.meta.url), []);
const capture = load('relief-canonical-field-20261112'), parent = load('atmosphere-query-samples-complete-20261111'), composed = load('composed-relief-controls-20261111'), exact = load('relief-field-gpu-20261112');
const read = name => capture.blob(capture.archive.cases.field.files[name]);
const p = name => parent.blob(parent.archive.cases.attribution.files['probe/' + name]);
const c = name => composed.blob(composed.archive.cases.composed.files['probe/' + name]);
const options = {field: p('global-relief.bin'), uniform: p('query-uniforms-sun-0-horizon.bin'), originalContexts: c('contexts.json'), historicalActual: c('actual.bin'), canonicalSource: p('budget-candidate-atmosphere.wgsl').toString(), selectorSource: readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8'), envelopeCover: true, canonicalGraph: true, referenceBounds: exact.blob(exact.archive.cases.field.files['probe/actual.bin']), referenceArchiveSha256: exact.manifest.sha256};
test('actual canonical GPU graph encloses known samples and preserves all scalar references', () => {
  const result = verifyReliefFieldGpu(read, options);
  assert.deepEqual(result.result, {contexts: 2461, bounded: 1611, unknown: 850, enclosedSamples: 8055});
  assert.deepEqual(result.coverage.candidate, {positive: 1335, negative: 3, straddling: 273, unknown: 850});
});
test('canonical capture cannot pass as old graph and changed source/work rejects', () => {
  assert.throws(() => verifyReliefFieldGpu(read, {...options, canonicalGraph: false}));
  for (const name of ['probe/shader.wgsl', 'probe/actual.bin']) {
    const bytes = Buffer.from(read(name)); bytes[100] ^= 1;
    assert.throws(() => verifyReliefFieldGpu(n => n === name ? bytes : read(n), options));
  }
});
