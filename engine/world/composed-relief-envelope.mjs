import {buildPlanetHeightEnvelopes} from './planet-height-envelope.mjs';
import {boundParentRayCoordinates} from './parent-ray-coordinate-envelope.mjs';
import {boundParentGridHeight} from './parent-grid-height-envelope.mjs';
import {boundPointRayCoordinates} from './point-ray-coordinate-envelope.mjs';
import {boundPointGridValues} from './point-grid-value-envelope.mjs';
import {boundPointActorMask} from './point-actor-mask-envelope.mjs';
import {boundRadialAltitude} from './radial-altitude-envelope.mjs';
import {boundHeightF32Envelope} from './height-f32-envelope.mjs';
import {boundHeightPolynomial} from './height-polynomial-envelope.mjs';
import {sub} from './f32-coordinate-interval.mjs';

const unknown=reason=>Object.freeze({status:'unknown',reason,gpuCertified:false});
const zero=Object.freeze({min:0,max:0});
const absent=Object.freeze({status:'bounded',height:zero,weight:zero,compositionAdmissible:true,nodesVisited:0,gpuCertified:false});
const range=b=>[b.min,b.max];

function copyParentDiagnostic(coordinates){
  const bounds=coordinates.directionBounds,axes=coordinates.failedAxes;
  if(!Array.isArray(bounds)||bounds.length!==3||!Array.isArray(axes)||axes.length<1||axes.length>3
    ||!Array.from(bounds).every(b=>b&&Number.isFinite(b.min)&&Number.isFinite(b.max)&&b.min<=b.max)
    ||!Array.from(axes).every(axis=>['positiveZ','fixedX','fixedY'].includes(axis))
    ||new Set(axes).size!==axes.length)return null;
  return Object.freeze({directionBounds:Object.freeze(bounds.map(b=>Object.freeze({min:b.min,max:b.max}))),
    failedAxes:Object.freeze([...axes])});
}

/** CPU operation-model composition only. Unknowns and out-of-contract weight
 * bounds cannot become ray misses; no runtime traversal registration exists.
 * Height pyramids and frame metadata are immutable snapshots of one packet.
 * opaqueActorElision explicitly models the OFF-by-default elided shader,
 * never the historical canonical mix graph. Both paths share these pyramids.
 */
