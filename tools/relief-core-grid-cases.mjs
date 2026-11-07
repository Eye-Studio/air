import { intervalSub } from './composed-height-interval.mjs';
import { f32Sub, f32WidenUlp } from './relief-f32-ops.mjs';
const check = (ok, text) => { if (!ok) throw Error('Core grid readback: ' + text); };
export const coreGridPoison = size => Buffer.from(new Uint32Array(size / 4).fill(0x7fc0a111).buffer);

export function createReliefCoreGridCases(normal, changed, { count = 5334 } = {}) {
  check(Number.isInteger(count) && count > 0 && count <= 8192, 'bounded record count required');
  const rows = [];
  for (const [group, bytes] of [['normal', normal], ['changed', changed]]) {
    check(Buffer.isBuffer(bytes) && !(bytes.buffer instanceof SharedArrayBuffer) && bytes.length === (count + 4) * 80, 'complete owned 80B records required');
    for (let i = 0; i < count; i++) {
      const at = i * 80;
      const query = [16, 20, 72, 68].map(offset => bytes.readFloatLE(at + offset));
      const height = bytes.readFloatLE(at + 32), weight = bytes.readFloatLE(at + 36), field = bytes.readFloatLE(at + 12);
      check([...query, height, weight, field].every(Number.isFinite), 'finite retained GPU record required');
      rows.push({ group, index: i, query, height, weight, field });
    }
  }
  for (const query of [[33, 33, 370, 0], [479, 479, 370, 0], [256, 256, 370, 0], [46.9375, 60.875, 370, 0],
    [33, 256, 370, 0], [479, 256, 370, 0], [Math.fround(33 - 2 ** -18), 256, 370, 0],
    [Math.fround(479 + 2 ** -15), 256, 370, 0], [NaN, 256, 370, 0], [256, Infinity, 370, 0],
    [256, 256, 370, NaN], [256, 256, Infinity, 0], [256, 256, 370, Infinity], [256, 256, 370, Math.fround(1e31)]]) {
    rows.push({ group: 'boundary', index: rows.length - count * 2, query });
  }
  const bytes = Buffer.alloc(rows.length * 16);
  rows.forEach((row, i) => row.query.forEach((value, k) => bytes.writeFloatLE(value, i * 16 + k * 4)));
  return { bytes, rows };
}

export function analyzeReliefCoreGridReadback(grid, queries, output, rows, { forceReject = false, omitted = false, checkObserved = true } = {}) {
  check(grid?.values instanceof Float32Array && grid.values.length === grid.width * grid.height * 8
    && !(grid.values.buffer instanceof SharedArrayBuffer)
    && Buffer.isBuffer(queries) && queries.length === rows.length * 16 && rows.length > 0
    && !(queries.buffer instanceof SharedArrayBuffer) && Buffer.isBuffer(output) && !(output.buffer instanceof SharedArrayBuffer)
    && output.length === (rows.length + 4) * 32, 'exact bounded grid/query/output extent required');
  if (omitted) {
    check(output.equals(coreGridPoison(output.length)), 'omitted dispatch changed poison');
    return { omitted: true, accepted: 0, fallback: 0, records: rows.length };
  }
  check(output.subarray(rows.length * 32).equals(coreGridPoison(128)), 'tail poison changed');
  const counts = { records: rows.length, accepted: 0, fallback: 0, actualAccepted: 0, boundaryAccepted: 0 };
  for (let i = 0; i < rows.length; i++) {
    const query = [0, 1, 2, 3].map(k => queries.readFloatLE(i * 16 + k * 4));
    const [lo, hi, id, status, lower, upper, pad0, pad1] = Array.from({ length: 8 }, (_, k) => output.readFloatLE(i * 32 + k * 4));
    check([lo, hi, id, status, lower, upper, pad0, pad1].every(Number.isFinite) && pad0 === 0 && pad1 === 0, 'finite output/padding required');
    check(status === 0 || status === 1, 'explicit status required');
    if (status === 0) {
      check(lo === 0 && hi === 0 && id === -1 && lower === 0 && upper === 0, 'fallback sentinel drift'); counts.fallback++; continue;
    }
    check(!forceReject && query.every(v => Number.isFinite(v) && Math.abs(v) <= 1e30), 'invalid query/table accepted');
    check(Number.isInteger(id) && id >= 0 && id < grid.width * grid.height, 'bounded actual cell index required');
    const cell = grid.values.subarray(id * 8, id * 8 + 8), [x, y, radial] = query;
    check(x >= cell[0] && x <= cell[2] && y >= cell[1] && y <= cell[3], 'actual coordinate outside fetched cell');
    check(lo === cell[4] && hi === cell[5] && lo <= hi, 'uploaded height bounds not consumed');
    const low = intervalSub([radial, radial], [hi, hi]), high = intervalSub([radial, radial], [lo, lo]);
    check(lower <= low[0] && upper >= high[1], 'GPU subtraction envelope does not contain real endpoints');
    const lowBudget = f32WidenUlp(f32Sub([radial, radial], [hi, hi]), 1);
    const highBudget = f32WidenUlp(f32Sub([radial, radial], [lo, lo]), 1);
    check(lower >= lowBudget[0] && upper <= highBudget[1], 'GPU subtraction envelope exceeds one outward-step budget');
    if (checkObserved && rows[i].group !== 'boundary') {
      check(rows[i].weight === 1 && rows[i].height >= lo && rows[i].height <= hi
        && rows[i].field >= lower && rows[i].field <= upper, 'actual source sample/field outside GPU bounds');
    }
    counts.accepted++; counts[rows[i].group === 'boundary' ? 'boundaryAccepted' : 'actualAccepted']++;
  }
  return counts;
}
