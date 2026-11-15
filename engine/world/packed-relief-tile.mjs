import {createPackedReliefTileSampler} from './packed-relief-tile-sampler.mjs';

const STENCILS=Object.freeze({centroid:Object.freeze([[1/3,1/3,1/3]]),
  'centroid-edges':Object.freeze([[1/3,1/3,1/3],[.5,.5,0],[0,.5,.5],[.5,0,.5]])});
for(const stencil of Object.values(STENCILS))for(const weights of stencil)Object.freeze(weights);

/** OFF composed-field geometry preparation; sampled residuals are not certificates. */
export function buildPackedReliefTile({surface,frame,latitude,longitude,
  latitudeSegments=16,longitudeSegments=16,maxIterations=12,tolerance=1e-4,maxLocalMeters=65536,interiorStencil='centroid'}={}){
  const w=longitudeSegments,h=latitudeSegments;
  if(![w,h].every(n=>Number.isSafeInteger(n)&&n>=1&&n<=256)||2*w*h>131072)
    throw RangeError('Bounded tile work required');
  if(!Object.hasOwn(STENCILS,interiorStencil))throw RangeError('Known interior sample stencil required');
  const stencil=STENCILS[interiorStencil];
  const sampler=createPackedReliefTileSampler({surface,frame,latitude,longitude,maxIterations,tolerance,maxLocalMeters});
  const {anchor,axes}=sampler.frame,lat=sampler.latitude,lon=sampler.longitude,vertices=(w+1)*(h+1);
  let maxInteriorResidual=0,interiorSquareSum=0;
  const positions=new Float64Array(vertices*3),normals=new Float32Array(vertices*3),sums=new Float64Array(vertices*3);
  const uvs=new Float32Array(vertices*2),indices=new Uint32Array(w*h*6);
  for(let y=0;y<=h;y++)for(let x=0;x<=w;x++){
    const latitude=lat[1]-(lat[1]-lat[0])*y/h,longitude=lon[0]+(lon[1]-lon[0])*x/w;
    const local=sampler.sample(x/w,y/h),i=y*(w+1)+x;
    positions.set(local,i*3);
    uvs[i*2]=(longitude+180)/360;uvs[i*2+1]=(90-latitude)/180;
  }
  let next=0;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const a=y*(w+1)+x,b=a+1,c=a+w+1,d=c+1;indices.set([a,c,b,b,c,d],next);next+=6;
  }
  for(let t=0;t<indices.length;t+=3){
    const ids=Array.from(indices.subarray(t,t+3)),a=ids[0]*3,b=ids[1]*3,c=ids[2]*3;
    const u=[0,1,2].map(k=>positions[b+k]-positions[a+k]),v=[0,1,2].map(k=>positions[c+k]-positions[a+k]);
    const n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
    if(!(Math.hypot(...n)>0))throw RangeError('Collapsed composed terrain triangle');
    for(const id of ids)for(let k=0;k<3;k++)sums[id*3+k]+=n[k];
    for(const weight of stencil){
      const local=[0,1,2].map(k=>positions[a+k]*weight[0]+positions[b+k]*weight[1]+positions[c+k]*weight[2]);
      const residual=sampler.residual(local);
      maxInteriorResidual=Math.max(maxInteriorResidual,Math.abs(residual));interiorSquareSum+=residual*residual;
    }
  }
  for(let i=0;i<vertices;i++){
    const n=Array.from(sums.subarray(i*3,i*3+3)),length=Math.hypot(...n);
    if(!(length>0&&Number.isFinite(length)))throw RangeError('Invalid composed terrain normal');
    for(let k=0;k<3;k++)normals[i*3+k]=n[k]/length;
  }
  const stats=sampler.statistics();
  return Object.freeze({mesh:{positions,normals,uvs,indices},
    frame:Object.freeze({anchor:Object.freeze(anchor),axes:Object.freeze(axes.map(Object.freeze))}),
    metadata:Object.freeze({latitude:Object.freeze(lat),longitude:Object.freeze(lon),latitudeSegments:h,longitudeSegments:w,
      vertexCount:vertices,triangleCount:indices.length/3,sampleCalls:stats.sampleCalls,maxIterationsUsed:stats.maxIterationsUsed,
      maxVertexFieldResidualMeters:stats.maxVertexFieldResidualMeters,vertexToleranceMeters:tolerance,metersPerUnit:1,
      interiorStencil,interiorSampleCount:indices.length/3*stencil.length,maxSampledInteriorResidualMeters:maxInteriorResidual,
      rmsSampledInteriorResidualMeters:Math.sqrt(interiorSquareSum/(indices.length/3*stencil.length)),
      referenceOnly:true,runtimeAdmitted:false,gpuCertified:false,interiorErrorCertified:false,
      scope:'F64 composed reference vertices and area-weighted mesh normals; not continuous scalar-field, root, raster, shadow or physics equivalence.'})});
}
