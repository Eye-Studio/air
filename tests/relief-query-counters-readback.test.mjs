import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { analyzeReliefQueryCounters } from '../tools/relief-query-counters.mjs';

// Fixed retained bytes only: these tests are not runtime attestation or occupancy evidence.
const evidence = new URL('../docs/evidence/relief-query-counters-20261106/', import.meta.url);
const report = JSON.parse(readFileSync(new URL('report.json', evidence)));
const count = 11463, poison = 0x7fc0a111;
const rootSHA = '0437efddd1601369ce2b47914124049f228e7bc14c2576ae0935bb5e29d8ed36';
const querySHA = '0e5bf8313afa3be9d67baf5dfd1f285f56fcfed5f4af957571539c9cdfc0d82d';
const fixed = {
  'root.bin': [45852, rootSHA],
  'countedRoot.bin': [45852, rootSHA],
  'queries.bin': [366816, querySHA],
  'countedRoot-stats.bin': [183472, 'c986f613fe74cff3ed06d7a971338cc016d8f8aa4f545266159e58ce130938bb'],
  'countedRoot-changed-stats.bin': [183472, '1136ed43c415c0cb81e19f8dbd30d6b56b1cff78775e06a06056de421c70c3e1'],
  'countedRoot-changed.bin': [45852, '1f74a1230f3ed7ed3c67d952bd47499640ce7cbf5784c52d339c45d98192bf9f'],
  'countedRoot-omitted-stats.bin': [183472, '0e6a81c09e5a7d5866453bac17efa7e7c7a7b2d71d58f3132a5d4e18991331bd'],
  'countedRoot-omitted.bin': [45852, 'f4a8cc0f15f64d6acc3723c04ff5a867fd4345321420030595f179a67a6457fd'],
};
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const buffers = Object.fromEntries(Object.keys(fixed).map(name => [name,
  gunzipSync(readFileSync(new URL(name + '.gz', evidence)), { maxOutputLength: 400000 })]));
const laneNames = ['rootCalls', 'rootLoopSteps', 'erpRowVisits', 'pointRowVisits'];
const accepted = object => {
  if (!object || typeof object !== 'object') return;
  for (const [key, value] of Object.entries(object)) {
    if (/Accepted$/.test(key)) assert.equal(value, false, 'acceptance remains false: ' + key);
    else if (value && typeof value === 'object') accepted(value);
  }
};

function distribution(rows) {
  const lanes = {};
  for (let lane = 0; lane < 4; lane++) {
    const ordered = rows.map(row => row[lane]).sort((a, b) => a - b);
    lanes[laneNames[lane]] = { sum: ordered.reduce((a, b) => a + b, 0),
      max: ordered.at(-1) ?? 0, p50: ordered.length ? ordered[Math.ceil(ordered.length / 2) - 1] : 0,
      p95: ordered.length ? ordered[Math.ceil(ordered.length * 0.95) - 1] : 0 };
  }
  const rootStepsHistogram = {};
  for (const row of rows) rootStepsHistogram[row[1]] = (rootStepsHistogram[row[1]] ?? 0) + 1;
  return { lanes, rootStepsHistogram };
}

