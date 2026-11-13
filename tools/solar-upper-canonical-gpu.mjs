import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {buildSolarUpperCanonicalProbe} from './helpers/solar-upper-canonical-probe.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {measureSolarUpperGridTightness} from './solar-upper-grid-tightness.mjs';
import {createReliefGeographicBoxProducer} from '../engine/world/relief-geographic-boxes.mjs';
import {buildAdaptiveSolarReliefBoxes} from '../engine/world/adaptive-solar-relief-boxes.mjs';
import {buildSolarBoxUpperGrid,solarProjectionAxes} from '../engine/world/solar-box-upper-grid.mjs';
import {packSolarUpperGrid} from '../engine/world/solar-upper-grid-packet.mjs';
import {buildPointZeroAngleSource} from '../shaders/webgpu/point-zero-angle-source.mjs';
import {buildParentZeroLongitudeSource} from '../shaders/webgpu/parent-zero-longitude-source.mjs';
const [dawn,out]=process.argv.slice(2);await mkdir(out);
const witness=process.env.AIR_SOLAR_ROOT_WITNESS==='1',stride=witness?64:32;
if(process.env.AIR_SOLAR_ROOT_WITNESS&&!witness)throw Error('AIR_SOLAR_ROOT_WITNESS must be 1');
const exactFrame=process.env.AIR_SOLAR_EXACT_FRAME==='1';
if(process.env.AIR_SOLAR_EXACT_FRAME&&(!exactFrame||!witness))throw Error('Exact frame requires explicit root witness');
const finiteAngles=process.env.AIR_SOLAR_FINITE_ANGLES==='1';
if(process.env.AIR_SOLAR_FINITE_ANGLES&&(!finiteAngles||!exactFrame))throw Error('Finite-angle candidate requires exact-frame witness');
const save=(n,v)=>writeFile(join(out,n),typeof v==='string'||Buffer.isBuffer(v)?v:JSON.stringify(v,null,2));
const unzip=async path=>unzipSync(await readFile(new URL('../docs/evidence/'+path,import.meta.url)));
const upper=await unzip('solar-upper-real-query-20261113/gpu.zip');
const original=await unzip('solar-ablation-observed-20261113/gpu.zip');
const observed=await unzip('solar-history-observed-view-20261113/gpu.zip');
let source=Buffer.from(original['ablation-canonical.wgsl']).toString();
const candidateModel=finiteAngles?JSON.parse(Buffer.from((await unzip('solar-finite-angle-tight-20261114/cpu.zip'))['result.json']))['finite-angle-tight-polynomial']:null;
const baseline=finiteAngles?await unzip('solar-exact-frame-20261113/gpu.zip'):null;
const uniforms=Uint32Array.from(JSON.parse(Buffer.from(observed['observed-view-repacked.json'])).repacked.words);
let frameMetadata=null;
if(exactFrame){
  const f=new Float32Array(uniforms.buffer),priorWitness=await unzip('solar-root-witness-20261113/gpu.zip');
  const raw=Buffer.from(priorWitness['enabled-output.bin']);
  const sunDirection=[0,1,2].map(k=>raw.readFloatLE(48+k*4));
  const geometry={bodyRadius:f[89],bodyCenter:Array.from(f.slice(56,59)),renderOrigin:[0,0,0]};
  const capture=measureSolarUpperGridTightness(observed['global-relief.bin'],{geometry,sunDirection});
  const owner=createReliefGeographicBoxProducer(new Float32Array(Uint8Array.from(observed['global-relief.bin']).buffer),
    {...geometry,projectionAxes:solarProjectionAxes(sunDirection)});
  const boxes=buildAdaptiveSolarReliefBoxes(owner,{...capture.domain,receiverBounds:capture.receiverBounds});
  const grid=buildSolarBoxUpperGrid({...capture.gridOptions,boxes:boxes.boxes}),packet=packSolarUpperGrid(grid.snapshot());
  const cases=new Float32Array(capture.receivers.length*4);capture.receivers.forEach((r,i)=>cases.set(r.position,i*4));
  upper['cases.bin']=new Uint8Array(cases.buffer);upper['frame.bin']=new Uint8Array(packet.frame.buffer);upper['cells.bin']=new Uint8Array(packet.cells.buffer);
  frameMetadata={geometry,sunDirection,domain:capture.domain,receiverBounds:capture.receiverBounds,gridOptions:capture.gridOptions};
  await save('exact-frame.json',frameMetadata);await save('upper-frame.bin',Buffer.from(packet.frame.buffer));
  await save('upper-cells.bin',Buffer.from(packet.cells.buffer));
}
const baseCases=Buffer.from(upper['cases.bin']),baseCount=baseCases.length/16;assert.equal(baseCount,150);
const count=baseCount+25,cases=Buffer.alloc(count*16);baseCases.copy(cases);
const f=new Float32Array(uniforms.buffer);
for(let i=0;i<25;i++){
  const p=[0,1,2].map(k=>baseCases.readFloatLE(i*16+k*4)),delta=p.map((v,k)=>v-f[56+k]),n=Math.hypot(...delta);
  for(let k=0;k<3;k++)cases.writeFloatLE(p[k]-100*delta[k]/n,(baseCount+i)*16+k*4);
}
const h=await loadRayTransport('direct'),selector=h.window.EngineWgslModuleSelector;
if(finiteAngles)source=buildParentZeroLongitudeSource(buildPointZeroAngleSource(source,selector.functionRange),selector);
const code=buildSolarUpperCanonicalProbe(source,selector,{count,witness});
const queries=Buffer.alloc((count+1)*stride,0xde);for(let i=0;i<count;i++)cases.copy(queries,i*stride,i*16,i*16+16);
const previous=witness&&!exactFrame?await unzip('solar-upper-canonical-controls-20261113/gpu.zip'):null;
await save('probe.wgsl',code);await save('uniforms.bin',Buffer.from(uniforms.buffer));await save('queries-input.bin',queries);
const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
  const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
  const device=await adapter.requestDevice(),owned=[],errors=[];let closing=false;
  device.addEventListener('uncapturederror',e=>errors.push(e.error.message));device.lost.then(i=>{if(!closing)errors.push(i.message);});
  const buffer=(size,usage)=>{const b=device.createBuffer({size,usage});owned.push(b);return b;};
  try{
    device.pushErrorScope('validation');
    const module=device.createShaderModule({code});const messages=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message}));
    await save('diagnostics.json',messages);assert.ok(!messages.some(m=>m.type==='error'));
    const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'qaSolarCanonical'}});
    const scene=buffer(496,64|8),field=buffer(observed['global-relief.bin'].length,128|8),terrain=buffer(288358*4,128|8);
    const frame=buffer(160,64|8),cells=buffer(upper['cells.bin'].length,128|8),input=buffer(queries.length,128|8|4),read=buffer(queries.length,1|8);
    for(const [b,data]of [[scene,uniforms],[field,observed['global-relief.bin']],[frame,upper['frame.bin']],[cells,upper['cells.bin']],[input,queries]])device.queue.writeBuffer(b,0,data);
    const group=(index,entries)=>device.createBindGroup({layout:pipeline.getBindGroupLayout(index),entries});
    const binding=(binding,buffer)=>({binding,resource:{buffer}});
    const groups=[group(0,[binding(0,scene),binding(16,terrain),binding(18,field)]),group(1,[]),
      group(2,[binding(0,frame),binding(1,cells)]),group(3,[binding(0,input)])];
    const scenarios=[];
    for(const name of ['enabled','disabled-field']){
      if(name==='disabled-field')device.queue.writeBuffer(field,0,new Float32Array([0,0]));
      device.queue.writeBuffer(input,0,queries);
      const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);
      groups.forEach((g,i)=>pass.setBindGroup(i,g));pass.dispatchWorkgroups(Math.ceil(count/64));pass.end();
      encoder.copyBufferToBuffer(input,0,read,0,queries.length);device.queue.submit([encoder.finish()]);await device.queue.onSubmittedWorkDone();await read.mapAsync(1);
      const raw=Buffer.from(new Uint8Array(read.getMappedRange()));read.unmap();await save(name+'-output.bin',raw);
      const rows=[],failures=[];
      for(let i=0;i<count;i++){
        const offset=i*stride;
        assert.deepEqual(raw.subarray(offset,offset+16),queries.subarray(offset,offset+16));
        const clear=raw.readUInt32LE(offset+16),hit=raw.readFloatLE(offset+20);
        assert.equal(raw.readUInt32LE(offset+24),i);assert.equal(raw.readUInt32LE(offset+28),0x534f4c52);
        if(clear>1||!Number.isFinite(hit)||name==='enabled'&&clear===1&&hit>0)failures.push(i);
        if(finiteAngles&&name==='enabled'&&candidateModel.rows[i].positive&&hit>=0)failures.push('positive-model-hit/'+i);
        const row={index:i,clear,hit};
        if(witness){
          if(previous)assert.deepEqual(raw.subarray(offset,offset+32),Buffer.from(previous[name+'-output.bin']).subarray(i*32,i*32+32));
          assert.equal(raw.readUInt32LE(offset+44),0x5749544e);
          row.reason=raw.readUInt32LE(offset+32);row.iterations=raw.readUInt32LE(offset+36);
          row.sun=[0,1,2].map(k=>raw.readFloatLE(offset+48+k*4));
          if(exactFrame)assert.deepEqual(row.sun,frameMetadata.sunDirection);
        }
        rows.push(row);
      }
      assert.deepEqual(raw.subarray(count*stride),queries.subarray(count*stride));scenarios.push({name,rows,failures});
    }
    const error=await device.popErrorScope();if(error)errors.push(error.message);
    const controlsPassed=scenarios[0].rows.slice(baseCount).every(r=>r.hit>0&&r.clear===0)
      &&scenarios[1].rows.every(r=>r.hit<0);
    const candidateComparison=finiteAngles?{
      positiveModelRows:candidateModel.positive,
      hitClassificationChanges:scenarios[0].rows.filter(r=>(r.hit>=0)!==(Buffer.from(baseline['enabled-output.bin']).readFloatLE(r.index*64+20)>=0)).length,
      rawRootChanges:scenarios[0].rows.filter(r=>r.hit!==Buffer.from(baseline['enabled-output.bin']).readFloatLE(r.index*64+20)).length,
      scope:'Changed-angle sampled roots only; spherical grid is not a source enclosure and no image/FPS equivalence is proven'}:null;
    await save('result.json',{scenarios,baseCount,controlsPassed,witness,stride,exactFrame,finiteAngles,candidateComparison,errors,terrain:'explicit empty atlas',sourceCoverageCertified:false,gpuCertified:false,
      scope:'Recorded-v4 body queries at 150 prescribed positions plus25inside controls, enabled/disabled field. No continuous world/GBuffer/full-frame or platform acceptance.'});
    assert.deepEqual(errors,[]);for(const s of scenarios)assert.deepEqual(s.failures,[]);
    assert.ok(controlsPassed,'Positive actual-terrain and disabled-field reference controls');assert.ok(scenarios[0].rows.some(r=>r.clear===1));
  }finally{closing=true;owned.forEach(b=>b.destroy());device.destroy();}
});
