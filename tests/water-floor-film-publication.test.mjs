import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { basename, isAbsolute } from 'node:path';
import {
  assertFloorFilmOpticSnapshot,
  createFloorFilmPublicationGpu,
  proveFloorFilmPublicationIdentity,
  packFloorFilmThicknessPacket,
  floorFilmSceneToken,
  FLOOR_FILM_PACKET_BYTES,
  FLOOR_FILM_RENDER_STATUS_BYTES,
  FLOOR_FILM_STATUS_BYTES,
} from '../rhi/liquid-floor-film-publication-gpu.mjs';
import { createLiquidSparseSurfaceGpu } from '../rhi/liquid-sparse-surface-gpu.mjs';
import { createLiquidGeometricSpec } from '../engine/water/geometric-field.mjs';
import { publishFloorFilmVolume, FLOOR_FILM_OWNER } from '../engine/water/floor-film-volume.mjs';
import {
  FLOOR_FILM_PROBE_PARTIAL_INDEX,
  FLOOR_FILM_PROBE_PARTICLES,
  buildFloorFilmProbeCases,
  packFilmStatusIdentity,
  parseFloorFilmProbeArgs,
} from '../tools/glass-floor-film-gpu-probe.mjs';

const f32=Math.fround;
const pose=Object.freeze({x:0,y:0,z:0,qx:0,qy:0,qz:0,qw:1});
const USAGE={STORAGE:128,UNIFORM:64,COPY_SRC:4,COPY_DST:8,MAP_READ:1};

function simulateJointPublish(group,failJoint){
  const e=group?.entries;
  if(!e)return;
  const uniform=e[0]?.resource?.buffer;
  const srcField=e[1]?.resource?.buffer;
  const srcComp=e[2]?.resource?.buffer;
  const fieldStatus=e[3]?.resource?.buffer;
  const compStatus=e[4]?.resource?.buffer;
  const dstField=e[5]?.resource?.buffer;
  const dstComp=e[6]?.resource?.buffer;
  const status=e[7]?.resource?.buffer;
  if(!uniform||!srcField||!srcComp||!dstField||!dstComp||!status)return;
  const fs=new Uint32Array(fieldStatus.data);
  const cs=new Uint32Array(compStatus.data);
  const s=new Uint32Array(status.data);
  const u=new Uint32Array(uniform.data);
  const header=new Uint32Array(srcComp.data,0,4);
  const count=u[1]>>>0;
  // Mirror liquid-joint-publication.wgsl: jcs[1]==n && jcs[3]==header.z.
  const statusMatch=cs[1]===count&&cs[3]===header[2];
  if(failJoint||fs[0]!==0||cs[0]!==0||!statusMatch){
    s[4]=1;s[7]=0;
    return;
  }
  new Uint8Array(dstField.data).set(
    new Uint8Array(srcField.data,0,Math.min(dstField.size,srcField.size)),
  );
  new Uint8Array(dstComp.data).set(
    new Uint8Array(srcComp.data,0,Math.min(dstComp.size,srcComp.size)),
  );
  s[0]=fs[0]>>>0;s[1]=fs[1]>>>0;s[2]=fs[2]>>>0;s[3]=fs[3]>>>0;
  s[4]=0;s[5]=u[8]>>>0;s[6]=header[2]>>>0;s[7]=1;
}

function mockGpu(options={}){
  const buffers=[],submissions=[],copies=[];
  let fenceImpl=options.onSubmittedWorkDone??(async()=>{});
  const state={failJoint:options.failJoint===true};
  const device={
    pushErrorScope(){},async popErrorScope(){return null;},
    createBuffer(d){
      const data=new ArrayBuffer(d.size);
      const words=new Uint32Array(data);
      const b={
        ...d,data,words,destroyed:false,mapped:false,
        getMappedRange(offset=0,_size=undefined){
          // Return the live ArrayBuffer so mappedAtCreation uniform writes persist.
          if(offset!==0)throw RangeError('mock mapped range offset unsupported');
          return data;
        },
        unmap(){this.mapped=false;},
        destroy(){this.destroyed=true;},
        async mapAsync(){this.mapped=true;},
      };
      buffers.push(b);return b;
    },
    createBindGroupLayout:d=>d,createPipelineLayout:d=>d,createShaderModule:d=>d,
    createBindGroup:d=>d,async createComputePipelineAsync(d){return {entryPoint:d.compute.entryPoint};},
    createCommandEncoder(){
      const ops=[];
      return {
        copyBufferToBuffer(src,srcOffset,dst,dstOffset,size){
          copies.push({src,dst,size});
          const from=new Uint8Array(src.data,srcOffset,size);
          new Uint8Array(dst.data,dstOffset,size).set(from);
          ops.push({copy:true});
        },
        clearBuffer(){},
        beginComputePass(d){
          const p={label:d?.label,pipeline:null,group:null};ops.push(p);
          return {
            setPipeline(pipeline){p.pipeline=pipeline;},
            setBindGroup(_i,group){p.group=group;},
            dispatchWorkgroups(){},
            end(){
              const entry=p.pipeline?.entryPoint;
              if(entry==='finalizeComponentCapsWithFilm'&&typeof state.simulateFilmFinalize==='function'){
                state.simulateFilmFinalize(p.group);
              }
              if(p.label==='joint liquid publication')simulateJointPublish(p.group,state.failJoint);
            },
          };
        },
        finish:()=>ops,
      };
    },
    queue:{
      submit(commands){submissions.push(commands[0]);},
      writeBuffer(buffer,offset,data){
        const bytes=data instanceof ArrayBuffer?new Uint8Array(data)
          :new Uint8Array(data.buffer,data.byteOffset??0,data.byteLength);
        new Uint8Array(buffer.data,offset,bytes.byteLength).set(bytes);
      },
      async onSubmittedWorkDone(){return fenceImpl();},
      setFence(impl){fenceImpl=impl;},
      setFailJoint(value){state.failJoint=!!value;},
    },
  };
  return {device,buffers,submissions,copies,state};
}

