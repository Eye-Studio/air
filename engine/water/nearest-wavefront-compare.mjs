const WORDS_PER_RECORD = 24;
const MAX_RECORDS = 1048576;
const FLOAT_WORDS = [8, 9, 10, 11, 12, 13, 16, 17, 18, 20, 21, 22];

function validateRecords(words, count, owner, serial, side) {
  for (let record = 0; record < count; record++) {
    const base = record * WORDS_PER_RECORD;
    const fail = message => {
      throw new RangeError(`${side} record ${record}: ${message}`);
    };
    if (words[base] !== owner) fail('owner mismatch');
    if (words[base + 1] !== serial) fail('serial mismatch');
    if (words[base + 2] !== record + 1) fail('slot mismatch');
    if (words[base + 3] > 2 || words[base + 4] !== words[base + 3]) {
      fail('state must be 0..2 and match hit state');
    }
    if (words[base + 6] > 4096) fail('visits exceeds 4096');
    if (words[base + 7] > 65536) fail('tested exceeds 65536');
    for (const word of FLOAT_WORDS) {
      // Check f32 exponent bits directly, preserving signed zeros for comparison.
      if ((words[base + word] & 0x7f800000) === 0x7f800000) {
        fail(`nonfinite float at word ${word}`);
      }
    }
    if (words[base + 19] !== 0 || words[base + 23] !== 0) {
      fail('pad words 19 and 23 must be zero');
    }
  }
}

/** Compare defined WavefrontHit words; this is CPU evidence, not GPU validation. */
export function compareWavefrontHits(actual, reference, options) {
  if (!(actual instanceof Uint32Array) || !(reference instanceof Uint32Array)) {
    throw new TypeError('actual and reference must be Uint32Array views');
  }
  if (options === null || typeof options !== 'object') {
    throw new TypeError('options with explicit count, owner and serial required');
  }
  const { count, owner, serial, workDiagnostics } = options;
  if (!Number.isSafeInteger(count) || count < 0 || count > MAX_RECORDS) {
    throw new RangeError('count must be an integer in 0..1048576');
  }
  for (const [name, value] of [['owner', owner], ['serial', serial]]) {
    if (!Number.isInteger(value) || value <= 0 || value > 0xffffffff) {
      throw new RangeError(`${name} must be a nonzero u32`);
    }
  }
  if (workDiagnostics !== undefined && workDiagnostics !== false) {
    throw new RangeError('workDiagnostics is unsupported with wavefront');
  }
  if (actual.length < count * WORDS_PER_RECORD || reference.length < count * WORDS_PER_RECORD) {
    throw new RangeError('insufficient length for count wavefront records');
  }
  validateRecords(actual, count, owner, serial, 'actual');
  validateRecords(reference, count, owner, serial, 'reference');

  let changedRecords = 0;
  let changedWords = 0;
  const firstDifferences = [];
  for (let record = 0; record < count; record++) {
    const base = record * WORDS_PER_RECORD;
    let changed = false;
    for (let word = 0; word < WORDS_PER_RECORD; word++) {
      if (word === 14 || word === 15) continue;
      if (actual[base + word] === reference[base + word]) continue;
      changed = true;
      changedWords++;
      if (firstDifferences.length < 8) {
        firstDifferences.push(Object.freeze({
          record, word, actual: actual[base + word], reference: reference[base + word],
        }));
      }
    }
    if (changed) changedRecords++;
  }
  return Object.freeze({
    exact: changedWords === 0, records: count, comparedWords: count * 22,
    changedRecords, changedWords, firstDifferences: Object.freeze(firstDifferences),
  });
}
