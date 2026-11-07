import { outwardF32 } from './composed-height-interval.mjs';

const check = (ok, text) => { if (!ok) throw TypeError(`World domain cases: ${text}`); };
const dense = (a, n, predicate) => Array.isArray(a) && a.length === n && Array.from(a).every(predicate);
const f32 = v => Number.isFinite(v) && Math.fround(v) === v && Math.abs(v) <= 1e9;
const vector = a => dense(a, 3, f32);
const pair = a => dense(a, 2, Number.isFinite) && a[0] >= 0 && a[0] <= a[1] && a[1] <= 1e9;
const bytes = (b, length) => Buffer.isBuffer(b) && !(b.buffer instanceof SharedArrayBuffer) && b.length === length;
const poison = b => { for (let i = 0; i < b.length; i += 4) check(b.readUInt32LE(i) === 0x7fc0a111, 'poison changed'); };
const flags = { canRejectRay: false, portableWgslCertificate: false, mappingCertificate: false,
  fieldCertificate: false, performanceAccepted: false, arbitraryReassociationSupported: false };
const arithmeticA = Math.fround(2 ** -63 * (1 + 2 ** -23));
const arithmeticB = Math.fround(2 ** -63 * (1 - 2 ** -24));
const minNormal = 2 ** -126, nextNormal = minNormal + 2 ** -149;

export function createReliefWorldDomainCases(cohort) {
  check(cohort && Array.isArray(cohort.results) && cohort.results.length >= 1 && cohort.results.length <= 12, 'bounded cohort required');
  const rows = [], ids = new Set();
  for (const item of Array.from(cohort.results)) {
    check(item && Number.isSafeInteger(item.index) && item.index >= 0 && !ids.has(item.index), 'unique query identities required'); ids.add(item.index);
    check(item.ray && vector(item.ray.origin) && vector(item.ray.direction) && item.ray.direction.some(v => v !== 0)
      && pair([item.ray.minimumT, item.ray.maximumT]) && Number.isFinite(item.expectedRoot)
      && (item.expectedRoot === -1 || f32(item.expectedRoot) && item.expectedRoot > 0), 'bounded ray/root required');
    check(Array.isArray(item.cover?.leaves) && item.cover.leaves.length > 0 && item.cover.leaves.length <= 16384, 'bounded complete leaves required');
    let end = item.ray.minimumT;
    for (const leaf of Array.from(item.cover.leaves)) {
      check(leaf && pair(leaf.interval) && leaf.interval[0] === end, 'ordered complete leaf tiling required'); end = leaf.interval[1];
    }
    check(end === item.ray.maximumT, 'complete ray extent required');
  }
  const add = (group, item, interval, kind, leafIndex = null, control = null) => {
    const origin = item.ray.origin.map((v, i) => group === 'changed' && i === 1 ? Math.fround(v + 16) : v);
    check(vector(origin), 'changed origin outside bounded domain');
    const [minimumT, maximumT] = outwardF32(interval);
    rows.push({ group, queryIndex: item.index, leafIndex, kind, control, interval: [...interval],
      expectedRoot: item.expectedRoot, origin, direction: [...item.ray.direction], minimumT, maximumT });
  };
  const leafCount = cohort.results.reduce((n, r) => n + r.cover.leaves.length, 0);
  check(leafCount <= 32740, 'bounded total leaf count required');
  for (const group of ['normal', 'changed']) {
    for (const item of cohort.results) item.cover.leaves.forEach((leaf, i) => add(group, item, leaf.interval, 'leaf', i));
    for (const item of cohort.results) if (item.expectedRoot > 0) {
      check(item.expectedRoot >= item.ray.minimumT && item.expectedRoot <= item.ray.maximumT, 'root outside ray extent');
      add(group, item, [item.expectedRoot, item.expectedRoot], 'hit-root-control');
    }
    for (const control of ['zero-direction', 'reverse-t', 'negative-t', 'nan-origin']) {
      add(group, cohort.results[0], [1, 2], 'invalid', null, control);
      const row = rows.at(-1);
      if (control === 'zero-direction') row.direction = [0, 0, 0];
      if (control === 'reverse-t') { row.minimumT = 2; row.maximumT = 1; }
      if (control === 'negative-t') row.minimumT = -1;
      if (control === 'nan-origin') row.origin[0] = NaN;
    }
    for (const sign of [1, -1]) {
      const item = { ...cohort.results[0], ray: { origin: [0, 0, 0], direction: [sign * arithmeticA, 0, 0] } };
      add(group, item, [arithmeticB, arithmeticB], 'arithmetic-control', null,
        sign === 1 ? 'positive-min-normal' : 'negative-min-normal');
    }
  }
  check(rows.length <= 65536, 'bounded packed count required');
  const input = Buffer.alloc(rows.length * 32);
  rows.forEach((r, i) => [...r.origin, r.minimumT, ...r.direction, r.maximumT].forEach((v, k) => input.writeFloatLE(v, i * 32 + k * 4)));
  return { bytes: input, rows, count: rows.length, leafCount, inputStride: 32, outputStride: 48,
    ...flags, interpretation: 'World rays and outward F32 T only; no CPU envelope tables or observed GPU values as inputs.' };
}

