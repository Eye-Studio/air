import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyTerrainMaskBodyReport } from '../tools/terrain-mask-body-gpu-fixture.mjs';

const MARKER = 0x544d4231;
const RESOURCE_STAMP = 0x12345678;
const check = (report, reference) => verifyTerrainMaskBodyReport(report, reference, { resourceStamp: RESOURCE_STAMP });
const bits = value => {
  const bytes = Buffer.alloc(4);
  bytes.writeFloatLE(value);
  return bytes.readUInt32LE();
};

function corpus() {
  const reference = {
    count: 3, omitCandidate: false, scope: 'Synthetic verifier unit corpus',
    rows: [
      { name: 'terrain-hit', mustSkip: true },
      { name: 'body-hit', mustFallback: true },
      { name: 'miss', mustFallback: true },
    ],
  };
  const values = [
    [12, 0, 1, 0, 1, 12, 1, 0],
    [24, 1, 0, 0, 0, 24, 0, 0],
    [-1, 0, 0, 0, 0, -1, 0, 0],
  ];
  const words = values.flatMap((row, i) => [...row.map(bits), i, i, RESOURCE_STAMP, MARKER]);
  const comparisonWords = [...words];
  comparisonWords[7] = bits(2);
  return {
    reference,
    report: { status: 'PASS', errors: [], completionRecords: 3, words, comparisonWords },
  };
}

test('exact numeric/ownership words pass with only the skip witness excluded', () => {
  const { report, reference } = corpus();
  assert.deepEqual(check(report, reference), {
    status: 'PASS', differences: 0, firstDifference: null,
    skippedRows: 1, fallbackRows: 2, hits: 2, misses: 1,
    scope: reference.scope, timingAccepted: false, portableCertificateAccepted: false,
  });
});

for (const column of [0, 1, 2, 3, 4, 5, 6]) {
  test(`candidate mismatch in compared word ${column} returns FAIL`, () => {
    const { report, reference } = corpus();
    report.comparisonWords[column] = bits(0.5);
    const result = check(report, reference);
    assert.equal(result.status, 'FAIL');
    assert.equal(result.differences, 1);
    assert.equal(result.firstDifference.row, 0);
    assert.equal(result.firstDifference.column, column);
    assert.equal(result.firstDifference.kind, 'terrain-hit');
  });
}

for (const side of ['words', 'comparisonWords']) {
  for (let column = 0; column < 8; column++) {
    for (const value of [NaN, Infinity, -Infinity]) {
      test(`${side} word ${column} rejects ${value}`, () => {
        const { report, reference } = corpus();
        report[side][12 + column] = bits(value);
        assert.throws(() => check(report, reference), /row marker\/numerics/);
      });
    }
  }
  for (const column of [8, 9, 10, 11]) {
    test(`${side} rejects invalid row/stamp word ${column}`, () => {
      const { report, reference } = corpus();
      report[side][12 + column] = 0;
      assert.throws(() => check(report, reference), /row marker\/numerics/);
    });
  }
  for (const value of [-1, 0x100000000, 1.5, NaN]) {
    test(`${side} rejects non-u32 word ${value}`, () => {
      const { report, reference } = corpus();
      report[side][10] = value;
      assert.throws(() => check(report, reference), /shape\/completion/);
    });
  }
}

const invalidReports = {
  status: report => { report.status = 'FAIL'; },
  errors: report => { report.errors.push('validation error'); },
  'missing errors': report => { delete report.errors; },
  completion: report => { report.completionRecords--; },
  'baseline length': report => { report.words.pop(); },
  'candidate length': report => { report.comparisonWords.pop(); },
  'baseline witness': report => { report.words[7] = bits(2); },
  'partial candidate witness': report => { report.comparisonWords[7] = bits(1); },
  'negative candidate witness': report => { report.comparisonWords[7] = bits(-2); },
  'missing required skip': report => { report.comparisonWords[7] = bits(0); },
  'unexpected fallback skip': report => { report.comparisonWords[19] = bits(2); },
};
for (const [name, mutate] of Object.entries(invalidReports)) {
  test(`rejects ${name}`, () => {
    const { report, reference } = corpus();
    mutate(report);
    assert.throws(() => check(report, reference), /Body|body/);
  });
}

