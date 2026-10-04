import { assembleLiquidSparseSupport } from '../engine/water/liquid-sparse-source.mjs';
import { planLiquidSupportTiles } from '../engine/water/liquid-sparse-support.mjs';
import { createLiquidSparseSupportGpu } from '../rhi/liquid-sparse-support-gpu.mjs';
import { createGlassLiquidScene } from '../engine/game/glass-liquid-scene.mjs';
import { packSparseOracle } from './liquid-sparse-oracle.mjs';

const output=document.getElementById('results');
const report={phase:'initializing',cases:[],errors:[]};
const show=()=>{output.textContent=JSON.stringify(report,null,2);};
const pack=points=>new Float32Array(points.flatMap(p=>[...p,1]));
let device;
try {
  const adapter=await navigator.gpu?.requestAdapter();
  if(!adapter) throw Error('WebGPU unavailable');
  device=await adapter.requestDevice();
  device.addEventListener('uncapturederror',e=>{report.errors.push(e.error.message);show();});
  report.adapter={vendor:adapter.info.vendor,architecture:adapter.info.architecture};
  const load=async file=>{
    const r=await fetch(`../shaders/compute/${file}.wgsl`,{cache:'no-store'});
    if(!r.ok) throw Error(`${file}: HTTP ${r.status}`); return r.text();
  };
  const source=assembleLiquidSparseSupport(await load('liquid-sparse-support'),await load('liquid-surface'));
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(source.replaceAll('\r\n','\n')));
  report.shaderHash=Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
  const seed=createGlassLiquidScene();
  const points=Array.from({length:48},(_,i)=>[Math.fround(Math.sin(i*13)*3),
    Math.fround(Math.cos(i*7)*.06),Math.fround(Math.sin(i*3)*2)]);
  const cases=[
    {name:'empty',positions:pack([])},
    {name:'dyadic-boundaries',positions:pack([[.125,.125,.125],[-.125,-.125,-.125]]),pitch:.015625,supportRadius:.0625},
    {name:'separated',positions:pack([[0,0,0],[2.5544,.09443,2.02746]])},
    {name:'random',positions:pack(points)},
    {name:'odd-tile-negative',positions:pack(points.slice(0,12)),tileCells:3},
    {name:'authored-seed',positions:seed.positions},
    {name:'near-local-limit',positions:pack([[4095.9,.01,-4095.9],[-4095.9,.03,4095.9]])},
    {name:'exact-capacity',positions:pack([[.03125,.03125,.03125]]),supportRadius:.001,referenceCapacity:1,tileCapacity:1},
    {name:'reference-overflow',positions:pack([[0,0,0]]),supportRadius:.001,referenceCapacity:1,reject:true},
    {name:'tile-overflow',positions:pack([[0,0,0],[2,0,0]]),supportRadius:.001,tileCapacity:1,reject:true},
    {name:'nonfinite',positions:new Float32Array([NaN,0,0,1]),reject:true},
    {name:'local-range',positions:pack([[4096,0,0]]),reject:true},
    {name:'lattice-range',positions:pack([[1,0,0]]),pitch:1e-12,supportRadius:1e-12,seedPoint:[0,0,0],reject:true},
    {name:'sub-f64-support',positions:pack([[1.125,1.125,1.125]]),pitch:.125,supportRadius:2**-60},
    {name:'sub-f64-overflow',positions:pack([[1.125,1.125,1.125]]),pitch:.125,supportRadius:2**-60,
      referenceCapacity:1,seedPoint:[1.1875,1.1875,1.1875],reject:true},
    {name:'skipped-compaction',positions:pack([]),reject:true,skipCompaction:true},
    {name:'rounded-division-limit',positions:pack([[1698.35546875,0,0]]),
      pitch:.00020245999621693045,supportRadius:2**-60,reject:true},
    {name:'corrected-limit-inside',positions:pack([[1698.3553466796875,0,0]]),
      pitch:.00020245999621693045,supportRadius:2**-60},
  ];
  for(const c of cases){
    report.phase=c.name;show();
    const options={pitch:.008,supportRadius:.016,tileCells:8,referenceCapacity:8192,tileCapacity:2048,...c};
    const positions=c.positions;
    if(!(positions instanceof Float32Array)) throw Error('fixture particle payload missing');
    const count=positions.length/4;
    const owned=[],uniforms=[];
    let gpu;
    try {
      gpu=await createLiquidSparseSupportGpu(device,source,options);
      const particles=device.createBuffer({size:Math.max(16,positions.byteLength),
        usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST,mappedAtCreation:true});
      owned.push(particles); new Float32Array(particles.getMappedRange()).set(positions);particles.unmap();
      const readback=device.createBuffer({size:gpu.byteLength+16,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
      owned.push(readback);
      const run=async (n,inject=false)=>{
        const encoder=device.createCommandEncoder();
        const encodeTarget=inject&&c.skipCompaction?{
          copyBufferToBuffer:(...args)=>encoder.copyBufferToBuffer(...args),
          beginComputePass:descriptor=>descriptor.label==='sparse-compactSparseSupport'
            ?{setPipeline(){},setBindGroup(){},dispatchWorkgroups(){},end(){}}
            :encoder.beginComputePass(descriptor),
        }:encoder;
        const result=gpu.encode(encodeTarget,{positions:particles,count:n}); uniforms.push(...result.uniforms);
        encoder.copyBufferToBuffer(gpu.plan,0,readback,0,gpu.byteLength);
        encoder.copyBufferToBuffer(gpu.status,0,readback,gpu.byteLength,16);
        device.queue.submit([encoder.finish()]);await readback.mapAsync(GPUMapMode.READ);
        try{return new Uint32Array(readback.getMappedRange().slice(0));}finally{readback.unmap();}
      };
      const baseline=c.reject?pack([c.seedPoint??[.03125,.03125,.03125]]):pack([]);
      if(c.reject) device.queue.writeBuffer(particles,0,baseline);
      // Preserve populated keys/CSR on failure, not merely an empty header.
      const initial=await run(c.reject?1:0);
      if(initial[gpu.byteLength/4]!==0 || (c.reject && initial[1]===0)) throw Error('invalid rollback baseline');
      if(c.reject) device.queue.writeBuffer(particles,0,positions);
      const start=performance.now(), result=await run(count,true), elapsed=performance.now()-start;
      const status=Array.from(result.slice(gpu.byteLength/4));
      let accepted=status[0]===0, mismatch=null;
      if(c.reject){
        let cpuRejected=false;
        try{planLiquidSupportTiles({positions,count,pitch:options.pitch,supportRadius:options.supportRadius,
          tileCells:options.tileCells,maxTiles:options.tileCapacity,maxReferences:options.referenceCapacity});}
        catch{cpuRejected=true;}
        accepted=status[0]===1 && (cpuRejected||c.skipCompaction) && result.slice(0,gpu.byteLength/4).every((v,i)=>v===initial[i]);
        device.queue.writeBuffer(particles,0,baseline);
        const recovered=await run(1);
        accepted &&= recovered[gpu.byteLength/4]===0 && recovered.slice(0,gpu.byteLength/4).every((v,i)=>v===initial[i]);
      }else{
        const cpu=planLiquidSupportTiles({positions,count,pitch:options.pitch,supportRadius:options.supportRadius,
          tileCells:options.tileCells,maxTiles:options.tileCapacity,maxReferences:options.referenceCapacity});
        const expected=packSparseOracle(cpu,options);
        const index=expected.findIndex((v,i)=>v!==result[i]);
        if(index!==-1){accepted=false;mismatch={index,expected:expected[index],actual:result[index]};}
        accepted &&= status[1]===cpu.tileCount && status[2]===cpu.referenceCount && status[3]===count;
      }
      report.cases.push({name:c.name,accepted,status,mismatch,elapsedEncodeQueueReadbackMs:elapsed});show();
    }finally{
      await device.queue.onSubmittedWorkDone(); uniforms.forEach(b=>b.destroy());owned.forEach(b=>b.destroy());gpu?.destroy();
    }
  }
  report.phase=report.cases.every(c=>c.accepted)&&report.errors.length===0?'passed':'failed';
  report.scope='GPU sparse plan versus CPU oracle/rollback, not sparse scalar reconstruction, puddles, GPU timestamps or gameplay FPS';
}catch(error){report.phase='failed';report.failure=error.message;}
finally{device?.destroy();show();}
