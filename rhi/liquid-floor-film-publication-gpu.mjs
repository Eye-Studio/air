import { COMPONENT_CAP_BYTES } from './liquid-component-caps-gpu.mjs';

const USAGE={COPY_SRC:4,COPY_DST:8,UNIFORM:64,STORAGE:128,MAP_READ:1};
const f32=Math.fround;
const MAX_LOCAL_M=4096;
const MAX_CELLS=8192;
const HEADER_WORDS=16;
export const FLOOR_FILM_PACKET_HEADER_BYTES=HEADER_WORDS*4;
export const FLOOR_FILM_PACKET_CELL_BYTES=32;
export const FLOOR_FILM_PACKET_MAX_CELLS=MAX_CELLS;
export const FLOOR_FILM_PACKET_BYTES=FLOOR_FILM_PACKET_HEADER_BYTES+FLOOR_FILM_PACKET_MAX_CELLS*FLOOR_FILM_PACKET_CELL_BYTES;
export const FLOOR_FILM_STATUS_BYTES=16;

function fail(reason,extra={}){
  return Object.freeze({ok:false,reason,...extra});
}

function canonicalFinite(value){
  return typeof value==='number'&&Number.isFinite(value)&&f32(value)===value;
}

function freezePose(pose){
  return Object.freeze({
    x:pose.x,y:pose.y,z:pose.z,qx:pose.qx,qy:pose.qy,qz:pose.qz,qw:pose.qw,
  });
}

function validatePose(pose){
  if(pose==null||typeof pose!=='object'||Array.isArray(pose))return null;
  const keys=['x','y','z','qx','qy','qz','qw'];
  for(const key of keys){
    if(!canonicalFinite(pose[key])||Math.abs(pose[key])>MAX_LOCAL_M)return null;
  }
  return freezePose(pose);
}

function posesEqual(a,b){
  return a.x===b.x&&a.y===b.y&&a.z===b.z
    &&a.qx===b.qx&&a.qy===b.qy&&a.qz===b.qz&&a.qw===b.qw;
}

function sceneIdsEqual(a,b){
  return a===b&&(typeof a==='string'||(typeof a==='number'&&Number.isFinite(a)));
}

/** Stable u32 token for packet header; host still retains full sceneId. */
export function floorFilmSceneToken(sceneId){
  if(typeof sceneId==='number'&&Number.isFinite(sceneId)&&Number.isInteger(sceneId)
    &&sceneId>=0&&sceneId<=0xffffffff)return sceneId>>>0;
  if(typeof sceneId!=='string'||!sceneId)throw TypeError('floor film sceneId invalid');
  let hash=2166136261>>>0;
  for(let i=0;i<sceneId.length;i++){
    hash^=sceneId.charCodeAt(i);
    hash=Math.imul(hash,16777619)>>>0;
  }
  return hash>>>0;
}

/**
 * Prove coherent upstream identity for a field/cap/film handoff.
 * Missing/invalid identity reports without inventing commit eligibility.
 * Film-mask GPU status identity lanes are count/revision/maskCount only
 * (status[1..3]); do not invent lanes absent from that ABI.
 */
export function proveFloorFilmPublicationIdentity(input={},usage=USAGE){
  if(input==null||typeof input!=='object'||Array.isArray(input)){
    return fail('missing-identity');
  }
  const revision=input.revision;
  if(!Number.isInteger(revision)||revision<1||revision>0xffffffff){
    return fail('invalid-revision');
  }
  const sceneId=input.sceneId;
  if(!(typeof sceneId==='string'||(typeof sceneId==='number'&&Number.isFinite(sceneId)))){
    return fail('invalid-scene');
  }
  const pose=validatePose(input.pose);
  if(pose==null)return fail('invalid-pose');
  const indices=input.indices;
  if(!indices||!Number.isInteger(indices.size)||indices.size<4||!(indices.usage&usage.STORAGE)){
    return fail('missing-indices');
  }
  const statusIdentity=input.statusIdentity;
  if(statusIdentity==null||typeof statusIdentity!=='object'||Array.isArray(statusIdentity)){
    return fail('missing-status-identity');
  }
  const count=statusIdentity.count;
  const maskCount=statusIdentity.maskCount;
  const statusRevision=statusIdentity.revision;
  if(!Number.isInteger(count)||count<0){
    return fail('invalid-status-count');
  }
  if(!Number.isInteger(statusRevision)||statusRevision!==revision){
    return fail('invalid-status-revision');
  }
  if(!Number.isInteger(maskCount)||maskCount<0||maskCount>count){
    return fail('invalid-status-mask-count');
  }
  return Object.freeze({
    ok:true,
    reason:null,
    identity:Object.freeze({
      revision,sceneId,pose,indices,sceneToken:floorFilmSceneToken(sceneId),
      statusIdentity:Object.freeze({count,revision:statusRevision,maskCount}),
    }),
  });
}

