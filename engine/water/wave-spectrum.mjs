/**
 * Bounded headless finite-depth directional linear wave spectrum (JONSWAP+TMA).
 * Discrete mid-bin modes for lake surface work — not a nonlinear storm/shore solver.
 */

const MAX_MODES = 64;
const DIRECTION_OFFSETS = Object.freeze([-Math.PI / 6, 0, Math.PI / 6]);
const DIRECTION_WEIGHTS = Object.freeze([1, 2, 1]);
const DIRECTION_WEIGHT_SUM = 4;
const FREQ_LO_FACTOR = 0.5;
const FREQ_HI_FACTOR = 3;
const SIGMA_BELOW = 0.07;
const SIGMA_ABOVE = 0.09;
const JONSWAP_EXP = 1.25;
const DEEP_KH = 20;
const DISPERSION_ITERS = 80;
const DISPERSION_EXPAND = 48;
const MIN_NORMAL = 2.2250738585072014e-308;

function requireFiniteNumber(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value))
    throw new RangeError(`wave spectrum ${name}`);
  return value;
}

function requireNonNegativeFinite(value, name) {
  const n = requireFiniteNumber(value, name);
  if (n < 0) throw new RangeError(`wave spectrum ${name}`);
  return n;
}

function requirePositiveFinite(value, name) {
  const n = requireFiniteNumber(value, name);
  if (!(n > 0)) throw new RangeError(`wave spectrum ${name}`);
  return n;
}

function requireUint32(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)
    || !Number.isInteger(value) || value < 0 || value > 0xffffffff)
    throw new RangeError(`wave spectrum ${name}`);
  return value >>> 0;
}

function requirePositiveInteger(value, name) {
  if (!Number.isSafeInteger(value) || value < 1)
    throw new RangeError(`wave spectrum ${name}`);
  return value;
}

/** Bracketed bisection for ω² = g k tanh(k h). */
export function solveDispersionWaveNumber(omega, gravity, depth) {
  requirePositiveFinite(omega, 'omega');
  requirePositiveFinite(gravity, 'gravity');
  requirePositiveFinite(depth, 'depth');
  const omega2 = omega * omega;
  if(omega2<MIN_NORMAL || !Number.isFinite(omega2))
    throw RangeError('wave spectrum dispersion unsupported');
  const kDeep = omega2 / gravity;
  if (!(kDeep > 0) || !Number.isFinite(kDeep))
    throw new RangeError('wave spectrum dispersion unsupported');

  let kLo = kDeep;
  let kHi = Math.max(kDeep * 2, omega / Math.sqrt(gravity * depth));
  if (!Number.isFinite(kHi) || !(kHi > kLo))
    throw new RangeError('wave spectrum dispersion unsupported');

  for (let expand = 0; expand < DISPERSION_EXPAND; expand++) {
    const arg = kHi * depth;
    if (!Number.isFinite(arg) || arg === Infinity)
      throw new RangeError('wave spectrum dispersion unsupported');
    const fHi = gravity * kHi * Math.tanh(arg) - omega2;
    if (!Number.isFinite(fHi))
      throw new RangeError('wave spectrum dispersion unsupported');
    if (fHi >= 0) break;
    kHi *= 2;
    if (expand === DISPERSION_EXPAND - 1)
      throw new RangeError('wave spectrum dispersion unsupported');
  }

  for (let i = 0; i < DISPERSION_ITERS; i++) {
    const kMid = 0.5 * (kLo + kHi);
    const fMid = gravity * kMid * Math.tanh(kMid * depth) - omega2;
    if (!Number.isFinite(fMid))
      throw new RangeError('wave spectrum dispersion unsupported');
    if (fMid >= 0) kHi = kMid;
    else kLo = kMid;
  }

  const k = 0.5 * (kLo + kHi);
  const residual = gravity * k * Math.tanh(k * depth) - omega2;
  if (!(k > 0) || !Number.isFinite(k) || !Number.isFinite(residual))
    throw new RangeError('wave spectrum dispersion unsupported');
  return k;
}

/** TMA finite-depth factor φ(kh)=tanh(kh)²/(1+2kh/sinh(2kh)); deep → 1. */
export function tmaDepthFactor(kh) {
  requirePositiveFinite(kh, 'kh');
  if (kh >= DEEP_KH) return 1;
  const th = Math.tanh(kh);
  const sinh2 = Math.sinh(2 * kh);
  if (!(sinh2 > 0) || !Number.isFinite(sinh2))
    throw new RangeError('wave spectrum tma unsupported');
  const denom = 1 + (2 * kh) / sinh2;
  if (!(denom > 0) || !Number.isFinite(denom))
    throw new RangeError('wave spectrum tma unsupported');
  const phi = (th * th) / denom;
  if (!(phi >= MIN_NORMAL) || !Number.isFinite(phi))
    throw new RangeError('wave spectrum tma unsupported');
  return phi;
}

