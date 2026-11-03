import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { splitSpecularBodyQuery } from '../shaders/webgpu/specular-body-query-split.mjs';
import { registerSpecularBodyQuery } from '../shaders/webgpu/specular-body-query-registration.mjs';

const { manifest, ray, window } = await loadRayTransport('specular');
const plain = value => JSON.parse(JSON.stringify(value));
const base = { maxSpheres: 32, primaryWater: false, worldGeometry: true,
  globalRelief: true, cloudTransport: false };

test('opt-in shared manifest matches pure rewrite after every existing finalizer', () => {
  for (const profile of [{}, { reliefSourceCapability: 'single-point-v3' },
    { reliefSourceCapability: 'single-point-v3', reliefDirectionalBounds: true,
      solarParentDirectionalBounds: true, pointSampleFusion: true }]) {
    const params = { ...base, ...profile };
    const original = manifest.buildSpecularTransportWGSL(ray, params);
    const disabled = manifest.buildSpecularTransportWGSL(ray, { ...params, specularBodyQuery: false });
    assert.deepEqual(plain(disabled), plain(original));
    const candidate = manifest.buildSpecularTransportWGSL(ray, { ...params, specularBodyQuery: true });
    assert.deepEqual(plain(candidate), plain(splitSpecularBodyQuery(original, window.EngineWgslModuleSelector)));
    const stages = manifest.getSpecularTransportStages({ primaryWater: false, specularBodyQuery: true });
    assert.deepEqual(plain(stages.map(s => s.file)), Object.keys(candidate.files));
    assert.deepEqual(plain(stages.map(s => s.id)), ['specularPrepare', 'specularBodyQuery',
      'specularExpand', 'specularLighting', 'specularSolarLighting', 'specularCompose']);
    assert.ok(stages.every(s => (s.workgroupsZ ?? 1) === 1));
    assert.equal(stages.find(s => s.id === 'specularBodyQuery').readonly, false);
  }
});

test('stage selector rejects ambiguous wet or nonboolean opt-in and keeps defaults', () => {
  for (const primaryWater of [undefined, true]) {
    assert.equal(manifest.getSpecularTransportStages({ primaryWater }).length, 5);
    assert.throws(() => manifest.getSpecularTransportStages({ primaryWater, specularBodyQuery: true }), /explicit dry/);
    assert.throws(() => manifest.buildSpecularTransportWGSL(ray,
      { ...base, primaryWater, specularBodyQuery: true }), /explicit dry/);
  }
  assert.throws(() => manifest.getSpecularTransportStages({ primaryWater: false, specularBodyQuery: 1 }), /boolean/);
  for (const capability of ['worldGeometry', 'globalRelief']) {
    assert.throws(() => manifest.buildSpecularTransportWGSL(ray,
      { ...base, [capability]: false, specularBodyQuery: true }), /world relief geometry/);
  }
});

test('registration is idempotent, conflicts and missing generator fail closed', () => {
  const target = {};
  assert.equal(registerSpecularBodyQuery(target), registerSpecularBodyQuery(target));
  assert.throws(() => registerSpecularBodyQuery(null), /registration target/);
  assert.throws(() => registerSpecularBodyQuery({ EngineSpecularBodyQuery: {} }), /Conflicting/);
  const saved = window.EngineSpecularBodyQuery;
  delete window.EngineSpecularBodyQuery;
  try {
    assert.throws(() => manifest.buildSpecularTransportWGSL(ray,
      { ...base, specularBodyQuery: true }), /generator missing/);
  } finally { window.EngineSpecularBodyQuery = saved; }
});
