function resolution(value,min=2){
  if(!Number.isSafeInteger(value)||value<min||value>1024||(value&(value-1))!==0)
    throw RangeError('water surface mesh resolution');
  return value;
}
function dimensions(size,patchLength,radius){
  resolution(size,4);
  if(typeof patchLength!=='number'||!Number.isFinite(patchLength)||patchLength<=0
    ||!Number.isFinite(Math.fround(patchLength))||Math.fround(patchLength)<=0)
    throw RangeError('water surface mesh patchLength');
  if(typeof radius!=='number'||!Number.isFinite(radius)||radius<0
    ||(radius>0&&radius<patchLength)||!Number.isFinite(Math.fround(radius)))
    throw RangeError('water surface mesh radius');
}

/** Static topology, reusable across wave frames. Local X/Z, front face points up. */
export function createWaterSurfaceGrid(meshResolution){
  const r=resolution(meshResolution),indices=new Uint32Array(6*r*r);
  let at=0;
  for(let z=0;z<r;z++)for(let x=0;x<r;x++){
    const a=z*(r+1)+x,b=a+1,c=a+r+1,d=c+1;
    indices.set([a,c,b,b,c,d],at);at+=6;
  }
  return Object.freeze({resolution:r,vertexCount:(r+1)**2,indices});
}

/** CPU/reference sampler. Borrows a read-only field view; never maps GPU fields per frame. */
export function createWaterSurfaceSampler({size,patchLength,fields,radius=0}={}){
  dimensions(size,patchLength,radius);
  const count=size*size;
  if(!(fields instanceof Float32Array||fields instanceof Float64Array)||fields.length!==6*count
    ||!fields.every(Number.isFinite))throw RangeError('water surface mesh fields');
  const read=(field,x,z)=>fields[2*(field*count+((z+size)%size)*size+(x+size)%size)];
  const spacing=patchLength/size;
  return Object.freeze({sample(x,z,{meshResolution=size}={}){
    const r=resolution(meshResolution);
    if(r>size||size%r!==0||!Number.isSafeInteger(x)||!Number.isSafeInteger(z)||x<0||z<0||x>r||z>r)
      throw RangeError('water surface mesh vertex');
    const ix=(x*(size/r))%size,iz=(z*(size/r))%size;
    const px=(x/r-.5)*patchLength+read(1,ix,iz),pz=(z/r-.5)*patchLength+read(2,ix,iz);
    const derivative=(field,axis)=>(axis===0
      ?read(field,ix+1,iz)-read(field,ix-1,iz)
      :read(field,ix,iz+1)-read(field,ix,iz-1))/(2*spacing);
    const tx=[1+derivative(1,0),derivative(0,0),derivative(2,0)];
    const tz=[derivative(1,1),derivative(0,1),1+derivative(2,1)];
    let py=read(0,ix,iz);
    if(radius>0){
      const r2=px*px+pz*pz,root=Math.sqrt(radius*radius-r2);
      if(!(root>0)||!Number.isFinite(root))throw RangeError('water surface mesh outside spherical cap');
      py-=r2/(radius+root);
      tx[1]+=(-px*tx[0]-pz*tx[2])/root;
      tz[1]+=(-px*tz[0]-pz*tz[2])/root;
    }
    const normal=[tz[1]*tx[2]-tz[2]*tx[1],tz[2]*tx[0]-tz[0]*tx[2],tz[0]*tx[1]-tz[1]*tx[0]];
    const jacobian=normal[1],length=Math.hypot(...normal);
    if(![px,py,pz,jacobian,length].every(Number.isFinite))throw RangeError('water surface mesh nonfinite');
    return {position:[px,py,pz],normal:length>0?normal.map(v=>v/length):[0,1,0],jacobian};
  }});
}

export function createWaterSurfaceMeshUniform({size,meshResolution=size,patchLength,radius=0}={}){
  dimensions(size,patchLength,radius);const r=resolution(meshResolution);
  if(r>size||size%r!==0)throw RangeError('water surface mesh LOD');
  const bytes=new Uint8Array(16),view=new DataView(bytes.buffer);
  view.setUint32(0,size,true);view.setUint32(4,r,true);
  view.setFloat32(8,patchLength,true);view.setFloat32(12,radius,true);
  return bytes;
}

