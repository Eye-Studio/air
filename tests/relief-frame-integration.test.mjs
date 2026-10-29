import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildReliefFrameFixture } from '../tools/relief-frame-fixture.mjs';

const { ray, manifest } = await loadRayTransport('direct');
const params = { maxSpheres: 32, worldGeometry: true, primaryWater: false,
  globalRelief: true, cloudTransport: false, skyFrame: true, reliefFrame: true };
const modules = [];
for (const cloudTransport of [false, true]) {
  const options = { ...params, cloudTransport };
  for (const family of ['Direct', 'Glass', 'Specular', 'Glossy']) {
    for (const [name, source] of Object.entries(manifest['build' + family + 'TransportWGSL'](ray, options).files))
      modules.push([family + '/' + name, source]);
  }
  for (const id of ['trace', 'resolve', 'indirect', 'atmosphere', 'output', 'outputDof'])
    modules.push([id, manifest.buildRayPassWGSL(ray, id, options)]);
}

test('manifest integrates certificate before stage closure selection in every clear/cloud family', () => {
  let queries = 0;
  for (const [name, source] of modules) {
    assert.doesNotMatch(source, /fn globalReliefHeaderOk\(/, name);
    if (source.includes('fn globalReliefEnabled(')) {
      queries++;
      assert.match(source, /return skyFrameData.visibility.z > 0.5/, name);
      assert.equal((source.match(/@binding\(19\) var<uniform> skyFrameData/g) || []).length, 1, name);
    }
  }
  assert.ok(queries > 20);
  for (const options of [{ reliefFrame: 1 }, { reliefFrame: true, skyFrame: false },
    { reliefFrame: true, globalRelief: false }])
    assert.throws(() => manifest.buildRayPassWGSL(ray, 'trace', { ...params, ...options }), /reliefFrame|ReliefFrame/);
  const ordinary = { ...params, reliefFrame: false };
  assert.equal(manifest.buildRayPassWGSL(ray, 'trace', ordinary),
    manifest.buildRayPassWGSL(ray, 'trace', { ...ordinary, reliefFrame: undefined }));
});

test('browser admission is explicit local precision QA only and retains all topology gates', () => {
  const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  const start = app.indexOf('  const reliefFrame =', app.indexOf('async function initRHI()'));
  const expression = app.slice(start, app.indexOf('  rhiCreationPromise =', start)) + '\nreliefFrame';
  const base = { precisionQA: true, framePerfEnabled: true, planetReliefPolicy: { global: true },
    location: { search: '?reliefFrame=1' }, URLSearchParams, sceneMode: 'earth', forceWorldGeometry: false,
    waterBodies: [], forcePrimaryTransmission: false };
  assert.equal(vm.runInNewContext(expression, base), true);
  for (const change of [{ precisionQA: false }, { framePerfEnabled: false },
    { planetReliefPolicy: { global: false } }, { location: { search: '?reliefFrame=0' } },
    { location: { search: '?reliefFrame=1&cooperativeAtmosphere=1' } }, { sceneMode: 'lab-room' },
    { waterBodies: [{}] }, { forcePrimaryTransmission: true }])
    assert.equal(vm.runInNewContext(expression, { ...base, ...change }), false);
});

test('GPU oracle instruments actual factory/header and keeps controlled external solar scope explicit', async () => {
  const f = await buildReliefFrameFixture();
  assert.match(f.scope, /controlled external solar/);
  assert.match(f.producer, /select\(0.0, 1.0, globalReliefHeaderOk\(\)\)/);
  assert.match(f.consumer, /if\(globalReliefEnabled\(\)\)/);
  assert.match(f.consumer, /if\(globalReliefHeaderOk\(\)\)/);
  assert.match(f.producer, /atomicAdd\(&headerChecks\[0\], 1u\)/);
});

test('actual integrated modules and numeric certificate modules pass Naga', {
  skip: !process.env.AIR_WGSL_VALIDATOR,
}, async () => {
  const f = await buildReliefFrameFixture();
  for (const [name, source] of [...modules, ['numeric-producer', f.producer], ['numeric-consumer', f.consumer]]) {
    const result = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], { input: source, encoding: 'utf8', timeout: 30000 });
    assert.equal(result.status, 0, name + ': ' + (result.error || result.stderr));
  }
});
