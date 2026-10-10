import { createCharacterShadowBvh } from '../engine/character/shadow-bvh.mjs';

const SIZE = 256, SAMPLES = 128;
const assert = (value, message) => { if (!value) throw Error(message); };
const unit = v => { const l = Math.hypot(...v); return v.map(x => x / l); };
const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];

export function buildSurfaceProbeSource(header, character) {
  const hit = header.slice(header.indexOf('struct Hit {'), header.indexOf('struct FragmentOutput {'));
  const make = header.slice(header.indexOf('fn makeHit('), header.indexOf('// Shared by active Standard'));
  const positions = character.slice(character.indexOf('fn charTriPos('), character.indexOf('fn useCharacterShadowFallback('));
  const query = character.slice(character.indexOf('fn characterBvhQuery('), character.indexOf('fn characterShadowHitDistance('));
  const surface = character.slice(character.indexOf('fn intersectTriangle('));
  assert(hit.includes('sphereId: f32') && query.includes('fn characterBvhQueryDetailed(') && surface.includes('fn traceCharacter('), 'shared surface functions missing');
  return `
struct Params {characterParams:vec4f,labMaterialParams:vec4f,eye:vec4f,right:vec4f,up:vec4f,forward:vec4f};
@group(0) @binding(0) var<uniform> u:Params;
@group(0) @binding(1) var<storage,read> characterTris:array<f32>;
@group(0) @binding(2) var<storage,read_write> output:array<vec4f>;
@group(0) @binding(3) var groundSampler:sampler;
@group(0) @binding(4) var characterColorMap:texture_2d<f32>;
@group(0) @binding(5) var characterNormalMap:texture_2d<f32>;
@group(0) @binding(6) var characterRoughnessMap:texture_2d<f32>;
${hit}
${make}
fn characterTriCount()->i32{return i32(u.characterParams.x+0.5);}
${positions}
${query}
${surface}
@compute @workgroup_size(64)
fn surfaceMain(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x; let size=u32(u.eye.w);let sparse=u.characterParams.y>0.5;
  if(i>=select(size*size,${SAMPLES}u,sparse)){return;}
  let pixel=select(i,(i*509u+1237u)%(size*size),sparse);
  let xy=(vec2f(f32(pixel%size),f32(pixel/size))+vec2f(.5))/f32(size)*2.0-vec2f(1.0);
  let rd=normalize(u.forward.xyz+u.right.xyz*xy.x*u.right.w-u.up.xyz*xy.y*u.right.w);
  let h=traceCharacter(u.eye.xyz,rd);
  output[i*4u]=vec4f(h.t,h.uv,h.isCharacter);
  output[i*4u+1u]=vec4f(h.color,h.reflectivity);
  output[i*4u+2u]=vec4f(h.normal,h.roughness);
  output[i*4u+3u]=vec4f(h.emission,h.isWater,h.isRing,h.sphereId);
}`;
}

