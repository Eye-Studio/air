import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join,isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
import vm from 'node:vm';
import {PNG} from 'pngjs';
import {createForestGround} from '../engine/game/forest-ground.mjs';
import {createForestGrassInstances} from '../engine/render/forest-grass-instances.mjs';
import {createForestGrassPass} from '../rhi/forest-grass-pass.mjs';
import {createForestGrassWGSL} from '../shaders/webgpu/forest-grass.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';

const W=128,H=128,identity=new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
const projection=new Float32Array([.25,0,0,0,0,2,0,0,0,0,.015,0,0,2.1,0,1]);
const sha=b=>createHash('sha256').update(b).digest('hex');
export async function run([dawn,output]){
 assert.ok(isAbsolute(dawn)&&isAbsolute(output));await mkdir(output);
 const pins={},save=async(name,value)=>{
  const b=typeof value==='string'?Buffer.from(value):Buffer.from(value.buffer??value,value.byteOffset??0,value.byteLength??value.length);
  await writeFile(join(output,name),b,{flag:'wx'});pins[name]={bytes:b.length,sha256:sha(b)};
 };
 const context=vm.createContext({window:{}});
 for(const path of ['engine/world.js','engine/terrain/runtime-patch.js']){
  const source=await readFile(new URL('../'+path,import.meta.url),'utf8');vm.runInContext(source,context);await save('source-'+path.replaceAll('/','__'),source);
 }
 for(const path of ['tools/forest-grass-gpu.mjs','engine/game/forest-ground.mjs','engine/render/forest-grass-instances.mjs',
  'rhi/forest-grass-pass.mjs','shaders/webgpu/forest-grass.mjs','shaders/webgpu/rigid-pro-surface.mjs','shaders/webgpu/rigid-surface.mjs',
  'shaders/webgpu/static-sun-shadow.mjs'])await save('source-'+path.replaceAll('/','__'),await readFile(new URL('../'+path,import.meta.url)));
 await save('executed.wgsl',createForestGrassWGSL());
 const ground=createForestGround({apis:context.window,body:{center:{x:0,y:0,z:0},radius:6371000},anchor:{lat:90,lon:0,height:0},
  frame:{origin:{x:0,y:6371000,z:0},east:{x:1,y:0,z:0},up:{x:0,y:1,z:0},north:{x:0,y:0,z:-1}},tuftCount:0});
 const cover=createForestGrassInstances({patch:ground.patch,enabled:true}),camera=[4,1.3,-4],cold=[];
 let selection;
 for(let i=0;i<48;i++){
  const start=performance.now();cover.beginFrame();selection=cover.select({cameraLocal:camera,forwardLocal:[0,0,1],fovRadians:Math.PI/2});
  cold.push({ms:performance.now()-start,built:selection.builtTiles,instances:selection.instances,draws:selection.tiles.length});
 }
 assert.ok(selection.instances>1000);assert.equal(selection.builtTiles,0);
 await save('selection.json',JSON.stringify({...selection,tiles:selection.tiles.map(t=>({key:t.tile.key,origin:t.tile.origin,count:t.count,bytes:t.tile.data.byteLength}))}));
 for(const {tile}of selection.tiles)await save('tile-'+tile.key.replace(':','_')+'.bin',tile.data);
 await save('cold-cpu.json',JSON.stringify(cold));
 const api=await import(pathToFileURL(dawn).href);Object.assign(globalThis,api.globals);
 const report=await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
  const adapter=await gpu.requestAdapter({forceFallbackAdapter:false});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
  const timestamp=adapter.features.has('timestamp-query'),device=await adapter.requestDevice({requiredFeatures:timestamp?['timestamp-query']:[]});
  const owned=[],errors=[],records=[];let grass,closing=false,pending=null,failure,scopeOpen=false;
  const onError=e=>errors.push(String(e.error.message));device.addEventListener('uncapturederror',onError);
  const lost=device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(info.message);});
  const timer=setTimeout(()=>{errors.push('Grass GPU deadline');closing=true;device.destroy();},60000);
  const own=x=>(owned.push(x),x);
  const texture=(format,usage=0,size=[W,H])=>own(device.createTexture({size,format,
   usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_SRC|GPUTextureUsage.RENDER_ATTACHMENT|usage}));
  const capture=(encoder,t,bpp)=>{
   const row=Math.ceil(W*bpp/256)*256,b=own(device.createBuffer({size:row*H,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ}));
   encoder.copyTextureToBuffer({texture:t},{buffer:b,bytesPerRow:row},[W,H]);return{b,row,bpp};
  };
  const readback=async({b,row,bpp})=>{
   await b.mapAsync(GPUMapMode.READ);const padded=Buffer.from(b.getMappedRange().slice(0));b.unmap();
   return Buffer.concat(Array.from({length:H},(_,y)=>padded.subarray(y*row,y*row+W*bpp)));
  };
  const packet=(x=4)=>{
   const p=new Float32Array(104);for(const at of [16,32,80])p.set(identity,at);p.set(projection);p.set(projection,64);
   p.set([-x,-camera[1],-camera[2],1],28);p.set([-4,-camera[1],-camera[2],1],92);
   p.set([.4,.8,-.4,.9],52);p.set([1,.98,.94,0],56);p.set([.04,.05,.06,0],60);p.set([W,H,1,0],96);return p;
  };
  try{
   device.pushErrorScope('validation');scopeOpen=true;
   grass=createForestGrassPass(device,{enabled:true});const start=performance.now();await grass.prepare();
   const compileMs=performance.now()-start;
   const color=texture('rgba16float'),hit=texture('rgba32float'),material=texture('rgba16float'),depth=texture('depth32float');
   const sceneHit=texture('rgba32float',GPUTextureUsage.COPY_DST),map=texture('rgba8unorm',GPUTextureUsage.COPY_DST,[1,1]);
   const scene=new Float32Array(W*H*4);for(let i=0;i<W*H;i++)scene[i*4+3]=-1;
   device.queue.writeTexture({texture:sceneHit},scene,{bytesPerRow:W*16},[W,H]);
   device.queue.writeTexture({texture:map},new Uint8Array([125,91,43,255]),{bytesPerRow:4},[1,1]);
   const blackShadow=texture('depth32float',0,[1,1]),shadowPacket=new Float32Array(36);
   shadowPacket.set(identity);shadowPacket[0]=.125;shadowPacket[5]=.125;shadowPacket[10]=.025;shadowPacket.set(identity,16);shadowPacket[32]=1;
   const sampler=device.createSampler({minFilter:'linear',magFilter:'linear'});
   const query=timestamp?own(device.createQuerySet({type:'timestamp',count:2})):null;
   const resolve=timestamp?own(device.createBuffer({size:256,usage:GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC})):null;
   const timing=timestamp?own(device.createBuffer({size:16,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ})):null;
   const cases=[{name:'base'},{name:'shadow',shadow:true},{name:'move',move:true},{name:'disabled',disabled:true},
    {name:'omitted',omit:true},...Array.from({length:16},(_,i)=>({name:'warm-'+i,shadow:!!(i%2),timed:true}))];
   const saved={};
   for(const c of cases){
    grass.setEnabled(!c.disabled);grass.beginFrame();let drew=false;
    const raw=device.createCommandEncoder(),encoder=new Proxy(raw,{get(target,key){
     if(key==='beginRenderPass')return d=>{if(d.label==='forest-grass'&&query){drew=true;d={...d,timestampWrites:{querySet:query,beginningOfPassWriteIndex:0,endOfPassWriteIndex:1}};}return target.beginRenderPass(d);};
     const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
    }});pending=encoder;
    encoder.beginRenderPass({colorAttachments:[{view:color.createView(),loadOp:'clear',storeOp:'store',clearValue:[0,0,0,-1]},
     {view:hit.createView(),loadOp:'clear',storeOp:'store',clearValue:[0,0,0,-1]},
     {view:material.createView(),loadOp:'clear',storeOp:'store',clearValue:[0,0,0,-1]}],depthStencilAttachment:{view:depth.createView(),depthLoadOp:'clear',depthStoreOp:'store',depthClearValue:1}}).end();
    if(c.shadow)encoder.beginRenderPass({colorAttachments:[],depthStencilAttachment:{view:blackShadow.createView(),depthLoadOp:'clear',depthStoreOp:'store',depthClearValue:0}}).end();
    const before=performance.now();
    const result=c.omit?{draws:0,instances:0}:grass.encode(encoder,selection,{viewSlot:0,frame:packet(c.move?4.01:4),viewport:{x:0,y:0,width:W,height:H},
     colorView:color.createView(),hitView:hit.createView(),materialView:material.createView(),sceneHitView:sceneHit.createView(),depthView:depth.createView(),colorMap:map.createView(),sampler,
     sunShadow:c.shadow?{receiver:shadowPacket,view:blackShadow.createView()}:undefined});
    const encodeMs=performance.now()-before;
    const reads={color:capture(encoder,color,8),hit:capture(encoder,hit,16),material:capture(encoder,material,8)};
    if(drew){encoder.resolveQuerySet(query,0,2,resolve,0);encoder.copyBufferToBuffer(resolve,0,timing,0,16);}
    device.queue.submit([encoder.finish()]);await grass.afterSubmit(encoder);pending=null;
    const bytes={};for(const [key,read]of Object.entries(reads)){bytes[key]=await readback(read);await save(c.name+'-'+key+'.bin',bytes[key]);}
    let gpuMs=null;if(drew){await timing.mapAsync(GPUMapMode.READ);const t=Buffer.from(timing.getMappedRange().slice(0));timing.unmap();await save(c.name+'-timestamps.bin',t);
     assert.ok(t.readBigUInt64LE(8)>=t.readBigUInt64LE(0));gpuMs=Number(t.readBigUInt64LE(8)-t.readBigUInt64LE(0))/1e6;}
    const measured=checkCapture(bytes,{empty:c.disabled||c.omit,moving:c.move});
    if(c.name==='base')saved.base=bytes;
    if(c.name==='shadow'){
     assert.deepEqual(bytes.hit,saved.base.hit);assert.deepEqual(bytes.material,saved.base.material);
     assert.notDeepEqual(bytes.color,saved.base.color,'Direct shadow must affect actual grass radiance');
    }
    records.push({name:c.name,...result,...measured,encodeMs,gpuMs});
    if(c.name==='base'){
     const png=new PNG({width:W,height:H}),v=new DataView(bytes.color.buffer,bytes.color.byteOffset,bytes.color.byteLength);
     for(let i=0;i<W*H;i++){for(let k=0;k<3;k++){const x=Math.max(0,v.getFloat16(i*8+k*2,true));png.data[i*4+k]=Math.round(255*Math.pow(x/(1+x),.4545));}png.data[i*4+3]=255;}
     await save('preview.png',PNG.sync.write(png));
    }
   }
   assert.equal(await device.popErrorScope(),null);scopeOpen=false;
   const stats=grass.stats();await grass.dispose();grass=null;
   await save('fixture.json',JSON.stringify({W,H,camera,projection:Array.from(projection),records,cold,stats}));
   await save('summary.json',JSON.stringify({compileMs,records,stats}));
  }catch(e){failure=e;}
  if(pending)grass?.discard(pending);
  await device.queue.onSubmittedWorkDone().catch(e=>errors.push(String(e)));
  if(scopeOpen){const e=await device.popErrorScope();if(e)errors.push(e.message);}
  await grass?.dispose();for(const r of owned)r.destroy();closing=true;device.destroy();await lost;clearTimeout(timer);device.removeEventListener('uncapturederror',onError);
  if(failure)throw failure;assert.deepEqual(errors,[]);
  return {passed:true,records,errors,ordinaryAccepted:false,performanceAccepted:false,
   scope:'Actual indexed instanced grass/three MRT/motion/shadow controls with synthetic camera/light and real shared ground heights. Timestamp scope is grass render only, not whole game FPS.'};
 });
 cover.dispose();await save('report.json',JSON.stringify(report));await writeFile(join(output,'index.json'),JSON.stringify({pins},null,2),{flag:'wx'});return report;
}

