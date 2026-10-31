import { ATMOSPHERE_COUNTER_NAMES } from './atmosphere-workload-counters.mjs';

const MARKER = 1150959616, MAX_COUNT = 2 ** 24;
function own(object, key) {
  const descriptor = object && Object.getOwnPropertyDescriptor(object, key);
  if (!descriptor || !Object.hasOwn(descriptor, 'value')) throw TypeError('Own report data required: ' + key);
  return descriptor.value;
}
function report(input, stride) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw TypeError('Atmosphere report required');
  const errors = own(input, 'errors'), count = own(input, 'completionRecords'), words = own(input, 'words');
  if (own(input, 'status') !== 'PASS' || !Array.isArray(errors) || errors.length !== 0) throw Error('Successful error-free atmosphere report required');
  if (!Number.isSafeInteger(count) || count <= 0 || !Number.isSafeInteger(count * stride)
      || !Array.isArray(words) || words.length !== count * stride) throw RangeError('Atmosphere report completion/word extent');
  for (let i = 0; i < words.length; i++) {
    const word = own(words, String(i));
    if (!Number.isInteger(word) || word < 0 || word > 0xffffffff) throw RangeError('Raw uint32 report word required');
  }
  return { count, words };
}
function phase() {
  const entries = value => Object.fromEntries(ATMOSPHERE_COUNTER_NAMES.map(name => [name, value]));
  return { totals: entries(0), min: entries(Infinity), max: entries(-Infinity) };
}
function freezePhase(value) {
  for (const field of ['totals', 'min', 'max']) Object.freeze(value[field]);
  return Object.freeze(value);
}

/** Helper entry counts, including early returns, NOT memory traffic or cost.
 * Original radiance/body/marker words must match bit-for-bit before aggregation.
 * Count floats must remain exactly representable integers below 2^24.
 */
export function analyzeAtmosphereCounts(baselineReport, countedReport) {
  const baseline = report(baselineReport, 8), counted = report(countedReport, 24);
  if (baseline.count !== counted.count) throw RangeError('Atmosphere report completion counts differ');
  const camera = phase(), integral = phase();
  const bits = new Uint32Array(1), scalar = new Float32Array(bits.buffer);
  for (let ray = 0; ray < baseline.count; ray++) {
    const original = ray * 8, instrumented = ray * 24;
    if (baseline.words[original + 7] !== MARKER || counted.words[instrumented + 7] !== MARKER) {
      throw Error('Atmosphere completion marker mismatch at ray ' + ray);
    }
    for (let word = 0; word < 8; word++) {
      if (baseline.words[original + word] !== counted.words[instrumented + word]) {
        throw Error(`Atmosphere original-word drift at ray ${ray}, word ${word}`);
      }
    }
    for (let counter = 0; counter < 16; counter++) {
      bits[0] = counted.words[instrumented + 8 + counter];
      const value = scalar[0];
      if (!Number.isFinite(value) || !Number.isInteger(value) || value < 0 || value >= MAX_COUNT) {
        throw RangeError(`Invalid helper-entry count at ray ${ray}, counter ${counter}`);
      }
      const target = counter < 8 ? camera : integral, name = ATMOSPHERE_COUNTER_NAMES[counter % 8];
      target.totals[name] += value;
      target.min[name] = Math.min(target.min[name], value); target.max[name] = Math.max(target.max[name], value);
    }
  }
  return Object.freeze({ rays: baseline.count, counterNames: ATMOSPHERE_COUNTER_NAMES,
    camera: freezePhase(camera), integral: freezePhase(integral),
    scope: 'Bit-exact original eight-word agreement plus helper entry counts (including early returns), split camera/body and complete integral. Not memory traffic, GPU cost, timing or FPS.' });
}
