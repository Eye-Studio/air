import {snapshotWaterSurfaceSeed} from '../engine/water/spectral-seed-snapshot.mjs';
import {createSpectralSurfaceUniform,spectralSurfaceSource} from '../engine/water/spectral-surface.mjs';
import {waterInverseFFTBatchSource} from '../engine/water/inverse-fft.mjs';
import {createSpectralCascadeMesh} from '../engine/water/spectral-cascade-mesh.mjs';
import {geometrySource,validationSource} from '../shaders/webgpu/water-cascade-producer.mjs';
import {createWaterTriangleVisibilityPlan} from '../engine/water/triangle-visibility-plan.mjs';
import {triangleVisibilityLeavesSource,triangleVisibilityParentsSource} from '../shaders/webgpu/water-triangle-visibility.mjs';
import {heightfieldCertificateSource} from '../engine/water/heightfield-certificate.mjs';
import {createSpectralCascadePhaseOrigin} from '../engine/water/spectral-cascade-phase.mjs';
import {createSpectralCascadeChart} from '../engine/water/spectral-cascade-chart.mjs';
import {withFoldedTriangleValidation} from '../engine/water/spectral-cascade-geometry.mjs';

const U={MAP_READ:1,COPY_SRC:4,COPY_DST:8,INDEX:16,UNIFORM:64,STORAGE:128,QUERY_RESOLVE:512};
const FIELD_BYTES=3*256**2*8,ATLAS_BYTES=3*FIELD_BYTES;
function unorderedFloat(word){
  const bits=word&0x80000000?(word^0x80000000)>>>0:(~word)>>>0;
  return new Float32Array(Uint32Array.of(bits).buffer)[0];
}

/** Bounded, double-buffered geometry producer. No optical/medium fallback.
 * getBinding leases are immediate-encoding borrows. release requires the
 * consumer's actual completion promise, not its encode/upload receipt.
 */
