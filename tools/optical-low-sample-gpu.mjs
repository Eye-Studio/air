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
import {createApertureTransportGraph} from '../shaders/webgpu/aperture-transport-graph.mjs';
import {createOpticalSampleMomentsWGSL} from '../shaders/webgpu/optical-sample-moments.mjs';
import {createOpticalVarianceFilterWGSL} from '../shaders/webgpu/optical-variance-filter.mjs';
import {createOpticalSpatialVarianceWGSL} from '../shaders/webgpu/optical-spatial-variance.mjs';
import {createWebGPUPlanarOpticalLayers} from '../rhi/webgpu-planar-optical-layers.mjs';
import {createOpticalLayerSumWGSL} from '../shaders/webgpu/optical-layer-sum.mjs';
import {withRadialStrataSampling,restoreRadialStrataSource} from '../shaders/webgpu/aperture-radial-strata.mjs';
import {createOpticalHybridCompositeWGSL} from '../shaders/webgpu/optical-hybrid-composite.mjs';
import {planOpticalGeometryDemand,planOpticalGeometryTransition} from '../engine/render/optical-geometry-demand.mjs';
import {packAperturePixelFrame,sampleAperturePixel} from '../engine/render/aperture-pixel-samples.mjs';
import {sampleApertureRadialStrata} from '../engine/render/aperture-radial-strata.mjs';
import {decodeHalf} from './dof-prefilter-gpu.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';

