import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {PNG} from 'pngjs';
import {createOpticalLabMotionHost} from './helpers/optical-lab-motion-host.mjs';
import {loadOpticalLabMotionFrames} from './helpers/optical-lab-motion-frames.mjs';
import {createOpticalEvidenceReader} from './helpers/optical-evidence-reader.mjs';
import {createWebGPUApertureTransport} from '../rhi/webgpu-aperture-transport.mjs';
import {createWebGPUDofOwner} from '../rhi/webgpu-dof-owner.mjs';
import {createSpecularPlanarSources} from '../shaders/webgpu/specular-planar-sources.mjs';
import {createGlossyOpticalEligibility} from '../shaders/webgpu/glossy-optical-eligibility.mjs';
import {createAdditiveDofCompositeWGSL} from '../shaders/webgpu/dof-additive-composite.mjs';
import {createOpticalHybridCompositeWGSL} from '../shaders/webgpu/optical-hybrid-composite.mjs';
import {planOpticalGeometryDemand,planOpticalGeometryTransition} from '../engine/render/optical-geometry-demand.mjs';
import {packPlanarOpticalFaces} from '../engine/render/planar-optical-faces.mjs';
import {packAperturePixelFrame} from '../engine/render/aperture-pixel-samples.mjs';
import {decodeHalf} from './dof-prefilter-gpu.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';

const W=512,H=320,N=W*H,sha=b=>createHash('sha256').update(b).digest('hex');
const unpackCode=`
struct Tile { rect:vec4u, optics:vec4f, };
@group(0) @binding(0) var<storage,read> sources:array<vec4f>;
@group(0) @binding(1) var<uniform> tile:Tile;
@group(0) @binding(2) var specular:texture_2d<f32>;
@group(0) @binding(3) var finalColor:texture_2d<f32>;
@group(0) @binding(4) var primary:texture_storage_2d<rgba32float,read>;
@group(0) @binding(5) var baseOut:texture_storage_2d<rgba16float,write>;
@group(0) @binding(6) var reflectionOut:texture_storage_2d<rgba16float,write>;
@group(0) @binding(7) var reflectionDepth:texture_storage_2d<rgba32float,write>;
@group(0) @binding(8) var statusOut:texture_storage_2d<rgba32float,write>;
@group(0) @binding(9) var<storage,read> glossy:array<vec4f>;
@compute @workgroup_size(8,8) fn unpackMain(@builtin(global_invocation_id) gid:vec3u){
 if(any(gid.xy>=tile.rect.zw)){return;}
 let pixel=vec2i(tile.rect.xy+gid.xy);let record=gid.y*tile.rect.z+gid.x;let i=record*4u;
 let original=textureLoad(finalColor,pixel,0);let spec=textureLoad(specular,pixel,0);
 var status=sources[i+2u].w;
 var base=original.rgb;var reflected=vec3f(0.0);var distance=tile.optics.x;
 if(status>=0.0&&any(abs(sources[i+2u].rgb-spec.rgb)>vec3f(.003)+abs(spec.rgb)*.002)){status=4.0;}
 if(status>=0.0&&status<4.0&&(glossy[record].x!=1.0||glossy[record].y!=0.0)){status=3.0;}
 if(status==1.0){
   base=sources[i].rgb;reflected=sources[i+1u].rgb;distance=sources[i+1u].w;
 }
 textureStore(baseOut,pixel,vec4f(base,original.a));
 textureStore(reflectionOut,pixel,vec4f(reflected,original.a));
 textureStore(reflectionDepth,pixel,vec4f(0.0,0.0,0.0,distance));
 textureStore(statusOut,pixel,vec4f(status,sources[i+3u].w,textureLoad(primary,pixel).w,distance));
}`;
const sumCode=`
@group(0) @binding(0) var base:texture_2d<f32>;
@group(0) @binding(1) var reflection:texture_2d<f32>;
@group(0) @binding(2) var original:texture_2d<f32>;
@group(0) @binding(3) var result:texture_storage_2d<rgba16float,write>;
@compute @workgroup_size(8,8) fn sumMain(@builtin(global_invocation_id) gid:vec3u){
 if(any(gid.xy>=textureDimensions(result))){return;}let p=vec2i(gid.xy);
 textureStore(result,p,vec4f(textureLoad(base,p,0).rgb+textureLoad(reflection,p,0).rgb,textureLoad(original,p,0).a));
}`;

