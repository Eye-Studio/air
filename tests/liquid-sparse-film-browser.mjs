import {createLiquidSparseSupportGpu} from '../rhi/liquid-sparse-support-gpu.mjs';
import {createSparseLiquidFilmGpu} from '../rhi/liquid-sparse-film-gpu.mjs';
import {assembleLiquidSparseSupport} from '../engine/water/liquid-sparse-source.mjs';
import {assembleSparseLiquidFilm} from '../engine/water/liquid-film-source.mjs';
import {createLiquidFilmSpec} from '../engine/water/liquid-film.mjs';
import {createSparseFilmFieldReference} from '../engine/water/liquid-sparse-film-reference.mjs';
import {createLiquidFilmGpu} from '../rhi/liquid-film-gpu.mjs';
import {filmCoverageNegativeControl} from './liquid-film-coverage-fixtures.mjs';
import {measureSparseFilmGraph} from '../engine/water/liquid-film-field-metrics.mjs';

const report={kind:'sparse-film-gpu-v1',passed:false,cases:[],errors:[],shaderHashes:{},
  scope:'Actual indexed GPU height/slopes; not visible puddle, physical pouring or FPS acceptance'};
const show=()=>{document.querySelector('#results').textContent=JSON.stringify(report,null,2);};
const check=(condition,message)=>{if(!condition)throw Error(message);};
const owned=[],owners=[];let device;
const pose=Float32Array.of(0,.1,0,0,0,0,0,1,0,0,0,0);
const records=(...points)=>Float32Array.from(points.flatMap(p=>[p[0],p[1],p[2]??1e-6,0]));
try{
  const adapter=await navigator.gpu?.requestAdapter();check(adapter,'WebGPU unavailable');
  device=await adapter.requestDevice();
  device.addEventListener('uncapturederror',event=>{report.errors.push(event.error.message);show();});
  const load=async name=>{
    const response=await fetch(`../shaders/compute/${name}.wgsl`,{cache:'no-store'});
    check(response.ok,`missing ${name}`);const source=await response.text();
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(source.replaceAll('\r\n','\n')));
    report.shaderHashes[name]=[...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,'0')).join('');
    return source;
  };
  const [support,surface,fieldSource,filmSource]=await Promise.all(
    ['liquid-sparse-support','liquid-surface','liquid-sparse-film','liquid-film'].map(load));
  const spec=createLiquidFilmSpec({footprintM:.016,floorY:0,maxVisits:8192});
  const options={depositCapacity:8192,referenceCapacity:32768,tileCapacity:2048,
    nodeCapacity:262144,pitch:.002,tileCells:8,spec,maxTotalVisits:16777216};
  const planOptions={referenceCapacity:options.referenceCapacity,tileCapacity:options.tileCapacity,
    pitch:options.pitch,tileCells:options.tileCells,supportRadius:spec.footprintM,planarFilm:true};
  const planner=await createLiquidSparseSupportGpu(device,assembleLiquidSparseSupport(support,surface),planOptions);owners.push(planner);
  const assembled=assembleSparseLiquidFilm(fieldSource,filmSource,support,surface);
  const field=await createSparseLiquidFilmGpu(device,assembled,options);owners.push(field);
  const bounded=await createSparseLiquidFilmGpu(device,assembled,{...options,maxTotalVisits:1});owners.push(bounded);
  const maxOptions={...options,pitch:.008},maxPlanOptions={...planOptions,pitch:.008};
  const maxPlanner=await createLiquidSparseSupportGpu(device,assembleLiquidSparseSupport(support,surface),maxPlanOptions);owners.push(maxPlanner);
  const maxField=await createSparseLiquidFilmGpu(device,assembled,maxOptions);owners.push(maxField);
  const baseline=await createLiquidFilmGpu(device,filmSource,{queryCapacity:1,depositCapacity:8192});owners.push(baseline);
  const alloc=size=>{const b=device.createBuffer({size,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST});owned.push(b);return b;};
  const deposits=alloc(options.depositCapacity*16),vessel=alloc(48),negative=alloc(16);
  const maliciousPlan=alloc(planner.byteLength);
  const queryBuffer=alloc(16),baselinePublished=alloc(16),baselineFrozen=alloc(16);
  const baselineSample=async query=>{
    device.queue.writeBuffer(queryBuffer,0,query);
    const encoder=device.createCommandEncoder();
    const result=baseline.encode(encoder,{queries:queryBuffer,deposits,queryCount:1,depositCount:currentCount,
      spec,published:baselinePublished,frozen:baselineFrozen});
    const read=device.createBuffer({size:32,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
    encoder.copyBufferToBuffer(result.published,0,read,0,16);encoder.copyBufferToBuffer(result.status,0,read,16,16);
    device.queue.submit([encoder.finish()]);await read.mapAsync(GPUMapMode.READ);
    const bytes=read.getMappedRange().slice(0);read.unmap();read.destroy();result.uniforms.forEach(b=>b.destroy());
    return {samples:[...new Float32Array(bytes,0,4)],status:[...new Uint32Array(bytes,16,4)]};
  };
  let currentCount=0;
  const spread=new Float32Array(483*4);
  for(let i=0;i<483;i++)spread.set([.3+(i%23)*.01,Math.floor(i/23)*.01,1e-6,0],i*4);
  const maximum=new Float32Array(8192*4);
  for(let i=0;i<8192;i++)maximum.set([.4,0,1e-6,0],i*4);
  const fixtures=[
    {name:'overlapping film heights and slopes',p:records([.4,0],[.404,.003])},
    {name:'negative coordinates and unequal assigned volumes',p:records([-.04,-.03,2e-6],[-.031,-.034,1e-6])},
    {name:'483 spread occupied nodes',p:spread},
    {name:'zero film current pose',p:new Float32Array(),pose:Float32Array.of(.01,.1,0,0,0,0,0,1,.25,0,0,0)},
    {name:'healthy population after empty',p:records([.4,0])},
    {name:'missing entire active contributor rejects coherent CSR',p:records([.4,0],[.4,0]),coverage:'missing-deposit',reject:true},
    {name:'missing interior tile rejects coherent CSR',p:records([.4,0]),coverage:'missing-tile',reject:true},
    {name:'extra distant tile rejects coherent CSR',p:records([.4,0]),coverage:'extra-tile',reject:true},
    {name:'stale spatial plan rejects coherent CSR',p:records([.8,0]),coverage:'stale-placement',reject:true},
    {name:'wrong contributor identity rejects coherent CSR',p:records([.4,0],[.8,0]),coverage:'wrong-id',reject:true},
    {name:'failed plan retains entire field',p:records([.4,0]),corruptStatus:true,reject:true},
    {name:'nonunit vessel pose retains entire field',p:records([.4,0]),pose:Float32Array.of(0,.1,0,0,0,0,0,2,0,0,0,0),reject:true},
    {name:'subnormal active volume rejected upstream',p:records([.4,0,1e-40]),reject:true},
    {name:'total work budget rejects without truncation',p:records([.4,0]),budget:true,reject:true},
    {name:'healthy recovery after rejected producers',p:records([.42,-.02])},
    {name:'8192 active film deposits at exact reference budget',p:maximum,maximum:true},
  ];
  let previous=null;
  for(const fixture of fixtures){
    const active=fixture.p.length/4,buffer=new Float32Array(options.depositCapacity*4).fill(NaN);buffer.set(fixture.p);
    currentCount=active;
    const framePose=fixture.pose??pose;
    device.queue.writeBuffer(deposits,0,buffer);device.queue.writeBuffer(vessel,0,framePose);
    if(fixture.coverage){
      const control=filmCoverageNegativeControl(fixture.p,planOptions,fixture.coverage);
      device.queue.writeBuffer(maliciousPlan,0,control.words);device.queue.writeBuffer(negative,0,control.status);
    }else device.queue.writeBuffer(negative,0,Uint32Array.of(1,0,0,0));
    const owner=fixture.maximum?maxField:fixture.budget?bounded:field,activePlanner=fixture.maximum?maxPlanner:planner;
    const activeOptions=fixture.maximum?maxOptions:options,uniforms=[];
    const readback=device.createBuffer({size:32+owner.byteLength,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
    device.pushErrorScope('validation');
    try{
      const encoder=device.createCommandEncoder();
      const plan=activePlanner.encode(encoder,{positions:deposits,count:active});uniforms.push(...plan.uniforms);
      if(fixture.corruptStatus)encoder.copyBufferToBuffer(negative,0,plan.status,0,4);
      if(fixture.coverage){
        encoder.copyBufferToBuffer(maliciousPlan,0,plan.plan,0,planner.byteLength);
        encoder.copyBufferToBuffer(negative,0,plan.status,0,16);
      }
      const result=owner.encode(encoder,{deposits,vessel,plan:plan.plan,planStatus:plan.status,planParameters:activePlanner.parameters});
      uniforms.push(...result.uniforms);
      encoder.copyBufferToBuffer(plan.status,0,readback,0,16);
      encoder.copyBufferToBuffer(result.status,0,readback,16,16);
      encoder.copyBufferToBuffer(result.field,0,readback,32,owner.byteLength);
      device.queue.submit([encoder.finish()]);await readback.mapAsync(GPUMapMode.READ);
      const bytes=readback.getMappedRange().slice(0);readback.unmap();
      const planStatus=new Uint32Array(bytes,0,4),status=new Uint32Array(bytes,16,4),actual=new Uint32Array(bytes,32);
      const summary={name:fixture.name,planStatus:[...planStatus],status:[...status]};
      if(fixture.reject){
        check(status[0]!==0,`${fixture.name}: rejected producer accepted`);
        const frozen=fixture.budget?new Uint32Array(actual.length):previous;
        check(frozen&&actual.every((value,i)=>value===frozen[i]),`${fixture.name}: whole field rollback failed`);
        summary.rollback=true;
      }else{
        check(status[0]===0,`${fixture.name}: GPU rejected ${status}`);
        const oracle=createSparseFilmFieldReference(fixture.p,framePose,spec,activeOptions);
        check(status.every((value,i)=>value===oracle.status[i]),`${fixture.name}: status mismatch`);
        const base=32+options.tileCapacity*4,expected=oracle.words;
        check(actual.slice(0,base).every((value,i)=>value===expected[i]),`${fixture.name}: header/directory mismatch`);
        const floats=new Float32Array(actual.buffer,actual.byteOffset,actual.length),expectedFloats=new Float32Array(expected.buffer);
        let maxError=0;
        for(let i=base;i<base+actual[2]*4;i++){
          const error=Math.abs(floats[i]-expectedFloats[i]);
          if(!(Number.isFinite(floats[i])&&error<=2e-8+2e-5*Math.abs(expectedFloats[i]))){
            const node=Math.floor((i-base)/4),query=oracle.queries.slice(node*4,node*4+4);
            report.numericalFailure={name:fixture.name,node,component:(i-base)%4,query:[...query],
              sparse:[...floats.slice(base+node*4,base+node*4+4)],expected:[...expectedFloats.slice(base+node*4,base+node*4+4)],
              baseline:await baselineSample(query)};
          }
          check(Number.isFinite(floats[i])&&error<=2e-8+2e-5*Math.abs(expectedFloats[i]),`${fixture.name}: sample ${i-base}: ${floats[i]} vs ${expectedFloats[i]}`);
          maxError=Math.max(maxError,error);
        }
        check(actual.slice(base+actual[2]*4).every(value=>value===0),`${fixture.name}: inactive tail not zero`);
        const graph=measureSparseFilmGraph(actual);
        summary.graphVolumeM3=graph.volumeM3;summary.assignedVolumeM3=oracle.volumeM3;
        summary.graphRelativeVolumeError=oracle.volumeM3?graph.volumeM3/oracle.volumeM3-1:0;
        summary.duplicateNodes=graph.duplicateNodes;
        previous=actual.slice();summary.nodes=actual[2];summary.maxError=maxError;summary.oracle=true;
      }
      report.cases.push(summary);show();
    }finally{
      await device.queue.onSubmittedWorkDone();const error=await device.popErrorScope();
      readback.destroy();uniforms.forEach(buffer=>buffer.destroy());check(!error,error?.message);
    }
  }
  report.passed=report.errors.length===0;
}catch(error){report.errors.push(error.stack??String(error));}
finally{owners.reverse().forEach(owner=>owner.destroy());owned.forEach(buffer=>buffer.destroy());device?.destroy();show();}
