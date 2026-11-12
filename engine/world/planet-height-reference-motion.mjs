import {buildPlanetHeightEnvelopes} from './planet-height-envelope.mjs';
import {boundParentSampleReferenceMotion} from './parent-sample-reference-motion.mjs';
import {boundPointSampleReferenceMotion} from './point-sample-reference-motion.mjs';
import {boundPointActorMaskReferenceMotion} from './point-actor-mask-reference-motion.mjs';
import {boundComposedHeightReferenceMotion} from './composed-height-reference-motion.mjs';
import {boundPackedLodAltitudeMotion} from '../terrain/lod-packed-altitude-motion.mjs';
import {boundReliefFieldReferenceMotion} from './relief-field-reference-motion.mjs';
import {boundWeightedPointCorrectionReference} from './weighted-point-correction-reference.mjs';
import * as f from './f64-reference-interval.mjs';

/** Owns a CPU v4 packet snapshot. Does not authenticate a live GPU upload. */
export function createPlanetHeightReferenceMotion(packet,{referenceParentCoordinates=false,referencePointCoordinates=false,zeroMaskCameraElision=false,weightedSupportReference=false}={}){
  if(typeof referenceParentCoordinates!=='boolean')throw TypeError('Reference parent policy must be boolean');
  if(typeof referencePointCoordinates!=='boolean')throw TypeError('Reference point policy must be boolean');
  if(typeof zeroMaskCameraElision!=='boolean')throw TypeError('Reference camera elision policy must be boolean');
  if(typeof weightedSupportReference!=='boolean')throw TypeError('Weighted support policy must be boolean');
  if(weightedSupportReference&&(!referenceParentCoordinates||!referencePointCoordinates))
    throw RangeError('Weighted support requires explicit real parent and point coordinates');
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
  const owner=Object.freeze({version:4,referenceParentCoordinates,referencePointCoordinates,zeroMaskCameraElision,weightedSupportReference,...flags,
    boundField(input={}){
      const packed={...input};
      for(const key of ['cameraPosition','bodyCenter','origin','direction']){
        if(!Array.isArray(packed[key])||packed[key].length!==3)
          return Object.freeze({status:'unknown',reason:'Common packed field vectors required',...flags});
        packed[key]=Array.from(packed[key]);
      }
      const heightMotion=owner.bound(packed),altitudeMotion=boundPackedLodAltitudeMotion(packed,{requireSigned:false});
      return Object.freeze({...boundReliefFieldReferenceMotion({altitudeMotion,heightMotion}),
        heightMotion,altitudeMotion,...flags,cpuSnapshotOwned:true});
    },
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
      const actor=boundPointSampleReferenceMotion({...common,frame:actorFrame,grid:model.getGrid('actor'),referenceOnly:referencePointCoordinates});
      const camera=boundPointSampleReferenceMotion({...common,frame:cameraFrame,grid:model.getGrid('camera'),referenceOnly:referencePointCoordinates});
      const mask=boundPointActorMaskReferenceMotion({...common,frame:actorFrame,version:4,moatCells,referenceOnly:referencePointCoordinates});
      const exactZero=b=>b?.min===0&&b.max===0;
      // Owned finite packet + exact real zero mask makes the entire camera
      // correction and its rate zero, even across the camera raw support jump.
      const cameraElided=zeroMaskCameraElision&&mask.status==='bounded'
        &&exactZero(mask.referenceMask)&&exactZero(mask.referenceMaskSpeed);
      const zero=Object.freeze({min:0,max:0});
      const cameraInput=cameraElided?Object.freeze({status:'bounded',parameterDomain:mask.parameterDomain,
        referenceHeight:zero,referenceHeightSpeed:zero,referenceWeight:zero,referenceWeightSpeed:zero}):camera;
      const composed=boundComposedHeightReferenceMotion({parent,actor,camera:cameraInput,mask});
      if(weightedSupportReference&&composed.status!=='bounded'&&parent.status==='bounded'&&mask.status==='bounded'){
        const actorCorrection=boundWeightedPointCorrectionReference({...common,parent,frame:actorFrame,grid:model.getGrid('actor')});
        const cameraCorrection=cameraElided?Object.freeze({status:'bounded',referenceCorrection:zero,referenceCorrectionSpeed:zero,
          parameterDomain:mask.parameterDomain,gpuSample:camera.gpuSample??Object.freeze({status:'unknown',reason:camera.reason??'Reference camera correction elided'}),...flags})
          :boundWeightedPointCorrectionReference({...common,parent,frame:cameraFrame,grid:model.getGrid('camera')});
        if(actorCorrection.status==='bounded'&&cameraCorrection.status==='bounded'){
          const correction=f.mul(cameraCorrection.referenceCorrection,mask.referenceMask);
          const speed=f.add(f.mul(cameraCorrection.referenceCorrectionSpeed,mask.referenceMask),
            f.mul(cameraCorrection.referenceCorrection,mask.referenceMaskSpeed));
          return Object.freeze({status:'bounded',referenceHeight:f.add(parent.referenceHeight,
            f.add(actorCorrection.referenceCorrection,correction)),referenceHeightSpeed:f.add(parent.referenceHeightSpeed,
            f.add(actorCorrection.referenceCorrectionSpeed,speed)),parameterDomain:parent.parameterDomain,
            ...flags,sourceAuthenticated:false,cpuSnapshotOwned:true,
            referenceCompositionPolicy:'weighted-support-correction',
            components:Object.freeze({parent,actor,camera,mask}),
            corrections:Object.freeze({actor:actorCorrection,camera:cameraCorrection}),
            scope:'Owned piecewise weighted reference only; raw sample jumps are not assigned finite derivatives'});
        }
      }
      return Object.freeze({...composed,...flags,cpuSnapshotOwned:true,
        referenceCameraPolicy:cameraElided?'exact-real-zero-mask':'evaluated-camera',
        components:Object.freeze({parent,actor,camera,mask}),
        scope:'One owned CPU v4 snapshot and common ray; not GPU upload, whole-field error, first-root or normal certificate'});
    }});
  return owner;
}