function boxFaces(bytes,count) {
  const faces=[],dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
  for(let b=0;b<count;b++) {
    const at=b*96,vec=o=>[0,1,2].map(i=>bytes.readFloatLE(at+o+i*4));
    const c=vec(0),axes=[16,32,48].map(o=>{const a=vec(o);return a.map(v=>v/Math.hypot(...a));});
    const h=[12,28,44].map(o=>bytes.readFloatLE(at+o));
    assert.ok(axes.flat().every(Number.isFinite)&&h.every(v=>v>0));
    assert.ok([dot(axes[0],axes[1]),dot(axes[0],axes[2]),dot(axes[1],axes[2])].every(v=>Math.abs(v)<1e-5));
    for(let axis=0;axis<3;axis++)for(const sign of[-1,1]) {
      const n=axes[axis].map(v=>v*sign),other=[0,1,2].filter(i=>i!==axis);
      faces.push({center:c.map((v,i)=>v+n[i]*h[axis]),normal:n,tangentX:axes[other[0]],tangentY:axes[other[1]],
        halfExtent:[h[other[0]],h[other[1]]],normalBias:.01,positionTolerance:.001});
    }
  }
  return faces;
}

/** Frozen real Lab image candidate; not ordinary browser, motion or FPS. */
export async function run([dawn,output,cameraCase='downward']) {
  assert.ok(isAbsolute(dawn)&&isAbsolute(output)&&['authored','downward'].includes(cameraCase));await mkdir(output);
  const pins={},save=async(name,value,compress=false)=>{
    const raw=typeof value==='string'?Buffer.from(value):Buffer.from(value.buffer??value,value.byteOffset??0,value.byteLength??value.length);
    const stored=compress?gzipSync(raw,{level:1}):raw,file=name+(compress?'.gz':'');await writeFile(join(output,file),stored,{flag:'wx'});
    pins[name]={file,compressed:compress,bytes:raw.length,sha256:sha(raw),storedBytes:stored.length,storedSha256:sha(stored)};
  };
  for(const p of['tools/planar-dof-lab-gpu.mjs','shaders/webgpu/specular-planar-sources.mjs','shaders/webgpu/planar-optical-source.mjs',
    'shaders/webgpu/dof-additive-composite.mjs','engine/render/planar-optical-faces.mjs','rhi/webgpu-dof-owner.mjs',
    'rhi/webgpu-aperture-transport.mjs','tools/helpers/optical-lab-motion-host.mjs','shaders/webgpu/ray-scene.js',
    'engine/render/optical-geometry-demand.mjs','shaders/webgpu/optical-hybrid-composite.mjs','shaders/webgpu/glossy-optical-eligibility.mjs'])
    await save('source-'+p.replaceAll('/','__')+'.txt',await readFile(new URL('../'+p,import.meta.url)));
  const fixture=await loadOpticalLabMotionFrames(),authored=fixture.frames[cameraCase==='authored'?15:63],uniform=Buffer.from(authored.uniform);
  if(cameraCase==='downward') {
    const a=20*Math.PI/180;
    for(const [word,values]of[[72,[0,-Math.sin(a),Math.cos(a)]],[80,[0,Math.cos(a),Math.sin(a)]]])values.forEach((v,i)=>uniform.writeFloatLE(v,(word+i)*4));
  }
  const scene=await createOpticalEvidenceReader(new URL('../docs/evidence/optical-scheduling-lab-20261108/',import.meta.url));
  const boxes=await scene.readArtifact('executed-binding6.bin'),boxCount=Math.round(uniform.readFloatLE(31*4));
  assert.ok(boxCount>0&&boxCount<=8);const faces=boxFaces(boxes,boxCount),facePacket=packPlanarOpticalFaces(faces);
  await save('faces.json',JSON.stringify(faces));await save('faces.bin',facePacket);await save('uniform.bin',uniform);
  const f=word=>uniform.readFloatLE(word*4),v=word=>[f(word),f(word+1),f(word+2)];
  const bvh=authored.buildBvh(),bounds=[{min:Array.from(bvh.subarray(0,3)),max:Array.from(bvh.subarray(4,7))}];
  const spheres=await scene.readArtifact('executed-binding1.bin'),lights=await scene.readArtifact('executed-binding12.bin');
  for(let i=0;i<f(27);i++){const center=[0,1,2].map(c=>spheres.readFloatLE(i*64+c*4)),r=spheres.readFloatLE(i*64+12);bounds.push({min:center.map(x=>x-r),max:center.map(x=>x+r)});}
  for(let i=0;i<f(90);i++){const a=[0,1,2].map(c=>lights.readFloatLE(i*48+c*4)),b=[0,1,2].map(c=>lights.readFloatLE(i*48+16+c*4)),r=lights.readFloatLE(i*48+12);bounds.push({min:a.map((x,c)=>Math.min(x,b[c])-r),max:a.map((x,c)=>Math.max(x,b[c])+r)});}
  const camera={width:W,height:H,position:v(4),forward:v(72),right:v(76),up:v(80),fov:f(7),apertureDiameter:f(10),focusDistance:f(11),ySign:-1};
  const core=planOpticalGeometryDemand({camera,bounds}),transition=planOpticalGeometryTransition({plan:core,transitionPixels:16});
  const selected=p=>transition.words[Math.floor(Math.floor(p/W)/8)*(W/8)+Math.floor((p%W)/8)]===1;
  await save('selection.json',JSON.stringify({camera,bounds,coreTiles:core.selectedTiles,physicalTiles:transition.selectedTiles}));await save('demand.bin',transition.words);await save('weights.bin',transition.weights);
  const api=await import(pathToFileURL(dawn).href);Object.assign(globalThis,api.globals);
  const result=await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance',forceFallbackAdapter:false});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice({requiredLimits:{maxStorageTexturesPerShaderStage:7}}),resources=[],errors=[],records=new Map();
    let host,transport,ticket,submitted=false,closing=false,scoped=false,failure;const owners=[],openOwners=new Set();
    const onError=e=>errors.push(e.error.message);device.addEventListener('uncapturederror',onError);
    device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(info.message);});
    const proxy=new Proxy(device,{get(target,key){if(key==='createBuffer')return d=>{const b=target.createBuffer(d);const match=/^optical-(specular|glossy)-tile-records$/.exec(d.label??'');if(match)records.set(match[1],b);return b;};const v=Reflect.get(target,key,target);return typeof v==='function'?v.bind(target):v;}});
    const own=r=>(resources.push(r),r),ub=GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST;
    const buffer=(v,usage)=>{const b=own(device.createBuffer({size:typeof v==='number'?v:v.byteLength,usage}));if(typeof v!=='number')device.queue.writeBuffer(b,0,v);return b;};
    const readback=n=>buffer(n,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
    const texture=format=>own(device.createTexture({size:[W,H],format,usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_SRC|GPUTextureUsage.COPY_DST}));
    const map=async b=>{await b.mapAsync(GPUMapMode.READ);try{return Buffer.from(new Uint8Array(b.getMappedRange()));}finally{b.unmap();}};
    const compile=async(name,code,entryPoint,layout='auto')=>{await save(name+'.wgsl',code);const module=device.createShaderModule({code});assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error').map(m=>m.message),[]);return device.createComputePipelineAsync({layout,compute:{module,entryPoint}});};
    const group=(layout,entries)=>device.createBindGroup({layout,entries:entries.map((resource,binding)=>({binding,resource}))});
    const copy=(encoder,t,b,stride=8)=>encoder.copyTextureToBuffer({texture:t},{buffer:b,bytesPerRow:W*stride},[W,H]);
    const check=async()=>{await device.queue.onSubmittedWorkDone();const e=await device.popErrorScope();scoped=false;assert.equal(e,null,e?.message);assert.deepEqual(errors,[]);device.pushErrorScope('validation');scoped=true;};
    try {
      device.pushErrorScope('validation');scoped=true;
      host=await createOpticalLabMotionHost({device,save:async()=>{},indices:fixture.indices,vertexCount:65691});const {h,params}=host,ray=h.ray;
      transport=createWebGPUApertureTransport({device:proxy,h,params,sceneLayout:host.sceneLayout,capacity:[128,128],bindingCache:true,features:{reflections:true,glossy:true},saveSource:(name,code)=>save('transport-'+name+'.wgsl',code)});await transport.prepare({enabled:true});
      const primary=['rgba32float','rgba16float','rgba16float','rgba16float'].map(texture),colors=Object.fromEntries(['lit','temp','scratch'].map(k=>[k,texture('rgba16float')]));
      const base=texture('rgba16float'),reflected=texture('rgba16float'),refDepth=texture('rgba32float'),status=texture('rgba32float');
      const baseline=texture('rgba16float'),baseFiltered=texture('rgba16float'),refFiltered=texture('rgba16float'),candidate=texture('rgba16float'),physical=texture('rgba32float'),sparsePhysical=texture('rgba32float'),hybrid=texture('rgba16float');
      const demand=own(device.createTexture({size:[W/8,H/8],format:'r32uint',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}));device.queue.writeTexture({texture:demand},new Uint32Array(N/64).fill(1),{bytesPerRow:W/8*4},[W/8,H/8]);
      const fullTile=buffer(new Uint32Array([0,0,W,H]),ub),tiles=[];let offset=0;
      for(let y=0;y<H;y+=128)for(let x=0;x<W;x+=128){const tile=[x,y,Math.min(128,W-x),Math.min(128,H-y)],words=new Uint8Array(32);new Uint32Array(words.buffer).set(tile);new Float32Array(words.buffer)[4]=uniform.readFloatLE(44);
        tiles.push({tile,tileBuffer:buffer(new Uint32Array(tile),ub),unpackBuffer:buffer(words,ub),offset});offset+=tile[2]*tile[3]*64;}
      const compact=createSpecularPlanarSources({h,params});await save('compact-manifest.json',JSON.stringify(compact.manifest));
      const out=buffer(1024**2,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC),facesBuffer=buffer(facePacket,ub),compactRead=readback(N*64);
      const outLayout=device.createBindGroupLayout({entries:[{binding:15,visibility:GPUShaderStage.COMPUTE,buffer:{type:'storage'}}]});
      const recordLayout=device.createBindGroupLayout({entries:[{binding:0,visibility:GPUShaderStage.COMPUTE,buffer:{type:'read-only-storage'}},{binding:1,visibility:GPUShaderStage.COMPUTE,buffer:{type:'uniform',minBindingSize:16}},{binding:2,visibility:GPUShaderStage.COMPUTE,buffer:{type:'uniform',minBindingSize:3088}}]});
      const compactPipeline=await compile('compact',compact.code,compact.entryPoint,device.createPipelineLayout({bindGroupLayouts:[host.sceneLayout,outLayout,recordLayout]}));
      const outGroup=device.createBindGroup({layout:outLayout,entries:[{binding:15,resource:{buffer:out}}]});
      const compactGroups=tiles.map(t=>group(recordLayout,[{buffer:records.get('specular')},{buffer:t.tileBuffer},{buffer:facesBuffer}]));
      const glossy=createGlossyOpticalEligibility({h,params}),glossyOut=buffer(128*128*16,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC),glossyRead=readback(N*16);
      await save('glossy-manifest.json',JSON.stringify(glossy.manifest));
      const glossyPipeline=await compile('glossy-eligibility',glossy.code,glossy.entryPoint,device.createPipelineLayout({bindGroupLayouts:[host.sceneLayout,outLayout,recordLayout]}));
      const glossyOutGroup=device.createBindGroup({layout:outLayout,entries:[{binding:15,resource:{buffer:glossyOut}}]});
      const glossyGroups=tiles.map(t=>group(recordLayout,[{buffer:records.get('glossy')},{buffer:t.tileBuffer},{buffer:facesBuffer}]));
      const unpack=await compile('unpack',unpackCode,'unpackMain');
      const unpackGroups=tiles.map(t=>group(unpack.getBindGroupLayout(0),[{buffer:out},{buffer:t.unpackBuffer},colors.temp.createView(),colors.scratch.createView(),primary[0].createView(),base.createView(),reflected.createView(),refDepth.createView(),status.createView(),{buffer:glossyOut}]));
      const factories={prefilter:ray.createRayDofCoherentPrefilterWGSL,reduce:ray.createRayDofCoherentReduceWGSL,gather:ray.createRayDofSplitGatherWGSL,coarseGather:ray.createRayDofSplitCoarseGatherWGSL,reconstruct:ray.createRayDofSplitReconstructWGSL,composite:ray.createRayDofCompositeWGSL};
      for(const [name,factory]of Object.entries(factories)){const code=factory();await save('dof-'+name+'.wgsl',code);factories[name]=()=>code;}
      const normalDof=createWebGPUDofOwner({device,coherent:true,split:true,shaderFactories:factories});owners.push(normalDof);await normalDof.prepare({enabled:true});
      const additiveCode=createAdditiveDofCompositeWGSL({h});await save('additive-composite.wgsl',additiveCode);
      const additiveDof=createWebGPUDofOwner({device,coherent:true,split:true,shaderFactories:{...factories,composite:()=>additiveCode}});owners.push(additiveDof);await additiveDof.prepare({enabled:true});
      const sum=await compile('sum',sumCode,'sumMain'),sumGroup=group(sum.getBindGroupLayout(0),[baseFiltered.createView(),refFiltered.createView(),colors.scratch.createView(),candidate.createView()]);
      const sharpRead=readback(N*8),g0Read=readback(N*16),baseRead=readback(N*8),refRead=readback(N*8),refDepthRead=readback(N*16),statusRead=readback(N*16);
      const baselineRead=readback(N*8),candidateRead=readback(N*8),sampleRead=readback(N*8),refFilterRead=readback(N*8);
      let encoder=device.createCommandEncoder();ticket=host.encodeFrame({encoder,frame:{...authored,uniform}});device.queue.submit([encoder.finish()]);submitted=true;await ticket.afterSubmit();
      const centerPacket=buffer(packAperturePixelFrame({sampleIndex:0,count:64,seed:0,enabled:true}),ub);
      const common=(e,sequenceBuffer,center)=>({encoder:e,sceneGroup:ticket.sceneGroup,primary,colors,demand,sequenceBuffer,center,primaryOwner:'ray-aperture',lateRaster:false});
      encoder=device.createCommandEncoder();let frame=common(encoder,centerPacket,true),primaryTicket=transport.encodePrimary({...frame,tileBuffer:fullTile});
      for(const [i,t]of tiles.entries()){
        transport.encodeSample({...frame,...t,primaryTicket});let p=encoder.beginComputePass();p.setPipeline(compactPipeline);p.setBindGroup(0,ticket.sceneGroup);p.setBindGroup(1,outGroup);p.setBindGroup(2,compactGroups[i]);p.dispatchWorkgroups(Math.ceil(t.tile[2]/8),Math.ceil(t.tile[3]/8));p.end();
        encoder.copyBufferToBuffer(out,0,compactRead,t.offset,t.tile[2]*t.tile[3]*64);
        p=encoder.beginComputePass();p.setPipeline(glossyPipeline);p.setBindGroup(0,ticket.sceneGroup);p.setBindGroup(1,glossyOutGroup);p.setBindGroup(2,glossyGroups[i]);p.dispatchWorkgroups(Math.ceil(t.tile[2]/8),Math.ceil(t.tile[3]/8));p.end();
        encoder.copyBufferToBuffer(glossyOut,0,glossyRead,t.offset/4,t.tile[2]*t.tile[3]*16);
        p=encoder.beginComputePass();p.setPipeline(unpack);p.setBindGroup(0,unpackGroups[i]);p.dispatchWorkgroups(Math.ceil(t.tile[2]/8),Math.ceil(t.tile[3]/8));p.end();
      }
      copy(encoder,colors.scratch,sharpRead);copy(encoder,primary[0],g0Read,16);copy(encoder,base,baseRead);copy(encoder,reflected,refRead);copy(encoder,refDepth,refDepthRead,16);copy(encoder,status,statusRead,16);
      device.queue.submit([encoder.finish()]);await check();
      const sharp=await map(sharpRead),g0=await map(g0Read),rawCompact=await map(compactRead),baseRaw=await map(baseRead),refRaw=await map(refRead),refDepthRaw=await map(refDepthRead),statuses=await map(statusRead),glossyRaw=await map(glossyRead);
      await save('tiles.json',JSON.stringify(tiles.map(({tile,offset})=>({tile,offset}))));
      for(const [name,data]of Object.entries({'sharp.bin':sharp,'primary.bin':g0,'compact.bin':rawCompact,'base.bin':baseRaw,'reflection.bin':refRaw,'reflection-depth.bin':refDepthRaw,'status.bin':statuses,'glossy-eligibility.bin':glossyRaw}))await save(name,data,true);
      const counts={};let maxSplitError=0,certified=0,maxVirtualDifference=0,uncoveredUnsupported=0;
      for(const t of tiles)for(let q=0;q<t.tile[2]*t.tile[3];q++){
        const pixel=(t.tile[1]+Math.floor(q/t.tile[2]))*W+t.tile[0]+q%t.tile[2],at=t.offset+q*64,s=rawCompact.readFloatLE(at+44),state=statuses.readFloatLE(pixel*16);
        assert.ok([-1,0,1,2].includes(s));assert.ok([-1,0,1,2,3].includes(state),'canonical Specular source mismatch');counts[state]=(counts[state]??0)+1;
        const applied=glossyRaw.readFloatLE(t.offset/4+q*16+4);assert.ok(applied===0||applied===1);if(state===1)assert.equal(applied,0);
        if(state>=2&&!selected(pixel))uncoveredUnsupported++;
        for(let i=0;i<16;i++)assert.ok(Number.isFinite(rawCompact.readFloatLE(at+i*4)));
        for(let c=0;c<3;c++){
          const b=decodeHalf(baseRaw.readUInt16LE(pixel*8+c*2)),r=decodeHalf(refRaw.readUInt16LE(pixel*8+c*2)),original=decodeHalf(sharp.readUInt16LE(pixel*8+c*2));assert.ok(b>=0&&r>=0);
          const error=Math.abs(b+r-original);maxSplitError=Math.max(maxSplitError,error);assert.ok(error<=.003+Math.abs(original)*.002);
        }
        if(state===1){certified++;const a=rawCompact.readFloatLE(at+60);assert.ok(a>=0&&a<=1);assert.equal(refDepthRaw.readFloatLE(pixel*16+12),rawCompact.readFloatLE(at+28));maxVirtualDifference=Math.max(maxVirtualDifference,Math.abs(refDepthRaw.readFloatLE(pixel*16+12)-g0.readFloatLE(pixel*16+12)));}
        assert.equal(baseRaw.readUInt16LE(pixel*8+6),sharp.readUInt16LE(pixel*8+6));assert.equal(refRaw.readUInt16LE(pixel*8+6),sharp.readUInt16LE(pixel*8+6));
      }
      assert.ok(certified>1000&&maxVirtualDifference>1);
      const optics={enabled:true,inputRect:[0,0,W,H],mode:3,seed:0,apertureDiameter:uniform.readFloatLE(40),focusDistance:uniform.readFloatLE(44),fovScale:Math.tan(uniform.readFloatLE(28)*Math.PI/360)};
      encoder=device.createCommandEncoder();for(const owner of owners){owner.beginFrame();openOwners.add(owner);}
      assert.equal(normalDof.encodeView({...optics,key:'baseline',encoder,depth:primary[0],color:colors.scratch,target:baseline}),true);
      assert.equal(normalDof.encodeView({...optics,key:'base',encoder,depth:primary[0],color:base,target:baseFiltered}),true);
      assert.equal(additiveDof.encodeView({...optics,key:'reflection',encoder,depth:refDepth,color:reflected,target:refFiltered}),true);
      let p=encoder.beginComputePass();p.setPipeline(sum);p.setBindGroup(0,sumGroup);p.dispatchWorkgroups(W/8,H/8);p.end();
      copy(encoder,baseline,baselineRead);copy(encoder,candidate,candidateRead);copy(encoder,refFiltered,refFilterRead);device.queue.submit([encoder.finish()]);for(const owner of owners){owner.afterSubmit();openOwners.delete(owner);}await check();
      const baselineRaw=await map(baselineRead),candidateRaw=await map(candidateRead);await save('baseline.bin',baselineRaw,true);await save('candidate.bin',candidateRaw,true);await save('reflection-filtered.bin',await map(refFilterRead),true);
      // The reference traces fresh lens rays and all transport; no reuse of final HDR.
      const mean=new Float64Array(N*3);let referenceSamplePins=[];
      for(let sampleIndex=0;sampleIndex<64;sampleIndex++){
        const packet=buffer(packAperturePixelFrame({sampleIndex,count:64,seed:0,enabled:true}),ub);encoder=device.createCommandEncoder();frame=common(encoder,packet,false);primaryTicket=transport.encodePrimary({...frame,tileBuffer:fullTile});for(const t of tiles)transport.encodeSample({...frame,...t,primaryTicket});copy(encoder,colors.scratch,sampleRead);device.queue.submit([encoder.finish()]);await device.queue.onSubmittedWorkDone();
        const raw=await map(sampleRead);for(let pixel=0;pixel<N;pixel++)for(let c=0;c<3;c++){const value=decodeHalf(raw.readUInt16LE(pixel*8+c*2));assert.ok(Number.isFinite(value));mean[pixel*3+c]+=value/64;}
        if([0,31,63].includes(sampleIndex)){await save(`physical-sample${sampleIndex}.bin`,raw,true);referenceSamplePins.push(sha(raw));}
      }
      const physicalRaw=Buffer.alloc(N*16);for(let i=0;i<N;i++){for(let c=0;c<3;c++)physicalRaw.writeFloatLE(mean[i*3+c],i*16+c*4);physicalRaw.writeFloatLE(64,i*16+12);}
      await save('physical-mean.bin',physicalRaw,true);device.queue.writeTexture({texture:physical},physicalRaw,{bytesPerRow:W*16},[W,H]);
      const metrics=data=>{let square=0,max=0;for(let i=0;i<N;i++)for(let c=0;c<3;c++){const error=Math.abs(decodeHalf(data.readUInt16LE(i*8+c*2))-mean[i*3+c]);square+=error*error;max=Math.max(max,error);}return {rmse:Math.sqrt(square/(N*3)),max};};
      // Real sparse transport, not a mask painted from the dense color oracle.
      const sparseDemand=own(device.createTexture({size:[W/8,H/8],format:'r32uint',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}));
      device.queue.writeTexture({texture:sparseDemand},transition.words,{bytesPerRow:W/8*4},[W/8,H/8]);
      const activeTiles=tiles.filter(t=>{for(let y=t.tile[1];y<t.tile[1]+t.tile[3];y+=8)for(let x=t.tile[0];x<t.tile[0]+t.tile[2];x+=8)if(selected(y*W+x))return true;return false;});
      const sparseMean=new Float64Array(N*3);
      for(let sampleIndex=0;sampleIndex<64;sampleIndex++){
        const packet=buffer(packAperturePixelFrame({sampleIndex,count:64,seed:0,enabled:true}),ub);encoder=device.createCommandEncoder();frame={...common(encoder,packet,false),demand:sparseDemand};primaryTicket=transport.encodePrimary({...frame,tileBuffer:fullTile});for(const t of activeTiles)transport.encodeSample({...frame,...t,primaryTicket});copy(encoder,colors.scratch,sampleRead);device.queue.submit([encoder.finish()]);await device.queue.onSubmittedWorkDone();
        const raw=await map(sampleRead);for(let pixel=0;pixel<N;pixel++)if(selected(pixel))for(let c=0;c<3;c++)sparseMean[pixel*3+c]+=decodeHalf(raw.readUInt16LE(pixel*8+c*2))/64;
      }
      const sparseRaw=Buffer.alloc(N*16);let selectedPixels=0;
      for(let i=0;i<N;i++)if(selected(i)){selectedPixels++;for(let c=0;c<3;c++){assert.equal(sparseMean[i*3+c],mean[i*3+c]);sparseRaw.writeFloatLE(sparseMean[i*3+c],i*16+c*4);}sparseRaw.writeFloatLE(64,i*16+12);}
      await save('sparse-physical-mean.bin',sparseRaw,true);device.queue.writeTexture({texture:sparsePhysical},sparseRaw,{bytesPerRow:W*16},[W,H]);
      const weights=own(device.createTexture({size:transition.weightSize,format:'r32float',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}));device.queue.writeTexture({texture:weights},transition.weights,{bytesPerRow:transition.weightSize[0]*4},transition.weightSize);
      const blendLayout=device.createBindGroupLayout({entries:[...[0,1,2].map(binding=>({binding,visibility:GPUShaderStage.COMPUTE,texture:{sampleType:binding===1?'float':'unfilterable-float'}})),{binding:3,visibility:GPUShaderStage.COMPUTE,storageTexture:{access:'write-only',format:'rgba16float'}}]});
      const blend=await compile('hybrid',createOpticalHybridCompositeWGSL(),'opticalHybridCompositeMain',device.createPipelineLayout({bindGroupLayouts:[blendLayout]}));
      encoder=device.createCommandEncoder();p=encoder.beginComputePass();p.setPipeline(blend);p.setBindGroup(0,group(blendLayout,[sparsePhysical.createView(),candidate.createView(),weights.createView(),hybrid.createView()]));p.dispatchWorkgroups(W/8,H/8);p.end();copy(encoder,hybrid,candidateRead);device.queue.submit([encoder.finish()]);await check();
      const hybridRaw=await map(candidateRead);await save('hybrid.bin',hybridRaw,true);
      for(let i=0;i<N;i++)assert.equal(candidateRaw.readUInt16LE(i*8+6),sharp.readUInt16LE(i*8+6));
      const transfer=h.builder.functionRange(ray.createRayFinishToneWGSL(),'displayTransfer').text;
      const display=texture('rgba8unorm'),pngRead=readback(N*4),displayCode=`@group(0) @binding(0) var image:texture_2d<f32>;\n@group(0) @binding(1) var output:texture_storage_2d<rgba8unorm,write>;\n${transfer}\n@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) gid:vec3u){if(any(gid.xy>=textureDimensions(output))){return;}textureStore(output,vec2i(gid.xy),vec4f(displayTransfer(textureLoad(image,vec2i(gid.xy),0).rgb),1.0));}`;
      const displayLayout=device.createBindGroupLayout({entries:[{binding:0,visibility:GPUShaderStage.COMPUTE,texture:{sampleType:'unfilterable-float'}},{binding:1,visibility:GPUShaderStage.COMPUTE,storageTexture:{access:'write-only',format:'rgba8unorm'}}]});
      const displayPipeline=await compile('display',displayCode,'main',device.createPipelineLayout({bindGroupLayouts:[displayLayout]}));
      for(const [name,image]of[['baseline',baseline],['candidate',candidate],['physical',physical],['hybrid',hybrid]]){encoder=device.createCommandEncoder();p=encoder.beginComputePass();p.setPipeline(displayPipeline);p.setBindGroup(0,group(displayLayout,[image.createView(),display.createView()]));p.dispatchWorkgroups(W/8,H/8);p.end();copy(encoder,display,pngRead,4);device.queue.submit([encoder.finish()]);await device.queue.onSubmittedWorkDone();const png=new PNG({width:W,height:H});png.data=await map(pngRead);await save(name+'.png',PNG.sync.write(png));}
      await check();for(const owner of owners)await owner.dispose();await transport.dispose();await host.dispose();
      return {executionPassed:true,cameraCase,width:W,height:H,samples:64,counts,certified,maxSplitError,maxVirtualDifference,uncoveredUnsupported,selectedPixels,baseline:metrics(baselineRaw),candidate:metrics(candidateRaw),hybrid:metrics(hybridRaw),referenceSamplePins,errors,
        adapter:Object.fromEntries(['vendor','architecture','device','description'].map(k=>[k,adapter.info[k]])),hostAfter:host.getStatus(),transportAfter:transport.getStatus(),dofAfter:owners.map(o=>o.getStatus()),
        ordinaryAccepted:false,qualityAccepted:false,performanceAccepted:false,scope:'Frozen full Lab image with finite planar Specular source split and additive optical layer. Unsupported paths remain explicit; not complete occlusion, all methods, motion, native or FPS.'};
    } catch(error){failure=error;throw error;}
    finally {
      const cleanup=[];
      if(ticket&&!submitted)try{ticket.discard();}catch(e){cleanup.push(e);}
      try{await device.queue.onSubmittedWorkDone();}catch(e){cleanup.push(e);}
      for(const owner of openOwners)try{owner.discardFrame();}catch(e){cleanup.push(e);}
      for(const child of [...owners,transport,host])try{await child?.dispose();}catch(e){cleanup.push(e);}
      if(scoped)try{await device.popErrorScope();}catch(e){cleanup.push(e);}
      for(const r of resources.reverse())try{r.destroy();}catch(e){cleanup.push(e);}
      closing=true;try{device.destroy();}catch(e){cleanup.push(e);}device.removeEventListener('uncapturederror',onError);
      if(cleanup.length)throw new AggregateError(failure?[failure,...cleanup]:cleanup,'Planar image cleanup');
    }
  });
  await writeFile(join(output,'report.json'),JSON.stringify({...result,pins},null,2),{flag:'wx'});return result;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await run(process.argv.slice(2));
