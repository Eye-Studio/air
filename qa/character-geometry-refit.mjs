import { createCharacterPosePass } from '../rhi/character-pose-pass.mjs';
import { createCharacterGeometryPass } from '../rhi/character-geometry-pass.mjs';
import { createCharacterShadowRefitPass } from '../rhi/character-shadow-refit-pass.mjs';
import { packCharacterGpuGeometryMetadata } from '../engine/character/gpu-geometry-packet.mjs';
import { createCharacterShadowBvh } from '../engine/character/shadow-bvh.mjs';
import { createCharacterShadowGpuPlan } from '../engine/character/shadow-gpu-plan.mjs';
import { FRAME_BUFFER_ADMISSION_WGSL } from '../engine/render/frame-buffer-admission-source.mjs';
import { packetsFromProbeCase } from './character-pose-owner.mjs';

const assert=(value,message)=>{if(!value)throw Error(message);},SIZE=128,BASE=8,SENTINEL=12345.5;
export function buildRefitRayProbeSource(source){
  // Extract actual shared intersection/traversal, not a second implementation.
  const query=source.slice(source.indexOf('fn characterBvhQuery('),source.indexOf('fn characterShadowHitDistance('));
  const triangle=source.slice(source.indexOf('fn intersectTriangle('),source.indexOf('fn applyCharacterNormal('));
  assert(query.includes('fn characterBvhHit(')&&triangle.includes('return vec4f(t, u, v, 1.0);'),'shared ray functions missing');
  return `
@group(0) @binding(0) var<storage,read> characterTris: array<f32>;
@group(0) @binding(1) var<storage,read> frameFlag: array<u32>;
@group(0) @binding(2) var<storage,read_write> pixels: array<vec4u>;
struct ProbeParams {shape:vec4u,center:vec4f,light0:vec4f,light1:vec4f};
@group(0) @binding(3) var<uniform> probe:ProbeParams;
${triangle}\n${query}
@compute @workgroup_size(64)
fn probeMain(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x; if(i>=probe.shape.z*probe.shape.z){return;}
  if(frameFlag[0]!=0u){pixels[i]=vec4u(0u,0u,1u,0u);return;}
  let uv=(vec2f(f32(i%probe.shape.z),f32(i/probe.shape.z))+vec2f(.5))/f32(probe.shape.z);
  let ro=vec3f(probe.center.x+(uv.x-.5)*probe.center.w,probe.center.y+.002,probe.center.z+(uv.y-.5)*probe.center.w);
  var shadow:vec2u=vec2u(0u);
  for(var light=0u;light<2u;light++){
    let pos=select(probe.light0.xyz,probe.light1.xyz,light==1u);
    let toLight=pos-ro;let distance=length(toLight);
    shadow[light]=select(0u,1u,characterBvhHit(ro,toLight/distance,distance,i32(probe.shape.x),i32(probe.shape.y))>0.0);
  }
  pixels[i]=vec4u(shadow,0u,0u);
}`;
}
function display(id,words){
  const rgba=new Uint8ClampedArray(SIZE*SIZE*4);
  for(let i=0;i<SIZE*SIZE;i++){
    const a=words[i*4],b=words[i*4+1],rejected=words[i*4+2];
    rgba.set(rejected?[180,35,35,255]:[190-a*90-b*30,180-a*60-b*70,165-a*15-b*90,255],i*4);
  }
  document.getElementById(id).getContext('2d').putImageData(new ImageData(rgba,SIZE,SIZE),0,0);
}
export async function runRefitQa(){
  const adapter=await navigator.gpu.requestAdapter();assert(adapter,'WebGPU unavailable');
  const device=await adapter.requestDevice(),buffers=[],errors=[],cases=[];
  device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
  const alloc=(size,usage)=>{const b=device.createBuffer({size,usage});buffers.push(b);return b;};
  const load=async path=>{const r=await fetch(path);assert(r.ok,`${path}: ${r.status}`);return r;};
  let pose,geometry,refit,active;
  try{
    const sources=[];for(const name of ['character-skinning','character-support','character-geometry-pack','character-geometry-consumers'])
      sources.push(await (await load(`../shaders/compute/${name}.wgsl`)).text());
    pose=await createCharacterPosePass(device,{skinningSource:sources[0],supportSource:sources[1],maxSlots:1,maxStaticPackets:16});
    geometry=await createCharacterGeometryPass(device,{source:sources[2],consumerSource:sources[3],maxSlots:1});
    refit=await createCharacterShadowRefitPass(device,{...window.EngineCharacterShadowRefitShaders,gpuGeometryPass:geometry});
    const fixtures=[];for(const mode of ['idle','running','jumping'])fixtures.push(await (await load(`../.air-agents/evidence/character-geometry-browser-20261011/authored-${mode}.json`)).json());
    const uvs=Float32Array.from(fixtures[0].geometry_uvs),n=uvs.length/2;
    const indices=new Uint32Array(await (await load('../assets/character/baked-v5/indices.bin')).arrayBuffer());
    assert(n===65691&&indices.length===284400,'full authored topology required');
    const positions=c=>{const p=new Float32Array(n*3);for(let i=0;i<n;i++)p.set(c.expected.slice(i*8,i*8+3),i*3);return p;};
    const packet=createCharacterShadowBvh(positions(fixtures[0].cases[0]),indices),plan=createCharacterShadowGpuPlan(packet,indices,n);
    const metadata=packCharacterGpuGeometryMetadata({revision:1,fullCount:n,compactCount:n,uvs,remaps:Uint32Array.from({length:n},(_,i)=>i)});
    const floats=BASE+packet.data.length+8,out=alloc(floats*4,140),cpuOut=alloc(floats*4,136),flag=alloc(4,140),zeroFlag=alloc(4,136);
    const pixels=[alloc(SIZE*SIZE*16,140),alloc(SIZE*SIZE*16,140)],uniform=alloc(64,72);
    device.queue.writeBuffer(out,0,new Float32Array(floats).fill(SENTINEL));device.queue.writeBuffer(zeroFlag,0,Uint32Array.of(0));
    async function pipeline(code,entryPoint,entries){
      const module=device.createShaderModule({code}),info=await module.getCompilationInfo();
      assert(!info.messages.some(m=>m.type==='error'),info.messages.map(m=>m.message).join('; '));
      const layout=device.createBindGroupLayout({entries});
      return {layout,pipeline:await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[layout]}),compute:{module,entryPoint}})};
    }
    const reduce=await pipeline(FRAME_BUFFER_ADMISSION_WGSL,'bufferReduceMain',[
      {binding:0,visibility:4,buffer:{type:'read-only-storage'}},{binding:1,visibility:4,buffer:{type:'storage'}}]);
    const probe=await pipeline(buildRefitRayProbeSource(window.EngineShaderChunks.webgpuRay.createRayCharacterWGSL()),'probeMain',[
      ...[0,1,2].map(binding=>({binding,visibility:4,buffer:{type:binding===2?'storage':'read-only-storage'}})),
      {binding:3,visibility:4,buffer:{type:'uniform'}}]);
    function dispatch(encoder,p,bs,count){const group=device.createBindGroup({layout:p.layout,entries:bs.map((buffer,binding)=>({binding,resource:{buffer}}))});
      const pass=encoder.beginComputePass();try{pass.setPipeline(p.pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(count);}finally{pass.end();}}
    for(const setting of [
      {name:'idle',i:0},{name:'running',i:1},{name:'jumping',i:2},
      {name:'missing pack',i:0,omit:'character-geometry-pack'},
      {name:'missing finalize',i:0,omit:'character-geometry-finalize'},
      {name:'failed support',i:0,omit:'character-support-finalize'},
      ...['Reset','Transform','Leaves','Reduce','Finalize'].map(stage=>({name:`missing refit ${stage.toLowerCase()}`,i:0,noRefit:`shadowRefit${stage}`})),
      {name:'recovered idle',i:0},
    ]){
      const c=fixtures[setting.i].cases[0],p=positions(c),model=Float32Array.from(c.support.expected.slice(c.support.groups*4,c.support.groups*4+16));
      packet.refit(p,uvs,model);const expected=packet.data.slice();
      device.queue.writeBuffer(cpuOut,BASE*4,expected);
      const cfg=new ArrayBuffer(64),u=new Uint32Array(cfg),f=new Float32Array(cfg);
      u.set([plan.nodeCount,BASE+plan.triangleOffset,SIZE,0]);
      const lo=expected.slice(0,3),hi=expected.slice(4,7),cx=(lo[0]+hi[0])/2,cz=(lo[2]+hi[2])/2;
      f.set([cx,lo[1],cz,6],4);f.set([cx-3,lo[1]+4,cz+1,0],8);f.set([cx+2,lo[1]+3,cz-2,0],12);
      device.queue.writeBuffer(uniform,0,cfg);
      const raw=device.createCommandEncoder(),encoder=setting.omit||setting.noRefit?{
        copyBufferToBuffer:(...args)=>raw.copyBufferToBuffer(...args),
        beginComputePass(desc){if(desc?.label===setting.omit)return {setPipeline(){},setBindGroup(){},dispatchWorkgroups(){},end(){}};
          const pass=raw.beginComputePass(desc);let skip=false;
          return {setPipeline(pipe){skip=pipe.label===`${setting.noRefit}-gpu-geometry`;if(!skip)pass.setPipeline(pipe);},
            setBindGroup(...args){if(!skip)pass.setBindGroup(...args);},dispatchWorkgroups(...args){if(!skip)pass.dispatchWorkgroups(...args);},end(){pass.end();}};
        },
      }:raw;
      device.pushErrorScope('validation');active={encoder};
      const current=pose.encode(encoder,packetsFromProbeCase(c,1));active.current=current;
      const pub=geometry.encode(encoder,{current,metadata,indexCount:indices.length});active.pub=pub;
      const token=refit.encode(encoder,{plan,gpuGeometry:pub,outputBuffer:out,outputBaseFloats:BASE,outputFloatCapacity:floats});active.token=token;
      raw.clearBuffer(flag);
      refit.reduceStatus(encoder,token,{reduceBuffer(e,status){assert(e===encoder,'status encoder identity');dispatch(raw,reduce,[status,flag],1);}});
      dispatch(raw,probe,[out,flag,pixels[0],uniform],SIZE*SIZE/64);
      dispatch(raw,probe,[cpuOut,zeroFlag,pixels[1],uniform],SIZE*SIZE/64);
      const sizes=[out.size,4,pixels[0].size,pixels[1].size],reads=sizes.map(size=>alloc(size,9));
      for(let i=0;i<reads.length;i++)raw.copyBufferToBuffer([out,flag,...pixels][i],0,reads[i],0,sizes[i]);
      device.queue.submit([raw.finish()]);refit.afterSubmit(encoder);geometry.afterSubmit(encoder);pose.afterSubmit(encoder);active=null;
      await device.queue.onSubmittedWorkDone();const validation=await device.popErrorScope();assert(!validation,validation?.message);
      const data=[];for(const b of reads){await b.mapAsync(1);data.push(b.getMappedRange().slice(0));b.unmap();}
      const actual=new Float32Array(data[0]),rejected=new Uint32Array(data[1])[0],gpuPixels=new Uint32Array(data[2]),cpuPixels=new Uint32Array(data[3]);
      assert(actual.slice(0,BASE).every(v=>v===SENTINEL)&&actual.slice(BASE+expected.length).every(v=>v===SENTINEL),'packet guards overwritten');
      let maxError=0,mismatches=0,shadows=[0,0],distinct=0;
      if(setting.omit||setting.noRefit){assert(rejected===1&&gpuPixels.every((v,i)=>i%4===2?v===1:v===0),`${setting.name} stale ray acceptance`);}
      else{
        assert(rejected===0,`${setting.name} frame rejected`);
        for(let j=0;j<expected.length;j++){const error=Math.abs(actual[BASE+j]-expected[j]);assert(Number.isFinite(error)&&error<=.00002+.000002*Math.abs(expected[j]),`${setting.name} packet ${j}: ${error}`);maxError=Math.max(maxError,error);}
        for(let j=0;j<gpuPixels.length;j++)if(gpuPixels[j]!==cpuPixels[j])mismatches++;
        assert(mismatches===0,`${setting.name} shadow mask mismatch ${mismatches}`);
        for(let j=0;j<SIZE*SIZE;j++){shadows[0]+=gpuPixels[j*4];shadows[1]+=gpuPixels[j*4+1];distinct+=gpuPixels[j*4]!==gpuPixels[j*4+1]?1:0;}
        assert(shadows.every(v=>v>10)&&distinct>50,'two distinct actual mesh shadows missing');display('gpu',gpuPixels);display('cpu',cpuPixels);
      }
      cases.push({name:setting.name,rejected,maxError,mismatches,shadows,distinct,fullTriangles:plan.triCount});
      geometry.release(pub);pose.release(current);for(const b of reads)b.destroy();
    }
    await refit.dispose();await geometry.dispose();await pose.dispose();
    assert(errors.length===0,errors.join('; '));
    return {adapter:{vendor:adapter.info.vendor,architecture:adapter.info.architecture,device:adapter.info.device,description:adapter.info.description},
      cases,gpuErrors:errors,geometryOwnership:geometry.resourceState};
  }finally{
    if(active)for(const owner of [refit,geometry,pose])try{owner?.abort(active.encoder);}catch{}
    for(const owner of [refit,geometry,pose])try{await owner?.dispose();}catch{}
    for(const b of buffers)b.destroy();device.destroy();
  }
}
if(typeof document!=='undefined'&&document.getElementById('run'))document.getElementById('run').addEventListener('click',async()=>{
  const button=document.getElementById('run'),result=document.getElementById('result');button.disabled=true;result.textContent='Running real GPU pose -> full BVH -> shared ray query...';
  try{result.textContent=JSON.stringify(await runRefitQa(),null,2);}catch(error){result.textContent=`FAIL: ${error.message}`;console.error(error);}finally{button.disabled=false;}
});
