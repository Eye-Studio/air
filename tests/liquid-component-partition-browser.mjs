import {assembleLiquidSparseSupport} from '../engine/water/liquid-sparse-source.mjs';
import {assembleLiquidSparseGeometric} from '../engine/water/liquid-sparse-geometric-source.mjs';
import {createLiquidSparseSurfaceGpu} from '../rhi/liquid-sparse-surface-gpu.mjs';
import {createLiquidGeometricSpec} from '../engine/water/geometric-field.mjs';
import {createComponentTagsGpu} from '../rhi/liquid-component-tags-gpu.mjs';
const report={phase:'initializing',errors:[],cases:[]},buffers=[];
const show=()=>{document.querySelector('#results').textContent=JSON.stringify(report,null,2);};
let device,baseline,partition,tags,stopped=null,intentional=false;
const fail=e=>{if(stopped)return;stopped=e;report.phase='failed';report.failure=e.message;show();device?.destroy();};
const alive=()=>{if(stopped)throw stopped;};
const timer=setTimeout(()=>fail(Error('component partition GPU timeout')),45000);
try{
  const adapter=await navigator.gpu?.requestAdapter();alive();if(!adapter)throw Error('WebGPU unavailable');
  device=await adapter.requestDevice();alive();
  void device.lost.then(info=>{if(!intentional)fail(Error(info.message));});
  device.addEventListener('uncapturederror',e=>{report.errors.push(e.error.message);fail(e.error);});
  const raw={};
  for(const name of ['liquid-sparse-support','liquid-surface','liquid-sparse-geometric','liquid-geometric-field',
    'liquid-isolated-components','liquid-joint-publication','liquid-component-tags']){
    const r=await fetch(`../shaders/compute/${name}.wgsl`,{cache:'no-store'});alive();
    if(!r.ok)throw Error(`shader HTTP ${r.status}`);raw[name]=await r.text();alive();
  }
  const options={pitch:.008,tileCells:8,tileCapacity:128,nodeCapacity:65536,referenceCapacity:1024,
    geometry:createLiquidGeometricSpec(),isolatedComponents:true};
  const sources={topology:assembleLiquidSparseSupport(raw['liquid-sparse-support'],raw['liquid-surface']),
    geometric:assembleLiquidSparseGeometric(raw['liquid-sparse-geometric'],raw['liquid-geometric-field']),
    isolation:raw['liquid-isolated-components'],joint:raw['liquid-joint-publication'],tags:raw['liquid-component-tags']};
  baseline=await createLiquidSparseSurfaceGpu(device,sources,options);alive();
  partition=await createLiquidSparseSurfaceGpu(device,sources,{...options,excludeIsolatedComponents:true});alive();
  const buffer=(size,usage)=>{const b=device.createBuffer({size,usage});buffers.push(b);return b;};
  const positions=buffer(48,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC);
  const vessel=buffer(48,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);
  const fieldBytes=baseline.field.size,componentBytes=baseline.components.size;
  const readback=buffer(fieldBytes*2+componentBytes+80,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
  device.queue.writeBuffer(vessel,0,new Float32Array([0,0,0,0,0,0,0,1,0,0,0,0]));
  for(const points of [[],[[.025,.025,.025]],[[.02,.02,.02],[.03,.02,.02],[.064,.024,.024]],
    [[.02,.02,.02],[.03,.02,.02]]]){
    const packed=new Float32Array(points.flatMap(p=>[...p,1]));
    if(packed.length)device.queue.writeBuffer(positions,0,packed);
    await baseline.reconstruct(positions,points.length,vessel).completion;alive();
    await partition.reconstruct(positions,points.length,vessel).completion;alive();
    const e=device.createCommandEncoder();
    e.copyBufferToBuffer(baseline.field,0,readback,0,fieldBytes);
    e.copyBufferToBuffer(partition.field,0,readback,fieldBytes,fieldBytes);
    e.copyBufferToBuffer(partition.components,0,readback,fieldBytes*2,componentBytes);
    e.copyBufferToBuffer(positions,0,readback,fieldBytes*2+componentBytes,48);
    e.copyBufferToBuffer(partition.status,0,readback,fieldBytes*2+componentBytes+48,32);
    device.queue.submit([e.finish()]);await readback.mapAsync(GPUMapMode.READ);alive();
    const bytes=readback.getMappedRange().slice(0);readback.unmap();
    const before=new Uint32Array(bytes,0,fieldBytes/4),after=new Uint32Array(bytes,fieldBytes,fieldBytes/4),
      fields=new Float32Array(bytes),components=new Float32Array(bytes,fieldBytes*2,componentBytes/4),
      original=new Float32Array(bytes,fieldBytes*2+componentBytes,12),status=new Uint32Array(bytes,fieldBytes*2+componentBytes+48,8);
    if(status[4]!==0||status[7]!==1||before[2]!==after[2])throw Error('partition producer rejected');
    if(packed.some((v,i)=>v!==original[i]))throw Error('solver particles were changed');
    for(let i=0;i<32+options.tileCapacity*4;i++)if(before[i]!==after[i])throw Error('partition changed topology/pose');
    let changed=0,positiveIsolatedBefore=0,positiveIsolatedAfter=0,isolated=0;
    const selected=[];
    for(let i=0;i<points.length;i++)if(components[(i+2)*4+3]===1){selected.push(points[i].map(Math.fround));isolated++;}
    const perTile=9**3,base=32+options.tileCapacity*4;
    for(let node=0;node<after[2];node++){
      const tile=Math.floor(node/perTile),local=node%perTile;
      const dir=32+tile*4;
      const coords=[new Int32Array(before.buffer,before.byteOffset+dir*4,3)[0],
        new Int32Array(before.buffer,before.byteOffset+dir*4,3)[1],new Int32Array(before.buffer,before.byteOffset+dir*4,3)[2]];
      const query=[local%9,Math.floor(local/9)%9,Math.floor(local/81)].map((v,i)=>Math.fround(Math.fround(options.pitch)*(coords[i]*8+v)));
      const inIsolated=selected.some(p=>p.reduce((s,v,i)=>s+(query[i]-v)**2,0)<options.geometry.influenceM**2);
      const index=base+node*4,oldPhi=fields[index],newPhi=fields[fieldBytes/4+index];
      if(inIsolated){
        if(newPhi!==-options.geometry.influenceM)throw Error('isolated support remains in coarse field');
        if(oldPhi>0)positiveIsolatedBefore++;if(newPhi>0)positiveIsolatedAfter++;
      }else if(before[index]!==after[index])throw Error('connected-water field changed outside isolated support');
      if(before[index]!==after[index])changed++;
    }
    if(isolated&&positiveIsolatedBefore===0)throw Error('fixture did not exercise positive isolated geometry');
    if(!isolated&&changed!==0)throw Error('unpartitioned cluster changed');
    report.cases.push({particles:points.length,isolated,changedNodes:changed,positiveIsolatedBefore,positiveIsolatedAfter,solverUnchanged:true});
  }
  tags=await createComponentTagsGpu(device,sources.tags);alive();
  const copied=buffer(componentBytes,GPUBufferUsage.COPY_DST|GPUBufferUsage.STORAGE),
    producerStatus=buffer(16,GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC|GPUBufferUsage.STORAGE),
    tagReadback=buffer(8192*16+16,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
  const clone=device.createCommandEncoder();clone.copyBufferToBuffer(partition.components,0,copied,0,componentBytes);
  device.queue.submit([clone.finish()]);
  async function taggedSnapshot(){
    device.queue.writeBuffer(producerStatus,0,new Uint32Array([0,2,123,0]));
    const e=device.createCommandEncoder();
    const result=tags.encode(e,{positions,components:copied,status:producerStatus,count:2});
    e.copyBufferToBuffer(result.positions,0,tagReadback,0,8192*16);
    e.copyBufferToBuffer(producerStatus,0,tagReadback,8192*16,16);
    device.queue.submit([e.finish()]);await device.queue.onSubmittedWorkDone();alive();
    result.uniforms.forEach(u=>u.destroy());await tagReadback.mapAsync(GPUMapMode.READ);alive();
    const data=tagReadback.getMappedRange().slice(0);tagReadback.unmap();
    return {data,status:new Uint32Array(data,8192*16,4)};
  }
  const seed=await taggedSnapshot();
  const values=new Float32Array(seed.data,0,8192*4);
  if(seed.status[0]!==0||values[3]!==1||values[7]!==1||!values.slice(8).every(v=>v===0))throw Error('tagged tail/seed incorrect');
  device.queue.writeBuffer(copied,32,new Float32Array([.5,.02,.02,0]));
  const rejected=await taggedSnapshot();
  if(rejected.status[0]!==1||rejected.status[1]!==2||rejected.status[2]!==123||rejected.status[3]!==0
    ||new Uint8Array(seed.data,0,8192*16).some((v,i)=>v!==new Uint8Array(rejected.data)[i]))throw Error('bad component wrote partial tags or producer counters');
  report.mismatchedComponentRollback=true;report.inactiveTagsZero=true;
  const hashSource=sources.geometric+'\n'+sources.tags;
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(hashSource.replaceAll('\r\n','\n')));alive();
  report.shaderHash=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
  report.adapter={vendor:adapter.info.vendor,architecture:adapter.info.architecture};
  report.phase='passed';report.scope='Actual GPU render-only partition; NOT analytic cap rendering or merged-puddle conservation';show();
}catch(e){fail(e);}
finally{clearTimeout(timer);intentional=true;if(device&&!stopped)await device.queue.onSubmittedWorkDone();
  tags?.destroy();await baseline?.dispose();await partition?.dispose();buffers.forEach(b=>b.destroy());device?.destroy();}
