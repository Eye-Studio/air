import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
import {buildCharacterAnyHitFixture,buildCharacterAnyHitPacket} from './character-anyhit-fixture.mjs';
import {loadCharacterVisibilityPose,characterVisibilityRays} from './helpers/character-visibility-reference.mjs';
import {buildCharacterRootUniform} from '../shaders/webgpu/character-root-uniform.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
async function run(dawn,out,root){
  const guardsOnly=process.env.AIR_CHARACTER_ROOT_GUARDS==='1';
  await mkdir(out);const save=(name,value)=>writeFile(join(out,name),typeof value==='string'||ArrayBuffer.isView(value)?value:JSON.stringify(value,null,2),{flag:'wx'});
  const fixture=await buildCharacterAnyHitFixture(root),synthetic=await buildCharacterAnyHitPacket(root);
  const window={};
  for(const name of ['wgsl-module-selector.js','ray-character.js'])vm.runInNewContext(await readFile(join(root,'shaders/webgpu',name),'utf8'),{window});
  const selector=window.EngineWgslModuleSelector,chunk=window.EngineShaderChunks.webgpuRay.createRayCharacterWGSL();
  const query=selector.functionRange(chunk,'characterBvhQuery').text,triangle=selector.functionRange(chunk,'intersectTriangle').text;
  const direction=selector.functionRange(fixture.shader,'fixtureDirection').text;
  const simpleRays=new Float32Array(fixture.expected.length*8);
  for(let i=0;i<fixture.expected.length;i++)simpleRays.set(fixture.inputs.slice(i*88,i*88+8),i*8);
  const fullRays=characterVisibilityRays();for(let i=3;i<fullRays.length;i+=8)fullRays[i]=20;
  const datasets=[{name:'synthetic',packet:synthetic.packet,rays:simpleRays},
    {name:'escape-mismatch',packet:synthetic.packet,rays:simpleRays,escapeMismatch:true}];
  if(guardsOnly)datasets.splice(0,datasets.length,{name:'different-root',packet:synthetic.packet,rays:simpleRays,translateDuplicate:32});
  for(const seconds of guardsOnly?[]:[0,.4]){const pose=await loadCharacterVisibilityPose(seconds);assert.equal(pose.triangleCount,94800);
    datasets.push({name:'actor-'+seconds,packet:pose.packet,rays:fullRays,pose:{seconds,triangleCount:pose.triangleCount,sourceAsset:pose.sourceAsset}});}
  for(const d of datasets){await save(d.name+'-packet.bin',Buffer.from(d.packet.data.buffer));await save(d.name+'-rays.bin',Buffer.from(d.rays.buffer));}
  await save('builder-source.mjs',await readFile(new URL('../shaders/webgpu/character-root-uniform.mjs',import.meta.url)));
  await save('driver-source.mjs',await readFile(fileURLToPath(import.meta.url)));
  await save('canonical-character.wgsl',chunk);await save('ray-names.json',fixture.names);
  const code=`struct Case { ro:vec4f,rd:vec4f,params:vec4i, }
@group(0) @binding(0) var<storage,read> cases:array<Case>;
@group(0) @binding(1) var<storage,read_write> outputs:array<vec4f>;
@group(0) @binding(2) var<uniform> dimensions:vec4u;
@group(0) @binding(7) var<storage, read> characterTris: array<f32>;
${triangle}\n${query}\n${direction}
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=dimensions.x){return;}let c=cases[gid.x];let rd=fixtureDirection(c);
  let anyHit=characterBvhQuery(c.ro.xyz,rd,c.ro.w,c.params.x,c.params.y,true);
  let nearest=characterBvhQuery(c.ro.xyz,rd,c.ro.w,c.params.x,c.params.y,false);
  outputs[gid.x]=vec4f(anyHit,nearest,select(0.0,1.0,anyHit>0.0),f32(c.params.z));
}`;
  await save('reference.wgsl',code);
  const candidates=new Map();for(const base of [0,131264]){const s=buildCharacterRootUniform(code,{entryPoint:'main',rootFloatBase:base,selector,canonicalCharacterSource:chunk});
    candidates.set('candidate-'+base,s);await save('candidate-'+base+'.wgsl',s);
    if(guardsOnly){const guard=`triBase - nodes * 8 == ${base} && `;assert.ok(s.includes(guard));
      const broken=s.replace(guard,'');candidates.set('broken-'+base,broken);await save('broken-'+base+'.wgsl',broken);}}
  const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);
  const report={passed:false,guardsOnly,states:[],errors:[],scope:'Exact query/root alias CPU-refit packet controls only; not actual GPU-refit kernel, fullRHI/images/Metal/Vulkan/performance acceptance'};
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter);
    const device=await adapter.requestDevice(),resources=[],own=r=>(resources.push(r),r);
    report.adapter={vendor:adapter.info.vendor,device:adapter.info.device};report.alignment=device.limits.minUniformBufferOffsetAlignment;
    let closing=false;const lost=device.lost.then(info=>{if(!closing)report.errors.push(info.message);});
    device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));device.pushErrorScope('validation');let scope=true;
    try{
      const capacity=Math.max(...datasets.map(d=>d.rays.length/8*3));
      const packetCapacity=Math.max(...datasets.map(d=>Math.ceil(d.packet.data.length/64)*64+d.packet.data.length));
      const chars=own(device.createBuffer({size:(131264+packetCapacity)*4,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}));
      const input=own(device.createBuffer({size:capacity*48,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST}));
      const dimensions=own(device.createBuffer({size:16,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}));
      const output=own(device.createBuffer({size:capacity*16,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST}));
      const read=own(device.createBuffer({size:capacity*16,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST}));
      const visibility=GPUShaderStage.COMPUTE;
      const scene=device.createBindGroupLayout({entries:[0,1,2,7].map(binding=>({binding,visibility,buffer:{type:binding===1?'storage':binding===2?'uniform':'read-only-storage'}}))});
      const empty=device.createBindGroupLayout({entries:[]}),rootLayout=device.createBindGroupLayout({entries:[{binding:0,visibility,buffer:{type:'uniform',minBindingSize:32}}]});
      const layout=device.createPipelineLayout({bindGroupLayouts:[scene,empty,empty,rootLayout]});
      const pipelines=new Map();
      for(const [name,source]of [['reference',code],...candidates]){
        const module=device.createShaderModule({code:source}),messages=(await module.getCompilationInfo()).messages;
        await save(name+'-diagnostics.json',messages.map(m=>({type:m.type,message:m.message})));assert.ok(!messages.some(m=>m.type==='error'));
        pipelines.set(name,await device.createComputePipelineAsync({layout,compute:{module,entryPoint:'main'}}));
      }
      const group=device.createBindGroup({layout:scene,entries:[{binding:0,resource:{buffer:input}},{binding:1,resource:{buffer:output}},
        {binding:2,resource:{buffer:dimensions}},{binding:7,resource:{buffer:chars}}]});
      const eg=device.createBindGroup({layout:empty,entries:[]});const actorResults=[];
      for(const d of datasets)for(const base of [0,131264]){
        assert.equal(base*4%report.alignment,0);
        const n=d.rays.length/8,count=n*3,duplicateBase=Math.ceil(d.packet.data.length/64)*64;
        const data=new Float32Array(count*12),ints=new Int32Array(data.buffer);
        for(let kind=0;kind<3;kind++)for(let i=0;i<n;i++){
          const at=(kind*n+i)*12;data.set(d.rays.subarray(i*8,i*8+8),at);
          if(kind===1&&d.translateDuplicate)data[at]=Math.fround(data[at]+d.translateDuplicate);
          ints[at+8]=kind===2?0:d.packet.nodeCount;ints[at+9]=kind===2?0:base+(kind===1?duplicateBase:0)+d.packet.triangleOffset;ints[at+10]=kind;
        }
        const name=d.name+'-base'+base;
        await save(name+'-input.bin',Buffer.from(data.buffer));
        device.queue.writeBuffer(input,0,data);device.queue.writeBuffer(dimensions,0,new Uint32Array([count,0,0,0]));
        const duplicate=new Float32Array(d.packet.data);
        if(d.translateDuplicate){
          for(let i=0;i<d.packet.nodeCount;i++){duplicate[i*8]+=d.translateDuplicate;duplicate[i*8+4]+=d.translateDuplicate;}
          for(let i=d.packet.triangleOffset;i<duplicate.length;i+=16)for(const j of [0,3,6])duplicate[i+j]+=d.translateDuplicate;
          await save(name+'-duplicate-packet.bin',Buffer.from(duplicate.buffer));
        }
        device.queue.writeBuffer(chars,base*4,d.packet.data);device.queue.writeBuffer(chars,(base+duplicateBase)*4,duplicate);
        if(d.escapeMismatch)device.queue.writeBuffer(chars,base*4+12,new Float32Array([1]));
        const rootGroup=device.createBindGroup({layout:rootLayout,entries:[{binding:0,resource:{buffer:chars,offset:base*4,size:32}}]});
        let reference,guardWitnesses=0;
        for(const role of guardsOnly?['reference','candidate','broken']:['reference','candidate']){
          device.queue.writeBuffer(output,0,new Uint32Array(capacity*4).fill(0x7fc00000));
          const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();
          pass.setPipeline(pipelines.get(role==='reference'?role:role+'-'+base));pass.setBindGroup(0,group);pass.setBindGroup(1,eg);pass.setBindGroup(2,eg);pass.setBindGroup(3,rootGroup);
          pass.dispatchWorkgroups(Math.ceil(count/64));pass.end();encoder.copyBufferToBuffer(output,0,read,0,count*16);device.queue.submit([encoder.finish()]);
          await read.mapAsync(GPUMapMode.READ,0,count*16);const bytes=Buffer.from(read.getMappedRange(0,count*16).slice(0));read.unmap();
          await save(name+'-'+role+'.bin',bytes);
          if(role==='reference')reference=bytes;
          else if(role==='candidate')assert.ok(bytes.equals(reference),'Complete query output '+name);
          else{
            for(let i=0;i<n;i++){const at=(n+i)*16;if(reference.readFloatLE(at)>0&&bytes.readFloatLE(at)===-1)guardWitnesses++;}
            assert.ok(guardWitnesses>0,'Removing base guard must cause real false misses');
          }
        }
        let hits=0,misses=0;
        for(let i=0;i<n;i++){
          const at=i*16;if(!d.translateDuplicate)assert.ok(reference.subarray(at,at+12).equals(reference.subarray((n+i)*16,(n+i)*16+12)),'Different aligned source-base output agreement');
          assert.deepEqual([0,4,8,12].map(k=>reference.readFloatLE((2*n+i)*16+k)),[-1,-1,0,2]);
          if(reference.readFloatLE(at)>0)hits++;else misses++;
        }
        assert.ok(hits>0&&misses>0,'Positive full hit/miss controls');
        for(let i=0;i<reference.length;i+=4)assert.ok(Number.isFinite(reference.readFloatLE(i)));
        report.states.push({name,base,count,rayCount:n,nodeCount:d.packet.nodeCount,triangleOffset:d.packet.triangleOffset,
          packetSha256:sha(Buffer.from(d.packet.data.buffer)),duplicateBase,escapeMismatch:!!d.escapeMismatch,pose:d.pose??null,
          exact:true,hits,misses,translateDuplicate:d.translateDuplicate??0,guardWitnesses,sha256:sha(reference)});
        if(d.pose&&base===0)actorResults.push(reference);
      }
      if(!guardsOnly){assert.equal(actorResults.length,2);assert.ok(!actorResults[0].equals(actorResults[1]),'Animated geometry changes actual query results');}
      assert.equal(await device.popErrorScope(),null);scope=false;assert.deepEqual(report.errors,[]);report.passed=true;
    }finally{
      if(scope)report.validationError=(await device.popErrorScope())?.message??null;
      for(const r of resources.reverse())r.destroy();report.resourcesDestroyed=resources.length;closing=true;device.destroy();await lost;await save('report.json',report);
    }
  });
}
const [dawn,out,root,child]=process.argv.slice(2);assert.ok(dawn&&out&&root);
if(child==='child')await run(resolve(dawn),resolve(out),resolve(root));
else{
  await mkdir(resolve(out));const logs={stdout:[],stderr:[]};
  const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(resolve(out),'probe'),resolve(root),'child'],
    {deadlineMs:120000,onOutput:(name,data)=>logs[name].push(data)});
  for(const [name,chunks]of Object.entries(logs))await writeFile(join(out,name+'.log'),Buffer.concat(chunks));
  await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
}
