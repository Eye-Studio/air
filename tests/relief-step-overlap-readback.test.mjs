import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { analyzeReliefStepOverlap } from '../tools/relief-step-overlap.mjs';
import { buildReliefStepObserverStage } from '../tools/relief-step-observer-stage.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const sha = x => createHash('sha256').update(x).digest('hex');
const dir = 'relief-step-overlap-20261107/';
const read = name => readFileSync(new URL('../docs/evidence/' + name, import.meta.url));
const unzip = (name, cap = 1024 * 1024) => gunzipSync(read(name), { maxOutputLength: cap });
const pins = [
  ['queries.bin', 384, '4ff1d9803c4f5060f73c39429fedbf9f3596662216abc3f9c2f0f1d3826c838f'],
  ['stages.json', 113948, '6a327c2da04b4bd15f980e8732868fe263f2eefd3ab26de94bf9fb25aeba5aa2'],
  ['reference-roots.bin', 64, '35ecee41ac5b2fc723b30bb1d19a1b9571bb02bb180a1b564476b2a93b18a291'],
  ['normal-roots.bin', 64, '35ecee41ac5b2fc723b30bb1d19a1b9571bb02bb180a1b564476b2a93b18a291'],
  ['normal-stats.bin', 256, 'ac10adf47c78014f159bd50e6a8ff1040cb4d1a2e75854f6e13f340e1c1b8e82'],
  ['normal-steps.bin', 393280, 'e0d2eba8cbd3949a46e55aafc493e0c059952d26ebf465a06973eb885bcd9f20'],
  ['changed-queries.bin', 384, '706ddd8c9f0cf668bbf064bed3c6bbf4635d4f3ec54399bc6b7c4616b9716fcc'],
  ['changed-roots.bin', 64, 'c80bb0f3c9c863af6f8e1ef6028517838b35e9f05b2f7daf46d0341911e05132'],
  ['changed-stats.bin', 256, '46bc5f7e4cc53523377000575af079b33d1ea72e748cf00c4436783cde62119b'],
  ['changed-steps.bin', 393280, '2298eb50aebfe082c2287422ec2aa6613c57c622ff7d9ba69be652881c115d0b'],
  ['omitted-roots.bin', 64, 'bb05325c915c7e89ec01d1a317e4008b1e54cf5586208d05d2991ebd341c4610'],
  ['omitted-stats.bin', 256, '8b87945754d1789ffcbcea63aea8fd94dc3b6511ed28d20e22c976b28dd88c88'],
  ['omitted-steps.bin', 393280, '2298eb50aebfe082c2287422ec2aa6613c57c622ff7d9ba69be652881c115d0b'],
];
const artifacts = Object.fromEntries(pins.map(([name]) => [name, unzip(dir + name + '.gz')]));
function pinned(name, hash, cap) {
  const bytes = unzip(name, cap); assert.equal(sha(bytes), hash); return bytes;
}
const model = JSON.parse(pinned('relief-radial-envelope-20261107/report.json.gz',
  '789fb8fbfbba75b435cb3aeaa294751cfaa920c7240c22b626b1029ca40b3e30', 4 * 1024 * 1024));
const cohort = JSON.parse(pinned('relief-segment-cover-20261106/cohort.json.gz',
  'be15f6047752f60ccab71aa8f9ce4e7109fb98c0356246cec43a263deac15e8d', 1024 * 1024));
const oldStats = pinned('relief-query-counters-20261106/countedRoot-stats.bin.gz',
  'c986f613fe74cff3ed06d7a971338cc016d8f8aa4f545266159e58ce130938bb', 1024 * 1024);
const oldQueries = pinned('relief-query-counters-20261106/queries.bin.gz',
  '0e5bf8313afa3be9d67baf5dfd1f285f56fcfed5f4af957571539c9cdfc0d82d', 1024 * 1024);
