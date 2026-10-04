import {createMassCapSideWGSL} from '../engine/water/mass-cap-side-source.mjs';
import {createMassCapSideFixtures} from '../engine/water/mass-cap-side-reference.mjs';
const report={phase:'initializing',errors:[]},owned=[];
const show=()=>{document.querySelector('#results').textContent=JSON.stringify(report,null,2);};
let device,intentional=false,stopped=null;
const fail=e=>{if(stopped)return;stopped=e;report.phase='failed';report.failure=e.message;show();device?.destroy();};
const alive=()=>{if(stopped)throw stopped;};
const watchdog=setTimeout(()=>fail(Error('cap point-side GPU timeout')),45000);
try{
  const adapter=await navigator.gpu?.requestAdapter();alive();if(!adapter)throw Error('WebGPU unavailable');
  device=await adapter.requestDevice();alive();report.adapter={vendor:adapter.info.vendor,architecture:adapter.info.architecture};
  void device.lost.then(info=>{if(!intentional)fail(Error(info.message));});
  device.addEventListener('uncapturederror',e=>{report.errors.push(e.error.message);fail(e.error);});
  const core=[];
  for(const name of ['liquid-mass-cap','liquid-mass-cap-ray']){
    const r=await fetch(`../shaders/compute/${name}.wgsl`,{cache:'no-store'});alive();
    if(!r.ok)throw Error(`shader HTTP ${r.status}`);core.push(await r.text());alive();
  }
  const source=core.join('\n')+'\n'+createMassCapSideWGSL()+`
@group(0) @binding(0) var<storage,read> sideInputs:array<vec4f>;
@group(0) @binding(1) var<storage,read_write> sideResults:array<vec4i>;
@compute @workgroup_size(64)
fn probeSide(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;if(i>=arrayLength(&sideInputs)/3u){return;}
  let j=i*3u;let c=sideInputs[j];let p=sideInputs[j+1u];
  sideResults[i]=vec4i(massCapPointSide(c.xyz,c.w,p.w,p.xyz,sideInputs[j+2u].xyz),0,0,0);
}`;
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(source.replaceAll('\r\n','\n')));alive();
  report.shaderHash=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
  const module=device.createShaderModule({code:source});
  const compilation=await module.getCompilationInfo();alive();
  const errors=compilation.messages.filter(m=>m.type==='error');if(errors.length)throw Error(errors.map(m=>m.message).join('\n'));
  const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'probeSide'}});alive();
  const fixtures=createMassCapSideFixtures(),data=new Float32Array(fixtures.length*12),outBytes=fixtures.length*16;
  fixtures.forEach((f,i)=>data.set(f.input,i*12));
  const buffer=(size,usage)=>{const b=device.createBuffer({size,usage});owned.push(b);return b;};
  const inputs=buffer(data.byteLength,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST),
    results=buffer(outBytes,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC),
    readback=buffer(outBytes,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
  device.queue.writeBuffer(inputs,0,data);
  const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[inputs,results].map((buffer,binding)=>({binding,resource:{buffer}}))});
  const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,group);
  pass.dispatchWorkgroups(Math.ceil(fixtures.length/64));pass.end();encoder.copyBufferToBuffer(results,0,readback,0,outBytes);
  device.queue.submit([encoder.finish()]);await readback.mapAsync(GPUMapMode.READ);alive();
  const actual=new Int32Array(readback.getMappedRange().slice(0));readback.unmap();
  fixtures.forEach((f,i)=>{
    if(actual[i*4]!==f.expected||actual.slice(i*4+1,i*4+4).some(v=>v!==0)){
      report.failedFixture={name:f.name,input:[...f.input],expected:f.expected,actual:[...actual.slice(i*4,i*4+4)]};
      throw Error(`${f.name}: point side differs from independent oracle`);
    }
  });
  report.phase='passed';report.cases=fixtures.length;report.scope='Actual pure point-side operator, not scene optics or wet-contact acceptance';
}catch(e){report.phase='failed';report.failure=e.message;}
finally{clearTimeout(watchdog);intentional=true;device?.destroy();owned.forEach(b=>b.destroy());show();}