// This decoder deliberately does not call the tool under test.
function rawDecode(stats, roots) {
  const rows = [], hits = [], misses = [];
  let positiveRoots = 0;
  for (let i = 0; i < count; i++) {
    const root = roots.readFloatLE(i * 4);
    assert.ok(Number.isFinite(root), 'finite root');
    const row = [0, 1, 2, 3].map(lane => stats.readUInt32LE(i * 16 + lane * 4));
    assert.equal(row[0], 1, 'one root call per fixed-fixture query');
    assert.ok(row[1] <= 1024, 'root step bound');
    assert.ok(row[2] <= 12 * (row[1] + 1) && row[3] <= 12 * (row[1] + 1), 'row visit bounds');
    rows.push(row); (root >= 0 ? hits : misses).push(row);
    positiveRoots += Number(root > 0);
  }
  for (let offset = count * 16; offset < stats.length; offset += 4) assert.equal(stats.readUInt32LE(offset), poison, 'stats tail poison');
  const all = distribution(rows);
  const packetUtilization = [32, 64].map(width => {
    const maxima = [];
    for (let start = 0; start < count; start += width) {
      let maximum = 0;
      for (let i = start; i < Math.min(count, start + width); i++) maximum = Math.max(maximum, rows[i][1]);
      maxima.push(maximum);
    }
    const sumBlockMax = maxima.reduce((a, b) => a + b, 0), denominator = sumBlockMax * width;
    return { width, groups: maxima.length, paddedLaneSlots: maxima.length * width,
      sumSteps: all.lanes.rootLoopSteps.sum, sumBlockMax, denominator,
      utilization: denominator ? all.lanes.rootLoopSteps.sum / denominator : null };
  });
  return { count, tailRecords: 4, totals: laneNames.map(name => all.lanes[name].sum), ...all,
    hits: { count: hits.length, ...distribution(hits) }, misses: { count: misses.length, ...distribution(misses) },
    positiveRoots, packetUtilization };
}
const numeric = summary => Object.fromEntries(['count', 'tailRecords', 'totals', 'lanes', 'rootStepsHistogram',
  'hits', 'misses', 'positiveRoots', 'packetUtilization'].map(key => [key, summary[key]]));

function verify(r = report, b = buffers) {
  assert.equal(r.ok, true); assert.deepEqual(r.errors, []);
  assert.equal(r.queryCounters, true); assert.equal(r.queries, count); assert.equal(r.positiveRoots, 5719);
  assert.equal(r.rootSha256, rootSHA); assert.equal(r.timestamps, false); assert.deepEqual(r.samples, []);
  assert.equal(r.fieldBytes, 20635844);
  assert.equal(r.fieldSha256, '1a76f94b9a178bb843e4c7945ddbd12caf17963be0081d92b962599d6e82d54b');
  assert.equal(r.performanceAccepted, false); assert.equal(r.fullSceneAccepted, false); accepted(r);
  assert.ok(Array.isArray(r.artifacts)); assert.equal(r.artifacts.length, 8, 'eight artifacts');
  assert.deepEqual(r.artifacts.map(a => a?.name).sort(), Object.keys(fixed).sort(), 'eight exact artifact names');
  assert.deepEqual(Object.keys(b).sort(), Object.keys(fixed).sort(), 'eight exact artifact buffers');
  for (const artifact of r.artifacts) {
    const [extent] = fixed[artifact.name], bytes = b[artifact.name];
    assert.ok(Buffer.isBuffer(bytes), 'artifact Buffer type');
    assert.equal(artifact.bytes, extent, 'fixed artifact extent'); assert.equal(bytes.length, extent, 'raw artifact extent');
    assert.equal(artifact.sha256, sha(bytes), 'artifact manifest digest');
  }
  assert.ok(b['root.bin'].equals(b['countedRoot.bin']), 'full root identity');
  for (let i = 0; i < count; i++) {
    for (const byte of [0, 4, 8, 16, 20, 24]) assert.ok(Number.isFinite(b['queries.bin'].readFloatLE(i * 32 + byte)), 'finite query component');
    assert.equal(b['countedRoot-changed.bin'].readUInt32LE(i * 4), 0xbf800000, 'changed root exact -1');
    assert.equal(b['countedRoot-omitted.bin'].readUInt32LE(i * 4), poison, 'omitted root poison');
  }
  for (let offset = 0; offset < b['countedRoot-omitted-stats.bin'].length; offset += 4) {
    assert.equal(b['countedRoot-omitted-stats.bin'].readUInt32LE(offset), poison, 'omitted stats poison');
  }
  const main = rawDecode(b['countedRoot-stats.bin'], b['countedRoot.bin']);
  const changed = rawDecode(b['countedRoot-changed-stats.bin'], b['countedRoot-changed.bin']);
  assert.deepEqual(main.totals, [11463, 196625, 52508, 326496], 'fixed main totals');
  assert.deepEqual(main.hits.lanes.rootLoopSteps, { sum: 17884, max: 229, p50: 2, p95: 6 });
  assert.deepEqual(main.misses.lanes.rootLoopSteps, { sum: 178741, max: 995, p50: 16, p95: 102 });
  assert.deepEqual(main.lanes.rootLoopSteps, { sum: 196625, max: 995, p50: 10, p95: 58 });
  assert.deepEqual(laneNames.map(name => main.hits.lanes[name].sum), [5719, 17884, 0, 94412]);
  assert.deepEqual(laneNames.map(name => main.misses.lanes[name].sum), [5744, 178741, 52508, 232084]);
  assert.equal(main.hits.count, 5719); assert.equal(main.misses.count, 5744); assert.equal(main.positiveRoots, 5719);
  assert.deepEqual(changed.totals, [11463, 0, 0, 0], 'zero-direction totals');
  assert.equal(changed.hits.count, 0); assert.equal(changed.misses.count, count);
  assert.deepEqual(numeric(r.analysis), main, 'report vs independent raw main decoder');
  assert.deepEqual(numeric(r.changedAnalysis), changed, 'report vs independent raw control decoder');
  const toolMain = analyzeReliefQueryCounters(b['countedRoot-stats.bin'], b['countedRoot.bin']);
  const toolChanged = analyzeReliefQueryCounters(b['countedRoot-changed-stats.bin'], b['countedRoot-changed.bin']);
  assert.deepEqual(numeric(toolMain), main, 'tool vs independent raw main decoder');
  assert.deepEqual(numeric(toolChanged), changed, 'tool vs independent raw control decoder');
  accepted(toolMain); accepted(toolChanged);
  assert.match(toolMain.packetInterpretation, /arithmetic proxy; NOT measured hardware occupancy or runtime cost/);
  // Last, pins catch plausible redistribution even if sums and metadata are forged together.
  for (const [name, [, pin]] of Object.entries(fixed)) assert.equal(sha(b[name]), pin, 'fixed byte pin: ' + name);
  return { main, changed };
}

