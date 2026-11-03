import { pointFrameIntervalArithmetic as arithmetic } from './point-frame-segment.mjs';

const { add, subtract, multiply, divide, square, sqrt } = arithmetic;
const fixed = n => [n, n];
const normalize = a => {
  const n = Math.hypot(...a);
  if (!(n > 0) || !Number.isFinite(n)) throw Error('Point view basis');
  return a.map(v => v / n);
};
// ray-header.js createCoverageSamplePatternWGSL: framebuffer offsets, not UVs.
const coverageOffsets = [[0, 0], [-.25, -.25], [.25, -.25], [-.25, .25], [.25, .25]];

/** Continuous camera-coefficient enclosure for a view-local mono rectangle and
 * the declared coverage phases. Padding is explicit caller policy, NOT a proved
 * bound on WGSL tan/normalize/FMA implementation error or a GPU certificate.
 * An uncertain normalization cone returns null. */
export function boundPrimaryCameraDirections(uniforms, rectangle, { padding = 0, coveragePhases = [0] } = {}) {
  if (!Array.isArray(uniforms) || uniforms.length !== 124 || !Array.from(uniforms).every(Number.isFinite)
    || ![uniforms[0], uniforms[1]].every(n => Number.isSafeInteger(n) && n > 0 && n <= 32768)
    || !(uniforms[7] > 0 && uniforms[7] < 180) || uniforms[2] !== 0
    || !Number.isFinite(padding) || padding < 0 || padding > 1e-3)
    throw Error('Point view mono unjittered camera');
  if (!Array.isArray(coveragePhases) || coveragePhases.length < 1 || coveragePhases.length > 5
    || !Array.from(coveragePhases).every(n => Number.isInteger(n) && n >= 0 && n <= 4)
    || new Set(coveragePhases).size !== coveragePhases.length)
    throw Error('Point view coverage phases');
  if (!Number.isInteger(uniforms[107]) || !coveragePhases.includes(uniforms[107]))
    throw Error('Point view mono unjittered camera: selected coverage phase must be included');
  const jittered = coveragePhases.some(phase => phase !== 0);
  if (jittered && uniforms[119] !== -1 && uniforms[119] !== 1)
    throw Error('Point view coverage Y sign');
  const { x0, y0, x1, y1 } = rectangle ?? {};
  if (![x0, y0, x1, y1].every(Number.isInteger) || x0 < 0 || y0 < 0 || x1 > uniforms[0]
    || y1 > uniforms[1] || x1 <= x0 || y1 <= y0) throw Error('Point view pixel rectangle');
  const forward = normalize(uniforms.slice(72, 75)), right = normalize(uniforms.slice(76, 79)), up = normalize(uniforms.slice(80, 83));
  if ([[forward, right], [forward, up], [right, up]].some(([a, b]) => Math.abs(a.reduce((sum, v, i) => sum + v * b[i], 0)) > 1e-4))
    throw Error('Point view orthogonal camera basis');
  let uvX = divide(subtract([x0 + .5, x1 - .5], fixed(uniforms[0] / 2)), fixed(uniforms[1]));
  let uvY = divide(subtract(fixed(uniforms[1] / 2), [y0 + .5, y1 - .5]), fixed(uniforms[1]));
  if (jittered) {
    const dx = coveragePhases.map(phase => coverageOffsets[phase][0]);
    const dy = coveragePhases.map(phase => coverageOffsets[phase][1] * uniforms[119]);
    // proScreenUv adds dx/resY and dy*u.prevCamRight.w/resY after its base Y flip.
    uvX = add(uvX, divide([Math.min(...dx), Math.max(...dx)], fixed(uniforms[1])));
    uvY = add(uvY, divide([Math.min(...dy), Math.max(...dy)], fixed(uniforms[1])));
  }
  const scale = fixed(Math.tan(uniforms[7] * Math.PI / 360));
  const raw = forward.map((v, i) => add(fixed(v), add(multiply(uvX, fixed(right[i] * scale[0])), multiply(uvY, fixed(up[i] * scale[0])))));
  const norm2 = raw.reduce((sum, v) => add(sum, square(v)), fixed(0));
  if (!(norm2[0] > 1e-20)) return null;
  const norm = sqrt(norm2);
  return raw.map(v => {
    const range = divide(v, norm);
    return padding > 0 ? add(range, [-padding, padding]) : range;
  });
}
