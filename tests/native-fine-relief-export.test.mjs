import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createFineRelief, fineReliefPlan } from '../engine/terrain/fine-relief.mjs';
import { prepareNativeFineRelief } from '../tools/prepare-native-fine-relief.mjs';

const tiles = process.env.AIR_QA_ETOPO60_ROOT;
const overview = new URL('../assets/world/terrain/global/relief-10min.airdem', import.meta.url);
test('native split export reconstructs the exact browser fine packet at the dateline', { skip: !tiles }, async () => {
  const radius = 6371000, lat = 23, lon = 179.999;
  const base = decodeGlobalRelief(await readFile(overview));
  const plan = fineReliefPlan(lat, lon);
  assert.deepEqual(plan.tiles.map(t => t.x), [71, 0, 71, 0]);
  const sources = await Promise.all(plan.tiles.map(({ x, y }) => readFile(join(tiles, String(x), `${y}.airtile`))));
  const expected = createFineRelief(base, sources, { ...plan, radius }).gpuPacket(radius);
  const { payload, manifest } = await prepareNativeFineRelief({ overview, tiles, lat, lon, radius });
  const parent = base.gpuPacket(radius);
  assert.equal(manifest.parentWords, parent.length);
  const result = new Float32Array(expected.length);
  result.set(parent);
  for (let i = 0; i < 16; i++) result[i] = payload.readFloatLE(i * 4);
  for (let i = parent.length; i < result.length; i++) {
    result[i] = payload.readFloatLE((16 + i - parent.length) * 4);
  }
  assert.deepEqual(Buffer.from(result.buffer), Buffer.from(expected.buffer));
  await assert.rejects(prepareNativeFineRelief({ overview, tiles, lat: 90, lon, radius }), /no admitted fine window/);
});
