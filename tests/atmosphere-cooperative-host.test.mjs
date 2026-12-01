import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('browser cooperative control is diagnostic-only and rejects wet/indoor topology', () => {
  const expression = read('env/browser/app.js').match(/cooperativeAtmosphere:([\s\S]*?),\r?\n\s*lineLighting:/)[1];
  const run = (search, sceneMode='earth', count=0, forced=false) => vm.runInNewContext(expression,
    { URLSearchParams, location:{search}, sceneMode, forceWorldGeometry:false, waterBodies:Array(count), forcePrimaryTransmission:forced });
  assert.equal(run('?cooperativeAtmosphere=1'),false);
  assert.equal(run('?framePerf=1&cooperativeAtmosphere=1'),true);
  assert.equal(run('?framePerf=1&cooperativeAtmosphere=1','lab-room'),false);
  assert.equal(run('?framePerf=1&cooperativeAtmosphere=1','earth',1),false);
  assert.equal(run('?framePerf=1&cooperativeAtmosphere=1','earth',0,true),false);
});

test('actual planner preserves color ownership and switches clouds only after readiness', () => {
  const window = {};
  vm.runInNewContext(read('engine/render/reflection-demand.js'),{window});
  const source = read('rhi/webgpu-pro-pipelines.js');
  const start=source.indexOf('    function getDispatchPlan('),end=source.indexOf('    function getDispatchOrder(',start);
  const context={window,corePreparation:null,lazyPrimaryTransmission:false,isTransmissionReady:()=>true,
    cooperativeAtmosphere:true,primaryTransmission:true,primaryWater:false,worldGeometry:true,
    pipelines:{atmosphere:{}},transportGraphs:{direct:{manifest:{primarySkyDeferred:true}}},
    hasReflectionPasses:()=>false,reflectionPassOrder:['atmosphere']};
  const validator=source.slice(source.indexOf('    function validateSpecularBypass('),source.indexOf('    function hasReflectionPasses('));
  vm.runInNewContext(validator+source.slice(start,end)+'\nthis.plan=getDispatchPlan;',context);
  assert.equal(context.plan({clouds:true}).passes[2],'atmosphere');
  context.pipelines.atmosphereClouds={};
  assert.equal(context.plan({clouds:true}).passes[2],'atmosphereClouds');
  assert.equal(context.plan({clouds:false}).passes[2],'atmosphere');
  assert.equal(context.plan({clouds:true}).atmosphereInput,'litColor');
  assert.equal(context.plan({clouds:true,midPassIds:['atmosphere']}).atmosphereInput,'fxTemp');
  assert.equal(context.plan({clouds:true,midPassIds:['atmosphere']}).passes[2],'atmosphereClouds');
  assert.throws(()=>context.plan({midPassIds:[]}),/requires the atmosphere/);
  context.cooperativeAtmosphere=false;
  assert.equal(context.plan({clouds:true}).passes[2],'atmosphere');
  context.cooperativeAtmosphere=true;context.hasReflectionPasses=()=>true;
  const bypass=context.plan({clouds:true,skipSpecular:true,skipGlossy:true,skipIndirect:true});
  assert.equal(bypass.passes[3],'atmosphereClouds');assert.equal(bypass.atmosphereInput,'fxScratch');
  context.lazyPrimaryTransmission=true;context.isTransmissionReady=()=>false;
  const pending=context.plan({clouds:true,skipSpecular:true,skipGlossy:true,skipIndirect:true});
  assert.equal(pending.passes[2],'transmissionFallback');assert.equal(pending.atmosphereInput,'fxScratch');
  context.isTransmissionReady=()=>true;
  assert.equal(context.plan({clouds:true,skipSpecular:true,skipGlossy:true,skipIndirect:true}).passes[2],'glass');
});

test('actual frame encoder uses 2D cooperative dispatch and keeps legacy/cloud 8x8 and stereo inputs', () => {
  const window={};
  for(const file of ['wgsl-module-selector','ray-atmosphere','ray-atmosphere-cooperative'])
    vm.runInNewContext(read(`shaders/webgpu/${file}.js`),{window});
  const source=read('rhi/webgpu-frame-targets.js');
  const start=source.indexOf('      dispatchProRender('),end=source.indexOf('      dispose()',start);
  assert.ok(start >= 0 && end > start, 'find dispatchProRender before dispose');
  const context={window,aerialComparison:null,device:{limits:{maxComputeWorkgroupsPerDimension:65535}},targetWidth:13,targetHeight:7};
  const dispatch=vm.runInNewContext('({'+source.slice(start,end)+'}).dispatchProRender',context);
  for(const [passId,cooperative,input,expected] of [
    ['atmosphere',true,'litColor',[4,6,1]],['atmosphere',false,'fxTemp',[2,1]],['atmosphereClouds',true,'litColor',[2,1]],
    ['atmosphereClouds',true,'fxScratch',[2,1]],
  ]){
    const calls=[],groups={atmosphere:'staged',atmosphereDirect:'direct',atmosphereGlass:'glass'};
    const encoder={beginComputePass:()=>({setPipeline:p=>calls.push(['pipeline',p]),setBindGroup:(i,g)=>calls.push(['bind',i,g]),
      dispatchWorkgroups:(...args)=>calls.push(['dispatch',...args]),end(){}})};
    dispatch(encoder,{cooperativeAtmosphere:cooperative,pipelines:{[passId]:'shader'},getDispatchPlan:()=>({passes:[passId],atmosphereInput:input})},
      'eye-scene',groups,{viewWidth:13,viewHeight:7,viewOffsetX:13});
    assert.deepEqual(calls.find(c=>c[0]==='dispatch').slice(1),expected);
    assert.deepEqual(calls.find(c=>c[0]==='bind'&&c[1]===1),['bind',1,input==='litColor'?'direct':input==='fxScratch'?'glass':'staged']);
  }
});