function storage(mock,size,statusWord=0){
  const buffer=mock.device.createBuffer({size,usage:USAGE.STORAGE|USAGE.COPY_SRC|USAGE.COPY_DST});
  if(statusWord)new Uint32Array(buffer.data)[0]=statusWord>>>0;
  return buffer;
}

function seedFilmStatus(buffer,{count,revision,maskCount}){
  const words=new Uint32Array(buffer.data);
  words[0]=0;
  words[1]=count>>>0;
  words[2]=revision>>>0;
  words[3]=maskCount>>>0;
  return buffer;
}

function seedJointRenderStatus(buffer,{revision,count=1}){
  const words=new Uint32Array(buffer.data);
  words[0]=0;words[5]=revision>>>0;words[6]=count>>>0;words[7]=1;
  return buffer;
}

function thicknessPublication(){
  const cellSizeM=f32(0.008);
  const result=publishFloorFilmVolume({
    cellSizeM,maxCells:16,floorY:0,
    samples:[{id:'c0',x:f32(0.001),z:f32(0.001),volumeM3:2e-9,owner:FLOOR_FILM_OWNER.COARSE}],
  });
  assert.equal(result.ok,true);
  return result.publication;
}

function identity(mock,overrides={}){
  const revision=overrides.revision??1;
  const count=overrides.count??3;
  const maskCount=overrides.maskCount??0;
  return {
    revision,
    sceneId:overrides.sceneId??'lab-glass',
    pose:overrides.pose??pose,
    indices:overrides.indices??storage(mock,64),
    statusIdentity:overrides.statusIdentity??{count,revision,maskCount},
  };
}

function statusTriple(mock,id){
  return {
    fieldStatus:storage(mock,FLOOR_FILM_STATUS_BYTES,0),
    capStatus:storage(mock,FLOOR_FILM_STATUS_BYTES,0),
    filmStatus:seedFilmStatus(storage(mock,FLOOR_FILM_STATUS_BYTES,0),id.statusIdentity),
  };
}

async function sparsePublicationOwner(mock){
  const geometry=createLiquidGeometricSpec({influenceM:.016,particleVolumeM3:.008**3});
  return createLiquidSparseSurfaceGpu(mock.device,{
    topology:'// topo',geometric:'// geo',isolation:'// iso',joint:'// joint',
    tags:'// tags with validateComponentTagsWithFilm',caps:'// caps with prepareComponentCapsWithFilm',
    filmMask:'// mask',
  },{
    pitch:.008,tileCells:8,tileCapacity:128,nodeCapacity:65536,referenceCapacity:8192,
    geometry,isolatedComponents:true,excludeIsolatedComponents:true,analyticCaps:true,floorY:0,
    stageFloorFilmExclusions:true,floorFilmPublication:true,bufferUsage:USAGE,
  });
}

test('identity proof rejects missing revision/scene/pose/indices/status lanes and exposes no commit',()=>{
  assert.equal(proveFloorFilmPublicationIdentity(null).reason,'missing-identity');
  assert.equal(proveFloorFilmPublicationIdentity({}).reason,'invalid-revision');
  assert.equal(proveFloorFilmPublicationIdentity({revision:1}).reason,'invalid-scene');
  assert.equal(proveFloorFilmPublicationIdentity({revision:1,sceneId:'lab'}).reason,'invalid-pose');
  assert.equal(proveFloorFilmPublicationIdentity({
    revision:1,sceneId:'lab',pose,indices:null,
  }).reason,'missing-indices');
  const mock=mockGpu();
  assert.equal(proveFloorFilmPublicationIdentity({
    revision:1,sceneId:'lab',pose,indices:storage(mock,64),
  }).reason,'missing-status-identity');
  assert.equal(typeof proveFloorFilmPublicationIdentity({
    revision:1,sceneId:'lab',pose,indices:null,
  }).commit,'undefined');
});

