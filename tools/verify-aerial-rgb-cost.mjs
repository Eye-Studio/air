import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { loadRocketEvidence } from '../tests/helpers/rocket-evidence-cas.mjs';
import { evaluateAerialRgbCost, compareAerialDisplayBytes } from './aerial-rgb-cost-evidence.mjs';
import { AERIAL_HDR_STATES, verifyAerialRgbStates } from './verify-aerial-rgb-rhi.mjs';

const planeSupport = process.argv[3] === '--plane-support';
const horizontalPairs = process.argv[3] === '--horizontal-pairs';
const changedTransfer = planeSupport || horizontalPairs;
const mixedQuarter = changedTransfer || process.argv[3] === '--mixed-quarter';
assert.equal(process.argv.length, mixedQuarter ? 4 : 3, 'Supply one terminal cost-capture directory and a recognized candidate mode');
const root = resolve(process.argv[2]), json = async name => JSON.parse(await readFile(join(root, name), 'utf8'));
const owner = await json('owner.json');
assert.equal(owner.passed, true); assert.equal(owner.code, 0); assert.equal(owner.deadlineExpired, false);
const input = await json('probe/input-settings.json');
assert.equal(input.aerialRgbCost, true); assert.notEqual(input.aerialRgbHDRComparison, true);
assert.equal(input.aerialHdrEvidenceSha256, '42e96b9b7ebd923b0627b9dd8da88488234f1a002372564fd048a3cbdc9065f1');
const hdr = loadRocketEvidence(new URL('../docs/evidence/aerial-rgb-full-rhi-20261112/', import.meta.url), []);
assert.equal(hdr.manifest.sha256, input.aerialHdrEvidenceSha256); assert.equal(hdr.manifest.hdrAccepted, true);
const referenceFiles = hdr.archive.cases.rhi.files;
const referenceJson = name => JSON.parse(hdr.blob(referenceFiles['probe/' + name]).toString('utf8'));
assert.deepEqual(input.frame, referenceJson('input-settings.json').frame, 'Same frozen frame settings as HDR gate');
const sources = await json('probe/source-provenance.json');
const paths = sources.files.map(row => row.relativePath);
assert.equal(new Set(paths).size, paths.length, 'No duplicate source paths');
assert.deepEqual([...paths].sort(), referenceJson('source-provenance.json').files.map(row => row.relativePath).sort(), 'Complete original source set required');
for (const row of sources.files) {
  const reference = referenceFiles['runtime-source/' + row.relativePath];
  let expected = reference?.sha256;
  if (mixedQuarter && row.relativePath === 'engine/render/aerial-field-policy.mjs') {
    const source = hdr.blob(reference).toString('utf8');
    assert.equal(source.split('bodyCoverage >= 0.5;').length, 2);
    expected = createHash('sha256').update(source.replace('bodyCoverage >= 0.5;', 'bodyCoverage >= 0.25;')).digest('hex');
  }
  if (planeSupport && row.relativePath === 'shaders/webgpu/ray-aerial-field.js')
    expected = '8fdb15eedf26801b30bf11b0b956ead186ccdaf886c51ea20f172d0e2b2a26f5';
  if (horizontalPairs && row.relativePath === 'shaders/webgpu/ray-aerial-field.js')
    expected = '7f626037aa3434e7c47c0aca341efff1d974af8520928f4a6ad9fa3bc4c1828e';
  if (horizontalPairs && row.relativePath === 'rhi/webgpu-aerial-field.js')
    expected = '3d307578ae5b656097824b87249a1683d5f8282694181b41fc78c0245970b67b';
  assert.equal(row.sha256, expected, row.relativePath);
}
const final = await json('probe/final-progress.json');
assert.deepEqual(final.errors, []); assert.deepEqual(final.diagnostics, []);
const assetKeys = assets => assets.map(asset => JSON.stringify(asset)).sort();
assert.deepEqual(assetKeys(final.assets), assetKeys(referenceJson('final-progress.json').assets), 'Same asset bytes/inputs as HDR gate');
const result = evaluateAerialRgbCost(await json('probe/aerial-rgb-cost.json'));
const images = [];
for (const name of AERIAL_HDR_STATES) {
  const canonical = await readFile(join(root, 'probe', `aerial-cost-image-0-${name}.rgba`));
  const candidate = await readFile(join(root, 'probe', `aerial-cost-image-1-${name}.rgba`));
  images.push({ name, ...compareAerialDisplayBytes(canonical, candidate) });
}
const mixedBenefit = !mixedQuarter || result.states.filter(state => state.name.endsWith('horizon')).every(state =>
  state.active && state.comparable && state.candidate.medianMs <= state.canonical.medianMs * .95
  && state.paired.every(pair => pair.gpuMedianRatio < 1));
let newHdr = null;
if (changedTransfer) {
  assert.equal(input.aerialPostCostHDR, true, 'Changed WGSL requires new HDR evidence');
  newHdr = await verifyAerialRgbStates(await json('probe/aerial-rgb-hdr.json'), name => readFile(join(root, 'probe', name)));
}
const accepted = result.accepted && mixedBenefit && images.every(image => image.accepted) && (!changedTransfer || newHdr.hdrAccepted);
console.log(JSON.stringify({ evidenceValid: true, costAccepted: result.accepted,
  displayAccepted: images.every(image => image.accepted),
  mixedQuarter, mixedBenefit, planeSupport, horizontalPairs, newHdr, accepted, result, images }, null, 2));
if (!accepted) process.exitCode = 1;
