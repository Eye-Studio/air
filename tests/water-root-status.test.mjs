import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const HIT = 1, MISS = 2, EXHAUSTED = 3, INVALID = 4;
const MIN_T = 1e-5;

function loadWater() {
  const context = { window: {} };
  for (const file of ['engine/water/wave-model.js', 'shaders/webgpu/ray-water.js']) {
    vm.runInNewContext(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), context);
  }
  return {
    model: context.window.EngineWaterWaveModel,
    sampleWaves: context.window.EngineWaterSurfaceReference.sampleWaves,
    wgsl: context.window.EngineShaderChunks.webgpuRay.createRayWaterWGSL(),
  };
}

function identityFrame(baseY = 0, radius = 50, energyStorm = 0.15, wind = 4, iterations = 128) {
  const east = [1, 0, 0], up = [0, 1, 0], south = [0, 0, 1], origin = [0, 0, 0];
  const packet = new Float32Array(32);
  packet[0] = 1; packet[1] = 1; packet[3] = baseY; packet[4] = radius;
  packet[7] = energyStorm; packet[8] = origin[0]; packet[9] = origin[1]; packet[10] = origin[2];
  packet[12] = east[0]; packet[13] = east[1]; packet[14] = east[2];
  packet[16] = up[0]; packet[17] = up[1]; packet[18] = up[2];
  packet[20] = south[0]; packet[21] = south[1]; packet[22] = south[2];
  packet[28] = 1; packet[29] = 0; packet[30] = wind; packet[31] = iterations;
  return { packet, east, up, south, origin, enabled: true };
}

function localOf(frame, p) {
  const d = [p[0] - frame.origin[0], p[1] - frame.origin[1], p[2] - frame.origin[2]];
  return [
    d[0] * frame.east[0] + d[1] * frame.east[1] + d[2] * frame.east[2],
    d[0] * frame.up[0] + d[1] * frame.up[1] + d[2] * frame.up[2],
    d[0] * frame.south[0] + d[1] * frame.south[1] + d[2] * frame.south[2],
  ];
}

function localDir(frame, d) {
  return [
    d[0] * frame.east[0] + d[1] * frame.east[1] + d[2] * frame.east[2],
    d[0] * frame.up[0] + d[1] * frame.up[1] + d[2] * frame.up[2],
    d[0] * frame.south[0] + d[1] * frame.south[1] + d[2] * frame.south[2],
  ];
}

function finite(v) {
  return Number.isFinite(v) && Math.abs(v) <= 3.4028234663852886e38;
}

function finite3(v) {
  return v.every(finite);
}

function slab(o, d, lo, hi) {
  if (Math.abs(d) < 1e-8) {
    if (o < lo || o > hi) return [1, -1];
    return [-1e20, 1e20];
  }
  const a = (lo - o) / d, b = (hi - o) / d;
  return [Math.min(a, b), Math.max(a, b)];
}

function waveEnergy(model, packet) {
  return (model.ENERGY.base + model.ENERGY.stormScale * packet[7])
    * Math.min(packet[30] / model.ENERGY.referenceWindSpeed, model.ENERGY.maxWindFactor);
}

function sampleWave(model, sampleWaves, packet, xz, time = 0) {
  const energy = waveEnergy(model, packet);
  if (energy === 0) return [0, 0, 0];
  const s = sampleWaves({
    x: xz[0], z: xz[1], time, storm: packet[7], windSpeed: packet[30],
    windDirection: { x: packet[28], z: packet[29] },
  });
  return [s.height, s.dx, s.dz];
}