test('thickness packet packs authorized cells with coherent identity tokens',()=>{
  const publication=thicknessPublication();
  const packet=packFloorFilmThicknessPacket(publication,{revision:3,sceneId:'lab-glass',pose});
  assert.equal(packet.byteLength,FLOOR_FILM_PACKET_BYTES);
  assert.equal(packet[0],1);
  assert.equal(packet[1],3);
  assert.equal(packet[2],floorFilmSceneToken('lab-glass'));
  assert.equal(packet[3],1);
  assert.throws(()=>packFloorFilmThicknessPacket(publication,{revision:0,sceneId:'lab-glass',pose}),/revision/);
});

test('accept promotes immutable field/cap/film triple only after fenced zero statuses',async()=>{
  const mock=mockGpu();
  const fieldBytes=64,capBytes=64;
  const owner=await createFloorFilmPublicationGpu(mock.device,{fieldBytes,capBytes,bufferUsage:USAGE});
  const id=identity(mock);
  const field=storage(mock,fieldBytes);field.words[0]=11;
  const caps=storage(mock,capBytes);caps.words[0]=22;
  const statuses=statusTriple(mock,id);
  const publication=thicknessPublication();
  const tx=await owner.prepare({
    ...id,field,caps,...statuses,publication,
  });
  assert.equal(tx.ok,true);
  assert.equal(typeof tx.commit,'function');
  assert.equal(owner.accepted,null);
  assert.equal(owner.pending,true);
  const promoted=tx.commit();
  assert.equal(owner.pending,false);
  assert.equal(promoted.field,tx.field);
  assert.equal(promoted.caps,tx.caps);
  assert.equal(promoted.film,tx.film);
  assert.equal(promoted.revision,1);
  assert.equal(owner.accepted.field,promoted.field);
  assert.notEqual(owner.accepted.field,field);
  assert.equal(new Uint32Array(owner.accepted.field.data)[0],11);
  assert.equal(new Uint32Array(owner.accepted.caps.data)[0],22);
  await owner.dispose();
});

test('reject leaves prior accepted untouched when any producer status fails',async()=>{
  const mock=mockGpu();
  const owner=await createFloorFilmPublicationGpu(mock.device,{fieldBytes:64,capBytes:64,bufferUsage:USAGE});
  const id=identity(mock,{revision:1});
  const publication=thicknessPublication();
  const first=await owner.prepare({
    ...id,
    field:storage(mock,64),caps:storage(mock,64),
    ...statusTriple(mock,id),
    publication,
  });
  const accepted=first.commit();
  const id2=identity(mock,{revision:2});
  const failed=await owner.prepare({
    ...id2,
    field:storage(mock,64),caps:storage(mock,64),
    fieldStatus:storage(mock,16,0),
    capStatus:storage(mock,16,7),
    filmStatus:seedFilmStatus(storage(mock,16,0),id2.statusIdentity),
    publication:thicknessPublication(),
  });
  assert.equal(failed.ok,false);
  assert.equal(failed.reason,'producer-failed');
  assert.equal(typeof failed.commit,'undefined');
  assert.equal(owner.accepted.field,accepted.field);
  assert.equal(owner.accepted.revision,1);
  assert.deepEqual([...failed.statuses],[0,7,0]);
  await owner.dispose();
});

test('film status identity lane mismatch rejects without commit',async()=>{
  const mock=mockGpu();
  const owner=await createFloorFilmPublicationGpu(mock.device,{fieldBytes:32,capBytes:32,bufferUsage:USAGE});
  const id=identity(mock,{revision:4,count:3,maskCount:1});
  const filmStatus=seedFilmStatus(storage(mock,16,0),{count:3,revision:9,maskCount:1});
  const rejected=await owner.prepare({
    ...id,
    field:storage(mock,32),caps:storage(mock,32),
    fieldStatus:storage(mock,16,0),capStatus:storage(mock,16,0),filmStatus,
    publication:thicknessPublication(),
  });
  assert.equal(rejected.reason,'status-identity-mismatch');
  assert.equal(Object.hasOwn(rejected,'commit'),false);
  await owner.dispose();
});

test('overlap rejects a second lease while pending; stale revision cannot demote',async()=>{
  const mock=mockGpu();
  const owner=await createFloorFilmPublicationGpu(mock.device,{fieldBytes:32,capBytes:32,bufferUsage:USAGE});
  const publication=thicknessPublication();
  const makers=(rev)=>({
    field:storage(mock,32),caps:storage(mock,32),
    ...statusTriple(mock,identity(mock,{revision:rev})),
    publication,
  });
  const first=await owner.prepare({...identity(mock,{revision:2}),...makers(2)});
  assert.equal(first.ok,true);
  const overlap=await owner.prepare({...identity(mock,{revision:3}),...makers(3)});
  assert.equal(overlap.reason,'pending-transaction');
  assert.equal(typeof overlap.commit,'undefined');
  first.commit();
  const stale=await owner.prepare({...identity(mock,{revision:1}),...makers(1)});
  assert.equal(stale.reason,'stale-revision');
  assert.equal(owner.accepted.revision,2);
  await owner.dispose();
});

