import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {loadHeadlessRhiHost} from './helpers/headless-rhi-host.mjs';
import {assembleBodyQueryModule} from '../shaders/webgpu/body-query-stage.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const bufferLayout=(binding,type)=>({binding,visibility:4,buffer:{type,minBindingSize:16}});
export function buildSolarWitnessAudit(source,selector,groups,{rows=8,firstRow=160}={}){
  assert.ok(Number.isInteger(rows)&&rows>0&&rows<=20&&Number.isInteger(firstRow)&&firstRow>=0&&firstRow+rows<=320);
  const count=512*rows,slots=count*12;
  const declarations=`
@group(3) @binding(0) var<storage,read_write> solarAuditRays:array<vec4f>;
@group(3) @binding(1) var<storage,read_write> solarAuditCounts:array<u32>;
var<private> solarAuditPixel:u32;
var<private> solarAuditCount:u32;
fn recordSolarAudit(ro:vec3f,rd:vec3f)->f32 {
  if(solarAuditCount<12u){
    let slot=solarAuditPixel*12u+solarAuditCount;
    solarAuditRays[slot*2u]=vec4f(ro,1.0);solarAuditRays[slot*2u+1u]=vec4f(rd,0.0);
  }
  solarAuditCount++;return -1.0;
}
`;
  const range=selector.functionRange(source,'integrateAtmosphereSegmentBounded');
  const anchor='intersectGravityBody(samplePos + sunUp * SURFACE_RAY_BIAS, sunDir)';
  assert.equal(range.text.split(anchor).length,2);
  const instrumented=source.slice(0,range.start)+range.text.replace(anchor,'recordSolarAudit(samplePos + sunUp * SURFACE_RAY_BIAS, sunDir)')+source.slice(range.end);
  const producerEntry=declarations+`
@compute @workgroup_size(64) fn gatherSolarAudit(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=${count}u){return;}
  solarAuditPixel=gid.x;solarAuditCount=0u;
  let pixel=vec2i(i32(gid.x%512u),i32(gid.x/512u)+${firstRow});
  let rd=proCameraRay(proScreenUv(pixel,vec2u(512u,320u)),vec2f(0.0),0.0);
  let closest=intersectGlobalReliefDistance(uCamPos(),rd,0.01,1.0e12);
  if(closest>0.01){
    let unused=integrateAtmosphereSegmentBounded(rd,closest,false,vec3f(1e-4-1e-8));
  }
  solarAuditCounts[gid.x]=solarAuditCount;
}
`;
  const producer=assembleBodyQueryModule(instrumented,selector,groups,producerEntry,'gatherSolarAudit',
    [bufferLayout(0,'storage'),bufferLayout(1,'storage')]);
  const original=selector.functionRange(source,'intersectGlobalReliefDistance');
  const loop='  for (var i = 0; i < stepLimit; i = i + 1) {';
  assert.equal(original.text.split(loop).length,2);
  const stepLimit='  let stepLimit = select(GLOBAL_RELIEF_MAX_STEPS, 1024, globalRelief[0] >= 3.0);';
  assert.equal(original.text.split(stepLimit).length,2);
  const counted=original.text.replace(loop,loop+'\n    solarAuditSteps += 1.0;');
  const reference=original.text.replace('fn intersectGlobalReliefDistance(','fn solarAuditReference(')
    .replace(stepLimit,'  let stepLimit = 32768;')
    .replace(loop,loop+'\n    solarAuditReferenceSteps += 1.0;');
  const querySource=source.slice(0,original.start)+counted+source.slice(original.end)+reference;
  const queryEntry=`
@group(3) @binding(0) var<storage,read> solarAuditRays:array<vec4f>;
@group(3) @binding(1) var<storage,read> solarAuditCounts:array<u32>;
@group(3) @binding(2) var<storage,read_write> solarAuditResults:array<vec4f>;
var<private> solarAuditSteps:f32;
var<private> solarAuditReferenceSteps:f32;
@compute @workgroup_size(64) fn querySolarAudit(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=${slots}u){return;}
  let slot=gid.x;let enabledSlot=slot%12u<solarAuditCounts[slot/12u];
  solarAuditResults[slot*2u]=vec4f(-1.0);solarAuditResults[slot*2u+1u]=vec4f(-1.0);
  if(!enabledSlot){return;}
  let ro=solarAuditRays[slot*2u].xyz;let rd=solarAuditRays[slot*2u+1u].xyz;
  solarAuditSteps=0.0;solarAuditReferenceSteps=0.0;
  let baseline=intersectGravityBody(ro,rd);
  var minimum=1e20;var witnessT=-1.0;
  let shell=intersectGravityBodyShellRange(ro,rd,uGravityBodyRadius()+globalRelief[5]);
  let start=max(0.01001,shell.x);
  let distances=array<f32,6>(16.0,64.0,256.0,1024.0,4096.0,16384.0);
  if(globalReliefEnabled()&&!terrainAtlasActive()&&!terrainPatchPayloadOkAt(0)&&shell.y>=start){
    for(var i=0u;i<6u;i++){
      let t=min(shell.y,start+distances[i]);let value=globalReliefField(ro+rd*t);
      if(value<minimum){minimum=value;witnessT=t;}
      if(t>=shell.y){break;}
    }
  }
  // Deliberately a diagnostic engineering margin, NOT an F32 certificate.
  let coordinateScale=max(max(abs(ro.x),abs(ro.y)),abs(ro.z));
  let margin=max(0.5,max(uGravityBodyRadius(),coordinateScale)*2e-6*globalRelief[6]);
  let strong=minimum < -margin;
  var extended=baseline;
  if(strong&&baseline<=0.0){extended=solarAuditReference(ro,rd,0.01,1e12);}
  solarAuditResults[slot*2u]=vec4f(baseline,minimum,extended,witnessT);
  solarAuditResults[slot*2u+1u]=vec4f(margin,solarAuditSteps,solarAuditReferenceSteps,1.0);
}
`;
  const query=assembleBodyQueryModule(querySource,selector,groups,queryEntry,'querySolarAudit',
    [bufferLayout(0,'read-only-storage'),bufferLayout(1,'read-only-storage'),bufferLayout(2,'storage')]);
  return {producer,query,count,slots,rows,firstRow};
}

