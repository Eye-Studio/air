import { createLiquidFluidGpu } from '../rhi/liquid-fluid-gpu.mjs';
import { createLiquidFloorBoundaryGpu } from '../rhi/liquid-floor-boundary-gpu.mjs';
import { createLiquidBoundaryCountGpu } from '../rhi/liquid-boundary-count-gpu.mjs';
import { createGlassLiquidScene } from '../engine/game/glass-liquid-scene.mjs';
import { surfaceEnergyBoundaryReference } from '../engine/water/surface-energy-boundary-reference.mjs';

const report={kind:'dynamic-floor-root-v1',cases:[],errors:[],passed:false};
const show=()=>{document.querySelector('#results').textContent=JSON.stringify(report,null,2);};
const assert=(ok,message)=>{if(!ok)throw Error(message);};
async function read(device,source,size){
  const b=device.createBuffer({size,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
  try{const e=device.createCommandEncoder();e.copyBufferToBuffer(source,0,b,0,size);
    device.queue.submit([e.finish()]);await b.mapAsync(GPUMapMode.READ);
    const bytes=b.getMappedRange().slice(0);b.unmap();return bytes;
  }finally{b.destroy();}
}
async function run(){
  let device,fluid,floor,limitedFloor,exactFloor,counts,intentionalDestroy=false;
  const physical={spacing:.008,epsilon:.05,gammaFV:.072,gammaFB:.031,gammaBV:.092,gammaBF:.047};
  try{
    const adapter=await navigator.gpu?.requestAdapter();if(!adapter)throw Error('WebGPU unavailable');
    device=await adapter.requestDevice();
    device.addEventListener('uncapturederror',e=>{report.errors.push(e.error.message);show();});
    device.lost.then(info=>{if(intentionalDestroy&&info.reason==='destroyed')return;report.errors.push(info.message);show();});
    const files={contact:'liquid-glass-contact',motion:'liquid-motion',density:'liquid-density',frame:'liquid-frame',
      root:'liquid-root',boundaryNeighbors:'liquid-boundary-neighbors',boundaryEnergy:'liquid-surface-energy-boundary',
      boundaryKick:'liquid-boundary-kick',floor:'liquid-floor-boundary',counts:'liquid-boundary-count'};
    const sources={};report.shaderHashes={};
    for(const [key,file]of Object.entries(files)){
      const response=await fetch(`../shaders/compute/${file}.wgsl`,{cache:'no-store'});
      if(!response.ok)throw Error(`${file} HTTP${response.status}`);sources[key]=await response.text();
      report.shaderHashes[key]=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
        new TextEncoder().encode(sources[key].replaceAll('\r\n','\n')))),n=>n.toString(16).padStart(2,'0')).join('');
    }
    const scene=createGlassLiquidScene();
    floor=await createLiquidFloorBoundaryGpu(device,sources.floor,{fluidCapacity:2,spacing:.008,floorY:.285,sampleCapacity:1024});
    limitedFloor=await createLiquidFloorBoundaryGpu(device,sources.floor,{fluidCapacity:2,spacing:.008,floorY:.285,sampleCapacity:1});
    exactFloor=await createLiquidFloorBoundaryGpu(device,sources.floor,{fluidCapacity:2,spacing:.008,floorY:.285,sampleCapacity:244});
    counts=await createLiquidBoundaryCountGpu(device,sources.counts);
    const poison=device.createComputePipeline({layout:'auto',compute:{entryPoint:'poisonTails',
      module:device.createShaderModule({code:`
@group(0) @binding(0) var<storage,read_write> positions:array<vec4f>;
@group(0) @binding(1) var<storage,read_write> volumes:array<f32>;
@group(0) @binding(2) var<storage,read> status:array<u32>;
@compute @workgroup_size(64) fn poisonTails(@builtin(global_invocation_id) gid:vec3u){
 if(status[0]!=0u){return;}let i=status[2]+gid.x;
 if(i<arrayLength(&positions)&&i<arrayLength(&volumes)){
  let invalid=bitcast<f32>(status[0]|0x7fc00000u);
  positions[i]=vec4f(invalid);volumes[i]=invalid;
 }
}`})}});
    fluid=await createLiquidFluidGpu(device,sources,{capacity:2,bucketCount:64,
      boundaryEnergy:{...physical,boundaryCapacity:1024,weightedVolumes:true,dynamicCounts:true,maxEdges:1000000}});
    const fixtures=[
      {name:'adaptive floor nonzero force',points:[0,.3,0,7]},
      {name:'floor count disappears',points:[0,.4,0,7]},
      {name:'floor count resumes on reused owner',points:[0,.3,0,7]},
      {name:'poisoned inactive floor tails ignored',points:[0,.3,0,7],poison:true},
      {name:'two fluid particles dynamic prefix',points:[0,.3,0,7,.012,.3,0,-7]},
      {name:'paused adaptive floor preserves state',points:[0,.3,0,7],paused:true},
      {name:'exact sample capacity succeeds',points:[0,.3,0,7],exact:true},
      {name:'failed floor prevents root publication',points:[0,.3,0,7],reject:true},
      {name:'unexpected producer count rejects root',points:[0,.3,0,7],reject:true,limit:243},
      {name:'fresh healthy producer recovers after rejection',points:[0,.3,0,7]},
    ];
    for(const fixture of fixtures){
      const initial=new Float32Array(fixture.points), countF=initial.length/4, zeros=new Float32Array(initial.length);
      fluid.upload(initial,zeros,scene.initialVessel,countF);
      const producer=fixture.limit?floor:fixture.exact?exactFloor:fixture.reject?limitedFloor:floor;
      const limit=fixture.limit??producer.sampleCapacity;
      const e=device.createCommandEncoder(), f=producer.encode(e,fluid.positions,countF);
      if(fixture.poison){
        const group=device.createBindGroup({layout:poison.getBindGroupLayout(0),entries:[producer.positions,producer.volumes,producer.status]
          .map((buffer,binding)=>({binding,resource:{buffer}}))});
        const p=e.beginComputePass();p.setPipeline(poison);p.setBindGroup(0,group);p.dispatchWorkgroups(Math.ceil(limit/64));p.end();
      }
      const snapshot=counts.encode(e,producer.status,{countF,producerCapacity:limit,boundaryCapacity:limit});
      device.queue.submit([e.finish()]);
      const packet=scene.initialMotion.slice();packet[0]=packet[1]=packet[2]=0;packet[3]=Math.fround(1/120);
      packet[11]=Math.fround(.285);packet[15]=packet[23]=1;if(fixture.paused)packet[3]=0;
      const density={...scene.density,boundary:{positions:producer.positions,volumes:producer.volumes,count:limit,countSnapshot:snapshot}};
      let result;
      try{result=fluid.stepFrame([packet],density);await device.queue.onSubmittedWorkDone();}
      finally{for(const b of [...f.uniforms,...snapshot.resources])b.destroy();}
      const status=new Uint32Array(await read(device,result.status,16));
      const energy=new Uint32Array(await read(device,result.capillaryStatus,16));
      const positions=new Float32Array(await read(device,result.positions,countF*16));
      const velocities=new Float32Array(await read(device,result.velocities,countF*16));
      const vessel=new Float32Array(await read(device,result.vessel,48));
      let forceError=0,countB=0;
      if(fixture.reject){
        assert(status[0]!==0,'failed producer accepted root');
        assert(positions.every((v,i)=>Object.is(v,initial[i]))&&velocities.every((v,i)=>Object.is(v,zeros[i])), 'failed producer changed fluid');
        assert(vessel.every((v,i)=>Object.is(v,scene.initialVessel[i])),'failed producer changed pose/clock');
      }else{
        assert(status[0]===0&&energy[0]===0,`${fixture.name}: root/energy failure ${status}/${energy}`);
        const floorStatus=new Uint32Array(await read(device,producer.status,16));countB=floorStatus[2];
        const B=new Float32Array(await read(device,producer.positions,Math.max(16,countB*16))).slice(0,countB*4);
        const volumesB=new Float32Array(await read(device,producer.volumes,Math.max(4,countB*4))).slice(0,countB);
        const oracle=surfaceEnergyBoundaryReference(initial,B,{...physical,maxVisits:512,volumesB}).forceF;
        const force=new Float32Array(await read(device,fluid._boundaryCapillary.forces,countF*16));
        for(let i=0;i<force.length;i++){
          forceError=Math.max(forceError,Math.abs(force[i]-oracle[i]));
          assert(Math.abs(force[i]-oracle[i])<=Math.max(2e-8,Math.abs(oracle[i])*1e-4),'force differs from independent energy gradient');
        }
        assert(energy[1]===countF+countB&&energy[3]===countF+countB,'energy counted inactive floor tails');
        if(fixture.name==='adaptive floor nonzero force')assert(Math.hypot(...force.slice(0,3))>1e-8,'missing floor force');
        assert(positions.every(Number.isFinite)&&velocities.every(Number.isFinite),'nonfinite fluid publication');
        if(fixture.paused)assert(positions.every((v,i)=>Object.is(v,initial[i]))&&velocities.every((v,i)=>Object.is(v,zeros[i]))
          &&vessel.every((v,i)=>Object.is(v,scene.initialVessel[i])),'pause changed committed fluid/pose/clock');
      }
      report.cases.push({name:fixture.name,countF,countB,status:Array.from(status),energy:Array.from(energy),forceError,passed:true});show();
    }
    const emptyStatus=device.createBuffer({size:16,usage:GPUBufferUsage.STORAGE,mappedAtCreation:true});
    new Uint32Array(emptyStatus.getMappedRange()).fill(0);emptyStatus.unmap();
    const e=device.createCommandEncoder(), a=counts.encode(e,floor.status,{countF:1,producerCapacity:1024,boundaryCapacity:1024}),
      b=counts.encode(e,emptyStatus,{countF:1,producerCapacity:1024,boundaryCapacity:1024});
    device.queue.submit([e.finish()]);
    try{
      const later=new Uint32Array(await read(device,b.buffer,16)), earlier=new Uint32Array(await read(device,a.buffer,16));
      assert(Array.from(earlier).join(',')==='245,244,0,0'&&Array.from(later).join(',')==='1,0,0,0','snapshot overwritten by later encode');
      report.cases.push({name:'reverse reads retain immutable count snapshots',earlier:Array.from(earlier),later:Array.from(later),passed:true});
    }finally{await device.queue.onSubmittedWorkDone();for(const resource of [...a.resources,...b.resources,emptyStatus])resource.destroy();}
    report.passed=report.errors.length===0;
  }catch(error){report.errors.push(error.stack??String(error));}
  finally{
    if(device){try{await device.queue.onSubmittedWorkDone();await fluid?.dispose();floor?.destroy();limitedFloor?.destroy();exactFloor?.destroy();counts?.destroy();}
      catch(error){report.errors.push(`cleanup: ${error.message}`);report.passed=false;}
      intentionalDestroy=true;device.destroy();}
    show();
  }
}
run();
