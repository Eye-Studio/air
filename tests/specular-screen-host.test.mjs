import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const pipelines = readFileSync(new URL('../rhi/webgpu-pro-pipelines.js', import.meta.url), 'utf8');
const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');

test('actual Pro constructor rejects bad screen capability before any device access', async () => {
  const loaded = await loadRayTransport('specular');
  vm.runInNewContext(pipelines, { window: loaded.window, GPUShaderStage: { COMPUTE: 4 } });
  const create = loaded.window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines;
  const device = { createBindGroupLayout() { throw Error('DEVICE-REACHED'); } };
  for (const specularScreenHit of [null,0,1,'false',{},[]]) {
    await assert.rejects(create(device,{specularScreenHit}), /Screen geometry capability/);
  }
  for (const options of [{worldGeometry:false,primaryWater:false},{worldGeometry:true,primaryWater:true}]) {
    await assert.rejects(create(device,{...options,specularScreenHit:true}), /Screen geometry capability/);
  }
  await assert.rejects(create(device,{worldGeometry:true,primaryWater:false,specularScreenHit:true}), /DEVICE-REACHED/);
  await assert.rejects(create(device,{specularScreenHit:false}), /DEVICE-REACHED/);
});

test('browser QA admission is explicit dry non-rocket Earth on loopback only', () => {
  const expression = app.match(/specularScreenHit: ([\s\S]*?),\r?\n\s*maxSpheres/)[1];
  const decide = new Function('framePerfEnabled','location','sceneMode','rocketMission','waterBodies','forcePrimaryTransmission',`return ${expression}`);
  for (const hostname of ['localhost','127.0.0.1','[::1]','airengine.tech','192.168.2.80','localhost.evil'])
    for (const scene of ['earth','orbit','lab-room','lake']) for (const perf of [false,true]) {
      const expected=perf&&['localhost','127.0.0.1','[::1]'].includes(hostname)&&scene==='earth';
      assert.equal(decide(perf,{hostname,search:'?specularScreenHit=1'},scene,false,[],false),expected);
      assert.equal(decide(perf,{hostname,search:''},scene,false,[],false),false);
      assert.equal(decide(perf,{hostname,search:'?specularScreenHit=1'},scene,true,[],false),false);
      assert.equal(decide(perf,{hostname,search:'?specularScreenHit=1'},scene,false,[{}],false),false);
      assert.equal(decide(perf,{hostname,search:'?specularScreenHit=1'},scene,false,[],true),false);
    }
});

test('bank-aware status never claims a pending shader prepared and cloud banks retain world tracing', () => {
  const text = pipelines.match(/getSpecularGeometryStatus\(\) \{ return Object\.freeze\(\{[\s\S]*?\}\); \}/)[0];
  const context = { specularScreenHit:true,activeBank:{cloudTransport:false},pipelines:{} };
  const reader = vm.runInNewContext('({'+text+'})',context);
  assert.equal(reader.getSpecularGeometryStatus().prepared,false);
  context.pipelines.specularExpand={};
  assert.equal(reader.getSpecularGeometryStatus().prepared,true);
  context.activeBank.cloudTransport=true;
  assert.equal(reader.getSpecularGeometryStatus().prepared,false);
  assert.equal(reader.getSpecularGeometryStatus().method,'world');
  assert.match(pipelines,/specularScreenHit: id === 'specular' && specularScreenHit && bank\.cloudTransport === false/);
});
