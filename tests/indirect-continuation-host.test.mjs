import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createIndirectTechniqueDemand} from '../rhi/indirect-technique-demand.mjs';
import {createIndirectReconstructionExtentGate} from '../engine/render/indirect-reconstruction-extent.mjs';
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
  const source=read('rhi/webgpu.js'),marker='        const indirectRequestedByGame =';
  const start=source.indexOf(marker);assert.ok(start>0);
  const block='{'+source.slice(start,source.indexOf('        // Snapshot against the final published bank',start))+'}';
  const frame={skipSceneRender:true,frameAlpha:.1,resetMotionBlur:false};let requested=0,invalidated=0,publish=true;
  const context={frame,indirectTechniqueOwner:null,indirectTechniqueRadius:null,indirectExtentGate:null,
    proPipelines:{publishIndirectContinuation(){requested++;const result=publish;publish=false;return result;}},exposureMeter:{invalidate(){invalidated++;}}};
  vm.runInNewContext(block,context);assert.equal(requested,0);assert.equal(frame.frameAlpha,.1);
  frame.skipSceneRender=false;vm.runInNewContext(block,context);assert.equal(requested,1);assert.equal(frame.frameAlpha,1);assert.equal(frame.resetMotionBlur,true);assert.equal(invalidated,1);
  frame.frameAlpha=.2;vm.runInNewContext(block,context);assert.equal(frame.frameAlpha,.2);assert.equal(invalidated,1);
});

test('actual RHI game demand prepares once, keeps exact during preparation, and resets history on ON/OFF',async()=>{
  const source=read('rhi/webgpu.js'),start=source.indexOf('        const indirectRequestedByGame =');
  const script=new vm.Script('{'+source.slice(start,source.indexOf('        // Snapshot against the final published bank',start))+'}');
  const frame={indirectTechnique:'exact',indirectSceneEligible:true,indirectViewEligible:true,gravityBodyRadius:6371000,renderSolverMode:1,skipSceneRender:false,frameAlpha:.2,renderWidth:512,renderHeight:320};
  const events=[];let prepared=false,published=false,demand=false,finish;
  const job=new Promise(resolve=>{finish=resolve;});
  const context=vm.createContext({frame,indirectTechniqueOwner:null,indirectTechniqueRadius:null,indirectExtentGate:null,disposed:false,signal:null,
    device:{limits:{maxStorageTexturesPerShaderStage:8}},targets:{state:{targetWidth:512,targetHeight:320}},
    window:{EngineReflectionDemand:{needsIndirect:f=>f.renderSolverMode>0.5},EngineIndirectTechniqueDemand:{create:createIndirectTechniqueDemand,createExtentGate:createIndirectReconstructionExtentGate}},
    exposureMeter:{invalidate(){events.push('reset');}},proPipelines:{
      isCoreReady:()=>true,canUseIndirectContinuationSource:()=>true,
      async compilePass(id){events.push(id);await job;},
      async prepareIndirectContinuation(options){events.push(options.reconstruction);prepared=true;},
      setIndirectContinuationDemand(value){demand=value;},
      getIndirectContinuationStatus:()=>({prepared,published,ready:published,technique:'reconstructed'}),
      publishIndirectContinuation(){const next=demand&&prepared,changed=next!==published;published=next;return changed;},
    }});
  const run=()=>script.runInContext(context);
  run();assert.deepEqual(events,[]);assert.equal(context.indirectTechniqueOwner,null);
  frame.indirectTechnique='reconstructed';frame.skipSceneRender=true;run();assert.deepEqual(events,[]);
  frame.skipSceneRender=false;run();assert.deepEqual(events,['indirect']);assert.equal(published,false);
  finish();for(let i=0;i<10;i++)await Promise.resolve();
  assert.deepEqual(events,['indirect',true]);assert.equal(published,false);
  run();assert.equal(published,true);assert.equal(frame.frameAlpha,1);assert.equal(frame.resetMotionBlur,true);
  frame.skipSceneRender=true;frame.indirectViewEligible=false;run();
  assert.equal(context.indirectTechniqueOwner.getStatus().eligible,true,'generated view absence must retain the previous real-view eligibility');
  assert.equal(context.indirectTechniqueOwner.needsRealFrame(),false);
  frame.skipSceneRender=false;frame.indirectViewEligible=true;
  frame.frameAlpha=.3;frame.indirectTechnique='exact';run();assert.equal(published,false);assert.equal(frame.frameAlpha,1);
  assert.deepEqual(events,['indirect',true,'reset','reset']);
  frame.indirectTechnique='reconstructed';run();assert.equal(published,true);
  frame.indirectViewEligible=false;run();assert.equal(published,false);
  frame.indirectViewEligible=true;run();assert.equal(published,true);
  frame.renderWidth=7680;frame.renderHeight=4320;run();assert.equal(published,false,'upcoming oversize resize selects exact even while old target state is still small');
  frame.renderWidth=512;frame.renderHeight=320;run();assert.equal(published,true,'returning to a supported extent reuses the owner');
  assert.equal(events.filter(v=>v==='indirect').length,1);
  await context.indirectTechniqueOwner.close();
});

