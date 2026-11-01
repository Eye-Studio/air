import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { encodeGlobalRelief, decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createFineRelief } from '../engine/terrain/fine-relief.mjs';
import { encodeReliefTile, TILE_SIZE } from '../engine/terrain/relief-tile.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief } from '../engine/terrain/point-relief.mjs';
import { findFirstFieldBracket } from '../engine/terrain/interval-root-reference.mjs';
import { unpackSolarWitness } from '../rhi/solar-witness-packet.mjs';
import { createWitnessComposedFieldReference } from '../tools/candidates/witness-composed-field-reference.mjs';
import { bracketAfterPositivePrefix, inspectSolarWitnessPointReference, inspectSolarWitnessPointReferenceFile } from '../tools/solar-witness-point-reference.mjs';

const captureURL = new URL('../docs/evidence/solar-pixel-witness-2026-11-01/capture.airsolar.gz', import.meta.url);
const captured = await unpackSolarWitness(new Uint8Array(gunzipSync(await readFile(captureURL))));
function inputs() {
  const all = new Float32Array(captured.sections.relief.slice().buffer), d = all[15];
  const packet = all.slice(0, d + 40 + all[d + 11] * all[d + 15]);
  const u = new Float32Array(captured.sections.uniform.slice().buffer);
  const record = new Float32Array(captured.sections['baseline-record'].slice().buffer);
  const position = Array.from(u.subarray(4, 7)), relative = position.map((v, i) => v - u[56 + i]);
  const up = relative.map(v => v / Math.hypot(...relative));
  return { packet, radius: u[89], camera: { position, up, height: u[59] },
    origin: position.map((v, i) => v + 2 * up[i]), direction: Array.from(record.subarray(56, 59)) };
}

test('composed intervals contain dense actual ray samples across point core, edge blend and parent', () => {
  const model = createWitnessComposedFieldReference(inputs());
  let tested = 0;
  for (const center of [1, 50, 999, 1700, 2999, 3500, 3950, 4100, 4500, 4718, 5228, 5260.35, 5350]) {
    for (const width of [.001, .1, 1, 10, 100]) {
      const interval = [Math.max(.01, center - width / 2), center + width / 2];
      const bound = model.enclose(interval);
      assert.ok(bound && bound.every(Number.isFinite));
      for (let k = 0; k <= 16; k++) {
        const t = interval[0] + (interval[1] - interval[0]) * k / 16, value = model.sample(t);
        assert.ok(value >= bound[0] && value <= bound[1], `${t}: ${value} outside ${bound}`); tested++;
      }
    }
  }
  assert.equal(tested, 1105);
  assert.equal(model.inspect(1000).pointWeight, 1);
  assert.ok(model.inspect(4000).pointWeight > 0 && model.inspect(4000).pointWeight < 1);
  assert.equal(model.inspect(5228).pointWeight, 0);
  assert.ok(model.inspect(5228).pointUV[1] < 0);
  assert.ok(model.sample(5228) > .04 && model.sample(5228) < .05);
  assert.ok(model.sample(5300) < 0);
});

test('independent concentric-sphere roots distinguish point core from outside-point parent height', () => {
  const radius = 6371000, coarse = decodeGlobalRelief(encodeGlobalRelief(16, 8, new Float32Array(128)));
  const tiles = Array.from({ length: 4 }, (_, i) => encodeReliefTile({ x: 35 + i % 2, y: 17 + Math.floor(i / 2),
    northPole: 0, southPole: 0, values: new Float32Array(TILE_SIZE ** 2).fill(90) }));
  const parent = createFineRelief(coarse, tiles, { x: 35, y: 17, radius });
  const field = createPointHeightField(new Uint8Array(new Float32Array(81).fill(100).buffer), {
    width: 9, height: 9, origin: [-.004, .004], step: [.001, -.001], grid: 'PixelIsPoint',
    dataType: 'float32-le', horizontalCrs: 4326, verticalCrs: 3855, units: 'metres',
  }, { blendCells: 2 });
  const packet = createPointRelief(parent, field, { radius }).gpuPacket(radius,
    { bodyCenter: [0, 0, 0], renderOrigin: [0, 0, radius + 110] });
  for (const [x, expectedHeight] of [[0, 100], [500, 90]]) {
    const model = createWitnessComposedFieldReference({ packet, radius, origin: [x, 0, 0], direction: [0, 0, -1],
      camera: { position: [0, 0, 0], up: [0, 0, 1], height: 110 } });
    const expected = radius + 110 - Math.sqrt((radius + expectedHeight) ** 2 - x * x);
    const traversal = findFirstFieldBracket({ sample: model.sample, enclose: model.enclose, tRange: [.01, 30], tolerance: .001 });
    const result = bracketAfterPositivePrefix(model, traversal, { tMax: 30, tolerance: .001 });
    assert.ok(['first-bracket', 'first-crossing-enclosure'].includes(result.status));
    assert.ok(result.interval[0] <= expected && result.interval[1] >= expected);
    assert.ok(result.interval[1] - result.interval[0] < .001001);
    assert.equal(model.inspect(expected).height, expectedHeight);
    assert.equal(model.inspect(expected).pointWeight, x === 0 ? 1 : 0);
  }
});

