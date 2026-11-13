/** QA-only controlled real primary geometry, not a gameplay spawn policy. */
export function createSolarPrimaryMutation(input) {
  const {packet,view}=input;
  if(!Number.isSafeInteger(packet.sphereCount)||packet.sphereCount<1)
    throw Error('Existing canonical sphere slot required for mutation control');
  for(const [name,length] of [['centers',3],['radii',1],['colors',3],['roughs',1],['refls',1],['emissions',1]])
    if(!(packet[name] instanceof Float32Array)||packet[name].length<length)
      throw Error('Packed canonical sphere arrays required');
  for(const vector of [view.camPos,view.camForward])
    if(!vector||!['x','y','z'].every(axis=>Number.isFinite(vector[axis])))throw Error('Finite canonical camera required');
  const norm=Math.hypot(view.camForward.x,view.camForward.y,view.camForward.z);
  if(Math.abs(norm-1)>1e-3)throw Error('Unit canonical camera direction required');
  return Object.freeze({apply(distance){
    if(distance!==20&&distance!==40)throw Error('Bounded mutation distance required');
    packet.centers.set(['x','y','z'].map(axis=>view.camPos[axis]+view.camForward[axis]*distance));
    packet.radii[0]=3;packet.colors.set([.6,.1,.05]);packet.roughs[0]=.8;packet.refls[0]=0;packet.emissions[0]=0;
    return {distance,center:Array.from(packet.centers.subarray(0,3)),radius:packet.radii[0]};
  }});
}
