import {createSkyRadianceFieldState,describeSkyRadianceField} from '../engine/render/sky-radiance-field-state.mjs';
import {createDiffuseSkyFieldBakeWGSL} from '../shaders/webgpu/diffuse-sky-field.mjs';

/** Bake in an anchor-relative frame. Subtract and calculate altitude in F64
 * before the single F32 packet conversion; never subtract planet-scale F32s.
 */
export function packSkyRadianceFieldBake(input){
 const described=describeSkyRadianceField(input);
 if(!described)return null;
 const s=described.snapshot,relative=s.bodyCenter.map((v,i)=>v-s.anchor[i]);
 const frame=new Float32Array(128),config=new Float32Array(16);
 frame.set([1,1,0,0]);frame[7]=60;frame[11]=4;
 frame.set([...s.sunDirection,s.sunIntensity],40);
 frame.set([s.sunEnabled?1:0,.00465,1,s.atmosphereDensity],44);
 frame[48]=s.atmosphereThickness;
 frame.set([...relative,Math.hypot(...relative)-s.radius],56);
 frame.set(s.anchor,60);frame[89]=s.radius;frame[119]=-1;
 config.set(s.east,4);config.set(s.up,8);config.set(s.north,12);
 if(!frame.every(Number.isFinite)||!config.every(Number.isFinite))throw RangeError('Sky bake packet overflows F32');
 return {frame,config,descriptor:s};
}

/** Explicit component adapter, not yet a scene feature. Canonical must declare
 * spherical world/point diffuse sky with relief/clouds absent. compile must
 * validate its pipeline; submit must submit, validate and await completion.
 * These callbacks use the frontend's central compiler/submission ownership,
 * avoiding asynchronous error-scope stacks private to individual features.
 */
export function createWebGPUSkyRadianceField({device,canonical,selectStageModuleSource,revision,
 compile,submit,maxResources=3,copySource=false}){
 if(!device||typeof compile!=='function'||typeof submit!=='function'||typeof revision!=='string'||!revision
  ||typeof copySource!=='boolean')throw TypeError('Sky field GPU adapters and source revision required');
 const code=createDiffuseSkyFieldBakeWGSL({canonical,selectStageModuleSource});
 if(!canonical.includes('fn uGravityBodyRadius() -> f32 { return u.characterParams.y; }')
  ||code.includes('@group(0) @binding(18)'))throw Error('Sky field requires spherical world without global relief');
 let runtime=null,preparing=null,allocations=0,retirements=0;
 const prepare=()=>{
  if(runtime)return Promise.resolve(runtime);
  if(preparing)return preparing;
  const attempt=Promise.resolve().then(async()=>{
   const sceneLayout=device.createBindGroupLayout({entries:[
    {binding:0,visibility:GPUShaderStage.COMPUTE,buffer:{type:'uniform',minBindingSize:512}},
    {binding:16,visibility:GPUShaderStage.COMPUTE,buffer:{type:'read-only-storage',minBindingSize:512}},
   ]});
   const fieldLayout=device.createBindGroupLayout({entries:[
    {binding:12,visibility:GPUShaderStage.COMPUTE,storageTexture:{access:'write-only',format:'rgba32float'}},
    {binding:13,visibility:GPUShaderStage.COMPUTE,buffer:{type:'uniform',minBindingSize:64}},
   ]});
   const layout=device.createPipelineLayout({bindGroupLayouts:[sceneLayout,fieldLayout]});
   const pipeline=await compile({code,layout,entryPoint:'bakeHouseSkyField',label:'diffuse-sky-field-bake'});
   if(!pipeline)throw Error('Sky field compiler returned no pipeline');
   runtime={sceneLayout,fieldLayout,pipeline};return runtime;
  });
  preparing=attempt;
  attempt.catch(()=>{}).finally(()=>{if(preparing===attempt)preparing=null;});
  return attempt;
 };
 const state=createSkyRadianceFieldState({maxResources,
  async build(snapshot,signal){
   signal.throwIfAborted();
   const packed=packSkyRadianceFieldBake(snapshot);
   const r=await prepare();signal.throwIfAborted();
   const buffers=[];let texture=null,published=false,failure;
   const upload=(data,usage)=>{
    const buffer=device.createBuffer({size:data.byteLength,usage:usage|GPUBufferUsage.COPY_DST});
    buffers.push(buffer);device.queue.writeBuffer(buffer,0,data);return buffer;
   };
   try{
    const uniform=upload(packed.frame,GPUBufferUsage.UNIFORM),config=upload(packed.config,GPUBufferUsage.UNIFORM);
    // This field encodes unoccluded atmospheric radiance. Local terrain and
    // actor visibility remain a separate consumer responsibility.
    const terrain=upload(new Float32Array(128),GPUBufferUsage.STORAGE);
    const [width,height]=snapshot.resolution;
    texture=device.createTexture({label:'diffuse-sky-radiance',size:[width,height],format:'rgba32float',
     usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.TEXTURE_BINDING|(copySource?GPUTextureUsage.COPY_SRC:0)});
    allocations++;
    const view=texture.createView();
    const sceneGroup=device.createBindGroup({layout:r.sceneLayout,entries:[
     {binding:0,resource:{buffer:uniform}},{binding:16,resource:{buffer:terrain}},
    ]});
    const fieldGroup=device.createBindGroup({layout:r.fieldLayout,entries:[
     {binding:12,resource:view},{binding:13,resource:{buffer:config}},
    ]});
    signal.throwIfAborted();
    const encoder=device.createCommandEncoder({label:'diffuse-sky-field-bake'});
    const pass=encoder.beginComputePass();
    try{pass.setPipeline(r.pipeline);pass.setBindGroup(0,sceneGroup);pass.setBindGroup(1,fieldGroup);
     pass.dispatchWorkgroups(Math.ceil(width/8),Math.ceil(height/8));}
    finally{pass.end();}
    await submit(encoder);signal.throwIfAborted();
    published=true;return Object.freeze({texture,view,width,height,descriptor:snapshot});
   }catch(error){failure=error;throw error;}
   finally{
    const cleanup=[];
    try{await device.queue.onSubmittedWorkDone();}catch(error){cleanup.push(error);}
    for(const buffer of buffers)try{buffer.destroy();}catch(error){cleanup.push(error);}
    // Do not hand off an allocation if completion or intermediate cleanup failed.
    if((!published||cleanup.length)&&texture){
     try{texture.destroy();retirements++;}catch(error){cleanup.push(error);}
    }
    if(cleanup.length){
     throw new AggregateError([...(failure?[failure]:[]),...cleanup],'Sky field completion failed');
    }
   }
  },
  async retire(resource){resource.texture.destroy();retirements++;},
 });
 const validateRevision=input=>{
  const described=describeSkyRadianceField(input);
  if(described&&described.snapshot.modelRevision!==revision)throw Error('Sky field source revision mismatch');
 };
 return Object.freeze({
  set(input){validateRevision(input);state.set(input);},
  acquire(input){validateRevision(input);return state.acquire(input);},
  retry:state.retry,idle:state.idle,dispose:state.dispose,
  status(){return {...state.status(),pipelineReady:!!runtime,textureAllocations:allocations,textureRetirements:retirements};},
 });
}
