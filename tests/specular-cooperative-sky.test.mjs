import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { ray, manifest } = await loadRayTransport('specular');
const params = { maxSpheres: 32, worldGeometry: true, primaryWater: false, globalRelief: true, cloudTransport: false };
const capabilities = { ...params, bytesPerPixel: 384 };
const base = manifest.buildSpecularTransportWGSL(ray, params).files['specular-solar-lighting.wgsl'];
const build = (source = base, caps = capabilities) => ray.createSpecularCooperativeSkyPassWGSL(source, caps);

test('secondary sky uses real compact records and shared ordered atmospheric quadrature', () => {
  const source = build();
  assert.match(source, /@compute @workgroup_size\(16, 4, 1\)/);
  assert.match(source, /fn specularCooperativeSkyMain\(/);
  assert.match(source, /leaf.rd, -1.0/);
  assert.match(source, /return specularStageRecords\[index\].leaf.hit.t < 0.0/);
  assert.match(source, /arrayLength\(&specularStageRecords\)/);
  assert.match(source, /width > 0xffffffffu \/ height/);
  assert.match(source, /atmosphereBodyHits\[index % 4u\]/);
  assert.match(source, /getSpecularSkyColorResolved\(rd, atmosphereLayer, skyQueries\)/);
  assert.equal((source.match(/workgroupBarrier\(\)/g) || []).length, 2);
  assert.match(source, /for \(var i = 0u; i < 12u; i\+\+\)/);
  assert.doesNotMatch(source, /fn integrateAtmosphere\b|fn integrateAtmosphereSegment\b|fn getSkyColor\b|waterAttenuation/);
});

test('wet, cloud, world and scratch layout mismatches fail closed', () => {
  for (const change of [{ primaryWater: true }, { cloudTransport: true }, { worldGeometry: false }, { bytesPerPixel: 1024 }]) {
    assert.throws(() => build(base, { ...capabilities, ...change }), /explicit clear dry compact/);
  }
  assert.throws(() => build(null), /base source/);
  assert.throws(() => build(base.replaceAll('  rd: vec3f,', '  rd: vec4f,')), /layout|Unsupported/);
  assert.throws(() => build(base.replace('  leaf: SpecularContinuationLeaf,', '  extra: vec4f,\n  leaf: SpecularContinuationLeaf,')), /layout/);
});

test('resolved sky is derived from canonical formulas and validates function names', () => {
  const source = ray.createAtmosphereResolvedSkyWGSL('customResolvedSky');
  assert.match(source, /fn customResolvedSky\(/);
  assert.match(source, /let bodyBlockRay = skyQueries.x/);
  assert.match(source, /let sunViewOd = skyQueries.y/);
  assert.match(source, /stars \* \(1.0 - atmosphere.a\) \+ atmosphere.rgb \+ sunDisk/);
  assert.match(source, /orbitalRingSkyGlow/);
  assert.doesNotMatch(source, /integrateAtmosphere\(|integrateClouds\(/);
  assert.throws(() => ray.createAtmosphereResolvedSkyWGSL('bad name'), /function name/);
});

test('actual global-relief secondary sky module validates through Naga', { skip: !process.env.AIR_WGSL_VALIDATOR }, () => {
  const result = spawnSync(process.env.AIR_WGSL_VALIDATOR, [],
    { input: build(), encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.ifError(result.error); assert.equal(result.status, 0, result.stdout + result.stderr);
});