export function buildComposedReliefEnvelope(packet,{opaqueActorElision=false,affineVertical=false,heightPolynomial=false,supportCrossings=false,stablePointAngles=false,finiteParentLongitude=false,tightSmoothstep=false,heightQuery='exact',parentDiagnostics=false}={}){
  if(typeof parentDiagnostics!=='boolean')throw TypeError('Parent diagnostics policy must be boolean');
  if(!['exact','cover'].includes(heightQuery))throw TypeError('Exact or cover height query policy required');
  if(typeof tightSmoothstep!=='boolean')throw TypeError('Tight smoothstep policy must be boolean');
  if(typeof opaqueActorElision!=='boolean')throw TypeError('Opaque actor policy must be boolean');
  if(typeof affineVertical!=='boolean')throw TypeError('Affine vertical policy must be boolean');
  if(typeof heightPolynomial!=='boolean')throw TypeError('Height polynomial policy must be boolean');
  if(typeof supportCrossings!=='boolean')throw TypeError('Support crossing policy must be boolean');
  if(typeof stablePointAngles!=='boolean')throw TypeError('Stable point angle policy must be boolean');
  if(typeof finiteParentLongitude!=='boolean')throw TypeError('Finite parent longitude policy must be boolean');
  const planet=buildPlanetHeightEnvelopes(packet);
  const getGrid=name=>{
    const grid=planet.getGrid(name);
    return heightQuery==='exact'?grid:Object.freeze({...grid,query:grid.queryCover});
  };
  const parentGrid=getGrid('parent');
  const fineGrid=planet.components.fine?getGrid('fine'):null;
  const fineTile=fineGrid?[packet[11],packet[12]]:null,northPole=packet[7],southPole=packet[8];
  const moatCells=planet.version===4?packet[packet[15]+38]:null;
  if(planet.version===4&&(!Number.isInteger(moatCells)||moatCells<1||moatCells>64))throw RangeError('Producer actor moat required');
  const pointNames=['actor','camera'].filter(n=>planet.components[n]);
  const frames=Object.fromEntries(pointNames.map(n=>[n,new Float32Array(planet.frames[n])]));
  const grids=Object.fromEntries(pointNames.map(n=>[n,getGrid(n)]));
  return Object.freeze({version:planet.version,gpuCertified:false,
    ...(heightQuery==='cover'?{heightQueryPolicy:'conservative-cover'}:{}),
    ...(tightSmoothstep?{smoothstepPolicy:'monotone-polynomial-16events'}:{}),
    fieldPolicy:opaqueActorElision?'point-pair-exact-one-elision':'canonical-height-polynomial',
    altitudePolicy:affineVertical?'affine-ray-vertical':'component-intervals',
    compositionPolicy:heightPolynomial?'bounded-height-polynomial':'linear-height-f32-64ops-v1',
    pointSupportPolicy:supportCrossings?'crossing-union':'strict',
    pointAnglePolicy:stablePointAngles?'finite-linear-near-zero':'canonical-atan2',
    ...(finiteParentLongitude?{parentLongitudePolicy:'finite-quotient-v1'}:{}),
    querySegment(args){
      const altitude=boundRadialAltitude({...args,affineVertical});if(altitude.status==='unknown')return unknown(altitude.reason);
      if(opaqueActorElision&&frames.actor){
        const frame=frames.actor,coordinate=boundPointRayCoordinates({...args,frame,stablePointAngles});
        const actor=boundPointGridValues({grid:grids.actor,coordinates:coordinate,blendCells:frame[15],supportCrossings});
        if(actor.status==='bounded'&&actor.weight.min===1&&actor.weight.max===1){
          const mask=planet.version===4?boundPointActorMask({coordinates:coordinate,width:frame[7],height:frame[11],moatCells}):{mask:zero};
          // Model the opt-in shader's early return, not a reassociation of the
          // canonical polynomial. No parent/camera sample is evaluated here.
          if(mask.mask?.min===0&&mask.mask.max===0){
            return Object.freeze({status:'bounded',field:sub(altitude.altitude,actor.height),
              height:actor.height,altitude:altitude.altitude,actor,mask:zero,
              nodesVisited:actor.nodesVisited,heightPolicy:'opaque-actor',gpuCertified:false});
          }
        }
      }
      const coordinates=boundParentRayCoordinates({...args,width:parentGrid.width,height:parentGrid.height,finiteLongitude:finiteParentLongitude});
      const parent=boundParentGridHeight({parentGrid,fineGrid,fineTile,northPole,southPole,coordinates});
      if(parent.status==='unknown'){
        // Diagnostic snapshots cannot affect admission or trigger another coordinate query.
        const diagnostic=parentDiagnostics&&coordinates.status==='unknown'?copyParentDiagnostic(coordinates):null;
        return diagnostic?Object.freeze({...unknown(parent.reason),parentDiagnostic:diagnostic}):unknown(parent.reason);
      }
      const points={};let nodesVisited=parent.nodesVisited;
      for(const name of pointNames){
        const frame=frames[name],coordinate=boundPointRayCoordinates({...args,frame,stablePointAngles});
        const value=boundPointGridValues({grid:grids[name],coordinates:coordinate,blendCells:frame[15],supportCrossings,tightSmoothstep});
        if(value.status==='unknown'||!heightPolynomial&&!value.compositionAdmissible)return unknown(`${name}: ${value.reason??'weight outside composition domain'}`);
        points[name]={coordinate,value};nodesVisited+=value.nodesVisited;
      }
      const actor=points.actor?.value??absent,camera=points.camera?.value??absent;
      const mask=planet.version===4?boundPointActorMask({coordinates:points.actor.coordinate,width:frames.actor[7],height:frames.actor[11],moatCells,tightSmoothstep})
        :Object.freeze({status:'bounded',mask:zero,compositionAdmissible:true,gpuCertified:false});
      if(mask.status==='unknown'||!heightPolynomial&&!mask.compositionAdmissible)return unknown(mask.reason??'mask outside composition domain');
      try{
        const height=(heightPolynomial?boundHeightPolynomial:boundHeightF32Envelope)({parent:parent.height,actor:actor.height,camera:camera.height,
          actorWeight:range(actor.weight),cameraWeight:range(camera.weight),actorMask:range(mask.mask)});
        const field=sub(altitude.altitude,height);
        return Object.freeze({status:'bounded',field,height,parent:parent.height,altitude:altitude.altitude,
          actor,camera,mask:mask.mask,nodesVisited,gpuCertified:false});
      }catch(error){if(error instanceof RangeError)return unknown(error.message);throw error;}
    },
  });
}
