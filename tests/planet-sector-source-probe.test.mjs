import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { encodeGlobalRelief, decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { probePlanetSectorSource } from '../tools/planet-sector-source-probe.mjs';

async function fixture(t, change = () => {}) {
  const directory = await mkdtemp(join(tmpdir(), 'air-sector-source-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const packet = decodeGlobalRelief(encodeGlobalRelief(8, 4, new Float32Array(32))).gpuPacket(6371000);
  const relief = Buffer.alloc(packet.byteLength + 64);
  packet.forEach((value, i) => relief.writeFloatLE(value, i * 4));
  const code = 'synthetic fixture, not WGSL execution', words = new Array(16).fill(0);
  words[15] = 0x73747031;
  const receipt = { count: 1, capability: { floatCount: packet.length }, bindingPaddingBytes: 64,
    codeSHA256: { original: createHash('sha256').update(code).digest('hex') } };
  const description = { entryPoint: 'singlePointNumericMain', code, outputBytes: 64,
    completion: { strideWords: 16, offsetWords: 15, value: 0x73747031 } };
  const report = { status: 'PASS', errors: [], completionRecords: 1, words };
  change({ relief, receipt, description, report });
  for (const [name, value] of Object.entries({ 'receipt.json': receipt, 'original.json': description, 'original-report.json': report })) {
    await writeFile(join(directory, name), JSON.stringify(value));
  }
  await writeFile(join(directory, 'relief.bin'), relief);
  return directory;
}

test('offline source probe checks cells and complete hierarchy without claiming GPU execution', async t => {
  const result = await probePlanetSectorSource(await fixture(t));
  assert.equal(result.status, 'PASS'); assert.equal(result.checkedCells, 5);
  assert.equal(result.historicalGpuRows, 1); assert.equal(result.gpuAdmitted, false);
  assert.ok(result.meanVisitedNodes < result.nodes);
  assert.equal(Object.keys(result.inputSHA256).length, 4);
});

test('offline source probe rejects wrong padding, omitted rows and stale code identities', async t => {
  for (const change of [({ relief }) => { relief[relief.length - 1] = 1; },
    ({ report }) => { report.words[15] = 0; },
    ({ description }) => { description.code += 'changed'; }]) {
    await assert.rejects(probePlanetSectorSource(await fixture(t, change)), /padding|completion|identity/);
  }
});

test('offline source probe numerically rejects a height outside source enclosure', async t => {
  const bits = Buffer.alloc(4); bits.writeFloatLE(1000);
  const directory = await fixture(t, ({ report }) => { report.words[0] = bits.readUInt32LE(); });
  await assert.rejects(probePlanetSectorSource(directory), /enclosure excludes/);
});
