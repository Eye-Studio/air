import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlanetSectorCover, packPlanetSectorCoverView } from '../engine/terrain/planet-sector-cover.mjs';
import { encodeGlobalRelief, decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createPlanetSectorCoverGpuFixture, verifyPlanetSectorCoverGpuReport, verifyPlanetSectorCoverExecution } from '../tools/planet-sector-cover-gpu-fixture.mjs';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
const zero = { x: 0, y: 0, z: 0 };

test('view bank uses explicit LE header, outward child unions and owned independent bytes', () => {
  const radius = 6371000, packet = decodeGlobalRelief(encodeGlobalRelief(8, 4, new Float32Array(32))).gpuPacket(radius);
  const cover = createPlanetSectorCover({ packet, radius, generation: 'pack', refine: [{ face: 'pz', level: 5, x: 16, y: 16 }] });
  const first = packPlanetSectorCoverView(cover, { camera: { x: 1e12, y: -1e12, z: 1e12 + radius }, bodyCenter: { x: 1e12, y: -1e12, z: 1e12 } });
  const second = packPlanetSectorCoverView(cover, { camera: { x: 0, y: 0, z: radius }, bodyCenter: zero });
  assert.deepEqual(first.bytes, second.bytes); assert.equal(first.gpuAdmitted, false);
  const view = new DataView(first.bytes.buffer), n = cover.nodes.length;
  assert.equal(view.getUint32(0, true), 0x43534331);
  assert.equal(view.getUint32(8, true), n); assert.equal(view.getUint32(20, true), 2 + 3 * n);
  assert.equal(view.getUint32(24, true) * 16, first.bytes.byteLength);
  for (let i = 0; i < n; i++) for (let child = i + 1; child < cover.nodes[i].escape; child++) {
    for (let axis = 0; axis < 3; axis++) {
      const a = 32 + i * 48, b = 32 + child * 48;
      assert.ok(view.getFloat32(a + axis * 4, true) <= view.getFloat32(b + axis * 4, true));
      assert.ok(view.getFloat32(a + 16 + axis * 4, true) >= view.getFloat32(b + 16 + axis * 4, true));
    }
  }
  first.bytes.fill(0); assert.notEqual(second.bytes[0], 0);
  assert.throws(() => packPlanetSectorCoverView({ ...cover }, { camera: zero }), /Owned/);
  assert.throws(() => packPlanetSectorCoverView(cover, { camera: { x: Infinity, y: 0, z: 0 } }), /finite/);
});

function syntheticReport(reference) {
  const words = new Array(reference.expected.length * 2052).fill(0), bits = new DataView(new ArrayBuffer(4));
  const word = value => { bits.setFloat32(0, value, true); return bits.getUint32(0, true); };
  reference.expected.forEach((row, i) => {
    const base = i * 2052; let count = 0;
    if (row.malformed) { words.splice(base, 4, word(row.minT), word(row.maxT), 2, 0xffffffff); count = 1; }
    else for (const item of row.intervals) {
      const lo = Math.min(...item.intervals.map(value => value[0])), hi = Math.max(...item.intervals.map(value => value[1]));
      words.splice(base + count * 4, 4, word(Math.max(0, lo - 2)), word(hi + 2), 1, item.sectorIndex); count++;
    }
    words.splice(base + 2048, 4, count, row.malformed ? 0 : 1, row.malformed ? 1 : 0, 0x434f5631);
  });
  return { status: 'PASS', errors: [], completionRecords: reference.expected.length, words };
}

test('fixture is deterministic and verifier rejects omitted queries, allUNKNOWN and lost later intervals', () => {
  const a = createPlanetSectorCoverGpuFixture(), b = createPlanetSectorCoverGpuFixture();
  assert.deepEqual(a, b);
  const report = syntheticReport(a.reference);
  assert.equal(verifyPlanetSectorCoverGpuReport(report, a.reference).status, 'PASS');
  const missing = structuredClone(report); missing.words[0] = missing.words[1] = 0;
  assert.throws(() => verifyPlanetSectorCoverGpuReport(missing, a.reference), /lost canonical/);
  const omitted = structuredClone(report);
  for (let i = 0; i < a.reference.expected.length; i++) omitted.words[i * 2052 + 2048] = 0;
  assert.throws(() => verifyPlanetSectorCoverGpuReport(omitted, a.reference), /lost canonical/);
  const unknown = structuredClone(report); unknown.words[2050] = 1;
  assert.throws(() => verifyPlanetSectorCoverGpuReport(unknown, a.reference), /without UNKNOWN/);
  const marker = structuredClone(report); marker.words[2051] = 0;
  assert.throws(() => verifyPlanetSectorCoverGpuReport(marker, a.reference), /completion/);
  const invalid = structuredClone(report); invalid.words[0] = -1;
  assert.throws(() => verifyPlanetSectorCoverGpuReport(invalid, a.reference), /u32 words/);
  const truncatedUnknown = structuredClone(report), malformedAt = a.reference.expected.findIndex(row => row.malformed) * 2052;
  truncatedUnknown.words[malformedAt + 1] = 0;
  assert.throws(() => verifyPlanetSectorCoverGpuReport(truncatedUnknown, a.reference), /full UNKNOWN range/);
  assert.notEqual(createPlanetSectorCoverGpuFixture({ omitQuery: true }).fixture.code, a.fixture.code);
});

test('execution receipt rejects missing receipt, changed reports and mismatched shader arms', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'air-cover-receipt-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const data = createPlanetSectorCoverGpuFixture(), nonce = randomUUID(), path = join(directory, `run-${nonce}.json`);
  const report = Buffer.from(JSON.stringify(syntheticReport(data.reference)));
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  await writeFile(path, report);
  await assert.rejects(verifyPlanetSectorCoverExecution(directory, path, data), /ENOENT/);
  const executor = join(directory, 'synthetic-not-executed'), executable = Buffer.from('synthetic test receipt only');
  await writeFile(executor, executable);
  const payloads = { 'bank.bin': data.bank, 'rays.bin': data.rays,
    'fixture.json': Buffer.from(JSON.stringify(data.fixture)), 'reference.json': Buffer.from(JSON.stringify(data.reference)) };
  for (const [name, bytes] of Object.entries(payloads)) await writeFile(join(directory, name), bytes);
  const receipt = { schema: 1, nonce, report: path, executor, executorSHA256: hash(executable), reportSHA256: hash(report),
    inputSHA256: Object.fromEntries(Object.entries(payloads).map(([name, bytes]) => [name, hash(bytes)])) };
  await writeFile(path + '.execution.json', JSON.stringify(receipt));
  assert.equal((await verifyPlanetSectorCoverExecution(directory, path, data)).status, 'PASS');
  await assert.rejects(verifyPlanetSectorCoverExecution(directory, path, createPlanetSectorCoverGpuFixture({ omitQuery: true })), /different regenerated fixture/);
  await writeFile(path, Buffer.concat([report, Buffer.from(' ')]));
  await assert.rejects(verifyPlanetSectorCoverExecution(directory, path, data), /changed after execution/);
});
