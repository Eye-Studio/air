const WORDS_PER_RECORD = 32;
const MAX_RECORDS = 1048576;

function validateRecords(words, count, owner, serial, side) {
  for (let record = 0; record < count; record++) {
    const base = record * WORDS_PER_RECORD;
    const fail = message => {
      throw new RangeError(`${side} record ${record}: ${message}`);
    };
    if (words[base] !== owner) fail('owner mismatch');
    if (words[base + 1] !== serial) fail('serial mismatch');
    if (words[base + 2] !== record + 1) fail('slot mismatch');
    if (words[base + 3] !== Math.floor(record / 2) + 1) fail('parent mismatch');
    if (words[base + 5] > 1) fail('spec side must be 0..1');
    if (words[base + 6] > 1) fail('spec active must be 0..1');
    if (words[base + 24] !== owner) fail('clearance owner mismatch');
    if (words[base + 25] !== serial) fail('clearance serial mismatch');
    if (words[base + 26] !== record + 1) fail('clearance slot mismatch');
    if (words[base + 27] > 4) fail('clearance state must be 0..4');
    for (let word = 8; word < WORDS_PER_RECORD; word++) {
      if (word >= 24 && word <= 27) continue;
      // Inspect f32 exponent bits without losing signed-zero bit identity.
      if ((words[base + word] & 0x7f800000) === 0x7f800000) {
        fail(`nonfinite float at word ${word}`);
      }
    }
  }
}

/** Compare every WaterWaveChild word; CPU evidence, not GPU validation. */
export function compareChildClearance(actual, reference, options) {
  if (!(actual instanceof Uint32Array) || !(reference instanceof Uint32Array)) {
    throw new TypeError('actual and reference must be Uint32Array views');
  }
  if (options === null || typeof options !== 'object') {
    throw new TypeError('options with explicit count, owner and serial required');
  }
  const { count, owner, serial } = options;
  if (!Number.isSafeInteger(count) || count < 0 || count > MAX_RECORDS) {
    throw new RangeError('count must be an integer in 0..1048576');
  }
  for (const [name, value] of [['owner', owner], ['serial', serial]]) {
    if (!Number.isInteger(value) || value <= 0 || value > 0xffffffff) {
      throw new RangeError(`${name} must be a nonzero u32`);
    }
  }
  if (actual.length < count * WORDS_PER_RECORD || reference.length < count * WORDS_PER_RECORD) {
    throw new RangeError('insufficient length for count child records');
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
    exact: changedWords === 0, records: count, comparedWords: count * WORDS_PER_RECORD,
    changedRecords, changedWords, firstDifferences: Object.freeze(firstDifferences),
  });
}
