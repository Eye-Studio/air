import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';

// Retained-record consistency, not reproduction/certification of the interval model.
const load = path => gunzipSync(readFileSync(new URL(path, import.meta.url)), { maxOutputLength: 1024 * 1024 });
const raw = load('../docs/evidence/relief-segment-cover-20261106/cohort.json.gz');
const cohort = JSON.parse(raw);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const pins = {
  'queries.bin': '0e5bf8313afa3be9d67baf5dfd1f285f56fcfed5f4af957571539c9cdfc0d82d',
  'root.bin': '0437efddd1601369ce2b47914124049f228e7bc14c2576ae0935bb5e29d8ed36',
  'countedRoot-stats.bin': 'c986f613fe74cff3ed06d7a971338cc016d8f8aa4f545266159e58ce130938bb',
};
const data = Object.fromEntries(Object.keys(pins).map(name => [name, load(`../docs/evidence/relief-query-counters-20261106/${name}.gz`)]));
const uniform = load('../docs/evidence/relief-query-counters-20261106/scene-uniform.bin.gz');
// Pinned FrameUniforms vec4 ABI: camPosFov=1, bodyCenterRadius=14, characterParams=22.
const uniformVector = index => [0, 1, 2, 3].map(lane => uniform.readFloatLE(index * 16 + lane * 4));
const camera = uniformVector(1), body = uniformVector(14), character = uniformVector(22);
const frame = { camera: camera.slice(0, 3), center: body.slice(0, 3), radius: character[1], height: body[3] };
const up = frame.camera.map((v, i) => v - frame.center[i]);
const upLength = Math.hypot(...up); up.forEach((v, i) => { up[i] = v / upLength; });
const frameSha = '71a9749136bb19c9b00268b1e6020f3eefad59d4681aaaa597ed81174fa8f657';
const logicalSha = '70b80009de9ca202cc051dba709e16d6a4b9b78be9909ee6172932cd5c7d2b2d';
const indices = [10236, 9025, 7381, 3280, 2192, 7382, 863, 4782, 9874, 4988, 3881, 10296];
const queryCounts = [27, 23, 17, 15, 15, 17, 15, 17, 511, 511, 511, 511];
const stepCounts = [513, 480, 479, 478, 463, 448, 447, 433, 229, 83, 77, 62];
const pair = value => assert.ok(Array.isArray(value) && value.length === 2 && value.every(Number.isFinite), 'finite pair');
function falseFlags(value) {
  if (!value || typeof value !== 'object') return;
  for (const [key, item] of Object.entries(value)) {
    if (/Accepted$|Certificate$/.test(key) || key === 'canRejectRay') assert.equal(item, false, 'flag: ' + key);
    else if (item && typeof item === 'object') falseFlags(item);
  }
}
function rowsFromPins() {
  return Array.from({ length: 11463 }, (_, index) => {
    const origin = [0, 4, 8].map(offset => data['queries.bin'].readFloatLE(index * 32 + offset));
    const direction = [16, 20, 24].map(offset => data['queries.bin'].readFloatLE(index * 32 + offset));
    return { index, origin, direction, root: data['root.bin'].readFloatLE(index * 4),
      steps: data['countedRoot-stats.bin'].readUInt32LE(index * 16 + 4),
      radialDot: direction.reduce((sum, v, i) => sum + v * up[i], 0) };
  }).sort((a, b) => b.steps - a.steps || a.index - b.index);
}
const rows = rowsFromPins();

