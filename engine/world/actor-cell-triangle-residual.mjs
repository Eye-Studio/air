import {assertPointPairReliefPacket} from '../terrain/relief-source-capability.mjs';
import {boundTriangleReferenceCoordinates} from './triangle-reference-coordinate-envelope.mjs';
import * as f from './f64-reference-interval.mjs';

const flags=Object.freeze({referenceOnly:true,sourceAuthenticityProven:false,currentGenerationProven:false,
  gpuCertified:false,runtimeAdmitted:false,interpolationErrorCertified:false,rootCertified:false,
  clearanceCertified:false,mathAtan2AgreementProven:false,wgslAgreementProven:false});
const unknown=reason=>Object.freeze({status:'unknown',reason,...flags});
const p=x=>f.interval(x,x);
const mix=(a,b,t)=>f.add(f.mul(a,f.sub(p(1),t)),f.mul(b,t));

/** Owns schema-validated v3/v4 bytes, NOT authenticated/current source data.
 * Bounds exact-real field values over an admitted triangle AABB. Independent
 * height/altitude ranges lose correlation and can be very loose. No triangle
 * approximation, JS transcendental, WGSL, root or runtime authority follows.
 */
export function createActorCellTriangleResidual(packet){
  if(!(packet instanceof Float32Array)||packet.byteLength>64*1024*1024
    ||typeof SharedArrayBuffer!=='undefined'&&packet.buffer instanceof SharedArrayBuffer)
    throw TypeError('Bounded unshared Float32 packet required');
  const owned=new Float32Array(packet);
  const schema=assertPointPairReliefPacket(owned);
  const descriptor=owned[15],frame=owned.slice(descriptor+4,descriptor+36);
  const width=frame[7],height=frame[11],offset=owned[descriptor+2];
  return Object.freeze({...flags,version:schema.version,
    assess(args={}){
      if(!args||typeof args!=='object'||Object.keys(args).some(k=>
        !['vertices','cameraPosition','bodyCenter','bodyRadius','cameraHeight'].includes(k)))
        return unknown('Only triangle and radial metadata accepted; source frame/heights are internal');
      const envelope=boundTriangleReferenceCoordinates({...args,frame});
      if(envelope.status!=='bounded')return unknown(envelope.reason);
      const {x,y}=envelope.cell;
      if(x<0||y<0||x+1>=width||y+1>=height)return unknown('Complete actor cell neighbors required');
      try{
        const at=(cx,cy)=>owned[offset+cy*width+cx];
        const heights=Object.freeze([at(x,y),at(x+1,y),at(x,y+1),at(x+1,y+1)]);
        if(!heights.every(Number.isFinite))return unknown('Finite actor cell heights required');
        const u=f.sub(envelope.coordinates.x,p(x)),v=f.sub(envelope.coordinates.y,p(y));
        // A bilinear function's extrema on a rectangle occur at its corners.
        // Avoid treating repeated u/v occurrences as independent intervals.
        const corners=[];
        for(const sx of [u.min,u.max])for(const sy of [v.min,v.max]){
          corners.push(mix(mix(p(heights[0]),p(heights[1]),p(sx)),
            mix(p(heights[2]),p(heights[3]),p(sx)),p(sy)));
        }
        const heightRange=f.interval(Math.min(...corners.map(c=>c.min)),Math.max(...corners.map(c=>c.max)));
        const residual=f.sub(envelope.altitude,heightRange);
        return Object.freeze({status:'bounded',...flags,version:schema.version,
          coordinates:envelope.coordinates,cell:envelope.cell,aabb:envelope.aabb,
          actorPlateau:true,actorMaskZero:true,heights,height:heightRange,
          altitude:envelope.altitude,residual,
          scope:'Exact-real field range on triangle AABB; independent ranges, not an interpolation-error certificate'});
      }catch(error){
        if(!(error instanceof RangeError))throw error;
        return unknown(error.message);
      }
    }});
}