export function jonswapShape(omega, omegaPeak, gamma) {
  const ratio = omegaPeak / omega;
  const sigma = omega <= omegaPeak ? SIGMA_BELOW : SIGMA_ABOVE;
  const peakTerm = Math.exp(-0.5 * ((omega / omegaPeak - 1) / sigma) ** 2);
  // The common omegaPeak^-5 factor cancels during variance normalization.
  const shape = ((omega / omegaPeak) ** -5)
    * Math.exp(-JONSWAP_EXP * (ratio ** 4))
    * (gamma ** peakTerm);
  if (!(shape >= 0) || !Number.isFinite(shape))
    throw new RangeError('wave spectrum jonswap unsupported');
  return shape;
}

export function phaseFromSeed(seed, index) {
  let x = (seed ^ Math.imul(index + 1, 0x9e3779b9)) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
  x = (x ^ (x >>> 16)) >>> 0;
  return (x / 0x100000000) * (Math.PI * 2);
}

/**
 * @param {{
 *   significantHeight: number,
 *   peakPeriod: number,
 *   depth: number,
 *   gravity?: number,
 *   peakEnhancement?: number,
 *   direction?: {x: number, z: number},
 *   seed?: number,
 *   frequencyBins?: number,
 * }} options
 */
export function createWaveSpectrum(options = {}) {
  if (options == null || typeof options !== 'object')
    throw new TypeError('wave spectrum options');

  const significantHeight = requireNonNegativeFinite(options.significantHeight, 'significantHeight');
  const peakPeriod = requirePositiveFinite(options.peakPeriod, 'peakPeriod');
  const depth = requirePositiveFinite(options.depth, 'depth');
  const gravity = options.gravity === undefined
    ? 9.81
    : requirePositiveFinite(options.gravity, 'gravity');
  const peakEnhancement = options.peakEnhancement === undefined
    ? 3.3
    : requirePositiveFinite(options.peakEnhancement, 'peakEnhancement');
  const seed = requireUint32(options.seed === undefined ? 1 : options.seed, 'seed');
  const frequencyBins = requirePositiveInteger(
    options.frequencyBins === undefined ? 16 : options.frequencyBins,
    'frequencyBins',
  );

  const direction = options.direction === undefined ? { x: 1, z: 0 } : options.direction;
  if (direction == null || typeof direction !== 'object')
    throw new TypeError('wave spectrum direction');
  const dirXIn = requireFiniteNumber(direction.x, 'direction.x');
  const dirZIn = requireFiniteNumber(direction.z, 'direction.z');
  const dirScale=Math.max(Math.abs(dirXIn),Math.abs(dirZIn));
  if (!(dirScale > 0)) throw new RangeError('wave spectrum direction');
  const dirLen = Math.hypot(dirXIn/dirScale,dirZIn/dirScale);

  const modeCapacity = frequencyBins * DIRECTION_OFFSETS.length;
  if (modeCapacity > MAX_MODES)
    throw new RangeError('wave spectrum storage exceed');

  const ux = (dirXIn/dirScale) / dirLen;
  const uz = (dirZIn/dirScale) / dirLen;
  const omegaPeak = (Math.PI * 2) / peakPeriod;
  const omegaLo = FREQ_LO_FACTOR * omegaPeak;
  const omegaHi = FREQ_HI_FACTOR * omegaPeak;
  const dOmega = (omegaHi - omegaLo) / frequencyBins;
  if (!(dOmega > 0) || !Number.isFinite(dOmega))
    throw new RangeError('wave spectrum frequency unsupported');

  const rawEnergies = new Float64Array(modeCapacity);
  const modeScratch = new Array(modeCapacity);
  let rawVariance = 0;
  let modeIndex = 0;

  for (let bin = 0; bin < frequencyBins; bin++) {
    const omega = omegaLo + (bin + 0.5) * dOmega;
    const k = solveDispersionWaveNumber(omega, gravity, depth);
    const kh = k * depth;
    const phi = tmaDepthFactor(kh);
    const sOmega = jonswapShape(omega, omegaPeak, peakEnhancement) * phi;
    if (!(sOmega >= 0) || !Number.isFinite(sOmega))
      throw new RangeError('wave spectrum density unsupported');

    for (let d = 0; d < DIRECTION_OFFSETS.length; d++) {
      const weight = DIRECTION_WEIGHTS[d] / DIRECTION_WEIGHT_SUM;
      const theta = DIRECTION_OFFSETS[d];
      const c = Math.cos(theta);
      const s = Math.sin(theta);
      const mx = ux * c - uz * s;
      const mz = ux * s + uz * c;
      const energy = sOmega * dOmega * weight;
      if (!(energy >= 0) || !Number.isFinite(energy))
        throw new RangeError('wave spectrum energy unsupported');
      rawEnergies[modeIndex] = energy;
      rawVariance += energy;
      modeScratch[modeIndex] = {
        kx: k * mx,
        kz: k * mz,
        omega,
        phase: phaseFromSeed(seed, modeIndex),
      };
      modeIndex += 1;
    }
  }

  const targetVariance = (significantHeight * 0.25) ** 2;
  if(!Number.isFinite(targetVariance) || (significantHeight>0 && targetVariance<MIN_NORMAL))
    throw RangeError('wave spectrum target variance unsupported');
  const modes = new Array(modeCapacity);

  if (significantHeight === 0) {
    for (let i = 0; i < modeCapacity; i++) {
      const base = modeScratch[i];
      modes[i] = Object.freeze({
        kx: base.kx,
        kz: base.kz,
        omega: base.omega,
        amplitude: 0,
        phase: base.phase,
      });
    }
  } else {
    if (!(rawVariance > 0) || !Number.isFinite(rawVariance))
      throw new RangeError('wave spectrum variance unsupported');
    const scale = targetVariance / rawVariance;
    if (!(scale > 0) || !Number.isFinite(scale))
      throw new RangeError('wave spectrum normalize unsupported');
    for (let i = 0; i < modeCapacity; i++) {
      const base = modeScratch[i];
      const variance = rawEnergies[i] * scale;
      const amplitude = Math.sqrt(2 * variance);
      if (!Number.isFinite(amplitude) || amplitude < 0)
        throw new RangeError('wave spectrum amplitude unsupported');
      modes[i] = Object.freeze({
        kx: base.kx,
        kz: base.kz,
        omega: base.omega,
        amplitude,
        phase: base.phase,
      });
    }
  }

  return Object.freeze({
    significantHeight,
    peakPeriod,
    depth,
    gravity,
    peakEnhancement,
    seed,
    frequencyBins,
    Hs: significantHeight,
    Tp: peakPeriod,
    direction: Object.freeze({ x: ux, z: uz }),
    modes: Object.freeze(modes),
  });
}