test('actual RHI eligibility rejects unqualified scene/view/core/source/radius without preparing',()=>{
  const source=read('rhi/webgpu.js'),start=source.indexOf('        const indirectRequestedByGame =');
  const script=new vm.Script('{'+source.slice(start,source.indexOf('        // Snapshot against the final published bank',start))+'}');
  for(const delta of [{indirectSceneEligible:false},{indirectViewEligible:false},{opticalFrameRequested:true},
    {renderSolverMode:0},{gravityBodyRadius:NaN},{gravityBodyRadius:0},{core:false},{source:false},
    {skipSceneRender:true},{radiusPin:12},{width:7680,height:4320}]){
    const frame={indirectTechnique:'reconstructed',indirectSceneEligible:true,indirectViewEligible:true,
      gravityBodyRadius:6371000,renderSolverMode:1,renderWidth:delta.width??512,renderHeight:delta.height??320,...delta};
    let creates=0;
    const context=vm.createContext({frame,indirectTechniqueOwner:null,indirectTechniqueRadius:delta.radiusPin??null,indirectExtentGate:null,
      device:{limits:{maxStorageTexturesPerShaderStage:8}},targets:{state:{targetWidth:delta.width??512,targetHeight:delta.height??320}},
      window:{EngineReflectionDemand:{needsIndirect:f=>f.renderSolverMode>0.5},EngineIndirectTechniqueDemand:{create(){creates++;},createExtentGate:createIndirectReconstructionExtentGate}},
      proPipelines:{isCoreReady:()=>delta.core!==false,canUseIndirectContinuationSource:()=>delta.source!==false}});
    script.runInContext(context);assert.equal(creates,0,JSON.stringify(delta));
  }
});

test('presenter qualifies only one mono centered non-optical view without changing AA',()=>{
  const source=read('env/browser/presenter.js'),start=source.indexOf('    baseFrame.indirectViewEligible =');
  const script=new vm.Script(source.slice(start,source.indexOf(';',start)+1));
  for(const delta of [{},{enableStereo:true},{compareEnabled:true},{count:2},{count:0},{coverage:1},{coverage:4},{optical:{} }]){
    const frame={primaryViewCount:delta.count??1};
    script.runInNewContext({baseFrame:frame,enableStereo:delta.enableStereo??false,compareEnabled:delta.compareEnabled??false,renderWidth:512,renderHeight:320,
      compareItems:[{view:{resolutionWidth:512,resolutionHeight:320,coverageSampleIndex:delta.coverage??0}}],packet:{render:{opticalFrame:delta.optical??null}}});
    assert.equal(frame.indirectViewEligible,Object.keys(delta).length===0,JSON.stringify(delta));
  }
});
