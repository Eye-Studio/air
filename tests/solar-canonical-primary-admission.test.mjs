import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('../rhi/webgpu-frame-targets.js',import.meta.url),'utf8');
const start=source.indexOf('      dispatchProRender('),end=source.indexOf('      dispose: destroyFrameTextures',start);
const method=source.slice(start,end).trim().replace(/,$/,'');
function fixture(order=['trace','atmosphere']){
 const calls=[],owner={tracksSceneContent:true},trace={};
 const encoder={beginComputePass(){return{setPipeline:p=>calls.push(p),setBindGroup(){},dispatchWorkgroups(){},end(){}};}};
 const pro={pipelines:{trace},getDispatchOrder:()=>order,ownsAtmosphereSolarHistory:o=>o===owner};
 const window={EngineAtmosphereSolarHistory:{encode:()=>calls.push('history')}};
 const make=new Function('window',`let generation=1,currentViewSlot=0;const targetWidth=8,targetHeight=6,aerialComparison=null,state={};
   return {api:{${method}},resize:()=>generation++,slot:()=>currentViewSlot++};`);
 const host=make(window);
 return{calls,owner,encoder,pro,host,draw(options={}){
  host.api.dispatchProRender(encoder,pro,{}, {trace:{}}, {atmosphereSolarHistory:{owner},...options});
 }};
}

test('actual framegraph admits tracked history only after canonical trace in the same dispatch',()=>{
 const f=fixture();f.draw();assert.deepEqual(f.calls,[f.pro.pipelines.trace,'history']);
 for(const order of [['atmosphere'],['atmosphere','trace']])
  assert.throws(()=>fixture(order).draw(),/canonical primary producer/);
 const prior=fixture();prior.draw();prior.pro.getDispatchOrder=()=>['atmosphere'];
 assert.throws(()=>prior.draw(),/canonical primary producer/);
});

test('custom primary, changed target/view and replaced trace pipeline refuse tracked reuse',()=>{
 assert.throws(()=>fixture().draw({encodePrimarySurfaces(){}}),/canonical primary producer/);
 assert.throws(()=>fixture().draw({afterPrimaryTrace(){}}),/canonical primary producer/);
 for(const mutate of [f=>f.host.resize(),f=>f.host.slot(),f=>f.pro.pipelines.trace={}]){
  const f=fixture(['trace','control','atmosphere']),begin=f.encoder.beginComputePass;
  f.pro.pipelines.control={};f.encoder.beginComputePass=descriptor=>{
   const pass=begin();if(descriptor.label==='pro-control')pass.end=()=>mutate(f);return pass;
  };
  assert.throws(()=>f.draw(),/canonical primary producer/);
 }
});

test('failed trace never reaches history; legacy untracked fixture contract is unchanged',()=>{
 const f=fixture();f.encoder.beginComputePass=()=>{throw Error('trace encoding failed');};
 assert.throws(()=>f.draw(),/trace encoding failed/);assert.equal(f.calls.includes('history'),false);
 const legacy=fixture(['atmosphere']);legacy.owner.tracksSceneContent=false;legacy.draw();
 assert.deepEqual(legacy.calls,['history']);
});