async function run(dawn,destination){
  const input=resolve('.air-agents/rocket-atmosphere-budget-fullframe-pair-rhi-gpu-20261111/probe'),out=resolve(destination);
  await mkdir(out);const save=(name,value)=>writeFile(join(out,name),typeof value==='string'||Buffer.isBuffer(value)?value:JSON.stringify(value,null,2),{flag:'wx'});
  const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
  const host=await loadHeadlessRhiHost({gpu:{requestAdapter:async()=>{throw Error('No RHI acquisition');},getPreferredCanvasFormat:()=> 'rgba8unorm'},
    sourceRoot:resolve('.air-agents/indirect-release-20261109'),globals:api.globals});
  const settings=JSON.parse(await readFile(join(input,'input-settings.json'))),sweep=JSON.parse(await readFile(join(input,'sun-sweep.json')));
  const state=sweep.states.find(s=>s.elevation===0&&s.name==='horizon');assert.ok(state);
  const frame={...settings.frame,sunDir:state.sunDir},uniforms=new Float32Array(128);
  host.window.EngineWebGPUUniforms.writeWebGPUUniforms({device:{queue:{writeBuffer(){}}},uniformData:uniforms,
    viewCameraBasis:v=>({forward:v.camForward,right:v.camRight,up:v.camUp}),frame,view:state.view,buffer:null,terrainTileUniform:[0,0,0,0]});
  const source=await readFile(join(input,'budget-candidate-atmosphere.wgsl'),'utf8'),field=await readFile(join(input,'global-relief.bin'));
  const contracts=host.window.EngineWebGPUProPipelines.getProResourceContracts();
  const program=buildSolarWitnessAudit(source,host.window.EngineWgslModuleSelector,[{entries:contracts.sceneLayout},{entries:contracts.layouts.atmosphere},{entries:[]}]);
  await save('settings.json',{frame,view:state.view,count:program.count,slots:program.slots,rows:program.rows,firstRow:program.firstRow,
    scope:'Retained solar queries from bounded finite integration with terrain-only primary roots/baseColor0; empty explicit512B terrain. Not full closest scene, frame timing or certified F32 witness.'});
  await save('frame.bin',Buffer.from(uniforms.buffer));await save('relief.bin',field);await save('source-atmosphere.wgsl',source);
  await save('source-tool.mjs',await readFile(fileURLToPath(import.meta.url)));await save('source-provenance.json',host.provenance);
  const errors=[],compiles=[],lifecycle={allocated:0,destroyed:0,validationPopped:false,queueCompleted:false,deviceDestroyed:false};
  let counts,results;
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    await save('adapter.json',{...adapter.info});const device=await adapter.requestDevice(),owned=[];let closing=false,scoped=false;
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
    const lost=device.lost.then(i=>{if(!closing||i.reason!=='destroyed')errors.push(i.message);});
    const storage=GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC;
    const buffer=(value,usage)=>{const b=device.createBuffer({size:typeof value==='number'?value:value.byteLength,usage});owned.push(b);lifecycle.allocated++;
      if(typeof value!=='number')device.queue.writeBuffer(b,0,value);return b;};
    try{
      device.pushErrorScope('validation');scoped=true;
      const ubo=buffer(uniforms,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST),relief=buffer(field,storage),terrain=buffer(new Float32Array(128),storage);
      const rays=buffer(new Float32Array(program.slots*8).fill(NaN),storage),countBuffer=buffer(new Uint32Array(program.count).fill(0xffffffff),storage);
      const result=buffer(new Float32Array(program.slots*8).fill(NaN),storage);
      const resources=new Map([['0:0',ubo],['0:16',terrain],['0:18',relief],['3:0',rays],['3:1',countBuffer],['3:2',result]]);
      const readback=async(b,size,name)=>{
        const read=buffer(size,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST),encoder=device.createCommandEncoder();
        encoder.copyBufferToBuffer(b,0,read,0,size);device.queue.submit([encoder.finish()]);await read.mapAsync(GPUMapMode.READ);
        const bytes=Buffer.from(read.getMappedRange().slice(0));read.unmap();await save(name,bytes);return bytes;
      };
      for(const [index,p]of [program.producer,program.query].entries()){
        await save('program-'+index+'.wgsl',p.code);await save('program-'+index+'-layout.json',p.bindGroups);
        const layouts=p.bindGroups.map(d=>device.createBindGroupLayout(d));
        const groups=p.bindGroups.map((d,g)=>device.createBindGroup({layout:layouts[g],entries:d.entries.map(e=>{
          const b=resources.get(g+':'+e.binding);assert.ok(b&&e.buffer,'Only explicit captured buffers');return {binding:e.binding,resource:{buffer:b}};
        })}));
        const start=performance.now(),module=device.createShaderModule({code:p.code});
        const messages=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message,lineNum:m.lineNum}));
        await save('compile-'+index+'.json',messages);assert.ok(!messages.some(m=>m.type==='error'));
        const pipeline=await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:layouts}),compute:{module,entryPoint:p.entryPoint}});
        compiles.push({index,ms:performance.now()-start});
        const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);groups.forEach((g,i)=>pass.setBindGroup(i,g));
        pass.dispatchWorkgroups(Math.ceil((index?program.slots:program.count)/64));pass.end();device.queue.submit([encoder.finish()]);
        if(index===0){
          const bytes=await readback(countBuffer,program.count*4,'counts.bin');counts=new Uint32Array(bytes.buffer,bytes.byteOffset,program.count);
          assert.ok(counts.every(n=>n<=12),'Gather must write every count');await readback(rays,program.slots*32,'rays.bin');
        }else{const bytes=await readback(result,program.slots*32,'results.bin');results=new Float32Array(bytes.buffer,bytes.byteOffset,program.slots*8);assert.ok(results.every(Number.isFinite));}
      }
      assert.equal(await device.popErrorScope(),null);scoped=false;lifecycle.validationPopped=true;
      await device.queue.onSubmittedWorkDone();lifecycle.queueCompleted=true;assert.deepEqual(errors,[]);
    }finally{
      if(scoped){const e=await device.popErrorScope();if(e)errors.push(e.message);lifecycle.validationPopped=true;}
      await device.queue.onSubmittedWorkDone();for(const b of owned.reverse()){b.destroy();lifecycle.destroyed++;}
      closing=true;device.destroy();lifecycle.deviceDestroyed=true;await lost;
      await save('lifecycle.json',{...lifecycle,errors});
    }
  });
  const stats={active:0,weak:0,strong:0,strongBaselineMiss:0,strongExtendedMiss:0,baselineExhausted:0,maximumDepth:0};
  for(let i=0;i<program.slots;i++){
    if(i%12>=counts[Math.floor(i/12)]){assert.equal(results[i*8+7],-1);continue;}
    const p=i*8;assert.equal(results[p+7],1);stats.active++;
    stats.weak+=Number(results[p+1]<-.5);const strong=results[p+1]<-results[p+4];stats.strong+=Number(strong);
    stats.strongBaselineMiss+=Number(strong&&results[p]<=0);stats.strongExtendedMiss+=Number(strong&&results[p+2]<=0);
    stats.baselineExhausted+=Number(results[p+5]>=1024);stats.maximumDepth=Math.max(stats.maximumDepth,-results[p+1]);
  }
  await save('report.json',{executionPassed:true,candidateQualified:false,stats,compiles,errors,lifecycle,
    sourceSha256:sha(source),fieldSha256:sha(field),reason:'Existence/savings diagnostic only; engineering margin is not an F32 certificate or full-RHI performance proof.'});
  console.log(JSON.stringify({executionPassed:true,candidateQualified:false,stats,compiles,errors,lifecycle}));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  if(process.argv[2]==='--child')await run(process.argv[3],process.argv[4]);
  else{
    assert.equal(process.argv.length,4);const out=resolve(process.argv[3]);await mkdir(out);const logs={stdout:[],stderr:[]};
    const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),'--child',resolve(process.argv[2]),join(out,'probe')],
      {deadlineMs:180000,onOutput(n,data){logs[n].push(data);}});
    for(const[n,parts]of Object.entries(logs))await writeFile(join(out,n+'.log'),Buffer.concat(parts));
    await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
  }
}