test('owner snapshots all inputs and fails closed outside fine-weight1 domain or source-cell budget', () => {
  const input = inputs(), model = createWitnessComposedFieldReference(input), before = model.inspect(4000);
  input.packet.fill(0); input.origin.fill(10000); input.direction.fill(0);
  input.camera.position.fill(0); input.camera.up.fill(0); input.camera.height = 0;
  assert.deepEqual(model.inspect(4000), before);
  const budget = createWitnessComposedFieldReference({ ...inputs(), maxSourceCells: 1 });
  assert.equal(budget.enclose([0, 5400]), null);
  assert.equal(budget.counters().sourceBudgetExhausted, true);
  assert.equal(budget.enclose([5228, 5229]), null);
  assert.equal(createWitnessComposedFieldReference(inputs()).enclose([0, 2e6]), null);
  for (const patch of [{ packet: new Float32Array(65) }, { radius: 0 }, { maxSourceCells: 0 },
    { direction: [0, 0, 0] }, { origin: [0, NaN, 0] }]) assert.throws(() => createWitnessComposedFieldReference({ ...inputs(), ...patch }));
});

test('widening a suffix never retires it or skips an earlier unknown/budget/tangent domain', () => {
  const pending = { status: 'unresolved', reason: 'no-strict-sign-bracket', prefixEnd: .99,
    interval: [.99, 1], visitedIntervals: 4, positiveIntervals: 2 };
  const field = { sample: t => 1.001 - t, enclose: ([lo, hi]) => [1.001 - hi, 1.001 - lo] };
  const result = bracketAfterPositivePrefix(field, pending, { tMax: 2, tolerance: .02 });
  assert.equal(result.status, 'first-crossing-enclosure'); assert.equal(result.prefixEnd, .99);
  assert.ok(result.interval[0] < 1.001 && result.interval[1] > 1.001);
  for (const reason of ['unknown-enclosure', 'interval-budget', 'start-inside']) {
    const rejected = { ...pending, reason };
    assert.equal(bracketAfterPositivePrefix({ sample() { assert.fail(); }, enclose() { assert.fail(); } }, rejected, { tMax: 2, tolerance: .02 }), rejected);
  }
  assert.equal(bracketAfterPositivePrefix({ ...field, enclose: () => null }, pending, { tMax: 2, tolerance: .02 }), pending);
  assert.equal(bracketAfterPositivePrefix({ sample: t => (t - 1) ** 2, enclose: () => [0, 4] }, pending, { tMax: 2, tolerance: .02 }), pending);
  assert.throws(() => bracketAfterPositivePrefix({ ...field, enclose: () => [0, 1] }, pending, { tMax: 2, tolerance: .02 }), /contradiction/);
  assert.throws(() => bracketAfterPositivePrefix({ ...field, enclose: () => [] }, pending, { tMax: 2, tolerance: .02 }), /contradiction/);
  const wider = bracketAfterPositivePrefix({ sample: t => 1.5 - t, enclose: ([lo, hi]) => [1.5 - hi, 1.5 - lo] }, pending,
    { tMax: 2, tolerance: .02 });
  assert.equal(wider.status, 'first-crossing-enclosure'); assert.equal(wider.prefixEnd, .99);
  assert.equal(wider.withinRequestedTolerance, false); assert.ok(wider.width > .02);
});

test('authenticated failing pixel has a first crossing after proven positive prefix in both CPU origin reconstructions', async () => {
  const report = await inspectSolarWitnessPointReferenceFile(fileURLToPath(captureURL));
  assert.equal(report.captureSha256, '860b304c4b7cbe91f35326d9c7383e06fd42a0e094e2a9421b231f2418ca56d6');
  assert.equal(report.point.logicalSha256, '43e4817471b409aed519ca0523c38bb5e46a099668a10fcff4a54b3bd6285c64');
  assert.ok(report.point.storageFloats > report.point.logicalFloats);
  assert.equal(report.pixel.x, 346); assert.equal(report.pixel.y, 202); assert.equal(report.runtimeAdmission, false);
  const narrow = JSON.parse(await readFile(new URL('../docs/evidence/solar-pixel-witness-2026-11-01/parent-narrow-report.json', import.meta.url), 'utf8'));
  const receipt = JSON.parse(await readFile(new URL('../docs/evidence/solar-pixel-witness-2026-11-01/parent-narrow-receipt.json', import.meta.url), 'utf8'));
  assert.equal(receipt.captureSHA256, report.captureSha256);
  for (const key of ['uniform', 'relief', 'directions']) assert.equal(receipt.inputSHA256[key], report.inputSha256[key]);
  assert.equal(narrow.status, 'PASS'); assert.deepEqual(narrow.errors, []); assert.equal(narrow.completionRecords, 1);
  assert.equal(narrow.words[7], 1150959616);
  const returnedDistance = new Float32Array(new Uint32Array([narrow.words[4]]).buffer)[0];
  assert.equal(returnedDistance, 5228.134765625);
  for (const result of Object.values(report.results)) {
    assert.equal(result.crossing.status, 'first-crossing-enclosure');
    assert.ok(result.crossing.interval[0] > 5260 && result.crossing.interval[1] < 5261);
    assert.ok(result.crossing.width < .010001);
    assert.equal(result.crossing.withinRequestedTolerance, true);
    assert.ok(result.crossing.bracketFields[0] > 0 && result.crossing.bracketFields[1] < 0);
    assert.ok(result.traversal.prefixEnd > 5228);
    const returnedField = result.probes.find(p => p.t === returnedDistance).field;
    assert.ok(returnedField > 0 && returnedField < .05, 'narrow return is in the original field tolerance band, not the refined zero');
    assert.equal(result.counters.sourceBudgetExhausted, false);
    assert.match(result.domain, /not GPU-f32/);
  }
  await assert.rejects(inspectSolarWitnessPointReference(captured, { tRange: [5, 4] }), /options/);
  await assert.rejects(inspectSolarWitnessPointReference(captured, { probes: [NaN] }), /options/);
});
