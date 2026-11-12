import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { analyzeHdrPair } from '../engine/render/hdr-pair-error.mjs';

const names = ['ground', 'horizon', 'sky'];
export const AERIAL_HDR_STATES = Object.freeze([
  ...names.map(name => 'view-' + name),
  ...[10, 0, -5].flatMap(sun => names.map(name => `sun-${sun}-${name}`)),
]);
export async function verifyAerialRgbStates(report, read, { width = 512, height = 320 } = {}) {
  assert.equal(report.expectedStates, 12); assert.equal(report.states.length, 12);
  assert.deepEqual(report.states.map(state => state.name).sort(), [...AERIAL_HDR_STATES].sort());
  const states = [];
  for (const state of report.states) {
    assert.equal(state.width, width); assert.equal(state.height, height);
    const baseline = await read(`aerial-${state.name}-baseline.hdr.bin`);
    const candidate = await read(`aerial-${state.name}-candidate.hdr.bin`);
    assert.equal(baseline.byteLength, state.bytesPerRow * height);
    assert.equal(candidate.byteLength, state.bytesPerRow * height);
    const analysis = analyzeHdrPair({ width, height, bytesPerRow: state.bytesPerRow, baseline, candidate });
    assert.deepEqual(analysis, state.analysis, 'Stored analyzer output must reproduce exactly from raw pair');
    states.push({ name: state.name, analysis, baselineSha256: createHash('sha256').update(baseline).digest('hex'),
      candidateSha256: createHash('sha256').update(candidate).digest('hex') });
  }
  const hdrAccepted = states.every(state => state.analysis.status === 'PASS');
  assert.equal(report.passed, hdrAccepted);
  return { evidenceValid: true, hdrAccepted, states,
    scope: 'Independent raw stored-HDR replay; not final image, performance or default admission' };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const directory = resolve(process.argv[2]);
  const report = JSON.parse(await readFile(join(directory, 'aerial-rgb-hdr.json'), 'utf8'));
  const final = JSON.parse(await readFile(join(directory, 'final-progress.json'), 'utf8'));
  assert.deepEqual(final.errors, []); assert.deepEqual(final.diagnostics, []);
  const input = JSON.parse(await readFile(join(directory, 'input-settings.json'), 'utf8'));
  assert.equal(input.aerialRgbHDRComparison, true); assert.equal(input.diagnosticOnly, true);
  const result = await verifyAerialRgbStates(report, name => readFile(join(directory, name)));
  console.log(JSON.stringify(result, null, 2));
}
