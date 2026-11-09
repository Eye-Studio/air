import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { buildCurrentEarthSurfaceFixture } from '../tools/helpers/current-earth-surface-fixture.mjs';
import { summarizeCurrentEarthSurfaceResults } from '../tools/current-earth-surface-gpu.mjs';

const root = new URL('../docs/evidence/current-earth-surface-20261109/', import.meta.url);
const read = name => readFile(new URL(name, root));
const report = JSON.parse(await read('report.json'));
const fixture = JSON.parse(await read('fixture.json'));

test('composed-surface archive authenticates inputs and poisoned/gated GPU execution', async () => {
  for (const [name, pin] of Object.entries(report.pins)) {
    const bytes = await read(name);
    assert.equal(bytes.length, pin.bytes, name);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), pin.sha256, name);
  }
  const receipt = JSON.parse(await read('process.json'));
  assert.equal(receipt.exitCode, 0);
  assert.ok(receipt.wallSeconds < receipt.wallLimitSeconds);
  assert.deepEqual(report.errors, []);
  assert.equal(report.executionPassed, true);
  assert.equal(report.acceptancePassed, true);
});

test('actual composed roots and replacement witness are reconstructed from raw GPU bytes', async () => {
  const records = {};
  for (const mode of ['resident', 'absent']) {
    const bytes = await read(mode + '.bin');
    assert.equal(bytes.length, fixture.rays.length * 32);
    records[mode] = fixture.rays.map((ray, i) => {
      const keys = ['body', 'terrain', 'background', 'masked', 'field', 'radial', 'minT'];
      const record = { receiver: ray.receiver, index: ray.index, cpuResidentDistance: ray.cpuResidentDistance };
      for (const [j, key] of keys.entries()) {
        const value = bytes.readFloatLE(i * 32 + j * 4);
        assert.ok(Number.isFinite(value)); record[key] = value;
      }
      assert.equal(bytes.readFloatLE(i * 32 + 28), 1);
      assert.deepEqual(record, report.records[mode][i]);
      const background = record.background > .01 && !record.masked ? record.background : -1;
      const terrain = record.terrain > record.minT ? record.terrain : -1;
      const expected = background < 0 ? terrain : terrain < 0 ? background : Math.min(background, terrain);
      assert.ok(Math.abs(record.body - expected) < .001);
      return record;
    });
  }
  const gates = summarizeCurrentEarthSurfaceResults(fixture, records);
  assert.equal(gates.acceptancePassed, true);
  assert.equal(gates.absentPassed, true);
  assert.equal(gates.replacementPassed, true);
  assert.deepEqual(gates.mismatches, []);
  for (const name of ['doorway-near', 'interior-deep', 'doorway-outside']) {
    const down = records.resident.find(r => r.receiver === name && r.index === 257);
    assert.ok(Math.abs(down.body - .005) < 2e-6);
    const upper = records.resident.filter(r => r.receiver === name && r.index < 257);
    assert.equal(upper.length, 257);
    assert.ok(upper.every(r => r.body < 0), 'Only this actual ETOPO sample has clear upward body visibility');
  }
});

test('current boot fixture reproduces saved frame, terrain, relief and rays without historical camera substitution', async () => {
  const current = await buildCurrentEarthSurfaceFixture();
  const { assetMounts: ignoredCurrentHostPath, ...metadata } = current.metadata;
  const { assetMounts: ignoredArchivedHostPath, ...archived } = fixture;
  // JSON metadata cannot preserve -0; the binary inputs below must still match
  // bit-for-bit, including signed zero. Do not normalize those bytes.
  assert.deepEqual(JSON.parse(JSON.stringify(metadata)), archived);
  for (const name of ['frame', 'terrain', 'relief', 'packedRays']) {
    assert.deepEqual(await read(name + '.bin'), Buffer.from(current[name].buffer), name);
  }
  assert.equal(fixture.pointDetail, false, 'This archive is explicitly ETOPO fallback, not point-source qualification');
});

test('initial unpoisoned observation stays explicitly rejected rather than relabelled accepted', async () => {
  const initial = JSON.parse(await readFile(new URL('../docs/evidence/current-earth-surface-initial-20261109/process.json', import.meta.url)));
  assert.equal(initial.exitCode, 0);
  assert.equal(initial.acceptanceRejected, true);
});
