import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { splitSolarOpticalDepth, appendResolvedAtmosphereSegment } from '../shaders/webgpu/solar-optical-depth-boundary.mjs';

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

test('resolved segment changes only signature and exact query input sites', () => {
  const source = canonical(), result = appendResolvedAtmosphereSegment(source);
  assert.ok(result.startsWith(source + '\n'));
  const helper = result.slice(source.length + 1);
  assert.ok(!helper.includes('intersectGravityBody('));
  assert.ok(!helper.includes('opticalDepthToSun('));
  const restored = helper.replace(
    'fn integrateAtmosphereSegmentResolved(rd: vec3f, maxDist: f32, traceBody: bool, resolvedBodyHit: f32, resolvedSunDepths: array<f32, 12>) -> vec4f {',
    'fn integrateAtmosphereSegment(rd: vec3f, maxDist: f32, traceBody: bool) -> vec4f {')
    .replace('    let bodyHit = resolvedBodyHit;', '    let bodyHit = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);')
    .replace('    let odSun = resolvedSunDepths[u32(i)];', '    let odSun = opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight);');
  assert.equal(restored, source.slice(source.indexOf('fn integrateAtmosphereSegment('), source.indexOf('\nfn integrateAtmosphere(')));
  assert.throws(() => appendResolvedAtmosphereSegment(result), /Fresh canonical/);
  assert.throws(() => appendResolvedAtmosphereSegment(source.replace('i < 12', 'i < 8')), /sample count/);
  assert.throws(() => appendResolvedAtmosphereSegment(source.replace('let odSun = opticalDepthToSun', 'let odSun = changedOpticalDepth')), /query boundary/);
});
