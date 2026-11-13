import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {buildSolarBoxUpperGrid,solarProjectionAxes} from '../engine/world/solar-box-upper-grid.mjs';
import {createReliefGeographicBoxProducer} from '../engine/world/relief-geographic-boxes.mjs';
import {buildAdaptiveSolarReliefBoxes} from '../engine/world/adaptive-solar-relief-boxes.mjs';
import {packSolarUpperGrid} from '../engine/world/solar-upper-grid-packet.mjs';
import {createSolarUpperGridQueryWGSL} from '../shaders/webgpu/solar-upper-grid-query.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
const [dawn,out,fieldPath]=process.argv.slice(2);await mkdir(out);
const save=(n,v)=>writeFile(join(out,n),typeof v==='string'||Buffer.isBuffer(v)?v:JSON.stringify(v,null,2));
let grid,points,fixtureMetadata={mode:'synthetic'};
if(fieldPath){
  const files=unzipSync(await readFile(new URL('../docs/evidence/solar-upper-grid-tightness-20261113/cpu.zip',import.meta.url)));
  const capture=JSON.parse(Buffer.from(files['result.json'])),bytes=await readFile(fieldPath);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),capture.field.sha256);
  const field=new Float32Array(Uint8Array.from(bytes).buffer);
  const owner=createReliefGeographicBoxProducer(field,{...capture.geometry,projectionAxes:solarProjectionAxes(capture.sunDirection)});
  const result=buildAdaptiveSolarReliefBoxes(owner,{...capture.domain,receiverBounds:capture.receiverBounds});
  grid=buildSolarBoxUpperGrid({...capture.gridOptions,boxes:result.boxes});
  points=capture.receivers.map(r=>r.position);
  fixtureMetadata={mode:'retained-v4-adaptive',field:capture.field,receivers:capture.receivers,boxes:result.boxes.length,
    scope:'Prescribed geographic positions, NOT actual GBuffer rays or complete rounded terrain coverage.'};
}else{
  grid=buildSolarBoxUpperGrid({boxes:[{min:[-1,-1,-1],max:[1,1,1]}],sunDirection:[0,0,1],width:32,height:32,cellSize:1,minX:-16,minY:-16});
  points=[[0,0,2],[0,0,-2],[0,0,1],[0,0,1.0000001192092896],[.5,.5,2],[-15.5,-15.5,2],[16,0,2],[0,0,1e10],[NaN,0,2]];
}
await save('fixture.json',fixtureMetadata);
const packet=packSolarUpperGrid(grid.snapshot());
const cases=new Float32Array(points.length*4);points.forEach((p,i)=>cases.set(p,i*4));
const expected=points.map(p=>p.every(Number.isFinite)&&grid.query(p.map(Math.fround)).status==='clear-for-supplied-boxes');
const code=createSolarUpperGridQueryWGSL({group:1})+`
@group(0) @binding(0) var<storage,read> cases:array<vec4f>;
@group(0) @binding(1) var<storage,read_write> results:array<u32>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) gid:vec3u){
 if(gid.x>=arrayLength(&cases)){return;}
 results[gid.x]=select(0u,1u,solarUpperDefinitelyClear(cases[gid.x].xyz));
}
`;
await save('query.wgsl',code);await save('frame.bin',Buffer.from(packet.frame.buffer));await save('cells.bin',Buffer.from(packet.cells.buffer));
await save('cases.bin',Buffer.from(cases.buffer));
const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
  const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
  const device=await adapter.requestDevice(),owned=[],errors=[],records=[];let closing=false;
  device.addEventListener('uncapturederror',e=>errors.push(e.error.message));device.lost.then(i=>{if(!closing)errors.push(i.message);});
  const buffer=(size,usage)=>{const b=device.createBuffer({size,usage});owned.push(b);return b;};
  try{
    device.pushErrorScope('validation');
    const module=device.createShaderModule({code});assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
    const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'main'}});
    const frame=buffer(160,64|8),cells=buffer(packet.cells.byteLength,128|8),input=buffer(cases.byteLength,128|8);
    const output=buffer((points.length+1)*4,128|8|4),read=buffer(output.size,1|8);
    device.queue.writeBuffer(input,0,cases);
    const g0=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:input}},{binding:1,resource:{buffer:output}}]});
    const g1=device.createBindGroup({layout:pipeline.getBindGroupLayout(1),entries:[{binding:0,resource:{buffer:frame}},{binding:1,resource:{buffer:cells}}]});
    for(const name of ['valid','invalid-tag','invalid-width','invalid-cell-state','invalid-axis']){
      const f=packet.frame.slice(),u=new Uint32Array(f.buffer),c=packet.cells.slice();
      if(name==='invalid-tag')u[39]=0;if(name==='invalid-width')u[36]=0;
      if(name==='invalid-cell-state')for(let i=1;i<c.length;i+=2)c[i]=3;
      if(name==='invalid-axis')f[0]=NaN;
      device.queue.writeBuffer(frame,0,f);device.queue.writeBuffer(cells,0,c);device.queue.writeBuffer(output,0,new Uint32Array(points.length+1).fill(0xdeadbeef));
      const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,g0);pass.setBindGroup(1,g1);pass.dispatchWorkgroups(Math.ceil(points.length/64));pass.end();
      encoder.copyBufferToBuffer(output,0,read,0,output.size);device.queue.submit([encoder.finish()]);await device.queue.onSubmittedWorkDone();await read.mapAsync(1);
      const raw=Buffer.from(new Uint8Array(read.getMappedRange()));read.unmap();await save(name+'.bin',raw);
      const values=Array.from({length:points.length},(_,i)=>raw.readUInt32LE(i*4));
      assert.equal(raw.readUInt32LE(points.length*4),0xdeadbeef);
      for(let i=0;i<values.length;i++){assert.ok(values[i]===0||values[i]===1);assert.ok(!values[i]||(name==='valid'&&expected[i]),'False clear '+name+'/'+i);}
      if(name==='valid')assert.ok(values.some(v=>v===1),'Positive clearance witness required');
      records.push({name,values});
    }
    assert.equal(await device.popErrorScope(),null);assert.deepEqual(errors,[]);
    await save('result.json',{records,expected,errors,sourceCoverageCertified:false,gpuCertified:false,
      scope:'Supplied-box interval query execution only; see fixture mode. Not actual terrain/transport coverage, whole-frame cost or platform parity.'});
  }finally{closing=true;owned.forEach(b=>b.destroy());device.destroy();}
});
