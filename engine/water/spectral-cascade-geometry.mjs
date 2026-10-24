import {spectralCascadeDetailWindow,spectralCascadeDetailWindowSource} from './spectral-cascade-window.mjs';
import {waterCascadeSampleSource} from './spectral-cascade-sample.mjs';
import {extractUniqueFunction} from './wgsl-function-source.mjs';

/** Render LOD only. The unfiltered sampler remains the physical wave field. */
export function sampleSpectralCascadeGeometry(sampler,x,z,{center=[0,0],radius=0,phaseOffset=[0,0],capOrigin=[0,0,1,0]}={}){
  if(typeof sampler?.sampleBand!=='function'||typeof radius!=='number'||!Number.isFinite(radius)
    ||(radius!==0&&radius<512)||!Number.isFinite(Math.fround(radius))
    ||!Array.isArray(phaseOffset)||phaseOffset.length!==2||!phaseOffset.every(v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<512)
    ||!Array.isArray(capOrigin)||capOrigin.length!==4||!capOrigin.every(v=>typeof v==='number'&&Number.isFinite(v))
    ||Math.abs(capOrigin[0])>1||Math.abs(capOrigin[1])>1||capOrigin[2]<1/16||capOrigin[2]>1||Math.abs(capOrigin[3])>4096)
    throw RangeError('cascade geometry parameters');
  const displacement=[0,0,0],dx=[0,0,0],dz=[0,0,0];
  for(let band=0;band<3;band++){
    const w=spectralCascadeDetailWindow(band,x,z,center),v=sampler.sampleBand(band,x+phaseOffset[0],z+phaseOffset[1]);
    for(let axis=0;axis<3;axis++){
      displacement[axis]+=w.weight*v.displacement[axis];
      dx[axis]+=w.weight*v.dX[axis]+w.dx*v.displacement[axis];
      dz[axis]+=w.weight*v.dZ[axis]+w.dz*v.displacement[axis];
    }
  }
  const position=[x+displacement[0],displacement[1],z+displacement[2]];
  const tx=[1+dx[0],dx[1],dx[2]],tz=[dz[0],dz[1],1+dz[2]];
  position[1]+=capOrigin[3];
  if(radius>0){
    const sx=position[0]/radius,sz=position[2]/radius;
    const delta=2*(capOrigin[0]*position[0]+capOrigin[1]*position[2])+sx*position[0]+sz*position[2];
    const squared=capOrigin[2]**2-delta/radius;
    if(!(squared>0))throw RangeError('cascade geometry outside spherical cap');
    const root=Math.sqrt(squared);
    position[1]-=delta/(capOrigin[2]+root);
    tx[1]-=((capOrigin[0]+sx)*tx[0]+(capOrigin[1]+sz)*tx[2])/root;
    tz[1]-=((capOrigin[0]+sx)*tz[0]+(capOrigin[1]+sz)*tz[2])/root;
  }
  const crossed=[tz[1]*tx[2]-tz[2]*tx[1],tz[2]*tx[0]-tz[0]*tx[2],tz[0]*tx[1]-tz[1]*tx[0]];
  const length=Math.hypot(...crossed);
  if(![...position,...tx,...tz,...crossed,length].every(Number.isFinite))throw RangeError('cascade geometry nonfinite');
  return {position,normal:length>0?crossed.map(v=>v/length):[0,1,0],jacobian:crossed[1],tx,tz};
}

/** One shared mesh-center input prevents filtering and topology drifting apart. */
export function sampleSpectralCascadeMeshVertex(mesh,index,sampler,{meshCenter=[0,0],radius=0,phaseOffset=[0,0],capOrigin=[0,0,1,0]}={}){
  if(!(mesh?.positions instanceof Float32Array)||mesh.positions.length%2!==0
    ||!Number.isSafeInteger(index)||index<0||index>=mesh.positions.length/2)
    throw RangeError('cascade mesh vertex');
  spectralCascadeDetailWindow(0,0,0,meshCenter);
  return sampleSpectralCascadeGeometry(sampler,mesh.positions[index*2]+meshCenter[0],
    mesh.positions[index*2+1]+meshCenter[1],{center:meshCenter,radius,phaseOffset,capOrigin});
}

/** Diagnostic/admission oracle, not a per-frame CPU render loop. A positive
 * continuous displacement Jacobian does not certify deformed stitch triangles.
 */
export function inspectSpectralCascadeDeformation(mesh,positions){
  if(!(mesh?.indices instanceof Uint32Array)||mesh.indices.length<3||mesh.indices.length%3!==0
    ||!Number.isSafeInteger(mesh.vertexCount)||mesh.vertexCount<3
    ||!(positions instanceof Float32Array||positions instanceof Float64Array)
    ||positions.length!==mesh.vertexCount*3)throw RangeError('cascade deformed mesh');
  let inverted=0,nonfinite=0,firstInvalid=null;
  for(let i=0;i<mesh.indices.length;i+=3){
    const [a,b,c]=mesh.indices.subarray(i,i+3);
    if(a>=mesh.vertexCount||b>=mesh.vertexCount||c>=mesh.vertexCount)throw RangeError('cascade deformed indices');
    const ax=positions[a*3],az=positions[a*3+2],bx=positions[b*3],bz=positions[b*3+2],cx=positions[c*3],cz=positions[c*3+2];
    const values=[ax,az,bx,bz,cx,cz,positions[a*3+1],positions[b*3+1],positions[c*3+1]];
    const area=(bz-az)*(cx-ax)-(bx-ax)*(cz-az);
    const finite=values.every(Number.isFinite)&&Number.isFinite(area);
    if(!finite)nonfinite++;else if(!(area>0))inverted++;
    if((!finite||!(area>0))&&firstInvalid===null)firstInvalid=i/3;
  }
  return {valid:inverted===0&&nonfinite===0,inverted,nonfinite,firstInvalid};
}

