import {buildParentZeroLongitudeSource} from './parent-zero-longitude-source.mjs';

/** OFF changed-source policy with matching interval parent longitude bounds.
 * Reuses the qualified point-angle branch union, changing only its lower X
 * threshold from1 to.5 to match globalReliefLongitudeFinite. No new ABI. */
export function buildFiniteParentCoordinateBounds(source,selector){
 const range=selector?.functionRange;
 if(typeof range!=='function'||source.includes('fn airIvFiniteParentLongitude('))
  throw TypeError('Fresh interval library and selector required');
 let helper=range(source,'airIvFinitePointAngle').text;
 const threshold='if(x.x<1.0){if(x.y>=1.0)';
 if(helper.split(threshold).length!==2)throw Error('Point finite-angle threshold drift');
 helper=helper.replace('airIvFinitePointAngle','airIvFiniteParentLongitude')
  .replace(threshold,'if(x.x<0.5){if(x.y>=0.5)');
 const parent=range(source,'airParentCoordinateBounds');
 const guard='    ||!(dir.x.x>=1.1754943508222875e-38||dir.x.y<=-1.1754943508222875e-38)\n';
 const call='airIvPointAtan(dir.x,dir.z)';
 if(parent.text.split(guard).length!==2||parent.text.split(call).length!==2)
  throw Error('Parent longitude interval graph drift');
 source=source.slice(0,parent.start)+parent.text.replace(guard,'').replace(call,'airIvFiniteParentLongitude(dir.x,dir.z)')+source.slice(parent.end);
 return buildParentZeroLongitudeSource(source,selector)+'\n'+helper;
}
