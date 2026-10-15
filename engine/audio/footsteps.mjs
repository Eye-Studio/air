/**
 * Shared footstep cadence and one-shot synthesis. Pure math only: no WebAudio,
 * assets, or network. Host adapters own buffers and playback lifecycle.
 *
 * Cadence clamps raw stride rate so walk ~2 Hz, normal ~2.3 Hz, sprint ~2.7 Hz
 * instead of uncapped 3.7/5.9 Hz. Synthesis is a dull damped boot thud with a
 * falling 85->45 Hz body plus brief lowpassed heel/toe noise bursts.
 */

function finiteNonNegative(value, name) {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${name} must be finite and nonnegative`);
  }
  return value;
}

function finitePositive(value, name) {
  if (!Number.isFinite(value) || !(value > 0)) {
    throw new RangeError(`${name} must be finite and positive`);
  }
  return value;
}

/**
 * Steps per second from horizontal speed and stride length.
 * @param {number} speedMps
 * @param {number} [strideMeters=0.75]
 * @returns {number}
 */
export function footstepRateHz(speedMps, strideMeters = 0.75) {
  finiteNonNegative(speedMps, 'speedMps');
  finitePositive(strideMeters, 'strideMeters');
  return Math.min(speedMps / strideMeters, 1.65 + 0.23 * speedMps, 2.75);
}

function hashNoise(n) {
  // Deterministic unit-interval hash (no Math.random).
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

function signedNoise(n) {
  return hashNoise(n) * 2 - 1;
}

/**
 * One procedural boot thud as mono Float32 samples.
 * @param {number} [sampleRate=48000]
 * @returns {Float32Array}
 */
export function synthesizeFootstep(sampleRate = 48000) {
  if (!Number.isFinite(sampleRate) || sampleRate < 8000 || sampleRate > 48000) {
    throw new RangeError('sampleRate must be finite and in [8000, 48000]');
  }

  const durationSec = 0.24;
  const length = Math.round(sampleRate * durationSec);
  const out = new Float32Array(length);

  const attackSec = 0.004;
  const heelStartSec = 0.0;
  const toeStartSec = 0.052;
  const heelDurSec = 0.018;
  const toeDurSec = 0.014;
  const noiseLpAlpha = 1 - Math.exp(-2 * Math.PI * 650 / sampleRate);

  let noiseState = 0;
  let mean = 0;
  let dcWeightSum = 0;

  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    const envAttack = t < attackSec ? t / attackSec : 1;
    // Smooth cosine tail to zero by the buffer end.
    const envTail = 0.5 + 0.5 * Math.cos(Math.PI * Math.min(1, t / durationSec));
    const damp = Math.exp(-t * 14.5);

    // Falling body pitch ~85 -> 45 Hz: integrate f(t)=85-40*(t/0.18) then 45 Hz.
    let bodyPhase;
    if (t <= 0.18) {
      bodyPhase = 2 * Math.PI * (85 * t - (20 / 0.18) * t * t);
    } else {
      const t0 = 0.18;
      const phase0 = 85 * t0 - (20 / 0.18) * t0 * t0;
      bodyPhase = 2 * Math.PI * (phase0 + 45 * (t - t0));
    }
    const body = Math.sin(bodyPhase) * damp * 0.72;

    // Brief lowpassed deterministic noise for heel, weaker toe ~45-60 ms.
    let burst = 0;
    const heelLocal = t - heelStartSec;
    if (heelLocal >= 0 && heelLocal < heelDurSec) {
      const heelEnv = Math.sin(Math.PI * heelLocal / heelDurSec);
      noiseState += noiseLpAlpha * (signedNoise(i + 17) - noiseState);
      burst += noiseState * heelEnv * 0.55;
    }
    const toeLocal = t - toeStartSec;
    if (toeLocal >= 0 && toeLocal < toeDurSec) {
      const toeEnv = Math.sin(Math.PI * toeLocal / toeDurSec);
      noiseState += noiseLpAlpha * (signedNoise(i + 91) - noiseState);
      burst += noiseState * toeEnv * 0.28;
    }

    let sample = (body + burst) * envAttack * envTail;
    out[i] = sample;
    mean += sample;
    dcWeightSum += Math.sin(Math.PI * i / (length - 1)) ** 2;
  }

  mean /= dcWeightSum;
  let peak = 0;
  for (let i = 0; i < length; i++) {
    // Remove DC without turning the silent endpoints into discontinuities.
    out[i] -= mean * Math.sin(Math.PI * i / (length - 1)) ** 2;
    const a = Math.abs(out[i]);
    if (a > peak) peak = a;
  }
  if (peak > 0.95) {
    const scale = 0.95 / peak;
    for (let i = 0; i < length; i++) out[i] *= scale;
  }
  return out;
}
