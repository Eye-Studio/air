const LOCAL = 4096;
const MAX_SAMPLES = 65536;
const F32_MIN_NORMAL = 1.1754943508222875e-38;

function requireNumber(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`glass boundary ${label} must be finite`);
  }
  return value;
}

function requirePositiveFinite(value, label) {
  const n = requireNumber(value, label);
  if (!(n > 0)) throw new RangeError(`glass boundary ${label} must be positive`);
  return n;
}

function requireLocalExtent(value, label) {
  const n = requirePositiveFinite(value, label);
  if (!(n <= LOCAL)) throw new RangeError(`glass boundary ${label} local range`);
  return n;
}

function sliceCount(length, step, label) {
  const q = length / step;
  if (!Number.isFinite(q) || q > Number.MAX_SAFE_INTEGER) {
    throw new RangeError(`glass boundary ${label} overflow`);
  }
  const n = Math.ceil(q);
  if (!Number.isSafeInteger(n) || n < 1) {
    throw new RangeError(`glass boundary ${label} overflow`);
  }
  return n;
}

function addCount(a, b) {
  if (b > Number.MAX_SAFE_INTEGER - a) {
    throw new RangeError('glass boundary sample overflow');
  }
  const s = a + b;
  if (!Number.isSafeInteger(s) || s < 0) {
    throw new RangeError('glass boundary sample overflow');
  }
  return s;
}

function mulCount(a, b) {
  if (b !== 0 && a > Number.MAX_SAFE_INTEGER / b) {
    throw new RangeError('glass boundary sample overflow');
  }
  const p = a * b;
  if (!Number.isSafeInteger(p) || p < 0) {
    throw new RangeError('glass boundary sample overflow');
  }
  return p;
}

function thetaCount(radius, step) {
  const arc = 2 * Math.PI * radius;
  if (!Number.isFinite(arc) || !(arc > 0)) {
    throw new RangeError('glass boundary angular interval');
  }
  return sliceCount(arc, step, 'angular');
}

function endpoint(start, end, i, n) {
  return start + (end - start) * i / n;
}

function rectangleDistance(r, y, r0, r1, y0, y1) {
  const dr = Math.abs(r - (r0 + r1) * 0.5) - (r1 - r0) * 0.5;
  const dy = Math.abs(y - (y0 + y1) * 0.5) - (y1 - y0) * 0.5;
  return Math.hypot(Math.max(dr, 0), Math.max(dy, 0)) + Math.min(Math.max(dr, dy), 0);
}

function solidDistance(inner, outer, bottom, height, x, y, z) {
  const r = Math.hypot(x, z);
  const wall = rectangleDistance(r, y, inner, outer, bottom, height);
  const dr = r - outer;
  const dy = Math.abs(y - bottom * 0.5) - bottom * 0.5;
  const disk = Math.hypot(Math.max(dr, 0), Math.max(dy, 0)) + Math.min(Math.max(dr, dy), 0);
  return Math.min(wall, disk);
}

function cellVolume(r0, r1, y0, y1, nTheta) {
  const volume = Math.PI * (r1 * r1 - r0 * r0) * (y1 - y0) / nTheta;
  if (!Number.isFinite(volume) || !(volume > 0)) {
    throw new RangeError('glass boundary cell volume');
  }
  const packed = Math.fround(volume);
  if (!Number.isFinite(packed) || !(packed >= F32_MIN_NORMAL)) {
    throw new RangeError('glass boundary cell volume');
  }
  return packed;
}

function emitCell(out, r0, r1, y0, y1, nTheta, inner, outer, bottom, height) {
  const r = Math.sqrt(0.5 * (r0 * r0 + r1 * r1));
  const y = 0.5 * (y0 + y1);
  const dTheta = 2 * Math.PI / nTheta;
  const volume = cellVolume(r0, r1, y0, y1, nTheta);
  for (let it = 0; it < nTheta; it++) {
    const theta = (it + 0.5) * dTheta;
    const x = Math.fround(r * Math.cos(theta));
    const yy = Math.fround(y);
    const z = Math.fround(r * Math.sin(theta));
    if (![x, yy, z].every(Number.isFinite)
      || Math.abs(x) > LOCAL || Math.abs(yy) > LOCAL || Math.abs(z) > LOCAL) {
      throw new RangeError('glass boundary sample coordinate');
    }
    if (!(solidDistance(inner, outer, bottom, height, x, yy, z) < 0)) {
      throw new RangeError('glass boundary sample left authored glass');
    }
    const i = out.index;
    out.positions[i * 4] = x;
    out.positions[i * 4 + 1] = yy;
    out.positions[i * 4 + 2] = z;
    out.positions[i * 4 + 3] = 0;
    out.volumes[i] = volume;
    out.represented += volume;
    out.index = i + 1;
  }
}

