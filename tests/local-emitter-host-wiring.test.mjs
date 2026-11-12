import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const app=readFileSync(new URL('../env/browser/app.js',import.meta.url),'utf8');
const rhi=readFileSync(new URL('../rhi/webgpu.js',import.meta.url),'utf8');
const start=app.indexOf('function shouldUseLocalEmitterDemand('),end=app.indexOf('\nfunction shouldUseProgressiveCore',start);
const context={URLSearchParams};vm.createContext(context);vm.runInContext(app.slice(start,end),context);
test('new emitter integration is explicit local profiling QA, never ordinary/public default',()=>{
  const input={precisionQA:true,hostname:'localhost',search:'?framePerf=1&localEmitterDemand=1'};
  assert.equal(context.shouldUseLocalEmitterDemand(input),true);
  for(const override of [{precisionQA:false},{hostname:'airengine.tech'},{search:'?framePerf=1'},
    {search:'?localEmitterDemand=1'},{search:'?framePerf=1&localEmitterDemand=1&localEmitterDemand=0'}])
    assert.equal(context.shouldUseLocalEmitterDemand({...input,...override}),false);
});
test('host admits complete bank before encoder creation and does not commit a pending frame',()=>{
  const begin=rhi.indexOf('      beginFrame(nextFrame, nextScene) {');
  const publish=rhi.indexOf('proPipelines.publishCloudTransport()',begin);
  const demand=rhi.indexOf('proPipelines.beginLocalEmitterFrame(',begin);
  const encoder=rhi.indexOf('const rawEncoder = device.createCommandEncoder()',begin);
  assert.ok(begin>=0&&publish>begin&&publish<demand&&demand<encoder);
  assert.match(rhi.slice(begin,encoder),/catch\(error\)\{frame=null;throw error;\}/);
  assert.match(rhi.slice(begin,encoder),/scene or explicit line count/);
  assert.match(app,/error\?\.code === 'AIR_LOCAL_EMITTER_PENDING'/);
  const retry=app.indexOf("error?.code === 'AIR_LOCAL_EMITTER_PENDING'");
  const commit=app.indexOf('characterLayer.commitPresentedPose()',retry);
  assert.ok(retry>=0&&app.indexOf('return;',retry)<commit);
});
