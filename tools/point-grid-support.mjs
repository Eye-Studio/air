/**
 * Numerical QA only: world-box support for canonical pointHeightCoordinate,
 * pointHeightSample and globalReliefPointActorMask. JS transcendental padding
 * is deliberately generous, NOT a mathematical or portable WGSL certificate.
 */
import { intervalAdd as add, intervalSub as sub, intervalMul as mul,
  nextDown, nextUp } from './composed-height-interval.mjs';

const scalar = x => [x, x];
const clamp = (x, hi = 1) => Math.max(0, Math.min(hi, x));
const smooth = x => { const t = clamp(x); return t * t * (3 - 2 * t); };
const freeze = value => {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
};
function pad(lo, hi) {
  const margin = 256 * Number.EPSILON * Math.max(1, Math.abs(lo), Math.abs(hi));
  const result = [nextDown(lo - margin), nextUp(hi + margin)];
  if (!result.every(Number.isFinite)) throw RangeError('Numerical QA overflow');
  return result;
}
function square(a) {
  const r = mul(a, a);
  return [a[0] <= 0 && a[1] >= 0 ? 0 : Math.max(0, r[0]), r[1]];
}
function root(a) {
  const r = pad(Math.sqrt(Math.max(0, a[0])), Math.sqrt(a[1]));
  return [Math.max(0, r[0]), r[1]];
}
function divide(a, b) {
  if (!(b[0] > 0)) throw RangeError('Uncertain positive denominator');
  return mul(a, pad(1 / b[1], 1 / b[0]));
}
function angle(y, x) {
  if (!(x[0] > 0)) return null;
  const corners = y.flatMap(v => x.map(w => Math.atan2(v, w)));
  return pad(Math.min(...corners), Math.max(...corners));
}
function edgeRange(a, last) {
  return [Math.min(a[0], last - a[1]),
    a[0] <= last / 2 && a[1] >= last / 2 ? last / 2 : Math.min(a[1], last - a[0])];
}
function smoothRange(a, scale) {
  const r = pad(smooth(a[0] / scale), smooth(a[1] / scale));
  return r.map(x => clamp(x));
}

/** Accept an F32 frame or an immutable ordinary-array F32 snapshot. Own no aliases. */
export function pointGridBoxSupport(frame, box, { moatCells = null } = {}) {
  if (!(frame instanceof Float32Array || Array.isArray(frame) && Object.isFrozen(frame))
      || frame.length !== 32
      || typeof SharedArrayBuffer !== 'undefined' && frame.buffer instanceof SharedArrayBuffer) {
    throw TypeError('Expected F32 frame or frozen F32 snapshot');
  }
  const f = Array.from(frame);
  if (!f.every(v => Number.isFinite(v) && Math.fround(v) === v)) throw TypeError('Finite F32 frame required');
  const [width, height, blend] = [f[7], f[11], f[15]];
  if (![width, height].every(n => Number.isInteger(n) && n >= 3 && n <= 1025)
      || !(f[3] > 12000) || !(blend >= 1 && blend <= Math.min(width - 1, height - 1) / 2)
      || f[16] !== (width - 1) / 2 || f[17] !== (height - 1) / 2
      || !(f[18] > 0 && f[19] < 0) || Math.abs(f[20]) > 1 || !(f[21] > 0 && f[21] <= 1)
      || f[22] > f[23] || f[24] < 0 || f[25] < 0 || f[28] !== 1 || f[29] !== 3855) {
    throw RangeError('Invalid point frame metadata');
  }
  if (moatCells !== null && !(Number.isInteger(moatCells) && moatCells >= 1 && moatCells <= 64)) {
    throw RangeError('Invalid actor moat cells');
  }
  if (!box || !['minimum', 'maximum'].every(k => (Array.isArray(box[k]) || ArrayBuffer.isView(box[k]))
      && box[k].length === 3 && Array.from(box[k]).every(Number.isFinite))
      || box.minimum.some((v, i) => v > box.maximum[i])) throw TypeError('Finite ordered box required');
  const lastX = width - 1, lastY = height - 1;
  const result = (coordinate, rectangle, weight, moatMask, outsidePossible, fallback = null) => freeze({
    coordinate, rectangle, weight, moatMask, outsidePossible, fallback,
    mappingCertificate: false, portableWgslCertificate: false,
  });
  const unknown = reason => result(null, { x0: 0, x1: lastX, y0: 0, y1: lastY },
    [0, 1], moatCells === null ? null : [0, 1], true, `Numerical QA only: ${reason}`);
  try {
    const q = f.slice(0, 3).map((v, i) => sub([box.minimum[i], box.maximum[i]], scalar(v)));
    const dot = offset => q.reduce((sum, v, i) => add(sum, mul(v, scalar(f[offset + i]))), [0, 0]);
    const x = dot(4), y = dot(8), z = add(scalar(f[3]), dot(12));
    const h = sub(mul(scalar(f[21]), z), mul(scalar(f[20]), y));
    if (h[1] <= 0) return result(null, null, [0, 0], moatCells === null ? null : [1, 1], true);
    if (h[0] <= 0) return unknown('horizontal horizon crossing');
    const correction = divide(square(x), add(root(add(square(h), square(x))), h));
    const latitudeY = sub(y, mul(scalar(f[20]), correction));
    const latitudeX = add(z, mul(scalar(f[21]), correction));
    const ax = angle(x, h), ay = angle(latitudeY, latitudeX);
    if (!ax || !ay) return unknown('atan2 denominator crossing');
    const cx = add(scalar(f[16]), mul(ax, scalar(f[18])));
    const cy = add(scalar(f[17]), mul(ay, scalar(f[19])));
    const coordinate = { x: cx, y: cy };
    const outsidePossible = cx[0] < 0 || cx[1] > lastX || cy[0] < 0 || cy[1] > lastY;
    const rx = [Math.max(0, cx[0]), Math.min(lastX, cx[1])];
    const ry = [Math.max(0, cy[0]), Math.min(lastY, cy[1])];
    const rectangle = rx[0] > rx[1] || ry[0] > ry[1] ? null
      : { x0: rx[0], x1: rx[1], y0: ry[0], y1: ry[1] };
    let weight = [0, 0];
    if (rectangle) {
      weight = mul(smoothRange(edgeRange(rx, lastX), blend), smoothRange(edgeRange(ry, lastY), blend))
        .map(v => clamp(v));
      if (outsidePossible) weight[0] = 0;
    }
    let moatMask = null;
    if (moatCells !== null) {
      const outside = (a, last) => {
        const e = edgeRange(a, last);
        return [clamp(-e[1], moatCells), clamp(-e[0], moatCells)];
      };
      const dx = outside(cx, lastX), dy = outside(cy, lastY);
      moatMask = smoothRange(root(add(square(dx), square(dy))), moatCells);
    }
    return result(coordinate, rectangle, weight, moatMask, outsidePossible);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return unknown('arithmetic overflow or uncertain denominator');
  }
}
