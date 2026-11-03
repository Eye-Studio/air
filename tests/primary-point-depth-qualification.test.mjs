import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { reconstructPrimaryRay, qualifyPrimaryPointDepths } from '../tools/qualify-primary-point-depths.mjs';
import { readPrimarySourcePacket, inspectPrimaryRelief } from '../tools/primary-source-packet.mjs';

function mono() {
  const u = Array(124).fill(0);
  u[0] = 5; u[1] = 3; u[7] = 90;
  u.splice(4, 3, 10, -20, 30);
  u[74] = -1; u[76] = 1; u[81] = 1;
  return u;
}

function nearVector(actual, expected) {
  for (const [i, key] of ['x', 'y', 'z'].entries()) {
    assert.ok(Math.abs(actual[key] - expected[i]) < 1e-14, `${key}: ${actual[key]} versus ${expected[i]}`);
  }
}

test('independent mono basis gives pixel-center and analytic edge/corner rays', () => {
  const u = mono();
  assert.deepEqual(reconstructPrimaryRay(u, 2, 1), {
    origin: { x: 10, y: -20, z: 30 }, direction: { x: 0, y: 0, z: -1 },
  });
  // FOV 90 has unit tangent; the horizontal pixel span is height-normalized.
  for (const [x, y, expected] of [
    [0, 1, [-2 / Math.sqrt(13), 0, -3 / Math.sqrt(13)]],
    [4, 1, [2 / Math.sqrt(13), 0, -3 / Math.sqrt(13)]],
    [2, 0, [0, 1 / Math.sqrt(10), -3 / Math.sqrt(10)]],
    [2, 2, [0, -1 / Math.sqrt(10), -3 / Math.sqrt(10)]],
    [0, 0, [-2 / Math.sqrt(14), 1 / Math.sqrt(14), -3 / Math.sqrt(14)]],
    [4, 2, [2 / Math.sqrt(14), -1 / Math.sqrt(14), -3 / Math.sqrt(14)]],
  ]) {
    const ray = reconstructPrimaryRay(u, x, y);
    nearVector(ray.direction, expected);
    assert.ok(Math.abs(Math.hypot(...Object.values(ray.direction)) - 1) < 1e-14);
    nearVector(ray.origin, [10, -20, 30]);
  }
});

test('each non-unit camera axis is normalized independently', () => {
  const u = mono(); u[74] = -7; u[76] = 3; u[81] = 11;
  const before = u.slice();
  nearVector(reconstructPrimaryRay(u, 4, 0).direction,
    [2 / Math.sqrt(14), 1 / Math.sqrt(14), -3 / Math.sqrt(14)]);
  assert.deepEqual(u, before);
});

test('ray reconstruction rejects jitter, stereo, malformed coefficients and invalid pixels', () => {
  for (const word of [2, 107]) {
    const u = mono(); u[word] = 1;
    assert.throws(() => reconstructPrimaryRay(u, 2, 1), /unjittered mono/);
  }
  for (const [x, y] of [[-1, 0], [0, -1], [5, 0], [0, 3], [.5, 1], [2, .5],
    [NaN, 1], [2, Infinity], ['2', 1], [2, undefined]]) {
    assert.throws(() => reconstructPrimaryRay(mono(), x, y), /unjittered mono/);
  }
  for (const u of [null, mono().slice(1), [...mono(), 0], mono().map((v, i) => i === 7 ? NaN : v)]) {
    assert.throws(() => reconstructPrimaryRay(u, 2, 1), /unjittered mono/);
  }
  for (const start of [72, 76, 80]) {
    const u = mono(); u.fill(0, start, start + 3);
    assert.throws(() => reconstructPrimaryRay(u, 2, 1), /basis/);
  }
});

const packet = readPrimarySourcePacket(gunzipSync(await readFile(new URL(
  '../docs/evidence/primary-source-capture-2026-11-03/source-34.airprimary.gz', import.meta.url))));
