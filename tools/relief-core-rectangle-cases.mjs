import { intervalSub } from './composed-height-interval.mjs';
import { f32Sub, f32WidenUlp } from './relief-f32-ops.mjs';
import { coreGridPoison } from './relief-core-grid-cases.mjs';
const check = (ok, text) => { if (!ok) throw Error('Core rectangle: ' + text); };
export function createReliefCoreRectangleCases(raw, prepared) {
  const count = prepared?.count;
  check(Number.isSafeInteger(count) && count > 0 && count <= 65500 && Array.isArray(prepared.rows)
    && prepared.rows.length === count && Array.from(prepared.rows).every(r => r && ['normal', 'changed'].includes(r.group)
      && ['leaf', 'hit-root-control', 'invalid', 'arithmetic-control'].includes(r.kind))
    && Buffer.isBuffer(raw) && !(raw.buffer instanceof SharedArrayBuffer)
    && raw.length === (count + 4) * 64, 'Owned actual world-domain records required');
  check(raw.subarray(count * 64).equals(coreGridPoison(256)), 'World-domain tail poison changed');
  const rows = prepared.rows.map((r, i) => ({ group: r.group, index: i, kind: r.kind }));
  const controls = [
    { q: [33, 33, 33, 33], r: [370, 370] },
    { q: [479, 479, 479, 479], r: [370, 370] },
    { q: [33, 479, 33, 479], r: [100, 400] },
    { q: [46.9375, 46.9375, 60.875, 60.875], r: [370, 371] },
    { q: [46, 48, 60, 62], r: [370, 371] },
    { q: [32, 34, 33, 34], r: [370, 371], invalid: true },
    { q: [33, 34, 478, 480], r: [370, 371], invalid: true },
    { q: [NaN, 34, 33, 34], r: [370, 371], invalid: true },
    { q: [34, 33, 33, 34], r: [370, 371], invalid: true },
    { q: [33, 34, 33, 34], r: [371, 370], invalid: true },
    { q: [33, 34, 33, 34], r: [370, 371], projection: 0, invalid: true },
    { q: [33, 34, 33, 34], r: [370, 371], radial: 0, invalid: true },
  ];
  const bytes = Buffer.alloc((count + controls.length) * 64); raw.copy(bytes, 0, 0, count * 64);
  controls.forEach((c, j) => {
    const i = count + j; bytes.writeFloatLE(1, i * 64 + 12); bytes.writeFloatLE(c.projection ?? 1, i * 64 + 28);
    c.q.forEach((v, k) => bytes.writeFloatLE(v, i * 64 + 32 + k * 4));
    c.r.forEach((v, k) => bytes.writeFloatLE(v, i * 64 + 48 + k * 4));
    bytes.writeFloatLE(c.radial ?? 1, i * 64 + 56);
    rows.push({ group: 'boundary', index: j, invalid: c.invalid === true });
  });
  return { bytes, rows, actualCount: count };
}
export function analyzeReliefCoreRectangleReadback(grid, queries, output, rows, { forceReject = false, omitted = false } = {}) {
  check(grid?.values instanceof Float32Array && !(grid.values.buffer instanceof SharedArrayBuffer)
    && grid.values.length === grid.width * grid.height * 8 && Array.isArray(rows) && rows.length > 0 && rows.length <= 65536
    && Array.from(rows).every(Boolean) && Buffer.isBuffer(queries) && queries.length === rows.length * 64
    && !(queries.buffer instanceof SharedArrayBuffer) && Buffer.isBuffer(output) && !(output.buffer instanceof SharedArrayBuffer)
    && output.length === (rows.length + 4) * 32, 'Exact nonshared input/output extents required');
  if (omitted) { check(output.equals(coreGridPoison(output.length)), 'Omitted dispatch changed poison'); return { omitted: true, accepted: 0, records: rows.length }; }
  check(output.subarray(rows.length * 32).equals(coreGridPoison(128)), 'Tail poison changed');
  const result = { records: rows.length, accepted: 0, fallback: 0, actualAccepted: 0, boundaryAccepted: 0, multiCellAccepted: 0,
    selectedCells: 0, maximumCells: 0, rows: [], conditionalFiniteParentRequired: true, canRejectRay: false, performanceAccepted: false };
  for (let i = 0; i < rows.length; i++) {
    const [lo, hi, count, flag, lower, upper, p0, p1] = Array.from({ length: 8 }, (_, k) => output.readFloatLE(i * 32 + k * 4));
    check([lo, hi, count, flag, lower, upper, p0, p1].every(Number.isFinite) && p0 === 0 && p1 === 0 && [0, 1].includes(flag), 'Finite output/status/padding required');
    if (!flag) {
      check([lo, hi, count, lower, upper].every(v => v === 0), 'Fallback sentinel changed');
      result.fallback++; result.rows.push({ height: null, field: null, cells: 0 }); continue;
    }
    check(!forceReject && !rows[i].invalid && queries.readFloatLE(i * 64 + 12) === 1
      && queries.readFloatLE(i * 64 + 28) === 1 && queries.readFloatLE(i * 64 + 56) === 1, 'Unsupported input/table accepted');
    const input = Array.from({ length: 16 }, (_, k) => queries.readFloatLE(i * 64 + k * 4));
    check(input.every(v => Number.isFinite(v) && Math.abs(v) <= 1e30) && input[15] === 0
      && [0, 1, 2].every(k => input[k] <= input[k + 4]), 'Finite position/ordered box/radial padding required');
    const q = Array.from({ length: 4 }, (_, k) => queries.readFloatLE(i * 64 + 32 + k * 4));
    const radial = [queries.readFloatLE(i * 64 + 48), queries.readFloatLE(i * 64 + 52)];
    check([...q, ...radial].every(v => Number.isFinite(v) && Math.abs(v) <= 1e30) && q[0] <= q[1] && q[2] <= q[3] && radial[0] <= radial[1], 'Finite ordered ranges required');
    check([...q, ...radial].every(v => v === 0 || Math.abs(v) >= 2 ** -126)
      && lo <= hi && lower <= upper, 'Normal operands and ordered output required');
    check(q[0] >= grid.coordinate.x[0] && q[1] <= grid.coordinate.x[1] && q[2] >= grid.coordinate.y[0] && q[3] <= grid.coordinate.y[1], 'Rectangle outside source core');
    let minimum = Infinity, maximum = -Infinity, selected = 0;
    for (let c = 0; c < grid.width * grid.height; c++) {
      const v = grid.values.subarray(c * 8, c * 8 + 8);
      if (v[0] > q[1] || v[2] < q[0] || v[1] > q[3] || v[3] < q[2]) continue;
      minimum = Math.min(minimum, v[4]); maximum = Math.max(maximum, v[5]); selected++;
    }
    check(selected > 0 && count === selected && lo === minimum && hi === maximum, 'Closed-rectangle source union/count differs');
    const real = intervalSub(radial, [lo, hi]), budget = f32WidenUlp(f32Sub(radial, [lo, hi]), 1);
    check(lower <= real[0] && upper >= real[1] && lower >= budget[0] && upper <= budget[1], 'Field enclosure/rounding budget differs');
    result.accepted++; result[rows[i].group === 'boundary' ? 'boundaryAccepted' : 'actualAccepted']++;
    result.multiCellAccepted += Number(count > 1); result.selectedCells += count; result.maximumCells = Math.max(result.maximumCells, count);
    result.rows.push({ height: [lo, hi], field: [lower, upper], cells: count });
  }
  return result;
}
