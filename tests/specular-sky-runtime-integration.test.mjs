import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const source = readFileSync(new URL('../rhi/webgpu-pro-pipelines.js', import.meta.url), 'utf8');

test('failed optional preparation is explicitly retryable and publishes only the captured clear bank', async () => {
  const start = source.indexOf('      async prepareSpecularSkyView() {');
  const end = source.indexOf('      canUseAerialFieldSource,', start);
  const bank = { reliefSourceCapability: 'single-point-v3', cloudTransport: false };
  let calls = 0;
  const runtime = { demand: {} };
  const ctx = { activeBank: bank, specularSkyView: true, skyDemandRuntime: null,
    requireBankOpen() {}, whenCorePrepared: async () => {}, compilePass: async () => {},
    compilerAdmission: { enqueue: async work => work() },
    buildRayPassWGSL: () => 'producer', transportGraph: () => ({ files: { 'specular-solar-lighting.wgsl': 'solar' } }),
    maxSpheres: 32, worldGeometry: true, primaryWater: false, lineLighting: false, globalRelief: true,
    device: {}, pipelineCache: null, ray: {}, sceneLayoutDescriptor: {}, PRO_BUFFER_LAYOUT_ENTRIES: { specular: [] },
    transportLayoutDescriptors: { write: {} }, reportStage: (_, work) => work(),
    window: { EngineWgslModuleSelector: {}, EngineSpecularSkyView: { async prepare() {
      calls++; if (calls === 1) throw Error('controlled pipeline failure'); return runtime;
    } } },
  };
  const api = vm.runInNewContext('({' + source.slice(start, end) + '})', ctx);
  await assert.rejects(api.prepareSpecularSkyView(), /controlled pipeline failure/);
  assert.equal(bank.specularSkyJob, null);
  assert.equal(api.getSpecularSkyViewRuntime(), null);
  await api.prepareSpecularSkyView();
  assert.equal(api.getSpecularSkyViewRuntime(), runtime);
  await api.prepareSpecularSkyView(); assert.equal(calls, 2);
  ctx.activeBank = { reliefSourceCapability: 'full', cloudTransport: false };
  assert.equal(api.getSpecularSkyViewRuntime(), null, 'a prepared old source is not an active-bank certificate');
  ctx.activeBank = { ...bank, cloudTransport: true };
  assert.equal(api.getSpecularSkyViewRuntime(), null);
  await assert.rejects(api.prepareSpecularSkyView(), /unsupported/);
});

test('browser capability remains explicit loopback dry non-rocket Earth only', () => {
  const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  const expression = app.match(/specularSkyView: ([\s\S]*?),\r?\n/)[1];
  const decide = new Function('framePerfEnabled', 'location', 'sceneMode', 'rocketMission', 'waterBodies', 'forcePrimaryTransmission', `return ${expression}`);
  for (const hostname of ['localhost', '127.0.0.1', '[::1]', 'airengine.tech', '192.168.2.80']) {
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
    for (const scene of ['earth', 'orbit', 'lab-room', 'lake']) {
      assert.equal(decide(true, { hostname, search: '?specularSkyView=1' }, scene, false, [], false), local && scene === 'earth');
      assert.equal(decide(false, { hostname, search: '?specularSkyView=1' }, scene, false, [], false), false);
      assert.equal(decide(true, { hostname, search: '' }, scene, false, [], false), false);
      assert.equal(decide(true, { hostname, search: '?specularSkyView=1' }, scene, true, [], false), false);
      assert.equal(decide(true, { hostname, search: '?specularSkyView=1' }, scene, false, [{}], false), false);
    }
  }
});
