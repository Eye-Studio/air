// Keep historical source/performance receipts pinned; exempt only this tested change.
const current=`fn starHash(p: vec3f) -> f32 {
  // Integer mixing avoids backend-dependent transcendental noise; unify signed zero.
  let bits = bitcast<vec3u>(select(p, vec3f(0.0), p == vec3f(0.0)));
  var h = bits.x * 0x9e3779b9u;
  h = (h ^ bits.y) * 0x85ebca6bu;
  h = (h ^ bits.z) * 0xc2b2ae35u;
  h = (h ^ (h >> 16u)) * 0x7feb352du;
  h = (h ^ (h >> 15u)) * 0x846ca68bu;
  h = h ^ (h >> 16u);
  return f32(h >> 8u) * (1.0 / 16777216.0);
}`;
const original=`fn starHash(p: vec3f) -> f32 {
  return fract(sin(dot(p, vec3f(127.1, 311.7, 74.7))) * 43758.5453123);
}`;
export function restoreStarHashHistory(source){
  for(const compact of [false,true]){
    const format=value=>compact?value.replace(/\s+/g,''):value;
    const expected=format(current);
    if(source.split(expected).length===2)return source.replace(expected,format(original));
  }
  throw Error('Expected one exact reviewed integer star hash');
}
