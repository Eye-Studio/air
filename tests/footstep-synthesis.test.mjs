import test from 'node:test';
import assert from 'node:assert/strict';
import { footstepRateHz, synthesizeFootstep } from '../engine/audio/footsteps.mjs';

function rms(buf, start, end) {
  let sum = 0;
  const n = end - start;
  for (let i = start; i < end; i++) sum += buf[i] * buf[i];
  return Math.sqrt(sum / Math.max(1, n));
}

function bandEnergy(buf, sampleRate, loHz, hiHz) {
  // Coarse Goertzel-style energy over integer bins in [loHz, hiHz).
  const n = buf.length;
  let energy = 0;
  const binLo = Math.max(1, Math.floor(loHz * n / sampleRate));
  const binHi = Math.min(Math.floor(n / 2) - 1, Math.ceil(hiHz * n / sampleRate));
  for (let k = binLo; k < binHi; k++) {
    const w = 2 * Math.PI * k / n;
    let s0 = 0;
    let s1 = 0;
    let s2 = 0;
    const coeff = 2 * Math.cos(w);
    for (let i = 0; i < n; i++) {
      s0 = buf[i] + coeff * s1 - s2;
      s2 = s1;
      s1 = s0;
    }
    const real = s1 - s2 * Math.cos(w);
    const imag = s2 * Math.sin(w);
    energy += real * real + imag * imag;
  }
  return energy;
}

test('footstepRateHz matches capped walk/normal/sprint cadence', () => {
  assert.ok(Math.abs(footstepRateHz(1.5) - 1.995) < 1e-9);
  assert.ok(Math.abs(footstepRateHz(2.78) - (1.65 + 0.23 * 2.78)) < 1e-9);
  assert.ok(Math.abs(footstepRateHz(4.44) - (1.65 + 0.23 * 4.44)) < 1e-9);
  assert.ok(footstepRateHz(2.78) < 2.4);
  assert.ok(footstepRateHz(4.44) < 2.8);
  assert.equal(footstepRateHz(0), 0);
  assert.equal(footstepRateHz(10, 0.5), 2.75);
});

test('footstepRateHz rejects invalid speed and stride', () => {
  assert.throws(() => footstepRateHz(-0.1), /speedMps/);
  assert.throws(() => footstepRateHz(Number.NaN), /speedMps/);
  assert.throws(() => footstepRateHz(1, 0), /strideMeters/);
  assert.throws(() => footstepRateHz(1, -1), /strideMeters/);
  assert.throws(() => footstepRateHz(1, Number.POSITIVE_INFINITY), /strideMeters/);
});

test('synthesizeFootstep returns bounded deterministic dull thud', () => {
  const sr = 16000;
  const a = synthesizeFootstep(sr);
  const b = synthesizeFootstep(sr);
  assert.equal(a.length, Math.round(sr * 0.24));
  assert.ok(a.length <= Math.round(48000 * 0.24));
  assert.equal(a.length, b.length);
  for (let i = 0; i < a.length; i++) {
    assert.equal(a[i], b[i]);
    assert.ok(Number.isFinite(a[i]));
  }
  assert.ok(Math.abs(a[0]) < 1e-6);
  assert.ok(Math.abs(a[a.length - 1]) < 1e-6);
  let peak = 0;
  let mean = 0;
  for (let i = 0; i < a.length; i++) {
    peak = Math.max(peak, Math.abs(a[i]));
    mean += a[i];
  }
  mean /= a.length;
  assert.ok(peak <= 0.95 + 1e-6);
  assert.ok(Math.abs(mean) < 1e-4);

  const bodyEnd = Math.floor(a.length * 0.35);
  const tailStart = Math.floor(a.length * 0.7);
  assert.ok(rms(a, tailStart, a.length) < rms(a, 0, bodyEnd) * 0.85);

  const low = bandEnergy(a, sr, 20, 500);
  const high = bandEnergy(a, sr, 1000, 7000);
  assert.ok(low > high * 4, `lowband ${low} should clearly exceed >1kHz ${high}`);
});

test('synthesizeFootstep validates sampleRate', () => {
  assert.throws(() => synthesizeFootstep(7999), /sampleRate/);
  assert.throws(() => synthesizeFootstep(48001), /sampleRate/);
  assert.throws(() => synthesizeFootstep(Number.NaN), /sampleRate/);
  const def = synthesizeFootstep();
  assert.equal(def.length, Math.round(48000 * 0.24));
});
