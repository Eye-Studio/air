import test from 'node:test';
import assert from 'node:assert/strict';
import {createSeededPassAttribution} from '../tools/helpers/seeded-pass-attribution.mjs';
async function fixture(){
  const log=[],device={queue:{},async createComputePipelineAsync(d){log.push(d);return {};}};
  const observer=createSeededPassAttribution(),wrapped=observer.wrap(device),pipelines=[];
  for(const entryPoint of ['traceRasterCoveredMain','traceRasterFallbackMain'])pipelines.push(await wrapped.createComputePipelineAsync({compute:{entryPoint}}));
  const raw={beginRenderPass(d){log.push(['render',d]);return {};},finish(){return this===raw;},beginComputePass(d){
    log.push(['begin',d]);return{setPipeline:p=>log.push(['pipeline',p]),setBindGroup:(...args)=>log.push(['group',...args]),dispatchWorkgroups:(...args)=>log.push(['dispatch',...args]),end:()=>log.push(['end'])};
  }};
  return{log,observer,wrapped,device,pipelines,raw};
}
test('attribution preserves resources and splits the exact two dispatches with group replay',async()=>{
  const f=await fixture();assert.equal(f.wrapped.queue,f.device.queue);assert.equal(f.observer.wrap(f.device),f.wrapped);
  const encoder=f.observer.encoder(f.raw,label=>({timestampWrites:{label}}));assert.equal(encoder.finish(),true);encoder.beginRenderPass({label:'raster'});
  const pass=encoder.beginComputePass(),groups=[{},{},{}];groups.forEach((g,i)=>pass.setBindGroup(i,g));
  for(const p of f.pipelines){pass.setPipeline(p);pass.dispatchWorkgroups(64,40);}pass.end();
  assert.deepEqual(f.log.filter(x=>x[0]==='begin').map(x=>x[1].label),['seed-covered','seed-fallback']);
  assert.deepEqual(f.log.filter(x=>x[0]==='dispatch'),[['dispatch',64,40],['dispatch',64,40]]);
  assert.equal(f.log.filter(x=>x[0]==='group').length,6);assert.equal(f.log.filter(x=>x[0]==='end').length,2);
  assert.throws(()=>pass.dispatchWorkgroups(1));assert.throws(()=>encoder.beginComputePass());assert.throws(()=>f.observer.encoder(f.raw));
});
test('unobserved, reordered or incomplete dispatches refuse diagnostic acceptance',async()=>{
  for(const variant of ['unknown','reverse','missing']){
    const f=await fixture(),pass=f.observer.encoder(f.raw).beginComputePass();
    if(variant==='unknown'){assert.throws(()=>pass.setPipeline({}));continue;}
    if(variant==='reverse')for(let i=0;i<3;i++)pass.setBindGroup(i,{});
    pass.setPipeline(f.pipelines[variant==='reverse'?1:0]);
    assert.throws(()=>pass.dispatchWorkgroups(1));assert.throws(()=>pass.end());
  }
});
test('failed driver pipelines are never observed and dynamic offsets are refused',async()=>{
  const f=await fixture(),pass=f.observer.encoder(f.raw).beginComputePass();assert.throws(()=>pass.setBindGroup(0,{},[0]));
  const observer=createSeededPassAttribution(),device=observer.wrap({async createComputePipelineAsync(){throw Error('driver');}});
  await assert.rejects(device.createComputePipelineAsync({compute:{entryPoint:'traceRasterCoveredMain'}}),/driver/);
});