function emitRegion(out, rStart, rEnd, yStart, yEnd, nRadial, nAxial, maxStep, inner, outer, bottom, height) {
  for (let ir = 0; ir < nRadial; ir++) {
    const r0 = endpoint(rStart, rEnd, ir, nRadial);
    const r1 = endpoint(rStart, rEnd, ir + 1, nRadial);
    if (!(r1 > r0) || !Number.isFinite(r0) || !Number.isFinite(r1)) {
      throw new RangeError('glass boundary radial interval');
    }
    const nTheta = thetaCount(r1, maxStep);
    for (let iy = 0; iy < nAxial; iy++) {
      const y0 = endpoint(yStart, yEnd, iy, nAxial);
      const y1 = endpoint(yStart, yEnd, iy + 1, nAxial);
      if (!(y1 > y0) || !Number.isFinite(y0) || !Number.isFinite(y1)) {
        throw new RangeError('glass boundary axial interval');
      }
      emitCell(out, r0, r1, y0, y1, nTheta, inner, outer, bottom, height);
    }
  }
}

function regionCount(rStart, rEnd, nRadial, nAxial, maxStep, maxSamples, running) {
  if (nRadial > maxSamples || nAxial > maxSamples) {
    throw new RangeError('glass boundary sample budget');
  }
  const axialCells = mulCount(nRadial, nAxial);
  if (axialCells > maxSamples) throw new RangeError('glass boundary sample budget');
  let extra = 0;
  for (let ir = 0; ir < nRadial; ir++) {
    const r1 = endpoint(rStart, rEnd, ir + 1, nRadial);
    const nTheta = thetaCount(r1, maxStep);
    extra = addCount(extra, mulCount(nTheta, nAxial));
    if (addCount(running, extra) > maxSamples) {
      throw new RangeError('glass boundary sample budget');
    }
  }
  return extra;
}

export function createGlassBoundaryQuadrature(vessel, {
  maxStep = 0.008,
  maxSamples = MAX_SAMPLES,
} = {}) {
  if (!vessel || typeof vessel !== 'object') {
    throw new TypeError('glass boundary vessel');
  }
  const inner = requireLocalExtent(vessel.innerRadius, 'innerRadius');
  const outer = requireLocalExtent(vessel.outerRadius, 'outerRadius');
  const height = requireLocalExtent(vessel.height, 'height');
  const bottom = requireLocalExtent(vessel.bottomThickness, 'bottomThickness');
  if (!(outer > inner) || !(bottom < height)) {
    throw new RangeError('glass boundary vessel dimensions');
  }
  const step = requirePositiveFinite(maxStep, 'maxStep');
  if (!(Math.fround(step) > 0) || !Number.isFinite(Math.fround(step))) {
    throw new RangeError('glass boundary maxStep must be positive representable');
  }
  if (!Number.isInteger(maxSamples) || maxSamples < 1 || maxSamples > MAX_SAMPLES) {
    throw new RangeError('glass boundary maxSamples');
  }
  const analyticVolume = Math.PI * outer * outer * bottom
    + Math.PI * (outer * outer - inner * inner) * (height - bottom);
  if (!Number.isFinite(analyticVolume) || !(analyticVolume > 0)) {
    throw new RangeError('glass boundary analytic volume');
  }

  const nRadialBottom = sliceCount(outer, step, 'bottom radial');
  const nAxialBottom = sliceCount(bottom, step, 'bottom axial');
  const nRadialWall = sliceCount(outer - inner, step, 'wall radial');
  const nAxialWall = sliceCount(height - bottom, step, 'wall axial');
  const nBottom = regionCount(0, outer, nRadialBottom, nAxialBottom, step, maxSamples, 0);
  const nWall = regionCount(inner, outer, nRadialWall, nAxialWall, step, maxSamples, nBottom);
  const sampleCount = addCount(nBottom, nWall);

  const positions = new Float32Array(mulCount(sampleCount, 4));
  const volumes = new Float32Array(sampleCount);
  const out = { positions, volumes, index: 0, represented: 0 };
  emitRegion(out, 0, outer, 0, bottom, nRadialBottom, nAxialBottom, step,
    inner, outer, bottom, height);
  emitRegion(out, inner, outer, bottom, height, nRadialWall, nAxialWall, step,
    inner, outer, bottom, height);
  if (out.index !== sampleCount) {
    throw new RangeError('glass boundary sample count mismatch');
  }
  const representedVolume = out.represented;
  if (!Number.isFinite(representedVolume) || !(representedVolume > 0)) {
    throw new RangeError('glass boundary represented volume');
  }
  return {
    positions,
    volumes,
    sampleCount,
    analyticVolume,
    representedVolume,
    volumeError: Math.abs(representedVolume - analyticVolume),
  };
}
