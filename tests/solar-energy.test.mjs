import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {restoreSolarEnergyHistory} from './helpers/solar-energy-history.mjs';

const scope={window:{}};
for(const name of ['ray-header','ray-shading','ray-atmosphere','ray-ambient'])
  vm.runInNewContext(readFileSync(new URL(`../shaders/webgpu/${name}.js`,import.meta.url),'utf8'),scope);
const ray=scope.window.EngineShaderChunks.webgpuRay;

test('primary/secondary diffuse and clear-air scattering share one relative solar unit',()=>{
  const units=ray.createSolarUnitsWGSL(),shade=ray.createRayShadingWGSL(),air=ray.createRayAtmosphereWGSL();
  assert.match(units,/SOLAR_DIFFUSE_PER_UNIT: f32 = 0\.06;/);
  assert.match(units,/SOLAR_IRRADIANCE_PER_UNIT: f32 = SOLAR_DIFFUSE_PER_UNIT \* 3\.141592653589793;/);
  assert.ok(ray.createRayHeaderWGSL(1).includes(units));
  assert.equal(shade.split('solarDiffuseRadianceScale(u.sunDirIntensity.w)').length-1,2);
  assert.match(air,/segmentScatter \* solarIrradiance\(u\.sunDirIntensity\.w\)/);
  assert.doesNotMatch(air,/sunDirIntensity\.w \* 2\.20/);
  assert.doesNotMatch(air+ray.createRayAmbientWGSL(),/betaM \* 0\.35/);
  assert.match(air,/i < 4;/);
  assert.match(air,/transView = transView \* segmentTransmittance/);
});

test('historical transport oracle admits exact reviewed solar math without hiding mutations',()=>{
  const current=ray.createRayAtmosphereWGSL(),restored=restoreSolarEnergyHistory(current);
  assert.match(restored,/sunDirIntensity\.w\*2\.20/);
  assert.notEqual(restoreSolarEnergyHistory(current.replace('segmentScatter * solarIrradiance',
    'segmentScatter * 2.0 * solarIrradiance')),restored);
  assert.notEqual(restoreSolarEnergyHistory(current.replace('pathEnd <= pathStart','pathEnd < pathStart')),restored);
  assert.notEqual(restoreSolarEnergyHistory(current.replace('surfaceDist > 0.0','surfaceDist > 1.0')),restored);
  assert.throws(()=>restoreSolarEnergyHistory(current+current),/duplicate/);
});