/**
 * Pack a bounded floor-film thickness publication into an uploadable packet.
 * Does not invent cells; requires an already-authorized volume publication.
 */
export function packFloorFilmThicknessPacket(publication,identity={}){
  // Packet packing only needs revision/scene/pose; indices are validated at prepare.
  if(publication==null||typeof publication!=='object'||Array.isArray(publication)){
    throw TypeError('floor film thickness publication required');
  }
  const revision=identity.revision;
  const sceneId=identity.sceneId;
  const pose=validatePose(identity.pose);
  if(!Number.isInteger(revision)||revision<1||revision>0xffffffff)throw RangeError('floor film packet revision invalid');
  if(!(typeof sceneId==='string'||(typeof sceneId==='number'&&Number.isFinite(sceneId)))){
    throw TypeError('floor film packet sceneId invalid');
  }
  if(pose==null)throw RangeError('floor film packet pose invalid');
  const cells=publication.cells;
  if(!Array.isArray(cells)||cells.length>FLOOR_FILM_PACKET_MAX_CELLS){
    throw RangeError('floor film packet cell capacity invalid');
  }
  if(!canonicalFinite(publication.cellSizeM)||!canonicalFinite(publication.floorY)
    ||!Number.isInteger(publication.maxCells)||publication.maxCells<0
    ||!Number.isInteger(publication.cellCount)||publication.cellCount!==cells.length){
    throw RangeError('floor film packet metrics invalid');
  }
  const words=new Uint32Array(FLOOR_FILM_PACKET_BYTES/4);
  const floats=new Float32Array(words.buffer);
  words[0]=1; // packet version
  words[1]=revision>>>0;
  words[2]=floorFilmSceneToken(sceneId);
  words[3]=cells.length>>>0;
  floats[4]=pose.x;floats[5]=pose.y;floats[6]=pose.z;
  floats[7]=pose.qx;floats[8]=pose.qy;floats[9]=pose.qz;floats[10]=pose.qw;
  floats[11]=publication.cellSizeM;
  floats[12]=publication.floorY;
  words[13]=publication.maxCells>>>0;
  floats[14]=f32(publication.admittedVolumeM3??0);
  floats[15]=f32(publication.areaM2??(publication.cellSizeM*publication.cellSizeM));
  for(let i=0;i<cells.length;i++){
    const cell=cells[i];
    if(cell==null||typeof cell!=='object')throw RangeError('floor film packet cell invalid');
    if(!Number.isInteger(cell.ix)||!Number.isInteger(cell.iz)
      ||!Number.isFinite(cell.volumeM3)||!Number.isFinite(cell.thicknessM)){
      throw RangeError('floor film packet cell lanes invalid');
    }
    const base=HEADER_WORDS+i*8;
    words[base]=cell.ix|0;
    words[base+1]=cell.iz|0;
    floats[base+2]=f32(cell.volumeM3);
    floats[base+3]=f32(cell.thicknessM);
    floats[base+4]=f32(cell.areaM2??publication.areaM2);
    words[base+5]=0;words[base+6]=0;words[base+7]=0;
  }
  return words;
}

function requireStorage(buffer,minimum,label,usage){
  if(!buffer||!Number.isInteger(buffer.size)||buffer.size<minimum||!(buffer.usage&usage.STORAGE)){
    throw RangeError(`${label} storage invalid`);
  }
  return buffer;
}

function destroyQuiet(buffer){
  try{buffer?.destroy();}catch{/* best-effort */}
}

/**
 * QA-only atomic GPU owner for staged sparse field/caps + thickness packet.
 * One pending lease; promotes an immutable triple only after fenced producer
 * status reads. Does not change production ABI or invent puddle geometry.
 */
