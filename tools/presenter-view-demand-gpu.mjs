import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {isAbsolute,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import vm from 'node:vm';
import {createProOutputCompileFixture} from './sun-lens-transmission-gpu.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {decodeHalf} from './helpers/half-float.mjs';
import {restorePresenterViewDemand} from '../tests/helpers/presenter-view-demand-revision.mjs';

const W=128,H=64,N=W*H;
const variants=[{name:'culled',visible:[false]},{name:'visible',visible:[true]},
 {name:'shadow-only',visible:[false],shadow:true},{name:'stereo',visible:[false,true]},
 {name:'compare',visible:[true,false]}];
const overlay=`@group(0) @binding(0) var image:texture_storage_2d<rgba16float,write>;
struct Rect {value:vec4u,} @group(0) @binding(1) var<uniform> rect:Rect;
@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) id:vec3u){
 if(any(id.xy>=rect.value.zw)){return;}let p=id.xy+rect.value.xy;
 textureStore(image,vec2i(p),vec4f(.4+.002*f32(p.x),.15+.003*f32(p.y),.1,1.0));
}`;

/** Actual presenter + target dispatcher + output shader from live JS sources (output.wgsl fixture compile).
 * Seeded transport and synthetic opaque layer; no full trace/actor/optics quality/FPS acceptance. */
export async function run([dawn,output]){
 assert.ok(isAbsolute(dawn)&&isAbsolute(output));await mkdir(output);
 const pins={},save=async(name,data)=>{const b=typeof data==='string'?Buffer.from(data):ArrayBuffer.isView(data)?Buffer.from(data.buffer,data.byteOffset,data.byteLength):Buffer.from(JSON.stringify(data,null,2));
  await writeFile(join(output,name),b,{flag:'wx'});pins[name]={bytes:b.length,sha256:createHash('sha256').update(b).digest('hex')};};
 const presenter=await readFile(new URL('../env/browser/presenter.js',import.meta.url),'utf8'),before=restorePresenterViewDemand(presenter);
 const rhi=await readFile(new URL('../rhi/webgpu.js',import.meta.url),'utf8'),targetSource=await readFile(new URL('../rhi/webgpu-frame-targets.js',import.meta.url),'utf8');
 const expression=rhi.match(/deferOutput: ([\s\S]*?),\r?\n\s*\/\/ The preliminary image/);assert.ok(expression);
 const defer=new Function('frame','layeredDof','proPipelines','return ('+expression[1]+');');
 const start=targetSource.indexOf('      dispatchProRender('),end=targetSource.indexOf('      dispose: destroyFrameTextures',start);assert.ok(start>0&&end>start);
 const method=targetSource.slice(start,end).trim().replace(/,$/,'');
 const p=await createProOutputCompileFixture();
 for(const[name,data]of Object.entries({'before-presenter.js':before,'after-presenter.js':presenter,'host-rhi.js':rhi,'host-targets.js':targetSource,'output.wgsl':p.code,'output-request.json':p.request,'overlay.wgsl':overlay}))await save(name,data);
 const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);
 const report=await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
  const adapter=await gpu.requestAdapter({forceFallbackAdapter:false,powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
  const device=await adapter.requestDevice({requiredLimits:{maxStorageTexturesPerShaderStage:8}}),owned=[],errors=[],records=[],outputs={};let closing=false,failure,result;
  const own=r=>(owned.push(r),r),listener=e=>errors.push(String(e.error.message));device.addEventListener('uncapturederror',listener);
  device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(String(info.message));});
  const buffer=(size,usage,data)=>{const b=own(device.createBuffer({size,usage}));if(data)device.queue.writeBuffer(b,0,data);return b;};
  const usage=GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_SRC|GPUTextureUsage.COPY_DST;
  const texture=(format)=>own(device.createTexture({size:[W,H],format,usage}));
  const read=async b=>{await b.mapAsync(GPUMapMode.READ);try{return Buffer.from(b.getMappedRange().slice(0));}finally{b.unmap();}};
  device.pushErrorScope('validation');
  try{
   const layouts=p.request.bindGroups.map(x=>device.createBindGroupLayout(x)),module=device.createShaderModule({code:p.code});
   assert.deepEqual((await module.getCompilationInfo()).messages.filter(x=>x.type==='error'),[]);
   const pipeline=await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:layouts}),compute:{module,entryPoint:'outputMain'}});
   const targets=new Map(p.contracts.layouts.finish.map(x=>[x.binding,texture(x.storageTexture.format)]));
   const targetGroup=device.createBindGroup({layout:layouts[1],entries:[...targets].map(([binding,t])=>({binding,resource:t.createView()}))});
   const dummy=own(device.createTexture({size:[1,1],format:'rgba8unorm',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}));device.queue.writeTexture({texture:dummy},new Uint8Array([255,255,255,255]),{},[1,1]);
   const sampler=device.createSampler({magFilter:'linear',minFilter:'linear'}),storage=new Map();
   for(const x of p.contracts.sceneLayout)if(x.buffer&&x.binding!==0)storage.set(x.binding,buffer(65536,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST,new Uint8Array(65536)));
   const lens=buffer(16,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST,new Float32Array([.7,.8,.9,0]));
   const lensGroup=device.createBindGroup({layout:layouts[2],entries:[{binding:0,resource:{buffer:lens}}]});
   const overlayPipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module:device.createShaderModule({code:overlay}),entryPoint:'main'}});
   const seed={};for(const binding of [0,1,2,3,5]){
    const data=Buffer.alloc(N*(binding===0?16:8));for(let i=0;i<N;i++){
     if(binding===0){data.writeFloatLE(1,i*16+4);data.writeFloatLE(10,i*16+12);}
     else{const words=binding===5?[0x3400+(i%32),0x3800,0x3000,0x3c00]:binding===2?[0x3800,0,0,0xbc00]:[0,0,0,0];words.forEach((v,c)=>data.writeUInt16LE(v,i*8+c*2));}
    }seed[binding]=data;await save('input-'+binding+'.bin',data);
   }
   const poison=Buffer.alloc(N*8);for(let i=0;i<N*4;i++)poison.writeUInt16LE(0x7e00,i*2);
   for(const variant of variants)for(const [version,source]of [['before',before],['after',presenter]]){
    for(const[binding,data]of Object.entries(seed))device.queue.writeTexture({texture:targets.get(Number(binding))},data,{bytesPerRow:W*(Number(binding)===0?16:8)},[W,H]);
    for(const binding of [6,7])device.queue.writeTexture({texture:targets.get(binding)},poison,{bytesPerRow:W*8},[W,H]);
    const window={};vm.runInNewContext(source,{window,performance});
    const frame={fov:75,exposure:2,enableSun:1,renderWidth:W,renderHeight:H,enableReflections:1};
    const count=variant.visible.length,width=W/count,groups=[],overlays=[],inputs=[];
    for(let i=0;i<count;i++){
     const u=new Float32Array(128);u.set([width,H,i*width,0]);u.set([0,0,0,75],4);u.set([0,0,.01,5],8);u[21]=2;u[26]=1;
     u.set([.1,.2,1,32],40);u.set([1,.005,0,1],44);u[54]=1;u[55]=1;u.set([0,0,1],72);u.set([1,0,0],76);u.set([0,1,0],80);
     const uniform=buffer(512,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST,u);await save(variant.name+'-'+version+'-frame-'+i+'.bin',u);
     groups.push(device.createBindGroup({layout:layouts[0],entries:p.contracts.sceneLayout.map(x=>({binding:x.binding,resource:x.binding===0?{buffer:uniform}:x.buffer?{buffer:storage.get(x.binding)}:x.sampler?sampler:dummy.createView()}))}));
     const rect=buffer(16,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST,new Uint32Array([i*width,0,width,H]));
     overlays.push(device.createBindGroup({layout:overlayPipeline.getBindGroupLayout(0),entries:[{binding:0,resource:targets.get(5).createView()},{binding:1,resource:{buffer:rect}}]}));
    }
    const encoder=device.createCommandEncoder();let current=0,dispatches=0,actorReads=0;const snapshots=[];
    const actual=new Proxy(encoder,{get(target,key){if(key==='beginComputePass')return desc=>{if(desc?.label==='pro-output')dispatches++;return target.beginComputePass(desc);};const v=Reflect.get(target,key,target);return typeof v==='function'?v.bind(target):v;}});
    const pro={pipelines:{output:pipeline},getDispatchPlan:()=>({passes:['output'],atmosphereInput:null}),isCoreReady:()=>true,hasSunLens:()=>true};
    const targetAPI=new Function('targetWidth','targetHeight','aerialComparison','return {'+method+'};')(W,H,null);
    const dispatch=options=>targetAPI.dispatchProRender(actual,pro,groups[current],{output:targetGroup},{viewWidth:width,viewHeight:H,viewOffsetX:current*width,sunLensBindGroup:lensGroup,...options});
    const capture=(t,label)=>{const b=buffer(N*8,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);encoder.copyTextureToBuffer({texture:t},{buffer:b,bytesPerRow:W*8},[W,H]);snapshots.push({b,label});};
    const renderer={beginFrame(){},setScene(){},drawView(view){current=view.x/width;dispatch({deferOutput:defer(frame,false,pro)});},
     drawCharacter(){actorReads++;capture(targets.get(6),'actor-'+current+'-color');capture(targets.get(7),'actor-'+current+'-focus');},
     drawRigidSurfaces(){const pass=encoder.beginComputePass({label:'synthetic-rigid-overwrite'});pass.setPipeline(overlayPipeline);pass.setBindGroup(0,overlays[current]);pass.dispatchWorkgroups(width/8,H/8);pass.end();},
     finishView(){dispatch({outputOnly:true});},endFrame(){}};
    const views=variant.visible.map((visible,i)=>({visible,x:i*width,y:0,width,height:H,viewId:'view-'+i}));
    const packet={render:{baseFrame:frame,scene:{},views,characterDraw:{createForView:view=>({state:{rasterVisible:view.visible},lighting:{},viewport:view,shadow:variant.shadow?{opacity:.5}:null})},rigidDraw:{createForView:()=>[{}]}}};
    const options={renderWidth:W,renderHeight:H,enableStereo:variant.name==='stereo'};
    if(variant.name==='compare')options.graphicsCompare={state:{enabled:true},makeViews:()=>views.map((view,i)=>({view,side:i?'right':'left'})),apply:base=>({...base})};
    window.EnginePresenter.presentFrame(renderer,packet,options);
    capture(targets.get(6),'final-color');capture(targets.get(7),'final-focus');device.queue.submit([encoder.finish()]);await device.queue.onSubmittedWorkDone();
    const raw={};for(const {b,label}of snapshots){raw[label]=await read(b);await save(variant.name+'-'+version+'-'+label+'.bin',raw[label]);}
    for(const name of ['final-color','final-focus'])for(let i=0;i<N*4;i++)assert.ok(Number.isFinite(decodeHalf(raw[name].readUInt16LE(i*2))));
    records.push({name:variant.name,version,dispatches,actorReads});outputs[variant.name+'-'+version]=raw;
   }
   for(const variant of variants){
    const a=outputs[variant.name+'-before'],b=outputs[variant.name+'-after'];assert.deepEqual(Object.keys(a),Object.keys(b));
    for(const key of Object.keys(a))assert.deepEqual(a[key],b[key],variant.name+' '+key);
   }
   const culled=records.filter(r=>r.name==='culled');assert.deepEqual(culled.map(r=>r.dispatches),[2,1]);
   for(const name of ['visible','shadow-only'])assert.deepEqual(records.filter(r=>r.name===name).map(r=>r.dispatches),[2,2]);
   for(const name of ['stereo','compare'])assert.deepEqual(records.filter(r=>r.name===name).map(r=>r.dispatches),[4,3]);
   result={executionPassed:true,records,errors,ordinaryAccepted:false,performanceAccepted:false,
    scope:'Real presenter/target dispatcher/optical Output; seeded primary transport, synthetic opaque overwrite, visible actor SSR-input copies only. Not full game, actor shader/image, FPS or native acceptance.'};
  }catch(error){failure=error;}
  const cleanup=[];try{await device.queue.onSubmittedWorkDone();}catch(e){cleanup.push(e);}
  try{const e=await device.popErrorScope();if(e)cleanup.push(Error(e.message));}catch(e){cleanup.push(e);}
  for(const r of owned)try{r.destroy();}catch(e){cleanup.push(e);}closing=true;device.destroy();await device.lost;device.removeEventListener('uncapturederror',listener);
  await save('errors.json',{errors,cleanup:cleanup.map(String),failure:failure?String(failure.stack):null});
  if(failure||cleanup.length)throw new AggregateError([...(failure?[failure]:[]),...cleanup],'Presenter output GPU failed');assert.deepEqual(errors,[]);return result;
 });
 await save('report.json',report);await writeFile(join(output,'index.json'),JSON.stringify({pins},null,2),{flag:'wx'});return report;
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)run(process.argv.slice(2)).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e);process.exitCode=1;});