function verify(report) {
  assert.equal(report.captureSha256, '7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596');
  assert.equal(report.frameSha256, frameSha); assert.equal(report.logicalSha256, logicalSha);
  assert.deepEqual(report.inputPins, pins); assert.equal(report.globalMaxHeight, 6258.6552734375);
  assert.equal(report.sourceWorkLimitPerQuery, 8192);
  assert.equal(report.canRejectRay, false); assert.equal(report.performanceAccepted, false); assert.equal(report.fullSceneAccepted, false);
  falseFlags(report);
  assert.ok(Array.isArray(report.results)); assert.deepEqual(report.results.map(row => row.index), indices);
  const selected = [...rows.filter(row => row.root < 0 && row.radialDot >= 0).slice(0, 8), ...rows.filter(row => row.root > 0).slice(0, 4)];
  assert.deepEqual(selected.map(row => row.index), indices, 'selection from full pinned cohort');
  report.results.forEach((row, index) => {
    const expected = selected[index], { ray, cover } = row;
    assert.equal(row.expectedRoot, expected.root, 'pinned root');
    assert.equal(row.canonicalSteps, expected.steps); assert.equal(row.canonicalSteps, stepCounts[index]);
    assert.equal(row.radialDot, expected.radialDot);
    assert.deepEqual(ray.origin, expected.origin, 'full query origin'); assert.deepEqual(ray.direction, expected.direction, 'full query direction');
    assert.equal(ray.minimumT, 0); assert.ok(Number.isFinite(ray.maximumT) && ray.maximumT > 0);
    // Independent quadratic shell exit in the pinned effective camera/body frame.
    const body = ray.origin.map((v, i) => v - frame.camera[i] + up[i] * (frame.radius + frame.height));
    const a = ray.direction.reduce((sum, v) => sum + v * v, 0);
    const b = body.reduce((sum, v, i) => sum + v * ray.direction[i], 0);
    const c = body.reduce((sum, v) => sum + v * v, 0) - (frame.radius + report.globalMaxHeight) ** 2;
    assert.ok(c < 0);
    const sqrt = Math.sqrt(b * b - a * c);
    const shellExit = b >= 0 ? -c / (sqrt + b) : (-b + sqrt) / a;
    assert.equal(ray.maximumT, shellExit, 'exact stable F64 global maximum-height shell exit');
    assert.deepEqual(cover.interval, [ray.minimumT, ray.maximumT]);
    assert.equal(cover.frameSha256, frameSha); assert.equal(cover.logicalSha256, logicalSha);
    for (const key of ['canRejectRay', 'mappingCertificate', 'portableWgslCertificate', 'performanceAccepted']) assert.equal(cover[key], false);
    assert.equal(cover.numericalOnly, true);
    assert.ok(Array.isArray(cover.leaves) && cover.leaves.length > 0 && cover.leaves.length <= 1023);
    assert.equal(cover.queriedNodes, queryCounts[index]);
    const speed = Math.hypot(...ray.direction), clear = [], unresolved = [], budget = [];
    let maximumDepth = 0, seenBudget = false;
    cover.leaves.forEach((leaf, at) => {
      pair(leaf.interval); const [lo, hi] = leaf.interval;
      assert.ok(lo < hi, 'strict nonpoint leaf interval');
      if (at === 0) assert.equal(lo, ray.minimumT, 'full start');
      else assert.equal(lo, cover.leaves[at - 1].interval[1], 'exact adjacency: no gap/overlap');
      if (at === cover.leaves.length - 1) assert.equal(hi, ray.maximumT, 'full end');
      assert.equal(leaf.tolerance, Math.max(.05, Math.max(Math.abs(lo), Math.abs(hi)) * 1e-6), 'whole-leaf maximum-T tolerance');
      assert.ok(Number.isInteger(leaf.depth) && leaf.depth >= 0 && leaf.depth <= 24);
      maximumDepth = Math.max(maximumDepth, leaf.depth);
      assert.equal(leaf.worldLength, (hi - lo) * speed);
      if (leaf.reason === 'budget') {
        assert.equal(leaf.field, null, 'unqueried budget field'); assert.equal(leaf.numericallyClear, false);
        seenBudget = true; budget.push(leaf);
      } else {
        assert.equal(seenBudget, false, 'DFS budget leaves form a suffix'); pair(leaf.field);
        assert.ok(leaf.field[0] <= leaf.field[1], 'ordered field');
        assert.equal(leaf.numericallyClear, leaf.field[0] > leaf.tolerance, 'clear iff full lower bound exceeds tolerance');
        assert.equal(leaf.reason, leaf.numericallyClear ? 'clear' : 'depth', 'retained leaf reason');
        if (!leaf.numericallyClear) assert.equal(leaf.depth, 24);
      }
      (leaf.numericallyClear ? clear : unresolved).push(leaf);
    });
    // Rebuild the closed binary partition without invoking the explorer/model.
    let next = 0;
    function tree(lo, hi, depth) {
      const leaf = cover.leaves[next]; assert.ok(leaf && leaf.depth >= depth, 'complete bisection tree');
      if (leaf.depth === depth) { assert.deepEqual(leaf.interval, [lo, hi], 'dyadic leaf interval'); next++; return; }
      assert.ok(depth < 24); const mid = lo + (hi - lo) / 2;
      assert.ok(mid > lo && mid < hi); tree(lo, mid, depth + 1); tree(mid, hi, depth + 1);
    }
    tree(ray.minimumT, ray.maximumT, 0); assert.equal(next, cover.leaves.length);
    assert.equal(cover.queriedNodes, 2 * cover.leaves.length - 1 - budget.length, 'queried tree-node accounting');
    assert.equal(cover.clearLeaves, clear.length); assert.equal(cover.unresolvedLeaves, unresolved.length);
    assert.equal(cover.budgetLeaves, budget.length); assert.equal(cover.maxDepth, maximumDepth);
    const sumLength = leaves => leaves.reduce((sum, leaf) => sum + leaf.worldLength, 0);
    assert.equal(cover.worldLength, (ray.maximumT - ray.minimumT) * speed);
    assert.equal(cover.clearWorldLength, sumLength(clear)); assert.equal(cover.unresolvedWorldLength, sumLength(unresolved));
    assert.equal(cover.budgetWorldLength, sumLength(budget));
    assert.equal(cover.minFieldClearance, clear.length ? Math.min(...clear.map(leaf => leaf.field[0] - leaf.tolerance)) : null);
    assert.equal(cover.numericallyPositiveCover, unresolved.length === 0);
    assert.equal(cover.numericallyPositiveCover, index < 8, 'eight miss covers / four hit noncovers');
    if (index >= 8) { assert.equal(cover.queriedNodes, 511); assert.equal(cover.maxDepth, 24); assert.ok(budget.length > 0); }
  });
  return report.results.map(row => row.cover.numericallyPositiveCover);
}