test('aliased producers and CPU eligibility pretenses are rejected',async()=>{
  const mock=mockGpu();
  const owner=await createFloorFilmPublicationGpu(mock.device,{fieldBytes:32,capBytes:32,bufferUsage:USAGE});
  const id=identity(mock);
  const shared=storage(mock,32);
  const publication=thicknessPublication();
  const aliased=await owner.prepare({
    ...id,field:shared,caps:shared,
    ...statusTriple(mock,id),
    publication,
  });
  assert.equal(aliased.reason,'aliased-producer-handles');
  const cpu=await owner.prepare({
    ...identity(mock),
    field:storage(mock,32),caps:storage(mock,32),
    ...statusTriple(mock,identity(mock)),
    publication,cpuEligible:true,
  });
  assert.equal(cpu.reason,'cpu-eligibility-forbidden');
  await owner.dispose();
});

test('missing identity reports without commit API; disposal clears lease and accepted',async()=>{
  const mock=mockGpu();
  const owner=await createFloorFilmPublicationGpu(mock.device,{fieldBytes:32,capBytes:32,bufferUsage:USAGE});
  const missing=await owner.prepare({
    revision:1,sceneId:'lab-glass',pose,
    field:storage(mock,32),caps:storage(mock,32),
    fieldStatus:storage(mock,16,0),capStatus:storage(mock,16,0),filmStatus:storage(mock,16,0),
    publication:thicknessPublication(),
  });
  assert.equal(missing.reason,'missing-indices');
  assert.equal(Object.hasOwn(missing,'commit'),false);
  const id=identity(mock);
  const ok=await owner.prepare({
    ...id,
    field:storage(mock,32),caps:storage(mock,32),
    ...statusTriple(mock,id),
    publication:thicknessPublication(),
  });
  ok.commit();
  await owner.dispose();
  assert.throws(()=>owner.accepted,/disposed/);
  assert.throws(()=>ok.commit(),/disposed|closed/);
});

test('sparse opt-in handoff does not alter default reconstruct joint path',async()=>{
  const mock=mockGpu();
  const geometry=createLiquidGeometricSpec({influenceM:.016,particleVolumeM3:.008**3});
  const sparseOptions={
    pitch:.008,tileCells:8,tileCapacity:128,nodeCapacity:65536,referenceCapacity:8192,
    geometry,isolatedComponents:true,excludeIsolatedComponents:true,analyticCaps:true,floorY:0,
    stageFloorFilmExclusions:true,floorFilmPublication:true,bufferUsage:USAGE,
  };
  await assert.rejects(createLiquidSparseSurfaceGpu(mock.device,{
    topology:'//t',geometric:'//g',isolation:'//i',joint:'//j',tags:'//tags',caps:'//caps',filmMask:'//mask',
  },{...sparseOptions,stageFloorFilmExclusions:false}),/publication requires/);
  const owner=await createLiquidSparseSurfaceGpu(mock.device,{
    topology:'// topo',geometric:'// geo',isolation:'// iso',joint:'// joint',
    tags:'// tags with validateComponentTagsWithFilm',caps:'// caps with prepareComponentCapsWithFilm',
    filmMask:'// mask',
  },sparseOptions);
  assert.ok(owner.floorFilmPublication);
  const positions=storage(mock,48),vessel=storage(mock,48);
  const filmIndices=storage(mock,16);
  const filmStatus=seedFilmStatus(storage(mock,16,0),{count:3,revision:5,maskCount:0});
  const staged=owner.stageFloorFilmCoarseCap(positions,3,vessel,{
    indices:filmIndices,status:filmStatus,revision:5,maskCount:0,sceneId:'lab-glass',pose,
  });
  assert.equal(staged.committed,false);
  assert.equal(staged.revision,5);
  assert.ok(staged.snapshotField);
  assert.notEqual(staged.snapshotField,staged.field);
  assert.ok(staged.snapshotRenderStatus);
  assert.equal(staged.snapshotRenderStatus.size,FLOOR_FILM_RENDER_STATUS_BYTES);
  assert.notEqual(staged.snapshotField,owner.field);
  assert.notEqual(staged.snapshotRenderStatus,owner.status);
  const handoff=await owner.handoffFloorFilmPublication(staged,{
    publication:thicknessPublication(),
  });
  assert.equal(handoff.ok,true);
  const accepted=handoff.commit();
  assert.equal(owner.floorFilmPublication.accepted.revision,5);
  assert.ok(accepted.renderStatus);
  assert.equal(new Uint32Array(accepted.renderStatus.data)[5],5);
  assert.equal(new Uint32Array(accepted.renderStatus.data)[7],1);
  // Default reconstruct still joint-commits ordinary buffers and never touches film publication.
  mock.submissions.length=0;
  const committed=owner.reconstruct(positions,3,vessel);await committed.completion;
  assert.equal(committed.revision,1);
  assert.equal(owner.floorFilmPublication.accepted.revision,5);
  assert.notEqual(committed.field,accepted.field);
  assert.notEqual(committed.status,accepted.renderStatus);
  await owner.dispose();
});

