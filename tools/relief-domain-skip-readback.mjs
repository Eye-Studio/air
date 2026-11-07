import { coreGridPoison } from './relief-core-grid-cases.mjs';
const check = (ok, text) => { if (!ok) throw Error('Domain skip readback: ' + text); };
const extent = (bytes, n) => Buffer.isBuffer(bytes) && !(bytes.buffer instanceof SharedArrayBuffer) && bytes.length === n;
export function analyzeReliefDomainSkipReadback({ queryIndices, reference, canonicalStats, actual, fallback, zero, omitted, recoverHits = false }) {
  check(Array.isArray(queryIndices) && queryIndices.length === 12 && new Set(queryIndices).size === 12
    && Array.from(queryIndices).every(i => Number.isSafeInteger(i) && i >= 0) && typeof recoverHits === 'boolean', 'Twelve unique fixed queries required');
  check(extent(reference, 64) && extent(canonicalStats, 256) && reference.subarray(48).equals(coreGridPoison(16))
    && canonicalStats.subarray(192).equals(coreGridPoison(64)), 'Canonical extents/tails required');
  for (const run of [actual, fallback, zero, omitted]) {
    check(run && extent(run.roots, 64) && extent(run.skipstats, 256)
      && (!recoverHits || extent(run.recovery, 256)), 'Exact bounded output set required');
    for (const [key, bytes] of Object.entries(run)) {
      check(['roots', 'skipstats', ...(recoverHits ? ['recovery'] : [])].includes(key), 'Unknown output buffer');
      if (run === omitted) check(bytes.equals(coreGridPoison(bytes.length)), 'Omitted dispatch changed poison');
      else check(bytes.subarray(key === 'roots' ? 48 : 192).equals(coreGridPoison(key === 'roots' ? 16 : 64)), 'Tail changed');
    }
  }
  const totals = { attempts: 0, skips: 0, fallbacks: 0, loops: 0, rootMismatches: 0, canonicalLoops: 0,
    ...(recoverHits ? { recoveryCalls: 0, recoveryLoops: 0 } : {}) };
  const perRay = queryIndices.map((queryIndex, i) => {
    const expected = reference.readFloatLE(i * 4), root = actual.roots.readFloatLE(i * 4);
    check([expected, root].every(v => Number.isFinite(v) && (v === -1 || v >= 0)), 'Finite root/miss required');
    const oldLoops = canonicalStats.readUInt32LE(i * 16 + 4);
    check(canonicalStats.readUInt32LE(i * 16) === 1 && oldLoops <= 1024 && canonicalStats.readUInt32LE(i * 16 + 12) === 0, 'Complete canonical counters required');
    totals.canonicalLoops += oldLoops;
    const values = Array.from({ length: 4 }, (_, k) => actual.skipstats.readUInt32LE(i * 16 + k * 4));
    check(values[0] === values[1] + values[2] && values[0] <= values[3] && values[3] <= 1024, 'Bounded domain accounting required');
    for (const [k, key] of ['attempts', 'skips', 'fallbacks', 'loops'].entries()) totals[key] += values[k];
    check(fallback.roots.readUInt32LE(i * 4) === reference.readUInt32LE(i * 4)
      && fallback.skipstats.readUInt32LE(i * 16 + 4) === 0
      && fallback.skipstats.readUInt32LE(i * 16 + 12) === oldLoops, 'Unresolved-domain fallback changed roots/steps');
    check(fallback.skipstats.readUInt32LE(i * 16) === fallback.skipstats.readUInt32LE(i * 16 + 8)
      && fallback.skipstats.readUInt32LE(i * 16) <= oldLoops, 'Unresolved-domain attempt accounting differs');
    check(zero.roots.readFloatLE(i * 4) === -1 && zero.skipstats.subarray(i * 16, i * 16 + 16).every(v => v === 0), 'Zero-direction output changed');
    const recovery = recoverHits ? Array.from({ length: 4 }, (_, k) => actual.recovery.readUInt32LE(i * 16 + k * 4)) : null;
    if (recovery) {
      check(recovery[0] <= 1 && recovery[1] <= 1024 && recovery[2] === 0 && recovery[3] === 0
        && (recovery[0] === 1 || recovery[1] === 0) && (root < 0 || recovery[0] === 1), 'Recovery calls/loops/pads required');
      if (recovery[0]) check(recovery[1] === oldLoops, 'Recovered canonical loop count differs');
      check(zero.recovery.subarray(i * 16, i * 16 + 16).every(v => v === 0), 'Zero direction recovered unexpectedly');
      const disabledRecovery = Array.from({ length: 4 }, (_, k) => fallback.recovery.readUInt32LE(i * 16 + k * 4));
      check(disabledRecovery[0] <= 1 && disabledRecovery[2] === 0 && disabledRecovery[3] === 0
        && disabledRecovery[1] === (disabledRecovery[0] ? oldLoops : 0)
        && (expected < 0 || disabledRecovery[0] === 1), 'Unresolved-domain recovery counters differ');
      totals.recoveryCalls += recovery[0]; totals.recoveryLoops += recovery[1];
    }
    totals.rootMismatches += Number(actual.roots.readUInt32LE(i * 4) !== reference.readUInt32LE(i * 4));
    return { queryIndex, expected, actual: root, attempts: values[0], skips: values[1], fallbacks: values[2], loops: values[3],
      ...(recovery ? { recoveryCalls: recovery[0], recoveryLoops: recovery[1] } : {}) };
  });
  return { ...totals, perRay, exactRoots: totals.rootMismatches === 0, performanceAccepted: false };
}
