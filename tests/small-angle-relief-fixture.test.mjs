import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { buildSmallAngleReliefFixture } from '../tools/small-angle-relief-fixture.mjs';
import { buildResumableReliefFixture } from '../tools/resumable-relief-fixture.mjs';
const fixture = await buildSmallAngleReliefFixture({ timing: true });
test('projection probe uses original scalar baseline, untouched packets and an explicit omission control', async () => {
  const original = await buildResumableReliefFixture();
  assert.equal(fixture.sources[0], original.sources[0]);
  assert.deepEqual(fixture.scenarios, original.scenarios);
  assert.deepEqual(fixture.cases, original.cases);
  assert.deepEqual(fixture.dispatchDivisors, [32, 32]);
  assert.equal(fixture.timing, true); assert.equal(fixture.timeDespiteBitDifferences, true);
  assert.match(fixture.sources[1], /pointProjectionAtan2/);
  assert.doesNotMatch(fixture.sources[1], /struct GlobalReliefCursor/);
  assert.match(fixture.sources[1], /if\(cases\[id.x\]\.origin.w!=0.0\)/);
  assert.match(fixture.scope, /numeric bit differences remain FAIL/);
});
const validator = process.env.AIR_WGSL_VALIDATOR;
test('both actual projection fixture modules pass Naga', {
  skip: !validator || !existsSync(validator) ? 'AIR_WGSL_VALIDATOR unavailable' : false,
}, () => {
  for (const source of fixture.sources) {
    const result = spawnSync(validator, [], { input: source, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(result.error); assert.equal(result.status, 0, result.stdout + result.stderr);
  }
});

test('local real window requires an explicit verified source root', async () => {
  await assert.rejects(buildSmallAngleReliefFixture({ localRealWindow: true }), /requires realAssetRoot/);
  await assert.rejects(buildSmallAngleReliefFixture({ localRealWindow: 'true' }), /requires realAssetRoot/);
});

const assetUrl = new URL('../assets/world/terrain/copernicus-dem-30m/windows/Copernicus_DSM_COG_10_N55_00_E037_00_DEM/', import.meta.url);
test('local probe preserves shader sources and five packets while resampling verified DSM into a bounded 4m grid', {
  skip: !existsSync(new URL('1232-644-513.bin', assetUrl)) ? 'Verified real DSM unavailable' : false,
}, async () => {
  const realAssetRoot = fileURLToPath(assetUrl);
  const wide = await buildSmallAngleReliefFixture({ realAssetRoot, timing: true });
  const saved = wide.scenarios.map(s => s.packet.slice());
  const local = await buildSmallAngleReliefFixture({ realAssetRoot, timing: true, localRealWindow: true });
  assert.deepEqual(local.sources, wide.sources);
  assert.deepEqual(local.scenarios.slice(0, 5), wide.scenarios.slice(0, 5));
  assert.deepEqual(wide.scenarios.map(s => s.packet), saved);
  assert.equal(local.scenarios.length, 6); assert.equal(local.scenarios[5].shape, 'local-v3');
  assert.equal(local.cases.length, 1440); assert.equal(local.labels.length, 1440);
  assert.equal(new Set(local.cases.map(row => JSON.stringify(row))).size, 288);
  for (let repeat = 1; repeat < 5; repeat++) {
    assert.deepEqual(local.cases.slice(repeat * 288, (repeat + 1) * 288), local.cases.slice(0, 288));
    assert.deepEqual(local.labels.slice(repeat * 288, (repeat + 1) * 288), local.labels.slice(0, 288));
  }
  assert.ok(local.cases.every(row => row.length === 8 && row.every(Number.isFinite)));
  assert.deepEqual([...new Set(local.cases.map(row => row[3]))], [1, 7, 32, 128]);
  assert.deepEqual(local.dispatchDivisors, [32, 32]);
  assert.equal(local.timing, true); assert.equal(local.timeDespiteBitDifferences, true);
  const scenario = local.scenarios[5], packet = scenario.packet, d = packet[15], info = scenario.source;
  assert.equal(packet[0], 3); assert.equal(packet[d + 11], 257); assert.equal(packet[d + 15], 257);
  assert.equal(packet[d + 19], 16); assert.equal(packet.length, d + 40 + 257 * 257);
  assert.ok(packet.every(Number.isFinite));
  assert.equal(info.spacingMetres, 4); assert.equal(info.halfExtentMetres, 512); assert.equal(info.blendCells, 16);
  assert.equal(info.uniqueInputRows, 288); assert.equal(info.repeats, 5);
  assert.match(info.recipe, /OVERSAMPLED 30m-source 4m grid, not native 4m geodata/);
  assert.match(local.scope, /bounded local-domain/); assert.match(local.scope, /no slope\/root\/quality admission/);
  const metadata = JSON.parse(readFileSync(new URL('1232-644-513.json', assetUrl), 'utf8'));
  const raw = readFileSync(new URL('1232-644-513.bin', assetUrl));
  assert.equal(createHash('sha256').update(raw).digest('hex'), info.sha256);
  assert.equal(info.sha256, metadata.sha256);
  const original = createPointHeightField(raw, metadata, { blendCells: 32 });
  assert.deepEqual(info.center, original.center);
  assert.equal(info.sourceWidth, original.width); assert.equal(info.sourceHeight, original.height);
  const R = 6371000, rad = Math.PI / 180;
  assert.equal(info.stepDegrees[0], 4 / (R * Math.cos(original.center[1] * rad)) / rad);
  assert.equal(info.stepDegrees[1], -4 / R / rad);
  for (let y = 0; y < 257; y++) for (let x = 0; x < 257; x++) {
    const sampled = original.sample(info.center[1] + (y - 128) * info.stepDegrees[1],
      info.center[0] + (x - 128) * info.stepDegrees[0]);
    assert.equal(sampled.weight, 1);
    assert.equal(packet[d + 40 + y * 257 + x], Math.fround(sampled.height));
  }
  // The unchanged shader eye is still 55.8/37.5 at R+5000, not the DSM center.
  const eye = [(R + 5000) * Math.cos(55.8 * rad) * Math.sin(37.5 * rad),
    (R + 5000) * Math.sin(55.8 * rad), (R + 5000) * Math.cos(55.8 * rad) * Math.cos(37.5 * rad)];
  const up = [Math.cos(info.center[1] * rad) * Math.sin(info.center[0] * rad),
    Math.sin(info.center[1] * rad), Math.cos(info.center[1] * rad) * Math.cos(info.center[0] * rad)];
  up.forEach((value, i) => assert.equal(packet[d + 4 + i], Math.fround(R * value - eye[i])));
});
