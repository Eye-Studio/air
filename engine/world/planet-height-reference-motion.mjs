import {buildPlanetHeightEnvelopes} from './planet-height-envelope.mjs';
import {boundParentSampleReferenceMotion} from './parent-sample-reference-motion.mjs';
import {boundPointSampleReferenceMotion} from './point-sample-reference-motion.mjs';
import {boundPointActorMaskReferenceMotion} from './point-actor-mask-reference-motion.mjs';
import {boundComposedHeightReferenceMotion} from './composed-height-reference-motion.mjs';

/** Owns a CPU v4 packet snapshot. Does not authenticate a live GPU upload. */
export function createPlanetHeightReferenceMotion(packet,{referenceParentCoordinates=false}={}){
  if(typeof referenceParentCoordinates!=='boolean')throw TypeError('Reference parent policy must be boolean');
  if(!(packet instanceof Float32Array)||(typeof SharedArrayBuffer!=='undefined'&&packet.buffer instanceof SharedArrayBuffer))
    throw RangeError('Unshared Float32 packet required');
  const snapshot=new Float32Array(packet);
  const model=buildPlanetHeightEnvelopes(snapshot);
  if(model.version!==4)throw RangeError('v4 primary reference graph required');
  const moatCells=snapshot[snapshot[15]+38];
  const actorFrame=new Float32Array(model.frames.actor),cameraFrame=new Float32Array(model.frames.camera);
  const fineGrid=model.components.fine?model.getGrid('fine'):null;
  const fineTile=fineGrid?[snapshot[11],snapshot[12]]:null;
  const flags={gpuCertified:false,runtimeAdmitted:false,gpuUploadAuthenticated:false};
  return Object.freeze({version:4,referenceParentCoordinates,...flags,
    bound({cameraPosition,bodyCenter,bodyRadius,cameraHeight,origin,direction,t0,t1,maxCells=64}={}){
      // Snapshot the common ray once, before any component validates it.
      const vectors={cameraPosition,bodyCenter,origin,direction};
      if(!Object.values(vectors).every(v=>Array.isArray(v)&&v.length===3))
        return Object.freeze({status:'unknown',reason:'Common packed vectors required',...flags});
      const common={t0,t1,maxCells,origin:Array.from(origin),direction:Array.from(direction)};
      const parent=boundParentSampleReferenceMotion({...common,cameraPosition:Array.from(cameraPosition),
        bodyCenter:Array.from(bodyCenter),bodyRadius,cameraHeight,
        width:snapshot[2],height:snapshot[3],parentGrid:model.getGrid('parent'),fineGrid,fineTile,
        northPole:snapshot[7],southPole:snapshot[8],referenceOnly:referenceParentCoordinates});
      const actor=boundPointSampleReferenceMotion({...common,frame:actorFrame,grid:model.getGrid('actor')});
      const camera=boundPointSampleReferenceMotion({...common,frame:cameraFrame,grid:model.getGrid('camera')});
      const mask=boundPointActorMaskReferenceMotion({...common,frame:actorFrame,version:4,moatCells});
      const composed=boundComposedHeightReferenceMotion({parent,actor,camera,mask});
      return Object.freeze({...composed,...flags,cpuSnapshotOwned:true,
        components:Object.freeze({parent,actor,camera,mask}),
        scope:'One owned CPU v4 snapshot and common ray; not GPU upload, whole-field error, first-root or normal certificate'});
    }});
}
