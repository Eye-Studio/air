import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { boundReliefPointCoordinateF32 } from '../tools/relief-point-coordinate-envelope.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const load = (name, max) => gunzipSync(readFileSync(new URL(`../docs/evidence/${name}`, import.meta.url)), { maxOutputLength: max });
const raw = load('relief-point-coordinate-envelope-20261107/report.json.gz', 3 * 1024 * 1024);
const report = JSON.parse(raw);
const sourcePins = {
  'relief-f32-ops.mjs': '7ecb019ed540c3c32aac4508c64c582259f1514aede8c975fdd6c894858556e0',
  'relief-atan2-envelope.mjs': 'f37867220a483cc8dd101776c15454fd802650984c2a21c4e17407756983ab59',
  'relief-point-coordinate-envelope.mjs': 'aaa9a809bd6912a2fe1a87be325da6438f3bafcd83139ac373206092ca52bbe2',
};

test('retained projection envelope input and implementation pins are explicit', () => {
  assert.equal(sha(raw), '31196b0d6e5b32927337dbd47a6f3b897b53355135b108d10f34cb71b54fb470');
  assert.equal(raw.length, 2579636);
  assert.deepEqual(report.sourcePins, sourcePins);
  for (const [name, pin] of Object.entries(sourcePins)) {
    assert.equal(sha(readFileSync(new URL('../tools/' + name, import.meta.url), 'utf8').replaceAll('\r\n', '\n')), pin);
  }
  assert.equal(report.version, 3); assert.deepEqual(report.sources.map(s => s.role), ['actor']);
  assert.equal(report.sources[0].frameSha256, '2bdcf6911a87caddd9a6218b1f9d9e2c7cc0f258d86c9599e0171fbb5674cf22');
  for (const flag of ['canRejectRay', 'mappingCertificate', 'fieldCertificate', 'portableWgslCertificate', 'performanceAccepted']) {
    assert.equal(report[flag], false);
  }
});

test('all retained rows account for support, uncertainty and wide ranges without dropping leaves', () => {
  const source = report.sources[0];
  for (const [name, total, supported, width] of [['points', 5334, 5334, 6.306640625], ['segments', 1136, 1121, 4814.5341796875]]) {
    const group = source[name];
    assert.equal(group.total, total); assert.equal(group.bounds.length, total);
    assert.equal(group.supported, supported); assert.equal(group.unresolved, total - supported);
    let actualSupported = 0, actualWidth = 0;
    const reasons = {};
    for (const row of group.bounds) {
      if (!row.coordinate) {
        assert.equal(typeof row.reason, 'string'); reasons[row.reason] = (reasons[row.reason] ?? 0) + 1; continue;
      }
      actualSupported++; assert.equal(row.reason, null);
      for (const range of Object.values(row.coordinate)) {
        assert.equal(range.length, 2); assert.ok(range.every(v => Number.isFinite(v) && Math.fround(v) === v));
        assert.ok(range[0] <= range[1]); actualWidth = Math.max(actualWidth, range[1] - range[0]);
      }
    }
    assert.equal(actualSupported, supported); assert.deepEqual(group.reasons, reasons);
    assert.equal(actualWidth, width); assert.equal(group.maximumWidthCells, width);
  }
});

test('selected source-derived replay agrees with retained bounds, including every unsupported segment', () => {
  const positionsRaw = load('relief-position-envelope-20261107/report.json.gz', 3 * 1024 * 1024);
  const field = load('relief-texture-20261106/textureProbe.bin.gz', 21 * 1024 * 1024);
  assert.equal(sha(positionsRaw), report.pins['relief-position-envelope-20261107/report.json.gz']);
  assert.equal(sha(field), report.pins['relief-texture-20261106/textureProbe.bin.gz']);
  const positions = JSON.parse(positionsRaw);
  const frame = Object.freeze(Array.from({ length: 32 }, (_, i) => field.readFloatLE((2695224 + i) * 4)));
  for (const [name, input] of [['points', positions.boxes], ['segments', positions.segments]]) {
    const rows = report.sources[0][name].bounds;
    for (let i = 0; i < rows.length; i++) {
      if (i % 197 !== 0 && rows[i].coordinate !== null && i !== rows.length - 1) continue;
      const row = input[i], result = boundReliefPointCoordinateF32(frame,
        row.positionBox ?? { minimum: row.minimum, maximum: row.maximum });
      assert.deepEqual(result.coordinate, rows[i].coordinate); assert.equal(result.reason, rows[i].reason);
      assert.equal(result.canRejectRay, false);
    }
  }
});