test('bounded raw cohort and prior binary inputs match fixed SHA/extents without large field decompression', () => {
  assert.equal(raw.length, 480502); assert.equal(sha(raw), 'be15f6047752f60ccab71aa8f9ce4e7109fb98c0356246cec43a263deac15e8d');
  for (const [name, digest] of Object.entries(pins)) assert.equal(sha(data[name]), digest);
  assert.equal(data['queries.bin'].length, 11463 * 32); assert.equal(data['root.bin'].length, 11463 * 4);
  assert.equal(data['countedRoot-stats.bin'].length, (11463 + 4) * 16);
  assert.equal(uniform.length, 496); assert.equal(sha(uniform), '7285741b890d249a56d545edfeea3e989a88b35b415c719361d660582ca0fc53');
  assert.deepEqual(frame, { camera: [0, 0, 0], center: [0, -2489465, -5864888.5], radius: 6371000, height: 370 });
  const packedFrame = Buffer.alloc(32);
  [frame.radius, frame.height, ...frame.camera, ...frame.center].forEach((v, i) => packedFrame.writeFloatLE(v, i * 4));
  assert.equal(sha(packedFrame), frameSha);
});

test('all twelve retained partitions, identities, pinned rays, selection, shell exits and summaries are consistent', () => {
  assert.deepEqual(verify(cohort), [...Array(8).fill(true), ...Array(4).fill(false)]);
  const missClearances = cohort.results.slice(0, 8).map(row => row.cover.minFieldClearance);
  assert.equal(Math.min(...missClearances), 0.0032093532822841456);
  assert.equal(Math.max(...missClearances), 0.3909612659071626);
});