/** CPU model of queryWaterSurface; optional iterationLimit overrides packet clamp. */
function queryWaterSurfaceCPU(ro, rd, frame, { model, sampleWaves }, opts = {}) {
  const miss = () => ({ status: MISS, hit: [-1, 0, 0, 0], unresolved: [0, 0] });
  const invalid = () => ({ status: INVALID, hit: [-1, 0, 0, 0], unresolved: [0, 0] });
  const hit = h => ({ status: HIT, hit: h, unresolved: [0, 0] });
  const exhausted = (lo, hi) => ({ status: EXHAUSTED, hit: [-1, 0, 0, 0], unresolved: [lo, hi] });
  if (!finite3(ro) || !finite3(rd)) return invalid();
  if (!frame.enabled || frame.packet[0] !== 1 || frame.packet[1] <= 0.5) return miss();
  if (![frame.packet[7],frame.packet[30],frame.packet[28],frame.packet[29],opts.time ?? 0].every(finite)) return invalid();
  const o = localOf(frame, ro);
  const d = localDir(frame, rd);
  const radius = frame.packet[4];
  const base = frame.packet[3];
  if (![radius, base].every(finite) || radius <= 0 || !finite3(o) || !finite3(d) || d.reduce((s,x)=>s+x*x,0) < 1e-12) return invalid();
  let radial = [-1e20, 1e20];
  const a = d[0] * d[0] + d[2] * d[2];
  const c = o[0] * o[0] + o[2] * o[2] - radius * radius;
  if (a < 1e-12) {
    if (c > 0) return miss();
  } else {
    const b = o[0] * d[0] + o[2] * d[2];
    const disc = b * b - a * c;
    if (disc < 0) return miss();
    const root = Math.sqrt(disc);
    const q = -b - (b >= 0 ? root : -root);
    if (Math.abs(q) < 1e-12) radial = [-b / a, -b / a];
    else {
      const t0 = q / a, t1 = c / q;
      radial = [Math.min(t0, t1), Math.max(t0, t1)];
    }
  }
  if (!radial.every(finite)) return invalid();
  const energy = waveEnergy(model, frame.packet);
  if (energy === 0) {
    if (Math.abs(d[1]) < 1e-8) return miss();
    const flatT = (base - o[1]) / d[1];
    if (!finite(flatT)) return invalid();
    if (flatT > MIN_T && flatT >= radial[0] && flatT <= radial[1]) {
      return hit([flatT, ...frame.up]);
    }
    return miss();
  }
  const amplitudeBound = model.BAND_AMPLITUDE_SUM * energy;
  const x = slab(o[0], d[0], -radius, radius);
  const y = slab(o[1], d[1], base - amplitudeBound - 0.001, base + amplitudeBound + 0.001);
  const z = slab(o[2], d[2], -radius, radius);
  let t = Math.max(MIN_T, Math.max(radial[0], Math.max(x[0], Math.max(y[0], z[0]))));
  const unresolvedStart = t;
  const end = Math.min(radial[1], Math.min(x[1], Math.min(y[1], z[1])));
  if (!finite(t) || !finite(end)) return invalid();
  const slopeBound = model.SLOPE_BOUND_COEFF * energy;
  const derivativeBound = Math.max(Math.abs(d[1]) + slopeBound * Math.hypot(d[0], d[2]), 1e-6);
  const curvatureBound = model.CURVATURE_BOUND_COEFF * energy * (d[0] * d[0] + d[2] * d[2]);
  const iterationLimit = opts.iterationLimit !== undefined
    ? opts.iterationLimit
    : Math.min(256, Math.max(128, frame.packet[31] | 0));
  let pastEnd = false;
  for (let iteration = 0; iteration < iterationLimit; iteration++) {
    if (t > end) { pastEnd = true; break; }
    const p = [o[0] + t * d[0], o[1] + t * d[1], o[2] + t * d[2]];
    const wave = sampleWave(model, sampleWaves, frame.packet, [p[0], p[2]], opts.time ?? 0);
    const residual = p[1] - base - wave[0];
    const derivative = d[1] - (wave[1] * d[0] + wave[2] * d[2]);
    if (Math.abs(derivative) > 1e-5 && Math.abs(residual / derivative) < 0.03) {
      const refinedT = t - residual / derivative;
      const rp = [o[0] + refinedT * d[0], o[1] + refinedT * d[1], o[2] + refinedT * d[2]];
      const refined = sampleWave(model, sampleWaves, frame.packet, [rp[0], rp[2]], opts.time ?? 0);
      const refinedResidual = o[1] + refinedT * d[1] - base - refined[0];
      const refinedDerivative = d[1] - (refined[1] * d[0] + refined[2] * d[2]);
      if (refinedT > MIN_T && refinedT >= t - 0.001 && refinedT <= end
        && Math.abs(refinedResidual) / Math.max(Math.abs(refinedDerivative), 1e-5) < 0.0005) {
        const nx = frame.up[0] - refined[1] * frame.east[0] - refined[2] * frame.south[0];
        const ny = frame.up[1] - refined[1] * frame.east[1] - refined[2] * frame.south[1];
        const nz = frame.up[2] - refined[1] * frame.east[2] - refined[2] * frame.south[2];
        const len = Math.hypot(nx, ny, nz) || 1;
        return hit([refinedT, nx / len, ny / len, nz / len]);
      }
    }
    const linearStep = Math.abs(residual) / derivativeBound;
    const taylorStep = 2 * Math.abs(residual)
      / Math.max(Math.abs(derivative) + Math.sqrt(derivative * derivative + 2 * curvatureBound * Math.abs(residual)), 1e-8);
    t += Math.max(0.0001, Math.max(linearStep, taylorStep) * 0.9);
  }
  if (pastEnd || t > end) return miss();
  return exhausted(unresolvedStart, end);
}