export async function createFloorFilmPublicationGpu(device,options={}){
  if(!device?.queue?.submit||!device.queue.onSubmittedWorkDone||!device.queue.writeBuffer){
    throw TypeError('floor film publication requires a fenced GPU queue');
  }
  const usage=Object.freeze({...options.bufferUsage??globalThis.GPUBufferUsage??USAGE});
  if(!(usage.STORAGE&&usage.COPY_SRC&&usage.COPY_DST&&usage.MAP_READ)){
    throw RangeError('floor film publication buffer usage incomplete');
  }
  const fieldBytes=options.fieldBytes;
  if(!Number.isInteger(fieldBytes)||fieldBytes<16||fieldBytes>64*1024*1024){
    throw RangeError('floor film publication fieldBytes required');
  }
  const capBytes=options.capBytes??COMPONENT_CAP_BYTES;
  if(!Number.isInteger(capBytes)||capBytes<16)throw RangeError('floor film publication capBytes invalid');
  const mapMode=options.mapModeRead??globalThis.GPUMapMode?.READ??1;
  let dead=false,pending=null,accepted=null,disposal=null;
  const owned=new Set();
  const track=buffer=>{owned.add(buffer);return buffer;};
  const untrack=buffer=>{owned.delete(buffer);destroyQuiet(buffer);};
  const fence=()=>{
    try{return Promise.resolve(device.queue.onSubmittedWorkDone());}
    catch(error){return Promise.reject(error);}
  };
  const destroyAccepted=()=>{
    if(!accepted)return;
    untrack(accepted.field);untrack(accepted.caps);untrack(accepted.film);
    accepted=null;
  };
  const destroyPendingLease=lease=>{
    if(!lease)return;
    for(const buffer of lease.leased)untrack(buffer);
    for(const buffer of lease.readbacks)untrack(buffer);
  };
  const destroyAll=()=>{
    destroyPendingLease(pending);
    pending=null;
    destroyAccepted();
    for(const buffer of [...owned])untrack(buffer);
  };
  if(device.lost)void device.lost.then(()=>{dead=true;destroyAll();});

  const snapshotAccepted=()=>accepted?Object.freeze({
    field:accepted.field,caps:accepted.caps,film:accepted.film,
    revision:accepted.revision,sceneId:accepted.sceneId,pose:accepted.pose,
    fieldBytes:accepted.fieldBytes,capBytes:accepted.capBytes,filmBytes:accepted.filmBytes,
  }):null;

  /**
   * Stage dedicated leased copies, fence that stage, read producer statuses,
   * then optionally expose commit() for an atomic triple promote.
   */
  async function prepare(input={}){
    if(dead)throw Error('floor film publication disposed');
    if(pending)return fail('pending-transaction',{accepted:snapshotAccepted()});
    const proven=proveFloorFilmPublicationIdentity(input,usage);
    if(!proven.ok){
      // Missing upstream identity: report only — never expose commit.
      return fail(proven.reason,{accepted:snapshotAccepted()});
    }
    const {identity}=proven;
    if(accepted){
      if(identity.revision<accepted.revision){
        return fail('stale-revision',{accepted:snapshotAccepted()});
      }
      if(!sceneIdsEqual(identity.sceneId,accepted.sceneId)){
        return fail('scene-mismatch',{accepted:snapshotAccepted()});
      }
      if(!posesEqual(identity.pose,accepted.pose)&&identity.revision===accepted.revision){
        return fail('pose-mismatch',{accepted:snapshotAccepted()});
      }
    }
    if(input.indices!==identity.indices){
      return fail('indices-mismatch',{accepted:snapshotAccepted()});
    }

    let field,caps,fieldStatus,capStatus,filmStatus;
    try{
      field=requireStorage(input.field,fieldBytes,'staged field',usage);
      caps=requireStorage(input.caps,capBytes,'staged caps',usage);
      fieldStatus=requireStorage(input.fieldStatus,FLOOR_FILM_STATUS_BYTES,'field status',usage);
      capStatus=requireStorage(input.capStatus??input.isolationStatus,FLOOR_FILM_STATUS_BYTES,'cap status',usage);
      filmStatus=requireStorage(input.filmStatus,FLOOR_FILM_STATUS_BYTES,'film status',usage);
    }catch{
      return fail('missing-producer-handles',{accepted:snapshotAccepted()});
    }
    const producers=[field,caps,fieldStatus,capStatus,filmStatus,identity.indices];
    if(new Set(producers).size!==producers.length){
      return fail('aliased-producer-handles',{accepted:snapshotAccepted()});
    }
    if(accepted&&producers.some(b=>b===accepted.field||b===accepted.caps||b===accepted.film)){
      return fail('aliased-accepted-handles',{accepted:snapshotAccepted()});
    }

    let packet=input.filmPacket;
    if(packet==null&&input.publication){
      try{
        packet=packFloorFilmThicknessPacket(input.publication,{
          revision:identity.revision,sceneId:identity.sceneId,pose:identity.pose,
          indices:identity.indices,
        });
      }catch{
        return fail('invalid-film-packet',{accepted:snapshotAccepted()});
      }
    }
    if(!(packet instanceof Uint32Array)&&!(packet instanceof Float32Array)
      &&!(packet instanceof ArrayBuffer)&&!(ArrayBuffer.isView(packet))){
      return fail('missing-film-packet',{accepted:snapshotAccepted()});
    }
    const packetBytes=packet.byteLength??packet.buffer.byteLength;
    if(!Number.isInteger(packetBytes)||packetBytes<FLOOR_FILM_PACKET_HEADER_BYTES
      ||packetBytes>FLOOR_FILM_PACKET_BYTES||packetBytes%4!==0){
      return fail('invalid-film-packet',{accepted:snapshotAccepted()});
    }
    const packetWords=packet instanceof Uint32Array?packet
      :new Uint32Array(packet.buffer??packet,packet.byteOffset??0,packetBytes/4);
    if(packetWords[1]!==(identity.revision>>>0)||packetWords[2]!==identity.sceneToken){
      return fail('film-packet-identity-mismatch',{accepted:snapshotAccepted()});
    }

    // CPU labels never grant eligibility; only fenced GPU status reads can.
    if(input.cpuEligible===true){
      return fail('cpu-eligibility-forbidden',{accepted:snapshotAccepted()});
    }

    const leased=[];
    const readbacks=[];
    let leaseClosed=false;
    const alloc=(size,flags,label)=>{
      const buffer=track(device.createBuffer({size,usage:flags,label}));
      leased.push(buffer);
      return buffer;
    };
    try{
      const candidateField=alloc(fieldBytes,usage.STORAGE|usage.COPY_SRC|usage.COPY_DST,'floor-film-field-lease');
      const candidateCaps=alloc(capBytes,usage.STORAGE|usage.COPY_SRC|usage.COPY_DST,'floor-film-caps-lease');
      const candidateFilm=alloc(FLOOR_FILM_PACKET_BYTES,usage.STORAGE|usage.COPY_SRC|usage.COPY_DST,'floor-film-thickness-lease');
      const fieldRead=track(device.createBuffer({
        size:FLOOR_FILM_STATUS_BYTES,usage:usage.COPY_DST|usage.MAP_READ,label:'floor-film-field-status-read',
      }));
      const capRead=track(device.createBuffer({
        size:FLOOR_FILM_STATUS_BYTES,usage:usage.COPY_DST|usage.MAP_READ,label:'floor-film-cap-status-read',
      }));
      const filmRead=track(device.createBuffer({
        size:FLOOR_FILM_STATUS_BYTES,usage:usage.COPY_DST|usage.MAP_READ,label:'floor-film-mask-status-read',
      }));
      readbacks.push(fieldRead,capRead,filmRead);

      device.queue.writeBuffer(candidateFilm,0,packetWords);
      const encoder=device.createCommandEncoder({label:'floor film publication stage'});
      encoder.copyBufferToBuffer(field,0,candidateField,0,fieldBytes);
      encoder.copyBufferToBuffer(caps,0,candidateCaps,0,capBytes);
      encoder.copyBufferToBuffer(fieldStatus,0,fieldRead,0,FLOOR_FILM_STATUS_BYTES);
      encoder.copyBufferToBuffer(capStatus,0,capRead,0,FLOOR_FILM_STATUS_BYTES);
      encoder.copyBufferToBuffer(filmStatus,0,filmRead,0,FLOOR_FILM_STATUS_BYTES);
      device.queue.submit([encoder.finish()]);

      const lease={leased:[candidateField,candidateCaps,candidateFilm],readbacks,identity};
      pending=lease;

      await fence();
      if(dead||pending!==lease){
        destroyPendingLease(lease);
        if(pending===lease)pending=null;
        return fail('publication-disposed',{accepted:snapshotAccepted()});
      }

      const statuses=[];
      const filmStatusWords=[];
      for(let i=0;i<readbacks.length;i++){
        const readback=readbacks[i];
        await readback.mapAsync(mapMode,0,FLOOR_FILM_STATUS_BYTES);
        try{
          const words=new Uint32Array(readback.getMappedRange(0,FLOOR_FILM_STATUS_BYTES));
          statuses.push(words[0]>>>0);
          // Film status is the third readback; it alone encodes count/revision/maskCount.
          if(i===2)filmStatusWords.push(words[0]>>>0,words[1]>>>0,words[2]>>>0,words[3]>>>0);
        }finally{
          try{readback.unmap();}catch{/* continue */}
        }
      }
      for(const readback of readbacks)untrack(readback);
      lease.readbacks=[];

      if(statuses.some(word=>word!==0)){
        destroyPendingLease(lease);
        pending=null;
        return fail('producer-failed',{
          accepted:snapshotAccepted(),
          statuses:Object.freeze(statuses.slice()),
        });
      }
      // Validate only film-mask ABI identity lanes (count/revision/maskCount).
      // Field/cap status ABIs do not publish those lanes — never invent them.
      const expected=identity.statusIdentity;
      if(filmStatusWords.length!==4
        ||filmStatusWords[1]!==(expected.count>>>0)
        ||filmStatusWords[2]!==(expected.revision>>>0)
        ||filmStatusWords[3]!==(expected.maskCount>>>0)){
        destroyPendingLease(lease);
        pending=null;
        return fail('status-identity-mismatch',{
          accepted:snapshotAccepted(),
          statuses:Object.freeze(statuses.slice()),
          filmStatus:Object.freeze(filmStatusWords.slice()),
        });
      }

      let committed=false;
      const assertLease=()=>{
        if(dead)throw Error('floor film publication disposed');
        if(committed)return;
        if(leaseClosed||pending!==lease)throw Error('floor film lease closed');
      };
      const transaction=Object.freeze({
        ok:true,
        reason:null,
        revision:identity.revision,
        sceneId:identity.sceneId,
        pose:identity.pose,
        statuses:Object.freeze([0,0,0]),
        get field(){assertLease();return candidateField;},
        get caps(){assertLease();return candidateCaps;},
        get film(){assertLease();return candidateFilm;},
        commit(){
          if(dead)throw Error('floor film publication disposed');
          if(committed)return snapshotAccepted();
          if(leaseClosed||pending!==lease)throw Error('floor film lease closed');
          // Atomic promote: swap the immutable triple together, then retire prior.
          const previous=accepted;
          accepted=Object.freeze({
            field:candidateField,caps:candidateCaps,film:candidateFilm,
            revision:identity.revision,sceneId:identity.sceneId,pose:identity.pose,
            fieldBytes,capBytes,filmBytes:FLOOR_FILM_PACKET_BYTES,
          });
          pending=null;
          committed=true;
          leaseClosed=true;
          if(previous){
            untrack(previous.field);untrack(previous.caps);untrack(previous.film);
          }
          return snapshotAccepted();
        },
        rollback(){
          if(committed||leaseClosed)return;
          leaseClosed=true;
          if(pending===lease)pending=null;
          destroyPendingLease(lease);
        },
        dispose(){
          if(committed)return;
          if(!leaseClosed)this.rollback();
        },
      });
      return transaction;
    }catch(error){
      for(const buffer of leased)untrack(buffer);
      for(const buffer of readbacks)untrack(buffer);
      if(pending?.leased===leased)pending=null;
      throw error;
    }
  }

  return Object.freeze({
    fieldBytes,
    capBytes,
    filmBytes:FLOOR_FILM_PACKET_BYTES,
    get accepted(){if(dead)throw Error('floor film publication disposed');return snapshotAccepted();},
    get pending(){if(dead)throw Error('floor film publication disposed');return pending!=null;},
    prepare,
    dispose(){
      dead=true;
      if(!disposal){
        const attempt=fence().then(()=>{
          destroyAll();
        },error=>{
          if(disposal===attempt)disposal=null;
          throw error;
        });
        disposal=attempt;
      }
      return disposal;
    },
  });
}
