import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { boundReliefPositionF32 } from './relief-position-envelope.mjs';

const check = (ok, message) => { if (!ok) throw Error(message); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const pins = {
  'cases.json': 'b8803d45d312cc6d705d7179aa8380132712b40cb12ca711d1ddcbb42c2c10ae',
  'inputs.bin': 'dd2c40ee6d365e9ac4e7e43c0e0a27d357f530388754a72e1b8f22e267a47370',
  'normal.bin': '8888c264cdab8a5b09ccc3a40db0d3f354fa851790483182e27024c735526ceb',
};

/** Replay arithmetic envelopes against retained GPU positions; no GPU launch. */
export function probeCapturedPositionEnvelopes() {
  const buffers = Object.fromEntries(Object.entries(pins).map(([name, pin]) => {
    const data = gunzipSync(readFileSync(new URL(`../docs/evidence/relief-segment-observer-20261107/${name}.gz`, import.meta.url)),
      { maxOutputLength: 2 * 1024 * 1024 });
    check(sha(data) === pin, `Pinned ${name} required`); return [name, data];
  }));
  const cases = JSON.parse(buffers['cases.json']), input = buffers['inputs.bin'], output = buffers['normal.bin'];
  check(cases.length === 5334 && input.length === cases.length * 32 && output.length === (cases.length + 4) * 16,
    'Exact observer extents required');
  let escaped = 0, maximumWidth = 0, maximumObservedError = 0;
  const boxes = cases.map((sample, index) => {
    const origin = [0, 4, 8].map(k => input.readFloatLE(index * 32 + k));
    const direction = [16, 20, 24].map(k => input.readFloatLE(index * 32 + k));
    const parameter = input.readFloatLE(index * 32 + 12);
    check(JSON.stringify(origin) === JSON.stringify(sample.origin) && JSON.stringify(direction) === JSON.stringify(sample.direction)
      && parameter === sample.parameter, 'Packed sample metadata mismatch');
    const envelope = boundReliefPositionF32({ origin, direction, minimumT: parameter, maximumT: parameter });
    check(envelope.canRejectRay === false && envelope.portableWgslCertificate === false, 'Expression-only scope required');
    const { minimum, maximum } = envelope.positionBox;
    const observed = [0, 4, 8].map(k => output.readFloatLE(index * 16 + k));
    check(observed.every(Number.isFinite), 'Finite observed position required');
    for (let lane = 0; lane < 3; lane++) {
      if (observed[lane] < minimum[lane] || observed[lane] > maximum[lane]) escaped++;
      maximumWidth = Math.max(maximumWidth, maximum[lane] - minimum[lane]);
      maximumObservedError = Math.max(maximumObservedError, Math.abs(observed[lane] - (origin[lane] + direction[lane] * parameter)));
    }
    return { index, queryIndex: sample.queryIndex, minimum: [...minimum], maximum: [...maximum], observed };
  });
  const cohortBytes = gunzipSync(readFileSync(new URL('../docs/evidence/relief-segment-cover-20261106/cohort.json.gz', import.meta.url)),
    { maxOutputLength: 1024 * 1024 });
  check(sha(cohortBytes) === 'be15f6047752f60ccab71aa8f9ce4e7109fb98c0356246cec43a263deac15e8d', 'Pinned cohort required');
  const segments = JSON.parse(cohortBytes).results.flatMap(row => row.cover.leaves.map((leaf, leafIndex) => {
    const envelope = boundReliefPositionF32({ ...row.ray, minimumT: leaf.interval[0], maximumT: leaf.interval[1] });
    return { queryIndex: row.index, leafIndex, interval: leaf.interval, positionBox: envelope.positionBox };
  }));
  return { scope: 'Bounded position-expression envelope only, not coordinate/field error or terrain rejection',
    pins, sourcePins: Object.fromEntries(['relief-position-envelope.mjs', 'composed-height-interval.mjs'].map(name =>
      [name, sha(readFileSync(new URL(name, import.meta.url), 'utf8').replaceAll('\r\n', '\n'))])),
    sourcePinEncoding: 'UTF-8 with CRLF normalized to LF',
    samples: cases.length, scalarPositions: cases.length * 3, escapedScalarPositions: escaped,
    maximumPointEnvelopeWidth: maximumWidth, maximumObservedError, boxes, segments,
    canRejectRay: false, portableWgslCertificate: false, fieldCertificate: false, performanceAccepted: false };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  check(process.argv.length === 3 && !existsSync(process.argv[2]), 'Usage: FRESH_OUTPUT.json');
  const report = probeCapturedPositionEnvelopes();
  writeFileSync(process.argv[2], JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ samples: report.samples, scalarPositions: report.scalarPositions, escaped: report.escapedScalarPositions,
    maximumWidth: report.maximumPointEnvelopeWidth, maximumObservedError: report.maximumObservedError, segments: report.segments.length }));
}
