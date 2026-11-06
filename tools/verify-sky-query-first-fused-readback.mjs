import { createHash } from 'node:crypto';
import { parseExactSolarInputRays } from './exact-solar-input-rays.mjs';
import { verifySkyColorReadback } from './verify-sky-body-query-readback.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const check = (ok, message) => { if (!ok) throw Error(message); };

/** Offline exact-byte evidence only, never GPU scheduling or performance acceptance. */
export function verifySkyFirstFusedReadback(report, buffers, inputBytes) {
  check(Buffer.isBuffer(inputBytes) && inputBytes.length <= 65 * 1024 * 1024
    && sha(inputBytes) === '4e2c15f51d2237ca0684ba7211e7a4af5b3ee918c2bbe738a65c7995b1434675', 'Pinned Solar input required');
  const metadata = JSON.parse(inputBytes.subarray(16, 16 + inputBytes.readUInt32LE(8)));
  const input = parseExactSolarInputRays(inputBytes, metadata), records = input.summary.records;
  check(report?.firstFused === true && report.records === records && report.ok === true
    && Array.isArray(report.errors) && report.errors.length === 0, 'Successful fused diagnostic required');
  check(report.performanceAccepted === false && report.fullSceneAccepted === false, 'Offline evidence cannot admit performance or full scene');
  const extents = { 'reference-colors.bin': records * 16, 'candidate-colors.bin': records * 16,
    'candidate-first-requests.bin': records * 64, 'candidate-first-ready.bin': records * 8,
    'candidate-first-roots.bin': records * 8 };
  for (const mode of ['firstFused', 'firstFusedOmit', 'firstFusedBadVolume']) {
    extents[`${mode}-colors.bin`] = records * 16;
    extents[`${mode}-first-ready.bin`] = records * 8;
    extents[`${mode}-first-roots.bin`] = records * 8;
  }
  check(Array.isArray(report.artifacts) && report.artifacts.length === Object.keys(extents).length
    && new Set(report.artifacts.map(a => a.name)).size === report.artifacts.length, 'Exact fused artifact set required');
  for (const [name, size] of Object.entries(extents)) {
    const artifact = report.artifacts.find(a => a.name === name), bytes = buffers[name];
    check(Buffer.isBuffer(bytes) && bytes.length === size && artifact?.bytes === size
      && artifact.sha256 === sha(bytes), `Fused artifact hash/extent: ${name}`);
  }
  check(buffers['candidate-colors.bin'].equals(buffers['reference-colors.bin']), 'Split reference color identity');
  for (const suffix of ['first-ready', 'first-roots']) {
    check(buffers[`firstFused-${suffix}.bin`].equals(buffers[`candidate-${suffix}.bin`]), `Fused ${suffix} bit identity`);
    check(buffers[`firstFusedBadVolume-${suffix}.bin`].equals(buffers[`firstFused-${suffix}.bin`]), `Volume control changed ${suffix}`);
  }
  const live = new Set(input.skyRecordIndices), poison = 0x7fc0a111;
  let positiveRoots = 0;
  for (let slot = 0; slot < records * 2; slot++) {
    const at = slot * 4, ready = buffers['firstFused-first-ready.bin'].readUInt32LE(at);
    const roots = buffers['firstFused-first-roots.bin'];
    const requests = buffers['candidate-first-requests.bin'], requestAt = slot * 32;
    if (live.has(Math.floor(slot / 2))) {
      check(ready === 7 && Number.isFinite(roots.readFloatLE(at)), 'Live fused root readiness/finite');
      if (roots.readFloatLE(at) > 0) positiveRoots++;
      for (const offset of [0, 4, 8, 16, 20, 24]) check(Number.isFinite(requests.readFloatLE(requestAt + offset)), 'Nonfinite reference request');
      check(requests.readUInt32LE(requestAt + 12) === 0 && requests.readUInt32LE(requestAt + 28) === 0, 'Reference request padding changed');
      if (slot % 2 === 0) {
        const rawAt = (slot / 2) * input.metadata.layout.recordStride + input.metadata.layout.leafDirectionOffset;
        check(requests.subarray(requestAt + 16, requestAt + 28).equals(input.rawRecords.subarray(rawAt, rawAt + 12)), 'Pinned leaf direction request changed');
      }
    } else {
      check(ready === 0 && roots.readUInt32LE(at) === poison, 'Inactive fused root changed');
      check(requests.subarray(requestAt, requestAt + 32).every(value => value === 0), 'Inactive reference request changed');
    }
    check(buffers['firstFusedOmit-first-ready.bin'].readUInt32LE(at) === 0
      && buffers['firstFusedOmit-first-roots.bin'].readUInt32LE(at) === poison, 'Omitted fused root wrote output');
  }
  const aliases = { reference: 'reference', candidate: 'firstFused', omitFirstRoot: 'firstFusedOmit', badVolume: 'firstFusedBadVolume' };
  const colors = {}, artifacts = [];
  for (const [name, original] of Object.entries(aliases)) {
    const key = `${name}-colors.bin`, from = `${original}-colors.bin`;
    colors[key] = buffers[from]; artifacts.push({ ...report.artifacts.find(a => a.name === from), name: key });
  }
  const colorSummary = verifySkyColorReadback({ records, ok: true, errors: [], artifacts }, colors, input.skyRecordIndices);
  return { valid: true, records, skyRecords: live.size, positiveRoots, artifacts: report.artifacts.length,
    colorSummary, performanceAccepted: false, fullSceneAccepted: false,
    evidence: 'Retained first-fused roots/readiness/colors only; not GPU scheduling, cost or full scene.' };
}
