import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeRegionalProfileTicks as decode, summarizeRegionalProfile } from '../tools/helpers/regional-profile.mjs';
const stages = [{ name: 'primary', begin: 2, end: 3 }, { name: 'direct', begin: 4, end: 5 }];
const ticks = values => { const b = Buffer.alloc(values.length * 8); values.forEach((x, i) => b.writeBigUInt64LE(BigInt(x), i * 8)); return b; };
test('profile decoding preserves raw nested durations and quantized-zero small passes', () => {
  const result = decode(ticks([100, 1000100, 100, 100, 200, 300]), stages);
  assert.equal(result.totalMs, 1); assert.equal(result.stages[0].ms, 0); assert.equal(result.stages[1].ms, .0001);
});
test('zero/reversed/escaped intervals and aliased or incomplete query slots reject', () => {
  for (const values of [[0, 0, 0, 0, 0, 0], [200, 100, 100, 100, 100, 100],
    [100, 1000, 200, 199, 300, 400], [100, 1000, 99, 200, 300, 400],
    [100, 1000, 100, 1001, 300, 400]]) assert.throws(() => decode(ticks(values), stages));
  assert.throws(() => decode(ticks([100, 1000, 200, 300]), stages));
  assert.throws(() => decode(ticks([100, 1000, 200, 300, 400, 500]), [stages[0], stages[0]]));
});

test('multi-tile leaf profile sums each tile before taking frame medians', async () => {
  const leafNames = ['Prepare', 'Expand', 'Lighting', 'SolarLighting', 'Compose'].map(s => 'specular-stage-specular' + s);
  const names = ['primary', 'direct-tiled-light-transport', ...leafNames, ...leafNames, 'atmosphere'];
  const layout = names.map((name, i) => ({ name, begin: 2 + 2 * i, end: 3 + 2 * i }));
  const values = [1000, 1001000, ...layout.flatMap((_, i) => [2000 + i * 10, 2005 + i * 10])];
  const raw = ticks(values), grouped = ticks([1000, 1001000]), rows = [], files = new Map();
  for (const terrain of ['resident', 'relief-only']) for (let sample = 0; sample < 20; sample++) for (const profile of [false, true]) {
    const file = `profile-${terrain}-${sample}-${profile ? 'stages' : 'grouped'}.bin`;
    files.set(file, profile ? raw : grouped);
    rows.push({ terrain, sample, warmup: sample < 4, profile, file, ...decode(files.get(file), profile ? layout : []) });
  }
  const result = await summarizeRegionalProfile(rows, async file => files.get(file));
  assert.equal(result.profiledPassCount, 13);
  assert.equal(result.rows[0].stages.find(s => s.name.endsWith('specularExpand')).medianMs, .00001);
  const corrupt = structuredClone(rows); corrupt[1].stages[7].name = 'unknown-stage';
  await assert.rejects(summarizeRegionalProfile(corrupt, async file => files.get(file)));
});
