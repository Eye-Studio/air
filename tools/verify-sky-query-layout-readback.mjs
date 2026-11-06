import { createHash } from 'node:crypto';
import { verifySkyColorReadback } from './verify-sky-body-query-readback.mjs';
const check = (ok, text) => { if (!ok) throw Error(text); };

export function verifySkyLayoutReadback(report, buffers, skyIndices) {
  check(report?.ok === true && report.artifacts?.length === 19
    && new Set(report.artifacts.map(a => a.name)).size === 19, 'Exact layout artifact set required');
  const count = report.records;
  check(Number.isInteger(count) && count > 0 && count <= 65536, 'Bounded layout records required');
  for (const a of report.artifacts) {
    const b = buffers[a.name];
    check(Buffer.isBuffer(b) && b.length === a.bytes && b.length <= count * 64
      && createHash('sha256').update(b).digest('hex') === a.sha256, 'Layout artifact hash/extent');
  }
  const summaries = {};
  for (const [mode, omit, bad] of [['candidate', 'omitFirstRoot', 'badVolume'],
    ['coherent', 'coherentOmit', 'coherentBadVolume'], ['sharedSun', 'sharedOmit', 'sharedBadVolume']]) {
    const aliases = { reference: 'reference', candidate: mode, omitFirstRoot: omit, badVolume: bad };
    const artifacts = [], bytes = {};
    for (const [target, source] of Object.entries(aliases)) {
      const name = `${target}-colors.bin`, original = `${source}-colors.bin`;
      artifacts.push({ ...report.artifacts.find(a => a.name === original), name }); bytes[name] = buffers[original];
    }
    summaries[mode] = verifySkyColorReadback({ ...report, artifacts }, bytes, skyIndices);
  }
  const live = new Set(skyIndices);
  const query = (mode, slot) => buffers[`${mode}-first-requests.bin`].subarray(slot * 32, slot * 32 + 32);
  const word = (mode, suffix, slot) => buffers[`${mode}-first-${suffix}.bin`].readUInt32LE(slot * 4);
  for (const mode of ['candidate', 'coherent', 'sharedSun']) for (const [suffix, size] of [['requests', count * 64], ['ready', count * 8], ['roots', count * 8]]) {
    check(buffers[`${mode}-first-${suffix}.bin`]?.length === size, 'First-query exact extent');
  }
  const same = (a, x, b, y) => {
    check(query(a, x).equals(query(b, y)), 'First-query request permutation mismatch');
    for (const suffix of ['ready', 'roots']) check(word(a, suffix, x) === word(b, suffix, y), 'First-query word permutation mismatch');
  };
  for (let n = 0; n < count; n++) {
    same('candidate', n * 2, 'coherent', n);
    same('candidate', n * 2 + 1, 'coherent', count + n);
    same('coherent', n, 'sharedSun', n);
    for (const [mode, slots] of [['candidate', [n * 2, n * 2 + 1]], ['coherent', [n, count + n]], ['sharedSun', [n]]]) {
      for (const slot of slots) {
        check(word(mode, 'ready', slot) === (live.has(n) ? 7 : 0), 'First-query active coverage');
        if (!live.has(n)) check(query(mode, slot).every(v => v === 0) && word(mode, 'roots', slot) === 0x7fc0a111, 'Inactive first query changed');
      }
    }
    const slot = count + n;
    if (n === 0) {
      check(word('sharedSun', 'ready', slot) === 7, 'Unique shared Sun not published');
      check(query('sharedSun', slot).equals(query('coherent', count + skyIndices[0]))
        && word('sharedSun', 'roots', slot) === word('coherent', 'roots', count + skyIndices[0]), 'Shared Sun differs from canonical request/root');
    } else check(word('sharedSun', 'ready', slot) === 0 && query('sharedSun', slot).every(v => v === 0)
      && word('sharedSun', 'roots', slot) === 0x7fc0a111, 'Extra shared Sun writer');
  }
  return { valid: true, records: count, firstQueries: { candidate: skyIndices.length * 2,
    coherent: skyIndices.length * 2, sharedSun: skyIndices.length + 1 }, summaries,
    evidence: 'Offline captured query-layout consistency; not a performance or scene acceptance gate.' };
}
