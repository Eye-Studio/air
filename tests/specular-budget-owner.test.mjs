import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {createSpecularBudgetOwner} from '../rhi/specular-budget-owner.mjs';
const {manifest,ray}=await loadRayTransport('specular');
const graph=manifest.buildSpecularTransportWGSL(ray,{primaryWater:false,maxSpheres:32});
const stageNames=['prepare','expand','lighting','solar-lighting','compose'];
async function fixture(){
  const buffers=[],textures=[],commands=[],writes=[],statuses=[],fences=[],copies=[],listeners=new Map();let compilations=0;
  let fenceFactory=()=>Promise.resolve();
  const device={
    createBindGroupLayout:d=>d,createPipelineLayout:d=>d,createBindGroup:d=>d,
    createShaderModule:d=>({...d,getCompilationInfo:async()=>({messages:[]})}),
    createComputePipelineAsync:async d=>{compilations++;return d;},pushErrorScope(){},popErrorScope:async()=>null,
    addEventListener(name,fn){listeners.set(name,fn);},removeEventListener(name){listeners.delete(name);},
    createBuffer:d=>{
      const ranges=[];
      const b={...d,bytes:new Uint8Array(d.size),destroyed:0,mapped:false,mapCalls:0,rangeCalls:0,unmapCalls:0,
        async mapAsync(){assert.equal(this.destroyed,0);assert.equal(this.mapped,false);this.mapped=true;this.mapCalls++;},
        getMappedRange(offset=0,size=this.size-offset){
          assert.equal(this.mapped,true,'buffer must be mapped');
          if(ranges.some(([start,end])=>offset<end&&offset+size>start))throw Error('Overlapping getMappedRange');
          ranges.push([offset,offset+size]);this.rangeCalls++;
          return this.bytes.buffer.slice(offset,offset+size);
        },
        unmap(){this.mapped=false;ranges.length=0;this.unmapCalls++;},
        destroy(){this.destroyed++;},
      };buffers.push(b);return b;
    },
    createTexture:d=>{const t={...d,destroyed:0,destroy(){this.destroyed++;},createView(){return{texture:this};}};textures.push(t);return t;},
    queue:{writeBuffer(buffer,offset,data){
      const bytes=ArrayBuffer.isView(data)?new Uint8Array(data.buffer,data.byteOffset,data.byteLength):new Uint8Array(data);
      buffer.bytes.set(bytes,offset);writes.push({buffer,offset,bytes:Uint8Array.from(bytes)});
    },
      onSubmittedWorkDone(){const p=fenceFactory();fences.push(p);return p;}},
  };
  const stages=stageNames.map(id=>({id})),sources=new WeakMap(),pipelines={};
  for(const id of stageNames){const p={label:'original-'+id,getBindGroupLayout:n=>({id,n})};pipelines[id]=p;
    sources.set(p,{code:graph.files['specular-'+id+'.wgsl'],entryPoint:'specularMain'});}
  const encoder={
    copyTextureToTexture(source,target,size){commands.push(['copy-texture',source,target,size]);},
    copyTextureToBuffer(source,target,size){copies.push({source,target,size});},
    beginComputePass(d){commands.push(['begin',d.label]);return{
    setPipeline(p){commands.push(['pipeline',p.label]);},setBindGroup(n,g){commands.push(['group',n,g]);},
    dispatchWorkgroups(...args){commands.push(['dispatch',...args]);},end(){commands.push(['end']);}};}};
  const context={options:{recordStride:384,stages},pipelines,owner:{encode(e,ps,scene,effects,w,h,slot,extra={}){
    const pass=e.beginComputePass({label:'transport'});
    for(const {id} of stages){pass.setPipeline(ps[id]);pass.setBindGroup(0,scene);pass.setBindGroup(1,effects);pass.setBindGroup(2,{});pass.dispatchWorkgroups(Math.ceil(w/8),Math.ceil(h/8));}
    const tile={x:0,y:0,width:w,height:h,dynamicOffset:0,workgroupsX:Math.ceil(w/8),workgroupsY:Math.ceil(h/8)};
    extra.afterTile?.(pass,{scratch:{},tile,plan:{tiles:[tile]},slot,label:'specular',indirect:false});pass.end();
  }}};
  const owner=await createSpecularBudgetOwner({device,context,sources,manifest:graph.manifest,onStatus:s=>statuses.push(s)});
  const canonical=(w=17,h=9)=>({targetWidth:w,targetHeight:h,fxTempView:{},gbufHit0View:{},gbufHit1View:{},gbufHit2View:{}});
  const encode=(w=17,h=9,slot=0)=>owner.encode(encoder,[encoder,pipelines,{}, {},w,h,slot,{}],canonical(w,h));
  return{owner,device,context,pipelines,encoder,canonical,encode,buffers,textures,commands,writes,statuses,copies,
    setFence(fn){fenceFactory=fn;},emitError(message){listeners.get('uncapturederror')?.({error:{message}});},
    get compilations(){return compilations;},get listenerCount(){return listeners.size;},
    recreate:()=>createSpecularBudgetOwner({device,context,sources,manifest:graph.manifest,onStatus:s=>statuses.push(s)})};
}
test('full mode uses ORIGINAL pipelines without allocating budget maps or uniforms per frame',async()=>{
  const f=await fixture(),before=f.buffers.length;f.encode();
  assert.equal(f.textures.length,0);assert.equal(f.buffers.length,before);
  assert.equal(f.commands.filter(c=>c[0]==='dispatch').length,5);
  assert.ok(f.commands.filter(c=>c[0]==='pipeline').every(c=>c[1].startsWith('original-')));
  assert.equal(f.commands.some(c=>c[0]==='group'&&c[1]===3),false);await f.owner.dispose();
});
test('budget executes classify -> sparse transport/export -> admit/reconstruct -> repair transport inside caller encoder',async()=>{
  const f=await fixture();f.owner.setMode('budget');f.encode();
  const labels=f.commands.filter(c=>c[0]==='begin').map(c=>c[1]);
  assert.deepEqual(labels,['specular-budget-classify','transport','specular-budget-admit','specular-budget-reconstruct','transport']);
  assert.equal(f.commands.filter(c=>c[0]==='group'&&c[1]===3).length,2);
  const counts=[f.buffers.length,f.textures.length];f.encode();
  assert.deepEqual([f.buffers.length,f.textures.length],counts,'stable view reuses allocation');
  const epochs=f.writes.filter(w=>w.bytes.length===64).map(w=>new DataView(w.bytes.buffer).getUint32(48,true));
  assert.deepEqual(epochs,[1,2]);await f.owner.dispose();
});
test('source-bank changes and unsupported views fall back to current ORIGINAL source, never stale variants',async()=>{
  const f=await fixture();f.owner.setMode('budget');f.pipelines.expand={label:'new-original',getBindGroupLayout:()=>({})};f.encode();
  assert.equal(f.textures.length,0);assert.ok(f.statuses.at(-1).fallback);
  assert.equal(f.commands.some(c=>c[0]==='pipeline'&&c[1]==='new-original'),true);
  f.commands.length=0;f.encode(17,9,1);assert.equal(f.textures.length,0);assert.ok(f.statuses.at(-1).fallback);await f.owner.dispose();
});
test('resize retirement is captured after submission and never destroys newer view resources',async()=>{
  const f=await fixture();f.owner.setMode('budget');f.encode();const old=[...f.textures];f.encode(33,9);
  let release;f.setFence(()=>new Promise(resolve=>{release=resolve;}));const pending=f.owner.afterSubmit();
  assert.ok(old.every(t=>t.destroyed===0));const newer=f.textures.filter(t=>!old.includes(t));
  release();await pending;assert.ok(old.every(t=>t.destroyed===1));assert.ok(newer.every(t=>t.destroyed===0));
  f.setFence(()=>Promise.resolve());const a=f.owner.dispose(),b=f.owner.dispose();assert.equal(a,b);await a;
  assert.ok(newer.every(t=>t.destroyed===1));assert.throws(()=>f.encode(),/disposed/);
});
test('GPU failure latches full-reference fallback and cannot be toggled back on',async()=>{
  const f=await fixture();f.owner.setMode('budget');f.emitError('validation test');
  assert.equal(f.owner.getStatus().ready,false);assert.equal(f.owner.setMode('budget'),false);
  f.encode();assert.equal(f.textures.length,0);assert.ok(f.statuses.at(-1).fallback);
  assert.ok(f.commands.filter(c=>c[0]==='pipeline').every(c=>c[1].startsWith('original-')));
  await f.owner.dispose();assert.equal(f.listenerCount,0);
});
test('same-device variants reuse only matching original identity/code/layout, not a different bank',async()=>{
  const f=await fixture(),before=f.compilations;await f.owner.dispose();
  const owner=await f.recreate();assert.equal(f.compilations-before,5,'only five small auxiliary pipelines re-created');
  assert.equal(f.statuses.filter(s=>s.cached===true).length,5);
  assert.equal(owner.getStatus().sources.length,5);
  assert.ok(owner.getStatus().sources.every(s=>s.originalSHA256.length===64&&s.budgetSHA256.length===64));
  await owner.dispose();
});

