import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyReliefSplit} from '../tools/relief-split-evidence.mjs';
const load = name => loadRocketEvidence(new URL('../docs/evidence/' + name + '/', import.meta.url), []);
const capture = load('relief-canonical-split-20261112'), field = load('relief-canonical-field-20261112'), parent = load('atmosphere-query-samples-complete-20261111');
const read = name => capture.blob(capture.archive.cases.split.files[name]);
const ref = name => field.blob(field.archive.cases.field.files['probe/' + name]);
const p = name => parent.blob(parent.archive.cases.attribution.files['probe/' + name]);
const options = {field: p('global-relief.bin'), uniform: ref('uniform.bin'), originalContexts: ref('contexts.json'), reference: ref('actual.bin'), canonicalSource: p('budget-candidate-atmosphere.wgsl').toString(), selectorSource: readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8'), canonicalGraph: true};
test('actual split matches canonical monolith in all batches and suppresses missing camera', () => {
  const result = verifyReliefSplit(read, options);
  assert.deepEqual(result, capture.manifest.result);
  assert.deepEqual(result.missingCamera, {suppressed: 1611, opaque: 0, unknown: 850});
});
test('old graph admission, changed source, work and negative-control status reject', () => {
  assert.throws(() => verifyReliefSplit(read, {...options, canonicalGraph: false}));
  for (const name of ['probe/point.wgsl', 'probe/work-2.bin', 'probe/missing-camera.bin']) {
    const bytes = Buffer.from(read(name)); bytes[100] ^= 1;
    assert.throws(() => verifyReliefSplit(n => n === name ? bytes : read(n), options));
  }
});
