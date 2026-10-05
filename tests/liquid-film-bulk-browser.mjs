import { createLiquidFilmRoutingGpu } from '../rhi/liquid-film-routing-gpu.mjs';
import { createLiquidFilmMaterializeGpu } from '../rhi/liquid-film-materialize-gpu.mjs';
import { createFilmRoutingSpec, filmRoutingLayout, routeLiquidFilmReference } from '../engine/water/liquid-film-routing.mjs';
import { createLiquidSparseSupportGpu } from '../rhi/liquid-sparse-support-gpu.mjs';
import { createSparseGeometricGpu } from '../rhi/liquid-sparse-geometric-gpu.mjs';
import { assembleLiquidSparseSupport } from '../engine/water/liquid-sparse-source.mjs';
import { assembleLiquidSparseGeometric } from '../engine/water/liquid-sparse-geometric-source.mjs';
import { createLiquidGeometricSpec } from '../engine/water/geometric-field.mjs';
import { planLiquidSupportTiles } from '../engine/water/liquid-sparse-support.mjs';
import { packSparseOracle } from './liquid-sparse-oracle.mjs';

const report={kind:'film-bulk-gpu-v1',passed:false,cases:[],errors:[],shaderHashes:{}};
const show=()=>{document.querySelector('#results').textContent=JSON.stringify(report,null,2);};
const check=(ok,message)=>{if(!ok)throw Error(message);};
const owned=[],owners=[];let device;
const pose=Float32Array.of(0,.1,0,0,0,0,0,1,0,0,0,0);
const spec=createFilmRoutingSpec({floorY:0,radiusM:.004,contactToleranceM:.001,
  footprintM:.02,vesselRadiusM:.1,maxVerticalSpeedMps:.04,volumeM3:1e-6});
