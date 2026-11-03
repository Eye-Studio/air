import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { analyzePrimaryGeographicReference, parseReferenceArgs } from '../tools/analyze-primary-geographic-reference.mjs';

function fixture() {
  const sourceBytes = new Uint8Array(513 * 513 * 4), view = new DataView(sourceBytes.buffer);
  for (let i = 0; i < 513 * 513; i++) view.setFloat32(i * 4, 20, true);
  const metadata = { width: 513, height: 513, grid: 'PixelIsPoint', dataType: 'float32-le',
    horizontalCrs: 4326, verticalCrs: 3855, units: 'metres',
    origin: [-256 / 3600, 256 / 3600], step: [1 / 3600, -1 / 3600],
    sha256: createHash('sha256').update(sourceBytes).digest('hex') };
  const u = Array(124).fill(0);
  u[0] = u[1] = 1; u[7] = 70; u[59] = 1000; u[89] = 6371000;
  u[74] = -1; u[76] = 1; u[81] = 1; u[119] = -1;
  const record = { metadata: { uniforms: u, seed: { enabled: true } }, canonicalUnknownPixels: 1,
    metrics: { width: 1, height: 1, seedPositivePixels: 1, hitMissMismatches: 0,
      worstDepthPixel: { x: 0, y: 0, candidate: 980.001, canonical: 979.95 } } };
  return { sourceBytes, metadata, captures: [{ name: 'synthetic', record }], latitude: 0, longitude: 0 };
}

test('independent radial flat-source reference separates geometric error from baseline disagreement', () => {
  const input = fixture(), result = analyzePrimaryGeographicReference(input), r = result.reports[0];
  assert.ok(Math.abs(r.reference.root - 980) < 1e-7);
  assert.ok(Math.abs(r.accelerated.errorMetres - .001) < 1e-7);
  assert.ok(Math.abs(r.canonical.errorMetres + .05) < 1e-7);
  assert.ok(Math.abs(r.canonical.fieldResidualMetres - .05) < 1e-7);
  assert.match(result.scope, /NOT exact GPU/);
  assert.match(result.source.bindingLimit, /not read back/);
});

test('source integrity and GPU input witnesses are mandatory', () => {
  const corrupt = fixture(); corrupt.sourceBytes[0] ^= 1;
  assert.throws(() => analyzePrimaryGeographicReference(corrupt), /SHA-256/);
  for (const mutate of [
    record => { record.metadata.seed.enabled = false; },
    record => { record.canonicalUnknownPixels = 0; },
    record => { record.metrics.seedPositivePixels = 0; },
    record => { record.metrics.hitMissMismatches = 1; },
    record => { record.metadata.uniforms[107] = 8; },
    record => { record.metadata.uniforms[119] = 0; },
    record => { record.metrics.worstDepthPixel.x = 1; },
  ]) {
    const input = fixture(); mutate(input.captures[0].record);
    assert.throws(() => analyzePrimaryGeographicReference(input), /witnesses/);
  }
});

test('CLI inputs are explicit and duplicate/unknown/incomplete arguments fail closed', () => {
  assert.deepEqual(parseReferenceArgs(['--capture', 'a.json', '--source-receipt', 'b.json', '--latitude', '0', '--longitude', '.05']),
    { captures: ['a.json'], receipt: 'b.json', latitude: '0', longitude: '.05' });
  for (const args of [[], ['--wat', 'a'], ['--capture'], ['--latitude', '0', '--latitude', '1'],
    ['--source-receipt', 'x.bin', '--capture', 'x.json', '--latitude', '0', '--longitude', '0'],
    ['--source-receipt', 'x.json', '--latitude', '0', '--longitude', '0', ...Array.from({length: 17}, () => ['--capture', 'x.json']).flat()]])
    assert.throws(() => parseReferenceArgs(args));
});
