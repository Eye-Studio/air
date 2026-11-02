import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const deferred = () => { let resolve, reject; const promise = new Promise((a,b) => { resolve=a; reject=b; }); return {promise,resolve,reject}; };
function fixture({ failSubmit=false, syncMapFailure=false, includeColor=false }={}) {
  const window = {}, buffers=[], copies=[], gates=Array.from({length:includeColor?3:2},()=>deferred());
  vm.runInNewContext(read('../engine/render/primary-hit-stats.js'), {window,ArrayBuffer,DataView});
  vm.runInNewContext(read('../rhi/webgpu-primary-readback.js'), {window,GPUBufferUsage:{COPY_DST:1,MAP_READ:2},GPUMapMode:{READ:1}});
  const width=17,height=2,layout=window.EnginePrimaryHitStats.getLayout(width,height,{includeColor});
  const hit0={bytes:new Uint8Array(layout.hit0.byteLength)},hit2={bytes:new Uint8Array(layout.hit2.byteLength)};
  const d0=new DataView(hit0.bytes.buffer),d2=new DataView(hit2.bytes.buffer);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++)d0.setFloat32(y*layout.hit0.bytesPerRow+x*16+12,-1,true);
  d0.setFloat32(12,42,true); d2.setUint16(4,0x4400,true);
  let submissions=0;
  const device={
    createBuffer({size}){const i=buffers.length;const b={bytes:new Uint8Array(size),mapState:'unmapped',destroyed:0,
      mapAsync(){if(syncMapFailure&&i===0)throw Error('sync map failure');this.mapState='pending';
        return gates[i].promise.then(()=>{this.mapState='mapped';},e=>{this.mapState='unmapped';throw e;});},
      getMappedRange(){assert.equal(this.mapState,'mapped');return this.bytes.buffer;},
      unmap(){assert.equal(this.mapState,'mapped');this.mapState='unmapped';},
      destroy(){assert.notEqual(this.mapState,'pending','pending sibling destroyed');this.destroyed++;}};
      buffers.push(b);return b;},
    createCommandEncoder(){return{copyTextureToBuffer(src,dst,extent){copies.push({src,dst,extent});},finish(){return copies;}};},
    queue:{submit(){submissions++;if(failSubmit)throw Error('submit failed');for(const {src,dst}of copies)dst.buffer.bytes.set(src.texture.bytes);}},
  };
  const hit1=includeColor?{bytes:new Uint8Array(layout.hit1.byteLength)}:null;
  if(hit1){d2.setUint16(4,0x3c00,true);new DataView(hit1.bytes.buffer).setUint16(0,0x3800,true);}
  const source={hit0,hit2,...(hit1?{hit1}:{}),width,height,generation:3};
  let frame={serial:8,width,height,generation:3},closed=false;
  const owner=window.EngineWebGPUPrimaryReadback.create({device,targets:{getPrimaryReadbackTextures:()=>source},
    getFrame:()=>frame,isClosed:()=>closed});
  return {owner,buffers,copies,gates,source,device,read:window.EngineWebGPUPrimaryReadback.read,
    get submissions(){return submissions;},setFrame(value){frame=value;},stop(){closed=true;}};
}

test('one-shot copy uses padded rows, shares admission and returns actual decoded pixels',async()=>{
  const f=fixture(),a=f.owner.request();assert.equal(f.owner.request(),a);
  await Promise.resolve();f.gates.forEach(g=>g.resolve());const r=await a;
  assert.equal(r.serial,8);assert.equal(r.stats.pixels,34);assert.equal(r.stats.primaryGlass,1);assert.equal(r.stats.miss,33);
  assert.equal(f.submissions,1);assert.deepEqual(Array.from(f.copies[0].extent),[17,2]);
  assert.equal(f.copies[0].dst.bytesPerRow,512);assert.equal(f.copies[1].dst.bytesPerRow,256);
  assert.ok(f.buffers.every(b=>b.destroyed===1));
});

