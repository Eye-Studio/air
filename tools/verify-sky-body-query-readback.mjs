import { createHash } from 'node:crypto';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const check = (ok, message) => { if (!ok) throw Error(message); };

/** Offline consistency, not independent GPU attestation or a full-image gate. */
export function verifySkyQueryReadback(report, buffers, input) {
  const records = input?.summary?.records, sky = input?.skyRecordIndices;
  check(Number.isInteger(records) && records > 0 && records <= 65536 && Array.isArray(sky)
    && sky.length > 0 && sky.every((n, i) => Number.isInteger(n) && n >= 0 && n < records && (i === 0 || n > sky[i - 1])), 'Bounded ordered input records required');
  check(report?.ok === true && Array.isArray(report.errors) && report.errors.length === 0, 'Successful diagnostic required');
  const names = ['reference', 'gather', 'omitted', 'badTag', 'towardBody'];
  const count = records * 2, slots = new Set(sky.flatMap(n => [n * 2, n * 2 + 1]));
  check(report.artifacts?.length === 15 && new Set(report.artifacts.map(a => a.name)).size === 15, 'Exact artifact set required');
  for (const name of names) for (const suffix of ['roots', 'ready', 'requests']) {
    const key = `${name}-${suffix}.bin`, size = count * (suffix === 'requests' ? 32 : 4);
    const artifact = report.artifacts.find(a => a.name === key), bytes = buffers[key];
    check(Buffer.isBuffer(bytes) && bytes.length === size && artifact?.bytes === size && artifact.sha256 === sha(bytes), 'Artifact hash/extent');
  }
  check(buffers['gather-roots.bin'].equals(buffers['reference-roots.bin']), 'Root bit identity');
  check(buffers['gather-requests.bin'].equals(buffers['badTag-requests.bin']), 'Wrong-tag control must retain identical queries');
  let positiveChanged = 0;
  for (let slot = 0; slot < count; slot++) {
    const live = slots.has(slot);
    for (const name of names) {
      const root = buffers[`${name}-roots.bin`], ready = buffers[`${name}-ready.bin`], queries = buffers[`${name}-requests.bin`];
      const expectedTag = name === 'reference' || name === 'omitted' || !live ? 0 : name === 'badTag' ? 8 : 7;
      check(ready.readUInt32LE(slot * 4) === expectedTag, 'Ready tag/coverage mismatch');
      if (!live || name === 'omitted' || name === 'badTag') check(root.readUInt32LE(slot * 4) === 0x7fc0a111, 'Omitted/inactive poison changed');
      else check(Number.isFinite(root.readFloatLE(slot * 4)), 'Nonfinite root');
      if (!live || name === 'reference' || name === 'omitted') {
        check(queries.subarray(slot * 32, slot * 32 + 32).every(v => v === 0), 'Unpublished request bytes changed');
      }
    }
    if (live && slot % 2 === 0) {
      const at = (slot / 2) * input.metadata.layout.recordStride + input.metadata.layout.leafDirectionOffset;
      check(buffers['gather-requests.bin'].subarray(slot * 32 + 16, slot * 32 + 28)
        .equals(input.rawRecords.subarray(at, at + 12)), 'Leaf direction bits changed');
      if (buffers['towardBody-roots.bin'].readFloatLE(slot * 4) > 0) positiveChanged++;
    }
    if (live && slot % 2 === 1) check(buffers['towardBody-roots.bin'].readUInt32LE(slot * 4)
      === buffers['gather-roots.bin'].readUInt32LE(slot * 4), 'Direction control changed Sun slot');
  }
  check(positiveChanged === sky.length && !buffers['towardBody-roots.bin'].equals(buffers['gather-roots.bin']), 'Changed direction control failed');
  return { valid: true, skyRecords: sky.length, comparedSlots: slots.size, positiveChanged,
    rootSha256: sha(buffers['gather-roots.bin']), evidence: 'Offline retained-readback consistency only; not scene quality/FPS acceptance.' };
}

export function verifySkyColorReadback(report, buffers, skyIndices) {
  const records = report?.records;
  check(Number.isInteger(records) && records > 0 && records <= 65536 && Array.isArray(skyIndices)
    && skyIndices.length > 0 && skyIndices.every((n, i) => Number.isInteger(n) && n >= 0 && n < records && (i === 0 || n > skyIndices[i - 1])), 'Bounded color input required');
  check(report.ok === true && Array.isArray(report.errors) && report.errors.length === 0, 'Successful numerical diagnostic required');
  const names = ['reference', 'candidate', 'omitFirstRoot', 'badVolume'];
  check(report.artifacts?.length === names.length && new Set(report.artifacts.map(a => a.name)).size === names.length, 'Exact color artifacts required');
  for (const name of names) {
    const key = `${name}-colors.bin`, bytes = buffers[key], artifact = report.artifacts.find(a => a.name === key);
    check(Buffer.isBuffer(bytes) && bytes.length === records * 16 && artifact?.bytes === bytes.length && artifact.sha256 === sha(bytes), 'Color artifact hash/extent');
  }
  check(buffers['reference-colors.bin'].equals(buffers['candidate-colors.bin']), 'Color bit identity');
  const live = new Set(skyIndices); let positiveRgb = 0;
  for (let i = 0; i < records * 4; i++) {
    const n = Math.floor(i / 4), bytes = buffers['candidate-colors.bin'];
    if (live.has(n)) {
      const value = bytes.readFloatLE(i * 4);
      check(Number.isFinite(value), 'Nonfinite live color');
      if (i % 4 === 3) check(value === 1, 'Live color coverage alpha');
      else if (value > 0) positiveRgb++;
    } else check(bytes.readUInt32LE(i * 4) === 0x7fc0a111, 'Inactive color changed');
    for (const name of ['omitFirstRoot', 'badVolume']) check(buffers[`${name}-colors.bin`].readUInt32LE(i * 4) === 0x7fc0a111, 'Missing dependency control failed');
  }
  check(positiveRgb > 0, 'Empty black sky is not acceptance');
  return { valid: true, records, skyRecords: live.size, positiveRgb, colorSha256: sha(buffers['candidate-colors.bin']),
    evidence: 'Retained captured sky colors only; no performance or full-scene acceptance.' };
}
