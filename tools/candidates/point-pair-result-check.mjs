// Readback acceptance only; pipeline creation and numeric equality are not FPS.
const MAGIC = 0x70707231;
const float = word => new Float32Array(new Uint32Array([word]).buffer)[0];

function validate(report, count, geometry) {
  if (!report || report.schema !== 1 || report.status !== 'PASS'
      || !Array.isArray(report.errors) || report.errors.length
      || report.completionRecords !== count || !Array.isArray(report.words)
      || report.words.length !== count * 16) throw Error('Incomplete point-pair GPU report');
  for (const word of report.words) {
    if (!Number.isInteger(word) || word < 0 || word > 0xffffffff) throw Error('Invalid GPU word');
  }
  for (let i = 0; i < count; i++) {
    const o = i * 16, words = report.words;
    if (words[o + 12] !== 1 || words[o + 13] !== i || words[o + 14] !== 0
        || words[o + 15] !== MAGIC) throw Error('Point-pair producer/header stamp missing');
    const values = words.slice(o, o + 12).map(float);
    if (!values.every(Number.isFinite)) throw Error('Nonfinite point-pair geometry');
    if (geometry && (!(values[8] > 0)
        || Math.abs(Math.hypot(...values.slice(5, 8)) - 1) > .002
        || Math.abs(Math.hypot(...values.slice(9, 12)) - 1) > .002)) {
      throw Error('Invalid point-pair root/normal');
    }
  }
}

export function checkPointPairResults(original, candidate, control, count) {
  if (!Number.isInteger(count) || count < 1 || count > 100000) throw RangeError('Point-pair result count');
  validate(original, count, true); validate(candidate, count, true);
  for (let i = 0; i < original.words.length; i++) {
    if (original.words[i] !== candidate.words[i]) throw Error(`Point-pair geometry differs at word ${i}`);
  }
  let changedFields = 0;
  if (control !== null) {
    validate(control, count, false);
    for (let i = 0; i < count; i++) {
      if (original.words[i * 16] !== control.words[i * 16]) changedFields++;
    }
    if (!changedFields) throw Error('Camera-point control did not discriminate');
  }
  return Object.freeze({ status: 'PASS', count, exactWords: count * 16, changedControlFields: changedFields });
}
