import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { analyzeAerialEligibility, analyzeAerialPairSupport } from './helpers/aerial-eligibility-analysis.mjs';

assert.equal(process.argv.length, 3, 'Supply one terminal eligibility diagnostic root');
const root = resolve(process.argv[2]), probe = join(root, 'probe');
const json = async path => JSON.parse(await readFile(path, 'utf8'));
const owner = await json(join(root, 'owner.json'));
assert.equal(owner.passed, true); assert.equal(owner.code, 0); assert.equal(owner.deadlineExpired, false);
const input = await json(join(probe, 'input-settings.json'));
assert.equal(input.aerialEligibility, true); assert.equal(input.diagnosticOnly, true);
assert.notEqual(input.aerialRgbCost, true); assert.notEqual(input.aerialRgbHDRComparison, true);
const provenance = await json(join(probe, 'source-provenance.json'));
const producer = provenance.files.filter(row => row.relativePath === 'shaders/webgpu/ray-aerial-field.js');
assert.equal(producer.length, 1);
assert.equal(producer[0].sha256, '26a975ddbc8fad8ee5657f360a2b486be8c396500f3ebffab480c24e4893caa2', 'Original raw-depth RGB producer, not plane or other eligibility rules');
const final = await json(join(probe, 'final-progress.json'));
assert.deepEqual(final.errors, []); assert.deepEqual(final.diagnostics, []);
const retained = await json(join(probe, 'aerial-eligibility.json'));
assert.equal(retained.diagnosticOnly, true);
const names = ['view-ground', 'view-horizon', 'sun-10-horizon', 'sun-0-horizon', 'sun--5-horizon'];
assert.deepEqual(retained.states.map(state => state.name).sort(), [...names].sort());
const states = [];
for (const name of names) {
  const metadata = await json(join(probe, `eligibility-${name}.json`));
  assert.equal(metadata.name, name); assert.equal(metadata.width, 512); assert.equal(metadata.height, 320);
  const buffers = {};
  for (const kind of ['hit0', 'hit2', 'field']) {
    buffers[kind] = await readFile(join(probe, `eligibility-${name}-${kind}.bin`));
    assert.equal(createHash('sha256').update(buffers[kind]).digest('hex'), metadata.sha256[kind], `${name}/${kind}`);
  }
  const analysis = analyzeAerialEligibility({ metadata, ...buffers });
  const saved = await json(join(probe, `eligibility-${name}-analysis.json`));
  assert.equal(saved.relief.current, 'point-pair-v3-v4');
  assert.equal(saved.aerial.selection.active, true);
  for (const [key, value] of Object.entries(saved.analysis.counts)) assert.equal(analysis.counts[key], value, `${name}/${key}`);
  const potentialSupport = analyzeAerialPairSupport({ metadata, ...buffers });
  states.push({ name, sha256: metadata.sha256, ...analysis, potentialSupport });
}
console.log(JSON.stringify({ evidenceValid: true, diagnosticOnly: true, states,
  scope: 'Hash-verified pre-resolve resource classification only; no FPS or per-class timing claim' }, null, 2));