test('omitted candidate control cannot be accepted', () => {
  const { report, reference } = corpus();
  reference.omitCandidate = true;
  for (let i = 0; i < reference.count; i++) {
    report.comparisonWords.splice(i * 12, 8, ...[-1, 0, 0, 0, 0, -1, 0, 0].map(bits));
  }
  assert.throws(() => check(report, reference), /branch witness failed/);
});

for (const missing of ['hits', 'misses', 'skips', 'fallbacks']) {
  test(`rejects corpus without ${missing}`, () => {
    const { report, reference } = corpus();
    for (let i = 0; i < reference.count; i++) {
      if (missing === 'hits' || missing === 'misses') {
        for (const side of ['words', 'comparisonWords']) {
          report[side][i * 12] = bits(missing === 'hits' ? -1 : 1);
        }
        if (missing === 'hits') report.comparisonWords[i * 12 + 7] = bits(0);
      } else {
        reference.rows[i].mustSkip = false;
        reference.rows[i].mustFallback = false;
        report.comparisonWords[i * 12 + 7] = bits(missing === 'skips' ? 0 : 2);
      }
    }
    assert.throws(() => check(report, reference), /Nondiscriminating body corpus/);
  });
}

test('rejects matching but incorrect resource tags in both arms', () => {
  const { report, reference } = corpus();
  for (const side of ['words', 'comparisonWords']) {
    for (let i = 0; i < reference.count; i++) report[side][i * 12 + 10] = RESOURCE_STAMP + 1;
  }
  assert.throws(() => check(report, reference), /row marker\/numerics/);
});

for (const options of [undefined, {}, { resourceStamp: undefined }, { resourceStamp: null },
  ...[-1, 0x100000000, 1.5, NaN, Infinity, '0x12345678'].map(resourceStamp => ({ resourceStamp }))]) {
  test(`rejects absent/invalid expected stamp ${String(options?.resourceStamp)}`, () => {
    const { report, reference } = corpus();
    assert.throws(() => verifyTerrainMaskBodyReport(report, reference, options), /shape\/completion/);
  });
}

const invalidReferences = {
  'missing rows': reference => { delete reference.rows; },
  'missing row': reference => { reference.rows.pop(); },
  'trailing row': reference => { reference.rows.push({ name: 'extra' }); },
  'missing count': reference => { delete reference.count; },
  'zero count': reference => { reference.count = 0; },
  'fractional count': reference => { reference.count = 3.5; },
  'unsafe count': reference => { reference.count = Number.MAX_SAFE_INTEGER + 1; },
};
for (const [name, mutate] of Object.entries(invalidReferences)) {
  test(`rejects reference ${name}`, () => {
    const { report, reference } = corpus();
    mutate(reference);
    assert.throws(() => check(report, reference), /shape\/completion/);
  });
}

test('interior canonical miss accepts fallback but rejects a fabricated skip', () => {
  const { report, reference } = corpus();
  reference.rows[2] = { name: 'interior-grid-miss', mustSkip: true };
  const result = check(report, reference);
  assert.equal(result.status, 'PASS');
  assert.equal(result.skippedRows, 1);
  assert.equal(result.fallbackRows, 2);
  assert.equal(result.misses, 1);
  report.comparisonWords[2 * 12 + 7] = bits(2);
  assert.throws(() => check(report, reference), /branch witness failed/);
});

test('cost mode accepts exact geometry with zero witnesses without accepting timing', () => {
  const { report, reference } = corpus();
  reference.cost = true;
  report.comparisonWords[7] = bits(0);
  assert.deepEqual(check(report, reference), {
    status: 'PASS', differences: 0, firstDifference: null,
    skippedRows: 0, fallbackRows: 3, hits: 2, misses: 1,
    scope: reference.scope, timingAccepted: false, portableCertificateAccepted: false,
  });
});

test('cost mode rejects nonzero witnesses in either arm', () => {
  for (const side of ['words', 'comparisonWords']) {
    for (const value of [1, 2, -2]) {
      const { report, reference } = corpus();
      reference.cost = true;
      report.comparisonWords[7] = bits(0);
      report[side][7] = bits(value);
      assert.throws(() => check(report, reference), /Invalid body skip witness/);
    }
  }
});