/**
 * Analytic linear superposition sample: η, ∂η/∂x, ∂η/∂z, ∂η/∂t.
 * @param {ReturnType<typeof createWaveSpectrum>} spectrum
 * @param {{x: number, z: number, time: number}} sample
 */
export function sampleWaveSpectrum(spectrum, sample) {
  if (spectrum == null || typeof spectrum !== 'object' || !Array.isArray(spectrum.modes))
    throw new TypeError('wave spectrum sample spectrum');
  if(spectrum.modes.length<1 || spectrum.modes.length>MAX_MODES)
    throw RangeError('wave spectrum sample storage');
  if (sample == null || typeof sample !== 'object')
    throw new TypeError('wave spectrum sample point');
  const x = requireFiniteNumber(sample.x, 'x');
  const z = requireFiniteNumber(sample.z, 'z');
  const time = requireFiniteNumber(sample.time, 'time');

  let height = 0;
  let dx = 0;
  let dz = 0;
  let verticalVelocity = 0;

  for (let i = 0; i < spectrum.modes.length; i++) {
    const mode = spectrum.modes[i];
    if(!mode || ![mode.amplitude,mode.kx,mode.kz,mode.omega,mode.phase].every(Number.isFinite)
      || mode.amplitude<0 || !(mode.omega>0) || !(Math.hypot(mode.kx,mode.kz)>0))
      throw RangeError('wave spectrum sample mode');
    const a = mode.amplitude;
    if (a === 0) continue;
    const theta = mode.kx * x + mode.kz * z - mode.omega * time + mode.phase;
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    height += a * c;
    dx += -a * mode.kx * s;
    dz += -a * mode.kz * s;
    verticalVelocity += a * mode.omega * s;
  }

  if (![height, dx, dz, verticalVelocity].every(Number.isFinite))
    throw new RangeError('wave spectrum sample nonfinite');

  return Object.freeze({ height, dx, dz, verticalVelocity });
}
