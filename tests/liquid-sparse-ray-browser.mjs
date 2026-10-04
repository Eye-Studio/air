import { createSparseRayFixtures, createSparseRayControls } from './sparse-ray-fixtures.mjs';
import { createReconstructedSparseRayFixture } from './sparse-ray-reconstructed-fixture.mjs';

const output=document.getElementById('results');
const report={phase:'initializing',cases:[],errors:[]};
const show=()=>{output.textContent=JSON.stringify(report,null,2);};
let device;
try {
  const adapter=await navigator.gpu?.requestAdapter();
  if(!adapter)throw Error('WebGPU unavailable');
  device=await adapter.requestDevice();
  device.addEventListener('uncapturederror',e=>{report.errors.push(e.error.message);show();});
  report.adapter={vendor:adapter.info.vendor,architecture:adapter.info.architecture};
  const factory=window.EngineShaderChunks.webgpuRay;
  const source=factory.createRayLiquidWGSL()+factory.createRayLiquidSparseWGSL()+`
@group(0) @binding(0) var<storage,read> liquidField:array<vec4f>;
@group(0) @binding(1) var<storage,read> rayInputs:array<vec4f>;
@group(0) @binding(2) var<storage,read_write> rayOutputs:array<vec4f>;
@compute @workgroup_size(64)
fn probe(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;if(i>=arrayLength(&rayInputs)/3u){return;}
  let origin=rayInputs[i*3u];let direction=rayInputs[i*3u+1u];
  let hit=sparseLiquidFieldIntersect(origin.xyz,direction.xyz,origin.w,direction.w,u32(rayInputs[i*3u+2u].x));
  rayOutputs[i*3u]=vec4f(hit.t,hit.normal);
  rayOutputs[i*3u+1u]=vec4f(f32(hit.valid),f32(hit.exhausted),f32(hit.entering),0.0);
  let sample=sparseLiquidSample(origin.xyz);
  rayOutputs[i*3u+2u]=vec4f(sample,0.0,0.0);
}`;
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(source.replaceAll('\r\n','\n')));
  report.shaderHash=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
  device.pushErrorScope('validation');
  const module=device.createShaderModule({code:source,label:'sparse liquid reader witness'});
  const compilation=await module.getCompilationInfo();
  const errors=compilation.messages.filter(m=>m.type==='error');
  if(errors.length)throw Error(errors.map(m=>`${m.lineNum}:${m.linePos} ${m.message}`).join('\n'));
  const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'probe'}});
  const validation=await device.popErrorScope();if(validation)throw Error(validation.message);
  const buffer=(data,label)=>{
    const b=device.createBuffer({label,size:data.byteLength,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
    device.queue.writeBuffer(b,0,data);return b;
  };
  async function* fixtures() {
    yield* [...createSparseRayFixtures(),...createSparseRayControls()];
    yield await createReconstructedSparseRayFixture(device);
  }
  for await(const fixture of fixtures()) {
    const data=new Float32Array(fixture.rays.length*12);
    fixture.rays.forEach((r,i)=>data.set([...r.origin,r.tMin,...r.direction,r.tMax,r.maxWork??65536,0,0,0],i*12));
    const field=fixture.fieldBuffer??buffer(fixture.words,fixture.name),rays=buffer(data,'f32 rays');
    const size=fixture.rays.length*48;
    const result=device.createBuffer({size,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC});
    const readback=device.createBuffer({size,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
    try {
      const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[field,rays,result].map((b,binding)=>({binding,resource:{buffer:b}}))});
      const encoder=device.createCommandEncoder();const pass=encoder.beginComputePass();
      pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(Math.ceil(fixture.rays.length/64));pass.end();
      encoder.copyBufferToBuffer(result,0,readback,0,size);device.queue.submit([encoder.finish()]);
      await readback.mapAsync(GPUMapMode.READ);
      const actual=new Float32Array(readback.getMappedRange().slice(0));readback.unmap();
      let maxTError=0,maxNormalError=0;
      fixture.expected.forEach((expected,i)=>{
        const p=i*12;
        if(!Array.from(actual.slice(p,p+12)).every(Number.isFinite))throw Error(`${fixture.name}/${i}: nonfinite GPU output`);
        if(actual[p+4]!==Number(expected.valid)||actual[p+5]!==Number(expected.exhausted)
          ||(actual[p]>=0)!==expected.hit)throw Error(`${fixture.name}/${i}: GPU validity/hit mismatch ${Array.from(actual.slice(p,p+8))}`);
        if(expected.hit) {
          const tError=Math.abs(actual[p]-expected.t);
          const normalError=Math.hypot(...expected.normal.map((v,k)=>v-actual[p+1+k]));
          maxTError=Math.max(maxTError,tError);maxNormalError=Math.max(maxNormalError,normalError);
          if(tError>2e-5||normalError>2e-4||actual[p+6]!==Number(expected.entering))throw Error(`${fixture.name}/${i}: GPU geometry mismatch`);
        }
        const sample=fixture.samples[i];
        if(actual[p+9]!==Number(sample.valid!==false))throw Error(`${fixture.name}/${i}: sample validity mismatch`);
        if(sample.valid!==false&&Math.abs(actual[p+8]-sample.value)>2e-5)throw Error(`${fixture.name}/${i}: scalar sample mismatch`);
      });
      report.cases.push({name:fixture.name,rays:fixture.rays.length,maxTError,maxNormalError,
        directGpuPublication:Boolean(fixture.fieldBuffer),tiles:fixture.tiles,nodes:fixture.nodes,passed:true});show();
    } finally {
      if(fixture.dispose)fixture.dispose();else field.destroy();
      rays.destroy();result.destroy();readback.destroy();
    }
  }
  report.phase='passed';report.scope='Actual GPU sparse reader numerical execution; not gameplay, mass, optical or FPS acceptance';
}catch(error){report.phase='failed';report.failure=error.message;}
finally{device?.destroy();show();}
