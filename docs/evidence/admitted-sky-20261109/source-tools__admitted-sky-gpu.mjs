import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {buildSkyFieldDomainFixture} from './helpers/sky-field-domain-fixture.mjs';
import {createWebGPUFrameSkyField} from '../rhi/webgpu-frame-sky-field.mjs';
import {createAdmittedSkyInputPacker} from '../rhi/webgpu-admitted-sky-input.mjs';
import {createAdmittedSkyFieldConsumerWGSL} from '../shaders/webgpu/admitted-sky-field.mjs';
import {packSkyRadianceFieldBake} from '../rhi/webgpu-sky-radiance-field.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
export async function run([dawn,output]) {
  assert.ok([dawn,output].every(isAbsolute));await mkdir(output);
  const pins={},save=async(name,input)=>{const bytes=typeof input==='string'?Buffer.from(input):Buffer.from(input);
    await writeFile(join(output,name),bytes,{flag:'wx'});pins[name]={bytes:bytes.length,sha256:sha(bytes)};};
  const fixture=await buildSkyFieldDomainFixture({sunElevations:[45]}),descriptor=fixture.descriptors[0].descriptor;
  const altitude=Math.hypot(...descriptor.anchor.map((v,i)=>v-descriptor.bodyCenter[i]))-descriptor.radius;
  const capabilities={worldGeometry:true,globalRelief:false,cloudTransport:false};
  const qualification={modelRevision:descriptor.modelRevision,bodyId:descriptor.bodyId,radius:descriptor.radius,
    atmosphereDensity:1,atmosphereThickness:1,resolution:[64,32],anchorAltitudeRange:[altitude-0.001,altitude+0.001],
    radiusMeters:16,upOffsetRange:[-4,4],sunElevationRange:[2,89]};
  await save('fixture.json',JSON.stringify(fixture));await save('qualification.json',JSON.stringify(qualification));
  for(const path of ['tools/admitted-sky-gpu.mjs','engine/render/sky-field-admission.mjs','rhi/webgpu-admitted-sky-input.mjs',
    'rhi/webgpu-frame-sky-field.mjs','shaders/webgpu/admitted-sky-field.mjs'])
    await save('source-'+path.replaceAll('/','__'),await readFile(new URL('../'+path,import.meta.url)));
  const h=await loadRayTransport('glass'),selector=h.window.EngineWgslModuleSelector;
  const canonical=h.manifest.buildRayPassWGSL(h.ray,'indirect',{maxSpheres:1,worldGeometry:true,orbitalGeometry:false,
    primaryWater:false,globalRelief:false,cloudTransport:false,lineLighting:false,pruneStageFunctions:false});
  const probe=`struct AdmissionRay { origin:vec4f, direction:vec4f }
@group(1) @binding(10) var<storage,read> admissionRays:array<AdmissionRay>;
@group(1) @binding(11) var<storage,read_write> admissionResult:array<vec4f>;
@compute @workgroup_size(32) fn admissionMain(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&admissionRays)){return;}
 admissionResult[id.x]=vec4f(getDiffuseSkyColorAt(admissionRays[id.x].origin.xyz,normalize(admissionRays[id.x].direction.xyz)),1.0);
}`;
  const select=(source,entry)=>{
    let code=selector.selectStageModuleSource(source,entry);
    for(const [declaration,name]of [...code.matchAll(/^@group\(1\) @binding\(\d+\) var (\w+): texture_storage_2d<[^;]+;\r?\n/gm)]){
      assert.ok(['gbufHit0','gbufHit1','gbufHit2','gbufHit3','litColor','fxScratch','fxTemp'].includes(name));
      assert.equal((code.match(new RegExp('\\b'+name+'\\b','g'))??[]).length,1);code=code.replace(declaration,'');
    }return code;
  };
  const exact=select(canonical+'\n'+probe,'admissionMain');
  const guarded=createAdmittedSkyFieldConsumerWGSL({canonical:canonical+'\n'+probe,functionRange:selector.functionRange,
    selectStageModuleSource:select,entryPoint:'admissionMain',bodyRadius:descriptor.radius});
  await save('exact.wgsl',exact);await save('guarded.wgsl',guarded);
  const cases=[{name:'admitted',cached:true},{name:'inside',cached:true,east:4,up:3},
    {name:'outside-radius',east:17},{name:'above-slab',up:5},{name:'below-slab',up:-5},
    {name:'lower-hemisphere',lower:true},{name:'unready',packet:p=>{p[16]=0;}},
    {name:'invalid-height-range',packet:p=>{p[18]=5;p[19]=-5;}},
    {name:'invalid-solar-range',packet:p=>{p[3]=1;p[7]=0;}},
    {name:'atmosphere-off',frame:p=>{p[46]=0;}},{name:'sun-disabled',frame:p=>{p[44]=0;}},
    {name:'cloud-profile',frame:p=>{p[64]=1;}},{name:'cloud-threshold',frame:p=>{p[64]=0.5;}},
    {name:'density-mismatch',frame:p=>{p[47]=2;}},
    {name:'thickness-mismatch',frame:p=>{p[48]=2;}},
    {name:'body-mismatch',frame:p=>{p[89]-=1000;p[59]+=1000;}},
    ...[-6,1,89.5].map(elevation=>({name:'sun-'+elevation,frame:p=>{
      const angle=elevation*Math.PI/180;p.set(fixture.up.map((v,i)=>v*Math.sin(angle)+fixture.east[i]*Math.cos(angle)),40);
    }}))];
  const api=await import(pathToFileURL(dawn).href);Object.assign(globalThis,api.globals);
  const result=await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({forceFallbackAdapter:false,powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice(),owned=[],errors=[],live=new Map();let owner,closed=false,scoped=false,casePacket;
    const lost=device.lost.then(info=>{if(!closed||info.reason!=='destroyed')errors.push(String(info.message));});
    const listener=e=>errors.push(String(e.error.message));device.addEventListener('uncapturederror',listener);
    const own=r=>(owned.push(r),r),buffer=(data,usage)=>{const b=own(device.createBuffer({size:typeof data==='number'?data:data.byteLength,usage}));
      if(typeof data!=='number')device.queue.writeBuffer(b,0,data);return b;};
    try{
      device.pushErrorScope('validation');scoped=true;
      const compile=async({code,layout,entryPoint})=>{const module=device.createShaderModule({code});
        assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
        return device.createComputePipelineAsync({layout,compute:{module,entryPoint}});};
      const pack=createAdmittedSkyInputPacker({capabilities,qualification});
      owner=createWebGPUFrameSkyField({device,canonical,selectStageModuleSource:selector.selectStageModuleSource,functionRange:selector.functionRange,
        revision:descriptor.modelRevision,capabilities,representation:'phase-factored',packInput:(...args)=>{
          const packet=pack(...args);if(packet)casePacket?.(packet);return packet;
        },compile:async request=>{await save('bake.wgsl',request.code);return compile(request);}});
      await owner.prepare();
      const rejected=[];
      for(const change of [{sunEnabled:false},{atmosphereDensity:2},{atmosphereThickness:2},
        {anchor:descriptor.anchor.map((v,i)=>v+fixture.up[i])},{sunDirection:fixture.east}]){
        assert.equal(owner.stage({descriptor:{...descriptor,...change},renderOrigin:fixture.renderOrigin,maxDistance:32}),null);rejected.push(Object.keys(change)[0]);
      }
      assert.equal(owner.status().resources,0);
      const g0=device.createBindGroupLayout({entries:[{binding:0,visibility:4,buffer:{type:'uniform',minBindingSize:512}},
        {binding:16,visibility:4,buffer:{type:'read-only-storage',minBindingSize:512}}]});
      const g1=device.createBindGroupLayout({entries:[{binding:10,visibility:4,buffer:{type:'read-only-storage'}},{binding:11,visibility:4,buffer:{type:'storage'}}]});
      const pipelines={};for(const [name,code]of [['exact',exact],['guarded',guarded]])pipelines[name]=await compile({code,
        layout:device.createPipelineLayout({bindGroupLayouts:[g0,g1,...(name==='guarded'?[owner.consumerLayout]:[])]}),entryPoint:'admissionMain'});
      const terrain=buffer(new Float32Array(128),GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST),records=[];
      const directions=fixture.directions.filter((_,i)=>i%4===0).map(d=>d.direction),count=directions.length;
      for(let first=0;first<cases.length;first+=3){
        const encoder=device.createCommandEncoder(),batch=[];
        for(const scenario of cases.slice(first,first+3)){
          casePacket=scenario.packet;
          const ticket=owner.stage({descriptor,renderOrigin:fixture.renderOrigin,maxDistance:32});assert.ok(ticket);live.set(ticket,encoder);ticket.encode(encoder);
          await save(scenario.name+'-domain.bin',Buffer.from(ticket.configuration.buffer));
          const frame=packSkyRadianceFieldBake(descriptor).frame;
          frame.set(descriptor.bodyCenter.map((v,i)=>v-fixture.renderOrigin[i]),56);
          frame[59]=Math.hypot(...fixture.renderOrigin.map((v,i)=>v-descriptor.bodyCenter[i]))-descriptor.radius;
          frame.set(fixture.render_origin,60);scenario.frame?.(frame);await save(scenario.name+'-frame.bin',Buffer.from(frame.buffer));
          const rays=new Float32Array(count*8),position=fixture.anchorPosition.map((v,i)=>v+fixture.east[i]*(scenario.east??0)+fixture.up[i]*(scenario.up??0));
          directions.forEach((direction,j)=>{rays.set(position,j*8);const mu=direction.reduce((sum,v,i)=>sum+v*fixture.up[i],0);
            rays.set(scenario.lower?direction.map((v,i)=>v-2*mu*fixture.up[i]):direction,j*8+4);});
          await save(scenario.name+'-rays.bin',Buffer.from(rays.buffer));
          const input=buffer(rays,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST),uniform=buffer(frame,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
          const scene=device.createBindGroup({layout:g0,entries:[{binding:0,resource:{buffer:uniform}},{binding:16,resource:{buffer:terrain}}]}),reads={};
          for(const role of ['exact','guarded']){
            const target=buffer(new Float32Array(count*4).fill(NaN),GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST);
            const read=buffer(count*16,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST);reads[role]=read;
            const group=device.createBindGroup({layout:g1,entries:[{binding:10,resource:{buffer:input}},{binding:11,resource:{buffer:target}}]});
            const pass=encoder.beginComputePass();pass.setPipeline(pipelines[role]);pass.setBindGroup(0,scene);pass.setBindGroup(1,group);if(role==='guarded')pass.setBindGroup(2,ticket.bindGroup);
            pass.dispatchWorkgroups(Math.ceil(count/32));pass.end();encoder.copyBufferToBuffer(target,0,read,0,count*16);
          }batch.push({scenario,ticket,reads});
        }
        device.queue.submit([encoder.finish()]);await Promise.all(batch.map(({ticket})=>ticket.submitted()));
        for(const {scenario,ticket,reads}of batch){live.delete(ticket);const values={};
          for(const role of ['exact','guarded']){await reads[role].mapAsync(GPUMapMode.READ);const bytes=Buffer.from(reads[role].getMappedRange().slice(0));reads[role].unmap();
            await save(scenario.name+'-'+role+'.bin',bytes);values[role]=bytes;for(let j=0;j<count;j++){assert.equal(bytes.readFloatLE(j*16+12),1);
              for(let c=0;c<3;c++)assert.ok(Number.isFinite(bytes.readFloatLE(j*16+c*4))&&bytes.readFloatLE(j*16+c*4)>=0);}}
          let maxRelative=0,nonzero=0;for(let j=0;j<count;j++)for(let c=0;c<3;c++){const i=j*16+c*4,a=values.exact.readFloatLE(i),b=values.guarded.readFloatLE(i);
            maxRelative=Math.max(maxRelative,Math.abs(a-b)/Math.max(a,1e-6));if(a>0)nonzero++;}
          const equal=values.exact.equals(values.guarded);
          if(scenario.cached){assert.ok(!equal&&maxRelative<0.05);}else assert.ok(equal,scenario.name);
          if(scenario.name!=='atmosphere-off')assert.ok(nonzero>0,scenario.name+' nonvacuous exact control');
          records.push({name:scenario.name,cached:!!scenario.cached,equal,maxRelative,nonzero});
        }
      }
      const before=owner.status();await owner.dispose();const after=owner.status();owner=null;
      assert.equal(after.resources,0);assert.equal(after.allocations,3);assert.equal(after.retirements,3);
      assert.equal(await device.popErrorScope(),null);scoped=false;assert.deepEqual(errors,[]);
      return {executionPassed:true,records,rejected,before,after,errors,adapter:{vendor:adapter.info.vendor,architecture:adapter.info.architecture,description:adapter.info.description},
        scope:'Actual admitted same-encoder phase field and canonical fallback controls; no frontend/native/FPS/producer-inclusive cost acceptance.'};
    }finally{
      const cleanup=[];try{await device.queue.onSubmittedWorkDone();}catch(error){cleanup.push(error);closed=true;device.destroy();await lost;}
      for(const [ticket,encoder]of live)try{if(['encoded','invalid'].includes(ticket.state))ticket.abort({discardedEncoder:encoder});else if(ticket.state==='staged')ticket.abort();}catch(error){cleanup.push(error);}
      if(owner)try{await owner.dispose();}catch(error){cleanup.push(error);}
      if(scoped)try{const error=await device.popErrorScope();if(error)cleanup.push(Error(error.message));}catch(error){cleanup.push(error);}
      for(const resource of owned.toReversed())try{resource.destroy();}catch(error){cleanup.push(error);}
      closed=true;device.destroy();await lost;device.removeEventListener('uncapturederror',listener);if(cleanup.length)throw new AggregateError(cleanup,'Admitted sky cleanup');
    }
  });
  await save('report.json',JSON.stringify({...result,pins},null,2));console.log(JSON.stringify({records:result.records,rejected:result.rejected,resources:result.after}));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await run(process.argv.slice(2));
