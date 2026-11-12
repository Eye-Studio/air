import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { loadRocketEvidence } from '../tests/helpers/rocket-evidence-cas.mjs';
import { evaluateAerialRgbCost, compareAerialDisplayBytes } from './aerial-rgb-cost-evidence.mjs';
import { AERIAL_HDR_STATES } from './verify-aerial-rgb-rhi.mjs';

assert.equal(process.argv.length, 3, 'Supply one terminal cost-capture directory');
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
for (const row of sources.files)
  assert.equal(row.sha256, referenceFiles['runtime-source/' + row.relativePath]?.sha256, row.relativePath);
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
const accepted = result.accepted && images.every(image => image.accepted);
console.log(JSON.stringify({ evidenceValid: true, costAccepted: result.accepted,
  displayAccepted: images.every(image => image.accepted),
  accepted, result, images }, null, 2));
if (!accepted) process.exitCode = 1;
