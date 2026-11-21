import { createLiquidSparseSupportGpu, packLiquidSparseParameters } from './liquid-sparse-support-gpu.mjs';
import { createSparseGeometricGpu, packSparseGeometricParameters } from './liquid-sparse-geometric-gpu.mjs';
import { createIsolatedComponentsGpu } from './liquid-isolated-components-gpu.mjs';
import { createJointLiquidPublicationGpu } from './liquid-joint-publication-gpu.mjs';
import { createComponentTagsGpu } from './liquid-component-tags-gpu.mjs';
import { createComponentCapsGpu,packComponentCapParameters } from './liquid-component-caps-gpu.mjs';
import { createFloorFilmCoarseCapStageGpu } from './liquid-floor-film-mask-gpu.mjs';
import {
  createFloorFilmPublicationGpu,
  FLOOR_FILM_RENDER_STATUS_BYTES,
  FLOOR_FILM_STATUS_BYTES,
} from './liquid-floor-film-publication-gpu.mjs';
import { ISOLATED_COMPONENT_BYTES } from './liquid-isolated-components-gpu.mjs';

/** Private brand: handoff accepts only same-owner immutable stage snapshots. */
const FLOOR_FILM_STAGE_SNAPSHOT=Symbol('air.floorFilmStageSnapshot');

export function createSparseSurfaceParameters(options={}) {
  const parameters=Object.freeze({referenceCapacity:options.referenceCapacity??32768,
    tileCapacity:options.tileCapacity??2048,nodeCapacity:options.nodeCapacity??1048576,
    pitch:Math.fround(options.pitch),tileCells:options.tileCells??8,
    geometry:Object.freeze({...options.geometry}),maxTotalVisits:options.maxTotalVisits??100000000});
  packSparseGeometricParameters(parameters,0);
  packLiquidSparseParameters({...parameters,supportRadius:parameters.geometry.influenceM,count:0});
  return parameters;
}

