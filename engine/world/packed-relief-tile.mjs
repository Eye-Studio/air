const vector=v=>Array.isArray(v)&&v.length===3&&Array.from(v).every(Number.isFinite);
const dot=(a,b)=>a.reduce((s,v,k)=>s+v*b[k],0);
const radians=Math.PI/180;
const STENCILS=Object.freeze({centroid:Object.freeze([[1/3,1/3,1/3]]),
  'centroid-edges':Object.freeze([[1/3,1/3,1/3],[.5,.5,0],[0,.5,.5],[.5,0,.5]])});
for(const stencil of Object.values(STENCILS))for(const weights of stencil)Object.freeze(weights);

/** OFF composed-field geometry preparation. A vertex residual is NOT an
 * interior triangle error bound, complete caster coverage or runtime admission. */
export function buildPackedReliefTile({surface,frame,latitude,longitude,
  latitudeSegments=16,longitudeSegments=16,maxIterations=12,tolerance=1e-4,maxLocalMeters=65536,interiorStencil='centroid'}={}){
  if(typeof surface?.samplePosition!=='function'||surface.referenceOnly!==true||surface.runtimeAdmitted!==false)
    throw TypeError('Explicit reference surface required');
  if(!vector(frame?.cameraPosition)||!vector(frame?.bodyCenter)||!Number.isFinite(frame.bodyRadius)
    ||frame.bodyRadius<1e5||!Number.isFinite(frame.cameraHeight)||!(frame.bodyRadius+frame.cameraHeight>0))
    throw RangeError('Finite packed terrain frame required');
  const interval=(v,min,max)=>Array.isArray(v)&&v.length===2&&Array.from(v).every(Number.isFinite)
    &&v[0]<v[1]&&v[0]>=min&&v[1]<=max;
  if(!interval(latitude,-85,85)||!interval(longitude,-180,180)
    ||longitude[1]-longitude[0]>=180)throw RangeError('Nonpolar nonwrapping geographic tile required');
  const w=longitudeSegments,h=latitudeSegments;
  if(![w,h].every(n=>Number.isSafeInteger(n)&&n>=1&&n<=256)||2*w*h>131072
    ||!Number.isSafeInteger(maxIterations)||maxIterations<1||maxIterations>32
    ||!Number.isFinite(tolerance)||tolerance<1e-7||tolerance>1e-3
    ||!Number.isFinite(maxLocalMeters)||maxLocalMeters<=0||maxLocalMeters>65536)
    throw RangeError('Bounded tile work and residual policy required');
  if(!['centroid','centroid-edges'].includes(interiorStencil))throw RangeError('Known interior sample stencil required');
  const stencil=STENCILS[interiorStencil];
  const context=Object.freeze({cameraPosition:Object.freeze(frame.cameraPosition.slice()),bodyCenter:Object.freeze(frame.bodyCenter.slice()),
    bodyRadius:frame.bodyRadius,cameraHeight:frame.cameraHeight});
  const lat=latitude.slice(),lon=longitude.slice(),sample=surface.samplePosition.bind(surface);
  const radial=context.cameraPosition.map((v,k)=>v-context.bodyCenter[k]),length=Math.hypot(...radial);
  if(!(length>0&&Number.isFinite(length)))throw RangeError('Nonzero packed camera radial vector required');
  const up=radial.map(v=>v/length),center=context.cameraPosition.map((v,k)=>v-up[k]*(context.bodyRadius+context.cameraHeight));
  let calls=0,maxResidual=0,iterationsUsed=0,maxInteriorResidual=0,interiorSquareSum=0;
  function solve(phi,lambda){
    const p=phi*radians,l=lambda*radians,direction=[Math.cos(p)*Math.sin(l),Math.sin(p),Math.cos(p)*Math.cos(l)];
    let height=0;
    for(let iteration=1;iteration<=maxIterations;iteration++){
      const position=center.map((v,k)=>v+direction[k]*(context.bodyRadius+height));
      const result=sample(position,context);calls++;
      if(!Number.isFinite(result?.field))throw RangeError('Nonfinite composed surface residual');
      if(Math.abs(result.field)<=tolerance){
        maxResidual=Math.max(maxResidual,Math.abs(result.field));iterationsUsed=Math.max(iterationsUsed,iteration);
        return position;
      }
      height-=result.field;
      if(!Number.isFinite(height)||Math.abs(height)>1e5)throw RangeError('Unsupported radial surface iterate');
    }
    throw RangeError('Composed terrain vertex did not converge');
  }
  const phi=(lat[0]+lat[1])/2*radians,lambda=(lon[0]+lon[1])/2*radians;
  const axes=[[Math.cos(lambda),0,-Math.sin(lambda)],
    [Math.cos(phi)*Math.sin(lambda),Math.sin(phi),Math.cos(phi)*Math.cos(lambda)],
    [Math.sin(phi)*Math.sin(lambda),-Math.cos(phi),Math.sin(phi)*Math.cos(lambda)]];
  const anchor=solve((lat[0]+lat[1])/2,(lon[0]+lon[1])/2),vertices=(w+1)*(h+1);
  const positions=new Float64Array(vertices*3),normals=new Float32Array(vertices*3),sums=new Float64Array(vertices*3);
  const uvs=new Float32Array(vertices*2),indices=new Uint32Array(w*h*6);
  for(let y=0;y<=h;y++)for(let x=0;x<=w;x++){
    const latitude=lat[1]-(lat[1]-lat[0])*y/h,longitude=lon[0]+(lon[1]-lon[0])*x/w;
    const position=solve(latitude,longitude),delta=position.map((v,k)=>v-anchor[k]),i=y*(w+1)+x;
    for(let k=0;k<3;k++){
      const local=dot(delta,axes[k]);if(!Number.isFinite(local)||Math.abs(local)>maxLocalMeters)
        throw RangeError('Tile exceeds local geometry extent');positions[i*3+k]=local;
    }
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
      const point=anchor.map((v,k)=>v+axes.reduce((sum,axis,j)=>sum+axis[k]*local[j],0));
      const residual=sample(point,context)?.field;calls++;
      if(!Number.isFinite(residual))throw RangeError('Nonfinite triangle interior residual');
      maxInteriorResidual=Math.max(maxInteriorResidual,Math.abs(residual));interiorSquareSum+=residual*residual;
    }
  }
  for(let i=0;i<vertices;i++){
    const n=Array.from(sums.subarray(i*3,i*3+3)),length=Math.hypot(...n);
    if(!(length>0&&Number.isFinite(length)))throw RangeError('Invalid composed terrain normal');
    for(let k=0;k<3;k++)normals[i*3+k]=n[k]/length;
  }
  return Object.freeze({mesh:{positions,normals,uvs,indices},
    frame:Object.freeze({anchor:Object.freeze(anchor),axes:Object.freeze(axes.map(Object.freeze))}),
    metadata:Object.freeze({latitude:Object.freeze(lat),longitude:Object.freeze(lon),latitudeSegments:h,longitudeSegments:w,
      vertexCount:vertices,triangleCount:indices.length/3,sampleCalls:calls,maxIterationsUsed:iterationsUsed,
      maxVertexFieldResidualMeters:maxResidual,vertexToleranceMeters:tolerance,metersPerUnit:1,
      interiorStencil,interiorSampleCount:indices.length/3*stencil.length,maxSampledInteriorResidualMeters:maxInteriorResidual,
      rmsSampledInteriorResidualMeters:Math.sqrt(interiorSquareSum/(indices.length/3*stencil.length)),
      referenceOnly:true,runtimeAdmitted:false,gpuCertified:false,interiorErrorCertified:false,
      scope:'F64 composed reference vertices and area-weighted mesh normals; not continuous scalar-field, root, raster, shadow or physics equivalence.'})});
}