// Caller owns waterCascadeFields binding, immutable frame origin and validity.
export const waterCascadeGeometrySource=waterCascadeSampleSource+spectralCascadeDetailWindowSource+/* wgsl */`
fn waterCascadeRenderSamplePhase(xz:vec2f,center:vec2f,phaseOffset:vec2f)->WaterCascadeSample{
  var result=WaterCascadeSample(vec3f(0.0),vec3f(0.0),vec3f(0.0));
  for(var cascade=0u;cascade<3u;cascade++){
    let w=waterCascadeDetailWindow(cascade,xz,center);
    let band=waterCascadeSampleBand(cascade,xz+phaseOffset);
    result.displacement+=w.x*band.displacement;
    result.dX+=w.x*band.dX+w.y*band.displacement;
    result.dZ+=w.x*band.dZ+w.z*band.displacement;
  }
  return result;
}
fn waterCascadeRenderSample(xz:vec2f,center:vec2f)->WaterCascadeSample{
  return waterCascadeRenderSamplePhase(xz,center,vec2f(0.0));
}
struct WaterCascadeVertex { position:vec3f, normal:vec3f, jacobian:f32, valid:u32 }
fn invalidWaterCascadeVertex()->WaterCascadeVertex{
  return WaterCascadeVertex(vec3f(0.0),vec3f(0.0,1.0,0.0),0.0,0u);
}
fn waterCascadeVertexChart(xz:vec2f,center:vec2f,radius:f32,phaseOffset:vec2f,capOrigin:vec4f)->WaterCascadeVertex{
  let sampled=waterCascadeRenderSamplePhase(xz,center,phaseOffset);
  var position=vec3f(xz.x,0.0,xz.y)+sampled.displacement;
  var tx=vec3f(1.0,0.0,0.0)+sampled.dX;
  var tz=vec3f(0.0,0.0,1.0)+sampled.dZ;
  position.y+=capOrigin.w;
  if(radius>0.0){
    let scaled=position.xz/radius;
    let delta=2.0*dot(capOrigin.xy,position.xz)+dot(scaled,position.xz);
    let squared=capOrigin.z*capOrigin.z-delta/radius;
    if(!(squared>0.0)){return invalidWaterCascadeVertex();}
    let root=sqrt(squared);
    position.y-=delta/(capOrigin.z+root);
    tx.y-=dot(capOrigin.xy+scaled,tx.xz)/root;
    tz.y-=dot(capOrigin.xy+scaled,tz.xz)/root;
  }
  let limit=vec3f(3.402823466e38);
  if(!all(abs(position)<=limit)||!all(abs(tx)<=limit)||!all(abs(tz)<=limit)){
    return invalidWaterCascadeVertex();
  }
  let crossed=cross(tz,tx);
  if(!all(abs(crossed)<=limit)){return invalidWaterCascadeVertex();}
  let scale=max(max(abs(crossed.x),abs(crossed.y)),abs(crossed.z));
  var normal=vec3f(0.0,1.0,0.0);
  if(scale>0.0){normal=normalize(crossed/scale);}
  return WaterCascadeVertex(position,normal,crossed.y,1u);
}
fn waterCascadeVertexPhase(xz:vec2f,center:vec2f,radius:f32,phaseOffset:vec2f)->WaterCascadeVertex{
  return waterCascadeVertexChart(xz,center,radius,phaseOffset,vec4f(0.0,0.0,1.0,0.0));
}
fn waterCascadeVertex(xz:vec2f,center:vec2f,radius:f32)->WaterCascadeVertex{
  return waterCascadeVertexPhase(xz,center,radius,vec2f(0.0));
}
fn waterCascadeMeshVertex(base:vec2f,meshCenter:vec2f,radius:f32)->WaterCascadeVertex{
  return waterCascadeVertex(base+meshCenter,meshCenter,radius);
}
fn waterCascadeTriangleValid(a:vec3f,b:vec3f,c:vec3f)->bool{
  let limit=vec3f(3.402823466e38);
  let area=(b.z-a.z)*(c.x-a.x)-(b.x-a.x)*(c.z-a.z);
  return all(abs(a)<=limit)&&all(abs(b)<=limit)&&all(abs(c)<=limit)
    &&area>0.0&&area<=3.402823466e38;
}
`;

/** Explicit surface-topology variant. The old upward-column path stays byte
 * identical; folded consumers must opt in together with producer admission.
 */
export function withFoldedTriangleValidation(source,foldedSurface=false){
  if(typeof foldedSurface!=='boolean')throw TypeError('folded triangle mode');
  if(!foldedSurface)return source;
  const prior=extractUniqueFunction(source,'waterCascadeTriangleValid');
  const oriented=/* wgsl */`fn waterCascadeTriangleValid(a:vec3f,b:vec3f,c:vec3f)->bool{
  let limit=vec3f(3.402823466e38);
  if(!all(abs(a)<=limit)||!all(abs(b)<=limit)||!all(abs(c)<=limit)){return false;}
  let normal=cross(b-a,c-a);
  return all(abs(normal)<=limit)&&max(abs(normal.x),max(abs(normal.y),abs(normal.z)))>0.0;
}`;
  return source.replace(prior,oriented);
}