test('optional material copy is padded, mapped and retired with both geometry buffers',async()=>{
  const f=fixture({includeColor:true}),job=f.owner.request();
  await Promise.resolve();f.gates.forEach(g=>g.resolve());const result=await job;
  assert.equal(f.copies.length,3);assert.equal(f.copies[2].src.texture,f.source.hit1);
  assert.equal(f.copies[2].dst.bytesPerRow,256);assert.equal(result.stats.body,1);
  assert.ok(result.stats.bodyDetail);assert.equal(f.submissions,1);
  assert.ok(f.buffers.every(b=>b.destroyed===1));
});

test('material mapping failure waits for both pending geometry siblings',async()=>{
  const f=fixture({includeColor:true}),job=f.owner.request();const failed=assert.rejects(job,/color map failure/);
  await Promise.resolve();f.gates[2].reject(Error('color map failure'));
  await Promise.resolve();await Promise.resolve();assert.ok(f.buffers.every(b=>b.destroyed===0));
  f.gates[0].resolve();f.gates[1].resolve();await failed;
  assert.ok(f.buffers.every(b=>b.destroyed===1));
});

for(const syncMapFailure of [false,true])test(`failed mapping waits for sibling retirement (sync=${syncMapFailure})`,async()=>{
  const f=fixture({syncMapFailure}),job=f.owner.request();const failure=assert.rejects(job,/map failure/);
  await Promise.resolve();if(!syncMapFailure)f.gates[0].reject(Error('map failure'));
  await Promise.resolve();await Promise.resolve();assert.ok(f.buffers.every(b=>b.destroyed===0));
  f.gates[1].resolve();await failure;assert.ok(f.buffers.every(b=>b.destroyed===1));
});

test('close prevents late publication and drains both mapping jobs before resolving',async()=>{
  const f=fixture(),job=f.owner.request();const failed=assert.rejects(job,/owner closed/);
  let retired=false;const close=f.owner.close().then(()=>{retired=true;});
  await Promise.resolve();assert.equal(retired,false);
  await assert.rejects(f.owner.request(),/owner closed/);
  f.gates.forEach(g=>g.resolve());await failed;await close;
  assert.equal(retired,true);assert.ok(f.buffers.every(b=>b.destroyed===1));
});

test('missing/stale frame and closed owner never allocate GPU buffers',async()=>{
  const f=fixture();f.setFrame(null);await assert.rejects(f.owner.request(),/No submitted/);
  f.setFrame({width:17,height:2,generation:2});await assert.rejects(f.owner.request(),/generation/);
  f.stop();await assert.rejects(f.owner.request(),/owner closed/);assert.equal(f.buffers.length,0);
});

test('submission failure destroys allocated buffers without starting map jobs',async()=>{
  const f=fixture({failSubmit:true});await assert.rejects(f.owner.request(),/submit failed/);
  assert.ok(f.buffers.every(b=>b.destroyed===1&&b.mapState==='unmapped'));
});

test('host diagnostic requires loopback plus explicit profiling and probe flags',()=>{
  const app=read('../env/browser/app.js');const declaration=app.match(/const primaryHitDiagnostics =[\s\S]*?;/)[0];
  for(const hostname of ['localhost','127.0.0.1','[::1]','airengine.tech','192.168.2.80'])for(const profiling of [false,true])for(const probe of ['','1']){
    const context={framePerfEnabled:profiling,URLSearchParams,location:{hostname,search:'?primaryHitProbe='+probe}};
    vm.runInNewContext(declaration+';this.enabled=primaryHitDiagnostics;',context);
    assert.equal(context.enabled,profiling&&probe==='1'&&['localhost','127.0.0.1','[::1]'].includes(hostname));
  }
  const options=app.match(/rhiCreationPromise = window\.createRHI\(canvas, \{([\s\S]*?)\n\s*maxSpheres:/);
  assert.ok(options,'RHI options precede maxSpheres');
  assert.match(options[1],/\n\s*primaryHitDiagnostics,\s/);
  const rhi=read('../rhi/webgpu.js');
  assert.match(rhi,/primaryReadback: primaryHitDiagnostics/);
  assert.match(rhi,/const primaryStopped = primaryReadback\?\.close\(\)/);
  assert.match(rhi,/upscaleStopped, primaryStopped/);
});
