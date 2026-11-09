import assert from 'node:assert/strict';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {isAbsolute, join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {buildSkyFieldDomainFixture, summarizeSkyFieldDomainErrors} from './helpers/sky-field-domain-fixture.mjs';
import {createWebGPUFrameSkyField} from '../rhi/webgpu-frame-sky-field.mjs';
import {packSkyRadianceFieldBake} from '../rhi/webgpu-sky-radiance-field.mjs';
import {createDiffuseSkyFieldConsumerWGSL} from '../shaders/webgpu/diffuse-sky-field.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {createPhaseFactoredSkyConsumerWGSL} from '../shaders/webgpu/phase-factored-sky-field.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
export async function run([dawn, output, representation = 'radiance', envelope = 'all']) {
  assert.ok([dawn, output].every(isAbsolute)); await mkdir(output);
  assert.ok(['radiance','phase-factored'].includes(representation));
  assert.ok(['all','day','day-rotated'].includes(envelope));
  const pins = {}, save = async (name, input) => {
    const bytes = typeof input === 'string' ? Buffer.from(input) : Buffer.from(input);
    await writeFile(join(output,name), bytes, {flag:'wx'}); pins[name] = {bytes:bytes.length, sha256:sha(bytes)};
  };
  const fixture = await buildSkyFieldDomainFixture(envelope === 'all' ? {} : {
    sunElevations:[2,5,10,15,30,45,60,75,89], sunAzimuthDegrees:envelope === 'day-rotated' ? 37 : 0,
  }); await save('fixture.json', JSON.stringify(fixture));
  for (const path of ['tools/frame-sky-domain-gpu.mjs','rhi/webgpu-frame-sky-field.mjs','tools/helpers/sky-field-domain-fixture.mjs','shaders/webgpu/phase-factored-sky-field.mjs'])
    await save('source-'+path.replaceAll('/','__'), await readFile(new URL('../'+path,import.meta.url)));
  const h = await loadRayTransport('glass'), selector = h.window.EngineWgslModuleSelector;
  const canonical = h.manifest.buildRayPassWGSL(h.ray, 'indirect', {maxSpheres:1, worldGeometry:true,
    orbitalGeometry:false, primaryWater:false, globalRelief:false, cloudTransport:false, lineLighting:false, pruneStageFunctions:false});
  const probe = `
struct DomainRay { origin:vec4f, direction:vec4f }
@group(1) @binding(10) var<storage,read> domainRays:array<DomainRay>;
@group(1) @binding(11) var<storage,read_write> domainResult:array<vec4f>;
@compute @workgroup_size(32) fn domainMain(@builtin(global_invocation_id) id:vec3u){
 let i=id.x;if(i>=arrayLength(&domainRays)){return;}
 domainResult[i]=vec4f(getDiffuseSkyColorAt(domainRays[i].origin.xyz,normalize(domainRays[i].direction.xyz)),1.0);
}`;
  const select = (source, entry) => {
    let code = selector.selectStageModuleSource(source, entry);
    for (const [declaration,name] of [...code.matchAll(/^@group\(1\) @binding\(\d+\) var (\w+): texture_storage_2d<[^;]+;\r?\n/gm)]) {
      assert.ok(['gbufHit0','gbufHit1','gbufHit2','gbufHit3','litColor','fxScratch','fxTemp'].includes(name));
      assert.equal((code.match(new RegExp('\\b'+name+'\\b','g')) ?? []).length, 1); code=code.replace(declaration,'');
    }
    return code;
  };
  const exactCode = select(canonical+'\n'+probe, 'domainMain');
  const consumerFactory = representation === 'phase-factored' ? createPhaseFactoredSkyConsumerWGSL : createDiffuseSkyFieldConsumerWGSL;
  const lookupCode = consumerFactory({canonical:canonical+'\n'+probe, functionRange:selector.functionRange, selectStageModuleSource:select, entryPoint:'domainMain'});
  await save('exact.wgsl',exactCode); await save('lookup.wgsl',lookupCode);
  const count = fixture.origins.length * fixture.directions.length, rays = new Float32Array(count*8);
  fixture.origins.forEach((origin,o) => fixture.directions.forEach(({direction},d) => {
    rays.set(origin.position,(o*fixture.directions.length+d)*8); rays.set(direction,(o*fixture.directions.length+d)*8+4);
  }));
  await save('rays.bin',Buffer.from(rays.buffer));
  const api=await import(pathToFileURL(dawn).href); Object.assign(globalThis,api.globals);
  const result=await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({forceFallbackAdapter:false,powerPreference:'high-performance'}); assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice(), owned=[], errors=[], outstanding=new Map(); let closed=false, owner, scoped=false;
    const lost=device.lost.then(info=>{if(!closed||info.reason!=='destroyed')errors.push(String(info.message));});
    const listener=event=>errors.push(String(event.error.message)); device.addEventListener('uncapturederror',listener);
    const own=r=>(owned.push(r),r), buffer=(data,usage)=>{
      const b=own(device.createBuffer({size:typeof data==='number'?data:data.byteLength,usage})); if(typeof data!=='number')device.queue.writeBuffer(b,0,data); return b;
    };
    try {
      device.pushErrorScope('validation'); scoped=true;
      const compile=async ({code,layout,entryPoint})=>{
        const module=device.createShaderModule({code}); assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
        return device.createComputePipelineAsync({layout,compute:{module,entryPoint}});
      };
      owner=createWebGPUFrameSkyField({device,canonical,selectStageModuleSource:selector.selectStageModuleSource,revision:'sky-component-v1',
        representation, functionRange:selector.functionRange,
        capabilities:{worldGeometry:true,globalRelief:false,cloudTransport:false},compile:async request=>{await save('bake.wgsl',request.code);return compile(request);}});
      await owner.prepare();
      const g0=device.createBindGroupLayout({entries:[{binding:0,visibility:4,buffer:{type:'uniform',minBindingSize:512}},
        {binding:16,visibility:4,buffer:{type:'read-only-storage',minBindingSize:512}}]});
      const g1=device.createBindGroupLayout({entries:[{binding:10,visibility:4,buffer:{type:'read-only-storage'}},
        {binding:11,visibility:4,buffer:{type:'storage'}}]});
      const pipelines={};
      for(const [role,code]of [['exact',exactCode],['lookup',lookupCode]])pipelines[role]=await compile({code,
        layout:device.createPipelineLayout({bindGroupLayouts:[g0,g1,...(role==='lookup'?[owner.consumerLayout]:[])]}),entryPoint:'domainMain'});
      const rayBuffer=buffer(rays,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST),terrain=buffer(new Float32Array(128),GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);
      const rgb={exact:[],lookup:[]}, snapshots=[];let changed=0;
      for(let first=0;first<fixture.descriptors.length;first+=3){
        const encoder=device.createCommandEncoder(), batch=[];
        for(let i=first;i<Math.min(first+3,fixture.descriptors.length);i++){
          const descriptor=fixture.descriptors[i].descriptor, ticket=owner.stage({descriptor,renderOrigin:fixture.renderOrigin,maxDistance:fixture.radiusMeters});
          assert.ok(ticket);outstanding.set(ticket,encoder); ticket.encode(encoder);await save('domain-'+i+'.bin',Buffer.from(ticket.configuration.buffer));
          const frame=packSkyRadianceFieldBake(descriptor).frame;
          frame.set(descriptor.bodyCenter.map((v,k)=>v-fixture.renderOrigin[k]),56);
          frame[59]=Math.hypot(...fixture.renderOrigin.map((v,k)=>v-descriptor.bodyCenter[k]))-descriptor.radius;
          frame.set(fixture.render_origin,60);await save('frame-'+i+'.bin',Buffer.from(frame.buffer));
          const uniform=buffer(frame,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
          const scene=device.createBindGroup({layout:g0,entries:[{binding:0,resource:{buffer:uniform}},{binding:16,resource:{buffer:terrain}}]});
          const reads={};
          for(const role of ['exact','lookup']){
            const outputBuffer=buffer(new Float32Array(count*4).fill(NaN),GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC);
            const read=buffer(count*16,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);reads[role]=read;
            const group=device.createBindGroup({layout:g1,entries:[{binding:10,resource:{buffer:rayBuffer}},{binding:11,resource:{buffer:outputBuffer}}]});
            const pass=encoder.beginComputePass();pass.setPipeline(pipelines[role]);pass.setBindGroup(0,scene);pass.setBindGroup(1,group);
            if(role==='lookup')pass.setBindGroup(2,ticket.bindGroup);
            pass.dispatchWorkgroups(Math.ceil(count/32));pass.end();encoder.copyBufferToBuffer(outputBuffer,0,read,0,count*16);
          }
          batch.push({i,ticket,reads});
        }
        snapshots.push(owner.status());
        device.queue.submit([encoder.finish()]); const fences=batch.map(({ticket})=>ticket.submitted()); await Promise.all(fences);
        for(const {i,ticket,reads}of batch){
          outstanding.delete(ticket);
          for(const role of ['exact','lookup']){
            const read=reads[role];await read.mapAsync(GPUMapMode.READ);const bytes=Buffer.from(read.getMappedRange().slice(0));read.unmap();
            await save(role+'-'+i+'.bin',bytes);const values=new Float32Array(bytes.buffer,bytes.byteOffset,count*4);
            for(let j=0;j<count;j++){assert.equal(values[j*4+3],1);for(let c=0;c<3;c++){assert.ok(Number.isFinite(values[j*4+c])&&values[j*4+c]>=0);rgb[role].push(values[j*4+c]);}}
          }
        }
      }
      for(let i=0;i<rgb.exact.length;i++)if(rgb.exact[i]!==rgb.lookup[i])changed++;
      assert.ok(changed>100); const summary=summarizeSkyFieldDomainErrors(fixture,rgb.exact,rgb.lookup);
      const meanError=Math.max(...summary.results.flatMap(r=>[...r.unoccludedMean.relativeError,...r.visibilityWeightedMean.relativeError]));
      const domainAccepted=meanError<=0.01&&summary.maxComponentRelativeError<=0.05;
      assert.equal(owner.status().liveTickets,0);const beforeDispose=owner.status();await owner.dispose();const afterDispose=owner.status();owner=null;
      assert.equal(afterDispose.resources,0);assert.equal(afterDispose.allocations,afterDispose.retirements);
      assert.equal(await device.popErrorScope(),null);scoped=false;assert.deepEqual(errors,[]);
      return {executionPassed:true,representation,envelope,domainAccepted,maxMeanRelativeError:meanError,summary,changedComponents:changed,snapshots,beforeDispose,afterDispose,errors,
        adapter:{description:adapter.info.description,vendor:adapter.info.vendor,architecture:adapter.info.architecture},
        scope:'Actual same-encoder frame sky bake and exact/guarded lookup across seven Sun regimes and sampled 32m house grid. No scene graph/native/frontend/FPS or universal spatial-domain acceptance.'};
    } finally {
      const cleanup=[];
      try{await device.queue.onSubmittedWorkDone();}catch(error){cleanup.push(error);closed=true;device.destroy();await lost;}
      for(const [ticket,encoder]of outstanding)try{
        if(ticket.state==='encoded'||ticket.state==='invalid')ticket.abort({discardedEncoder:encoder});
        else if(ticket.state==='staged')ticket.abort();
      }catch(error){cleanup.push(error);}
      if(owner)try{await owner.dispose();}catch(error){cleanup.push(error);}
      if(scoped)try{const error=await device.popErrorScope();if(error)cleanup.push(Error(error.message));}catch(error){cleanup.push(error);}
      for(const resource of owned.toReversed())try{resource.destroy();}catch(error){cleanup.push(error);}
      closed=true;device.destroy();await lost;device.removeEventListener('uncapturederror',listener);
      if(cleanup.length)throw new AggregateError(cleanup,'Frame sky domain cleanup');
    }
  });
  await save('report.json',JSON.stringify({...result,pins},null,2));
  console.log(JSON.stringify({domainAccepted:result.domainAccepted,maxMeanRelativeError:result.maxMeanRelativeError,
    maxPointRelativeError:result.summary.maxComponentRelativeError,changedComponents:result.changedComponents,allocations:result.afterDispose.allocations,retirements:result.afterDispose.retirements}));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await run(process.argv.slice(2));
