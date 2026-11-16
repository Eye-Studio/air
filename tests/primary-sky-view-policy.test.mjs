import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {primarySkyViewRequested as requested} from '../env/browser/primary-sky-view-policy.mjs';
const options={hostname:'localhost',search:'?framePerf=1&primarySkyViewState=1',world:true,water:false,clouds:false};
test('only explicit local compatible QA is admitted without changing scene content',()=>{
  assert.equal(requested(options),true);
  for(const change of [{hostname:'airengine.tech'},{hostname:'192.168.2.80'},
    {world:false},{water:true},{clouds:true},{search:''},{search:'?primarySkyViewState=1'},
    {search:options.search+'&primarySkyViewState=0'},{search:options.search+'&framePerf=0'},
    {search:options.search+'&cooperativeAtmosphere=1'},{search:options.search+'&proPrimarySkyMiss=0'}])
    assert.equal(requested({...options,...change}),false);
});
test('browser registers explicit option and actual RHI closes/discards/fences the owner',async()=>{
  const read=p=>readFile(new URL('../'+p,import.meta.url),'utf8');
  const app=await read('env/browser/app.js'),rhi=await read('rhi/webgpu.js');
  assert.match(app,/primarySkyViewState:window.EnginePrimarySkyViewPolicy.requested/);
  assert.match(rhi,/primarySkyViewState = false/);
  assert.ok(rhi.indexOf('proPipelines.afterPrimarySkyViewSubmit?.(encoder)')>rhi.indexOf('device.queue.submit([encoder.finish()])'));
  assert.match(rhi,/attempt\(\(\) => proPipelines.discardPrimarySkyView/);
  assert.match(rhi,/await proPipelines.disposePrimarySkyView/);
});