export function checkCapture(bytes,{empty=false,moving=false}={}){
 const views=Object.fromEntries(Object.entries(bytes).map(([k,b])=>[k,new DataView(b.buffer,b.byteOffset,b.byteLength)]));
 let covered=0,motion=0;
 for(let i=0;i<W*H;i++){
  const distance=views.hit.getFloat32(i*16+12,true);assert.ok(Number.isFinite(distance));
  if(distance>0){
   covered++;assert.equal(views.material.getFloat16(i*8+4,true),80);
   const normal=[0,1,2].map(k=>views.hit.getFloat32(i*16+k*4,true));assert.ok(Math.abs(Math.hypot(...normal)-1)<1e-4);
   for(let k=0;k<3;k++)assert.ok(Number.isFinite(views.color.getFloat16(i*8+k*2,true)));
   const logDepth=views.color.getFloat16(i*8+6,true);assert.ok(Math.abs(logDepth-Math.log2(1+distance))<.005);
   const mx=views.material.getFloat16(i*8,true);if(Math.abs(mx)>.001)motion++;
  }else{
   assert.equal(distance,-1);for(let k=0;k<3;k++)assert.equal(views.color.getFloat16(i*8+k*2,true),0);
   assert.equal(views.material.getFloat16(i*8+4,true),0);
  }
 }
 if(empty)assert.equal(covered,0);else assert.ok(covered>100&&covered<W*H,'Visible actual grass plus untouched border required');
 if(moving)assert.ok(motion>100);else assert.equal(motion,0);
 return {covered,motion};
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)
 run(process.argv.slice(2)).then(x=>console.log(JSON.stringify(x))).catch(e=>{console.error(e);process.exitCode=1;});
