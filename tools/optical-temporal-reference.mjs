import { packOpticalTemporalSettings } from '../engine/render/optical-temporal-settings.mjs';

const finiteLimit = Math.fround(1e30);
const finite4 = (values, at) => [0, 1, 2, 3].every(k => Number.isFinite(values[at + k]) && Math.abs(values[at + k]) <= finiteLimit);
function guideValid(g, n, at) {
  if (!finite4(g, at) || !finite4(n, at)) return false;
  const [depth, previousDepth, , key] = g.subarray(at, at + 4);
  if (depth < 0 || previousDepth < 0 || !Number.isInteger(key) || key < 0 || key >= 2 ** 24) return false;
  if (depth === 0) return key === 0;
  const squared = n[at] ** 2 + n[at + 1] ** 2 + n[at + 2] ** 2;
  return key > 0 && squared > Math.fround(.9) && squared < Math.fround(1.1);
}

/** Independent F64 accumulation oracle over RGBA Float32Array inputs. Settings
 * use the shared packet ABI; no shader source is imported or translated.
 * Output arrays are F32, including an unquantized normal copy (GPU normal output
 * additionally rounds to F16). Max 65536 pixels bounds this offline diagnostic.
 * Inputs must be central guides and complete optical reactive footprints supplied
 * by the caller. No visibility, denoising, image quality or runtime certificate. */
export function resolveOpticalTemporalReference({ width, height, sample, guide, normal, motion, reactive,
  prevMean, prevGuide, prevNormal, prevReactive, maxHistory = 64, historyValid = false,
  depthAbsolute = .01, depthRelative = .002, normalCosine = .95, cocTolerance = .5 } = {}) {
  const packet = packOpticalTemporalSettings({ width, height, maxHistory, historyValid,
    depthAbsolute, depthRelative, normalCosine, cocTolerance });
  const tolerances = new Float32Array(packet.buffer, packet.byteOffset, 8);
  [depthAbsolute, depthRelative, normalCosine, cocTolerance] = tolerances.slice(4);
  const pixels = width * height;
  if (pixels > 65536) throw RangeError('Offline temporal reference pixel limit');
  for (const values of [sample, guide, normal, motion, reactive, prevMean, prevGuide, prevNormal, prevReactive])
    if (!(values instanceof Float32Array) || values.buffer instanceof SharedArrayBuffer || values.length !== pixels * 4)
      throw TypeError('Temporal reference inputs must be nonshared RGBA Float32Array with exact extent');
  const nextMean = new Float32Array(pixels * 4), nextGuide = new Float32Array(pixels * 4),
    nextNormal = new Float32Array(pixels * 4), nextReactive = new Float32Array(pixels * 4);
  const compatible = (at, old) => {
    if (!guideValid(prevGuide, prevNormal, old) || guide[at + 3] !== prevGuide[old + 3]) return false;
    if ((guide[at] === 0) !== (prevGuide[old] === 0)) return false;
    if (guide[at] > 0) {
      const expectedDepth = guide[at + 1];
      if (expectedDepth <= 0 || Math.abs(prevGuide[old] - expectedDepth) > Math.max(depthAbsolute, depthRelative * expectedDepth)) return false;
      const alignment = normal[at] * prevNormal[old] + normal[at + 1] * prevNormal[old + 1] + normal[at + 2] * prevNormal[old + 2];
      if (alignment < normalCosine) return false;
    }
    const a = guide[at + 2], b = prevGuide[old + 2];
    return !((a < 0 && b > 0) || (a > 0 && b < 0)) && Math.abs(a - b) <= cocTolerance;
  };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const at = (y * width + x) * 4;
    const good = finite4(sample, at) && guideValid(guide, normal, at);
    const unsafe = !good || !(reactive[at] <= 0) || !finite4(motion, at) || motion[at + 2] < .5 || motion[at + 3] > .5;
    const taps = [];
    if (!unsafe && historyValid) {
      const px = x - motion[at], py = y - motion[at + 1];
      if (px > -1 && py > -1 && px < width && py < height) {
        const left = Math.floor(px), top = Math.floor(py), fx = px - left, fy = py - top;
        for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
          const qx = left + dx, qy = top + dy, weight = (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy);
          if (weight <= 0 || qx < 0 || qy < 0 || qx >= width || qy >= height) continue;
          const old = (qy * width + qx) * 4, count = prevMean[old + 3];
          if (!(prevReactive[old] <= 0) || !compatible(at, old) || !finite4(prevMean, old) || count < 1 || count > maxHistory) continue;
          taps.push({ old, weight, count });
        }
      }
    }
    if (good) {
      nextMean.set([...sample.subarray(at, at + 3), 1], at);
      nextGuide.set(guide.subarray(at, at + 4), at); nextNormal.set(normal.subarray(at, at + 4), at);
      const coverage = taps.reduce((sum, tap) => sum + tap.weight, 0);
      const weightedCount = taps.reduce((sum, tap) => sum + tap.weight * tap.count, 0);
      if (coverage >= .5 && weightedCount > 0) {
        const history = Math.min(weightedCount / coverage, maxHistory - 1);
        for (let channel = 0; channel < 3; channel++) {
          const oldMean = taps.reduce((sum, tap) => sum + tap.weight * tap.count * prevMean[tap.old + channel], 0) / weightedCount;
          nextMean[at + channel] = (oldMean * history + sample[at + channel]) / (history + 1);
        }
        nextMean[at + 3] = history + 1;
      }
    }
    nextReactive.set([unsafe ? 1 : 0, 0, 0, 1], at);
  }
  return { nextMean, nextGuide, nextNormal, nextReactive };
}
