import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { ray, manifest, builder } = await loadRayTransport('direct');
const fn = (source, name) => builder.functionRange(source, name).text;

test('only explicit dry-world Pro moves primary sky to the existing atmosphere pass', () => {
  for (const [worldGeometry, primaryWater, deferred] of [[true, false, true], [false, false, false],
    [true, true, false], [true, undefined, false], [undefined, false, false]]) {
    const params = { maxSpheres: 32, worldGeometry, primaryWater, primarySkyDeferred: true, globalRelief: worldGeometry === true };
    const graph = manifest.buildDirectTransportWGSL(ray, params);
    const entry = fn(graph.files['direct-prepare.wgsl'], 'directMain');
    assert.equal(graph.manifest.primarySkyDeferred === true, deferred);
    assert.equal(graph.files['direct-prepare.wgsl'].includes('getPrimarySkyColor(rd)'), !deferred);
    const atmos = fn(manifest.buildRayPassWGSL(ray, 'atmosphere', params), 'atmosphereMain');
    assert.equal(atmos.includes('quantizeToF16(getPrimarySkyColor(rd))'), deferred);
    if (deferred) {
      assert.ok(atmos.indexOf('quantizeToF16') < atmos.indexOf('if (!waterContains'));
      assert.ok(atmos.indexOf('quantizeToF16') < atmos.indexOf('applyProEffectsAtmos'));
      assert.doesNotMatch(graph.files['direct-prepare.wgsl'], /fn (?:globalRelief|integrateAtmosphere|intersectGravityBody)/);
    }
    for (const file of primaryWater === false ? ['direct-lighting.wgsl', 'direct-solar-visibility.wgsl', 'direct-solar-lighting.wgsl'] : []) {
      const main = fn(graph.files[file], 'directMain');
      assert.ok(main.includes('if (hit.t < 0.0 || hit.isRing > 0.5) { return; }'));
    }
  }
});

test('default direct/wet/lab owners, secondary sky and monolithic source are not rewritten', () => {
  const params = { maxSpheres: 32, worldGeometry: true, primaryWater: false, globalRelief: true };
  const ordinary = manifest.buildDirectTransportWGSL(ray, params);
  assert.equal(ordinary.manifest.primarySkyDeferred, false, 'failed cold-start candidate is never enabled by default');
  assert.match(fn(ordinary.files['direct-prepare.wgsl'], 'directMain'), /getPrimarySkyColor/);
  assert.doesNotMatch(manifest.buildRayPassWGSL(ray, 'atmosphere', params), /quantizeToF16/);
  const baseline = manifest.buildDirectTransportWGSL(ray, { ...params, worldGeometry: false });
  assert.match(fn(baseline.files['direct-prepare.wgsl'], 'directMain'), /getPrimarySkyColor/);
  assert.match(ray.createRaySkyWGSL(), /fn getPrimarySkyColor\(rd: vec3f\) -> vec3f \{\s*return getSkyColorInternal\(rd, 1\.0\);/);
  const mono = manifest.buildRayPassWGSL(ray, 'monolithic', params);
  assert.doesNotMatch(mono, /quantizeToF16/);
  assert.match(mono, /getPrimarySkyColor\(rd\)/);
  assert.throws(() => builder.compactOpaqueDirectTransport({}, { primarySkyDeferred: 1 }), /boolean/);
  assert.throws(() => ray.createRayEffectsAtmosEntryWGSL('true'), /boolean/);
  assert.throws(() => manifest.buildRayPassWGSL(ray, 'atmosphere', { ...params, primarySkyDeferred: 'true' }), /boolean/);
});