/** Queue-ordered sparse topology -> frozen geometric publication; no particle readback. */
export async function createLiquidSparseSurfaceGpu(device,sources,options={}) {
  options={...options,bufferUsage:options.bufferUsage?Object.freeze({...options.bufferUsage}):undefined};
  sources={...sources};
  const parameters=createSparseSurfaceParameters(options);
  const coupled=options.isolatedComponents===true;
  const exclude=options.excludeIsolatedComponents===true;
  const analytic=options.analyticCaps===true;
  const stageFilm=options.stageFloorFilmExclusions===true;
  const filmPublication=options.floorFilmPublication===true;
  // Opt-in: skip deposit-retired / tagged w==0 particles in the published field.
  const skipInactive=options.skipInactiveSlots===true||exclude;
  if(options.skipInactiveSlots!==undefined&&typeof options.skipInactiveSlots!=='boolean'){
    throw TypeError('skipInactiveSlots must be boolean');
  }
  if(analytic&&!exclude)throw RangeError('analytic caps require isolated exclusion');
  if(stageFilm&&!(coupled&&exclude&&analytic)){
    throw RangeError('floor film coarse/cap staging requires coupled exclusion and analytic caps');
  }
  if(filmPublication&&!stageFilm){
    throw RangeError('floor film publication requires coarse/cap staging');
  }
  const capParameters=analytic?Object.freeze({floorY:options.floorY,
    volumeM3:parameters.geometry.particleVolumeM3,freeRadiusM:parameters.geometry.radiusM,
    influenceM:parameters.geometry.influenceM}):undefined;
  if(analytic){
    packComponentCapParameters(capParameters,0);
    if(typeof sources.caps!=='string'||!sources.caps.trim())throw TypeError('component caps WGSL required');
  }
  if(exclude&&!coupled)throw RangeError('isolated exclusion requires coupled publication');
  if(exclude&&(typeof sources.tags!=='string'||!sources.tags.trim()))throw TypeError('component tags WGSL required');
  if(coupled&&(typeof sources.isolation!=='string'||!sources.isolation.trim()
    ||typeof sources.joint!=='string'||!sources.joint.trim()))throw TypeError('coupled sparse surface sources required');
  if(stageFilm&&(typeof sources.filmMask!=='string'||!sources.filmMask.trim())){
    throw TypeError('floor film mask WGSL required');
  }
  if(!device?.queue?.submit||!device.queue.onSubmittedWorkDone)throw new TypeError('sparse surface requires a fenced GPU queue');
  if(typeof sources?.topology!=='string'||!sources.topology.trim()
    ||typeof sources?.geometric!=='string'||!sources.geometric.trim())throw new TypeError('assembled sparse surface sources required');
  let topology,field,isolation,joint,filmJoint,tags,caps,filmStage,filmPublisher,dead=false,disposal=null,revision=0;
  let producerLock=null;
  let snapshotSerial=0;
  const ownerToken=Object.freeze({surface:'liquid-sparse-floor-film'});
  const retained=new Set();
  const snapshotBuffers=new Set();
  const consumedReceipts=new Set();
  const destroySnapshot=buffer=>{
    if(!buffer)return;
    snapshotBuffers.delete(buffer);
    try{buffer.destroy();}catch{/* best-effort */}
  };
  const destroy=()=>{
    for(const buffer of [...snapshotBuffers])destroySnapshot(buffer);
    retained.forEach(b=>b.destroy());retained.clear();
    filmStage?.destroy();caps?.destroy();tags?.destroy();
    filmJoint?.destroy();joint?.destroy();isolation?.destroy();field?.destroy();topology?.destroy();
  };
  const acquireProducerLock=(kind)=>{
    if(producerLock){
      const err=Error(`floor film producer lock held (${producerLock.kind})`);
      err.reason='producer-lock';
      throw err;
    }
    producerLock=Object.freeze({kind,token:ownerToken});
    return producerLock;
  };
  const releaseProducerLock=(lock)=>{
    if(producerLock===lock)producerLock=null;
  };
  const fence=()=>{
    try{return Promise.resolve(device.queue.onSubmittedWorkDone());}catch(error){return Promise.reject(error);}
  };
  const retire=uniforms=>{
    uniforms.forEach(b=>retained.add(b));
    const completion=fence().then(()=>{
      uniforms.forEach(b=>{if(retained.delete(b))b.destroy();});
    });
    completion.catch(()=>{});
    return completion;
  };
  try {
    options.signal?.throwIfAborted();
    topology=await createLiquidSparseSupportGpu(device,sources.topology,{...parameters,
      supportRadius:parameters.geometry.influenceM,bufferUsage:options.bufferUsage,shaderStageCompute:options.shaderStageCompute});
    options.signal?.throwIfAborted();
    field=await createSparseGeometricGpu(device,sources.geometric,{...parameters,
      renderTags:skipInactive,
      bufferUsage:options.bufferUsage,shaderStageCompute:options.shaderStageCompute});
    if(coupled){
      options.signal?.throwIfAborted();
      isolation=await createIsolatedComponentsGpu(device,sources.isolation,{...parameters,
        signal:options.signal,bufferUsage:options.bufferUsage,shaderStageCompute:options.shaderStageCompute});
      joint=await createJointLiquidPublicationGpu(device,sources.joint,{...parameters,capParameters,
        signal:options.signal,bufferUsage:options.bufferUsage,shaderStageCompute:options.shaderStageCompute});
      if(exclude)tags=await createComponentTagsGpu(device,sources.tags,{signal:options.signal,
        bufferUsage:options.bufferUsage,shaderStageCompute:options.shaderStageCompute});
      if(analytic)caps=await createComponentCapsGpu(device,sources.caps,{...capParameters,signal:options.signal,
        bufferUsage:options.bufferUsage,shaderStageCompute:options.shaderStageCompute});
    }
    if(stageFilm){
      options.signal?.throwIfAborted();
      filmStage=await createFloorFilmCoarseCapStageGpu(device,{mask:sources.filmMask,tags:sources.tags,caps:sources.caps},
        {capParameters,signal:options.signal,bufferUsage:options.bufferUsage,shaderStageCompute:options.shaderStageCompute});
    }
    if(filmPublication){
      options.signal?.throwIfAborted();
      // Separate joint owner for masked field/caps only — never writes ordinary joint buffers.
      filmJoint=await createJointLiquidPublicationGpu(device,sources.joint,{...parameters,capParameters,
        signal:options.signal,bufferUsage:options.bufferUsage,shaderStageCompute:options.shaderStageCompute});
      // Size/ABI gate before wiring: joint accepted components must match staged film caps,
      // and joint status must be the authentic 32B render-status certificate.
      if(filmStage.candidate.size!==filmJoint.components.size
        ||filmStage.candidate.size!==ISOLATED_COMPONENT_BYTES
        ||field.byteLength!==filmJoint.byteLength
        ||filmJoint.status.size<FLOOR_FILM_RENDER_STATUS_BYTES){
        throw RangeError(
          'floor film isolated joint status incompatible with masked cap/field sizes '
          +`(caps ${filmStage.candidate.size}, jointComponents ${filmJoint.components.size}, `
          +`field ${field.byteLength}, jointField ${filmJoint.byteLength}, `
          +`jointStatus ${filmJoint.status.size}); leave floorFilmPublication unset`,
        );
      }
      filmPublisher=await createFloorFilmPublicationGpu(device,{
        fieldBytes:filmJoint.byteLength,capBytes:filmJoint.components.size,
        bufferUsage:options.bufferUsage,signal:options.signal});
    }
    options.signal?.throwIfAborted();
    if(device.lost)void device.lost.then(()=>{dead=true;destroy();});
    return Object.freeze({parameters,nodeCount:parameters.nodeCapacity,
      get field(){if(dead)throw Error('sparse surface disposed');return joint?.field??field.field;},
      get status(){if(dead)throw Error('sparse surface disposed');return joint?.status??field.status;},
      get components(){if(dead)throw Error('sparse surface disposed');return joint?.components??null;},
      get stagedFilm(){if(dead)throw Error('sparse surface disposed');return filmStage??null;},
      get floorFilmPublication(){if(dead)throw Error('sparse surface disposed');return filmPublisher??null;},
      reconstruct(positions,count,vessel) {
        if(dead)throw Error('sparse surface disposed');
        const uniforms=[];let submitted=false,scopeOpen=false;
        try {
          device.pushErrorScope('validation');scopeOpen=true;
          const encoder=device.createCommandEncoder({label:'sparse liquid surface reconstruction'});
          const plan=topology.encode(encoder,{positions,count});uniforms.push(...plan.uniforms);
          if(coupled){
            const classified=isolation.encode(encoder,{positions,count,plan:plan.plan,planStatus:plan.status,
              planParameters:topology.parameters});uniforms.push(...classified.uniforms);
          }
          let renderPositions=positions;
          if(exclude){
            const tagged=tags.encode(encoder,{positions,components:isolation.publication,status:isolation.status,count});
            uniforms.push(...tagged.uniforms);renderPositions=tagged.positions;
          }
          const publication=field.encode(encoder,{positions:renderPositions,count,vessel,plan:plan.plan,planStatus:plan.status,
            planParameters:topology.parameters});uniforms.push(...publication.uniforms);
          let renderComponents=isolation?.publication;
          if(analytic){
            const cap=caps.encode(encoder,{components:isolation.publication,status:isolation.status,count});
            uniforms.push(...cap.uniforms);renderComponents=cap.candidate;
          }
          if(coupled){
            const accepted=joint.encode(encoder,{field:field.field,components:renderComponents,
              fieldStatus:field.status,componentStatus:isolation.status,count,revision:revision+1});
            uniforms.push(...accepted.uniforms);
          }
          device.queue.submit([encoder.finish()]);submitted=true;revision++;
          const retirement=retire(uniforms);
          scopeOpen=false;
          const validation=device.popErrorScope();
          const completion=Promise.all([retirement,validation]).then(([,error])=>{
            if(error)throw Error(`sparse surface submission: ${error.message}`);
          });
          completion.catch(()=>{});
          return Object.freeze({field:joint?.field??field.field,status:joint?.status??field.status,
            components:joint?.components??null,revision,completion});
        }catch(error){
          if(submitted)uniforms.forEach(b=>retained.add(b));else uniforms.forEach(b=>b.destroy());
          if(scopeOpen){
            try{Promise.resolve(device.popErrorScope()).catch(()=>{});}catch{}
          }
          throw error;
        }
      },
      /** QA staging-only: film exclusions on coarse positions + cap candidates.
       *  Default reconstruct remains unchanged (ordinary joint only).
       *  When publication is enabled, a dedicated filmJoint owner validates and
       *  publishes masked field/caps in this same encoder, then immutable
       *  snapshots capture joint-approved outputs + 32B status before submit. */
      stageFloorFilmCoarseCap(positions,count,vessel,{indices,status,revision:filmRevision,maskCount,sceneId,pose}={}) {
        if(dead)throw Error('sparse surface disposed');
        if(!filmStage)throw Error('floor film coarse/cap staging is not enabled');
        if(!indices||!status)throw RangeError('floor film coarse/cap mapping or film inputs absent');
        const lock=filmPublication?acquireProducerLock('stage'):null;
        const uniforms=[];let submitted=false,scopeOpen=false;
        const stagedSnapshots=[];
        try {
          device.pushErrorScope('validation');scopeOpen=true;
          const encoder=device.createCommandEncoder({label:'sparse liquid floor-film coarse/cap staging'});
          const plan=topology.encode(encoder,{positions,count});uniforms.push(...plan.uniforms);
          const classified=isolation.encode(encoder,{positions,count,plan:plan.plan,planStatus:plan.status,
            planParameters:topology.parameters});uniforms.push(...classified.uniforms);
          const tagged=filmStage.encodeMaskTags(encoder,{
            particles:positions,components:isolation.publication,isolationStatus:isolation.status,
            filmIndices:indices,filmStatus:status,count,revision:filmRevision,maskCount});
          uniforms.push(...tagged.uniforms);
          const publication=field.encode(encoder,{positions:tagged.positions,count,vessel,plan:plan.plan,planStatus:plan.status,
            planParameters:topology.parameters});uniforms.push(...publication.uniforms);
          const caps=filmStage.encodeCaps(encoder,{
            components:isolation.publication,isolationStatus:isolation.status,filmStatus:status,
            count,revision:filmRevision});
          uniforms.push(...caps.uniforms);
          let snapshot=null;
          if(filmPublication){
            // Isolated joint owner: masked inputs + dedicated post-mask admission status
            // (not isolation.status[3]); ordinary joint buffers untouched.
            const admitted=filmJoint.encode(encoder,{
              field:field.field,components:caps.candidate,
              fieldStatus:field.status,componentStatus:caps.admissionStatus,
              count,revision:filmRevision,
            });
            uniforms.push(...admitted.uniforms);
            const usage=options.bufferUsage??globalThis.GPUBufferUsage??{STORAGE:128,COPY_SRC:4,COPY_DST:8};
            const snapFlags=(usage.STORAGE|usage.COPY_SRC|usage.COPY_DST)>>>0;
            const allocSnap=(size,label)=>{
              const buffer=device.createBuffer({size,usage:snapFlags,label});
              snapshotBuffers.add(buffer);
              stagedSnapshots.push(buffer);
              return buffer;
            };
            const snapField=allocSnap(filmJoint.byteLength,'floor-film-stage-joint-field-snap');
            const snapCaps=allocSnap(filmJoint.components.size,'floor-film-stage-joint-caps-snap');
            const snapRenderStatus=allocSnap(FLOOR_FILM_RENDER_STATUS_BYTES,'floor-film-stage-joint-status-snap');
            const snapFieldStatus=allocSnap(FLOOR_FILM_STATUS_BYTES,'floor-film-stage-field-status-snap');
            const snapCapAdmissionStatus=allocSnap(FLOOR_FILM_STATUS_BYTES,'floor-film-stage-cap-admission-status-snap');
            const snapIsolationStatus=allocSnap(FLOOR_FILM_STATUS_BYTES,'floor-film-stage-isolation-status-snap');
            const snapFilmStatus=allocSnap(FLOOR_FILM_STATUS_BYTES,'floor-film-stage-film-status-snap');
            encoder.copyBufferToBuffer(filmJoint.field,0,snapField,0,filmJoint.byteLength);
            encoder.copyBufferToBuffer(filmJoint.components,0,snapCaps,0,filmJoint.components.size);
            encoder.copyBufferToBuffer(filmJoint.status,0,snapRenderStatus,0,FLOOR_FILM_RENDER_STATUS_BYTES);
            encoder.copyBufferToBuffer(field.status,0,snapFieldStatus,0,FLOOR_FILM_STATUS_BYTES);
            encoder.copyBufferToBuffer(caps.admissionStatus,0,snapCapAdmissionStatus,0,FLOOR_FILM_STATUS_BYTES);
            encoder.copyBufferToBuffer(isolation.status,0,snapIsolationStatus,0,FLOOR_FILM_STATUS_BYTES);
            encoder.copyBufferToBuffer(status,0,snapFilmStatus,0,FLOOR_FILM_STATUS_BYTES);
            const receiptId=++snapshotSerial;
            snapshot=Object.freeze({
              owner:ownerToken,
              receiptId,
              field:snapField,
              caps:snapCaps,
              renderStatus:snapRenderStatus,
              fieldStatus:snapFieldStatus,
              capAdmissionStatus:snapCapAdmissionStatus,
              isolationStatus:snapIsolationStatus,
              filmStatus:snapFilmStatus,
              count,
              maskCount:maskCount??0,
              revision:filmRevision,
            });
          }
          device.queue.submit([encoder.finish()]);submitted=true;
          releaseProducerLock(lock);
          const retirement=retire(uniforms);
          scopeOpen=false;
          const validation=device.popErrorScope();
          const completion=Promise.all([retirement,validation]).then(([,error])=>{
            if(error)throw Error(`sparse floor-film staging submission: ${error.message}`);
          });
          completion.catch(()=>{});
          const receipt={
            staged:true,committed:false,
            revision:filmRevision,sceneId:sceneId??null,pose:pose??null,
            count,maskCount:maskCount??0,
            positions:tagged.positions,exclusionBits:tagged.exclusionBits,components:caps.candidate,
            admissionStatus:caps.admissionStatus,
            particleIndices:tagged.particleIndices,field:field.field,status:field.status,
            isolationStatus:isolation.status,filmStatus:status,completion,
          };
          if(snapshot){
            receipt[FLOOR_FILM_STAGE_SNAPSHOT]=snapshot;
            receipt.snapshotField=snapshot.field;
            receipt.snapshotCaps=snapshot.caps;
            receipt.snapshotRenderStatus=snapshot.renderStatus;
            receipt.snapshotFieldStatus=snapshot.fieldStatus;
            receipt.snapshotCapAdmissionStatus=snapshot.capAdmissionStatus;
            receipt.snapshotIsolationStatus=snapshot.isolationStatus;
            receipt.snapshotFilmStatus=snapshot.filmStatus;
            receipt.receiptId=snapshot.receiptId;
          }
          return Object.freeze(receipt);
        }catch(error){
          releaseProducerLock(lock);
          for(const buffer of stagedSnapshots)destroySnapshot(buffer);
          if(submitted)uniforms.forEach(b=>retained.add(b));else uniforms.forEach(b=>b.destroy());
          if(scopeOpen){
            try{Promise.resolve(device.popErrorScope()).catch(()=>{});}catch{}
          }
          throw error;
        }
      },
      /**
       * QA atomic handoff: accepts only privately branded same-owner snapshots
       * that include the exact same-revision filmJoint frame (approved field/caps
       * + authentic 32B status). No caller identity or renderStatus override.
       * Default reconstruct / ordinary joint path remains untouched.
       */
      async handoffFloorFilmPublication(staged,input={}){
        if(dead)throw Error('sparse surface disposed');
        if(!filmPublisher)throw Error('floor film publication is not enabled');
        if(!staged?.staged||staged.committed){
          return Object.freeze({ok:false,reason:'uncommitted-stage-required'});
        }
        const overrideKeys=['revision','sceneId','pose','indices','field','caps','fieldStatus',
          'capStatus','capAdmissionStatus','isolationStatus','filmStatus','statusIdentity','renderStatus'];
        if(overrideKeys.some(key=>Object.hasOwn(input,key))){
          return Object.freeze({ok:false,reason:'caller-identity-override'});
        }
        const snap=staged[FLOOR_FILM_STAGE_SNAPSHOT];
        if(!snap||snap.owner!==ownerToken){
          return Object.freeze({ok:false,reason:'foreign-or-unbranded-snapshot'});
        }
        if(!snap.renderStatus||snap.renderStatus.size<FLOOR_FILM_RENDER_STATUS_BYTES){
          return Object.freeze({ok:false,reason:'missing-joint-render-status'});
        }
        if(!snap.capAdmissionStatus||snap.capAdmissionStatus.size<FLOOR_FILM_STATUS_BYTES){
          return Object.freeze({ok:false,reason:'missing-cap-admission-status'});
        }
        if(consumedReceipts.has(snap.receiptId)){
          return Object.freeze({ok:false,reason:'replayed-receipt'});
        }
        if(snap.revision!==staged.revision||snap.count!==staged.count||snap.maskCount!==staged.maskCount){
          return Object.freeze({ok:false,reason:'stale-snapshot-receipt'});
        }
        if(staged.sceneId==null||staged.pose==null){
          return Object.freeze({ok:false,reason:'missing-identity'});
        }
        const lock=acquireProducerLock('handoff');
        let marked=false;
        const retireSnap=()=>{
          destroySnapshot(snap.field);
          destroySnapshot(snap.caps);
          destroySnapshot(snap.renderStatus);
          destroySnapshot(snap.fieldStatus);
          destroySnapshot(snap.capAdmissionStatus);
          destroySnapshot(snap.isolationStatus);
          destroySnapshot(snap.filmStatus);
        };
        try{
          if(staged.completion)await staged.completion;
          if(dead)return Object.freeze({ok:false,reason:'publication-disposed'});
          if(consumedReceipts.has(snap.receiptId)){
            return Object.freeze({ok:false,reason:'replayed-receipt'});
          }
          consumedReceipts.add(snap.receiptId);
          marked=true;
          // Exact joint frame only: approved outputs + GPU-copied 32B status from filmJoint.
          // Producer cap status is the dedicated post-mask admission ledger.
          const prepared=await filmPublisher.prepare({
            revision:staged.revision,
            sceneId:staged.sceneId,
            pose:staged.pose,
            indices:staged.particleIndices,
            field:snap.field,
            caps:snap.caps,
            fieldStatus:snap.fieldStatus,
            capStatus:snap.capAdmissionStatus,
            filmStatus:snap.filmStatus,
            renderStatus:snap.renderStatus,
            statusIdentity:Object.freeze({
              count:snap.count,revision:snap.revision,maskCount:snap.maskCount,
            }),
            publication:input.publication,
            filmPacket:input.filmPacket,
            cpuEligible:input.cpuEligible,
          });
          retireSnap();
          return prepared;
        }catch(error){
          if(marked)retireSnap();
          throw error;
        }finally{
          releaseProducerLock(lock);
        }
      },
      dispose() {
        dead=true;
        producerLock=null;
        consumedReceipts.clear();
        if(!disposal){
          const attempt=fence().then(async()=>{
            const publisher=filmPublisher;filmPublisher=null;
            if(publisher)await publisher.dispose();
            destroy();
          }).catch(error=>{if(disposal===attempt)disposal=null;throw error;});
          disposal=attempt;
        }
        return disposal;
      },
    });
  }catch(error){
    const publisher=filmPublisher;filmPublisher=null;
    if(publisher){try{void publisher.dispose();}catch{/* init rollback */}}
    destroy();throw error;
  }
}
