import { analyzeReliefWorldDomainReadback } from './relief-world-domain-cases.mjs';
const check = (ok, text) => { if (!ok) throw Error('Radial readback: ' + text); };
export function compactReliefWorldPrefix(raw, count) {
  check(Number.isSafeInteger(count) && count > 0 && count <= 65536 && Buffer.isBuffer(raw)
    && !(raw.buffer instanceof SharedArrayBuffer) && raw.length === (count + 4) * 64, 'exact owned extent required');
  for (let i = count * 64; i < raw.length; i += 4) check(raw.readUInt32LE(i) === 0x7fc0a111, 'full tail poison changed');
  const out = Buffer.alloc((count + 4) * 48);
  for (let i = 0; i < count + 4; i++) raw.copy(out, i * 48, i * 64, i * 64 + 48);
  return out;
}
export function analyzeReliefRadialReadback(prepared, raw, normal, changed, observedCases) {
  const prefix = compactReliefWorldPrefix(raw, prepared.count);
  // Reuse strict packed ray/T identity, observation ownership and prefix checks.
  analyzeReliefWorldDomainReadback(prepared, prefix, normal, changed, observedCases);
  const lookup = new Map(), rows = [];
  let supported = 0, unresolved = 0, checked = 0, escapes = 0;
  prepared.rows.forEach((row, i) => {
    const [lo, hi, flag, pad] = Array.from({ length: 4 }, (_, k) => raw.readFloatLE(i * 64 + 48 + k * 4));
    check([lo, hi, flag, pad].every(Number.isFinite) && pad === 0 && (flag === 0 || flag === 1), 'finite lanes/status/padding required');
    check(flag <= raw.readFloatLE(i * 64 + 12), 'radial accepted without position');
    if (flag) { check(lo <= hi && row.kind !== 'invalid', 'ordered supported interval required'); supported++; }
    else { check(lo === 0 && hi === 0, 'fallback sentinel changed'); unresolved++; }
    rows.push({ lo, hi, flag });
    if (row.kind === 'leaf' || row.kind === 'hit-root-control') lookup.set(`${row.group}/${row.queryIndex}/${row.kind}/${row.leafIndex}`, i);
  });
  for (const [group, bytes] of [['normal', normal], ['changed', changed]]) observedCases.forEach((sample, i) => {
    const index = lookup.get(`${group}/${sample.queryIndex}/${sample.kind}/${sample.kind === 'leaf' ? sample.leafIndex : null}`);
    check(index !== undefined, 'missing observation owner');
    const bound = rows[index], radial = bytes.readFloatLE(i * 80 + 72);
    check(Number.isFinite(radial), 'nonfinite observed radial');
    if (bound.flag) { checked++; escapes += Number(radial < bound.lo || radial > bound.hi); }
  });
  return { records: prepared.count, supported, unresolved, checked, escapes,
    completeFieldAccepted: false, performanceAccepted: false };
}
