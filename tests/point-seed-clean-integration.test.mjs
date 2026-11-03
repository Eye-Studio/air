import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { registerPrimaryPlanetSeed } from '../shaders/webgpu/primary-planet-seed.mjs';
import { primaryPointSeedRequested } from '../env/browser/primary-point-seed-policy.mjs';

test('late stage cancellation retains the newly created owner for constructor cleanup', async () => {
  const host = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const start = host.indexOf("    if (primaryPointSeed) {\n      await onStage");
  const end = host.indexOf("    // Do not pass Array.map", start);
  assert.ok(start > 0 && end > start);
  let disposed = 0, created = 0;
  const owner = { setSource() { assert.fail('cancelled stage published'); }, dispose() { disposed++; } };
  const context = {
    primaryPointSeed: true, primarySeedToken: {}, signal: {}, proPipelines: { primaryPointSeedLayout: {} }, device: {},
    window: { EnginePrimaryPointSeedResource: { async create() { created++; return owner; } } },
    async onStage(_label, work) { await work(); throw Error('late cancellation'); },
  };
  const run = vm.runInNewContext(`(async () => {
    let primarySeedResource = null;
    try { ${host.slice(start, end)} }
    catch (error) { await primarySeedResource?.dispose(); throw error; }
  })()`, context);
  await assert.rejects(run, /late cancellation/);
  assert.equal(created, 1); assert.equal(disposed, 1);
});

test('point accelerator is a unique, loopback-only, Earth relief opt-in', () => {
  const config = { hostname: 'localhost', scene: 'earth', globalRelief: true,
    search: '?planetPrimary=1&planetPointSeed=1&framePerf=1' };
  assert.equal(primaryPointSeedRequested(config), true);
  for (const patch of [{ hostname: 'airengine.tech' }, { scene: 'orbit' }, { scene: 'lab' },
    { rocketMission: true }, { globalRelief: false }, { search: '' },
    { search: config.search + '&planetPointSeed=0' }, { search: config.search + '&framePerf=1' }])
    assert.equal(primaryPointSeedRequested({ ...config, ...patch }), false, JSON.stringify(patch));
});

test('manifest preserves default source and limits sampled group 2 to opted-in primary Trace', async () => {
  const { manifest, ray, window } = await loadRayTransport('direct');
  registerPrimaryPlanetSeed(window);
  const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true,
    primaryWater: false, lineLighting: false, cloudTransport: false };
  for (const pass of ['trace', 'direct', 'specular', 'output']) {
    const original = manifest.buildRayPassWGSL(ray, pass, params);
    assert.equal(manifest.buildRayPassWGSL(ray, pass, { ...params, primaryPointSeed: false }), original);
    assert.doesNotMatch(original, /primaryPlanetSeedBodyHit/);
  }
  for (const patch of [{ primaryPointSeed: 1 }, { worldGeometry: false }, { globalRelief: false }])
    assert.throws(() => manifest.buildRayPassWGSL(ray, 'trace',
      { ...params, primaryPointSeed: true, ...patch }));
  assert.throws(() => manifest.buildRayPassWGSL(ray, 'direct', { ...params, primaryPointSeed: true }));
  for (const reliefSourceCapability of ['full', 'single-point-v3', 'point-pair-v3-v4']) {
    const source = manifest.buildRayPassWGSL(ray, 'trace', { ...params, primaryPointSeed: true,
      reliefSourceCapability, pointSampleFusion: reliefSourceCapability === 'single-point-v3' });
    assert.match(source, /primaryPlanetSeedBodyHit/);
    assert.match(source, /@group\(2\)\s*@binding\(0\)/);
    if (process.env.AIR_WGSL_VALIDATOR) {
        const result = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], { encoding: 'utf8', input: source });
        assert.equal(result.status, 0, result.stdout + result.stderr);
    }
  }
});
