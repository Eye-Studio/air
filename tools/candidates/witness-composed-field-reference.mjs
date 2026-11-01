import { pointFieldFrameCoordinate } from '../../engine/terrain/point-height-field.mjs';
import { boundPointFrameSegment, pointFrameIntervalArithmetic as I } from '../../engine/terrain/point-frame-segment.mjs';
import { qualifyOutwardComponentsPacket } from '../../engine/terrain/outward-components-packet.mjs';

const fixed = x => [x, x], vector = a => ({ x: a[0], y: a[1], z: a[2] });
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const mix = (a, b, t) => a * (1 - t) + b * t;
const smooth = x => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };
const valid = a => Array.isArray(a) && a.length === 3 && a.every(Number.isFinite);
const rangeValid = a => Array.isArray(a) && a.length === 2 && a.every(Number.isFinite) && a[0] <= a[1];
const scale = (a, b) => I.multiply(a, fixed(b));
const plus = a => a.reduce(I.add, fixed(0));
const clipUnit = a => [Math.max(0, Math.min(1, a[0])), Math.max(0, Math.min(1, a[1]))];
function smoothRange(edge, blend) {
  const t = clipUnit(I.divide(edge, fixed(blend)));
  const endpoint = value => I.multiply(I.square(fixed(value)), I.subtract(fixed(3), scale(fixed(value), 2)));
  return [Math.max(0, endpoint(t[0])[0]), Math.min(1, endpoint(t[1])[1])];
}
function angles(y, x) {
  if (!(x[0] > 0)) return null;
  const v = [Math.atan2(y[0], x[0]), Math.atan2(y[0], x[1]), Math.atan2(y[1], x[0]), Math.atan2(y[1], x[1])];
  // Same explicit heuristic libm allowance as the stored-frame diagnostics,
  // not a portable directed-rounding guarantee for atan2.
  const allowance = 16 * Number.EPSILON * Math.max(1, ...v.map(Math.abs));
  return [Math.min(...v) - allowance, Math.max(...v) + allowance];
}

/** Diagnostic domain: v3 parent1, ONE fine ERP window with weight exactly1
 * throughout each admitted segment. Includes the entire point edge blend and
 * outside-point region. No coarse/fine seam, poles, v4, mesh masks or GPU-f32
 * execution certificate. All samples and constants come from owned bytes.
 */