export function analyzeReliefWorldDomainReadback(prepared, output, normal80B, changed80B, observedCases, { omitted = false } = {}) {
  const rows = prepared?.rows;
  check(Array.isArray(rows) && rows.length >= 1 && rows.length <= 65536 && Array.from(rows).every(Boolean)
    && prepared.count === rows.length && bytes(prepared.bytes, rows.length * 32), 'bounded prepared records required');
  check(bytes(output, (rows.length + 4) * 48), 'exact output extent required');
  check(Array.isArray(observedCases) && observedCases.length >= 1 && observedCases.length <= 65536
    && Array.from(observedCases).every(Boolean), 'dense bounded observed cases required');
  const observedCount = observedCases.length;
  check(bytes(normal80B, (observedCount + 4) * 80) && bytes(changed80B, (observedCount + 4) * 80), 'exact nonshared retained 80B extents required');
  if (omitted) { poison(output); return { omitted: true, records: rows.length, ...flags }; }
  poison(output.subarray(rows.length * 48));
  const lookup = new Map(), resultRows = [], arithmeticSeen = new Set();
  const counts = { records: rows.length, intervals: 0, pointCases: 0, invalidControls: 0, arithmeticControls: 0,
    positionSupported: 0, positionUnresolved: 0, coordinateSupported: 0, coordinateUnresolved: 0,
    coreAdmittedIntervals: 0, checkedPositionLanes: 0, checkedCoordinateLanes: 0, positionEscapes: 0, coordinateEscapes: 0 };
  rows.forEach((row, i) => {
    check(row && ['normal', 'changed'].includes(row.group) && ['leaf', 'hit-root-control', 'invalid', 'arithmetic-control'].includes(row.kind)
      && Number.isSafeInteger(row.queryIndex) && row.queryIndex >= 0 && dense(row.origin, 3, v => typeof v === 'number')
      && dense(row.direction, 3, v => typeof v === 'number'), 'known prepared metadata required');
    const packed = Buffer.alloc(32);
    [...row.origin, row.minimumT, ...row.direction, row.maximumT].forEach((v, k) => packed.writeFloatLE(v, k * 4));
    check(packed.equals(prepared.bytes.subarray(i * 32, (i + 1) * 32)), 'prepared bytes/metadata mismatch');
    if (row.kind !== 'invalid') {
      check(vector(row.origin) && vector(row.direction) && row.direction.some(v => v !== 0) && pair(row.interval)
        && f32(row.minimumT) && f32(row.maximumT) && row.minimumT <= row.interval[0] && row.maximumT >= row.interval[1], 'valid outward world interval required');
      if (row.kind === 'leaf') check(Number.isSafeInteger(row.leafIndex) && row.leafIndex >= 0, 'leaf identity required');
      else if (row.kind === 'hit-root-control') check(row.interval[0] === row.expectedRoot && row.interval[1] === row.expectedRoot && row.expectedRoot > 0, 'root point identity required');
      if (row.kind === 'arithmetic-control') {
        check(['positive-min-normal', 'negative-min-normal'].includes(row.control), 'known signed arithmetic control required');
        const sign = row.control === 'positive-min-normal' ? 1 : -1;
        check(row.queryIndex === rows.find(r => r?.group === row.group && r.kind === 'leaf')?.queryIndex
          && row.leafIndex === null && row.origin.every((v, k) => v === (row.group === 'changed' && k === 1 ? 16 : 0))
          && row.direction.every((v, k) => v === (k === 0 ? sign * arithmeticA : 0))
          && row.minimumT === arithmeticB && row.maximumT === arithmeticB
          && row.interval[0] === arithmeticB && row.interval[1] === arithmeticB, 'exact arithmetic control world metadata required');
        const key = `${row.group}/${row.control}`;
        check(!arithmeticSeen.has(key), 'duplicate arithmetic control'); arithmeticSeen.add(key);
      } else {
        const key = `${row.group}/${row.queryIndex}/${row.kind}/${row.leafIndex}`;
        check(!lookup.has(key), 'duplicate prepared identity'); lookup.set(key, i);
      }
    }
    const v = Array.from({ length: 12 }, (_, k) => output.readFloatLE(i * 48 + k * 4));
    check(v.every(Number.isFinite), 'finite output lanes required');
    const pf = v[3], cf = v[7]; check((pf === 0 || pf === 1) && (cf === 0 || cf === 1) && cf <= pf, 'explicit supported flags required');
    if (row.kind === 'invalid') { counts.invalidControls++; check(pf === 0 && cf === 0, 'invalid control accepted'); }
    else {
      counts[row.kind === 'leaf' ? 'intervals' : row.kind === 'arithmetic-control' ? 'arithmeticControls' : 'pointCases']++;
      counts[pf ? 'positionSupported' : 'positionUnresolved']++;
      counts[cf ? 'coordinateSupported' : 'coordinateUnresolved']++;
    }
    if (pf) check([0, 1, 2].every(k => v[k] <= v[k + 4]), 'ordered position box required');
    else check([0, 1, 2, 4, 5, 6].every(k => v[k] === 0), 'position fallback sentinel drift');
    if (row.kind === 'arithmetic-control') {
      const positive = row.control === 'positive-min-normal';
      check(pf === 1 && v[0] <= (positive ? minNormal : -nextNormal)
        && v[4] >= (positive ? nextNormal : -minNormal), 'signed minNormal directed endpoints not enclosed');
    }
    if (cf) {
      check(v[8] <= v[9] && v[10] <= v[11], 'ordered coordinate ranges required');
      if (row.kind === 'leaf' && v[8] >= 33 && v[9] <= 479 && v[10] >= 33 && v[11] <= 479) counts.coreAdmittedIntervals++;
    } else check(v.slice(8).every(x => x === 0), 'coordinate fallback sentinel drift');
    resultRows.push({ positionFlag: pf, coordinateFlag: cf, positionLo: v.slice(0, 3), positionHi: v.slice(4, 7), coordinate: v.slice(8) });
  });
  check(arithmeticSeen.size === 4, 'both signed arithmetic controls in both groups required');
  for (const [group, raw] of [['normal', normal80B], ['changed', changed80B]]) {
    poison(raw.subarray(observedCount * 80));
    observedCases.forEach((sample, i) => {
      check(sample && Number.isSafeInteger(sample.queryIndex) && sample.queryIndex >= 0 && vector(sample.origin) && vector(sample.direction)
        && f32(sample.parameter) && sample.parameter >= 0 && ['leaf', 'hit-root-control'].includes(sample.kind), 'valid observed world metadata required');
      const leafIndex = sample.kind === 'leaf' ? sample.leafIndex : null;
      const index = lookup.get(`${group}/${sample.queryIndex}/${sample.kind}/${leafIndex}`);
      check(index !== undefined, 'observation has no owning interval/point');
      const row = rows[index], bounds = resultRows[index];
      check(sample.parameter >= row.interval[0] && sample.parameter <= row.interval[1]
        && sample.direction.every((v, k) => v === row.direction[k])
        && sample.origin.every((v, k) => (group === 'changed' && k === 1 ? Math.fround(v + 16) : v) === row.origin[k]), 'observation ray/T mismatch');
      if (sample.kind === 'hit-root-control') check(sample.parameter === row.expectedRoot, 'observed root does not match point case');
      const v = Array.from({ length: 20 }, (_, k) => raw.readFloatLE(i * 80 + k * 4));
      check(v.every(Number.isFinite) && [6, 7, 10, 11, 19].every(k => v[k] === 0), 'finite retained record/padding required');
      if (bounds.positionFlag) for (let k = 0; k < 3; k++) { counts.checkedPositionLanes++; counts.positionEscapes += Number(v[k] < bounds.positionLo[k] || v[k] > bounds.positionHi[k]); }
      if (bounds.coordinateFlag) for (let k = 0; k < 2; k++) { counts.checkedCoordinateLanes++; counts.coordinateEscapes += Number(v[k + 4] < bounds.coordinate[k * 2] || v[k + 4] > bounds.coordinate[k * 2 + 1]); }
    });
  }
  return { ...counts, rows: resultRows, ...flags,
    interpretation: 'Whole supplied world intervals; containment checks use selected retained GPU samples only. No arbitrary-reassociation, clearance, timing or FPS certificate.' };
}