const report = JSON.parse(unzip(dir + 'report.json.gz', 2 * 1024 * 1024));
const cross = JSON.parse(read(dir + 'crosscheck.json'));
const stages = JSON.parse(artifacts['stages.json']);
const poison = bytes => { for (let i = 0; i < bytes.length; i += 4) assert.equal(bytes.readUInt32LE(i), 0x7fc0a111); };
function flags(value) {
  if (!value || typeof value !== 'object') return;
  for (const [key, item] of Object.entries(value)) {
    if (key === 'canRejectRay' || /Certificate$|Accepted$/.test(key)) assert.equal(item, false, key);
    flags(item);
  }
}
function roots(bytes) {
  assert.equal(bytes.length, 64);
  let hits = 0;
  cohort.results.forEach((ray, i) => { assert.equal(bytes.readFloatLE(i * 4), ray.expectedRoot); hits += Number(ray.expectedRoot > 0); });
  assert.equal(hits, 4); poison(bytes.subarray(48));
}
function rawOverlap(stats, steps) {
  assert.equal(stats.length, 256); assert.equal(steps.length, 393280);
  poison(stats.subarray(192)); poison(steps.subarray(12 * 2048 * 16));
  const sums = { all: [0, 0, 0], misses: [0, 0, 0], hits: [0, 0, 0] };
  let positiveBoundEscapes = 0;
  const rows = cohort.results.map((ray, i) => {
    const calls = stats.readUInt32LE(i * 16), loops = stats.readUInt32LE(i * 16 + 4), events = stats.readUInt32LE(i * 16 + 8);
    assert.equal(calls, 1); assert.ok(loops <= 1024); assert.equal(events, loops + 1);
    assert.equal(stats.readUInt32LE(i * 16 + 12), 0);
    assert.equal(loops, oldStats.readUInt32LE(ray.index * 16 + 4));
    assert.equal(model.segments.rays[i].queryIndex, ray.index);
    let positives = 0;
    for (let event = 0; event < events; event++) {
      const at = (i * 2048 + event) * 16;
      const [t, field, kind, pad] = [0, 1, 2, 3].map(lane => steps.readFloatLE(at + lane * 4));
      assert.ok([t, field, kind, pad].every(Number.isFinite)); assert.ok(t >= 0);
      assert.equal(pad, 0); assert.equal(kind, event === 0 ? 0 : 1);
      const leaves = model.segments.rays[i].bounds.filter(leaf => leaf.interval[0] <= t && t <= leaf.interval[1]);
      assert.ok(leaves.length > 0);
      const positive = leaves.filter(leaf => leaf.positiveInModel);
      if (positive.length) {
        positives++;
        assert.ok(field > Math.max(.05, Math.abs(t) * 1e-6));
        for (const leaf of positive) positiveBoundEscapes += Number(field < leaf.field[0] || field > leaf.field[1]);
      }
    }
    poison(steps.subarray((i * 2048 + events) * 16, (i + 1) * 2048 * 16));
    for (const key of ['all', ray.expectedRoot < 0 ? 'misses' : 'hits']) {
      sums[key][0] += loops; sums[key][1] += events; sums[key][2] += positives;
    }
    return { queryIndex: ray.index, capturedLoops: loops, observedLoops: loops };
  });
  assert.equal(positiveBoundEscapes, 0);
  assert.deepEqual(sums, { all: [4192, 4204, 2875], misses: [3741, 3749, 2618], hits: [451, 455, 257] });
  return { loopCountsMatch: true, positiveFieldBoundEscapes: positiveBoundEscapes, rows };
}

test('thirteen hardpinned artifacts and canonical/observed stage identity', async () => {
  assert.equal(report.artifacts.length, 13);
  for (const [name, bytes, hash] of pins) {
    assert.equal(artifacts[name].length, bytes); assert.equal(sha(artifacts[name]), hash);
    assert.deepEqual(report.artifacts.find(row => row.name === name), { name, bytes, sha256: hash });
  }
  assert.equal(sha(stages.reference.code), '69a59569559cfde237529e48cd6511d69e5555a3f2296f754e8347087009b2cc');
  assert.equal(sha(stages.observed.code), '25a9e7d67007e8229808fa1527dd572f4f35f440315eaf5df739c036a9ead837');
  const loaded = await loadRayTransport('specular');
  assert.deepEqual(buildReliefStepObserverStage(stages.reference, loaded.window.EngineWgslModuleSelector), stages.observed);
  assert.equal(stages.observed.manifest.sourceSHA256, sha(stages.reference.code));
  flags(stages.observed.manifest); flags(report); flags(model);
  assert.equal(report.timestamps, false); assert.equal(report.ok, true); assert.deepEqual(report.errors, []);
});