export async function runSurfaceQa() {
  const adapter = await navigator.gpu.requestAdapter(); assert(adapter, 'WebGPU unavailable');
  const device = await adapter.requestDevice(), buffers = [], textures = [], errors = [], cases = [];
  device.addEventListener('uncapturederror', e => errors.push(e.error.message));
  const alloc = (size, usage) => { const b=device.createBuffer({size,usage});buffers.push(b);return b; };
  const load = async path => { const r=await fetch(path);assert(r.ok,`${path}: ${r.status}`);return r; };
  try {
    const fixture = await (await load('../.air-agents/evidence/character-geometry-browser-20261011/authored-idle.json')).json();
    const c=fixture.cases[0], n=c.expected.length/8, positions=new Float32Array(n*3);
    for(let i=0;i<n;i++)positions.set(c.expected.slice(i*8,i*8+3),i*3);
    const uvs=Float32Array.from(fixture.geometry_uvs);
    const indices=new Uint32Array(await (await load('../assets/character/baked-v5/indices.bin')).arrayBuffer());
    assert(n===65691 && indices.length===284400,'full authored topology required');
    const packet=createCharacterShadowBvh(positions,indices);
    const model=Float32Array.from(c.support.expected.slice(c.support.groups*4,c.support.groups*4+16));
    packet.refit(positions,uvs,model);
    const triFloats=packet.triCount*16, full=new Float32Array(triFloats+packet.data.length);
    full.set(packet.data.subarray(packet.triangleOffset));full.set(packet.data,triFloats);
    const storage=alloc(full.byteLength,136);device.queue.writeBuffer(storage,0,full);
    const params=alloc(96,72), output=alloc(SIZE*SIZE*64,140), read=alloc(output.size,9);
    const maps=await (await load('../engine/character/material-textures.json')).json(), views=[];
    for(const name of ['color','normal','roughness']) {
      const bitmap=await createImageBitmap(await (await load(`../assets/character/textures/${maps[name]}`)).blob(),{premultiplyAlpha:'none'});
      const texture=device.createTexture({size:[bitmap.width,bitmap.height],format:name==='color'?'rgba8unorm-srgb':'rgba8unorm',
        usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST|GPUTextureUsage.RENDER_ATTACHMENT});textures.push(texture);
      device.queue.copyExternalImageToTexture({source:bitmap,flipY:maps.flipY},{texture},[bitmap.width,bitmap.height]);bitmap.close();views.push(texture.createView());
    }
    const module=device.createShaderModule({code:buildSurfaceProbeSource(window.EngineShaderChunks.webgpuRay.createRayHeaderWGSL(1),window.EngineShaderChunks.webgpuRay.createRayCharacterWGSL())});
    const info=await module.getCompilationInfo();assert(!info.messages.some(m=>m.type==='error'),info.messages.map(m=>m.message).join('; '));
    const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'surfaceMain'}});
    const sampler=device.createSampler({minFilter:'linear',magFilter:'linear',addressModeU:'repeat',addressModeV:'repeat'});
    const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[
      {binding:0,resource:{buffer:params}},{binding:1,resource:{buffer:storage}},{binding:2,resource:{buffer:output}},
      {binding:3,resource:sampler},...views.map((resource,i)=>({binding:4+i,resource}))]});
    const lo=packet.data.slice(0,3),hi=packet.data.slice(4,7),center=lo.map((v,i)=>(v+hi[i])/2),height=hi[1]-lo[1];
    for(const [name,offset] of [['front',[0,0,-1.6]],['low',[0,-.55,-1.3]],['above',[0,1.3,-1.2]]]) {
      const eye=center.map((v,i)=>v+offset[i]*height),forward=unit(center.map((v,i)=>v-eye[i]));
      const right=unit(cross(forward,[0,1,0])),up=cross(right,forward);
      const cfg=new Float32Array(24);cfg.set([-1,0,0,0],0);cfg.set([0,0,-packet.nodeCount,triFloats+packet.triangleOffset],4);
      cfg.set([...eye,SIZE],8);cfg.set([...right,.48],12);cfg.set([...up,0],16);cfg.set([...forward,0],20);
      async function render(mode,sparse) {
        cfg[0]=mode;cfg[1]=sparse?1:0;device.queue.writeBuffer(params,0,cfg);device.pushErrorScope('validation');
        const e=device.createCommandEncoder(),pass=e.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,group);
        pass.dispatchWorkgroups(Math.ceil((sparse?SAMPLES:SIZE*SIZE)/64));pass.end();e.copyBufferToBuffer(output,0,read,0,read.size);
        device.queue.submit([e.finish()]);await device.queue.onSubmittedWorkDone();const error=await device.popErrorScope();assert(!error,error?.message);
        await read.mapAsync(1);const data=new Float32Array(read.getMappedRange().slice(0));read.unmap();return data;
      }
      const image=await render(-1,false),rgba=new Uint8ClampedArray(SIZE*SIZE*4);let painted=0,dark=0,white=0;
      assert(errors.length===0,errors.join('; '));
      for(let i=0;i<SIZE*SIZE;i++) {
        const b=i*16,hit=image[b]>0; if(hit)painted++;
        const rgb=hit?Array.from(image.slice(b+4,b+7)).map(v=>Math.round(Math.pow(Math.max(0,v),1/2.2)*255)):[55,62,70];
        if(hit && rgb.every(v=>v<55))dark++;if(hit && rgb.every(v=>v>150))white++;
        rgba.set([...rgb,255],i*4);
      }
      assert(painted>1000 && dark>5 && white>100,`${name}: authored material coverage missing ${painted}/${dark}/${white}`);
      document.getElementById(name).getContext('2d').putImageData(new ImageData(rgba,SIZE,SIZE),0,0);
      const accelerated=await render(-1,true),reference=await render(packet.triCount,true);let maxError=0,hits=0;
      for(let i=0;i<SAMPLES;i++) {
        const b=i*16;assert((accelerated[b]>0)===(reference[b]>0),`${name} sample ${i}: contour differs`);
        if(accelerated[b]<=0)continue;hits++;
        for(let j=0;j<16;j++){const error=Math.abs(accelerated[b+j]-reference[b+j]);assert(Number.isFinite(error)&&error<.0001,`${name} sample ${i} field ${j}: ${error}`);maxError=Math.max(maxError,error);}
      }
      assert(hits>5,'sparse full-triangle reference missed the model');
      const invalidCfg=cfg[6];cfg[6]=0;const invalid=await render(-1,true);cfg[6]=invalidCfg;
      assert(Array.from({length:SAMPLES},(_,i)=>invalid[i*16]).every(t=>t===-1),'missing BVH silently falls back');
      cases.push({name,triangles:packet.triCount,painted,dark,white,referenceRays:SAMPLES,referenceHits:hits,maxError,invalidBvhRejected:true});
    }
    assert(errors.length===0,errors.join('; '));
    return {adapter:{vendor:adapter.info.vendor,architecture:adapter.info.architecture},cases,gpuErrors:errors};
  } finally { for(const b of buffers)b.destroy();for(const t of textures)t.destroy();device.destroy(); }
}
if(typeof document!=='undefined')document.getElementById('run')?.addEventListener('click',async()=>{
  const button=document.getElementById('run'),result=document.getElementById('result');button.disabled=true;result.textContent='Running full-mesh surfaces...';
  try{result.textContent=JSON.stringify(await runSurfaceQa(),null,2);}catch(e){result.textContent=`FAIL: ${e.message}`;console.error(e);}finally{button.disabled=false;}
});