export function createWitnessComposedFieldReference({ packet, radius, camera, origin, direction,
  maxSourceCells = 1048576 } = {}) {
  if (!(packet instanceof Float32Array) || !valid(origin) || !valid(direction)
      || !valid(camera?.position) || !valid(camera?.up) || !Number.isFinite(camera.height)
      || !Number.isFinite(radius) || radius <= 0 || !Number.isSafeInteger(maxSourceCells) || maxSourceCells < 1
      || typeof SharedArrayBuffer !== 'undefined' && packet.buffer instanceof SharedArrayBuffer) {
    throw TypeError('Owned witness field inputs');
  }
  const p = packet.slice(), qualification = qualifyOutwardComponentsPacket(p);
  if (!qualification.qualified || !qualification.hasFine || qualification.radius !== radius) throw Error('Qualified single-point fine source required');
  const d = p[15], frame = p.slice(d + 4, d + 36), width = frame[7], height = frame[11];
  const point = p.subarray(p[d + 2]), fine = p.subarray(p[9], d);
  const ro = [...origin], rd = [...direction], cam = [...camera.position], up = [...camera.up], camHeight = camera.height;
  if (Math.abs(dot(up, up) - 1) > 1e-12 || !(Math.hypot(...rd) > 0)) throw RangeError('Unit radial camera and nonzero direction');
  // Bound the affine ray coefficients before introducing t. Bounding three
  // independent coordinate boxes first loses the grazing-ray dot cancellation.
  const delta0 = ro.map((v, i) => I.subtract(fixed(v), fixed(cam[i])));
  const vertical0 = plus(delta0.map((v, i) => scale(v, up[i])));
  const verticalRate = plus(rd.map((v, i) => I.multiply(fixed(v), fixed(up[i]))));
  const tangent0 = delta0.map((v, i) => I.subtract(v, scale(vertical0, up[i])));
  const tangentRate = rd.map((v, i) => I.subtract(fixed(v), scale(verticalRate, up[i])));
  let cells = 0, exhausted = false;
  const at = t => ro.map((v, i) => v + rd[i] * t);
  const parentCoordinate = pos => {
    const q = pos.map((v, i) => up[i] * (radius + camHeight) + v - cam[i]);
    const lat = Math.atan2(q[1], Math.hypot(q[0], q[2])) * 180 / Math.PI;
    const lon = Math.atan2(q[0], q[2]) * 180 / Math.PI;
    const east = ((lon + 180 - p[11] * 5) % 360 + 360) % 360;
    const south = 90 - p[12] * 5 - lat;
    return east >= .5 && east <= 9.5 && south >= .5 && south <= 9.5 ? [east * 60 + .5, south * 60 + .5] : null;
  };
  const sampleGrid = (data, w, x, y) => {
    const ix = Math.floor(x), iy = Math.floor(y), u = x - ix, v = y - iy;
    return mix(mix(data[iy * w + ix], data[iy * w + ix + 1], u),
      mix(data[(iy + 1) * w + ix], data[(iy + 1) * w + ix + 1], u), v);
  };
  function inspect(t) {
    if (!Number.isFinite(t) || t < 0 || t > 1e12) throw RangeError('Witness field t');
    const pos = at(t), parentUV = parentCoordinate(pos);
    if (!parentUV) return null;
    const parentHeight = sampleGrid(fine, 602, ...parentUV), uv = pointFieldFrameCoordinate(frame, pos);
    if (!uv) return null;
    let weight = 0, pointHeight = null;
    if (uv[0] >= 0 && uv[0] <= width - 1 && uv[1] >= 0 && uv[1] <= height - 1) {
      weight = smooth(Math.min(uv[0], width - 1 - uv[0]) / frame[15])
        * smooth(Math.min(uv[1], height - 1 - uv[1]) / frame[15]);
      if (weight > 0) pointHeight = sampleGrid(point, width, uv[0], uv[1]);
    }
    const delta = pos.map((v, i) => v - cam[i]), vertical = dot(delta, up), ch = camHeight + vertical;
    const tt = delta.reduce((s, v, i) => s + (v - up[i] * vertical) ** 2, 0);
    const altitude = (ch * (2 * radius + ch) + tt) / (Math.sqrt((radius + ch) ** 2 + tt) + radius);
    const heightValue = weight > 0 ? mix(parentHeight, pointHeight, weight) : parentHeight;
    return { field: altitude - heightValue, altitude, height: heightValue, parentHeight, pointHeight, pointWeight: weight, pointUV: uv, parentUV };
  }
  function gridBound(data, w, h, xr, yr) {
    if (xr[0] < 0 || xr[1] > w - 1 || yr[0] < 0 || yr[1] > h - 1) return null;
    const x0 = Math.min(w - 2, Math.floor(xr[0])), x1 = Math.min(w - 2, Math.floor(xr[1]));
    const y0 = Math.min(h - 2, Math.floor(yr[0])), y1 = Math.min(h - 2, Math.floor(yr[1]));
    const count = (x1 - x0 + 1) * (y1 - y0 + 1);
    if (cells + count > maxSourceCells) { exhausted = true; return null; }
    cells += count;
    let lo = Infinity, hi = -Infinity;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const us = [clipUnit(I.subtract(fixed(xr[0]), fixed(x))), clipUnit(I.subtract(fixed(xr[1]), fixed(x)))];
      const vs = [clipUnit(I.subtract(fixed(yr[0]), fixed(y))), clipUnit(I.subtract(fixed(yr[1]), fixed(y)))];
      for (const u of us) for (const v of vs) {
        const row = yy => I.add(I.multiply(fixed(data[yy * w + x]), I.subtract(fixed(1), u)),
          I.multiply(fixed(data[yy * w + x + 1]), u));
        const value = I.add(I.multiply(row(y), I.subtract(fixed(1), v)), I.multiply(row(y + 1), v));
        lo = Math.min(lo, value[0]); hi = Math.max(hi, value[1]);
      }
    }
    return [lo, hi];
  }
  function enclose(tRange) {
    if (!rangeValid(tRange) || tRange[0] < 0 || tRange[1] > 1e12) throw RangeError('Witness interval');
    if (exhausted) return null;
    const pos = ro.map((v, i) => I.add(fixed(v), scale(tRange, rd[i])));
    const q = pos.map((v, i) => I.add(I.multiply(fixed(up[i]), I.add(fixed(radius), fixed(camHeight))), I.subtract(v, fixed(cam[i]))));
    const lon = angles(q[0], q[2]), lat = angles(q[1], I.sqrt(I.add(I.square(q[0]), I.square(q[2]))));
    if (!lon || !lat) return null;
    let east = I.add(scale(lon, 180 / Math.PI), fixed(180 - p[11] * 5));
    const wrapLo = Math.floor(east[0] / 360), wrapHi = Math.floor(east[1] / 360);
    if (wrapLo !== wrapHi) return null;
    east = I.subtract(east, fixed(wrapLo * 360));
    const south = I.subtract(fixed(90 - p[12] * 5), scale(lat, 180 / Math.PI));
    if (east[0] < .5 || east[1] > 9.5 || south[0] < .5 || south[1] > 9.5) return null;
    const parent = gridBound(fine, 602, 602, I.add(scale(east, 60), fixed(.5)), I.add(scale(south, 60), fixed(.5)));
    if (!parent) return null;
    const projection = boundPointFrameSegment({ frame, origin: vector(ro), direction: vector(rd), tRange });
    if (!projection) return null;
    const { x, y } = projection.coordinate;
    let heightRange = parent;
    if (!(x[1] <= 0 || x[0] >= width - 1 || y[1] <= 0 || y[0] >= height - 1)) {
      const edge = (v, last) => {
        const other = I.subtract(fixed(last), v);
        return [Math.min(v[0], other[0]), Math.min(v[1], other[1])];
      };
      const wx = smoothRange(edge(x, width - 1), frame[15]), wy = smoothRange(edge(y, height - 1), frame[15]);
      const weight = clipUnit(I.multiply(wx, wy));
      const local = gridBound(point, width, height, [Math.max(0, x[0]), Math.min(width - 1, x[1])],
        [Math.max(0, y[0]), Math.min(height - 1, y[1])]);
      if (!local) return null;
      const pureCore = x[0] >= frame[15] && x[1] <= width - 1 - frame[15]
        && y[0] >= frame[15] && y[1] <= height - 1 - frame[15];
      heightRange = pureCore ? local : I.add(parent, I.multiply(I.subtract(local, parent), weight));
    }
    const vertical = I.add(vertical0, I.multiply(verticalRate, tRange)), ch = I.add(fixed(camHeight), vertical);
    const tangent = tangent0.map((v, i) => I.add(v, I.multiply(tangentRate[i], tRange))), tt = plus(tangent.map(I.square));
    const numerator = I.add(I.multiply(ch, I.add(fixed(2 * radius), ch)), tt);
    const denominator = I.add(I.sqrt(I.add(I.square(I.add(fixed(radius), ch)), tt)), fixed(radius));
    return I.subtract(I.divide(numerator, denominator), heightRange);
  }
  return Object.freeze({ sample: t => inspect(t)?.field ?? null, inspect, enclose,
    counters: () => ({ sourceCells: cells, sourceBudgetExhausted: exhausted }),
    domain: 'v3 point blend plus parent fine ERP with weight1; continuous stored coefficients, heuristic libm widening, not GPU-f32 or physical first-hit proof' });
}
