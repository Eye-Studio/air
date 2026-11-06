import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { prepareCapturedHeightHierarchies } from '../tools/captured-height-hierarchies.mjs';
import { boundReliefGeographyF32 } from '../tools/relief-geography-envelope.mjs';
import { boundReliefParentSampleF32 } from '../tools/relief-parent-sample-envelope.mjs';

const load = (name, max) => gunzipSync(readFileSync(new URL('../docs/evidence/' + name, import.meta.url)), { maxOutputLength: max });
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const raw = load('relief-geographic-support-20261107/report.json.gz', 20 * 1024 * 1024), report = JSON.parse(raw);
const sourcePins = {
  'relief-geographic-ops.mjs': 'e189c440d954c2fb8db2aa6f4d569f61fd9d45161d6c0f5e9a2597a39a644d3c',
  'relief-geography-envelope.mjs': '59338ecfc779918f37d3a111beb195224c84393b19f1328423211eacb4dcf104',
  'relief-parent-sample-envelope.mjs': '9bc33a3bccfce7f6e600dc4f71a0eb6d6413a3095553b91403bfaff25d2f1490',
};
function verify(r) {
  assert.equal(r.version, 3); assert.deepEqual(r.sourcePins, sourcePins);
  for (const flag of ['canRejectRay', 'fieldCertificate', 'portableWgslCertificate', 'performanceAccepted']) assert.equal(r[flag], false);
  for (const [kind, total, supported] of [['points', 5334, 5334], ['segments', 1136, 1128]]) {
    const group = r[kind]; assert.equal(group.total, total); assert.equal(group.bounds.length, total);
    let admitted = 0, latWidth = 0, lonWidth = 0, heightWidth = 0;
    const reasons = {};
    for (const row of group.bounds) {
      if (row.reason) { reasons[row.reason] = (reasons[row.reason] ?? 0) + 1; continue; }
      admitted++; assert.equal(row.geography.operationTreeSupported, true); assert.equal(row.parent.operationTreeSupported, true);
      for (const object of [row.geography, row.parent]) {
        assert.equal(object.canRejectRay, false); assert.equal(object.mappingCertificate, false); assert.equal(object.fieldCertificate, false);
      }
      for (const pair of [row.geography.latitude, row.geography.longitude, row.parent.height]) {
        assert.ok(pair.length === 2 && pair.every(v => Number.isFinite(v) && Math.fround(v) === v) && pair[0] <= pair[1]);
      }
      latWidth = Math.max(latWidth, row.geography.latitude[1] - row.geography.latitude[0]);
      lonWidth = Math.max(lonWidth, row.geography.longitude[1] - row.geography.longitude[0]);
      heightWidth = Math.max(heightWidth, row.parent.height[1] - row.parent.height[0]);
    }
    assert.equal(admitted, supported); assert.equal(group.supported, supported); assert.equal(group.unresolved, total - supported);
    assert.deepEqual(group.reasons, reasons); assert.equal(group.maximumLatitudeWidth, latWidth);
    assert.equal(group.maximumLongitudeWidth, lonWidth); assert.equal(group.maximumHeightWidth, heightWidth);
  }
}

test('retained geographic support pins bytes, arithmetic sources and full original scope flags', () => {
  assert.equal(raw.length, 18976493); assert.equal(sha(raw), 'b7012ddba54b6737b1aa439d5539bc59dcbff6f4a97fc862f798447798432197');
  verify(report);
  for (const [name, pin] of Object.entries(sourcePins)) assert.equal(sha(readFileSync(new URL('../tools/' + name, import.meta.url), 'utf8').replaceAll('\r\n', '\n')), pin);
});

test('selected source-derived replay includes every unresolved segment; no new GPU execution', () => {
  const positionBytes = load('relief-position-envelope-20261107/report.json.gz', 3 * 1024 * 1024);
  const field = load('relief-texture-20261106/textureProbe.bin.gz', 21 * 1024 * 1024);
  const uniform = load('relief-query-counters-20261106/scene-uniform.bin.gz', 1024);
  for (const [path, data] of Object.entries({ 'relief-position-envelope-20261107/report.json.gz': positionBytes,
    'relief-texture-20261106/textureProbe.bin.gz': field, 'relief-query-counters-20261106/scene-uniform.bin.gz': uniform })) {
    assert.equal(sha(data), report.pins[path]);
  }
  const positions = JSON.parse(positionBytes), logical = new Float32Array(field.length / 4);
  for (let i = 0; i < logical.length; i++) logical[i] = field.readFloatLE(i * 4);
  const snapshot = prepareCapturedHeightHierarchies(logical);
  assert.equal(snapshot.logicalSha256, report.logicalSha256);
  const v = index => [0, 1, 2, 3].map(lane => uniform.readFloatLE(index * 16 + lane * 4));
  assert.deepEqual(report.frame, { radius: v(22)[1], cameraHeight: v(14)[3], cameraPosition: v(1).slice(0, 3), bodyCenter: v(14).slice(0, 3) });
  for (const [kind, input] of [['points', positions.boxes], ['segments', positions.segments]]) {
    report[kind].bounds.forEach((row, index) => {
      if (index % 211 && !row.reason && index !== input.length - 1) return;
      const p = input[index], geography = boundReliefGeographyF32(report.frame, p.positionBox ?? { minimum: p.minimum, maximum: p.maximum });
      assert.deepEqual(geography, row.geography);
      assert.deepEqual(geography.operationTreeSupported ? boundReliefParentSampleF32(snapshot, geography) : null, row.parent);
    });
  }
});

test('dropped unresolved rows, forged supported counts and clearance claims cannot pass schema checks', () => {
  for (const edit of [r => r.segments.bounds.pop(), r => { r.segments.supported++; },
    r => { r.canRejectRay = true; }, r => { r.points.bounds[0].parent.fieldCertificate = true; },
    r => { r.sourcePins['relief-geographic-ops.mjs'] = '0'.repeat(64); }]) {
    const mutant = structuredClone(report); edit(mutant); assert.throws(() => verify(mutant));
  }
});