function mutate(edits) {
  const r = structuredClone(report), b = { ...buffers };
  for (const [name, edit] of edits) {
    b[name] = Buffer.from(b[name]); edit(b[name]);
    const artifact = r.artifacts.find(a => a.name === name);
    artifact.bytes = b[name].length; artifact.sha256 = sha(b[name]);
  }
  return [r, b];
}
const word = (name, offset, value) => [name, bytes => bytes.writeUInt32LE(value, offset)];

test('eight pinned retained artifacts independently reproduce root identity, counts, splits and controls', () => {
  const result = verify();
  assert.deepEqual(result.main.totals, [11463, 196625, 52508, 326496]);
  assert.deepEqual(result.changed.totals, [11463, 0, 0, 0]);
});

for (const [name, [extent]] of Object.entries(fixed)) {
  test(`${name}: strict raw type, extent and manifest digest`, () => {
    for (const bad of [undefined, new Uint8Array(buffers[name]), Buffer.alloc(0)]) {
      assert.throws(() => verify(report, { ...buffers, [name]: bad }), /type|extent/);
    }
    for (const delta of [-4, 4]) {
      const r = structuredClone(report), b = { ...buffers };
      b[name] = delta < 0 ? b[name].subarray(0, extent + delta) : Buffer.concat([b[name], Buffer.alloc(delta)]);
      Object.assign(r.artifacts.find(a => a.name === name), { bytes: b[name].length, sha256: sha(b[name]) });
      assert.throws(() => verify(r, b), /extent/);
    }
    const r = structuredClone(report); r.artifacts.find(a => a.name === name).sha256 = '0'.repeat(64);
    assert.throws(() => verify(r), /digest/);
  });
}

test('missing, duplicated, renamed and extra manifest artifacts cannot pass', () => {
  for (const edit of [r => r.artifacts.pop(), r => r.artifacts.push(r.artifacts[0]),
    r => { r.artifacts[0] = r.artifacts[1]; }, r => { r.artifacts[0].name = '../foreign.bin'; }]) {
    const r = structuredClone(report); edit(r); assert.throws(() => verify(r), /eight/);
  }
  assert.throws(() => verify(report, { ...buffers, foreign: Buffer.alloc(0) }), /eight/);
});

