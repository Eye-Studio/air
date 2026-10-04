import {createBoundaryEnergyFixtures,validateBoundaryEnergyResult} from './boundary-energy-fixtures.mjs';
import {createBoundaryEnergyCsrFixtures,validateBoundaryEnergyCsrResult,createCapturedBoundaryEnergyCsrFixture} from './boundary-energy-csr-fixtures.mjs';
import {assembleBoundaryEnergyCsr} from '../engine/water/boundary-energy-csr-source.mjs';
import {createLiquidBoundaryEnergyGpu} from '../rhi/liquid-boundary-energy-gpu.mjs';
import {createLiquidBoundaryNeighborsGpu} from '../rhi/liquid-boundary-neighbors-gpu.mjs';
import {validateBoundaryGpuNeighbors} from './boundary-neighbor-validation.mjs';
import {prepareBoundaryEnergyGpuCsr} from '../engine/water/boundary-energy-gpu-csr.mjs';
import {boundaryEnergyCsrReference} from './boundary-energy-csr-reference.mjs';
const indexed=new URL(location.href).searchParams.has('csr');
const rhi=indexed&&new URL(location.href).searchParams.has('rhi');
const profile=rhi&&new URL(location.href).searchParams.has('gpuProfile');
const gpuNeighbors=rhi&&new URL(location.href).searchParams.has('neighbors');
const staticReuse=gpuNeighbors&&new URL(location.href).searchParams.has('staticReuse');
const staticIndexed=staticReuse&&new URL(location.href).searchParams.has('staticIndex');
const report={phase:'initializing',errors:[],cases:[]};
const show=()=>{document.querySelector('#results').textContent=JSON.stringify(report,null,2);};
let device,boundaryGpu,profileNeighborGpu,profileStaticCache,profileGraphOffsets,stopped=false,intentional=false;
const deferredForces=[],deferredGraphs=[];
const buffers=new Set();
const fail=e=>{if(stopped)return;stopped=true;report.phase='failed';report.failure=e.message;show();device?.destroy();};
const alive=()=>{if(stopped)throw Error('GPU test stopped');};
const timer=setTimeout(()=>fail(Error('boundary energy GPU timeout')),60000);
try{
  const adapter=await navigator.gpu?.requestAdapter();alive();if(!adapter)throw Error('WebGPU unavailable');
  const timestamps=profile&&adapter.features.has('timestamp-query');
  device=await adapter.requestDevice({requiredFeatures:timestamps?['timestamp-query']:[]});alive();
  report.gpuTimestampQueries=timestamps;
  device.addEventListener('uncapturederror',e=>{report.errors.push(e.error.message);fail(e.error);});
  void device.lost.then(info=>{if(!intentional)fail(Error(info.message));});
  const response=await fetch('../shaders/compute/liquid-surface-energy-boundary.wgsl',{cache:'no-store'});
  if(!response.ok)throw Error(`boundary shader HTTP ${response.status}`);
  const original=await response.text();alive();
  const source=indexed?assembleBoundaryEnergyCsr(original):original;
  report.indexed=indexed;
  report.rhi=rhi;
  report.gpuNeighbors=gpuNeighbors;
  report.staticReuse=staticReuse;
  report.staticIndexed=staticIndexed;
  report.shaderHash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(source))),n=>n.toString(16).padStart(2,'0')).join('');
  device.pushErrorScope('validation');
  const module=device.createShaderModule({code:source});
  const messages=await module.getCompilationInfo();alive();
  const errors=messages.messages.filter(m=>m.type==='error');if(errors.length)throw Error(errors.map(m=>m.message).join('\n'));
  const types=['uniform','read-only-storage','storage','storage','storage','storage','read-only-storage'];
  if(indexed)types.push('read-only-storage','read-only-storage');
  const entries=types.map((type,binding)=>({binding,visibility:GPUShaderStage.COMPUTE,
    buffer:{type,minBindingSize:binding===0?64:binding>=7?4:16}}));
  const bindLayout=device.createBindGroupLayout({entries});
  const layout=device.createPipelineLayout({bindGroupLayouts:[bindLayout]});
  const pipelines=[];
  for(const entryPoint of ['clearSurfaceTension','densitySurfaceTension','forceSurfaceTension','publishSurfaceTension']){
    pipelines.push(await device.createComputePipelineAsync({layout,compute:{module,entryPoint}}));alive();
  }
  const pipelineError=await device.popErrorScope();if(pipelineError)throw Error(pipelineError.message);
  if(rhi)boundaryGpu=await createLiquidBoundaryEnergyGpu(device,original,{capacity:65536});
  report.adapter={vendor:adapter.info.vendor,architecture:adapter.info.architecture};
  report.phase='computing';show();
  const fixtures=indexed?createBoundaryEnergyCsrFixtures():createBoundaryEnergyFixtures();
  if(indexed&&new URL(location.href).searchParams.has('captured'))fixtures.push(await createCapturedBoundaryEnergyCsrFixture());
  if(profile){
    if(!timestamps)throw Error('GPU timestamp feature unavailable');
    const captured=fixtures.find(f=>f.snapshotHash);if(!captured)throw Error('profiling requires captured fixture');
    fixtures.splice(0,fixtures.length,...Array(35).fill(captured));
  }
  let neighborSource;
  if(gpuNeighbors){
    const response=await fetch('../shaders/compute/liquid-boundary-neighbors.wgsl',{cache:'no-store'});
    if(!response.ok)throw Error(`neighbor shader HTTP ${response.status}`);
    neighborSource=await response.text();
    report.neighborShaderHash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(neighborSource))),n=>n.toString(16).padStart(2,'0')).join('');
    for(let i=fixtures.length-1;i>=0;i--)if(['short-offsets','bad-neighbor','duplicate-neighbor','missing-self','nonmonotonic-offsets'].includes(fixtures[i].name))fixtures.splice(i,1);
    if(!profile){
      const base=fixtures.find(f=>f.name==='asymmetric-reactions');
      for(const [name,neighborOptions] of [['gpu-edge-budget-rollback',{maxEdges:1}],['gpu-visit-budget-rollback',{maxVisits:1}]])
        fixtures.push({...base,name,neighborOptions,expectFailure:true,expectTopologyFailure:true,expected:base.frozen.slice()});
      const positions=base.positions.slice();positions[0]=4097;
      fixtures.push({...base,name:'gpu-local-domain-rollback',positions,expectFailure:true,expectTopologyFailure:true,expected:base.frozen.slice()});
      const movedSources=[base,fixtures.find(f=>f.snapshotHash)].filter(Boolean);
      if(staticIndexed)for(const origin of [-1000,1000]){
        const positions=base.positions.slice();
        for(let i=0;i<base.total;i++)positions[i*4]=Math.fround(positions[i*4]+origin);
        movedSources.push({...base,name:base.name+'-origin-'+origin,positions});
      }
      if(staticReuse)for(const original of movedSources){
        const moved=original.positions.slice();
        for(let i=0;i<original.countF;i++)moved[i*4]=Math.fround(moved[i*4]+.011);
        const p=new Float32Array(original.uniform.buffer);
        const physical={spacing:p[4],epsilon:p[5],gammaFV:p[8],gammaFB:p[9],gammaBV:p[10],gammaBF:p[11]};
        const stage=prepareBoundaryEnergyGpuCsr(moved.slice(0,original.countF*4),moved.slice(original.countF*4,original.total*4),physical);
        const reference=boundaryEnergyCsrReference({...stage,positions:Float64Array.from(stage.positions),support:3*p[4]},physical);
        const expected=original.initial.slice();expected.set(reference.forces);
        fixtures.push({...original,name:original.name+'-moved-fluid',positions:moved,cachePositions:original.positions,
          offsets:stage.offsets,neighbors:stage.neighbors,expected});
      }
      if(staticReuse){
        const changed=base.positions.slice();changed[base.countF*4]=Math.fround(changed[base.countF*4]+.001);
        fixtures.push({...base,name:'gpu-stale-solid-snapshot-rollback',positions:changed,cachePositions:base.positions,
          expectFailure:true,expectTopologyFailure:true,expected:base.frozen.slice()});
        for(const [name,cachePoison] of [
          ['gpu-cache-sentinel-rollback',{buffer:'offsets',word:0,value:0xffffffff}],
          ['gpu-cache-row-bounds-rollback',{buffer:'offsets',word:base.countF,value:0xffffffff}],
          ['gpu-cache-neighbor-order-rollback',{buffer:'neighbors',word:base.offsets[base.countF]+base.countF,value:0}],
        ])fixtures.push({...base,name,cachePoison,expectFailure:true,expectTopologyFailure:true,expected:base.frozen.slice()});
        if(staticIndexed){
          for(const count of [1,63,64,65,65536]){
            const positions=new Float32Array(count*4),initial=new Float32Array(count*4).fill(7);
            for(let i=0;i<count;i++){positions[i*4]=(i%256)*.064;positions[i*4+2]=Math.floor(i/256)*.064;}
            const uniform=base.uniform.slice();uniform[0]=0;uniform[1]=count;uniform[2]=8_000_000;
            fixtures.push({name:'disconnected-prefix-boundary-'+count,total:count,countF:0,countB:count,
              uniform,positions,initial,expected:new Float32Array(count*4),frozen:new Float32Array(count*4).fill(-7),
              offsets:Uint32Array.from({length:count+1},(_,i)=>i),neighbors:Uint32Array.from({length:count},(_,i)=>i),
              neighborOptions:{maxEdges:count},expectFailure:false});
          }
          fixtures.push({...base,name:'gpu-cache-index-invalid-id-rollback',cacheRawPoison:{record:0,word:3,value:base.total},
            expectFailure:true,expectTopologyFailure:true,expected:base.frozen.slice()});
          const coincident=base.positions.slice();coincident.fill(0,0,base.total*4);
          fixtures.push({...base,name:'gpu-cache-missing-solid-index-rollback',positions:coincident,
            cacheRawPoison:{record:base.total-1,words:Uint32Array.of(1,0,0,0)},
            expectFailure:true,expectTopologyFailure:true,expected:base.frozen.slice()});
        }
      }
    }
  }
  for(const fixture of fixtures){
    device.pushErrorScope('validation');
    let fixtureScopeOpen=true;
    const owned=[];
    let neighborGpu;
    const buffer=(size,usage,data)=>{
      const b=device.createBuffer({size,usage});owned.push(b);buffers.add(b);
      if(data)device.queue.writeBuffer(b,0,data);return b;
    };
    try{
      const size=fixture.positions.byteLength;
      const rw=GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC;
      const bindings=[
        buffer(64,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST,fixture.uniform),
        buffer(size,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC,fixture.positions),
        buffer(size,rw),buffer(size,rw),buffer(16,rw,new Uint32Array([99,99,99,99])),
        buffer(size,rw,fixture.initial),buffer(size,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST,fixture.frozen),
      ];
      if(indexed)for(const data of [fixture.offsets,fixture.neighbors])
        bindings.push(buffer(Math.max(4,data.byteLength),GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST,
          data.length?data:new Uint32Array(1)));
      const queryCount=gpuNeighbors?26:8;
      const queryBytes=queryCount*8;
      const readback=buffer(size+16+(timestamps?queryBytes:0),GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST);
      const queries=timestamps?device.createQuerySet({type:'timestamp',count:queryCount}):null;
      if(queries)owned.push(queries);
      const resolve=timestamps?buffer(queryBytes,GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC):null;
      const timestampWrites=queries?Array.from({length:4},(_,i)=>({querySet:queries,
        beginningOfPassWriteIndex:i*2,endOfPassWriteIndex:i*2+1})):undefined;
      const group=device.createBindGroup({layout:bindLayout,entries:bindings.map((b,binding)=>({binding,resource:{buffer:b}}))});
      const encoder=device.createCommandEncoder();
      // Four separate passes establish storage visibility and the final decision.
      let rhiStage;
      let topology,topologyReadback;
      if(gpuNeighbors){
        const p=new Float32Array(fixture.uniform.buffer);
        const badMetric=['derived-overflow-rollback','epsilon-underflow-rollback'].includes(fixture.name);
        const h=Math.fround(3*(badMetric?Math.fround(.008):p[4]));
        const sortCapacity=2**Math.ceil(Math.log2(Math.max(1,fixture.total)));
        const maxEdges=Math.min(8_000_000,Math.max(1,fixture.neighbors.length*2));
        neighborGpu=profileNeighborGpu??await createLiquidBoundaryNeighborsGpu(device,neighborSource,{sortCapacity,maxEdges,kernelSupport:h,...fixture.neighborOptions});
        if(profile)profileNeighborGpu=neighborGpu;
        let staticCache;
        if(staticReuse&&profileStaticCache){staticCache=profileStaticCache;}
        else if(staticReuse){
          const seedPositions=fixture.cachePositions?buffer(size,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC,fixture.cachePositions):bindings[1];
          const seed=neighborGpu.encode(encoder,{positions:seedPositions,count:fixture.total});
          for(const uniform of seed.uniforms){owned.push(uniform);buffers.add(uniform);}
          const solidBytes=fixture.countB*16;
          const cachedOffsets=buffer(seed.offsetBytes+solidBytes,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);
          const cachedNeighbors=buffer(seed.neighbors.size+(staticIndexed?seed.rawBytes:0),GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);
          encoder.copyBufferToBuffer(seed.offsets,0,cachedOffsets,0,seed.offsetBytes);
          if(solidBytes)encoder.copyBufferToBuffer(seedPositions,fixture.countF*16,cachedOffsets,seed.offsetBytes,solidBytes);
          encoder.copyBufferToBuffer(seed.neighbors,0,cachedNeighbors,0,seed.neighbors.size);
          if(staticIndexed)encoder.copyBufferToBuffer(seed.raw,0,cachedNeighbors,seed.neighbors.size,seed.rawBytes);
          staticCache={offsets:cachedOffsets,neighbors:cachedNeighbors,count:fixture.total,countF:fixture.countF,
            kernelSupport:h,staticRevision:'frozen-fixture-solids-v1',indexed:staticIndexed,
            neighborWords:seed.neighbors.size/4,sortCapacity};
          if(fixture.cachePoison){
            const poison=fixture.cachePoison;
            const word=buffer(4,GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST,Uint32Array.of(poison.value));
            encoder.copyBufferToBuffer(word,0,staticCache[poison.buffer],poison.word*4,4);
          }
          if(fixture.cacheRawPoison){
            const poison=fixture.cacheRawPoison;
            const values=poison.words??Uint32Array.of(poison.value);
            const data=buffer(values.byteLength,GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST,values);
            encoder.copyBufferToBuffer(data,0,cachedNeighbors,seed.neighbors.size+poison.record*16+(poison.word??0)*4,values.byteLength);
          }
          if(profile){
            profileStaticCache=Object.freeze(staticCache);
            for(const cached of [cachedOffsets,cachedNeighbors])owned.splice(owned.indexOf(cached),1);
          }
        }
        topology=neighborGpu.encode(encoder,{positions:bindings[1],count:fixture.total,
          staticCache,staticRevision:staticCache?.staticRevision,
          phaseTimestampWrites:queries?Array.from({length:9},(_,i)=>staticReuse&&!staticIndexed&&i===2?undefined:({querySet:queries,
            beginningOfPassWriteIndex:8+i*2,endOfPassWriteIndex:9+i*2})):undefined});
        for(const uniform of topology.uniforms){owned.push(uniform);buffers.add(uniform);}
        bindings[7]=topology.offsets;bindings[8]=topology.neighbors;
        if(!profile||report.cases.length===0||report.cases.length===fixtures.length-1){
          const neighborBytes=topology.neighbors.size;
          topologyReadback=buffer(topology.offsetBytes+neighborBytes+16,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST);
          encoder.copyBufferToBuffer(topology.offsets,0,topologyReadback,0,topology.offsetBytes);
          encoder.copyBufferToBuffer(topology.neighbors,0,topologyReadback,topology.offsetBytes,neighborBytes);
          encoder.copyBufferToBuffer(topology.status,0,topologyReadback,topology.offsetBytes+neighborBytes,16);
        }
      }
      if(rhi){
        rhiStage=boundaryGpu.encode(encoder,{parameters:fixture.uniform,positions:bindings[1],
          published:bindings[5],frozen:bindings[6],offsets:bindings[7],neighbors:bindings[8],timestampWrites});
        for(const uniform of rhiStage.uniforms){owned.push(uniform);buffers.add(uniform);}
      }else for(const pipeline of pipelines){
        const pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,group);
        pass.dispatchWorkgroups(Math.max(1,Math.ceil(size/16/64)));pass.end();
      }
      encoder.copyBufferToBuffer(bindings[5],0,readback,0,size);
      if(rhi&&new URL(location.href).searchParams.has('validationNegative'))
        encoder.copyBufferToBuffer(bindings[5],0,readback,0,size+16);
      encoder.copyBufferToBuffer(rhiStage?.status??bindings[4],0,readback,size,16);
      if(queries){encoder.resolveQuerySet(queries,0,queryCount,resolve,0);encoder.copyBufferToBuffer(resolve,0,readback,size+16,queryBytes);}
      device.queue.submit([encoder.finish()]);await readback.mapAsync(GPUMapMode.READ);alive();
      let actual,status,gpuMs;
      try{
        actual=new Float32Array(readback.getMappedRange(0,size).slice(0));
        status=new Uint32Array(readback.getMappedRange(size,16).slice(0));
        if(queries){const times=new BigUint64Array(readback.getMappedRange(size+16,queryBytes).slice(0));
          gpuMs=Array.from({length:queryCount/2},(_,i)=>{if(times[i*2+1]<times[i*2])throw Error('invalid timestamp order');
            return Number(times[i*2+1]-times[i*2])/1e6;});}
      }finally{readback.unmap();}
      let topologyValidation;
      if(topologyReadback){
        await topologyReadback.mapAsync(GPUMapMode.READ);alive();
        try{
          const mapped=topologyReadback.getMappedRange();
          const o=new Uint32Array(mapped.slice(0,topology.offsetBytes));
          const neighborBytes=topology.neighbors.size;
          const ids=new Uint32Array(mapped.slice(topology.offsetBytes,topology.offsetBytes+neighborBytes));
          const flags=new Uint32Array(mapped.slice(topology.offsetBytes+neighborBytes));
          if(fixture.expectTopologyFailure){
            if(flags[0]===0||o[0]!==0xffffffff)throw Error('GPU topology failure was not quarantined');
            topologyValidation={rejected:true,status:[...flags],sentinel:o[0]};
          }
          if(!fixture.expectFailure){
            const h=Math.fround(3*new Float32Array(fixture.uniform.buffer)[4]);
            if(profile)deferredGraphs.push({positions:fixture.positions,count:fixture.total,h,offsets:o,neighbors:ids,status:flags,index:report.cases.length});
            else topologyValidation=validateBoundaryGpuNeighbors(fixture.positions,fixture.total,h,o,ids,flags);
          }
          fixture.offsets=o;
          if(profile)profileGraphOffsets=o;
        }finally{topologyReadback.unmap();}
      }else if(profile&&gpuNeighbors)fixture.offsets=profileGraphOffsets;
      const validation=await device.popErrorScope();fixtureScopeOpen=false;
      if(validation){report.errors.push(validation.message);throw Error(validation.message);}
      if(profile)deferredForces.push({fixture:{...fixture},actual,status});
      else(indexed?validateBoundaryEnergyCsrResult:validateBoundaryEnergyResult)(fixture,actual,status);
      let maxError=0;for(let i=0;i<actual.length;i++)maxError=Math.max(maxError,Math.abs(actual[i]-fixture.expected[i]));
      report.cases.push({name:fixture.name,particles:fixture.total,rollback:fixture.expectFailure,status:[...status],maxForceErrorN:maxError,
        ...(fixture.snapshotHash?{snapshotHash:fixture.snapshotHash,frame:fixture.frame}: {})});
      if(gpuMs)report.cases.at(-1).gpuPhaseMs=gpuMs;
      if(topologyValidation)report.cases.at(-1).gpuTopology=topologyValidation;
      show();
    }catch(error){
      if(fixtureScopeOpen){
        fixtureScopeOpen=false;
        const validation=await device.popErrorScope();
        if(validation){report.errors.push(validation.message);throw Error(`${error.message}; GPU: ${validation.message}`);}
      }
      throw error;
    }finally{for(const b of owned){b.destroy();buffers.delete(b);}if(neighborGpu!==profileNeighborGpu)neighborGpu?.destroy();}
  }
  for(const {fixture,actual,status} of deferredForces)(indexed?validateBoundaryEnergyCsrResult:validateBoundaryEnergyResult)(fixture,actual,status);
  for(const g of deferredGraphs)report.cases[g.index].gpuTopology=validateBoundaryGpuNeighbors(g.positions,g.count,g.h,g.offsets,g.neighbors,g.status);
  report.phase='passed';
  if(profile){
    const totals=report.cases.slice(5).map(c=>c.gpuPhaseMs.reduce((s,v)=>s+v,0)).sort((a,b)=>a-b);
    report.gpuTiming={warmup:5,samples:totals.length,medianMs:totals[Math.floor(totals.length/2)],
      p95Ms:totals[Math.ceil(totals.length*.95)-1],scope:gpuNeighbors?'GPU neighbor construction plus four force phases; excludes uploads, diagnostic copies, pressure, optics and gameplay':'Four GPU force phases only, excludes host CSR/upload/readback and gameplay'};
    if(staticReuse)report.gpuTiming.staticCache='One GPU seed plus frozen-solid snapshot copied once before warmup; cold initialization excluded';
    report.gpuTiming.validationSchedule='Persistent neighbor pipelines/scratch; all35 force frames validated after measurement; first/last graphs independently read and validated';
  }
  report.scope='Actual shared WGSL forces and reaction/rollback fixtures; NOT wetting solver, puddle, contact angle or gameplay FPS acceptance';
  show();
}catch(e){fail(e);}
finally{clearTimeout(timer);intentional=true;for(const b of buffers)b.destroy();profileNeighborGpu?.destroy();boundaryGpu?.destroy();device?.destroy();}
