import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';

const base = new URL('../docs/evidence/relief-query-counters-20261106/', import.meta.url);
const read = name => gunzipSync(readFileSync(new URL(name + '.gz', base)), { maxOutputLength: 1024 * 1024 });
const uniform = read('scene-uniform.bin'), queries = read('queries.bin');
const roots = read('root.bin'), counters = read('countedRoot-stats.bin');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

// Descriptive f64 projection using the captured camera up, not a WGSL replay
// or a proof that a ray misses arbitrary terrain along its entire path.
function geometryRows() {
  const up = [0, 1, 2].map(i => uniform.readFloatLE((4 + i) * 4) - uniform.readFloatLE((56 + i) * 4));
  const length = Math.hypot(...up);
  for (let i = 0; i < 3; i++) up[i] /= length;
  return Array.from({ length: roots.length / 4 }, (_, index) => {
    const direction = [16, 20, 24].map(offset => queries.readFloatLE(index * 32 + offset));
    return { index, root: roots.readFloatLE(index * 4), steps: counters.readUInt32LE(index * 16 + 4),
      radialCosine: direction.reduce((sum, value, i) => sum + value * up[i], 0) / Math.hypot(...direction) };
  });
}

test('geometry audit uses pinned input bytes and the actual uniform ABI offsets', () => {
  assert.equal(uniform.length, 496);
  assert.equal(sha(uniform), '7285741b890d249a56d545edfeea3e989a88b35b415c719361d660582ca0fc53');
  assert.equal(sha(queries), '0e5bf8313afa3be9d67baf5dfd1f285f56fcfed5f4af957571539c9cdfc0d82d');
  assert.equal(sha(roots), '0437efddd1601369ce2b47914124049f228e7bc14c2576ae0935bb5e29d8ed36');
  assert.equal(sha(counters), 'c986f613fe74cff3ed06d7a971338cc016d8f8aa4f545266159e58ce130938bb');
  const source = readFileSync(new URL('../rhi/webgpu-uniforms.js', import.meta.url), 'utf8');
  for (const [offset, expression] of [[4, 'view.camPos.x'], [56, 'view.bodyCenter.x']]) {
    assert.ok(source.includes(`uniformData[${offset}] = ${expression};`));
  }
  assert.equal(uniform.readFloatLE(59 * 4), 370);
  assert.equal(uniform.readFloatLE(89 * 4), 6371000);
});

test('worst rays are grazing but most misses are outward, not all confined to the horizon', () => {
  const rows = geometryRows();
  assert.ok(rows.every(row => Number.isFinite(row.radialCosine) && Math.abs(row.radialCosine) <= 1.000001));
  const misses = rows.filter(row => row.root < 0);
  const inward = misses.filter(row => row.radialCosine < 0), outward = misses.filter(row => row.radialCosine >= 0);
  const steps = values => values.reduce((sum, row) => sum + row.steps, 0);
  assert.deepEqual([inward.length, steps(inward), outward.length, steps(outward)], [4, 3431, 5740, 175310]);
  const worst = [...rows].sort((a, b) => b.steps - a.steps).slice(0, 4);
  assert.deepEqual(worst.map(row => [row.index, row.steps, row.root]), [[3228, 995, -1], [2077, 961, -1], [8636, 800, -1], [5107, 675, -1]]);
  assert.ok(Math.abs(worst[0].radialCosine - (-0.00027617993180809725)) < 1e-12);
  const bins = [0.001, 0.01, 0.1, Infinity].map(limit => ({ limit, count: 0, steps: 0, misses: 0, missSteps: 0 }));
  for (const row of rows) {
    const bin = bins.find(b => Math.abs(row.radialCosine) < b.limit);
    bin.count++; bin.steps += row.steps;
    if (row.root < 0) { bin.misses++; bin.missSteps += row.steps; }
  }
  assert.deepEqual(bins.map(({ count, steps, misses, missSteps }) => [count, steps, misses, missSteps]),
    [[17, 7434, 13, 7042], [105, 18679, 55, 17754], [1046, 60381, 526, 57400], [10295, 110131, 5150, 96545]]);
});
