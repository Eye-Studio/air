import test from 'node:test';
import assert from 'node:assert/strict';
import {createSkyCameraZeroRhiPair} from '../tools/helpers/sky-camera-zero-rhi-pair.mjs';

function fixture({mapFailure=false}={}){
  const saved=new Map(),compiled=[],passes=[],buffers=[];
  const helper=createSkyCameraZeroRhiPair({save:async(n,v)=>saved.set(n,v),restore:s=>s.replace('sunGlareBase','canonicalGlare')});
  const device={pushErrorScope(){},async popErrorScope(){return null;},
    createShaderModule:d=>({code:d.code,async getCompilationInfo(){return {messages:[]};}}),
    async createComputePipelineAsync(d){const p={d};compiled.push(p);return p;},
    createBuffer(d){const b={mapState:'unmapped',destroyed:0,async mapAsync(){this.mapState='pending';if(mapFailure)throw Error('map failed');this.mapState='mapped';},
      getMappedRange(){return new Uint8Array(d.size).buffer;},unmap(){this.mapState='unmapped';},destroy(){this.destroyed++;}};buffers.push(b);return b;},
    createCommandEncoder(){return {copyTextureToBuffer(){},finish(){return {};}};},queue:{submit(){}},
  };
  const encoder={beginComputePass(){const p={pipelines:[],ended:0};passes.push(p);return {
    setPipeline(v){p.pipelines.push(v);},setBindGroup(){},end(){p.ended++;},
  };}};
  const add=(entry,code='let sunGlareBase = 0.0;')=>{
    const module={};helper.module(module,{code});const pipeline={entry};
    helper.pipeline(pipeline,{layout:{entry},compute:{module,entryPoint:entry,constants:{SAMPLES:4}}});return pipeline;
  };
  return {helper,device,encoder,add,saved,compiled,passes,buffers};
}
test('all affected pipelines swap with exact layouts/entries/constants; unrelated pipelines remain untouched',async()=>{
  const f=fixture(),a=f.add('directMain'),b=f.add('specularMain'),other=f.add('unrelated','fn main() {}');
  assert.throws(()=>f.helper.selectFrameVariant('canonical'));await f.helper.prepare(f.device);assert.equal(f.compiled.length,2);
  assert.deepEqual(f.compiled.map(p=>p.d.compute.entryPoint),['directMain','specularMain']);
  for(const p of f.compiled){assert.deepEqual(p.d.compute.constants,{SAMPLES:4});assert.match(p.d.compute.module.code,/canonicalGlare/);}
  const encoder=f.helper.interceptEncoder(f.encoder);
  for(const role of ['canonical','candidate']){
    f.helper.selectFrameVariant(role);const p=encoder.beginComputePass({label:'transport'});
    for(const pipeline of [a,b,other])p.setPipeline(pipeline);p.end();
  }
  assert.deepEqual(f.passes[0].pipelines,[...f.compiled,other]);assert.deepEqual(f.passes[1].pipelines,[a,b,other]);
  assert.ok(f.passes.every(p=>p.ended===1));assert.throws(()=>f.add('late'),/after comparison/);
  assert.equal(f.saved.get('zero-camera-pipelines.json').length,2);
});
test('actual atmosphere target is pinned at pass end and readback cleanup covers mapping failure',async()=>{
  const previous={GPUBufferUsage:globalThis.GPUBufferUsage,GPUMapMode:globalThis.GPUMapMode};
  Object.assign(globalThis,{GPUBufferUsage:{MAP_READ:1,COPY_DST:2},GPUMapMode:{READ:1}});
  try{for(const mapFailure of [false,true]){
    const f=fixture({mapFailure});f.add('directMain');await f.helper.prepare(f.device);
    await assert.rejects(f.helper.capture('missing'));
    const texture={format:'rgba16float',width:512,height:320,createView(){return {};}};f.helper.texture(texture);
    const group={};f.helper.group(group,{entries:[{binding:5,resource:texture.createView()}]});
    const p=f.helper.interceptEncoder(f.encoder).beginComputePass({label:'pro-atmosphere'});p.setBindGroup(1,group);p.end();
    if(mapFailure)await assert.rejects(f.helper.capture('frame'),/map failed/);
    else{const r=await f.helper.capture('frame');assert.equal(r.zeroAdmission,true);assert.equal(f.saved.get('frame.hdr.bin').length,4096*320);}
    assert.equal(f.buffers.length,1);assert.equal(f.buffers[0].destroyed,1);assert.equal(f.buffers[0].mapState,'unmapped');
  }}finally{Object.assign(globalThis,previous);}
});
