/** Cost domain only. Ineligible views use the unchanged inline camera query. */
export function isCameraSolarCacheEligible(uniformData){
  if(!(uniformData instanceof Float32Array)||uniformData.length<124)
    throw TypeError('Packed camera frame uniforms required');
  if(!Number.isFinite(uniformData[46])||!(uniformData[46]>0.5))return false;
  const x=uniformData[4]-uniformData[56],y=uniformData[5]-uniformData[57],z=uniformData[6]-uniformData[58];
  const sx=uniformData[40],sy=uniformData[41],sz=uniformData[42];
  const radius=Math.hypot(x,y,z),sunLength=Math.hypot(sx,sy,sz);
  if(!Number.isFinite(radius)||!Number.isFinite(sunLength)||radius===0||sunLength===0)return false;
  return Math.abs((x/radius)*(sx/sunLength)+(y/radius)*(sy/sunLength)+(z/radius)*(sz/sunLength))<0.1;
}
