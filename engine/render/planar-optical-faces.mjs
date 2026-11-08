export const PLANAR_OPTICAL_FACES = Object.freeze({ maxFaces:48, bytes:3088, faceBytes:64 });
const vector=v=>{
  if(!Array.isArray(v)||v.length!==3||![0,1,2].every(i=>Object.hasOwn(v,i)&&Number.isFinite(v[i])))throw TypeError('Finite dense plane vector required');
  return v.map(Math.fround);
};
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);

/** Geometry-owner certificates, not a normal-based plane detector. The caller
 * owns face identity, pose and visibility and must use the current render origin. */
export function packPlanarOpticalFaces(faces) {
  if(!Array.isArray(faces)||faces.length>48)throw RangeError('At most48 finite plane certificates');
  const bytes=new Uint8Array(3088),f=new Float32Array(bytes.buffer),u=new Uint32Array(bytes.buffer);u[0]=faces.length;
  faces.forEach((face,i)=>{
    if(!Object.hasOwn(faces,i)||!face||typeof face!=='object')throw TypeError('Dense plane certificates required');
    const c=vector(face.center),x=vector(face.tangentX),y=vector(face.tangentY),n=vector(face.normal);
    for(const axis of[x,y,n])if(Math.abs(dot(axis,axis)-1)>1e-5)throw RangeError('Unit plane axes required');
    if([dot(x,y),dot(x,n),dot(y,n)].some(v=>Math.abs(v)>1e-5))throw RangeError('Orthogonal plane axes required');
    const half=face.halfExtent;
    if(!Array.isArray(half)||half.length!==2||![0,1].every(j=>Object.hasOwn(half,j)&&Number.isFinite(half[j])&&Math.fround(half[j])>0&&Number.isFinite(Math.fround(half[j]))))throw RangeError('Positive finite face extents required');
    const bias=face.normalBias,tol=face.positionTolerance;
    if(!Number.isFinite(bias)||Math.abs(bias)>.05||!Number.isFinite(tol)||!(Math.fround(tol)>0)||tol>.01)throw RangeError('Explicit bounded bias/tolerance required');
    if(!c.every(Number.isFinite))throw RangeError('Plane position exceeds F32');
    f.set([...c,half[0],...x,half[1],...y,bias,...n,tol],4+i*16);
  });
  // Reject sparse arrays even when Array.forEach omitted their holes.
  for(let i=0;i<faces.length;i++)if(!Object.hasOwn(faces,i))throw TypeError('Dense plane certificates required');
  return bytes;
}