test('stage A/B snapshots stay distinct after live producer overwrite; replay and override reject',async()=>{
  const mock=mockGpu();
  const owner=await sparsePublicationOwner(mock);
  const positions=storage(mock,48),vessel=storage(mock,48);
  const filmIndices=storage(mock,16);
  // Live geometric/cap producers remain distinct from filmJoint snapshot handles.
  const probe=owner.stageFloorFilmCoarseCap(positions,3,vessel,{
    indices:filmIndices,
    status:seedFilmStatus(storage(mock,16,0),{count:3,revision:1,maskCount:0}),
    revision:1,maskCount:0,sceneId:'lab-glass',pose,
  });
  const liveField=probe.field;
  const liveCaps=owner.stagedFilm.candidate;
  assert.notEqual(probe.snapshotField,liveField);
  assert.notEqual(probe.snapshotField,owner.field);
  assert.notEqual(probe.snapshotRenderStatus,owner.status);

  const statusA=seedFilmStatus(storage(mock,16,0),{count:3,revision:7,maskCount:0});
  liveField.words[0]=111;
  liveCaps.words[0]=211;
  const stageA=owner.stageFloorFilmCoarseCap(positions,3,vessel,{
    indices:filmIndices,status:statusA,revision:7,maskCount:0,sceneId:'lab-glass',pose,
  });

  // Overwrite reusable live producers after A snapshot is queued.
  liveField.words[0]=999;
  liveCaps.words[0]=998;
  new Uint32Array(statusA.data)[2]=0;

  const statusB=seedFilmStatus(storage(mock,16,0),{count:3,revision:8,maskCount:1});
  liveField.words[0]=222;
  liveCaps.words[0]=322;
  const stageB=owner.stageFloorFilmCoarseCap(positions,3,vessel,{
    indices:filmIndices,status:statusB,revision:8,maskCount:1,sceneId:'lab-glass',pose,
  });

  assert.notEqual(stageA.snapshotField,stageB.snapshotField);
  assert.notEqual(stageA.snapshotFilmStatus,stageB.snapshotFilmStatus);
  assert.equal(new Uint32Array(stageA.snapshotField.data)[0],111);
  assert.equal(new Uint32Array(stageA.snapshotCaps.data)[0],211);
  assert.equal(new Uint32Array(stageB.snapshotField.data)[0],222);
  assert.equal(new Uint32Array(stageB.snapshotCaps.data)[0],322);
  assert.equal(new Uint32Array(stageA.snapshotFilmStatus.data)[2],7);
  assert.equal(new Uint32Array(stageB.snapshotFilmStatus.data)[2],8);

  const override=await owner.handoffFloorFilmPublication(stageA,{revision:99,publication:thicknessPublication()});
  assert.equal(override.reason,'caller-identity-override');
  const forgedStatus=await owner.handoffFloorFilmPublication(stageA,{
    publication:thicknessPublication(),
    renderStatus:seedJointRenderStatus(storage(mock,FLOOR_FILM_RENDER_STATUS_BYTES),{revision:7}),
  });
  assert.equal(forgedStatus.reason,'caller-identity-override');

  const handoffA=await owner.handoffFloorFilmPublication(stageA,{publication:thicknessPublication()});
  assert.equal(handoffA.ok,true);
  handoffA.commit();
  assert.equal(new Uint32Array(owner.floorFilmPublication.accepted.field.data)[0],111);
  assert.equal(owner.floorFilmPublication.accepted.revision,7);
  assert.equal(new Uint32Array(owner.floorFilmPublication.accepted.renderStatus.data)[5],7);
  assert.equal(new Uint32Array(owner.floorFilmPublication.accepted.renderStatus.data)[7],1);

  const replay=await owner.handoffFloorFilmPublication(stageA,{publication:thicknessPublication()});
  assert.equal(replay.reason,'replayed-receipt');

  const handoffB=await owner.handoffFloorFilmPublication(stageB,{publication:thicknessPublication()});
  assert.equal(handoffB.ok,true);
  handoffB.commit();
  assert.equal(new Uint32Array(owner.floorFilmPublication.accepted.field.data)[0],222);
  assert.equal(owner.floorFilmPublication.accepted.revision,8);

  const foreign=await owner.handoffFloorFilmPublication({
    staged:true,committed:false,revision:8,sceneId:'lab-glass',pose,count:3,maskCount:1,
    particleIndices:filmIndices,completion:Promise.resolve(),
  },{publication:thicknessPublication()});
  assert.equal(foreign.reason,'foreign-or-unbranded-snapshot');

  await owner.dispose();
});

