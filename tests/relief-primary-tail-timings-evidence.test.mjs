import test from 'node:test';
import assert from 'node:assert/strict';
import {Buffer} from 'node:buffer';
import {decodeReliefTailTimestamps, summarizeReliefTailTimingSamples}
  from '../tools/relief-primary-tail-timings-evidence.mjs';

const MAX = (1n << 64n) - 1n;
function bytes(values) {
  const result = Buffer.alloc(48);
  values.forEach((value, index) => result.writeBigUInt64LE(value, index * 8));
  return result;
}
function records() {
  return Array.from({length: 40}, (_, index) => {
    const duration = BigInt(index < 12 ? 1000 : index - 11) * 1000000n;
    const start = 1n << 63n;
    return {frame: index + 1, rawTimestamps:
      [start, start + duration, start + duration, start + 3n * duration,
        start + 3n * duration, start + 6n * duration].map(String)};
  });
}

test('decodes little-endian u64 values and subtracts before numeric conversion', () => {
  const values = [MAX - 9n, MAX - 8n, MAX - 7n, MAX - 5n, MAX - 3n, MAX];
  assert.deepEqual(decodeReliefTailTimestamps(bytes(values)), {
    rawTimestamps: values.map(String),
    stagesMs: {prepare: 0.000001, advance: 0.000002, finish: 0.000003},
  });
  assert.deepEqual(decodeReliefTailTimestamps(bytes([0n, 0n, 1n, 1n, 1n, 1n])).stagesMs,
    {prepare: 0, advance: 0, finish: 0});
});

test('rejects wrong byte types, lengths, unwritten data and every ordering violation', () => {
  for (const invalid of [null, new Uint8Array(48), Buffer.alloc(0), Buffer.alloc(47),
    Buffer.alloc(49), Buffer.alloc(48)]) {
    assert.throws(() => decodeReliefTailTimestamps(invalid));
  }
  for (let index = 1; index < 6; index++) {
    const values = [10n, 20n, 30n, 40n, 50n, 60n];
    values[index] = values[index - 1] - 1n;
    assert.throws(() => decodeReliefTailTimestamps(bytes(values)), /nondecreasing/);
  }
});

test('exactly 40 records exclude first 12 and use existing quantile semantics', () => {
  assert.deepEqual(summarizeReliefTailTimingSamples(records()), {
    samples: 40, measured: 28, diagnosticOnly: true,
    stages: {
      prepare: {calls: 28, medianMs: 14, p95Ms: 27, totalMs: 406},
      advance: {calls: 28, medianMs: 28, p95Ms: 54, totalMs: 812},
      finish: {calls: 28, medianMs: 42, p95Ms: 81, totalMs: 1218},
    },
  });
});

test('derived-field forgery is ignored without modifying input records', () => {
  const samples = records();
  const expected = summarizeReliefTailTimingSamples(samples);
  samples.forEach(sample => {
    sample.stagesMs = {prepare: -1, advance: NaN, finish: Infinity};
    Object.freeze(sample.rawTimestamps);
    Object.freeze(sample);
  });
  assert.deepEqual(summarizeReliefTailTimingSamples(Object.freeze(samples)), expected);
});

test('rejects wrong sample counts, sparse arrays and invalid or unordered frames', () => {
  for (const invalid of [null, {}, [], records().slice(1), [...records(), records()[0]], Array(40)]) {
    assert.throws(() => summarizeReliefTailTimingSamples(invalid));
  }
  for (const frame of [0, -1, 1.5, NaN, Infinity, '13', Number.MAX_SAFE_INTEGER + 1, 12, 11]) {
    const samples = records();
    samples[12].frame = frame;
    assert.throws(() => summarizeReliefTailTimingSamples(samples));
  }
});

test('validates canonical u64 strings even in excluded warmups', () => {
  for (const invalid of ['-1', '+1', '01', ' 1', '1 ', '1.0', '1e3', '', '1\n',
    (MAX + 1n).toString(), '999999999999999999999', 1, 1n, null, undefined]) {
    const samples = records();
    samples[0].rawTimestamps[0] = invalid;
    assert.throws(() => summarizeReliefTailTimingSamples(samples));
  }
  for (const rawTimestamps of [null, Array(6), ['1'], Array(7).fill('1'), Array(6).fill('0')]) {
    const samples = records();
    samples[0].rawTimestamps = rawTimestamps;
    assert.throws(() => summarizeReliefTailTimingSamples(samples));
  }
  for (let index = 1; index < 6; index++) {
    const samples = records();
    samples[0].rawTimestamps = ['10', '20', '30', '40', '50', '60'];
    samples[0].rawTimestamps[index] = String(BigInt(samples[0].rawTimestamps[index - 1]) - 1n);
    assert.throws(() => summarizeReliefTailTimingSamples(samples), /nondecreasing/);
  }
});