export async function createWaterCascadeGeometry(device,{seeds,radius=0,timestamps=false,diagnostics=false,triangleVisibility=false,heightfieldCertificate=false,foldedSurface=false,rebaseSeed}={}){
  if(!Array.isArray(seeds)||seeds.length!==3||typeof timestamps!=='boolean'||typeof diagnostics!=='boolean'
    ||typeof triangleVisibility!=='boolean'
    ||typeof heightfieldCertificate!=='boolean'
    ||typeof foldedSurface!=='boolean'||foldedSurface&&heightfieldCertificate
    ||rebaseSeed!==undefined&&typeof rebaseSeed!=='function'
    ||typeof radius!=='number'||!Number.isFinite(radius)||!Number.isFinite(Math.fround(radius))
    ||radius!==0&&radius<512)throw RangeError('cascade geometry configuration');
  radius=Math.fround(radius);
  const snapshots=seeds.map(snapshotWaterSurfaceSeed),lengths=[512,128,16];
  let currentSnapshots=snapshots;
  const lifetime=new AbortController();
  if(snapshots.some((s,i)=>s.seed.size!==256||s.seed.patchLength!==lengths[i]
    ||s.seed.epoch!==snapshots[0].seed.epoch))throw RangeError('cascade geometry seed domains');
  if(timestamps&&!device.features?.has('timestamp-query'))throw Error('cascade timestamps unavailable');
  for(const name of ['createBuffer','createShaderModule','createComputePipelineAsync','createBindGroup',
    'createCommandEncoder','pushErrorScope','popErrorScope'])if(typeof device?.[name]!=='function')throw TypeError(`cascade device ${name}`);
  for(const name of ['writeBuffer','submit','onSubmittedWorkDone'])if(typeof device.queue?.[name]!=='function')throw TypeError(`cascade queue ${name}`);
  const mesh=createSpectralCascadeMesh(),vertexBytes=mesh.vertexCount*32,plan=snapshots[0].plan;
  const visibilityPlan=triangleVisibility?createWaterTriangleVisibilityPlan(mesh.indices.length/3):null;
  const certificateOffset=visibilityPlan?64:32;
  const readbackPrefix=certificateOffset+(heightfieldCertificate?16:0);
  const certificateQuery=visibilityPlan?10:8;
  const queryCount=8+(visibilityPlan?2:0)+(heightfieldCertificate?2:0),queryBytes=queryCount*8;
  const maximum=Math.max(ATLAS_BYTES,vertexBytes,mesh.indices.byteLength);
  if(maximum>(device.limits?.maxBufferSize??268435456)
    ||maximum>(device.limits?.maxStorageBufferBindingSize??134217728)
    ||Math.ceil(mesh.indices.length/3/64)>(device.limits?.maxComputeWorkgroupsPerDimension??65535))
    throw RangeError('cascade device limits');
  const owned=[],tasks=[];let scope=false,closing=false,disposed=false,pending=null,busy=false,serial=0,poison=null;
  const receipts=new WeakMap();
  const check=(allowPoison=false)=>{if(closing||disposed)throw Error('cascade producer closed');if(poison&&!allowPoison)throw poison;};
  const destroy=()=>{while(owned.length){owned[0].destroy();owned.shift();}};
  function allocate(label,size,usage,data){
    const buffer=device.createBuffer({label,size,usage,mappedAtCreation:data!==undefined});owned.push(buffer);
    if(data!==undefined){new Uint8Array(buffer.getMappedRange()).set(new Uint8Array(data.buffer,data.byteOffset,data.byteLength));buffer.unmap();}
    return buffer;
  }
  const binding=(binding,buffer,offset=0,size=buffer.size)=>({binding,resource:{buffer,offset,size}});
  const group=(pipeline,entries)=>device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries});
  try{
    device.pushErrorScope('validation');scope=true;
    const stages=[[spectralSurfaceSource,'spectralSurfaceMain'],[waterInverseFFTBatchSource,'inverseFFTMain'],
      [geometrySource,'cascadeGeometryMain'],[withFoldedTriangleValidation(validationSource,foldedSurface),'cascadeValidateMain']];
    if(visibilityPlan)stages.push([withFoldedTriangleValidation(triangleVisibilityLeavesSource,foldedSurface),'triangleVisibilityLeaves'],
      [triangleVisibilityParentsSource,'triangleVisibilityParents']);
    if(heightfieldCertificate)stages.push([heightfieldCertificateSource,'heightfieldCertificateMain']);
    for(const [code,entryPoint] of stages){
      const module=device.createShaderModule({label:entryPoint,code});
      tasks.push(Promise.resolve(device.createComputePipelineAsync({label:entryPoint,layout:'auto',compute:{module,entryPoint}})));
    }
    scope=false;tasks.push(Promise.resolve(device.popErrorScope()).then(error=>{if(error)throw Error(error.message);}));
    const results=await Promise.allSettled(tasks),failure=results.at(-1).status==='rejected'?results.at(-1):results.find(r=>r.status==='rejected');
    if(failure)throw failure.reason;
    const [evolution,fft,geometry,validation,visibilityLeaves,visibilityParents]=results.map(r=>r.value);
    const certificatePipeline=heightfieldCertificate?results[4+(visibilityPlan?2:0)].value:null;
    device.pushErrorScope('validation');scope=true;
    const seedElements=3*4*256**2,seedData=new Float32Array(seedElements);
    snapshots.forEach((s,i)=>seedData.set(s.seed.data,i*4*256**2));
    let seedBuffer=allocate('cascade immutable seeds',seedData.byteLength,U.STORAGE,seedData);
    const base=allocate('cascade static coordinates',mesh.positions.byteLength,U.STORAGE,mesh.positions);
    const indices=allocate('cascade static indices',mesh.indices.byteLength,U.STORAGE|U.INDEX|(diagnostics?U.COPY_SRC:0),mesh.indices);
    const visibilityInfo=visibilityPlan?allocate('cascade triangle visibility info',16,U.UNIFORM,
      Uint32Array.of(visibilityPlan.triangleCount,mesh.vertexCount,visibilityPlan.leafCapacity,visibilityPlan.nodeCount)):null;
    const certificateInfo=heightfieldCertificate?allocate('cascade heightfield info',16,U.UNIFORM,
      Uint32Array.of(mesh.vertexCount,mesh.indices.length/3,0,0)):null;
    const visibilityLevels=visibilityPlan?visibilityPlan.levels.slice(1).map(level=>allocate(
      'cascade triangle visibility level',16,U.UNIFORM,Uint32Array.of(level.offset,level.count,level.childOffset,0))):[];
    const scratch=allocate('cascade FFT scratch',ATLAS_BYTES,U.STORAGE);
    const stageBuffers=plan.stages.map(s=>allocate('cascade FFT stage',16,U.UNIFORM,Uint32Array.from(s.uniform)));
    const query=timestamps?device.createQuerySet({type:'timestamp',count:queryCount}):null;if(query)owned.push(query);
    const queryResolve=timestamps?allocate('cascade timestamps',queryBytes,U.QUERY_RESOLVE|U.COPY_SRC):null;
    const slots=Array.from({length:2},()=>{
      const fields=allocate('cascade spatial atlas',ATLAS_BYTES,U.STORAGE|U.COPY_SRC);
      const vertices=allocate('cascade generated vertices',vertexBytes,U.STORAGE|U.COPY_SRC);
      const frame=allocate('cascade immutable frame',48,U.UNIFORM|U.COPY_DST|(diagnostics?U.COPY_SRC:0));
      const status=allocate('cascade admission',32,U.STORAGE|U.COPY_SRC|U.COPY_DST);
      const readback=allocate('cascade admission readback',readbackPrefix+(timestamps?queryBytes:0)+(diagnostics?152:0),U.MAP_READ|U.COPY_DST);
      const visibilityNodes=visibilityPlan?allocate('cascade triangle visibility nodes',visibilityPlan.nodeBytes,U.STORAGE|U.COPY_SRC):null;
      const certificate=heightfieldCertificate?allocate('cascade heightfield certificate',16,U.STORAGE|U.COPY_SRC|U.COPY_DST):null;
      const uniforms=snapshots.map(()=>allocate('cascade evolution frame',16,U.UNIFORM|U.COPY_DST));
      const evolveGroups=uniforms.map((uniform,i)=>group(evolution,[
        binding(0,seedBuffer,i*256**2*16,256**2*16),binding(1,fields,i*FIELD_BYTES,FIELD_BYTES),binding(2,uniform)]));
      const fftGroups=[];
      for(let band=0;band<3;band++)for(let stage=0;stage<plan.stages.length;stage++)
        fftGroups.push(group(fft,[binding(0,stage%2===0?fields:scratch,band*FIELD_BYTES,FIELD_BYTES),
          binding(1,stage%2===0?scratch:fields,band*FIELD_BYTES,FIELD_BYTES),binding(2,stageBuffers[stage])]));
      return {phase:'free',fields,vertices,frame,status,readback,uniforms,evolveGroups,fftGroups,
        certificate,certificateGroup:heightfieldCertificate?group(certificatePipeline,[binding(0,vertices),binding(1,indices),
          binding(2,base),binding(3,certificate),binding(4,certificateInfo)]):null,
        visibilityNodes,
        visibilityLeafGroup:visibilityPlan?group(visibilityLeaves,[binding(0,visibilityNodes),binding(1,vertices),
          binding(2,indices),binding(3,visibilityInfo)]):null,
        visibilityParentGroups:visibilityLevels.map(level=>group(visibilityParents,[binding(0,visibilityNodes),binding(1,level)])),
        geometryGroup:group(geometry,[binding(0,fields),binding(1,base),binding(2,vertices),binding(3,frame),binding(4,status)]),
        validationGroup:group(validation,[binding(0,vertices),binding(1,indices),binding(2,status),binding(3,frame)])};
    });
    scope=false;const allocationError=await device.popErrorScope();if(allocationError)throw Error(allocationError.message);
    function record(token){const r=receipts.get(token);if(!r)throw Error('cascade foreign token');return r;}
    async function prepareEpoch(time){
      if(!rebaseSeed||Math.abs(time-currentSnapshots[0].seed.epoch)<=8)return;
      const next=[];
      // Always rephase from the immutable roots, not the previous rounded epoch.
      // Browser callers use the existing worker; native hosts can supply a CPU adapter.
      for(const root of snapshots){
        const candidate=await rebaseSeed(Object.freeze({...root.seed,data:root.seed.data.slice()}),time,{signal:lifetime.signal});
        check();
        const validated=snapshotWaterSurfaceSeed(candidate),a=root.seed,b=validated.seed;
        if(b.epoch!==time||b.size!==a.size||b.patchLength!==a.patchLength)
          throw RangeError('cascade incompatible rebase');
        for(const key of ['depth','gravity','peakPeriod','significantHeight','seed'])
          if(b[key]!==a[key])throw RangeError('cascade rebase changed metadata');
        if(b.direction?.x!==a.direction?.x||b.direction?.z!==a.direction?.z)
          throw RangeError('cascade rebase changed direction');
        const delta=time-a.epoch;
        for(let i=0;i<a.data.length;i+=4){
          const phase=a.data[i+2]*delta,c=Math.cos(phase),s=Math.sin(phase);
          const real=a.data[i]*c+a.data[i+1]*s,imag=a.data[i+1]*c-a.data[i]*s;
          const amplitude=Math.abs(a.data[i])+Math.abs(a.data[i+1]);
          // Float32 seed storage also rounds subnormal spectral tails; a purely
          // relative tolerance incorrectly rejects their correct worker rephase.
          const tolerance=amplitude===0?0:8*2**-23*amplitude+2**-149;
          if(b.data[i+2]!==a.data[i+2]||!Number.isFinite(real)||!Number.isFinite(imag)
            ||Math.abs(b.data[i]-real)>tolerance||Math.abs(b.data[i+1]-imag)>tolerance)
            throw RangeError('cascade rebase changed traveling phase');
        }
        next.push(validated);
      }
      check();
      const data=new Float32Array(seedElements);next.forEach((s,i)=>data.set(s.seed.data,i*4*256**2));
      let candidateBuffer,groups,localScope=false;
      try{
        device.pushErrorScope('validation');localScope=true;
        candidateBuffer=allocate('cascade immutable rebased seeds',data.byteLength,U.STORAGE,data);
        groups=slots.map(slot=>slot.uniforms.map((uniform,i)=>group(evolution,[
          binding(0,candidateBuffer,i*256**2*16,256**2*16),binding(1,slot.fields,i*FIELD_BYTES,FIELD_BYTES),binding(2,uniform)])));
        localScope=false;const error=await device.popErrorScope();if(error)throw Error(error.message);
        check();
      }catch(error){
        if(localScope){try{await device.popErrorScope();}catch{}}
        if(candidateBuffer){candidateBuffer.destroy();owned.splice(owned.indexOf(candidateBuffer),1);}
        throw error;
      }
      // No producer commands are outstanding here. Consumers only borrow fields/
      // vertices, never these seeds. Publish all three bands/groups atomically.
      const previous=seedBuffer;seedBuffer=candidateBuffer;currentSnapshots=next;
      slots.forEach((slot,i)=>{slot.evolveGroups=groups[i];});
      try{previous.destroy();owned.splice(owned.indexOf(previous),1);}
      catch(error){poison=error;throw error;}
    }
    async function generate(slot,{time,meshCenter,choppiness,phase,chart},uniforms,epoch){
      let localScope=false,mapped=false,submitted=false;
      try{
        check();device.pushErrorScope('validation');localScope=true;
        const frameData=new ArrayBuffer(48),f=new Float32Array(frameData),u=new Uint32Array(frameData);
        f.set(phase.offset,6);
        f.set(chart.cap,8);
        f[0]=meshCenter[0];f[1]=meshCenter[1];f[2]=radius;u[3]=mesh.vertexCount;u[4]=mesh.indices.length/3;
        device.queue.writeBuffer(slot.frame,0,frameData);
        uniforms.forEach((bytes,i)=>device.queue.writeBuffer(slot.uniforms[i],0,bytes));
        const encoder=device.createCommandEncoder({label:'water cascade geometry candidate'});encoder.clearBuffer(slot.status);
        const pass=(label,start)=>encoder.beginComputePass({label,...(query?{timestampWrites:{querySet:query,
          beginningOfPassWriteIndex:start,endOfPassWriteIndex:start+1}}:{})});
        let compute=pass('cascade spectrum',0);compute.setPipeline(evolution);
        for(const bindings of slot.evolveGroups){compute.setBindGroup(0,bindings);compute.dispatchWorkgroups(plan.dispatchX);}
        compute.end();compute=pass('cascade inverse FFT',2);compute.setPipeline(fft);
        for(const bindings of slot.fftGroups){compute.setBindGroup(0,bindings);compute.dispatchWorkgroups(plan.dispatchX,3);}
        compute.end();compute=pass('cascade vertex composition',4);compute.setPipeline(geometry);
        compute.setBindGroup(0,slot.geometryGroup);compute.dispatchWorkgroups(Math.max(1,Math.ceil(mesh.vertexCount/64)));compute.end();
        compute=pass('cascade triangle admission',6);compute.setPipeline(validation);compute.setBindGroup(0,slot.validationGroup);
        compute.dispatchWorkgroups(Math.max(1,Math.ceil(mesh.indices.length/3/64)));compute.end();
        if(visibilityPlan){
          compute=pass('cascade triangle visibility refit',8);
          compute.setPipeline(visibilityLeaves);compute.setBindGroup(0,slot.visibilityLeafGroup);
          compute.dispatchWorkgroups(Math.ceil(visibilityPlan.leafCapacity/64));
          compute.setPipeline(visibilityParents);
          slot.visibilityParentGroups.forEach((bindings,i)=>{
            compute.setBindGroup(0,bindings);compute.dispatchWorkgroups(Math.ceil(visibilityPlan.levels[i+1].count/64));
          });
          compute.end();
          encoder.copyBufferToBuffer(slot.visibilityNodes,visibilityPlan.root*32,slot.readback,32,32);
        }
        if(heightfieldCertificate){
          encoder.clearBuffer(slot.certificate);
          compute=pass('cascade heightfield certificate',certificateQuery);compute.setPipeline(certificatePipeline);
          compute.setBindGroup(0,slot.certificateGroup);compute.dispatchWorkgroups(Math.ceil(mesh.indices.length/3/64));compute.end();
          encoder.copyBufferToBuffer(slot.certificate,0,slot.readback,certificateOffset,16);
        }
        encoder.copyBufferToBuffer(slot.status,0,slot.readback,0,32);
        if(query){encoder.resolveQuerySet(query,0,queryCount,queryResolve,0);encoder.copyBufferToBuffer(queryResolve,0,slot.readback,readbackPrefix,queryBytes);}
        if(diagnostics){
          const at=readbackPrefix+(timestamps?queryBytes:0);
          for(let field=0;field<9;field++)encoder.copyBufferToBuffer(slot.fields,field*256**2*8,slot.readback,at+field*8,8);
          encoder.copyBufferToBuffer(slot.vertices,0,slot.readback,at+72,32);
          encoder.copyBufferToBuffer(slot.frame,0,slot.readback,at+104,48);
        }
        device.queue.submit([encoder.finish()]);submitted=true;
        const fence=device.queue.onSubmittedWorkDone();localScope=false;
        const errors=device.popErrorScope();
        const settled=await Promise.allSettled([fence,errors]);
        const failed=settled.find(s=>s.status==='rejected');
        if(failed){poison=failed.reason??Error('cascade retirement failed');throw poison;}
        if(settled[1].value){poison=Error(settled[1].value.message);throw poison;}
        await slot.readback.mapAsync(1);mapped=true;
        const data=slot.readback.getMappedRange().slice(0),status=Array.from(new Uint32Array(data,0,4)),admission=new Uint32Array(data,0,8);
        const bounds=Object.freeze({minY:-unorderedFloat(admission[5]),maxY:unorderedFloat(admission[4])});
        const complete=admission[6]===mesh.vertexCount&&admission[7]===mesh.indices.length/3;
        const finiteBounds=Number.isFinite(bounds.minY)&&Number.isFinite(bounds.maxY)&&bounds.minY<=bounds.maxY;
        const rootFloats=visibilityPlan?new Float32Array(data,32,8):null;
        const rootWords=visibilityPlan?new Uint32Array(data,32,8):null;
        const visibilityValid=!visibilityPlan||(rootWords[3]===0x80000000
          &&rootWords[7]===visibilityPlan.levels.at(-1).childOffset
          &&[0,1,2,4,5,6].every(i=>Number.isFinite(rootFloats[i]))
          &&[0,1,2].every(i=>rootFloats[i]<=rootFloats[i+4])
          &&rootFloats[1]<=bounds.minY&&rootFloats[5]>=bounds.maxY);
        const at=readbackPrefix+(timestamps?queryBytes:0);let debug=diagnostics?Object.freeze({fieldSamples:Array.from(new Float32Array(data,at,18)),
          vertexSample:Array.from(new Float32Array(data,at+72,8)),frameWords:Array.from(new Uint32Array(data,at+104,12)),
          admission:Array.from(admission)}):undefined;
        const gpuTimes=query?Array.from({length:4},(_,i)=>{
          const ticks=new BigUint64Array(data,readbackPrefix,8);return Number(ticks[2*i+1]-ticks[2*i])/1e6;
        }):null;
        const visibilityGpuTime=query&&visibilityPlan?Number(new BigUint64Array(data,readbackPrefix+72,1)[0]
          -new BigUint64Array(data,readbackPrefix+64,1)[0])/1e6:null;
        const heightfieldGpuTime=query&&heightfieldCertificate?Number(new BigUint64Array(data,readbackPrefix+(certificateQuery+1)*8,1)[0]
          -new BigUint64Array(data,readbackPrefix+certificateQuery*8,1)[0])/1e6:null;
        let heightfieldBounds=null;
        if(heightfieldCertificate){
          const words=new Uint32Array(data,certificateOffset,4),values=new Float32Array(data,certificateOffset,2);
          if(words[2]===0&&words[3]===mesh.indices.length/3&&values[0]>=0&&values[0]<1&&values[1]>=0&&values[1]<=1e6)
            heightfieldBounds=Object.freeze({displacement:values[0],height:values[1]});
        }
        slot.readback.unmap();mapped=false;check();
        if(diagnostics&&status[0]>0&&status[2]>0&&status[2]<=mesh.indices.length/3){
          const triangle=status[2]-1,ids=Array.from(mesh.indices.slice(triangle*3,triangle*3+3));
          const read=device.createBuffer({label:'rejected triangle witness',size:96,usage:U.MAP_READ|U.COPY_DST});
          let witnessMapped=false;
          try{
            const encoder=device.createCommandEncoder();
            ids.forEach((id,i)=>encoder.copyBufferToBuffer(slot.vertices,id*32,read,i*32,32));
            device.queue.submit([encoder.finish()]);await device.queue.onSubmittedWorkDone();await read.mapAsync(1);witnessMapped=true;
            const words=new Float32Array(read.getMappedRange());
            debug=Object.freeze({...debug,invalidTriangle:Object.freeze({triangle,ids:Object.freeze(ids),
              base:Object.freeze(ids.map(id=>Object.freeze(Array.from(mesh.positions.slice(id*2,id*2+2))))),
              vertices:Object.freeze(ids.map((_,i)=>Object.freeze(Array.from(words.slice(i*8,i*8+8)))))} )});
          }finally{if(witnessMapped)read.unmap();read.destroy();}
          check();
        }
        if(status.some(v=>v!==0)||!complete||!finiteBounds||!visibilityValid){slot.phase='free';return Object.freeze({accepted:false,
          status:Object.freeze(status),reason:!complete?'incomplete-admission':!finiteBounds?'invalid-envelope':status.some(v=>v!==0)?'invalid-geometry':'invalid-visibility',
          ...(!visibilityValid?{visibilityFailure:Object.freeze({time,epoch,geometryOrigin:chart.origin,meshCenter:Object.freeze(meshCenter.slice()),
            rootWords:Object.freeze(Array.from(rootWords)),expectedChildOffset:visibilityPlan.levels.at(-1).childOffset,bounds})}:{}),
          gpuTimes,visibilityGpuTime,heightfieldGpuTime,debug});}
        const packed=new DataView(uniforms[0].buffer,uniforms[0].byteOffset,16);
        const token=Object.freeze({serial:++serial,time,epoch,sampleTime:epoch+packed.getFloat32(4,true),
          ...(query?{gpuTiming:Object.freeze({scope:'producer-passes-only',
            spectrum:gpuTimes[0],inverseFFT:gpuTimes[1],composition:gpuTimes[2],admission:gpuTimes[3],
            ...(visibilityPlan?{visibilityRefit:visibilityGpuTime}:{}),
            ...(heightfieldCertificate?{heightfieldCertificate:heightfieldGpuTime}:{})})}:{}),
          ...(foldedSurface?{foldedSurface:true}:{}),
          phaseOrigin:phase.origin,phaseOffset:phase.offset,
          geometryOrigin:chart.origin,capOrigin:chart.cap,
          choppiness:packed.getFloat32(12,true),meshCenter:Object.freeze(meshCenter.slice()),bounds,
          ...(heightfieldCertificate?{heightfieldBounds}:{})});
        slot.phase='leased';const receipt={slot,phase:'leased',token};slot.receipt=receipt;receipts.set(token,receipt);
        return Object.freeze({accepted:true,token,status:Object.freeze(status),gpuTimes,visibilityGpuTime,heightfieldGpuTime,
          ...(diagnostics?{debug}:{})});
      }catch(error){
        if(localScope){localScope=false;try{await device.popErrorScope();}catch{}}
        if(mapped)slot.readback.unmap();
        if(submitted){try{await device.queue.onSubmittedWorkDone();slot.phase='free';}catch{slot.phase='quarantined';}}
        else slot.phase='free';
        throw error;
      }
    }
    return Object.freeze({
      vertexCount:mesh.vertexCount,indexCount:mesh.indices.length,
      produce({time,meshCenter=[0,0],choppiness=1,phaseOrigin,geometryOrigin=[0,0,0]}={}){
        check();if(busy)throw Error('cascade producer busy');
        if(typeof time!=='number'||!Number.isFinite(time))throw RangeError('cascade physical time');
        const chart=createSpectralCascadeChart({origin:geometryOrigin,radius});
        const phase=createSpectralCascadePhaseOrigin(phaseOrigin===undefined?[chart.origin[0],chart.origin[2]]:phaseOrigin);
        if(!Array.isArray(meshCenter)||meshCenter.length!==2||!meshCenter.every(v=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=1e6-256))
          throw RangeError('cascade mesh center');
        if(typeof choppiness!=='number'||!Number.isFinite(choppiness)||choppiness<0||choppiness>1)
          throw RangeError('cascade choppiness');
        // Preserve synchronous input rejection without invoking a provider.
        if(!rebaseSeed)currentSnapshots.forEach(s=>createSpectralSurfaceUniform(s.seed,{time,choppiness}));
        const slot=slots.find(s=>s.phase==='free');if(!slot)throw Error('cascade buffers still leased');
        slot.phase='producing';busy=true;
        const frameInput={time,choppiness,meshCenter:meshCenter.map(Math.fround),phase,chart};
        const generateCurrent=()=>generate(slot,frameInput,
          currentSnapshots.map(s=>createSpectralSurfaceUniform(s.seed,{time,choppiness})),currentSnapshots[0].seed.epoch);
        const work=rebaseSeed&&Math.abs(time-currentSnapshots[0].seed.epoch)>8?(async()=>{
          try{
            await prepareEpoch(time);check();
            return await generateCurrent();
          }catch(error){if(slot.phase==='producing')slot.phase='free';throw error;}
        })():generateCurrent();pending=work;
        return work.finally(()=>{if(pending===work){pending=null;busy=false;}});
      },
      getBinding(token){
        check(true);const r=record(token);if(r.phase!=='leased')throw Error('cascade frame not leased');
        return Object.freeze({token,vertices:r.slot.vertices,fields:r.slot.fields,indices,basePositions:base,bounds:token.bounds,
          ...(foldedSurface?{foldedSurface:true}:{}),
          ...(visibilityPlan?{visibilityNodes:r.slot.visibilityNodes,visibilityPlan,visibilityInfo}:{}),
          ...(heightfieldCertificate?{heightfieldCertificate:r.slot.certificate,heightfieldBounds:token.heightfieldBounds}:{}),
          vertexCount:mesh.vertexCount,indexCount:mesh.indices.length,radius});
      },
      async release(token,retirement){
        const r=record(token);if(!['leased','retirement-failed'].includes(r.phase))throw Error('cascade frame retirement state');
        if(!retirement||typeof retirement.then!=='function')throw TypeError('cascade consumer retirement promise required');
        r.phase='retiring';r.slot.phase='retiring';r.retirement=retirement;
        try{await retirement;r.phase='retired';r.slot.phase='free';r.slot.receipt=null;}
        catch(error){r.phase='retirement-failed';r.slot.phase='quarantined';throw error;}
      },
      stopProduction(){closing=true;lifetime.abort(Error('cascade producer closed'));},
      async dispose(){
        if(disposed)return;closing=true;lifetime.abort(Error('cascade producer closed'));
        if(pending)await pending.catch(()=>{});
        for(const slot of slots){
          const r=slot.receipt;
          if(r?.phase==='retiring')await r.retirement;
          if(slot.receipt)throw Error('release cascade consumer leases before disposal');
        }
        // Producer-only quarantined commands may be drained by a fresh fence;
        // consumer leases above require their own explicit retirement receipt.
        await device.queue.onSubmittedWorkDone();
        for(const slot of slots)slot.phase='disposed';destroy();disposed=true;
      },
    });
  }catch(error){
    if(scope){scope=false;try{await device.popErrorScope();}catch{}}
    await Promise.allSettled(tasks);destroy();throw error;
  }
}