test('handoff surfaces fence failure; dispose rejects further handoff',async()=>{
  const mock=mockGpu();
  const owner=await sparsePublicationOwner(mock);
  const positions=storage(mock,48),vessel=storage(mock,48);
  const filmIndices=storage(mock,16);
  const filmStatus=seedFilmStatus(storage(mock,16,0),{count:3,revision:3,maskCount:0});
  const staged=owner.stageFloorFilmCoarseCap(positions,3,vessel,{
    indices:filmIndices,status:filmStatus,revision:3,maskCount:0,sceneId:'lab-glass',pose,
  });
  mock.device.queue.setFence(async()=>{throw Error('fence-boom');});
  await assert.rejects(
    owner.handoffFloorFilmPublication(staged,{publication:thicknessPublication()}),
    /fence-boom/,
  );
  mock.device.queue.setFence(async()=>{});
  const replay=await owner.handoffFloorFilmPublication(staged,{publication:thicknessPublication()});
  assert.equal(replay.reason,'replayed-receipt');
  await owner.dispose();
  await assert.rejects(
    owner.handoffFloorFilmPublication(staged,{publication:thicknessPublication()}),
    /disposed/,
  );
});

test('isolated filmJoint failure retains prior accepted triple; stale demotion rejected',async()=>{
  const mock=mockGpu();
  const owner=await sparsePublicationOwner(mock);
  const positions=storage(mock,48),vessel=storage(mock,48);
  const filmIndices=storage(mock,16);
  const firstStage=owner.stageFloorFilmCoarseCap(positions,3,vessel,{
    indices:filmIndices,
    status:seedFilmStatus(storage(mock,16,0),{count:3,revision:4,maskCount:0}),
    revision:4,maskCount:0,sceneId:'lab-glass',pose,
  });
  const first=await owner.handoffFloorFilmPublication(firstStage,{publication:thicknessPublication()});
  assert.equal(first.ok,true);
  const kept=first.commit();
  assert.equal(kept.revision,4);
  assert.equal(new Uint32Array(kept.renderStatus.data)[7],1);

  mock.device.queue.setFailJoint(true);
  const failStage=owner.stageFloorFilmCoarseCap(positions,3,vessel,{
    indices:filmIndices,
    status:seedFilmStatus(storage(mock,16,0),{count:3,revision:5,maskCount:0}),
    revision:5,maskCount:0,sceneId:'lab-glass',pose,
  });
  assert.equal(new Uint32Array(failStage.snapshotRenderStatus.data)[7],0);
  const failed=await owner.handoffFloorFilmPublication(failStage,{publication:thicknessPublication()});
  assert.equal(failed.ok,false);
  assert.equal(failed.reason,'render-status-mismatch');
  assert.equal(typeof failed.commit,'undefined');
  assert.equal(owner.floorFilmPublication.accepted.field,kept.field);
  assert.equal(owner.floorFilmPublication.accepted.revision,4);
  assert.equal(owner.floorFilmPublication.accepted.renderStatus,kept.renderStatus);

  mock.device.queue.setFailJoint(false);
  const staleStage=owner.stageFloorFilmCoarseCap(positions,3,vessel,{
    indices:filmIndices,
    status:seedFilmStatus(storage(mock,16,0),{count:3,revision:2,maskCount:0}),
    revision:2,maskCount:0,sceneId:'lab-glass',pose,
  });
  const stale=await owner.handoffFloorFilmPublication(staleStage,{publication:thicknessPublication()});
  assert.equal(stale.reason,'stale-revision');
  assert.equal(owner.floorFilmPublication.accepted.revision,4);
  await owner.dispose();
});