// The renderer supplies only a local patch-to-camera transform. No absolute
// planet coordinates enter these f32 geometry calculations.
export const waterSurfaceMeshSource=/* wgsl */`
struct WaterSurfaceMeshParameters { size:u32, resolution:u32, patchLength:f32, radius:f32 }
struct WaterSurfaceVertex { position:vec3<f32>, normal:vec3<f32>, jacobian:f32, valid:u32 }
@group(0) @binding(0) var<storage,read> waterSurfaceFields:array<vec2<f32>>;
@group(0) @binding(2) var<uniform> waterSurfaceMesh:WaterSurfaceMeshParameters;
fn waterSurfaceField(field:u32,x:u32,z:u32)->f32{
  let n=waterSurfaceMesh.size;
  return waterSurfaceFields[field*n*n+(z%n)*n+x%n].x;
}
fn invalidWaterSurfaceVertex()->WaterSurfaceVertex{
  return WaterSurfaceVertex(vec3<f32>(0.0),vec3<f32>(0.0,1.0,0.0),0.0,0u);
}
fn waterSurfaceDisplacedPosition(base:vec2f,height:f32,displacement:vec2f)->vec4f{
  var p=vec3f(base.x+displacement.x,height,base.y+displacement.y);
  if(waterSurfaceMesh.radius>0.0){
    let radius=waterSurfaceMesh.radius;
    let scaled=p.xz/radius;let ratio=dot(scaled,scaled);
    if(!(ratio<1.0)){return vec4f(0.0);}
    let root=radius*sqrt(1.0-ratio);
    p.y-=dot(scaled,p.xz)/(1.0+root/radius);
  }
  if(!all(abs(p)<=vec3f(3.402823466e38))){return vec4f(0.0);}
  return vec4f(p,1.0);
}
fn waterSurfaceVertex(vertexIndex:u32)->WaterSurfaceVertex{
  let n=waterSurfaceMesh.size;let r=waterSurfaceMesh.resolution;
  let grid=vec2<u32>(vertexIndex%(r+1u),vertexIndex/(r+1u));
  let cell=grid*(n/r);
  let x=cell.x%n;let z=cell.y%n;
  let spacing=waterSurfaceMesh.patchLength/f32(n);
  let left=(x+n-1u)%n;let right=(x+1u)%n;
  let back=(z+n-1u)%n;let front=(z+1u)%n;
  let base=(vec2<f32>(grid)/f32(r)-vec2<f32>(0.5))*waterSurfaceMesh.patchLength;
  let displaced=waterSurfaceDisplacedPosition(base,waterSurfaceField(0u,x,z),
    vec2f(waterSurfaceField(1u,x,z),waterSurfaceField(2u,x,z)));
  if(displaced.w==0.0){return invalidWaterSurfaceVertex();}
  let p=displaced.xyz;
  var tx=vec3<f32>(1.0+(waterSurfaceField(1u,right,z)-waterSurfaceField(1u,left,z))/(2.0*spacing),
    (waterSurfaceField(0u,right,z)-waterSurfaceField(0u,left,z))/(2.0*spacing),
    (waterSurfaceField(2u,right,z)-waterSurfaceField(2u,left,z))/(2.0*spacing));
  var tz=vec3<f32>((waterSurfaceField(1u,x,front)-waterSurfaceField(1u,x,back))/(2.0*spacing),
    (waterSurfaceField(0u,x,front)-waterSurfaceField(0u,x,back))/(2.0*spacing),
    1.0+(waterSurfaceField(2u,x,front)-waterSurfaceField(2u,x,back))/(2.0*spacing));
  if(waterSurfaceMesh.radius>0.0){
    let radius=waterSurfaceMesh.radius;
    let scaled=p.xz/radius;let ratio=dot(scaled,scaled);
    if(!(ratio<1.0)){return invalidWaterSurfaceVertex();}
    let root=radius*sqrt(1.0-ratio);
    tx.y+=(-p.x*tx.x-p.z*tx.z)/root;
    tz.y+=(-p.x*tz.x-p.z*tz.z)/root;
  }
  let finiteLimit=vec3<f32>(3.402823466e38);
  if(!all(abs(p)<=finiteLimit)||!all(abs(tx)<=finiteLimit)||!all(abs(tz)<=finiteLimit)){
    return invalidWaterSurfaceVertex();
  }
  let crossed=cross(tz,tx);let scale=max(max(abs(crossed.x),abs(crossed.y)),abs(crossed.z));
  if(!all(abs(crossed)<=finiteLimit)){return invalidWaterSurfaceVertex();}
  var normal=vec3<f32>(0.0,1.0,0.0);
  if(scale>0.0){normal=normalize(crossed/scale);}
  return WaterSurfaceVertex(p,normal,crossed.y,1u);
}
`;

// Only use after a same-generation leaf proves all full vertices valid. This
// reconstructs the identical positions without unused normal/derivative work.
export const waterSurfacePositionSource=/* wgsl */`
fn waterSurfacePosition(vertexIndex:u32)->vec4f{
  let n=waterSurfaceMesh.size;let r=waterSurfaceMesh.resolution;
  let grid=vec2<u32>(vertexIndex%(r+1u),vertexIndex/(r+1u));
  let cell=grid*(n/r);
  let x=cell.x%n;let z=cell.y%n;
  let base=(vec2<f32>(grid)/f32(r)-vec2<f32>(0.5))*waterSurfaceMesh.patchLength;
  return waterSurfaceDisplacedPosition(base,waterSurfaceField(0u,x,z),
    vec2f(waterSurfaceField(1u,x,z),waterSurfaceField(2u,x,z)));
}
`;