function wrapIntersect(q) {
  return q.status === HIT ? q.hit : [-1, 0, 0, 0];
}

test('WGSL factory exposes checked query ABI and HIT-only wrapper', () => {
  const { wgsl } = loadWater();
  assert.match(wgsl, /const WATER_SURFACE_HIT: u32 = 1u;/);
  assert.match(wgsl, /const WATER_SURFACE_MISS: u32 = 2u;/);
  assert.match(wgsl, /const WATER_SURFACE_EXHAUSTED: u32 = 3u;/);
  assert.match(wgsl, /const WATER_SURFACE_INVALID: u32 = 4u;/);
  assert.match(wgsl, /struct WaterSurfaceQuery/);
  assert.match(wgsl, /status: u32/);
  assert.match(wgsl, /unresolved: vec2f/);
  assert.match(wgsl, /fn queryWaterSurface\(ro: vec3f, rd: vec3f\) -> WaterSurfaceQuery/);
  assert.match(wgsl, /fn intersectWaterSurface\(ro: vec3f, rd: vec3f\) -> vec4f/);
  assert.match(wgsl, /if \(q\.status == WATER_SURFACE_HIT\) \{ return q\.hit; \}/);
  assert.match(wgsl, /return vec4f\(-1\.0, 0\.0, 0\.0, 0\.0\);/);
  assert.match(wgsl, /pastEnd = true; break;/);
  assert.match(wgsl, /waterSurfaceQueryExhausted\(unresolvedStart, end\)/);
  assert.match(wgsl, /pastEnd \|\| t > end/);
  assert.match(wgsl, /waterSurfaceFinite3\(ro\)/);
  const queryBody = wgsl.match(/fn queryWaterSurface\(ro: vec3f, rd: vec3f\) -> WaterSurfaceQuery \{([\s\S]*?)\nfn intersectWaterSurface/)?.[1] ?? '';
  assert.ok(queryBody.length > 100);
  assert.equal(queryBody.includes('queryWaterSurface('), false);
  assert.match(wgsl, /fn waterWaveSample\(xz: vec2f\) -> vec3f/);
  assert.equal([...wgsl.matchAll(/\blet k = /g)].length, 4);
});

test('CPU model: flat hit/miss, disabled miss, invalid nonfinite, disk miss', () => {
  const deps = loadWater();
  const flat = identityFrame(0, 50, 0, 0);
  flat.packet[7] = 0;
  flat.packet[30] = 0;
  const hitQ = queryWaterSurfaceCPU([0, 2, 0], [0, -1, 0], flat, deps);
  assert.equal(hitQ.status, HIT);
  assert.ok(Math.abs(hitQ.hit[0] - 2) < 1e-9);
  assert.deepEqual(wrapIntersect(hitQ).slice(1), [0, 1, 0]);
  const missQ = queryWaterSurfaceCPU([0, 2, 0], [0, 1, 0], flat, deps);
  assert.equal(missQ.status, MISS);
  assert.deepEqual(wrapIntersect(missQ), [-1, 0, 0, 0]);
  const disabled = identityFrame();
  disabled.enabled = false;
  disabled.packet[0] = 0;
  assert.equal(queryWaterSurfaceCPU([0, 2, 0], [0, -1, 0], disabled, deps).status, MISS);
  assert.equal(queryWaterSurfaceCPU([NaN, 0, 0], [0, -1, 0], flat, deps).status, INVALID);
  assert.equal(queryWaterSurfaceCPU([0, 0, 0], [0, -1, Infinity], flat, deps).status, INVALID);
  assert.equal(queryWaterSurfaceCPU([0, 2, 0], [0, 0, 0], flat, deps).status, INVALID);
  const negative = identityFrame(0,-5,0,0);
  assert.equal(queryWaterSurfaceCPU([0, 2, 0], [0, -1, 0], negative, deps).status, INVALID);
  const outside = identityFrame(0, 5, 0, 0);
  outside.packet[7] = 0; outside.packet[30] = 0;
  assert.equal(queryWaterSurfaceCPU([20, 2, 0], [0, -1, 0], outside, deps).status, MISS);
});

test('CPU model: budget0 exhaustion keeps unresolved [t,end]; past-end is miss', () => {
  const deps = loadWater();
  const frame = identityFrame(0, 80, 1, 12);
  const ro = [0, 3, 0], rd = [0.2, -1, 0.1];
  const len = Math.hypot(...rd);
  const dir = rd.map(v => v / len);
  const exhausted = queryWaterSurfaceCPU(ro, dir, frame, deps, { iterationLimit: 0, time: 12.5 });
  assert.equal(exhausted.status, EXHAUSTED);
  assert.deepEqual(wrapIntersect(exhausted), [-1, 0, 0, 0]);
  assert.equal(exhausted.unresolved.length, 2);
  assert.ok(Number.isFinite(exhausted.unresolved[0]) && Number.isFinite(exhausted.unresolved[1]));
  // Budget 0 never enters the march; unresolved starts at the clipped entry t.
  assert.ok(exhausted.unresolved[0] >= MIN_T);
  assert.ok(exhausted.unresolved[1] >= exhausted.unresolved[0]);
  // Above the amplitude slab aiming away: clipped interval empty => t>end MISS.
  const past = queryWaterSurfaceCPU([0, 10, 0], [0, 1, 0], frame, deps, { iterationLimit: 8, time: 0 });
  assert.equal(past.status, MISS);
  assert.deepEqual(past.unresolved, [0, 0]);
});

test('CPU model: accepted wave root remains HIT; wrapper preserves sentinel', () => {
  const deps = loadWater();
  const frame = identityFrame(0, 80, 0.4, 6);
  const q = queryWaterSurfaceCPU([0, 4, 0], [0, -1, 0], frame, deps, { time: 3 });
  assert.equal(q.status, HIT);
  assert.ok(q.hit[0] > MIN_T);
  assert.ok(Math.abs(Math.hypot(q.hit[1], q.hit[2], q.hit[3]) - 1) < 1e-5);
  assert.deepEqual(wrapIntersect(q), q.hit);
  const missWrap = wrapIntersect({ status: EXHAUSTED, hit: [-1, 0, 0, 0], unresolved: [1, 2] });
  assert.deepEqual(missWrap, [-1, 0, 0, 0]);
  assert.deepEqual(wrapIntersect({ status: INVALID, hit: [-1, 0, 0, 0], unresolved: [0, 0] }), [-1, 0, 0, 0]);
});
