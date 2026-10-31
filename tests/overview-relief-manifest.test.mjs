import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { registerOverviewReliefSource } from '../shaders/webgpu/overview-relief-registration.mjs';
import { specializeOverviewReliefSource } from '../shaders/webgpu/overview-relief-source.mjs';
const { ray, manifest } = await loadRayTransport('specular');
const context = { window: {} }; vm.createContext(context);
vm.runInContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8'), context);
const selector = context.window.EngineWgslModuleSelector;
const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false,
  cloudTransport: false, lineLighting: false, reliefDirectionalBounds: true };
test('shared manifest default/full sources stay identical; overview stage output matches verified transform', () => {
  for (const name of ['Direct', 'Glass', 'Specular', 'Glossy']) {
    const build = manifest[`build${name}TransportWGSL`];
    const original = build(ray, params), full = build(ray, { ...params, reliefSourceCapability: 'full' });
    assert.deepEqual(full, original);
    const overview = build(ray, { ...params, reliefSourceCapability: 'overview-v1' });
    assert.equal(overview.manifest.bytesPerPixel, original.manifest.bytesPerPixel);
    for (const [file, source] of Object.entries(original.files)) {
      const expected = source.includes('fn globalReliefHeaderOk(')
        ? selector.selectStageModuleSource(specializeOverviewReliefSource(source, selector.functionRange), original.manifest.entryPoint) : source;
      assert.equal(overview.files[file], expected, name + '/' + file);
    }
  }
  for (const id of ['trace', 'atmosphere', 'indirect', 'resolve', 'output']) {
    const original = manifest.buildRayPassWGSL(ray, id, params);
    assert.equal(manifest.buildRayPassWGSL(ray, id, { ...params, reliefSourceCapability: 'full' }), original);
    const overview = manifest.buildRayPassWGSL(ray, id, { ...params, reliefSourceCapability: 'overview-v1' });
    if (original.includes('fn globalReliefHeaderOk(')) assert.doesNotMatch(overview, /globalReliefPointLocalTrace/);
  }
});
test('invalid capabilities reject before assembling a partial world, registration is shared/idempotent', () => {
  for (const extra of [{ reliefSourceCapability: 'unknown' }, { reliefSourceCapability: 'overview-v1', globalRelief: false },
    { reliefSourceCapability: 'overview-v1', worldGeometry: false }]) {
    assert.throws(() => manifest.buildRayPassWGSL(ray, 'trace', { ...params, ...extra }), /capability/);
  }
  const target = {}; const first = registerOverviewReliefSource(target);
  assert.equal(registerOverviewReliefSource(target), first);
  assert.equal(first.specializeOverviewReliefSource, specializeOverviewReliefSource);
  assert.throws(() => registerOverviewReliefSource({ EngineOverviewReliefSource: {} }), /Conflicting/);
});
