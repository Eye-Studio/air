import {parentCoordinateBoundsWgsl} from './parent-coordinate-bounds.mjs';
const LATITUDE=`fn globalReliefLatLon(dir: vec3f) -> vec2f {
  return vec2f(degrees(asin(clamp(dir.y, -1.0, 1.0))), degrees(atan2(dir.x, dir.z)));
}`;
function replaceBody(source,name,expected,from,to,functionRange){
  if(typeof source!=='string'||typeof functionRange!=='function')throw new TypeError('WGSL source and comment-safe selector required');
  const r=functionRange(source,name);
  if(!r||r.text!==expected||source.slice(r.start,r.end)!==r.text)throw new Error('Explicit latitude function drift: '+name);
  const changed=r.text.replace(from,to);if(changed===r.text)throw new Error('Missing explicit latitude expression');
  return source.slice(0,r.start)+changed+source.slice(r.end);
}
/** OFF graph change. Explicit atan/root on the admitted nonpolar normal domain
 * removes asin's separate worse-of accuracy contract. Else keep original asin.
 * Requires independent scalar/image qualification; not an equivalent bit graph.
 */
export function explicitParentLatitudeSource(source,functionRange) {
  const original='return vec2f(degrees(asin(clamp(dir.y, -1.0, 1.0))), degrees(atan2(dir.x, dir.z)));';
  return replaceBody(source,'globalReliefLatLon',LATITUDE,original,`let y=clamp(dir.y,-1.0,1.0);
  var latitude=0.0;
  if(abs(y)>=1.1754943508222875e-38 && abs(y)<=0.99){
    latitude=atan2(y,sqrt(1.0-y*y));
  }else{latitude=asin(y);}
  return vec2f(degrees(latitude),degrees(atan2(dir.x,dir.z)));`,functionRange);
}

export function explicitParentLatitudeBounds(source,functionRange) {
  const original='return airIvAdd(inherited,vec2f(-reserve.y,reserve.y));';
  // Model admits fixed-sign normal y and abs(y)<=.99. Every scalar source
  // evaluation therefore selects the explicit inherited atan/root graph.
  if(typeof functionRange!=='function')throw new TypeError('Comment-safe selector required');
  const expected=functionRange(parentCoordinateBoundsWgsl,'airParentAsin').text;
  return replaceBody(source,'airParentAsin',expected,original,'return inherited;',functionRange);
}
