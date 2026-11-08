import {createSpecularPlanarSources} from '../shaders/webgpu/specular-planar-sources.mjs';
import {createGlossyOpticalEligibility} from '../shaders/webgpu/glossy-optical-eligibility.mjs';

/** Isolated per-lens source exporter. Caller owns scene records, immutable tile
 * packets, outputs and submission. Read records after shading, before slot reuse.
 * Unsupported paths remain composed in base, with an explicit status, not a
 * falsely certified optical guide. Not registered in a shipping render graph. */
export async function createWebGPUPlanarOpticalLayers({device,h,params,sceneLayout,records,facesBuffer,tiles,primary,colors,demand,outputs,saveSource}){
  const owned=new Set();let closed=false,disposal=null;
  const own=r=>(owned.add(r),r),visibility=GPUShaderStage.COMPUTE;
  const destroyOwned=()=>{
    const errors=[];for(const r of [...owned].reverse())try{r.destroy();owned.delete(r);}catch(error){errors.push(error);}
    if(errors.length)throw new AggregateError(errors,'Optical layer scratch destruction');
  };
  const group=(layout,entries)=>device.createBindGroup({layout,entries:entries.map((resource,binding)=>({binding,resource}))});
  const compile=async(name,code,entryPoint,layout='auto')=>{
    await saveSource?.(name,code);const module=device.createShaderModule({code});
    const errors=(await module.getCompilationInfo()).messages.filter(m=>m.type==='error');
    if(errors.length)throw Error(errors.map(m=>m.message).join('\n'));
    return device.createComputePipelineAsync({layout,compute:{module,entryPoint}});
  };
  try{
    const compact=createSpecularPlanarSources({h,params,includeSecondaryGuides:true}),glossy=createGlossyOpticalEligibility({h,params});
    if(compact.manifest.outputStride!==96)throw Error('Secondary optical guide ABI required');
    const out=own(device.createBuffer({size:128*128*96,usage:GPUBufferUsage.STORAGE}));
    const gloss=own(device.createBuffer({size:128*128*16,usage:GPUBufferUsage.STORAGE}));
    const outputLayout=device.createBindGroupLayout({entries:[{binding:15,visibility,buffer:{type:'storage'}}]});
    const recordLayout=device.createBindGroupLayout({entries:[{binding:0,visibility,buffer:{type:'read-only-storage'}},
      {binding:1,visibility,buffer:{type:'uniform',minBindingSize:16}},{binding:2,visibility,buffer:{type:'uniform',minBindingSize:3088}}]});
    const layout=device.createPipelineLayout({bindGroupLayouts:[sceneLayout,outputLayout,recordLayout]});
    const cp=await compile('layer-compact',compact.code,compact.entryPoint,layout),gp=await compile('layer-glossy',glossy.code,glossy.entryPoint,layout);
    const outputGroup=buffer=>device.createBindGroup({layout:outputLayout,entries:[{binding:15,resource:{buffer}}]});
    const cg=outputGroup(out),gg=outputGroup(gloss);
    const recordGroups=tiles.map(t=>['specular','glossy'].map(role=>group(recordLayout,[{buffer:records.get(role)},{buffer:t.tileBuffer},{buffer:facesBuffer}])));
    const code=`
struct Tile { rect:vec4u, };
@group(0) @binding(0) var<storage,read> sources:array<vec4f>;
@group(0) @binding(1) var<storage,read> glossy:array<vec4f>;
@group(0) @binding(2) var<uniform> tile:Tile;
@group(0) @binding(3) var specular:texture_2d<f32>;
@group(0) @binding(4) var finalColor:texture_2d<f32>;
@group(0) @binding(5) var demand:texture_2d<u32>;
@group(0) @binding(6) var baseOut:texture_storage_2d<rgba16float,write>;
@group(0) @binding(7) var reflectionOut:texture_storage_2d<rgba16float,write>;
@group(0) @binding(8) var reflectionHit0:texture_storage_2d<rgba32float,write>;
@group(0) @binding(9) var reflectionHit2:texture_storage_2d<rgba16float,write>;
@group(0) @binding(10) var statusOut:texture_storage_2d<rgba32float,write>;
@compute @workgroup_size(8,8) fn opticalLayersMain(@builtin(global_invocation_id) gid:vec3u){
 if(gid.z!=0u||any(gid.xy>=tile.rect.zw)){return;}
 let pixel=vec2i(tile.rect.xy+gid.xy);let record=gid.y*tile.rect.z+gid.x;let i=record*6u;
 textureStore(baseOut,pixel,vec4f(0.0));textureStore(reflectionOut,pixel,vec4f(0.0));
 textureStore(reflectionHit0,pixel,vec4f(0.0));textureStore(reflectionHit2,pixel,vec4f(0.0));textureStore(statusOut,pixel,vec4f(-1.0));
 if((textureLoad(demand,pixel/8,0).r&1u)==0u){return;}
 let original=textureLoad(finalColor,pixel,0);let spec=textureLoad(specular,pixel,0);
 var status=sources[i+2u].w;
 if(status>=0.0&&any(abs(sources[i+2u].rgb-spec.rgb)>vec3f(.003)+abs(spec.rgb)*.002)){status=4.0;}
 if(status>=0.0&&status<4.0&&(glossy[record].x!=1.0||glossy[record].y!=0.0)){status=3.0;}
 var base=original.rgb;var reflection=vec3f(0.0);
 var h0=vec4f(0.0,0.0,0.0,-1.0);var h2=vec4f(0.0,0.0,0.0,-1.0);
 if(status==1.0){
   base=sources[i].rgb;reflection=sources[i+1u].rgb;
   h0=vec4f(sources[i+4u].xyz,sources[i+1u].w);h2=sources[i+5u];
 }
 textureStore(baseOut,pixel,vec4f(base,original.a));textureStore(reflectionOut,pixel,vec4f(reflection,original.a));
 textureStore(reflectionHit0,pixel,h0);textureStore(reflectionHit2,pixel,h2);
 textureStore(statusOut,pixel,vec4f(status,sources[i].w,sources[i+1u].w,sources[i+3u].w));
}`;
    const up=await compile('layer-unpack',code,'opticalLayersMain');
    const ug=tiles.map(t=>group(up.getBindGroupLayout(0),[{buffer:out},{buffer:gloss},{buffer:t.tileBuffer},colors.temp.createView(),colors.scratch.createView(),demand.createView(),
      outputs.base.createView(),outputs.reflection.createView(),outputs.reflectionHit0.createView(),outputs.reflectionHit2.createView(),outputs.status.createView()]));
    return {
      encodeTile({encoder,sceneGroup,index}){
        if(closed||!Number.isInteger(index)||!tiles[index])throw Error('Live optical tile required');
        const [width,height]=tiles[index].tile.slice(2),dispatch=p=>p.dispatchWorkgroups(Math.ceil(width/8),Math.ceil(height/8));
        for(const [pipeline,output,record]of [[cp,cg,recordGroups[index][0]],[gp,gg,recordGroups[index][1]]]){
          const p=encoder.beginComputePass();p.setPipeline(pipeline);p.setBindGroup(0,sceneGroup);p.setBindGroup(1,output);p.setBindGroup(2,record);dispatch(p);p.end();
        }
        const p=encoder.beginComputePass();p.setPipeline(up);p.setBindGroup(0,ug[index]);dispatch(p);p.end();
      },
      dispose(){
        closed=true;
        if(!disposal){
          const attempt=Promise.resolve().then(()=>device.queue.onSubmittedWorkDone()).then(destroyOwned).catch(error=>{
            if(disposal===attempt)disposal=null;throw error;
          });
          disposal=attempt;
        }
        return disposal;
      },
    };
  }catch(error){try{destroyOwned();}catch(cleanup){throw new AggregateError([error,cleanup],'Optical layer setup cleanup');}throw error;}
}
