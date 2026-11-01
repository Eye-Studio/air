import test from 'node:test';
import assert from 'node:assert/strict';
import { omitLocalTerrainForAttribution, summarizeTerrainLocalCost } from '../tools/terrain-local-cost-attribution.mjs';
import { selectCapturedBodyRows } from '../tools/terrain-captured-body-cost.mjs';
import { summarizeTerrainBodyLoops } from '../tools/terrain-body-loop-diagnostic.mjs';

const STAMP = 0x12345678;
const MARKER = 0x544d4231;
const CALL = '  let terrain = intersectTerrainPatch(ro, rd, terrainMinT, 1.0e12);';
const bits = value => {
  const bytes = Buffer.alloc(4);
  bytes.writeFloatLE(value);
  return bytes.readUInt32LE();
};

function localCorpus() {
  const words = [0, 1].flatMap(i => [12, 0, 1, 0, 1, 12, 1, 0].map(bits).concat(i, i, STAMP, MARKER));
  const comparisonWords = [...words];
  comparisonWords[0] = bits(-1);
  comparisonWords[5] = bits(-1);
  return {
    reference: { count: 2, rows: [{ name: 'captured-expand' }, { name: 'miss' }], ablation: 'omit-resident-terrain-only', scope: 'Synthetic unit corpus only' },
    report: {
      status: 'PASS', errors: [], completionRecords: 2, words, comparisonWords,
      timing: { batch: 8, samples: 16, warmup: 4, medianPerDispatchMs: [10, 9.95],
        rawMs: [Array(16).fill(80), Array(16).fill(79.6)],
        order: Array.from({ length: 16 }, (_, i) => [i % 2, 1 - i % 2]) },
    },
  };
}
const localSummary = ({ report, reference }, stamp = STAMP) => summarizeTerrainLocalCost(report, reference, stamp);

test('local omission replaces exactly two calls and preserves surrounding source', () => {
  const source = `before\n${CALL}\nbetween\n${CALL}\nafter`;
  assert.equal(omitLocalTerrainForAttribution(source), 'before\n  let terrain = vec4f(-1.0);\nbetween\n  let terrain = vec4f(-1.0);\nafter');
  for (const drift of ['', CALL, `${source}\n${CALL}`, source.replace('terrainMinT', '0.0'), `${source}\n// prefixBodySkipped`]) {
    assert.throws(() => omitLocalTerrainForAttribution(drift), /Local attribution source drift/);
  }
});

test('local summary counts changed words and rows without claiming equivalence or scene performance', () => {
  const data = localCorpus();
  const before = structuredClone(data);
  assert.deepEqual(localSummary(data), {
    status: 'MEASURED_ABLATION', count: 2, changedRows: 1, differences: 2,
    canonicalMs: 10, omittedLocalMs: 9.95, reductionFraction: 1 - 9.95 / 10,
    geometryEquivalent: false, scenePerformanceAccepted: false, scope: data.reference.scope,
  });
  assert.deepEqual(data, before);
  data.report.comparisonWords[12] = bits(13);
  assert.equal(localSummary(data).changedRows, 2);
  assert.equal(localSummary(data).differences, 3);
  data.report.timing.medianPerDispatchMs = [10, 11];
  assert.ok(localSummary(data).reductionFraction < 0);
});

const completionMutations = [
  d => { d.report.status = 'FAIL'; },
  d => { d.report.errors = ['synthetic failure']; },
  d => { delete d.report.errors; },
  d => { d.report.completionRecords--; },
  d => { d.report.words.pop(); },
  d => { d.report.comparisonWords.push(0); },
  d => { d.reference.ablation = 'other'; },
  d => { d.reference.count = 0; },
  d => { d.reference.count = 1.5; },
  d => { d.reference.rows.pop(); },
];
completionMutations.forEach((mutate, i) => test(`local completion/shape rejection ${i}`, () => {
  const data = localCorpus(); mutate(data);
  assert.throws(() => localSummary(data), /Attribution completion\/shape/);
}));

test('local resource stamp must be an unsigned integer', () => {
  for (const stamp of [-1, 2 ** 32, 0.5, NaN, Infinity, undefined]) {
    const { report, reference } = localCorpus();
    assert.throws(() => summarizeTerrainLocalCost(report, reference, stamp), /Attribution completion\/shape/);
  }
});