const W=512,H=320,N=W*H,sha=b=>createHash('sha256').update(b).digest('hex');
export async function run([dawn,output,cameraCase='downward',sampling='radial',uncertainty='empirical',representation='combined']) {
  assert.ok(isAbsolute(dawn)&&isAbsolute(output)&&['authored','downward'].includes(cameraCase)&&['quarter','radial'].includes(sampling)&&['empirical','spatial'].includes(uncertainty)&&['combined','planar'].includes(representation));await mkdir(output);
  const pins={},save=async(name,value,compressed=false)=>{
    const raw=typeof value==='string'?Buffer.from(value):Buffer.from(value.buffer??value,value.byteOffset??0,value.byteLength??value.length);
    const stored=compressed?gzipSync(raw,{level:1}):raw,file=name+(compressed?'.gz':'');await writeFile(join(output,file),stored,{flag:'wx'});
    pins[name]={file,compressed,bytes:raw.length,sha256:sha(raw),storedBytes:stored.length,storedSha256:sha(stored)};
  };
  for(const p of['tools/optical-low-sample-gpu.mjs','shaders/webgpu/optical-sample-moments.mjs','shaders/webgpu/optical-variance-filter.mjs',
    'shaders/webgpu/optical-hybrid-composite.mjs','rhi/webgpu-aperture-transport.mjs','engine/render/aperture-pixel-samples.mjs',
    'tools/helpers/optical-lab-motion-host.mjs','shaders/webgpu/aperture-radial-strata.mjs','engine/render/aperture-radial-strata.mjs',
    'shaders/webgpu/optical-spatial-variance.mjs','rhi/webgpu-planar-optical-layers.mjs','shaders/webgpu/optical-layer-sum.mjs',
    'shaders/webgpu/specular-planar-sources.mjs'])await save('source-'+p.replaceAll('/','__')+'.txt',await readFile(new URL('../'+p,import.meta.url)));
  const archive=await createOpticalEvidenceReader(new URL(`../docs/evidence/planar-layer-images-qualified-20261108/${cameraCase}/`,import.meta.url));
  const prior=JSON.parse(await archive.readArtifact('report.json')),uniform=await archive.readArtifact('uniform.bin');
  const selection=JSON.parse(await archive.readArtifact('selection.json')),core=planOpticalGeometryDemand({camera:selection.camera,bounds:selection.bounds});
  const transition=planOpticalGeometryTransition({plan:core,transitionPixels:16});assert.deepEqual(Buffer.from(transition.words.buffer),await archive.readArtifact('demand.bin'));
  const selected=p=>transition.words[Math.floor(Math.floor(p/W)/8)*(W/8)+Math.floor(p%W/8)]===1;
  const fallbackRaw=await archive.readArtifact('candidate.bin'),reference=await archive.readArtifact('physical-mean.bin');
  await save('input-index.json',archive.indexBytes);await save('uniform.bin',uniform);await save('selection.json',JSON.stringify(selection));await save('demand.bin',transition.words);await save('weights.bin',transition.weights);
  await save('fallback.bin',fallbackRaw,true);await save('reference.bin',reference,true);
  const fixture=await loadOpticalLabMotionFrames(),frame=fixture.frames[cameraCase==='authored'?15:63];
  const api=await import(pathToFileURL(dawn).href);Object.assign(globalThis,api.globals);
  const result=await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance',forceFallbackAdapter:false});assert.ok(adapter&&!adapter.info.isFallbackAdapter&&adapter.features.has('timestamp-query'));
    const device=await adapter.requestDevice({requiredFeatures:['timestamp-query'],requiredLimits:{maxStorageTexturesPerShaderStage:7}});
    const resources=[],errors=[];let host,transport,layerOwner,ticket,submitted=false,scoped=false,closing=false,failure;
    const recordBuffers=new Map();
    const recordDevice=new Proxy(device,{get(target,key){if(key==='createBuffer')return d=>{const b=target.createBuffer(d);const m=/^optical-(specular|glossy)-tile-records$/.exec(d.label??'');if(m)recordBuffers.set(m[1],b);return b;};const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;}});
    const onError=e=>errors.push(e.error.message);device.addEventListener('uncapturederror',onError);device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(info.message);});
    const own=r=>(resources.push(r),r),ub=GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST;
    const buffer=(value,usage)=>{const b=own(device.createBuffer({size:typeof value==='number'?value:value.byteLength,usage}));if(typeof value!=='number')device.queue.writeBuffer(b,0,value);return b;};
    const readback=size=>buffer(size,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
    const map=async b=>{await b.mapAsync(GPUMapMode.READ);try{return Buffer.from(new Uint8Array(b.getMappedRange()));}finally{b.unmap();}};
    const texture=format=>own(device.createTexture({size:[W,H],format,usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_SRC|GPUTextureUsage.COPY_DST}));
    const group=(layout,entries)=>device.createBindGroup({layout,entries:entries.map((resource,binding)=>({binding,resource}))});
    const compile=async(name,code,entryPoint,layout)=>{await save(name+'.wgsl',code);const module=device.createShaderModule({code});assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error').map(m=>m.message),[]);return device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[layout]}),compute:{module,entryPoint}});};
    const copy=(encoder,t,b,stride=16)=>encoder.copyTextureToBuffer({texture:t},{buffer:b,bytesPerRow:W*stride},[W,H]);
    const check=async()=>{await device.queue.onSubmittedWorkDone();const e=await device.popErrorScope();scoped=false;assert.equal(e,null,e?.message);assert.deepEqual(errors,[]);device.pushErrorScope('validation');scoped=true;};
    try {
      device.pushErrorScope('validation');scoped=true;
      host=await createOpticalLabMotionHost({device,save:async()=>{},indices:fixture.indices,vertexCount:65691});const {params}=host,referenceContext=host.h;
      const graph=createApertureTransportGraph({h:referenceContext,params,features:{reflections:true,glossy:true}});
      const expected={'transport-primary.wgsl':graph.primary,'transport-center.wgsl':graph.centerPrimary};for(const role of graph.roles)for(const[name,code]of Object.entries(role.graph.files))expected[`transport-${role.id}-${name}.wgsl`]=code;
      for(const[name,code]of Object.entries(expected))assert.equal((await archive.readArtifact(name)).toString(),code,'frozen reference source drift');
      const h=sampling==='radial'?withRadialStrataSampling(referenceContext):referenceContext;
      const actualGraph=createApertureTransportGraph({h,params,features:{reflections:true,glossy:true}});
      const actual={'transport-primary.wgsl':actualGraph.primary,'transport-center.wgsl':actualGraph.centerPrimary};for(const role of actualGraph.roles)for(const[name,code]of Object.entries(role.graph.files))actual[`transport-${role.id}-${name}.wgsl`]=code;
      for(const[name,code]of Object.entries(actual))assert.equal(sampling==='radial'?restoreRadialStrataSource(code,{h:referenceContext}):code,expected[name],'unqualified transport change outside aperture sampling');
      transport=createWebGPUApertureTransport({device:recordDevice,h,params,sceneLayout:host.sceneLayout,capacity:[128,128],bindingCache:true,features:{reflections:true,glossy:true},saveSource:(name,code)=>save('transport-'+name+'.wgsl',code)});await transport.prepare({enabled:true});
      const primary=['rgba32float','rgba16float','rgba16float','rgba16float'].map(texture),colors=Object.fromEntries(['lit','temp','scratch'].map(k=>[k,texture('rgba16float')]));
      const fallback=texture('rgba16float'),rawHybrid=texture('rgba16float'),filteredHybrid=texture('rgba16float');device.queue.writeTexture({texture:fallback},fallbackRaw,{bytesPerRow:W*8},[W,H]);
      const demand=own(device.createTexture({size:[W/8,H/8],format:'r32uint',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}));device.queue.writeTexture({texture:demand},transition.words,{bytesPerRow:W/8*4},[W/8,H/8]);
      const weights=own(device.createTexture({size:transition.weightSize,format:'r32float',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}));device.queue.writeTexture({texture:weights},transition.weights,{bytesPerRow:transition.weightSize[0]*4},transition.weightSize);
      const tiles=[],fullTile=buffer(new Uint32Array([0,0,W,H]),ub);for(let y=0;y<H;y+=128)for(let x=0;x<W;x+=128){const tile=[x,y,Math.min(128,W-x),Math.min(128,H-y)];let active=false;for(let yy=y;yy<y+tile[3];yy+=8)for(let xx=x;xx<x+tile[2];xx+=8)active||=selected(yy*W+xx);if(active)tiles.push({tile,tileBuffer:buffer(new Uint32Array(tile),ub)});}
      const states=Array.from({length:2},()=>Array.from({length:4},()=>texture('rgba32float'))),filters=[texture('rgba32float'),texture('rgba32float')];
      const visibility=GPUShaderStage.COMPUTE;
      const momentsLayout=device.createBindGroupLayout({entries:[{binding:0,visibility,buffer:{type:'uniform',minBindingSize:32}},
        ...Array.from({length:8},(_,i)=>({binding:i+1,visibility,texture:{sampleType:i===0||i===2?'float':i===7?'uint':'unfilterable-float'}})),
        ...[9,10,11,12].map(binding=>({binding,visibility,storageTexture:{access:'write-only',format:'rgba32float'}}))]});
      const coc=h.builder.functionRange(h.ray.createRayFocusMetadataWGSL(),'thinLensCocRadius').text;
      const moments=await compile('moments',createOpticalSampleMomentsWGSL({thinLensCocSource:coc}),'opticalSampleMomentsMain',momentsLayout);
      const layerStates=representation==='planar'?Array.from({length:2},()=>Array.from({length:2},()=>Array.from({length:4},()=>texture('rgba32float')))):[];
      const layerTargets=representation==='planar'?{base:texture('rgba16float'),reflection:texture('rgba16float'),reflectionHit0:texture('rgba32float'),reflectionHit2:texture('rgba16float'),status:texture('rgba32float')}:null;
      const baseResolved=representation==='planar'?texture('rgba32float'):null,layerSum=representation==='planar'?texture('rgba32float'):null;
      if(layerTargets)layerOwner=await createWebGPUPlanarOpticalLayers({device,h,params,sceneLayout:host.sceneLayout,records:recordBuffers,
        facesBuffer:buffer(await archive.readArtifact('faces.bin'),ub),tiles,primary,colors,demand,outputs:layerTargets,saveSource:(name,code)=>save(name+'.wgsl',code)});
      const sumLayout=device.createBindGroupLayout({entries:[...[0,1].map(binding=>({binding,visibility,texture:{sampleType:'unfilterable-float'}})),{binding:2,visibility,storageTexture:{access:'write-only',format:'rgba32float'}}]});
      const sumPipeline=layerTargets?await compile('layer-sum',createOpticalLayerSumWGSL(),'opticalLayerSumMain',sumLayout):null;
      const filterLayout=device.createBindGroupLayout({entries:[{binding:0,visibility,buffer:{type:'uniform',minBindingSize:32}},...[1,2,3,4,5,6].map(binding=>({binding,visibility,texture:{sampleType:binding===6?'uint':'unfilterable-float'}})),{binding:7,visibility,storageTexture:{access:'write-only',format:'rgba32float'}}]});
      const filter=await compile('filter',createOpticalVarianceFilterWGSL(),'opticalVarianceFilterMain',filterLayout);
      const proxy=texture('rgba32float');
      const proxyLayout=device.createBindGroupLayout({entries:[{binding:0,visibility,buffer:{type:'uniform',minBindingSize:32}},
        ...[1,2,3,4,5].map(binding=>({binding,visibility,texture:{sampleType:binding===5?'uint':'unfilterable-float'}})),
        {binding:6,visibility,storageTexture:{access:'write-only',format:'rgba32float'}}]});
      const proxyPipeline=uncertainty==='spatial'?await compile('spatial-variance',createOpticalSpatialVarianceWGSL(),'opticalSpatialVarianceMain',proxyLayout):null;
      const blendLayout=device.createBindGroupLayout({entries:[...[0,1,2].map(binding=>({binding,visibility,texture:{sampleType:binding===1?'float':'unfilterable-float'}})),{binding:3,visibility,storageTexture:{access:'write-only',format:'rgba16float'}}]});
      const blend=await compile('hybrid',createOpticalHybridCompositeWGSL(),'opticalHybridCompositeMain',blendLayout);
      const queries=own(device.createQuerySet({type:'timestamp',count:128})),queryResolve=buffer(1024,GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC),queryRead=readback(1024),labels=[];
      const start=(encoder,label)=>{const index=labels.length*2;assert.ok(index+1<128);labels.push(label);const p=encoder.beginComputePass({timestampWrites:{querySet:queries,beginningOfPassWriteIndex:index}});p.end();return index;};
      const end=(encoder,index)=>{const p=encoder.beginComputePass({timestampWrites:{querySet:queries,endOfPassWriteIndex:index+1}});p.end();};
      let encoder=device.createCommandEncoder();ticket=host.encodeFrame({encoder,frame:{...frame,uniform}});device.queue.submit([encoder.finish()]);submitted=true;await ticket.afterSubmit();
      const plans=Object.fromEntries([4,8].map(count=>[count,Array.from({length:count},(_,i)=>{
        const sequence=buffer(packAperturePixelFrame({sampleIndex:i,count,seed:0,enabled:true}),ub),packet=new Uint8Array(32);new Uint32Array(packet.buffer).set([W,H,i,count]);new Float32Array(packet.buffer).set([uniform.readFloatLE(40),uniform.readFloatLE(44),Math.tan(uniform.readFloatLE(28)*Math.PI/360),H],4);
        const settings=buffer(packet,ub);
        return {sequence,momentGroup:group(momentsLayout,[{buffer:settings},colors.scratch.createView(),primary[0].createView(),primary[2].createView(),...states[i%2].map(t=>t.createView()),demand.createView(),...states[1-i%2].map(t=>t.createView())]),
          layerGroups:layerStates.map((s,layer)=>group(momentsLayout,[{buffer:settings},(layer===0?layerTargets.base:layerTargets.reflection).createView(),(layer===0?primary[0]:layerTargets.reflectionHit0).createView(),(layer===0?primary[2]:layerTargets.reflectionHit2).createView(),...s[i%2].map(t=>t.createView()),demand.createView(),...s[1-i%2].map(t=>t.createView())]))};
      })]));
      const encodeSample=(encoder,plan,label)=>{
        const q=label?start(encoder,label):null,common={encoder,sceneGroup:ticket.sceneGroup,primary,colors,demand,sequenceBuffer:plan.sequence,center:false,primaryOwner:'ray-aperture',lateRaster:false};
        const primaryTicket=transport.encodePrimary({...common,tileBuffer:fullTile});for(const [index,t]of tiles.entries()){transport.encodeSample({...common,...t,primaryTicket});layerOwner?.encodeTile({encoder,sceneGroup:ticket.sceneGroup,index});}
        for(const g of [plan.momentGroup,...plan.layerGroups]){const p=encoder.beginComputePass();p.setPipeline(moments);p.setBindGroup(0,g);p.dispatchWorkgroups(W/8,H/8);p.end();}if(q!==null)end(encoder,q);
      };
      const encodeFilter=(encoder,count,measured,state=states[0],tag='')=>{
        let filterMoments=state[1];
        if(proxyPipeline){
          const packet=new Uint8Array(32);new Uint32Array(packet.buffer).set([W,H,1,0]);new Float32Array(packet.buffer).set([8,1,.02,.05],4);
          const q=measured?start(encoder,`${count}:filter:${tag}spatial-variance`):null,p=encoder.beginComputePass();p.setPipeline(proxyPipeline);
          p.setBindGroup(0,group(proxyLayout,[{buffer:buffer(packet,ub)},...state.map(t=>t.createView()),demand.createView(),proxy.createView()]));
          p.dispatchWorkgroups(W/8,H/8);p.end();if(q!==null)end(encoder,q);filterMoments=proxy;
        }
        let current=state[0];for(const [iteration,step]of[1,2,4].entries()){
          const packet=new Uint8Array(32);new Uint32Array(packet.buffer).set([W,H,step,0]);new Float32Array(packet.buffer).set([8,1,.02,.05],4);const target=filters[iteration%2];
          const q=measured?start(encoder,`${count}:filter:${tag}${step}`):null,p=encoder.beginComputePass();p.setPipeline(filter);p.setBindGroup(0,group(filterLayout,[{buffer:buffer(packet,ub)},current.createView(),state[0].createView(),filterMoments.createView(),state[2].createView(),state[3].createView(),demand.createView(),target.createView()]));p.dispatchWorkgroups(W/8,H/8);p.end();if(q!==null)end(encoder,q);current=target;
        }return current;
      };
      // Fixed preparation, never adaptive retries until a preferred timing.
      encoder=device.createCommandEncoder();for(let repeat=0;repeat<8;repeat++)for(const plan of plans[4])encodeSample(encoder,plan,null);encodeFilter(encoder,4,false);device.queue.submit([encoder.finish()]);await check();
      const records=[];
      for(const count of[4,8]) {
        encoder=device.createCommandEncoder();const sampleReads=[],sampleGuides=[],layerSampleReads=[],momentReads=states[0].map(()=>readback(N*16)),filterRead=readback(N*16),proxyRead=proxyPipeline?readback(N*16):null,rawRead=readback(N*8),filteredRead=readback(N*8);
        for(let i=0;i<count;i++) {
          encodeSample(encoder,plans[count][i],`${count}:trace-moments:${i}`);
          const rgb=readback(N*8),g0=readback(N*16),g2=readback(N*8),g3=readback(N*8);copy(encoder,colors.scratch,rgb,8);copy(encoder,primary[0],g0);copy(encoder,primary[2],g2,8);copy(encoder,primary[3],g3,8);sampleReads.push(rgb);sampleGuides.push([g0,g2,g3]);
          if(layerTargets){const reads={};for(const [name,t]of Object.entries(layerTargets)){const stride=t.format==='rgba32float'?16:8;reads[name]=readback(N*stride);copy(encoder,t,reads[name],stride);}layerSampleReads.push(reads);}
        }
        for(let i=0;i<4;i++)copy(encoder,states[0][i],momentReads[i]);
        const layerReads=layerStates.map(s=>s[0].map(()=>readback(N*16)));
        for(const [i,s]of layerStates.entries())for(let c=0;c<4;c++)copy(encoder,s[0][c],layerReads[i][c]);
        let current;
        if(layerOwner){
          const b=encodeFilter(encoder,count,true,layerStates[0][0],'base-');encoder.copyTextureToTexture({texture:b},{texture:baseResolved},[W,H]);
          const r=encodeFilter(encoder,count,true,layerStates[1][0],'reflection-');
          const q=start(encoder,`${count}:filter:layer-sum`),p=encoder.beginComputePass();p.setPipeline(sumPipeline);p.setBindGroup(0,group(sumLayout,[baseResolved.createView(),r.createView(),layerSum.createView()]));p.dispatchWorkgroups(W/8,H/8);p.end();end(encoder,q);current=layerSum;
        }else current=encodeFilter(encoder,count,true);
        if(proxyRead)copy(encoder,proxy,proxyRead);
        copy(encoder,current,filterRead);
        for(const [name,source,target,read]of[['raw',states[0][0],rawHybrid,rawRead],['filtered',current,filteredHybrid,filteredRead]]){
          const q=start(encoder,`${count}:blend:${name}`),p=encoder.beginComputePass();p.setPipeline(blend);p.setBindGroup(0,group(blendLayout,[source.createView(),fallback.createView(),weights.createView(),target.createView()]));p.dispatchWorkgroups(W/8,H/8);p.end();end(encoder,q);copy(encoder,target,read,8);
        }
        device.queue.submit([encoder.finish()]);await check();
        const momentsRaw=await Promise.all(momentReads.map(map)),filtered=await map(filterRead),raw=await map(rawRead),reconstructed=await map(filteredRead);
        for(const [i,reads]of layerReads.entries())for(const [c,name]of ['mean','m2','guide','coverage'].entries())await save(`n${count}-${i===0?'base':'reflection'}-${name}.bin`,await map(reads[c]),true);
        if(proxyRead)await save(`n${count}-uncertainty-proxy.bin`,await map(proxyRead),true);
        for(const[name,data]of [['mean',momentsRaw[0]],['m2',momentsRaw[1]],['guide',momentsRaw[2]],['coverage',momentsRaw[3]],['filtered-mean',filtered],['raw-hybrid',raw],['filtered-hybrid',reconstructed]])await save(`n${count}-${name}.bin`,data,true);
        const samples=[];
        for(let i=0;i<count;i++){const rgb=await map(sampleReads[i]),g0=await map(sampleGuides[i][0]),g2=await map(sampleGuides[i][1]),g3=await map(sampleGuides[i][2]);samples.push({rgb,g0,g2,g3});for(const[name,data]of[['rgb',rgb],['hit0',g0],['hit2',g2],['hit3',g3]])await save(`n${count}-s${i}-${name}.bin`,data,true);}
        for(const [i,reads]of layerSampleReads.entries())for(const [name,b]of Object.entries(reads))await save(`n${count}-s${i}-layer-${name}.bin`,await map(b),true);
        let selectedPixels=0,focusPixels=0,maxMeanError=0,maxM2Error=0,maxLensError=0;const energy=[0,0,0],filteredEnergy=[0,0,0];
        for(let pixel=0;pixel<N;pixel++){
          if(!selected(pixel)){for(const b of[...momentsRaw,filtered])assert.ok(b.subarray(pixel*16,pixel*16+16).every(v=>v===0));continue;}selectedPixels++;
          assert.equal(momentsRaw[0].readFloatLE(pixel*16+12),count);assert.equal(filtered.readFloatLE(pixel*16+12),count);
          for(let i=0;i<count;i++){
            const expected=(sampling==='radial'?sampleApertureRadialStrata:sampleAperturePixel)({pixel:[pixel%W,Math.floor(pixel/W)],sampleIndex:i,count,seed:0});
            for(let c=0;c<2;c++){const actual=decodeHalf(samples[i].g3.readUInt16LE(pixel*8+4+c*2)),error=Math.abs(actual-expected[c]);maxLensError=Math.max(maxLensError,error);assert.ok(error<.001,'actual stored lens differs from selected sampler');}
          }
          for(let c=0;c<3;c++) {
            const values=samples.map(s=>decodeHalf(s.rgb.readUInt16LE(pixel*8+c*2))),mean=values.reduce((a,b)=>a+b,0)/count,m2=values.reduce((a,b)=>a+(b-mean)**2,0),actualMean=momentsRaw[0].readFloatLE(pixel*16+c*4),actualM2=momentsRaw[1].readFloatLE(pixel*16+c*4),value=filtered.readFloatLE(pixel*16+c*4);
            assert.ok(Number.isFinite(value)&&value>=0);const me=Math.abs(mean-actualMean),ve=Math.abs(m2-actualM2);maxMeanError=Math.max(maxMeanError,me);maxM2Error=Math.max(maxM2Error,ve);assert.ok(me<=.0002+Math.abs(mean)*5e-6);assert.ok(ve<=.002+Math.abs(m2)*1e-5);energy[c]+=actualMean;filteredEnergy[c]+=value;
          }
          if(momentsRaw[1].readFloatLE(pixel*16+12)<2){focusPixels++;if(!layerOwner)assert.deepEqual(filtered.subarray(pixel*16,pixel*16+16),momentsRaw[0].subarray(pixel*16,pixel*16+16));}
          assert.equal(raw.readUInt16LE(pixel*8+6),fallbackRaw.readUInt16LE(pixel*8+6));assert.equal(reconstructed.readUInt16LE(pixel*8+6),fallbackRaw.readUInt16LE(pixel*8+6));
        }
        const metric=b=>{let square=0,max=0;for(let p=0;p<N;p++)for(let c=0;c<3;c++){const e=Math.abs(decodeHalf(b.readUInt16LE(p*8+c*2))-reference.readFloatLE(p*16+c*4));square+=e*e;max=Math.max(max,e);}return {rmse:Math.sqrt(square/(N*3)),max};};
        records.push({count,selectedPixels,focusPixels,maxMeanError,maxM2Error,maxLensError,energy,filteredEnergy,raw:metric(raw),filtered:metric(reconstructed)});
      }
      encoder=device.createCommandEncoder();encoder.resolveQuerySet(queries,0,labels.length*2,queryResolve,0);encoder.copyBufferToBuffer(queryResolve,0,queryRead,0,labels.length*16);device.queue.submit([encoder.finish()]);await check();const times=(await map(queryRead)).subarray(0,labels.length*16);await save('timings.bin',times);await save('timing-labels.json',JSON.stringify(labels));
      const timing=labels.map((label,i)=>{const start=times.readBigUInt64LE(i*16),end=times.readBigUInt64LE(i*16+8);assert.ok(end>=start);return {label,startNs:String(start),endNs:String(end),ms:Number(end-start)/1e6};});
      for(const r of records){r.traceMomentsMs=timing.filter(t=>t.label.startsWith(`${r.count}:trace`)).reduce((s,t)=>s+t.ms,0);r.filterMs=timing.filter(t=>t.label.startsWith(`${r.count}:filter`)).reduce((s,t)=>s+t.ms,0);r.filteredBlendMs=timing.find(t=>t.label===`${r.count}:blend:filtered`).ms;}
      const display=texture('rgba8unorm'),image=texture('rgba16float'),pngRead=readback(N*4),transfer=h.builder.functionRange(h.ray.createRayFinishToneWGSL(),'displayTransfer').text;
      const displayCode=`@group(0) @binding(0) var image:texture_2d<f32>;@group(0) @binding(1) var output:texture_storage_2d<rgba8unorm,write>;${transfer}\n@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) gid:vec3u){if(any(gid.xy>=textureDimensions(output))){return;}textureStore(output,vec2i(gid.xy),vec4f(displayTransfer(textureLoad(image,vec2i(gid.xy),0).rgb),1.0));}`;
      const dl=device.createBindGroupLayout({entries:[{binding:0,visibility,texture:{sampleType:'float'}},{binding:1,visibility,storageTexture:{access:'write-only',format:'rgba8unorm'}}]}),dp=await compile('display',displayCode,'main',dl),dg=group(dl,[image.createView(),display.createView()]);
      for(const count of[4,8])for(const name of['raw-hybrid','filtered-hybrid']){const pin=pins[`n${count}-${name}.bin`];const {gunzipSync}=await import('node:zlib');const rgb=gunzipSync(await readFile(join(output,pin.file)));device.queue.writeTexture({texture:image},rgb,{bytesPerRow:W*8},[W,H]);encoder=device.createCommandEncoder();const p=encoder.beginComputePass();p.setPipeline(dp);p.setBindGroup(0,dg);p.dispatchWorkgroups(W/8,H/8);p.end();copy(encoder,display,pngRead,4);device.queue.submit([encoder.finish()]);await device.queue.onSubmittedWorkDone();const png=new PNG({width:W,height:H});png.data=await map(pngRead);await save(`n${count}-${name}.png`,PNG.sync.write(png));}
      await check();await layerOwner?.dispose();await transport.dispose();await host.dispose();
      return {executionPassed:true,cameraCase,sampling,uncertainty,representation,preparation:{physicalSamples:32,filterPasses:proxyPipeline?4:3,adaptive:false},width:W,height:H,records,timing,adapter:Object.fromEntries(['vendor','architecture','device','description'].map(k=>[k,adapter.info[k]])),errors,hostAfter:host.getStatus(),transportAfter:transport.getStatus(),
        qualityAccepted:false,performanceAccepted:false,ordinaryAccepted:false,scope:'Frozen 4/8 actual physical aperture samples, empirical spatial reconstruction; static archived fallback is comparison-only. GPU component timestamps exclude fallback construction, CPU/readback, presentation; not game FPS, motion, native or a timing speedup gate.'};
    }catch(error){failure=error;throw error;}
    finally{const cleanup=[];if(ticket&&!submitted)try{ticket.discard();}catch(e){cleanup.push(e);}try{await device.queue.onSubmittedWorkDone();}catch(e){cleanup.push(e);}for(const child of[layerOwner,transport,host])try{await child?.dispose();}catch(e){cleanup.push(e);}if(scoped)try{await device.popErrorScope();}catch(e){cleanup.push(e);}for(const r of resources.reverse())try{r.destroy();}catch(e){cleanup.push(e);}closing=true;try{device.destroy();}catch(e){cleanup.push(e);}device.removeEventListener('uncapturederror',onError);if(cleanup.length)throw new AggregateError(failure?[failure,...cleanup]:cleanup,'Low sample cleanup');}
  });
  await writeFile(join(output,'report.json'),JSON.stringify({...result,pins},null,2),{flag:'wx'});return result;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await run(process.argv.slice(2));
