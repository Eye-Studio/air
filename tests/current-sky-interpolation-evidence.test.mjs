import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { buildCurrentSkyInterpolationFixture, summarizeCurrentSkyInterpolation,
  unpackCurrentSkyRadiance, CURRENT_SKY_LIMITS } from '../tools/helpers/current-sky-interpolation-fixture.mjs';

const root = new URL('../docs/evidence/current-sky-interpolation-20261109/', import.meta.url);
const read = name => readFile(new URL(name, root));
const report = JSON.parse(await read('report.json')), metadata = JSON.parse(await read('fixture.json'));

test('sky interpolation archive authenticates actual current-world inputs and process completion', async () => {
  for (const [name, pin] of Object.entries(report.pins)) {
    const bytes = await read(name);
    assert.equal(bytes.length, pin.bytes, name);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), pin.sha256, name);
  }
  const receipt = JSON.parse(await read('process.json'));
  assert.equal(receipt.exitCode, 0); assert.ok(receipt.wallSeconds < receipt.wallLimitSeconds);
  assert.deepEqual(report.errors, []); assert.equal(report.executionPassed, true);
  assert.equal(report.qualificationPassed, true); assert.deepEqual(metadata.limits, CURRENT_SKY_LIMITS);
});

test('raw reference and lookup radiance reproduce all 18 daylight sampled gates', async () => {
  const raw = unpackCurrentSkyRadiance(await read('paired-radiance.bin'));
  const summary = summarizeCurrentSkyInterpolation(metadata, raw.exact, raw.lookup);
  assert.deepEqual(summary.cases, report.cases);
  assert.equal(summary.qualificationPassed, true);
  assert.equal(summary.cases.length, 18);
  for (const sun of summary.cases) for (const receiver of sun.receivers) {
    assert.equal(receiver.passed, true);
    if (receiver.name !== 'anchor') {
      assert.equal(receiver.cosineCount, 256); assert.equal(receiver.exactFallbackCount, 0);
      assert.ok(receiver.energy > .1 && receiver.roomEnergy > .003);
    }
  }
  for (let i = 0; i < raw.exact.length; i += 4) if (raw.lookup[i + 3] === 2) {
    assert.deepEqual(raw.lookup.slice(i, i + 3), raw.exact.slice(i, i + 3));
  }
  const table = await read('tables.bin'); assert.equal(table.length, 18 * 2048 * 16);
  for (let i = 0; i < table.length; i += 4) {
    assert.ok(Number.isFinite(table.readFloatLE(i)));
    if (i % 16 === 12) assert.equal(table.readFloatLE(i), 1);
  }
  assert.ok(report.compiles.some(c => c.id === 'firstRoot' && c.cacheHit));
});

test('actual completed black GPU output is rejected without confusing it with unwritten poison', async () => {
  const raw = unpackCurrentSkyRadiance(await read('black-control.bin'));
  for (let i = 0; i < raw.exact.length; i += 4) {
    assert.deepEqual(Array.from(raw.exact.slice(i, i + 4)), [0, 0, 0, 1]);
    assert.deepEqual(Array.from(raw.lookup.slice(i, i + 3)), [0, 0, 0]);
  }
  const summary = summarizeCurrentSkyInterpolation({ ...metadata, sunCases: metadata.sunCases.slice(0, 1) }, raw.exact, raw.lookup);
  assert.equal(summary.qualificationPassed, false);
  assert.deepEqual(summary, report.blackSummary); assert.equal(report.blackControlRejected, true);
  const frame = await read('black-control-frame.bin'), frames = await read('frames.bin');
  const restored = Buffer.from(frame); assert.equal(restored.readFloatLE(46 * 4), 0);
  restored.writeFloatLE(1, 46 * 4); assert.deepEqual(restored, frames.subarray(0, 512));
});

test('current coherent source reconstructs unchanged GPU input bytes including F32 signed zeros', async () => {
  const f = await buildCurrentSkyInterpolationFixture();
  for (const name of ['terrain', 'relief']) assert.deepEqual(await read(name + '.bin'), Buffer.from(f.scene[name].buffer));
  assert.deepEqual(await read('frames.bin'), Buffer.concat(f.frames.map(frame => Buffer.from(frame.buffer))));
  assert.deepEqual(await read('rays.bin'), Buffer.from(f.rays.buffer));
  assert.deepEqual(await read('config.bin'), Buffer.from(f.config.buffer));
  const current = JSON.parse(JSON.stringify(f.metadata));
  delete current.surface.assetMounts;
  const archived = structuredClone(metadata); delete archived.surface.assetMounts;
  assert.deepEqual(current, archived);
});

test('initial numeric observation retains its rejected acceptance status', async () => {
  const receipt = JSON.parse(await readFile(new URL('../docs/evidence/current-sky-interpolation-initial-20261109/process.json', import.meta.url)));
  assert.equal(receipt.exitCode, 0); assert.equal(receipt.acceptanceRejected, true);
});
