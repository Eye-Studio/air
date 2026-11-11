import {Buffer} from 'node:buffer';
import {summarizeMs} from './rocket-idle-cpu-profile.mjs';

const U64_MAX = (1n << 64n) - 1n;
const STAGES = ['prepare', 'advance', 'finish'];

function decodeRaw(rawTimestamps) {
  if (!Array.isArray(rawTimestamps) || rawTimestamps.length !== 6) {
    throw TypeError('Require six canonical decimal u64 timestamps');
  }
  const values = Array.from(rawTimestamps, value => {
    if (typeof value !== 'string' || !/^(0|[1-9][0-9]*)$/.test(value) ||
        value.length > 20 || BigInt(value) > U64_MAX) {
      throw TypeError('Require canonical decimal u64 timestamps');
    }
    return BigInt(value);
  });
  if (values.every(value => value === 0n)) throw RangeError('Unwritten all-zero timestamps');
  if (values.some((value, index) => index > 0 && value < values[index - 1])) {
    throw RangeError('Timestamps must be globally nondecreasing');
  }
  return {rawTimestamps: values.map(String), stagesMs: Object.fromEntries(
    STAGES.map((stage, index) => [stage, Number(values[index * 2 + 1] - values[index * 2]) / 1e6]))};
}

export function decodeReliefTailTimestamps(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length !== 48) {
    throw TypeError('Require a Buffer of exactly 48 bytes');
  }
  return decodeRaw(Array.from({length: 6}, (_, index) => bytes.readBigUInt64LE(index * 8).toString()));
}

export function summarizeReliefTailTimingSamples(samples) {
  if (!Array.isArray(samples) || samples.length !== 40) {
    throw RangeError('Require exactly 40 ordered frame records');
  }
  let previousFrame = 0;
  const timings = Array.from(samples, sample => {
    if (!sample || !Number.isSafeInteger(sample.frame) || sample.frame <= previousFrame) {
      throw RangeError('Frames must be ordered unique positive safe integers');
    }
    previousFrame = sample.frame;
    return decodeRaw(sample.rawTimestamps).stagesMs;
  }).slice(12);
  return {samples: 40, measured: 28, stages: Object.fromEntries(
    STAGES.map(stage => [stage, summarizeMs(timings.map(sample => sample[stage]))])),
  diagnosticOnly: true};
}
