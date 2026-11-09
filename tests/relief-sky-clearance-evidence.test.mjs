import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { buildReliefSkyClearanceFixture } from '../tools/helpers/relief-sky-clearance-fixture.mjs';

const root = new URL('../docs/evidence/relief-sky-clearance-20261109/', import.meta.url);
const read = name => readFile(new URL(name, root));
const report = JSON.parse(await read('report.json'));
const fixture = JSON.parse(await read('fixture.json'));

test('archived capture and unmoved receivers match the current reproducible fixture', async () => {
  const current = await buildReliefSkyClearanceFixture();
  assert.deepEqual(fixture, current.metadata);
  assert.deepEqual(await read('frame.bin'), Buffer.from(current.frame.buffer));
  assert.deepEqual(await read('positions.bin'), Buffer.from(current.positions.buffer));
  assert.equal(createHash('sha256').update(current.relief).digest('hex'),
    fixture.sourceReferences.relief.sha256);
});

test('clearance archive authenticates all raw inputs, code and output', async () => {
  for (const [name, pin] of Object.entries(report.pins)) {
    const bytes = await read(name);
    assert.equal(bytes.length, pin.bytes, name);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), pin.sha256, name);
  }
  const process = JSON.parse(await read('process.json'));
  assert.equal(process.exitCode, 0);
  assert.ok(process.wallSeconds < process.wallLimitSeconds);
  assert.deepEqual(report.errors, []);
  assert.equal(report.executionPassed, true);
});

test('raw GPU point values retain the terrain disagreement rather than certifying sky admission', async () => {
  const bytes = await read('readback.bin');
  assert.equal(bytes.length, fixture.pointCount * 16);
  assert.equal(fixture.pointCount, 42);
  for (const [i, point] of report.points.entries()) {
    assert.equal(point.name, fixture.points[i].name);
    assert.deepEqual(point.worldPosition, fixture.points[i].worldPosition);
    for (const [j, key] of ['field', 'radialAltitude', 'sampledHeight'].entries()) {
      assert.equal(bytes.readFloatLE(i * 16 + j * 4), point[key]);
    }
    assert.equal(bytes.readFloatLE(i * 16 + 12), 1);
    assert.equal(point.sampledHeight, point.radialAltitude - point.field);
    assert.equal(point.capturedReliefAboveOrOn, point.field >= 0);
  }
  const receivers = report.points.filter(p => p.kind === 'actual-receiver');
  assert.equal(receivers.length, 3);
  for (const receiver of receivers) {
    assert.ok(Math.abs(receiver.expectedDEM.terrainClearance - .005) < 1e-8);
    assert.ok(receiver.field < -.03 && receiver.field > -.06);
  }
  assert.equal(report.points.filter(p => p.field < 0).length, 11);
  assert.ok(report.points.find(p => p.kind === 'field-anchor').field > 7.9);
  assert.ok(report.points.find(p => p.name === 'control:below-near-floor').field < -1);
});