for (const side of ['words', 'comparisonWords']) {
  test(`local ${side} rejects bad markers, non-u32 words, nonfinite floats and nonzero control`, () => {
    const mutations = [
      ...[8, 9, 10, 11].map(column => words => { words[12 + column] ^= 1; }),
      ...[-1, 2 ** 32, 0.5, NaN].map(value => words => { words[0] = value; }),
      ...Array.from({ length: 8 }, (_, column) => [NaN, Infinity, -Infinity].map(value => words => { words[column] = bits(value); })).flat(),
      words => { words[7] = bits(1); },
    ];
    for (const mutate of mutations) {
      const data = localCorpus(); mutate(data.report[side]);
      assert.throws(() => localSummary(data), /Attribution row\/marker/);
    }
  });
}

test('local identical outputs are nondiscriminating', () => {
  const data = localCorpus(); data.report.comparisonWords = [...data.report.words];
  assert.throws(() => localSummary(data), /Nondiscriminating attribution/);
});

test('local paired timing rejects shape, sample controls, nonfinite/zero values and wrong order', () => {
  const mutations = [
    t => { t.batch++; }, t => { t.samples--; }, t => { t.warmup--; },
    t => { t.medianPerDispatchMs.pop(); }, t => { t.rawMs.pop(); },
    t => { t.rawMs[0].pop(); }, t => { t.order.pop(); },
    t => { t.order[0] = [1, 0]; }, t => { t.order[1] = [0, 1]; },
    t => { t.order[0].push(0); },
    ...[NaN, Infinity, -Infinity, 0, -1].flatMap(value => [
      t => { t.medianPerDispatchMs[0] = value; },
      t => { t.medianPerDispatchMs[1] = value; },
      t => { t.rawMs[0][3] = value; }, t => { t.rawMs[1][15] = value; },
    ]),
  ];
  for (const mutate of mutations) {
    const data = localCorpus(); mutate(data.report.timing);
    assert.throws(() => localSummary(data), /Attribution paired timing/);
  }
  const data = localCorpus(); delete data.report.timing;
  assert.throws(() => localSummary(data), /Attribution paired timing/);
});

function capturedCorpus(count = 35) {
  const total = count + 2;
  return {
    reference: { cost: true, count: total, capturedExpandCount: count,
      rows: Array.from({ length: total }, (_, i) => ({ name: i < count ? 'captured-expand' : 'synthetic', ordinal: i })) },
    files: {
      'rays.bin': Buffer.from(Array.from({ length: total * 48 }, (_, i) => i % 251)),
      'fixture.json': Buffer.from(JSON.stringify({ code: 'unchanged', comparisonCode: 'unchanged comparison',
        buffers: [{ id: 'input', size: 123 }, { id: 'result', size: total * 48 }],
        outputBytes: total * 48, dispatch: [99, 1, 1], completion: { strideWords: 12 } })),
      'uniforms.bin': Buffer.from([1, 2, 3]),
    },
  };
}

test('captured cohort mutates only expected metadata and preserves exact ray prefix bytes', () => {
  for (const count of [1, 32, 35]) {
    const data = capturedCorpus(count), files = data.files, reference = data.reference;
    const rays = Buffer.from(files['rays.bin']), uniforms = files['uniforms.bin'];
    const original = JSON.parse(files['fixture.json']);
    assert.equal(selectCapturedBodyRows(data), data);
    assert.equal(data.files, files); assert.equal(data.reference, reference);
    assert.equal(reference.count, count); assert.equal(reference.rows.length, count);
    assert.equal(reference.cohort, 'captured-expand');
    assert.deepEqual(reference.rows.map(row => row.ordinal), Array.from({ length: count }, (_, i) => i));
    assert.match(reference.scope, /NOT full stage\/frame cost or FPS/);
    assert.deepEqual(files['rays.bin'], rays.subarray(0, count * 48));
    assert.equal(files['uniforms.bin'], uniforms);
    assert.deepEqual(JSON.parse(files['reference.json']), reference);
    assert.deepEqual(JSON.parse(files['fixture.json']), { ...original,
      buffers: [original.buffers[0], { id: 'result', size: count * 48 }],
      outputBytes: count * 48, dispatch: [Math.ceil(count / 32), 1, 1] });
  }
});

