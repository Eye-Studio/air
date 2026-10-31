/** Analyze captured diagnostics only; this does not decide mesh authority. */
export function summarizeTerrainBoundaryRecords(input) {
  if (!input || !Array.isArray(input.records) || !input.records.length || input.records.length > 8192
      || input.traceLayout?.rowsPerStep !== 3 || input.traceLayout.marker !== 0xdda01234) {
    throw Error('Boundary diagnostic layout');
  }
  const counts = { records: input.records.length, changed: 0, equalT: 0, unequalT: 0,
    bvhCellVisited: 0, bvhCellNotVisited: 0, bvhGuardOnly: 0, ddaGuardOnly: 0 };
  const changed = [];
  const bits = value => new Uint32Array(new Float32Array([value]).buffer)[0];
  for (const r of input.records) {
    if (!Array.isArray(r.traceRows) || r.traceRows.length % 3 || r.traceRows.length > 3100
        || !Array.isArray(r.accepted) || r.accepted.length > 64
        || !Array.isArray(r.dda) || !Array.isArray(r.bvh) || r.dda.length !== 4 || r.bvh.length !== 4
        || ![...r.dda, ...r.bvh].every(Number.isFinite)) throw Error('Boundary record extent');
    for (let step = 0; step < r.traceRows.length / 3; step++) {
      const [cell, , flags] = r.traceRows.slice(step * 3, step * 3 + 3);
      if (![cell, flags].every(row => Array.isArray(row) && row.length === 4)
          || cell[2] !== step || flags[2] !== 0 || flags[3] !== input.traceLayout.marker) {
        throw Error('Boundary step marker/order');
      }
    }
    const differs = r.dda.some((v, k) => bits(v) !== bits(r.bvh[k]));
    if (differs !== r.different) throw Error('Boundary change flag');
    if (!differs) continue;
    const a = r.accepted.filter(x => x.triangle === r.ddaTriangle);
    const b = r.accepted.filter(x => x.triangle === r.bvhTriangle);
    if (a.length !== 1 || b.length !== 1) throw Error('Boundary winning triangle absent/duplicate');
    for (const winner of [a[0], b[0]]) {
      if (!Number.isFinite(winner.t) || bits(winner.t) !== winner.tBits
          || !Array.isArray(winner.cell) || winner.cell.length !== 2
          || !winner.cell.every(v => Number.isInteger(v) && v >= 0 && v < 512)) throw Error('Boundary winner payload');
    }
    if (a[0].tBits !== bits(r.dda[0]) || b[0].tBits !== bits(r.bvh[0])) throw Error('Boundary winner distance');
    const visited = r.traceRows.some((row, i) => i % 3 === 0 && row[0] === b[0].cell[0] && row[1] === b[0].cell[1]);
    const equal = a[0].tBits === b[0].tBits;
    counts.changed++;
    counts[equal ? 'equalT' : 'unequalT']++;
    counts[visited ? 'bvhCellVisited' : 'bvhCellNotVisited']++;
    counts.bvhGuardOnly += Number(b[0].outsideNominal === true);
    counts.ddaGuardOnly += Number(a[0].outsideNominal === true);
    changed.push({ originalIndex: r.originalIndex, label: r.label, ddaTriangle: r.ddaTriangle,
      bvhTriangle: r.bvhTriangle, equalTBits: equal, bvhCellVisited: visited,
      ddaGuardOnly: a[0].outsideNominal, bvhGuardOnly: b[0].outsideNominal,
      distanceDifference: b[0].t - a[0].t, ddaCell: a[0].cell, bvhCell: b[0].cell });
  }
  return { scope: input.scope, sourceSHA256: input.sha256, counts, changed,
    decision: 'Diagnostic classification only; strict DDA compatibility remains failed. Does not prove exact mesh/Jolt authority or speedup.' };
}
