/**
 * Numerical proxy for atmosphere phase PDF normalization (CPU midpoint quadrature).
 * Does NOT execute WGSL on GPU; parses coefficients from the live factory source.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const NEAR1 = 2e-3;
const MU_SAMPLES = 4096;

function loadAtmosphereWGSL() {
  const context = { window: { EngineShaderChunks: {} } };
  vm.runInNewContext(
    readFileSync(join(root, 'shaders/webgpu/ray-atmosphere.js'), 'utf8'),
    context,
  );
  const create = context.window?.EngineShaderChunks?.webgpuRay?.createRayAtmosphereWGSL;
  assert.equal(typeof create, 'function', 'createRayAtmosphereWGSL missing from factory');
  return create();
}

/** Fail-closed extract of production phaseR / g / phaseM prefactors from WGSL text. */
function parsePhaseCoeffs(wgsl) {
  assert.equal(typeof wgsl, 'string');
  assert.ok(wgsl.length > 0, 'empty atmosphere WGSL');
  const phaseR = wgsl.match(
    /let\s+phaseR\s*=\s*([0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)\s*\*\s*\(\s*1(?:\.0)?\s*\+\s*mu\s*\*\s*mu\s*\)/,
  );
  const g = wgsl.match(/let\s+g\s*=\s*([0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)\s*;/);
  const phaseM = wgsl.match(
    /let\s+phaseM\s*=\s*([0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)\s*\*\s*\(\s*\(\s*1\.0\s*-\s*g\s*\*\s*g\s*\)\s*\/\s*pow\s*\(\s*max\s*\(\s*1\.0\s*\+\s*g\s*\*\s*g\s*-\s*2\.0\s*\*\s*g\s*\*\s*mu\s*,\s*0\.001\s*\)\s*,\s*1\.5\s*\)\s*\)/,
  );
  assert.ok(phaseR, 'fail-closed: phaseR coefficient regex did not match factory WGSL');
  assert.ok(g, 'fail-closed: g coefficient regex did not match factory WGSL');
  assert.ok(phaseM, 'fail-closed: phaseM coefficient regex did not match factory WGSL');
  const cR = Number(phaseR[1]);
  const gVal = Number(g[1]);
  const cM = Number(phaseM[1]);
  assert.ok(Number.isFinite(cR) && cR > 0, 'phaseR coeff not finite positive');
  assert.ok(Number.isFinite(gVal), 'g not finite');
  assert.ok(Number.isFinite(cM) && cM > 0, 'phaseM coeff not finite positive');
  return { cR, g: gVal, cM };
}

function phaseRayleigh(mu, cR) {
  return cR * (1 + mu * mu);
}

function phaseHG(mu, cM, g) {
  const denom = Math.max(1 + g * g - 2 * g * mu, 0.001);
  return cM * ((1 - g * g) / Math.pow(denom, 1.5));
}

/** Midpoint rule: integral _{4pi} P(μ) dΩ = 2pi integral _{-1}^{1} P(μ) dμ */
function integratePhaseOver4Pi(phaseFn, n = MU_SAMPLES) {
  const dMu = 2 / n;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const mu = -1 + (i + 0.5) * dMu;
    const p = phaseFn(mu);
    assert.ok(Number.isFinite(p), `non-finite phase at mu=${mu}`);
    sum += p * dMu;
  }
  return 2 * Math.PI * sum;
}

function nearOne(value) {
  return Number.isFinite(value) && Math.abs(value - 1) < NEAR1;
}

const wgsl = loadAtmosphereWGSL();
const coeffs = parsePhaseCoeffs(wgsl);

test('numerical proxy: factory Rayleigh/HG phase integrate to ~1 over 4pi (not GPU)', () => {
  const rayleigh = integratePhaseOver4Pi((mu) => phaseRayleigh(mu, coeffs.cR));
  const mie = integratePhaseOver4Pi((mu) => phaseHG(mu, coeffs.cM, coeffs.g));
  assert.ok(nearOne(rayleigh), `Rayleigh integral 4pi=${rayleigh} not near 1`);
  assert.ok(nearOne(mie), `HG integral 4pi=${mie} not near 1`);
});

test('numerical proxy: phase values positive/finite on [-1,1]', () => {
  const steps = 513;
  for (let i = 0; i < steps; i++) {
    const mu = -1 + (2 * i) / (steps - 1);
    const r = phaseRayleigh(mu, coeffs.cR);
    const m = phaseHG(mu, coeffs.cM, coeffs.g);
    assert.ok(Number.isFinite(r) && r > 0, `Rayleigh bad at mu=${mu}: ${r}`);
    assert.ok(Number.isFinite(m) && m > 0, `HG bad at mu=${mu}: ${m}`);
  }
});

test('numerical proxy: positive-g HG forward lobe (mu=+1 brighter than mu=-1)', () => {
  assert.ok(coeffs.g > 0, `expected forward g>0, got ${coeffs.g}`);
  const forward = phaseHG(1, coeffs.cM, coeffs.g);
  const side = phaseHG(0, coeffs.cM, coeffs.g);
  const back = phaseHG(-1, coeffs.cM, coeffs.g);
  assert.ok(forward > side && side > back,
    `HG lobe not forward: f=${forward} s=${side} b=${back} g=${coeffs.g}`);
});

test('numerical proxy: double-normalized mutant coeffs fail near-1 guard', () => {
  // Deliberate control: apply the parsed prefactor twice to the angular kernel.
  const doubleR = integratePhaseOver4Pi((mu) => coeffs.cR * phaseRayleigh(mu, coeffs.cR));
  const doubleM = integratePhaseOver4Pi((mu) => coeffs.cM * phaseHG(mu, coeffs.cM, coeffs.g));
  assert.ok(!nearOne(doubleR), `double-norm Rayleigh still near 1: ${doubleR}`);
  assert.ok(!nearOne(doubleM), `double-norm HG still near 1: ${doubleM}`);
  assert.ok(Math.abs(doubleR - 1) > 0.5, `double-norm Rayleigh too close to 1: ${doubleR}`);
  assert.ok(Math.abs(doubleM - 1) > 0.5, `double-norm HG too close to 1: ${doubleM}`);
});