test('rehashing both matching root outputs cannot hide nonfinite or finite root mutations', () => {
  for (const bits of [0x7f800000, 0xff800000, poison, 0x3f800000]) {
    assert.throws(() => verify(...mutate([word('root.bin', 0, bits), word('countedRoot.bin', 0, bits)])),
      /finite root|fixed .*totals|decoder|fixed byte pin/);
  }
  assert.throws(() => verify(...mutate([word('queries.bin', 0, 0x7f800000)])), /finite query/);
  assert.throws(() => verify(...mutate([word('queries.bin', 0, 0x3f800000)])), /fixed byte pin/);
});

test('rehashing controls cannot hide -Infinity, finite nonmiss, omitted writes or mutated tail words', () => {
  for (const bits of [0xff800000, 0xc0000000, 0x00000000]) {
    assert.throws(() => verify(...mutate([word('countedRoot-changed.bin', 0, bits)])), /exact -1/);
  }
  assert.throws(() => verify(...mutate([word('countedRoot-omitted.bin', 0, 0xbf800000)])), /omitted root poison/);
  assert.throws(() => verify(...mutate([word('countedRoot-omitted-stats.bin', 0, 1)])), /omitted stats poison/);
  for (const name of ['countedRoot-stats.bin', 'countedRoot-changed-stats.bin', 'countedRoot-omitted-stats.bin']) {
    for (const offset of [count * 16, (count + 4) * 16 - 4]) {
      assert.throws(() => verify(...mutate([word(name, offset, 0)])), /tail poison|omitted stats poison/);
    }
  }
});

test('rehashing impossible and plausible counter mutations cannot replace the fixed observations', () => {
  for (const [offset, bits] of [[0, 2], [4, 1025], [8, 0xffffffff], [12, poison]]) {
    assert.throws(() => verify(...mutate([word('countedRoot-stats.bin', offset, bits)])), /root call|step bound|row visit bounds/);
  }
  assert.throws(() => verify(...mutate([word('countedRoot-changed-stats.bin', 4, 1)])), /zero-direction totals/);
  const [r, b] = mutate([['countedRoot-stats.bin', bytes => {
    // Swap complete records: preserves all aggregate histograms and totals.
    const first = Buffer.from(bytes.subarray(0, 16));
    const firstHit = buffers['countedRoot.bin'].readFloatLE(0) >= 0;
    let other = 1;
    while (other < count && (bytes.subarray(other * 16, other * 16 + 16).equals(first)
      || (buffers['countedRoot.bin'].readFloatLE(other * 4) >= 0) !== firstHit)) other++;
    assert.ok(other < count, 'distinct same-hit-class counter record exists');
    bytes.copy(bytes, 0, other * 16, other * 16 + 16); first.copy(bytes, other * 16);
  }]]);
  const forged = rawDecode(b['countedRoot-stats.bin'], b['countedRoot.bin']);
  // Recompute the claimed split too; independent fixed byte pin still rejects.
  Object.assign(r.analysis, forged);
  assert.throws(() => verify(r, b), /fixed byte pin/);
});

test('failed metadata, summaries and acceptance claims cannot substitute for raw-byte checks', () => {
  for (const edit of [r => { r.ok = false; }, r => { r.errors = ['error']; }, r => { r.queries--; },
    r => { r.rootSha256 = '0'.repeat(64); }, r => { r.timestamps = true; }, r => { r.samples = [1]; },
    r => { r.analysis.totals[1]++; }, r => { r.analysis.lanes.rootLoopSteps.p95++; },
    r => { r.analysis.packetUtilization[0].denominator--; }, r => { r.changedAnalysis.totals[1] = 1; },
    r => { r.performanceAccepted = true; }, r => { r.analysis.qualityAccepted = true; },
    r => { r.changedAnalysis.fullSceneAccepted = true; }]) {
    const r = structuredClone(report); edit(r); assert.throws(() => verify(r));
  }
  const r = structuredClone(report); r.label = 'not occupancy or cost evidence';
  assert.deepEqual(verify(r), verify());
});
