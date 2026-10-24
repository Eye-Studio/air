import {createSpectralCascadeSeeds} from '../engine/water/spectral-cascade-seed.mjs';
import {createSpectralCascadeMesh} from '../engine/water/spectral-cascade-mesh.mjs';
import {refitWaterTriangleVisibility} from '../engine/water/triangle-visibility-plan.mjs';
import {WATER_TRIANGLE_CLUSTER_SIZE} from '../engine/water/triangle-visibility-contract.mjs';
import {createWaterCascadeGeometry} from '../rhi/water-cascade-geometry.mjs';
const button=document.querySelector('#run'),output=document.querySelector('#result');
button.onclick=async()=>{
  button.disabled=true;let device,owner;const tokens=[],errors=[];
  const assert=(ok,message)=>{if(!ok)throw Error(message);};
  async function read(buffer){
    const staging=device.createBuffer({size:buffer.size,usage:1|8});let mapped=false;
    try{
      const encoder=device.createCommandEncoder();encoder.copyBufferToBuffer(buffer,0,staging,0,buffer.size);
      device.queue.submit([encoder.finish()]);await device.queue.onSubmittedWorkDone();
      await staging.mapAsync(1);mapped=true;return staging.getMappedRange().slice(0);
    }finally{if(mapped)staging.unmap();staging.destroy();}
  }
  try{
    const adapter=await navigator.gpu?.requestAdapter();assert(adapter,'WebGPU adapter unavailable');
    device=await adapter.requestDevice();device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
    const seeds=createSpectralCascadeSeeds({depth:12,peakPeriod:1.2175147841632286,significantHeight:.17387757173366145,seed:1});
    owner=await createWaterCascadeGeometry(device,{seeds:seeds.cascades.map(c=>c.seed),triangleVisibility:true});
    const first=await owner.produce({time:12.5});assert(first.accepted,'First geometry rejected: '+first.reason);tokens.push(first.token);
    const binding=owner.getBinding(first.token),vertices=new Float32Array(await read(binding.vertices));
    const actual=await read(binding.visibilityNodes),cpu=refitWaterTriangleVisibility(binding.visibilityPlan,{vertices,indices:createSpectralCascadeMesh().indices});
    const actualU=new Uint32Array(actual),cpuU=new Uint32Array(cpu),actualF=new Float32Array(actual),cpuF=new Float32Array(cpu);
    let boundLanes=0,maxError=0;
    for(let node=0;node<binding.visibilityPlan.nodeCount;node++){
      const at=node*8;assert(actualU[at+3]===cpuU[at+3]&&actualU[at+7]===cpuU[at+7],'Node metadata mismatch '+node);
      for(const lane of [0,1,2,4,5,6]){
        const error=Math.abs(actualF[at+lane]-cpuF[at+lane]);maxError=Math.max(maxError,error);boundLanes++;
        assert(Number.isFinite(error)&&error<=1e-6+Math.abs(cpuF[at+lane])*2e-7,'Bound mismatch '+node+'/'+lane);
      }
    }
    const second=await owner.produce({time:12.5+1/30});assert(second.accepted,'Second geometry rejected: '+second.reason);tokens.push(second.token);
    const next=new Uint32Array(await read(owner.getBinding(second.token).visibilityNodes)),held=new Uint32Array(await read(binding.visibilityNodes));
    assert(held.every((v,i)=>v===actualU[i]),'Held generation overwritten');assert(next.some((v,i)=>v!==actualU[i]),'Hierarchy did not evolve');
    assert(!errors.length,errors.join('\n'));output.textContent=JSON.stringify({passed:true,clusterSize:WATER_TRIANGLE_CLUSTER_SIZE,
      triangleCount:binding.visibilityPlan.triangleCount,nodeCount:binding.visibilityPlan.nodeCount,nodeBytes:actual.byteLength,
      boundLanes,maxError,oldLeaseUnchanged:true,evolves:true,errors,scope:'actual producer tree only; not lake optics or performance'},null,2);
  }catch(error){output.textContent=JSON.stringify({passed:false,error:error.message,errors},null,2);}
  finally{
    try{
      if(device){for(const token of tokens)await owner.release(token,device.queue.onSubmittedWorkDone());await owner?.dispose();}
      output.textContent=JSON.stringify({...JSON.parse(output.textContent),resourcesRetired:true},null,2);
    }catch(error){output.textContent=JSON.stringify({passed:false,retirementError:error.message,errors},null,2);}
    finally{device?.destroy();button.disabled=false;}
  }
};
