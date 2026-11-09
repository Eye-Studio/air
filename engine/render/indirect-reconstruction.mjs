// Opt-in reference policy only; no pass ownership or default activation.
// Coverage 0 is missing GI, not an accepted visual fallback. This spatial
// heuristic cannot certify visibility across thin geometry or disocclusions.
export const INDIRECT_RECONSTRUCTION_COVERAGE = Object.freeze({
  missing: 0, sampled: 1, interpolated: 2, bypass: 3,
});
export const INDIRECT_RECONSTRUCTION_POLICY = Object.freeze({
  enabledByDefault: false, normalDot: 0.95, planeMinimum: 0.01,
  planeDistanceScale: 0.002, lowGridRadius: 1, stride: 2,
});
const finite = a => a.every(Number.isFinite);
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const normalize = a => {
  const length = Math.hypot(...a);
  return finite(a) && length > 1e-6 && Number.isFinite(length)
    ? a.map(v => v / length) : null;
};

/** Immutable 128-float packet; pixel coordinates are shared-target coordinates. */
export function indirectReconstructionRay(frame, pixel) {
  const height = frame[1], scale = Math.tan(frame[7] * Math.PI / 360);
  if (!(height > 0) || ![-1, 1].includes(frame[119])) return null;
  const uv = [(pixel[0] + 0.5 - frame[2] - frame[0] / 2) / height,
    (pixel[1] + 0.5 - height / 2) / height * frame[119]];
  return normalize([0, 1, 2].map(i => frame[72 + i]
    + uv[0] * scale * frame[76 + i] + uv[1] * scale * frame[80 + i]));
}

/** h0 normal/metricT, h1 color/reflect, h2 rough/emission/flags/sphereId. */
export function indirectReconstructionHit(h0, h1, h2) {
  if (![h0, h1, h2].every(a => a?.length === 4 && finite(Array.from(a)))) return null;
  if (h2[2] < 0 || h2[2] > 127 || Math.abs(h2[2] - Math.round(h2[2])) > 0.01) return null;
  const flags = Math.round(h2[2]), rigid = (flags & 64) !== 0;
  const emission = (flags & (2 | 64)) ? 0 : h2[1];
  const bypass = h0[3] < 0 || h0[3] >= 80 || (flags & 12) !== 0 || emission > 0.001;
  const normal = normalize(Array.from(h0).slice(0, 3));
  const factor = Math.min(1, Math.max(0.12, 1 - (rigid ? 0.04 : h1[3]) * 0.82));
  const diffuse = [0, 1, 2].map(i => (rigid ? 1 : h1[i]) * factor);
  if (!bypass && (!normal || diffuse.some(v => v < 0) || !finite(diffuse))) return null;
  return { t: h0[3], normal, diffuse, flags, sphereId: rigid ? -1 : h2[3], bypass };
}

/** Positions are camera-relative world-space metric points, rd * metricT. */
export function indirectReconstructionCompatible(target, source, targetPoint, sourcePoint) {
  if (!target || !source || target.bypass || source.bypass || target.flags !== source.flags
      || (!(target.flags & 67) && target.sphereId !== source.sphereId)
      || dot(target.normal, source.normal) < 0.95
      || !finite(targetPoint) || !finite(sourcePoint)) return false;
  const delta = sourcePoint.map((v, i) => v - targetPoint[i]);
  const tolerance = Math.max(0.01, 0.002 * Math.min(target.t, source.t));
  return Math.abs(dot(delta, target.normal)) <= tolerance
    && Math.abs(dot(delta, source.normal)) <= tolerance;
}

/**
 * CPU oracle. loadHit(sharedX,y) returns {h0,h1,h2}; loadSparse is called ONLY
 * at view-local even/even positions. base is one target RGBA value. No mutation.
 * Caller owns immutable frame/view, distinct sparse/destination, and dimensions.
 */
export function reconstructIndirectPixel({ frame, pixel, base, loadHit, loadSparse }) {
  const missing = { color: Array.from(base), coverage: 0 };
  const [width, height, eye] = frame;
  if (![width, height, eye, ...pixel].every(Number.isInteger) || width <= 0 || height <= 0
      || eye < 0 || pixel[0] < eye || pixel[0] >= eye + width || pixel[1] < 0 || pixel[1] >= height)
    return missing;
  const read = p => {
    const h = loadHit(...p);
    return indirectReconstructionHit(h.h0, h.h1, h.h2);
  };
  const target = read(pixel);
  if (!target) return missing;
  if (target.bypass) return { color: Array.from(base), coverage: 3 };
  const finish = (gi, coverage) => {
    const rgb = gi.map((v, i) => base[i] + v);
    return finite(rgb) && rgb.every(v => Math.abs(v) <= 65504)
      ? { color: [...rgb, base[3]], coverage } : missing;
  };
  const validGI = gi => gi?.length >= 3 && finite(Array.from(gi).slice(0, 3))
    && [0, 1, 2].every(i => gi[i] >= 0);
  const localX = pixel[0] - eye;
  if (localX % 2 === 0 && pixel[1] % 2 === 0) {
    const gi = loadSparse(...pixel);
    return validGI(gi) ? finish(Array.from(gi).slice(0, 3), 1) : missing;
  }
  const rd = indirectReconstructionRay(frame, pixel);
  if (!rd) return missing;
  const point = rd.map(v => v * target.t), sum = [0, 0, 0], weights = [0, 0, 0];
  let supported = false;
  for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
    const sx = 2 * (Math.floor(localX / 2) + x), sy = 2 * (Math.floor(pixel[1] / 2) + y);
    if (sx < 0 || sx >= width || sy < 0 || sy >= height) continue;
    const p = [eye + sx, sy], source = read(p), ray = indirectReconstructionRay(frame, p);
    if (!ray || !source || !indirectReconstructionCompatible(target, source, point, ray.map(v => v * source.t))) continue;
    const gi = loadSparse(...p);
    if (!validGI(gi)) continue;
    supported = true;
    const weight = 1 / (1 + (sx - localX) ** 2 + (sy - pixel[1]) ** 2);
    for (let c = 0; c < 3; c++) if (source.diffuse[c] > 0) {
      const radiance = gi[c] / source.diffuse[c];
      if (Number.isFinite(radiance)) { sum[c] += radiance * weight; weights[c] += weight; }
    }
  }
  if (!supported || target.diffuse.some((v, c) => v > 0 && weights[c] === 0)) return missing;
  return finish(sum.map((v, c) => weights[c] > 0 ? v / weights[c] * target.diffuse[c] : 0), 2);
}