function mutant(edit, pattern) {
  const copy = structuredClone(cohort); edit(copy);
  // JSON roundtrip models a reserialized/rehashed artifact; no fixture hash gate here.
  assert.throws(() => verify(JSON.parse(JSON.stringify(copy))), pattern);
}
test('gaps, interior overlap, truncated ends and zero-length forged leaves reject', () => {
  mutant(r => { r.results[0].cover.leaves[1].interval[0] += 1; }, /adjacency/);
  mutant(r => { r.results[0].cover.leaves[1].interval[0] -= 1; }, /adjacency/);
  mutant(r => { r.results[0].cover.leaves[0].interval[0] = 1; }, /full start/);
  mutant(r => { r.results[0].cover.leaves.at(-1).interval[1] -= 1; });
  mutant(r => { const leaf = r.results[0].cover.leaves[1]; leaf.interval[1] = leaf.interval[0]; }, /nonpoint/);
  mutant(r => { r.results[0].cover.leaves.splice(1, 0, structuredClone(r.results[0].cover.leaves[0])); });
});

test('claimed clear leaves must exceed exact whole-interval tolerance and budget leaves remain unqueried', () => {
  mutant(r => { const leaf = r.results[0].cover.leaves[0]; leaf.field[0] = leaf.tolerance; }, /clear iff/);
  mutant(r => { const leaf = r.results[0].cover.leaves[0]; leaf.field[0] = leaf.tolerance - .001; }, /clear iff/);
  mutant(r => { const leaf = r.results[0].cover.leaves.at(-1); leaf.tolerance = Math.max(.05, leaf.interval[0] * 1e-6); }, /maximum-T tolerance/);
  mutant(r => { const leaf = r.results[8].cover.leaves.find(leaf => leaf.reason === 'budget'); leaf.numericallyClear = true; });
  mutant(r => { const leaf = r.results[8].cover.leaves.find(leaf => leaf.reason === 'budget'); leaf.field = [1, 2]; }, /budget field/);
  mutant(r => { r.results[0].cover.leaves[0].field = null; });
  mutant(r => { r.results[8].cover.numericallyPositiveCover = true; });
});

test('ray, root, source identity, source ceiling and acceptance mutations reject independently of artifact hash', () => {
  for (const edit of [r => { r.results[0].ray.origin[0] += 1; }, r => { r.results[0].ray.direction[2] *= -1; },
    r => { r.results[0].expectedRoot = 1; }, r => { r.results[8].expectedRoot += 1; },
    r => { r.results[0].ray.maximumT *= 2; r.results[0].cover.interval[1] *= 2; },
    r => { r.results[0].canonicalSteps--; }, r => { r.results[0].index++; },
    r => { r.globalMaxHeight += 1; }, r => { r.frameSha256 = '0'.repeat(64); },
    r => { r.results[0].cover.logicalSha256 = '0'.repeat(64); }, r => { r.inputPins['queries.bin'] = '0'.repeat(64); },
    r => { r.canRejectRay = true; }, r => { r.performanceAccepted = true; },
    r => { r.results[0].cover.portableWgslCertificate = true; }, r => { r.results[0].cover.mappingCertificate = true; }]) mutant(edit);
});

test('forged depths, field ordering and aggregate counts/lengths/clearance cannot pass', () => {
  for (const edit of [r => { r.results[0].cover.leaves[0].depth++; },
    r => { r.results[0].cover.leaves[0].field.reverse(); },
    r => { r.results[0].cover.queriedNodes++; }, r => { r.results[8].cover.budgetLeaves--; },
    r => { r.results[0].cover.clearLeaves--; }, r => { r.results[0].cover.maxDepth++; },
    r => { r.results[0].cover.clearWorldLength += 1; }, r => { r.results[8].cover.unresolvedWorldLength += 1; },
    r => { r.results[0].cover.minFieldClearance += 1; }, r => { r.results[0].cover.leaves[0].worldLength += 1; }]) mutant(edit);
});