test('selected queries and all roots match pinned cohort and reference bytes', () => {
  cohort.results.forEach((ray, i) => assert.deepEqual(artifacts['queries.bin'].subarray(i * 32, (i + 1) * 32), oldQueries.subarray(ray.index * 32, (ray.index + 1) * 32)));
  roots(artifacts['reference-roots.bin']); roots(artifacts['normal-roots.bin']);
  assert.deepEqual(artifacts['normal-roots.bin'], artifacts['reference-roots.bin']);
});

test('raw event counts, prior loops, positive field containment and poison independently crosscheck', () => {
  assert.deepEqual(rawOverlap(artifacts['normal-stats.bin'], artifacts['normal-steps.bin']), cross);
});

test('zero-direction and omitted controls retain exact unused storage and root poison', () => {
  for (let i = 0; i < 12; i++) {
    const original = artifacts['queries.bin'].subarray(i * 32, (i + 1) * 32);
    const changed = artifacts['changed-queries.bin'].subarray(i * 32, (i + 1) * 32);
    assert.deepEqual(changed.subarray(0, 16), original.subarray(0, 16));
    assert.deepEqual(changed.subarray(28), original.subarray(28));
    for (const offset of [16, 20, 24]) assert.equal(changed.readUInt32LE(offset), 0);
    assert.equal(artifacts['changed-roots.bin'].readFloatLE(i * 4), -1);
    assert.deepEqual([...Array(4)].map((_, lane) => artifacts['changed-stats.bin'].readUInt32LE(i * 16 + lane * 4)), [1, 0, 0, 0]);
  }
  poison(artifacts['changed-roots.bin'].subarray(48)); poison(artifacts['changed-stats.bin'].subarray(192));
  poison(artifacts['changed-steps.bin']);
  for (const type of ['roots', 'stats', 'steps']) poison(artifacts['omitted-' + type + '.bin']);
});

test('single analyzer replay agrees with retained report; not a timing or rejection claim', () => {
  const replay = analyzeReliefStepOverlap(model, artifacts['normal-stats.bin'], artifacts['normal-steps.bin']);
  assert.deepEqual(replay, report.overlap);
  for (const key of ['all', 'misses', 'hits']) {
    assert.equal(replay[key].outsideEvents, 0); assert.equal(replay[key].unsafePositiveEvents, 0);
  }
  assert.match(replay.interpretation, /NOT skipped GPU work, timing/); flags(replay);
});

test('rehashed semantic mutants fail kind, tail, overflow, roots, counts and certificate checks', () => {
  const mutate = (name, edit, verify) => {
    const copy = Buffer.from(artifacts[name]); edit(copy);
    const refreshedManifest = { name, bytes: copy.length, sha256: sha(copy) };
    assert.notEqual(refreshedManifest.sha256, sha(artifacts[name]));
    assert.throws(() => verify(copy));
  };
  const stats = artifacts['normal-stats.bin'], steps = artifacts['normal-steps.bin'];
  mutate('normal-steps.bin', b => b.writeFloatLE(1, 8), b => rawOverlap(stats, b));
  mutate('normal-steps.bin', b => b.writeUInt32LE(0, b.length - 4), b => rawOverlap(stats, b));
  mutate('normal-stats.bin', b => b.writeUInt32LE(1, 12), b => rawOverlap(b, steps));
  mutate('normal-stats.bin', b => b.writeUInt32LE(513, 8), b => rawOverlap(b, steps));
  mutate('normal-roots.bin', b => b.writeFloatLE(-2, 0), roots);
  const forged = structuredClone(report); forged.overlap.rows[0].fieldCertificate = true;
  assert.throws(() => flags(forged));
});