const points=(...records)=>Float32Array.from(records.flatMap(p=>[...p,1]));
try{
  const adapter=await navigator.gpu?.requestAdapter();check(adapter,'WebGPU unavailable');
  device=await adapter.requestDevice();
  device.addEventListener('uncapturederror',e=>{report.errors.push(e.error.message);show();});
  const load=async name=>{
    const r=await fetch(`../shaders/compute/${name}.wgsl`,{cache:'no-store'});check(r.ok,`${name} unavailable`);
    const source=await r.text();
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(source.replaceAll('\r\n','\n')));
    report.shaderHashes[name]=[...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,'0')).join('');
    return source;
  };
  const [routingSource,materialSource,supportSource,surfaceSource,geometricSource,coreSource]=await Promise.all(
    ['liquid-film-routing','liquid-film-materialize','liquid-sparse-support','liquid-surface','liquid-sparse-geometric','liquid-geometric-field'].map(load));
  const capacity=new URLSearchParams(location.search).get('capacity')==='8192'?8192:8;
  const layout=filmRoutingLayout(capacity),geometry=createLiquidGeometricSpec({influenceM:.016,particleVolumeM3:spec.volumeM3});
  report.capacity=capacity;
  const parameters={referenceCapacity:512,tileCapacity:64,nodeCapacity:46656,pitch:.008,tileCells:8,geometry};
  const routing=await createLiquidFilmRoutingGpu(device,routingSource,{capacity});owners.push(routing);
  const material=await createLiquidFilmMaterializeGpu(device,materialSource,{capacity});owners.push(material);
  const topology=await createLiquidSparseSupportGpu(device,assembleLiquidSparseSupport(supportSource,surfaceSource),
    {...parameters,supportRadius:geometry.influenceM});owners.push(topology);
  const filmParameters={referenceCapacity:32768,tileCapacity:2048,pitch:.008,supportRadius:spec.footprintM,tileCells:8,planarFilm:true};
  const filmEnabled=new URLSearchParams(location.search).get('film')==='1';
  report.filmPlanning=filmEnabled;
  const filmPlanner=filmEnabled?await createLiquidSparseSupportGpu(device,assembleLiquidSparseSupport(supportSource,surfaceSource),filmParameters):null;
  if(filmPlanner)owners.push(filmPlanner);
  const field=await createSparseGeometricGpu(device,assembleLiquidSparseGeometric(geometricSource,coreSource),parameters);owners.push(field);
  const alloc=size=>{const b=device.createBuffer({size,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST});owned.push(b);return b;};
  const positions=alloc(capacity*16),velocities=alloc(capacity*16),vessel=alloc(48),rootStatus=alloc(4),published=alloc(layout.bytes),frozen=alloc(layout.bytes),negativeWord=alloc(4);
  const fixtures=[
    {name:'mixed bulk/film',p:points([0,.12,0],[.4,spec.radiusM,0],[.03,.14,0])},
    {name:'zero bulk keeps film and coherent pose',p:points([.4,spec.radiusM,0],[.45,spec.radiusM,0]),pose:Float32Array.of(.005,.1,0,0,0,0,0,1,.125,0,0,0)},
    {name:'empty accepted partition',p:new Float32Array()},
    {name:'all bulk',p:points([0,.12,0],[.02,.14,0])},
    {name:'root rejection cannot publish empty bulk',p:points([.4,spec.radiusM,0]),root:1,reject:true,pose:Float32Array.of(.01,.1,0,0,0,0,0,1,.25,0,0,0)},
    {name:'active NaN rejection',p:points([NaN,.12,0]),reject:true},
    {name:'duplicate original identity rejected',p:points([0,.12,0],[.02,.14,0]),corrupt:[layout.bulkIds+1,0],reject:true},
    {name:'film NaN volume rejected',p:points([.4,spec.radiusM,0]),corrupt:[layout.filmDeposits+2,0x7fc00000],reject:true},
    {name:'film padding rejected',p:points([.4,spec.radiusM,0]),corrupt:[layout.filmDeposits+3,0x3f800000],reject:true},
    {name:'malformed partition header rejected',p:points([.4,spec.radiusM,0]),corrupt:[1,capacity+1],reject:true},
    {name:'bulk exceeding host binding bound rejects consumers',p:points([0,.12,0],[.02,.14,0]),bound:1,consumerReject:true},
    {name:'healthy resume',p:points([.45,spec.radiusM,0],[.02,.12,0])},
    {name:'negative film coordinates are floor positions not volume altitude',p:points([.4,spec.radiusM,-.07],[-.4,spec.radiusM,.03])},
  ];
  if(capacity===8192){
    const scattered=new Float32Array(900*4);
    for(let i=0;i<900;i++)scattered.set([.3+(i%30)*.13,spec.radiusM,Math.floor(i/30)*.13,1],i*4);
    fixtures.push({name:'film tile budget rejects without partial publication',p:scattered,filmBudgetReject:true});
    const spread=new Float32Array(483*4);
    for(let i=0;i<483;i++)spread.set([.3+(i%23)*.01,spec.radiusM,Math.floor(i/23)*.01,1],i*4);
    fixtures.push({name:'483 spread floor contributions exact CSR',p:spread});
    const filmPoints=new Float32Array(capacity*4);
    for(let i=0;i<capacity;i++)filmPoints.set([.4,spec.radiusM,0,1],i*4);
    fixtures.push({name:'8192 film-only exact records',p:filmPoints});
    const mixed=filmPoints.slice();mixed.set([0,.12,0,1],(capacity-1)*4);
    fixtures.push({name:'8192 mixed with one bulk',p:mixed});
  }
  let previousField=null,previousFilm=null;
  for(const fixture of fixtures){
    const p=new Float32Array(capacity*4).fill(NaN),v=new Float32Array(capacity*4).fill(NaN);
    p.set(fixture.p);v.fill(0,0,fixture.p.length);
    device.queue.writeBuffer(positions,0,p);device.queue.writeBuffer(velocities,0,v);
    const framePose=fixture.pose??pose;
    device.queue.writeBuffer(vessel,0,framePose);device.queue.writeBuffer(rootStatus,0,Uint32Array.of(fixture.root??0));
    if(fixture.corrupt)device.queue.writeBuffer(negativeWord,0,Uint32Array.of(fixture.corrupt[1]));
    const filmOffset=48+capacity*32+field.byteLength;
    const size=filmOffset+(filmPlanner?16+filmPlanner.byteLength:0);
    const readback=device.createBuffer({size,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
    const uniforms=[];
    device.pushErrorScope('validation');
    try{
      const encoder=device.createCommandEncoder();
      encoder.copyBufferToBuffer(published,0,frozen,0,layout.bytes);
      const route=routing.encode(encoder,{positions,velocities,vessel,rootStatus,count:fixture.p.length/4,spec,published,frozen});uniforms.push(...route.uniforms);
      if(fixture.corrupt)encoder.copyBufferToBuffer(negativeWord,0,published,fixture.corrupt[0]*4,4);
      const routed=material.encode(encoder,{publication:published,routingStatus:route.status});uniforms.push(...routed.uniforms);
      const bound=fixture.bound??capacity;
      const plan=topology.encode(encoder,{positions:routed.bulkPositions,count:bound,counts:routed.counts});uniforms.push(...plan.uniforms);
      const filmPlan=filmPlanner?.encode(encoder,{positions:routed.filmDeposits,count:capacity,counts:routed.counts});
      if(filmPlan)uniforms.push(...filmPlan.uniforms);
      const reconstructed=field.encode(encoder,{positions:routed.bulkPositions,count:bound,counts:routed.counts,vessel,
        plan:plan.plan,planStatus:plan.status,planParameters:topology.parameters});uniforms.push(...reconstructed.uniforms);
      encoder.copyBufferToBuffer(routed.counts,0,readback,0,16);
      encoder.copyBufferToBuffer(plan.status,0,readback,16,16);
      encoder.copyBufferToBuffer(reconstructed.status,0,readback,32,16);
      encoder.copyBufferToBuffer(routed.bulkPositions,0,readback,48,capacity*16);
      encoder.copyBufferToBuffer(routed.filmDeposits,0,readback,48+capacity*16,capacity*16);
      encoder.copyBufferToBuffer(reconstructed.field,0,readback,48+capacity*32,field.byteLength);
      if(filmPlan){
        encoder.copyBufferToBuffer(filmPlan.status,0,readback,filmOffset,16);
        encoder.copyBufferToBuffer(filmPlan.plan,0,readback,filmOffset+16,filmPlanner.byteLength);
      }
      device.queue.submit([encoder.finish()]);await readback.mapAsync(GPUMapMode.READ);
      const bytes=readback.getMappedRange().slice(0);readback.unmap();
      const counts=new Uint32Array(bytes,0,4),planStatus=new Uint32Array(bytes,16,4),fieldStatus=new Uint32Array(bytes,32,4);
      const bulk=new Uint32Array(bytes,48,capacity*4),film=new Uint32Array(bytes,48+capacity*16,capacity*4);
      const actualField=new Uint32Array(bytes,48+capacity*32,field.byteLength/4);
      let filmSummary;
      if(filmPlanner){
        const filmStatus=new Uint32Array(bytes,filmOffset,4),actualPlan=new Uint32Array(bytes,filmOffset+16,filmPlanner.byteLength/4);
        if(fixture.reject||fixture.filmBudgetReject){
          check(filmStatus[0]!==0,`${fixture.name}: failed producer accepted by film planner`);
          check(previousFilm&&actualPlan.every((x,i)=>x===previousFilm[i]),`${fixture.name}: film plan rollback changed`);
          if(fixture.filmBudgetReject){
            const required=planLiquidSupportTiles({positions:new Float32Array(bytes,48+capacity*16,counts[1]*4),
              count:counts[1],...filmParameters,maxTiles:1048576,maxReferences:16777216});
            check(required.tileCount>filmParameters.tileCapacity||required.referenceCount>filmParameters.referenceCapacity,
              `${fixture.name}: rejection was not explained by capacity`);
          }
        }else{
          const filmDeposits=new Float32Array(bytes,48+capacity*16,counts[1]*4);
          const expectedPlan=planLiquidSupportTiles({positions:filmDeposits,count:counts[1],...filmParameters,
            maxTiles:filmParameters.tileCapacity,maxReferences:filmParameters.referenceCapacity});
          const oracle=packSparseOracle(expectedPlan,filmParameters);
          check(filmStatus[0]===0&&filmStatus[3]===counts[1],`${fixture.name}: film planner rejected ${filmStatus}`);
          check(actualPlan.every((x,i)=>x===oracle[i]),`${fixture.name}: film CSR differs from oracle`);
          previousFilm=actualPlan.slice();
        }
        filmSummary={status:[...filmStatus],tiles:actualPlan[1],references:actualPlan[2],mode:actualPlan[7],bitwiseOracle:true};
      }
      if(fixture.consumerReject){
        check(counts[3]===0&&counts[0]===2,`${fixture.name}: producer did not accept two bulk particles`);
        check(planStatus[0]!==0&&fieldStatus[0]!==0,`${fixture.name}: exceeded binding accepted`);
        check(previousField&&actualField.every((x,i)=>x===previousField[i]),`${fixture.name}: rollback changed`);
      }else if(fixture.reject){
        check(counts[3]===2&&counts[0]===0&&counts[1]===0&&counts[2]===0,`${fixture.name}: invalid counts accepted ${counts}`);
        check(planStatus[0]!==0&&fieldStatus[0]!==0,`${fixture.name}: consumer accepted invalid producer`);
        check(bulk.every(x=>x===0)&&film.every(x=>x===0),`${fixture.name}: rejected group leaked`);
        check(previousField&&actualField.every((x,i)=>x===previousField[i]),`${fixture.name}: field rollback changed`);
      }else{
        const expected=routeLiquidFilmReference(fixture.p,v.slice(0,fixture.p.length),framePose,spec,capacity);
        check(counts[3]===0&&counts[0]===expected.bulkCount&&counts[1]===expected.filmCount&&counts[2]===fixture.p.length/4,`${fixture.name}: counts ${counts}`);
        check(planStatus[0]===0&&fieldStatus[0]===0,`${fixture.name}: surface rejected ${planStatus}/${fieldStatus}`);
        check(actualField[3]===expected.bulkCount,`${fixture.name}: CPU capacity used as actual count`);
        check(bulk.every((x,i)=>x===expected.words[layout.bulkPositions+i]),`${fixture.name}: bulk/tail changed`);
        check(film.every((x,i)=>x===expected.words[layout.filmDeposits+i]),`${fixture.name}: film/tail lost`);
        check(actualField.slice(16,28).every((x,i)=>x===new Uint32Array(framePose.buffer)[i]),`${fixture.name}: pose changed`);
        previousField=actualField.slice();
      }
      const error=await device.popErrorScope();check(!error,error?.message);
      report.cases.push({name:fixture.name,counts:[...counts],planStatus:[...planStatus],fieldStatus:[...fieldStatus],nodes:actualField[2],film:filmSummary});show();
    }finally{await device.queue.onSubmittedWorkDone();uniforms.forEach(b=>b.destroy());readback.destroy();}
  }
  report.passed=report.errors.length===0;
}catch(error){report.errors.push(error.stack??String(error));}
finally{if(device)await device.queue.onSubmittedWorkDone().catch(()=>{});for(const owner of owners.reverse())owner.destroy();owned.forEach(b=>b.destroy());show();}