test('captured cohort rejects count, cost, placement and ray-size drift before mutation', () => {
  const mutations = [
    d => { d.reference.cost = false; },
    ...[0, -1, 1.5, NaN, Infinity, 37, 38].map(value => d => { d.reference.capturedExpandCount = value; }),
    d => { d.reference.rows[0].name = 'synthetic'; },
    d => { d.reference.rows[36].name = 'captured-expand'; },
    d => { d.files['rays.bin'] = d.files['rays.bin'].subarray(1); },
  ];
  for (const mutate of mutations) {
    const data = capturedCorpus(); mutate(data);
    const before = structuredClone(data);
    assert.throws(() => selectCapturedBodyRows(data), /Captured body cohort drift/);
    assert.deepEqual(structuredClone(data), before);
  }
});

function loopCorpus() {
  return {
    reference: { count: 3, rows: [{ name: 'captured-expand' }, { name: 'miss' }, { name: 'captured-expand' }], scope: 'Synthetic iteration counts only' },
    report: { status: 'PASS', errors: [], completionRecords: 3,
      words: [[3, 0, 4, 8], [0, 0, 0, 0], [5, 2, 6, 9]].flatMap((counts, i) =>
        [...Array(8).fill(bits(0)), i, i, STAMP, MARKER, ...counts]) },
  };
}
const loopSummary = ({ report, reference }) => summarizeTerrainBodyLoops(report, reference, STAMP);

test('loop summary aggregates counts/maxima by kind and preserves fixed-row attribution', () => {
  const data = loopCorpus(), before = structuredClone(data);
  assert.deepEqual(loopSummary(data), {
    byKind: {
      'captured-expand': { count: 2, rootSteps: 8, fixedSteps: 2, ddaSteps: 10, fieldCalls: 17, maxRootSteps: 5 },
      miss: { count: 1, rootSteps: 0, fixedSteps: 0, ddaSteps: 0, fieldCalls: 0, maxRootSteps: 0 },
    },
    fixedRows: [{ row: 2, kind: 'captured-expand', counts: [5, 2, 6, 9] }],
    timingAccepted: false, scope: data.reference.scope,
  });
  assert.deepEqual(data, before);
  data.report.words[2 * 16 + 13] = 0;
  assert.deepEqual(loopSummary(data).fixedRows, []);
});

test('loop completion rejects incomplete reports and output shapes', () => {
  for (const mutate of [d => { d.report.status = 'FAIL'; }, d => { d.report.errors.push('error'); },
    d => { delete d.report.errors; }, d => { d.report.completionRecords--; },
    d => { d.reference.rows.pop(); }, d => { d.report.words.pop(); }, d => { d.report.words.push(0); }]) {
    const data = loopCorpus(); mutate(data);
    assert.throws(() => loopSummary(data), /Body loop completion/);
  }
});

test('loop rows reject marker drift and invalid integer/count controls', () => {
  for (const column of [8, 9, 10, 11, 12, 13, 14, 15]) {
    const values = column < 12 ? [99] : [-1, 0.5, NaN, Infinity, 2 ** 24, 2 ** 32];
    for (const value of values) {
      const data = loopCorpus(); data.report.words[16 + column] = value;
      assert.throws(() => loopSummary(data), /Body loop row/);
    }
  }
  const data = loopCorpus(); data.report.words[12] = 2 ** 24 - 1;
  assert.equal(loopSummary(data).byKind['captured-expand'].maxRootSteps, 2 ** 24 - 1);
});

test('reject repaired validator holes: cohort row count and loop numeric/control semantics', () => {
  const cohort = capturedCorpus(); cohort.reference.rows.pop();
  assert.throws(() => selectCapturedBodyRows(cohort), /cohort drift/);
  const loops = loopCorpus();
  loops.report.words[0] = bits(NaN);
  assert.throws(() => loopSummary(loops), /Body loop row/);
  loops.report.words[0] = bits(0);
  loops.report.words[13] = 4;
  assert.throws(() => loopSummary(loops), /Body loop row/);
  assert.throws(() => loopSummary({ reference: { count: 0, rows: [] },
    report: { status: 'PASS', errors: [], completionRecords: 0, words: [] } }), /Body loop completion/);
});
