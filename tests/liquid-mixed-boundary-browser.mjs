import { createLiquidFluidGpu } from '../rhi/liquid-fluid-gpu.mjs';
import { createLiquidFloorBoundaryGpu } from '../rhi/liquid-floor-boundary-gpu.mjs';
import { createLiquidMixedBoundaryGpu } from '../rhi/liquid-mixed-boundary-gpu.mjs';
import { createGlassLiquidScene } from '../engine/game/glass-liquid-scene.mjs';
import { surfaceEnergyBoundaryReference } from '../engine/water/surface-energy-boundary-reference.mjs';
import { rigidBoundaryImpulseReference } from '../engine/water/rigid-boundary-impulse-reference.mjs';

const implicit = new URLSearchParams(location.search).get('implicit') === '1';
const report={kind:implicit?'implicit-floor-root-v1':'mixed-boundary-root-v1',cases:[],errors:[],passed:false};
const show=()=>document.querySelector('#results').textContent=JSON.stringify(report,null,2);
const assert=(ok,message)=>{if(!ok)throw Error(message);};
async function read(device,source,size){
  const b=device.createBuffer({size,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
  try{const e=device.createCommandEncoder();e.copyBufferToBuffer(source,0,b,0,size);device.queue.submit([e.finish()]);
    await b.mapAsync(GPUMapMode.READ);const bytes=b.getMappedRange().slice(0);b.unmap();return bytes;
  }finally{b.destroy();}
}
function posePoint(p,q,origin){
  const n=Math.hypot(...q),[x,y,z,w]=q.map(v=>v/n),[a,b,c]=p;
  return [origin[0]+(1-2*(y*y+z*z))*a+2*(x*y-z*w)*b+2*(x*z+y*w)*c,
    origin[1]+2*(x*y+z*w)*a+(1-2*(x*x+z*z))*b+2*(y*z-x*w)*c,
    origin[2]+2*(x*z-y*w)*a+2*(y*z+x*w)*b+(1-2*(x*x+y*y))*c];
}
async function run(){
  let device,fluid,floor,failedFloor,mixed,bodyPositions,bodyVolumes;
  const physical={spacing:.008,epsilon:.05,gammaFV:.072,gammaFB:.031,gammaBV:.092,gammaBF:.047};
  try{
    const adapter=await navigator.gpu?.requestAdapter();assert(adapter,'WebGPU unavailable');device=await adapter.requestDevice();
    device.addEventListener('uncapturederror',e=>{report.errors.push(e.error.message);show();});
    const files={contact:'liquid-glass-contact',motion:'liquid-motion',density:'liquid-density',frame:'liquid-frame',
      root:'liquid-root',boundaryNeighbors:'liquid-boundary-neighbors',boundaryEnergy:'liquid-surface-energy-boundary',
      boundaryKick:'liquid-boundary-kick',boundaryPose:'liquid-boundary-pose',rigidReaction:'liquid-rigid-reaction',
      floor:'liquid-floor-boundary',counts:'liquid-boundary-count',implicitFloor:'liquid-implicit-floor'};
    const sources={};report.shaderHashes={};for(const [key,file]of Object.entries(files)){
      const response=await fetch(`../shaders/compute/${file}.wgsl`,{cache:'no-store'});assert(response.ok,`HTTP ${file}`);
      sources[key]=await response.text();
      report.shaderHashes[key]=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
        new TextEncoder().encode(sources[key].replaceAll('\r\n','\n')))),n=>n.toString(16).padStart(2,'0')).join('');
    }
    sources.floorBoundary = sources.floor;
    const poison=device.createComputePipeline({layout:'auto',compute:{entryPoint:'poisonTails',module:device.createShaderModule({code:`
@group(0) @binding(0) var<storage,read_write> positions:array<vec4f>;
@group(0) @binding(1) var<storage,read_write> volumes:array<f32>;
@group(0) @binding(2) var<storage,read> status:array<u32>;
@compute @workgroup_size(64) fn poisonTails(@builtin(global_invocation_id) gid:vec3u){
 if(status[0]!=0u){return;}let i=status[2]+gid.x;
 if(i<arrayLength(&positions)&&i<arrayLength(&volumes)){
  let invalid=bitcast<f32>(status[0]|0x7fc00000u);positions[i]=vec4f(invalid);volumes[i]=invalid;
 }
}`})}});
    floor=await createLiquidFloorBoundaryGpu(device,sources.floor,{fluidCapacity:2,spacing:.008,floorY:.285,sampleCapacity:1024});
    failedFloor=await createLiquidFloorBoundaryGpu(device,sources.floor,{fluidCapacity:2,spacing:.008,floorY:.285,sampleCapacity:1});
    mixed=await createLiquidMixedBoundaryGpu(device,sources.counts,{bodyCount:1,floorCapacity:1024});
    bodyPositions=device.createBuffer({size:16,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST});
    bodyVolumes=device.createBuffer({size:4,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST});
    const volume=Math.fround(.008**3);device.queue.writeBuffer(bodyVolumes,0,new Float32Array([volume]));
    fluid=await createLiquidFluidGpu(device,sources,{capacity:2,bucketCount:64,
      boundaryEnergy:{...physical,boundaryCapacity:implicit?1:1025,weightedVolumes:true,dynamicCounts:!implicit,
        ...(implicit?{implicitFloor:{floorY:.285}}:{}),
        poseFromVessel:true,rigidReaction:true,maxEdges:1000000}});
    const scene=createGlassLiquidScene(), half=Math.SQRT1_2;
    const fixtures=[
      {name:'identity glass prefix plus floor',body:[0,.29,0],q:[0,0,0,1]},
      {name:'quarter-turn glass prefix plus floor',body:[.29,0,0],q:[0,0,half,half]},
      {name:'translated glass prefix plus floor',body:[-.01,.29,0],q:[0,0,0,1],origin:[.01,0,0]},
      {name:'far glass receives no floor reaction',body:[0,.7,0],q:[0,0,0,1],far:true},
      {name:'empty floor retains glass prefix',body:[0,.39,0],q:[0,0,0,1],y:.4},
      {name:'resumed floor with poisoned inactive tails',body:[0,.29,0],q:[0,0,0,1],poison:true},
      {name:'paused mixed boundary preserves physical state',body:[0,.29,0],q:[0,0,0,1],paused:true},
      {name:'healthy mixed frame before rejection',body:[0,.29,0],q:[0,0,0,1]},
      {name:'failed producer preserves previous healthy publication',body:[0,.29,0],q:[0,0,0,1],reject:true},
    ];
    for(const fixture of fixtures){
      const initial=new Float32Array([0,fixture.y??.3,0,7,.012,fixture.y??.3,0,-7]),zeros=new Float32Array(8);
      const vessel=scene.initialVessel.slice(),origin=fixture.origin??[0,0,0];vessel.set(origin);vessel.set(fixture.q,4);
      let frozenPositions=initial,frozenVelocities=zeros,frozenVessel=vessel;
      if(fixture.reject){
        frozenPositions=new Float32Array(await read(device,fluid.positions,32));
        frozenVelocities=new Float32Array(await read(device,fluid.velocities,32));
        frozenVessel=new Float32Array(await read(device,fluid.vessel,48));
      }else fluid.upload(initial,zeros,vessel,2);
      device.queue.writeBuffer(bodyPositions,0,new Float32Array([...fixture.body,9]));
      device.queue.writeBuffer(bodyVolumes,0,new Float32Array([implicit&&fixture.reject?0:volume]));
      const producer=fixture.reject?failedFloor:floor,e=device.createCommandEncoder();
      const staged=producer.encode(e,fluid.positions,2);
      if(fixture.poison){
        const group=device.createBindGroup({layout:poison.getBindGroupLayout(0),entries:[producer.positions,producer.volumes,producer.status]
          .map((buffer,binding)=>({binding,resource:{buffer}}))});
        const p=e.beginComputePass();p.setPipeline(poison);p.setBindGroup(0,group);p.dispatchWorkgroups(16);p.end();
      }
      // A rejected producer is smaller than the merged reserve; supply a full-size retained dummy tail.
      const boundary=implicit?{positions:bodyPositions,volumes:bodyVolumes,count:1,bodyCount:1,resources:[]}
        :mixed.encode(e,{bodyPositions,bodyVolumes,floorPositions:fixture.reject?floor.positions:producer.positions,
        floorVolumes:fixture.reject?floor.volumes:producer.volumes,floorStatus:producer.status,countF:2});
      device.queue.submit([e.finish()]);
      const packet=scene.initialMotion.slice();packet.fill(0,0,3);packet[3]=fixture.paused?0:Math.fround(1/120);
      packet.set(origin,12);packet.set(fixture.q,16);packet.set(origin,20);packet.set(fixture.q,24);packet[11]=Math.fround(.285);
      if(fixture.reject){
        packet.set(frozenVessel.slice(0,3),12);packet.set(frozenVessel.slice(4,8),16);
        packet.set(frozenVessel.slice(0,3),20);packet.set(frozenVessel.slice(4,8),24);
      }
      let result;
      try{result=fluid.stepFrame([packet],{...scene.density,boundary});await device.queue.onSubmittedWorkDone();}
      finally{for(const resource of [...staged.uniforms,...boundary.resources])resource.destroy();}
      const status=new Uint32Array(await read(device,result.status,16)),energy=new Uint32Array(await read(device,result.capillaryStatus,16));
      const positions=new Float32Array(await read(device,result.positions,32)),velocities=new Float32Array(await read(device,result.velocities,32));
      const feedback=new Float32Array(await read(device,result.boundaryReaction.buffer,48));
      const committedVessel=new Float32Array(await read(device,result.vessel,48));
      let forceError=0,impulseError=0,countB=0;
      if(fixture.reject){
        assert(status[0]!==0,'failed producer accepted');
        assert(positions.every((v,i)=>Object.is(v,frozenPositions[i]))&&velocities.every((v,i)=>Object.is(v,frozenVelocities[i])),'failed root changed physical fluid');
        assert(committedVessel.every((v,i)=>Object.is(v,frozenVessel[i])),'failed root changed vessel/clock');
        assert(feedback.slice(0,8).every(v=>v===0),'failed root published body reaction');
      }else{
        assert(status[0]===0&&energy[0]===0,`mixed root/energy rejected ${status}/${energy}`);
        const floorStatus=new Uint32Array(await read(device,producer.status,16));countB=1+floorStatus[2];
        const B=new Float32Array(countB*4);B.set([...posePoint(fixture.body,Array.from(vessel.slice(4,8)),origin),9]);
        if(countB>1)B.set(new Float32Array(await read(device,producer.positions,(countB-1)*16)),4);
        const volumesB=new Float32Array(countB);volumesB[0]=volume;
        if(countB>1)volumesB.set(new Float32Array(await read(device,producer.volumes,(countB-1)*4)),1);
        const oracle=surfaceEnergyBoundaryReference(initial,B,{...physical,maxVisits:512,volumesB});
        const force=new Float32Array(await read(device,fluid._boundaryCapillary.forces,(implicit?3:2+countB)*16));
        const expected=new Float64Array([...oracle.forceF,...oracle.forceB]);
        force.forEach((v,i)=>{forceError=Math.max(forceError,Math.abs(v-expected[i]));
          assert(Math.abs(v-expected[i])<=Math.max(2e-8,Math.abs(expected[i])*1e-4),'mixed force oracle mismatch');});
        const reaction=rigidBoundaryImpulseReference(B,expected,{countF:2,countB,bodyCount:1,center:[0,0,0],dt:packet[3]});
        [...reaction.linear,...reaction.angular].forEach((v,i)=>{const got=feedback[i<3?i:i+1];
          impulseError=Math.max(impulseError,Math.abs(got-v));assert(Math.abs(got-v)<1e-9,'glass reaction oracle mismatch');});
        const realCount=implicit?3:2+countB;
        assert(energy[1]===realCount&&energy[3]===realCount,'inactive merged tails counted');
        if(implicit)assert(energy[2]===realCount*729,'implicit work proof mismatch');
        if(fixture.far)assert(feedback.slice(0,8).every(v=>v===0),'floor force leaked into glass reaction');
        if(!fixture.far&&!fixture.paused)assert(Math.hypot(...feedback.slice(0,3))>1e-12,'missing glass reaction');
        if(fixture.paused)assert(positions.every((v,i)=>Object.is(v,initial[i]))&&velocities.every((v,i)=>Object.is(v,zeros[i])),'pause changed fluid');
      }
      const name=implicit?fixture.name.replace('resumed floor with poisoned inactive tails','resumed implicit floor')
        .replace('failed producer preserves previous healthy publication','zero body volume preserves previous healthy publication'):fixture.name;
      report.cases.push({name,countB:implicit?1:countB,explicitOracleFloorCount:implicit?Math.max(0,countB-1):undefined,
        status:Array.from(status),energy:Array.from(energy),forceError,impulseError,passed:true});show();
    }
    report.passed=report.errors.length===0;
  }catch(error){report.errors.push(error.stack??String(error));}
  finally{if(device){await device.queue.onSubmittedWorkDone();await fluid?.dispose();floor?.destroy();failedFloor?.destroy();mixed?.destroy();
    bodyPositions?.destroy();bodyVolumes?.destroy();device.destroy();}show();}
}
run();
