import {filmRayFixtures} from './liquid-film-ray-fixtures.mjs';
import {createFilmRayReference} from '../engine/water/liquid-film-ray-reference.mjs';
const report={kind:'planar-film-ray-gpu-v1',passed:false,cases:[],errors:[],
  scope:'Actual isolated ray/classification checks; not ordinary optics/pouring/FPS acceptance'};
const show=()=>{document.querySelector('#results').textContent=JSON.stringify(report,null,2);};
const check=(ok,message)=>{if(!ok)throw Error(message);};
let device;
const guardMode=new URLSearchParams(location.search).get('guard')??'standalone';
check(['standalone','accepted','rejected'].includes(guardMode),'invalid guard mode');
report.guardMode=guardMode;
try{
  const adapter=await navigator.gpu?.requestAdapter();check(adapter,'WebGPU unavailable');device=await adapter.requestDevice();
  device.addEventListener('uncapturederror',event=>{report.errors.push(event.error.message);show();});
  const guard=guardMode==='standalone'?'':`fn filmPublicationAdmitted()->bool{return ${guardMode==='accepted'};}\n`;
  const source=guard+window.EngineShaderChunks.webgpuRay.createRayLiquidWGSL()+window.EngineRayLiquidFilm.createRayLiquidFilmWGSL({publicationGuard:guardMode!=='standalone'})+`
@group(0) @binding(0) var<storage,read> liquidFilmField:array<vec4f>;
@group(0) @binding(1) var<storage,read> rayInputs:array<vec4f>;
@group(0) @binding(2) var<storage,read_write> rayOutputs:array<vec4f>;
@group(0) @binding(3) var<storage,read> liquidField:array<vec4f>;
@compute @workgroup_size(64)
fn probe(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;if(i>=arrayLength(&rayInputs)/3u){return;}
  let ro=rayInputs[i*3u];let rd=rayInputs[i*3u+1u];let control=rayInputs[i*3u+2u];
  let hit=filmLiquidFieldIntersectAfter(ro.xyz,rd.xyz,ro.w,rd.w,u32(control.x),control.y==1.0);
  rayOutputs[i*3u]=vec4f(hit.t,hit.normal);
  rayOutputs[i*3u+1u]=vec4f(f32(hit.valid),f32(hit.exhausted),f32(hit.entering),f32(filmLiquidContains(ro.xyz)));
  rayOutputs[i*3u+2u]=filmLiquidSample(ro.xyz);
}`;
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(source.replaceAll('\r\n','\n')));
  report.shaderHash=[...new Uint8Array(digest)].map(v=>v.toString(16).padStart(2,'0')).join('');
  device.pushErrorScope('validation');
  const module=device.createShaderModule({code:source,label:'planar liquid ray witness'});
  const info=await module.getCompilationInfo(),errors=info.messages.filter(m=>m.type==='error');
  check(!errors.length,errors.map(m=>`${m.lineNum}:${m.linePos} ${m.message}`).join('\n'));
  const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'probe'}});
  const validation=await device.popErrorScope();check(!validation,validation?.message);
  const upload=data=>{const b=device.createBuffer({size:data.byteLength,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});device.queue.writeBuffer(b,0,data);return b;};
  for(const fixture of filmRayFixtures()){
    const rayData=new Float32Array(fixture.rays.length*12);
    fixture.rays.forEach((r,i)=>rayData.set([...r.origin,r.tMin,...r.dir,r.tMax,r.maxWork,r.knownOrigin?1:0,0,0],i*12));
    const field=upload(fixture.words),rays=upload(rayData),size=fixture.rays.length*48;
    const output=device.createBuffer({size,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC});
    const readback=device.createBuffer({size,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
    device.pushErrorScope('validation');
    try{
      const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[field,rays,output].map((buffer,binding)=>({binding,resource:{buffer}}))});
      const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();
      pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(Math.ceil(fixture.rays.length/64));pass.end();
      encoder.copyBufferToBuffer(output,0,readback,0,size);device.queue.submit([encoder.finish()]);await readback.mapAsync(GPUMapMode.READ);
      const values=new Float32Array(readback.getMappedRange().slice(0));readback.unmap();
      const oracle=fixture.rays.every(r=>r.invalid||r.exhausted)?null:createFilmRayReference(fixture.words);
      let maxTError=0,maxNormalError=0;
      for(let i=0;i<fixture.rays.length;i++){
        const r=fixture.rays[i],at=i*12;
        if(guardMode==='rejected'){
          check(values[at+4]===0&&values[at+5]===0&&values[at+7]===-1,`${fixture.name}: rejected guard consumed field`);
          check([...values.slice(at+8,at+12)].every(v=>v===0),`${fixture.name}: rejected guard sampled field`);
          continue;
        }
        if(r.invalid){check(values[at+4]===0&&values[at+5]===0,`${fixture.name}: invalid publication became hit/miss`);continue;}
        if(r.exhausted){check(values[at+4]===0&&values[at+5]===1,`${fixture.name}: incomplete work became hit/miss`);continue;}
        const p=i*12,origin=[...rayData.slice(p,p+3)],dir=[...rayData.slice(p+4,p+7)];
        const expected=oracle.intersect(origin,dir,{tMin:rayData[p+3],tMax:rayData[p+7],knownOrigin:!!r.knownOrigin});
        check(values[at+4]===expected.valid&&values[at+5]===0,`${fixture.name}: flags ${values.slice(at+4,at+8)}`);
        check(values[at+6]===expected.entering,`${fixture.name}: entering mismatch ray${i}`);
        check(values[at+7]===oracle.contains(origin),`${fixture.name}: origin medium mismatch ray${i}`);
        check((values[at]>=0)===(expected.t>=0),`${fixture.name}: hit/miss mismatch ray${i} actual${values[at]} expected${expected.t}`);
        if(expected.t>=0){
          const e=Math.abs(values[at]-expected.t);maxTError=Math.max(maxTError,e);check(e<=2e-6,`${fixture.name}: t mismatch ray${i}`);
          for(let j=0;j<3;j++){const e=Math.abs(values[at+1+j]-expected.normal[j]);maxNormalError=Math.max(maxNormalError,e);check(e<=2e-4,`${fixture.name}: normal mismatch ray${i}`);}
        }
        const sample=oracle.sample(origin),expectedSample=[sample.height,sample.dx,sample.dz];
        check(values[at+11]===1,`${fixture.name}: sample invalid`);
        for(let j=0;j<3;j++)check(Math.abs(values[at+8+j]-expectedSample[j])<=2e-6+2e-5*Math.abs(expectedSample[j]),`${fixture.name}: sample mismatch ray${i} component${j} actual${values[at+8+j]} expected${expectedSample[j]} at${origin}`);
      }
      report.cases.push({name:fixture.name,rays:fixture.rays.length,maxTError,maxNormalError});show();
    }finally{
      await device.queue.onSubmittedWorkDone();const error=await device.popErrorScope();
      [field,rays,output,readback].forEach(buffer=>buffer.destroy());check(!error,error?.message);
    }
  }
  report.passed=report.errors.length===0;
}catch(error){report.errors.push(error.stack??String(error));}
finally{device?.destroy();show();}