test('accepted optic snapshot is privately branded; render status optional and never CPU-forged',async()=>{
  const mock=mockGpu();
  const owner=await createFloorFilmPublicationGpu(mock.device,{fieldBytes:64,capBytes:64,bufferUsage:USAGE});
  const id=identity(mock,{revision:5});
  const bare=await owner.prepare({
    ...id,field:storage(mock,64),caps:storage(mock,64),...statusTriple(mock,id),
    publication:thicknessPublication(),
  });
  assert.equal(bare.ok,true);
  const bareSnap=bare.commit();
  assert.equal(bareSnap.renderStatus,null);
  assert.throws(()=>assertFloorFilmOpticSnapshot(bareSnap,{
    field:bareSnap.field,components:bareSnap.caps,status:storage(mock,FLOOR_FILM_RENDER_STATUS_BYTES),
  }),/joint render status|optics disabled/);
  assert.throws(()=>assertFloorFilmOpticSnapshot({...bareSnap},{
    field:bareSnap.field,components:bareSnap.caps,status:null,
  }),/foreign, copied, stale, or revoked|privately branded/);

  const id2=identity(mock,{revision:6});
  const render=seedJointRenderStatus(storage(mock,FLOOR_FILM_RENDER_STATUS_BYTES),{revision:6});
  const withStatus=await owner.prepare({
    ...id2,field:storage(mock,64),caps:storage(mock,64),...statusTriple(mock,id2),
    publication:thicknessPublication(),renderStatus:render,
  });
  assert.equal(withStatus.ok,true);
  const snap=withStatus.commit();
  assert.ok(snap.renderStatus);
  assert.notEqual(snap.renderStatus,render);
  assert.equal(new Uint32Array(snap.renderStatus.data)[5],6);
  assert.equal(new Uint32Array(snap.renderStatus.data)[7],1);
  assert.equal(assertFloorFilmOpticSnapshot(snap,{
    field:snap.field,components:snap.caps,status:snap.renderStatus,
  }),snap);
  assert.throws(()=>assertFloorFilmOpticSnapshot(snap,{
    field:snap.field,components:snap.caps,status:storage(mock,FLOOR_FILM_RENDER_STATUS_BYTES),
  }),/render status must be the bound/);
  assert.throws(()=>assertFloorFilmOpticSnapshot(bareSnap,{
    field:bareSnap.field,components:bareSnap.caps,status:snap.renderStatus,
  }),/stale, or revoked/);

  const badRev=seedJointRenderStatus(storage(mock,FLOOR_FILM_RENDER_STATUS_BYTES),{revision:99});
  const id3=identity(mock,{revision:7});
  const mismatch=await owner.prepare({
    ...id3,field:storage(mock,64),caps:storage(mock,64),...statusTriple(mock,id3),
    publication:thicknessPublication(),renderStatus:badRev,
  });
  assert.equal(mismatch.reason,'render-status-mismatch');
  assert.equal(owner.accepted.revision,6);

  await owner.dispose();
  assert.throws(()=>assertFloorFilmOpticSnapshot(snap,{
    field:snap.field,components:snap.caps,status:snap.renderStatus,
  }),/stale, or revoked/);
});

test('partial-film joint consumes dedicated admission status, not isolation.status[3]',async()=>{
  const mock=mockGpu();
  // Finalize writes eligible into admission[3] + header.z; isolation[3] stays larger.
  mock.state.simulateFilmFinalize=(group)=>{
    const buffers=group.entries.map(e=>e.resource.buffer);
    const isolation=buffers[2];
    const candidate=buffers[3];
    const admission=buffers[7];
    const iso=new Uint32Array(isolation.data);
    const adm=new Uint32Array(admission.data);
    const header=new Uint32Array(candidate.data,0,4);
    const isolated=3;
    const eligible=2; // mixed: one filmed away
    iso[0]=0;iso[1]=3;iso[3]=isolated;
    header[0]=2;header[1]=3;header[2]=eligible;header[3]=0;
    // Preserve seeded count/revision; only publish eligible.
    assert.equal(adm[1],3);
    assert.equal(adm[2],9);
    adm[3]=eligible;
  };
  const owner=await sparsePublicationOwner(mock);
  const positions=storage(mock,48),vessel=storage(mock,48);
  const filmIndices=storage(mock,16);
  const filmStatus=seedFilmStatus(storage(mock,16,0),{count:3,revision:9,maskCount:1});
  const staged=owner.stageFloorFilmCoarseCap(positions,3,vessel,{
    indices:filmIndices,status:filmStatus,revision:9,maskCount:1,sceneId:'lab-glass',pose,
  });
  // Joint bind group must use admission status, not live isolation.
  const jointPass=mock.submissions[0].find(p=>p.label==='joint liquid publication');
  assert.ok(jointPass);
  const jointBuffers=jointPass.group.entries.map(e=>e.resource.buffer);
  assert.equal(jointBuffers[4],owner.stagedFilm.admissionStatus);
  assert.notEqual(jointBuffers[4],staged.isolationStatus);
  assert.deepEqual([...new Uint32Array(owner.stagedFilm.admissionStatus.data)],[0,3,9,2]);
  assert.equal(new Uint32Array(staged.snapshotCapAdmissionStatus.data)[3],2);
  assert.equal(new Uint32Array(staged.snapshotRenderStatus.data)[7],1);
  // Control: feeding isolation[3]=3 with header.z=2 would fail the joint equality.
  const isoWords=new Uint32Array(4);isoWords.set([0,3,0,3]);
  const headerWords=new Uint32Array(4);headerWords.set([2,3,2,0]);
  assert.notEqual(isoWords[3],headerWords[2]);
  assert.equal(new Uint32Array(owner.stagedFilm.admissionStatus.data)[3],headerWords[2]);

  const handoff=await owner.handoffFloorFilmPublication(staged,{publication:thicknessPublication()});
  assert.equal(handoff.ok,true);
  assert.equal(new Uint32Array(handoff.commit().renderStatus.data)[7],1);
  await owner.dispose();
});

