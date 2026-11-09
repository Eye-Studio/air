import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('actual target dispatcher owns encoder, target dimensions and views; selects exactly one indirect path',()=>{
  const source=read('rhi/webgpu-frame-targets.js'),start=source.indexOf('      dispatchProRender(');
  const method=source.slice(start,source.indexOf('      dispose: destroyFrameTextures',start)).trim().replace(/,$/,'');
  const api=vm.runInNewContext(`({${method}})`,{targetWidth:133,targetHeight:3,currentViewSlot:0,aerialComparison:null});
  const views={},events=[],encoder={beginComputePass(){events.push('canonical');return {setPipeline(){},setBindGroup(){},dispatchWorkgroups(){},end(){}};}};
  api.getProBufferViews=()=>views;
  let enabled=true;
  const pro={pipelines:{indirect:{}},getDispatchPlan:()=>({passes:['indirect']}),encodeIndirectContinuation(request){
    assert.equal(request.encoder,encoder);assert.equal(request.views,views);assert.equal(request.width,65);assert.equal(request.height,3);
    assert.equal(request.targetWidth,133);assert.equal(request.targetHeight,3);events.push('tiled');return enabled;
  },encodePointSkyIndirect(){events.push('sky');return true;}};
  const options={indirectContinuation:{encoder:{},views:{},width:1,targetWidth:1},pointSkyIndirect:{},viewWidth:65,viewHeight:3};
  api.dispatchProRender(encoder,pro,{}, {},options);assert.deepEqual(events,['tiled']);
  enabled=false;api.dispatchProRender(encoder,pro,{}, {},options);assert.deepEqual(events,['tiled','tiled','sky']);
  pro.pipelines={};
  assert.throws(()=>api.dispatchProRender(encoder,pro,{}, {},{...options,pointSkyIndirect:null}),/canonical fallback not ready/);
  assert.equal(events.at(-1),'tiled');
  pro.encodeIndirectContinuation=()=>{throw Error('partial work');};
  assert.throws(()=>api.dispatchProRender(encoder,pro,{}, {},options),/partial work/);
  assert.ok(!events.includes('canonical'),'Incomplete work cannot fall through to an absent or duplicate pass');
});
test('actual RHI seam captures final uploaded496B parameters and full F64 origin, only on demand',()=>{
  const source=read('rhi/webgpu.js'),marker='          proDispatch.indirectContinuation = ',start=source.indexOf(marker);
  assert.ok(start>=0);const expression=source.slice(start+marker.length,source.indexOf(';',start));
  assert.ok(source.lastIndexOf('device.queue.writeBuffer(uniformBuffers[viewSlot], 0, uniformData);',start)
    >source.lastIndexOf('          const proDispatch = {',start));
  const uniforms=new Float32Array(124);uniforms[123]=17;
  let ready=true;
  const descriptor={id:'current-field'},scope={frame:{pointSkyIndirectInput:{descriptor,maxDistance:32}},uniformData:uniforms,view:{renderOrigin:{x:6371000.123456789,y:.00001,z:12}},
    proPipelines:{getIndirectContinuationStatus:()=>({ready})}};
  const run=()=>vm.runInNewContext(`(${expression})`,scope);
  const result=run();assert.equal(result.uniforms.length,124);assert.notEqual(result.uniforms,uniforms);
  uniforms[123]=99;assert.equal(result.uniforms[123],17);
  assert.deepEqual(Array.from(result.renderOrigin),[6371000.123456789,.00001,12]);
  assert.equal(result.descriptor,descriptor);assert.equal(result.maxDistance,32);
  ready=false;assert.equal(run(),null);
  assert.match(read('env/browser/modules.mjs'),/EngineIndirectContinuation=Object.freeze\(\{create:createWebGPUIndirectContinuation,createWithSky:createWebGPUStagedPointSkyIndirect,createReconstructed:createWebGPUReconstructedIndirect\}\)/);
});

test('actual RHI frame boundary publication resets optical/temporal history only on real scene frames',()=>{
  const source=read('rhi/webgpu.js'),marker='        if (!frame.skipSceneRender && proPipelines.publishIndirectContinuation?.()) {';
  const start=source.indexOf(marker);assert.ok(start>0);
  const block=source.slice(start,source.indexOf('\n        }',start)+10);
  const frame={skipSceneRender:true,frameAlpha:.1,resetMotionBlur:false};let requested=0,invalidated=0,publish=true;
  const context={frame,proPipelines:{publishIndirectContinuation(){requested++;const result=publish;publish=false;return result;}},exposureMeter:{invalidate(){invalidated++;}}};
  vm.runInNewContext(block,context);assert.equal(requested,0);assert.equal(frame.frameAlpha,.1);
  frame.skipSceneRender=false;vm.runInNewContext(block,context);assert.equal(requested,1);assert.equal(frame.frameAlpha,1);assert.equal(frame.resetMotionBlur,true);assert.equal(invalidated,1);
  frame.frameAlpha=.2;vm.runInNewContext(block,context);assert.equal(frame.frameAlpha,.2);assert.equal(invalidated,1);
});
