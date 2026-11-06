import { createHash } from 'node:crypto';
import { parseExactSolarInputRays } from './exact-solar-input-rays.mjs';
import { verifySkyColorReadback } from './verify-sky-body-query-readback.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const check = (ok, message) => { if (!ok) throw Error(message); };
const poison = 0x7fc0a111;
const inputSha256 = '4e2c15f51d2237ca0684ba7211e7a4af5b3ee918c2bbe738a65c7995b1434675';
const controls = ['compactOmit', 'compactBadVolume', 'compactNoFinalize', 'compactOverflow'];

/** Retained-byte consistency only; does not execute or attest GPU scheduling. */
export function verifySkyCompactReadback(report, buffers, inputBytes) {
  check(Buffer.isBuffer(inputBytes) && inputBytes.length <= 65 * 1024 * 1024
    && sha(inputBytes) === inputSha256, 'Pinned AIRRAY input hash required');
  // Only hash-admitted metadata may supply the parser's expected provenance/ABI.
  const metadata = JSON.parse(inputBytes.subarray(16, 16 + inputBytes.readUInt32LE(8)));
  const input = parseExactSolarInputRays(inputBytes, metadata);
  const { records } = input.summary, sky = input.skyRecordIndices;
  check(Number.isSafeInteger(report?.records) && report.records > 0 && report.records <= 65536
    && report.records === records && sky.length > 0, 'Bounded captured record count required');
  check(report.ok === true && Array.isArray(report.errors) && report.errors.length === 0,
    'Successful numerical diagnostic required');
  check(report.performanceAccepted === false && report.fullSceneAccepted === false,
    'Offline compact evidence cannot admit performance or full scene');

  const extents = {};
  const colorExtent = mode => { extents[`${mode}-colors.bin`] = records * 16; };
  colorExtent('reference');
  for (const [mode, omit, bad] of [['candidate', 'omitFirstRoot', 'badVolume'],
    ['coherent', 'coherentOmit', 'coherentBadVolume'], ['sharedSun', 'sharedOmit', 'sharedBadVolume']]) {
    for (const [suffix, stride] of [['requests', 64], ['ready', 8], ['roots', 8]]) {
      extents[`${mode}-first-${suffix}.bin`] = records * stride;
    }
    for (const name of [mode, omit, bad]) colorExtent(name);
  }
  for (const mode of ['compact', ...controls]) {
    colorExtent(mode);
    for (const [stage, capacity] of [['first', records * 2], ['volume', records * 12]]) {
      for (const field of ['counter', 'indirect']) extents[`${mode}-${stage}-${field}.bin`] = 16;
      if (mode === 'compact') {
        for (const [field, size] of [['requests', capacity * 32], ['ready', capacity * 4],
          ['results', capacity * 4], ['map', records * 4]]) extents[`${mode}-${stage}-${field}.bin`] = size;
      }
    }
  }
  const names = Object.keys(extents);
  check(Array.isArray(report.artifacts) && report.artifacts.length === names.length
    && new Set(report.artifacts.map(a => a?.name)).size === names.length
    && report.artifacts.every(a => Object.hasOwn(extents, a?.name)), 'Exact compact artifact manifest required');
  for (const a of report.artifacts) {
    const bytes = buffers?.[a.name];
    check(Buffer.isBuffer(bytes) && bytes.length === extents[a.name] && a.bytes === extents[a.name]
      && a.sha256 === sha(bytes), `Artifact hash/extent: ${a.name}`);
  }
  const bytes = (stage, suffix) => buffers[`compact-${stage}-${suffix}.bin`];
  const word = (stage, suffix, slot) => bytes(stage, suffix).readUInt32LE(slot * 4);
  const tuple = (name, expected) => {
    const actual = buffers[name];
    check(expected.every((value, i) => actual.readUInt32LE(i * 4) === value), `Counter/indirect mismatch: ${name}`);
  };
  const firstCount = word('first', 'counter', 0), volumeCount = word('volume', 'counter', 0);
  check(firstCount === sky.length + 1 && volumeCount === sky.length * 12, 'Derived compact query counts');
  const args = count => [Math.ceil(count / 64), 1, 1, count];
  for (const mode of ['compact', ...controls]) {
    const omitted = ['compactOmit', 'compactNoFinalize', 'compactOverflow'].includes(mode);
    const overflow = mode === 'compactOverflow';
    tuple(`${mode}-first-counter.bin`, [firstCount, overflow ? 1 : 0, 0, 0]);
    tuple(`${mode}-first-indirect.bin`, mode === 'compactNoFinalize' ? [0, 0, 0, 0]
      : args(overflow ? 0 : firstCount));
    tuple(`${mode}-volume-counter.bin`, [omitted ? 0 : volumeCount, 0, 0, 0]);
    tuple(`${mode}-volume-indirect.bin`, args(omitted ? 0 : volumeCount));
  }

  const live = new Set(sky), seenFirst = new Set([0]), seenVolume = new Set();
  const baselineRequests = buffers['candidate-first-requests.bin'];
  const baselineRoots = buffers['candidate-first-roots.bin'];
  const baselineReady = buffers['candidate-first-ready.bin'];
  const query = (data, slot) => data.subarray(slot * 32, (slot + 1) * 32);
  const sameFirst = (slot, original) => {
    check(query(bytes('first', 'requests'), slot).equals(query(baselineRequests, original)), 'First request bits differ from same-run candidate');
    check(word('first', 'results', slot) === baselineRoots.readUInt32LE(original * 4), 'First root bits differ from same-run candidate');
    check(baselineReady.readUInt32LE(original * 4) === 7, 'Candidate reference readiness');
  };
  const sunOriginal = sky[0] * 2 + 1;
  sameFirst(0, sunOriginal);
  const sunDirection = query(bytes('first', 'requests'), 0).subarray(16, 28);
  for (let record = 0; record < records; record++) {
    const packed = word('first', 'map', record), volumePacked = word('volume', 'map', record);
    if (!live.has(record)) {
      check(packed === 0 && volumePacked === 0, 'Inactive compact map must remain zero');
      continue;
    }
    const slot = packed - 1, base = volumePacked - 1;
    check(packed >= 2 && slot < firstCount && !seenFirst.has(slot), 'Duplicate/out-of-range first map or reserved Sun slot');
    seenFirst.add(slot);
    sameFirst(slot, record * 2);
    const at = record * input.metadata.layout.recordStride + input.metadata.layout.leafDirectionOffset;
    check(query(bytes('first', 'requests'), slot).subarray(16, 28).equals(input.rawRecords.subarray(at, at + 12)),
      'Captured leaf direction bits changed');
    check(volumePacked >= 1 && base % 12 === 0 && base + 12 <= volumeCount, 'Volume map block bounds/alignment');
    for (let i = 0; i < 12; i++) {
      check(!seenVolume.has(base + i), 'Duplicate/overlapping volume map block');
      seenVolume.add(base + i);
    }
  }
  check(seenFirst.size === firstCount && seenVolume.size === volumeCount, 'Compact map coverage');
  for (const [stage, capacity, count, tag, seen] of [['first', records * 2, firstCount, 7, seenFirst],
    ['volume', records * 12, volumeCount, 9, seenVolume]]) {
    const requests = bytes(stage, 'requests'), results = bytes(stage, 'results');
    for (let slot = 0; slot < capacity; slot++) {
      check(word(stage, 'ready', slot) === (slot < count ? tag : 0), `${stage} ready coverage/tag`);
      if (slot >= count) check(word(stage, 'results', slot) === poison, `${stage} result tail poison`);
      else {
        check(seen.has(slot) && Number.isFinite(results.readFloatLE(slot * 4)), `${stage} live finite root/coverage`);
        const request = query(requests, slot);
        check([0, 4, 8, 16, 20, 24].every(at => Number.isFinite(request.readFloatLE(at))), `${stage} finite request coordinates`);
        if (stage === 'volume') check(request.subarray(16, 28).equals(sunDirection), 'Volume Sun direction bits');
      }
    }
    check(requests.subarray(count * 32).every(value => value === 0), `${stage} unused requests must remain zero`);
  }

  // Normalize only the four exact color artifacts required by the shared checker.
  const aliases = { reference: 'reference', candidate: 'compact', omitFirstRoot: 'compactOmit', badVolume: 'compactBadVolume' };
  const artifacts = [], colors = {};
  for (const [target, original] of Object.entries(aliases)) {
    const name = `${target}-colors.bin`, from = `${original}-colors.bin`;
    artifacts.push({ ...report.artifacts.find(a => a.name === from), name });
    colors[name] = buffers[from];
  }
  const colorSummary = verifySkyColorReadback({ records, ok: true, errors: [], artifacts }, colors, sky);
  for (const record of sky) {
    check([0, 4, 8].some(offset => buffers['compact-colors.bin'].readFloatLE(record * 16 + offset) > 0),
      'Live compact sky record has no positive RGB');
  }
  for (const mode of controls) {
    const color = buffers[`${mode}-colors.bin`];
    for (let at = 0; at < color.length; at += 4) check(color.readUInt32LE(at) === poison, `Control color poison: ${mode}`);
  }
  return { valid: true, records, skyRecords: sky.length, firstQueries: firstCount, volumeQueries: volumeCount,
    firstWorkgroups: Math.ceil(firstCount / 64), volumeWorkgroups: Math.ceil(volumeCount / 64),
    artifacts: names.length, colorSummary, performanceAccepted: false, fullSceneAccepted: false,
    evidence: 'Offline retained compact readback consistency; not GPU scheduling attestation, performance or full-scene acceptance.' };
}
