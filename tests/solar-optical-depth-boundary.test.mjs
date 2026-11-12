import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { splitSolarOpticalDepth } from '../shaders/webgpu/solar-optical-depth-boundary.mjs';

function canonical() {
  const window = {};
  vm.runInNewContext(fs.readFileSync(new URL('../shaders/webgpu/ray-atmosphere.js', import.meta.url), 'utf8'), { window });
  return window.EngineShaderChunks.webgpuRay.createRayAtmosphereWGSL();
}

test('density quadrature retains canonical bytes after geometry boundary', () => {
  const source = canonical(), result = splitSolarOpticalDepth(source);
  const boundary = '  let range = intersectGravityBodyShellRange(pos, sunDir, atmosphereRadius);';
  const tail = source.slice(source.indexOf(boundary), source.indexOf('\nfn integrateAtmosphereSegment'));
  assert.ok(result.includes(tail));
  assert.equal((result.match(/let blocked = intersectGravityBody\(pos \+ up \* SURFACE_RAY_BIAS, sunDir\);/g) || []).length, 1);
  const helper = result.slice(result.indexOf('fn opticalDepthToSunWithBodyHit('), result.indexOf('\n\nfn opticalDepthToSun('));
  assert.ok(!helper.includes('intersectGravityBody('));
  assert.ok(helper.includes('if (blocked > 0.0)'));
  assert.ok(helper.includes('return -1.0;'));
  assert.ok(result.endsWith(source.slice(source.indexOf('\nfn integrateAtmosphereSegment'))));
});

test('boundary rejects repeated transformation and changed canonical guards', () => {
  const source = canonical();
  assert.throws(() => splitSolarOpticalDepth(splitSolarOpticalDepth(source)), /Fresh canonical/);
  assert.throws(() => splitSolarOpticalDepth(source.replace('if (blocked > 0.0)', 'if (blocked >= 0.0)')), /boundary changed/);
  assert.throws(() => splitSolarOpticalDepth(null), TypeError);
});
