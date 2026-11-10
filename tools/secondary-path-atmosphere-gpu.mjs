import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {useSecondarySkyOrigins} from '../shaders/webgpu/secondary-sky-origin.mjs';
import {useSecondaryPathAtmosphere} from '../shaders/webgpu/secondary-path-atmosphere.mjs';
import {assertGpuBufferEqual} from './helpers/gpu-buffer-equality.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

async function run(dawn,destination){
  const out=resolve(destination);await mkdir(out);const pins={};
  const save=async(name,value)=>{
    const bytes=typeof value==='string'?Buffer.from(value):ArrayBuffer.isView(value)
      ?Buffer.from(value.buffer,value.byteOffset,value.byteLength):Buffer.from(JSON.stringify(value,null,2));
    await writeFile(join(out,name),bytes,{flag:'wx'});pins[name]={bytes:bytes.length,sha256:sha(bytes)};
  };
  const archive=await readFile(new URL('../docs/evidence/secondary-sky-origin-20261110/gpu.zip',import.meta.url));
  assert.equal(sha(archive),'e154207aa131b6c1024696acfeadb6f698d557ce72732991d81c233783e92000');
  const zip=unzipSync(archive),captured=Buffer.from(zip['probe/camera.wgsl']).toString();
  let base=captured.slice(0,captured.indexOf('@compute'));
  const h=await loadRayTransport('glass'),range=h.builder.functionRange,ray=h.manifest.createRuntimeRaySourceProvider(h.ray);
  base=base.replace(range(base,'boxCount').text,'fn boxCount()->i32{return 0;}')
    .replace(range(base,'sunInCameraFrame').text,'fn sunInCameraFrame(d:vec3f)->f32{return 0.0;}');
  base=useSecondarySkyOrigins(base,range);
  const graph=h.manifest.buildGlassTransportWGSL(ray,{maxSpheres:32,worldGeometry:true,orbitalGeometry:true,primaryWater:false,cloudTransport:false});
  const compose=graph.files['glass-compose.wgsl'],header=ray.createRayHeaderWGSL(32);
  const struct=(source,name)=>{const match=source.match(new RegExp('struct '+name+' \\{[^]*?\\n\\}'));assert.ok(match,name);return match[0]+';';};
  const types=struct(header,'Hit')+['GlassStageLeg','GlassStagePixel','GlassContinuationLeaf','GlassCompactParent','GlassCompactPixel']
    .map(name=>struct(compose,name)).join('\n');
  const helper=range(compose,'addPathAtmosphere').text,leg=range(compose,'continuationComposeStoredLeg').text;
  // Negative sentinel: water attenuation is outside these cases and must not run.
  const dependencies='\nvar<private> glassStageRecords:array<GlassCompactPixel,1>;\n'
    +'fn attenuatePrimaryWater(ro:vec3f,hit:Hit,color:vec3f)->vec3f{return vec3f(-999.0);}\n';
  const original=base+types+dependencies+helper+'\n'+leg;
  const corrected=useSecondaryPathAtmosphere(original,range);
  const entry=`
@compute @workgroup_size(1) fn pathMain(){
 let ro=u.origin.xyz;let rd=normalize(vec3f(.2,1.0,0.0));
 var color=vec3f(.25,.5,.75);
 if(u.flags.x<0.0){color=probeSecondary(ro,rd);}
 glassStageRecords[0].base.legs[0].ro=ro;
 glassStageRecords[0].base.legs[0].rd=rd;
 glassStageRecords[0].base.legs[0].applyAtm=u.flags.z;
 glassStageRecords[0].base.legs[0].reflectPolicy=u.flags.w;
 glassStageRecords[0].parents[0].leaf.hit.t=u.flags.x;
 glassStageRecords[0].parents[0].leaf.hit.isGravityBody=u.camera.w;
 glassStageRecords[0].parents[0].leaf.color=color;
 glassStageRecords[0].parents[0].pathDist=u.origin.w;
 glassStageRecords[0].parents[0].skipAtm=u.flags.y;
 var actual=continuationComposeStoredLeg(0u,0u);
 result[0]=vec4f(actual,1.0);result[1]=vec4f(color,1.0);
}
`;
  const sources={original:original+entry,corrected:corrected+entry,
    reference:original+entry.replace('var actual=continuationComposeStoredLeg(0u,0u);',
      'var actual=color;\n if(u.flags.x>=0.0){actual=continuationComposeStoredLeg(0u,0u);}')};
  for(const [name,source]of Object.entries(sources))await save(name+'.wgsl',source);
  const cases=[
    {name:'finite-ground-from-orbit',camera:200000,origin:2,t:10000,path:10000,changed:true},
    {name:'reflection-sky-miss',camera:2,origin:2,t:-1,path:10000,reflect:1,changed:true},
    {name:'finite-orbit-from-ground',camera:2,origin:200000,t:10000,path:10000,changed:true},
    {name:'short-path-bypass',camera:200000,origin:2,t:49,path:49},
    {name:'medium-off',camera:200000,origin:2,t:10000,path:10000,air:0},
    {name:'skip-atmosphere',camera:200000,origin:2,t:10000,path:10000,skip:1},
    {name:'apply-off',camera:200000,origin:2,t:10000,path:10000,apply:0},
    {name:'reflection-gravity-exception',camera:200000,origin:2,t:10000,path:10000,reflect:1,gravity:1},
  ];
  await save('cases.json',cases);await save('canonical-add-path.wgsl',helper);await save('canonical-stored-leg.wgsl',leg);
  for(const path of ['shaders/webgpu/secondary-path-atmosphere.mjs','tools/secondary-path-atmosphere-gpu.mjs'])
    await save('source-'+path.replaceAll('/','__'),await readFile(new URL('../'+path,import.meta.url)));
  const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
  const errors=[],results=[],compiles=[];
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice(),owned=[],own=x=>(owned.push(x),x);let closing=false;
    device.addEventListener('uncapturederror',event=>errors.push(event.error.message));
    const lost=device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(info.message);});
    try{
      device.pushErrorScope('validation');
      const frame=own(device.createBuffer({size:96,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}));
      const output=own(device.createBuffer({size:32,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC}));
      const read=own(device.createBuffer({size:32,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST}));
      const layout=device.createBindGroupLayout({entries:[{binding:0,visibility:4,buffer:{type:'uniform'}},
        {binding:1,visibility:4,buffer:{type:'storage'}}]});
      const group=device.createBindGroup({layout,entries:[{binding:0,resource:{buffer:frame}},{binding:1,resource:{buffer:output}}]});
      const pipelines={};
      for(const [name,code]of Object.entries(sources)){
        const module=device.createShaderModule({code}),start=performance.now();
        assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
        pipelines[name]=await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[layout]}),
          compute:{module,entryPoint:'pathMain'}});compiles.push({name,ms:performance.now()-start});
      }
      for(const c of cases){
        const values=new Float32Array([1,.00465,c.air??1,1,1,0,0,0,0,1,0,36,0,6371000+c.camera,0,c.gravity??0,
          c.t,c.skip??0,c.apply??1,c.reflect??0,0,6371000+c.origin,0,c.path]);
        const reference=values.slice();reference.set(values.slice(20,23),12);
        await save(c.name+'-frame.bin',values);await save(c.name+'-reference-frame.bin',reference);
        const outputs={};
        for(const [name,pipeline]of Object.entries(pipelines)){
          device.queue.writeBuffer(frame,0,name==='reference'?reference:values);
          const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,group);
          pass.dispatchWorkgroups(1);pass.end();encoder.copyBufferToBuffer(output,0,read,0,32);device.queue.submit([encoder.finish()]);
          await read.mapAsync(GPUMapMode.READ);outputs[name]=Buffer.from(read.getMappedRange().slice(0));read.unmap();
          await save(c.name+'-'+name+'.bin',outputs[name]);
        }
        for(let at=0;at<32;at+=4)assert.ok(Number.isFinite(outputs.corrected.readFloatLE(at))&&outputs.corrected.readFloatLE(at)>=0);
        assertGpuBufferEqual(outputs.corrected,outputs.reference,c.name);
        const changed=!outputs.corrected.equals(outputs.original);assert.equal(changed,c.changed??false,c.name);
        if(c.t<0)assertGpuBufferEqual(outputs.corrected.subarray(0,16),outputs.corrected.subarray(16),c.name+' sky not double integrated');
        results.push({name:c.name,changed});
      }
      assert.equal(await device.popErrorScope(),null);assert.deepEqual(errors,[]);
    }finally{await device.queue.onSubmittedWorkDone();owned.reverse().forEach(x=>x.destroy());closing=true;device.destroy();await lost;}
  });
  await save('report.json',{passed:true,results,errors,compiles,pins,scope:'Actual compact stored-leg finite-air numeric policy; no full glass/water frame, terrain or FPS acceptance'});
  console.log(JSON.stringify({results,errors,compiles}));
}
const [dawn,destination,child]=process.argv.slice(2);
if(child==='child')await run(dawn,destination);
else{
  assert.ok(dawn&&destination);const out=resolve(destination);await mkdir(out);const logs={stdout:[],stderr:[]};
  const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(out,'probe'),'child'],
    {deadlineMs:90000,onOutput(stream,data){logs[stream].push(data);}});
  for(const [name,parts]of Object.entries(logs))await writeFile(join(out,name+'.log'),Buffer.concat(parts));
  await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
}