test('stale seeded admission identity fail-closes joint when finalize refuses to publish eligible',async()=>{
  const mock=mockGpu();
  mock.state.simulateFilmFinalize=(group)=>{
    const admission=group.entries[7].resource.buffer;
    const words=new Uint32Array(admission.data);
    // Stale late: revision lane no longer matches encode; fail closed, leave eligible 0.
    words[0]=1;
    words[3]=0;
  };
  const owner=await sparsePublicationOwner(mock);
  const positions=storage(mock,48),vessel=storage(mock,48);
  const staged=owner.stageFloorFilmCoarseCap(positions,3,vessel,{
    indices:storage(mock,16),
    status:seedFilmStatus(storage(mock,16,0),{count:3,revision:4,maskCount:0}),
    revision:4,maskCount:0,sceneId:'lab-glass',pose,
  });
  assert.equal(new Uint32Array(staged.snapshotCapAdmissionStatus.data)[0],1);
  assert.equal(new Uint32Array(staged.snapshotRenderStatus.data)[7],0);
  const failed=await owner.handoffFloorFilmPublication(staged,{publication:thicknessPublication()});
  // Dedicated admission fail bit surfaces as producer-failed before render-status.
  assert.equal(failed.reason,'producer-failed');
  await owner.dispose();
});

test('headless Dawn probe cases pin disjoint authorized transfer without forged joint success',()=>{
  assert.equal(FLOOR_FILM_PROBE_PARTICLES.length,3);
  assert.equal(FLOOR_FILM_PROBE_PARTIAL_INDEX,2);
  assert.equal(FLOOR_FILM_PROBE_PARTICLES[FLOOR_FILM_PROBE_PARTIAL_INDEX].id,'p2');
  const identity=packFilmStatusIdentity({count:3,revision:2,maskCount:1});
  assert.deepEqual([...identity],[0,3,2,1]);
  const cases=buildFloorFilmProbeCases();
  assert.equal(cases.noTransfer.maskCount,0);
  assert.equal(cases.noTransfer.transferIndices.length,0);
  assert.equal(cases.noTransfer.ledger.transferred.count,0);
  assert.equal(cases.noTransfer.publication.cellCount,0);
  assert.equal(cases.partialTransfer.maskCount,1);
  assert.deepEqual([...cases.partialTransfer.transferIndices],[FLOOR_FILM_PROBE_PARTIAL_INDEX]);
  assert.equal(cases.partialTransfer.ledger.transferred.count,1);
  assert.ok(cases.partialTransfer.publication.cellCount>=1);
  assert.notEqual(cases.noTransfer.revision,cases.partialTransfer.revision);
  const parsed=parseFloorFilmProbeArgs([]);
  assert.ok(isAbsolute(parsed.dawn));
  assert.equal(basename(parsed.dawn),'index.js');
  assert.ok(isAbsolute(parsed.output));
  assert.equal(parsed.expectedHead,'daefedb6c42669448fec7e58c2e1820cdbee1f11');
});

const DAWN_WEBGPU=process.env.AIR_FLOOR_FILM_DAWN_WEBGPU
  ||'C:/Users/f-sai/.codex/worktrees/packed-light-shadow-release/gl/.air-agents/dawn-node-062/node_modules/webgpu/index.js';
const FLOOR_FILM_GPU_OUT=process.env.AIR_FLOOR_FILM_GPU_OUT
  ||'D:/Air-QA-Temp-20261120/film-first-frame-real-gpu';

test('optional owned Dawn floor-film GPU witness (no-transfer + partial-transfer + optic frame)',{
  skip:process.env.AIR_FLOOR_FILM_GPU!=='1'?'set AIR_FLOOR_FILM_GPU=1 to run headless Dawn witness'
    :(!existsSync(DAWN_WEBGPU)?`dawn webgpu missing: ${DAWN_WEBGPU}`:false),
},async()=>{
  const {runFloorFilmGpuWitness}=await import('../tools/glass-floor-film-gpu-probe.mjs');
  const report=await runFloorFilmGpuWitness({dawn:DAWN_WEBGPU,output:FLOOR_FILM_GPU_OUT});
  assert.equal(report.ok,true,report.reason);
  assert.equal(report.gpu,true);
  assert.equal(report.noTransfer.jointStatus[7],1);
  assert.equal(report.noTransfer.filmCellCount,0);
  assert.equal(report.partialTransfer.jointStatus[7],1);
  assert.ok(report.partialTransfer.filmCellCount>=1);
  assert.equal(report.optics.ok,true,report.optics.reason);
  assert.ok(existsSync(`${FLOOR_FILM_GPU_OUT}/report.json`));
});