const [seed, canonical] = await Promise.all(['on', 'off'].map(async mode => JSON.parse(await readFile(
  new URL(`../docs/evidence/primary-hit-grid-2026-11-03/${mode}-4000.json`, import.meta.url), 'utf8'))));

test('authentic archived capture yields 256 continuous-model-candidate hypotheses, NOT acceptance', () => {
  assert.equal(packet.sha256, 'd03818780664970a5e88509e80342cd77670fa1e288ad89ef9ee0ffb0ed30845');
  const report = qualifyPrimaryPointDepths(packet, seed, canonical);
  assert.equal(report.logicalSha256, '3a41738ea0dd6cb097287fdc27f6327c0bd254b33f74b0beea0cfe161a053dcb');
  assert.equal(report.sourceSha256, packet.sha256);
  assert.equal(report.sourceSerial, 34);
  assert.deepEqual(report.gridSerials, [seed.serial, canonical.serial]);
  assert.match(report.scope, /hypothesis only/);
  assert.match(report.scope, /not GPU ray\/root\/nearest\/global\/visual acceptance/);
  assert.match(report.sourceAssociation, /historical grid source payload identity not captured/);
  assert.equal(report.qualified, 256);
  assert.equal(report.witnesses.length, 256);
  assert.deepEqual(report.reasons, {});
  assert.ok(report.seedErrorMeters.maximumAbsolute > .75 && report.seedErrorMeters.maximumAbsolute < .80);
  assert.ok(report.canonicalErrorMeters.maximumAbsolute > .05 && report.canonicalErrorMeters.maximumAbsolute < .06);
  for (const [i, row] of report.witnesses.entries()) {
    assert.deepEqual([row.x, row.y], [seed.stats.bodyDetail.sampleGrid.samples[i].x,
      seed.stats.bodyDetail.sampleGrid.samples[i].y]);
    assert.ok(Number.isFinite(row.reference) && row.reference > 0);
    assert.equal(row.seedError, row.seed - row.reference);
    assert.equal(row.canonicalError, row.canonical - row.reference);
    assert.ok(Number.isFinite(row.residual));
  }
});

test('changed camera height cannot associate source and historical grids', () => {
  const a = structuredClone(seed), b = structuredClone(canonical);
  a.view.uniforms[59] += 1; b.view.uniforms[59] += 1;
  assert.throws(() => qualifyPrimaryPointDepths(packet, a, b), /ray coefficient mismatch: 59/);
});

test('changed source capability rejects even when both grids agree', () => {
  const a = structuredClone(seed), b = structuredClone(canonical);
  a.view.source = b.view.source = 'unsupported-source-capability';
  assert.throws(() => qualifyPrimaryPointDepths(packet, a, b), /capability mismatch/);
});

test('grid AA rejects even when both historical grids agree', () => {
  const a = structuredClone(seed), b = structuredClone(canonical);
  a.view.uniforms[2] = b.view.uniforms[2] = 1;
  assert.throws(() => qualifyPrimaryPointDepths(packet, a, b), /ray coefficient mismatch: 2/);
});

test('schema-valid composed v4 is explicitly unsupported, not mistaken for pure v3', () => {
  const { logical } = inspectPrimaryRelief(packet);
  const d = logical[15], c = logical.length;
  // Reuse only archived point data, appending a second valid descriptor/payload.
  const composed = new Float32Array(c + logical.length - d);
  composed.set(logical); composed.set(logical.subarray(d), c);
  composed[0] = 4; composed[d + 37] = c; composed[d + 38] = 2;
  composed[d + 39] = composed[d + 3]; composed[c + 2] = c + 40;
  const changed = { ...packet, resources: { ...packet.resources,
    relief: new Uint8Array(composed.buffer) } };
  assert.equal(inspectPrimaryRelief(changed).profile.version, 4);
  assert.throws(() => qualifyPrimaryPointDepths(changed, seed, canonical), /requires v3/);
});
