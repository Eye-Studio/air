import test from 'node:test';
import assert from 'node:assert/strict';
import {createSolarSkyPairOwner} from '../rhi/solar-sky-comparison.mjs';
import {attachSolarSkyComparisonQA} from '../env/browser/solar-sky-comparison-qa.mjs';

test('pair replays identical Specular transport into private HDR targets with one changed leaf',()=>{
  const groups=[],calls=[];let disposed=0,created=0;
  const pipeline=()=>({getBindGroupLayout:i=>({i})}),baseline={specularPrepare:pipeline(),specularSolarLighting:pipeline(),specularCompose:pipeline()};
  const candidate={...baseline,specularSolarLighting:pipeline()};
  const transport={beginFrame(){calls.push('begin');},encode(...args){calls.push(args);},dispose(){disposed++;}};
  const owner=createSolarSkyPairOwner({device:{createBindGroup:d=>{groups.push(d);return d;}}});
  const views=Object.fromEntries(['gbufHit0View','gbufHit1View','gbufHit2View','gbufHit3View','litColorView','fxScratchView','fxTempView'].map(k=>[k,{}]));
  const args={encoder:{},runtime:{baseline,candidate,createTransport:(w,h)=>{created++;assert.equal(w,20);assert.equal(h,10);return transport;}},
    views,sceneBindGroup:{},targetWidth:20,targetHeight:10,viewWidth:8,viewHeight:10,baselineView:{},candidateView:{}};
  owner.encode(args);assert.equal(created,1);assert.equal(calls[0],'begin');assert.equal(calls.length,3);
  for(let i=0;i<2;i++){
    assert.deepEqual(groups[i].entries.map(e=>e.binding),[0,1,2,3,4,8,9]);
    assert.equal(groups[i].entries[4].resource,views.litColorView);assert.equal(groups[i].entries[5].resource,views.fxScratchView);
    assert.equal(groups[i].entries[6].resource,i===0?args.baselineView:args.candidateView);
    assert.notEqual(groups[i].entries[6].resource,views.fxTempView);
    assert.equal(calls[i+1][0],args.encoder);assert.equal(calls[i+1][2],args.sceneBindGroup);
    assert.equal(calls[i+1][6],0);
  }
  assert.equal(calls[1][1],baseline);assert.equal(calls[2][1],candidate);
  assert.throws(()=>owner.encode(args),/single-use/);owner.dispose();owner.dispose();assert.equal(disposed,1);
});
test('pair rejects a second changed leaf or absent candidate before scratch allocation',()=>{
  let created=0;const leaf={},baseline={specularSolarLighting:leaf,specularCompose:{}};
  for(const candidate of [baseline,{...baseline,specularSolarLighting:{},specularCompose:{}}]){
    const owner=createSolarSkyPairOwner({device:{}});
    assert.throws(()=>owner.encode({runtime:{baseline,candidate,createTransport(){created++;}},views:{litColorView:{},fxScratchView:{}}}));
    owner.dispose();
  }
  assert.equal(created,0);
});
test('explicit witness observes both arms and owns its retirement; default has no observer',async()=>{
  const observed=[],calls=[];let retired=0,transportRetired=0;
  const witness={observer(...args){observed.push(args);},async read(){return {exactBytes:true};},dispose(){retired++;}};
  const pipeline={getBindGroupLayout:()=>({})},baseline={specularSolarLighting:pipeline};
  const sources={baseline:'canonical source',candidate:'candidate source'};
  const runtime={baseline,candidate:{specularSolarLighting:{...pipeline}},sources,createTransport(w,h,options){
    assert.deepEqual(options,{diagnosticCopySource:true});return {beginFrame(){},encode(...args){calls.push(args);args[7].afterStage({stageId:'specularLighting'});},dispose(){transportRetired++;}};
  }};
  const owner=createSolarSkyPairOwner({device:{createBindGroup:x=>x},witness});
  await assert.rejects(owner.readWitness(),/unavailable/);
  const encoder={},views={litColorView:{},fxScratchView:{}};
  owner.encode({encoder,runtime,views,targetWidth:8,targetHeight:8,viewWidth:8,viewHeight:8});
  assert.deepEqual(observed.map(a=>a[0]),['baseline','candidate']);
  assert.ok(observed.every(a=>a[1]===encoder&&a[2].stageId==='specularLighting'));
  assert.equal(calls.length,2);assert.deepEqual(await owner.readWitness(),{exactBytes:true,sources});
  owner.dispose();owner.dispose();assert.equal(retired,1);assert.equal(transportRetired,1);
  await assert.rejects(owner.readWitness(),/unavailable/);
  for(const invalid of [{},{observer(){},read(){}}])assert.throws(()=>createSolarSkyPairOwner({device:{},witness:invalid}),/witness owner/);
});
test('Solar comparison UI is strictly explicit loopback; no preparation on attach and abort removes it',async()=>{
  const signal=new AbortController().signal;
  for(const hostname of ['airengine.tech','192.168.2.80','localhost.evil','localhost'])for(const search of ['', '?solarSkyCompare=1','?framePerf=1']){
    assert.equal(attachSolarSkyComparisonQA({signal,location:{hostname,search},document:{createElement(){assert.fail();}}}),null);
  }
  const abort=new AbortController(),nodes=[];let prepares=0,captures=0;
  const doc={body:{append:n=>nodes.push(n)},createElement:()=>({style:{},children:[],listeners:{},append(...n){this.children.push(...n);},
    addEventListener(k,fn){this.listeners[k]=fn;},remove(){nodes.splice(nodes.indexOf(this),1);}})};
  attachSolarSkyComparisonQA({signal:abort.signal,document:doc,location:{hostname:'localhost',search:'?framePerf=1&solarSkyCompare=1'},
    rhi:{async prepareSolarSkyComparison(){prepares++;},async requestSolarSkyComparison(){captures++;return {sameFrame:true};}}});
  assert.equal(prepares,0);const [,prepare,capture,status]=nodes[0].children;assert.equal(capture.disabled,true);
  await prepare.listeners.click();await capture.listeners.click();assert.equal(prepares,1);assert.equal(captures,1);assert.match(status.textContent,/sameFrame/);
  abort.abort();assert.equal(nodes.length,0);
});
test('private QA selects and labels the exact requested comparison variant',async()=>{
  for(const variant of ['scoped-sky','parent-grazing','outward-components']){
    const abort=new AbortController(),nodes=[],prepared=[];
    const doc={body:{append:n=>nodes.push(n)},createElement:()=>({style:{},children:[],listeners:{},append(...n){this.children.push(...n);},
      addEventListener(k,fn){this.listeners[k]=fn;},remove(){}})};
    attachSolarSkyComparisonQA({signal:abort.signal,document:doc,location:{hostname:'localhost',search:'?framePerf=1&solarSkyCompare=1&solarSkyVariant='+variant},
      rhi:{async prepareSolarSkyComparison(options){prepared.push(options);}}});
    const [,prepare,,status]=nodes[0].children;
    assert.match(status.textContent,new RegExp(variant));assert.equal(prepared.length,0);
    await prepare.listeners.click();assert.deepEqual(prepared,[{retry:false,variant}]);
    assert.match(status.textContent,new RegExp('Ready \\['+variant+'\\]'));
    abort.abort();
  }
  assert.throws(()=>attachSolarSkyComparisonQA({signal:new AbortController().signal,
    location:{hostname:'localhost',search:'?framePerf=1&solarSkyCompare=1&solarSkyVariant=typo'},document:{createElement(){assert.fail();}}}),/Unknown Solar/);
});
