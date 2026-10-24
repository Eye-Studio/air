import {extractSpectralCascadeBoundaryEdges} from './spectral-cascade-boundary.mjs';

/** Authored square's four complete boundary sides. Deformed positions are NOT
 * inferred here: the GPU computes their current conservative inner rectangle.
 */
export function createCascadeSupportEdges(mesh){
  const boundary=extractSpectralCascadeBoundaryEdges(mesh),records=[];
  for(let i=0;i<boundary.length;i+=2){
    const a=boundary[i],b=boundary[i+1],p=mesh.positions;
    let side=-1;
    if(p[a*2]===-256&&p[b*2]===-256)side=0;
    else if(p[a*2]===256&&p[b*2]===256)side=1;
    else if(p[a*2+1]===-256&&p[b*2+1]===-256)side=2;
    else if(p[a*2+1]===256&&p[b*2+1]===256)side=3;
    if(side<0)throw Error('cascade support requires complete canonical square boundary');
    records.push(a,b,side,0);
  }
  if(records.length!==512*4)throw Error('cascade support canonical edge count');
  return Uint32Array.from(records);
}