test('budget comparison maps every readback once and reuses repair words without overlapping getMappedRange',async()=>{
  const f=await fixture();
  try{
    const probe=f.device.createBuffer({size:16,usage:1});
    await probe.mapAsync(1);probe.getMappedRange();
    assert.throws(()=>probe.getMappedRange(),/Overlapping getMappedRange/,'mock must reject a second overlapping range');
    probe.unmap();probe.destroy();

    f.owner.requestCompare('budget');f.encode(3,3);
    assert.equal(f.copies.length,6,'reference, candidate, repair, eligibility, admission and completion');
    const epoch=f.writes.find(w=>w.bytes.length===64);
    const nonce=new DataView(epoch.bytes.buffer).getUint32(48,true);
    assert.ok(nonce>0);
    // Synthetic host readbacks only: identical finite HDR, all eligible/reused,
    // and current admission/completion. Leave row padding poisoned deliberately.
    for(const {source,target,size:[width,height]} of f.copies){
      const label=source.texture.label,view=new DataView(target.buffer.bytes.buffer);
      const color=label==='budget-reference'||label==='budget-candidate';
      const current=label==='budget-admission'||label==='budget-completion';
      assert.ok(color||current||label==='budget-repair'||label==='budget-eligibility-snapshot',label);
      for(let y=0;y<height;y++)for(let x=0;x<width;x++){
        if(color)for(let k=0;k<4;k++)view.setUint16(y*target.bytesPerRow+x*8+k*2,0x3c00,true);
        else view.setUint32(y*target.bytesPerRow+x*4,current?nonce:0,true);
      }
    }
    await f.owner.afterSubmit();
    const result=f.statuses.findLast(s=>s.comparison===true);
    assert.ok(result,JSON.stringify(f.statuses.at(-1)));
    assert.equal(result.pass,true);assert.equal(result.kind,'budget');
    assert.equal(result.invalid,0);assert.equal(result.colorDiff,0);assert.equal(result.alphaDiff,0);
    assert.equal(result.repairPixels,0);assert.equal(result.eligiblePixels,9);
    assert.equal(result.reusedFollowers,5);assert.equal(result.admittedCells,4);assert.equal(result.completedCoarse,4);
    assert.equal(f.owner.getStatus().ready,true);
    for(const {target:{buffer}} of f.copies){
      assert.equal(buffer.mapCalls,1);assert.equal(buffer.rangeCalls,1);
      assert.equal(buffer.unmapCalls,1);assert.equal(buffer.mapped,false);assert.equal(buffer.destroyed,1);
    }
  }finally{await f.owner.dispose();}
});
