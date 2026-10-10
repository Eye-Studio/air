import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function loadRayWater() {
  const context = { window: {} };
  for (const file of ['engine/water/wave-model.js', 'shaders/webgpu/ray-water.js']) {
    vm.runInNewContext(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), context);
  }
  return context.window;
}

function samplePreparedCpu(model, bands, { x, z, time, storm, windSpeed, windDirection }) {
  const windAngle = Math.atan2(windDirection.z, windDirection.x);
  const energy = model.waveEnergy(storm, windSpeed);
  if (energy === 0) return { height: 0, dx: 0, dz: 0 };
  const axis = [];
  const amplitude = [];
  const omegaTime = [];
  for (const b of bands) {
    const direction = windAngle + b.angle;
    axis.push({ x: Math.cos(direction), z: Math.sin(direction) });
    amplitude.push(b.amplitude * energy);
    omegaTime.push(model.bandOmega(b) * time);
  }
  let height = 0, dx = 0, dz = 0;
  for (let i = 0; i < bands.length; i++) {
    const b = bands[i];
    const k = model.bandWaveNumber(b);
    const a = axis[i];
    // Same left-associative order as WGSL: k*dot - omegaTime + phase.
    const phase = k * (a.x * x + a.z * z) - omegaTime[i] + b.phase;
    const amp = amplitude[i];
    height += amp * Math.sin(phase);
    dx += amp * k * Math.cos(phase) * a.x;
    dz += amp * k * Math.cos(phase) * a.z;
  }
  return { height, dx, dz };
}

test('generated water WGSL owns per-ray wave params for loop and refinement', () => {
  const window = loadRayWater();
  const source = window.EngineShaderChunks.webgpuRay.createRayWaterWGSL();
  assert.match(source, /struct WaterWaveParams/);
  assert.match(source, /fn waterWavePrepareParams\(\) -> WaterWaveParams/);
  assert.match(source, /fn waterWaveSamplePrepared\(xz: vec2f, params: WaterWaveParams\) -> vec3f/);
  assert.match(source, /fn waterWaveSample\(xz: vec2f\) -> vec3f/);
  assert.match(source, /let phase = k \* dot\(axis, xz\) - omega \* uTime\(\) \+ /);
  assert.match(source, /let waveParams = waterWavePrepareParams\(\);/);
  // definition + loop sample + refinement sample; one-off API stays original.
  assert.equal((source.match(/waterWaveSamplePrepared\(/g) || []).length, 3);
  assert.equal((source.match(/let waveParams = waterWavePrepareParams\(\);/g) || []).length, 1);
  const intersect = source.slice(source.indexOf('fn intersectWaterSurface'));
  assert.match(intersect, /let wave = waterWaveSamplePrepared\(p\.xz, waveParams\);/);
  assert.match(intersect, /let refined = waterWaveSamplePrepared\(\(o \+ refinedT \* d\)\.xz, waveParams\);/);
  assert.equal(intersect.includes('waterWaveSample('), false);
  assert.match(source, /let phase = k \* dot\(axis, xz\) - omegaTime \+ /);
  assert.equal(source.includes('omega * uTime()'), true);
  assert.equal((source.match(/params\.axis\[/g) || []).length, window.EngineWaterWaveModel.BANDS.length * 2);
});

test('CPU sampleWaves remains the exported reference and matches prepared-band arithmetic', () => {
  const window = loadRayWater();
  const { sampleWaves } = window.EngineWaterSurfaceReference;
  const model = window.EngineWaterWaveModel;
  const cases = [
    { x: 0, z: 0, time: 0, storm: 0.15, windSpeed: 4, windDirection: { x: 1, z: 0 } },
    { x: -12.5, z: 7.25, time: 12.5, storm: 1, windSpeed: 12, windDirection: { x: 1, z: 0 } },
    { x: 3.1, z: -19.7, time: 41.25, storm: 0.6, windSpeed: 8.5, windDirection: { x: 0.6, z: -0.8 } },
    { x: 100.01, z: -0.02, time: 1e-3, storm: 0, windSpeed: 0, windDirection: { x: 0, z: 1 } },
    { x: -0.5, z: 210, time: 100, storm: 0.9, windSpeed: 20, windDirection: { x: -1, z: 0.25 } },
  ];
  for (const c of cases) {
    const direct = sampleWaves(c);
    const prepared = samplePreparedCpu(model, model.BANDS, c);
    assert.equal(Object.is(direct.height, prepared.height), true, `height ${JSON.stringify(c)}`);
    assert.equal(Object.is(direct.dx, prepared.dx), true, `dx ${JSON.stringify(c)}`);
    assert.equal(Object.is(direct.dz, prepared.dz), true, `dz ${JSON.stringify(c)}`);
  }
  assert.throws(() => sampleWaves({ x: NaN, z: 0, time: 0 }), /finite local coordinates/);
});

test('intersect path keeps iteration budget, admission predicates and packet energy ABI', () => {
  const source = loadRayWater().EngineShaderChunks.webgpuRay.createRayWaterWGSL();
  assert.match(source, /fn waterSurfaceIterationLimit\(\) -> u32/);
  assert.match(source, /return u32\(clamp\(waterSurface\[31\], 128\.0, 256\.0\)\);/);
  assert.match(source, /if \(abs\(derivative\) > 1\.0e-5 && abs\(residual \/ derivative\) < 0\.03\)/);
  assert.match(source, /abs\(refinedResidual\) \/ max\(abs\(refinedDerivative\), 1\.0e-5\) < 0\.0005/);
  assert.match(source, /let n = normalize\(waterUp\(\) - refined\.y \* waterEast\(\) - refined\.z \* waterSouth\(\)\);/);
  assert.match(source, /atan2\(waterSurface\[29\], waterSurface\[28\]\)/);
  assert.match(source, /waterSurface\[30\]/);
  assert.match(source, /waterSurface\[7\]/);
});
