/** OFF graph change. Explicit atan/root on the admitted nonpolar normal domain
 * removes asin's separate worse-of accuracy contract. Else keep original asin.
 * Requires independent scalar/image qualification; not an equivalent bit graph.
 */
export function explicitParentLatitudeSource(source) {
  const original='return vec2f(degrees(asin(clamp(dir.y, -1.0, 1.0))), degrees(atan2(dir.x, dir.z)));';
  if(source.split(original).length!==2)throw new Error('Expected exactly one canonical latitude graph');
  return source.replace(original,`let y=clamp(dir.y,-1.0,1.0);
  var latitude=0.0;
  if(abs(y)>=1.1754943508222875e-38 && abs(y)<=0.99){
    latitude=atan2(y,sqrt(1.0-y*y));
  }else{latitude=asin(y);}
  return vec2f(degrees(latitude),degrees(atan2(dir.x,dir.z)));`);
}

export function explicitParentLatitudeBounds(source) {
  const original='return airIvAdd(inherited,vec2f(-reserve.y,reserve.y));';
  if(source.split(original).length!==2)throw new Error('Expected exactly one parent asin reserve return');
  // Model admits fixed-sign normal y and abs(y)<=.99. Every scalar source
  // evaluation therefore selects the explicit inherited atan/root graph.
  return source.replace(original,'return inherited;');
}
