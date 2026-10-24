const SIZE=256;
const COUNT=SIZE*SIZE;
const PATCH_LENGTHS=Object.freeze([512,128,16]);
const LOCAL_LIMIT=1e6;

function coordinates(x,z){
  if(![x,z].every(v=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=LOCAL_LIMIT))
    throw RangeError('spectral cascade local coordinates');
}

/** Borrows three read-only spatial buffers: height, dispX, dispZ complex fields.
 * Local XZ/displacement are meters; derivatives are displacement per meter.
 * Callers keep the validated buffers finite and immutable for the sampling lease.
 */
export function createSpectralCascadeSampler({fields}={}){
  if(!Array.isArray(fields)||fields.length!==3||!fields.every(field=>
    (field instanceof Float32Array||field instanceof Float64Array)
    &&field.length===6*COUNT&&field.every(Number.isFinite)))
    throw RangeError('spectral cascade fields');
  const buffers=fields.slice();
  function sampleBand(index,x,z){
    if(!Number.isInteger(index)||index<0||index>=3)throw RangeError('spectral cascade index');
    coordinates(x,z);
    const patch=PATCH_LENGTHS[index],scale=SIZE/patch;
    // Reduce before adding the half-patch origin; negative coordinates wrap forward.
    const gx=(x/patch-Math.floor(x/patch)+.5)*SIZE;
    const gz=(z/patch-Math.floor(z/patch)+.5)*SIZE;
    const ix=Math.floor(gx),iz=Math.floor(gz),u=gx-ix,v=gz-iz;
    const displacement=[],dX=[],dZ=[],buffer=buffers[index];
    for(const field of [1,0,2]){
      const read=(dx,dz)=>buffer[2*(field*COUNT+((iz+dz)%SIZE)*SIZE+(ix+dx)%SIZE)];
      const a=read(0,0),b=read(1,0),c=read(0,1),d=read(1,1);
      displacement.push((1-v)*((1-u)*a+u*b)+v*((1-u)*c+u*d));
      dX.push(((1-v)*(b-a)+v*(d-c))*scale);
      dZ.push(((1-u)*(c-a)+u*(d-b))*scale);
    }
    if(![...displacement,...dX,...dZ].every(Number.isFinite))
      throw RangeError('spectral cascade nonfinite sample');
    return {displacement,dX,dZ};
  }
  return Object.freeze({sampleBand,sample(x,z){
    const result={displacement:[0,0,0],dX:[0,0,0],dZ:[0,0,0]};
    for(let index=0;index<3;index++){
      const band=sampleBand(index,x,z);
      for(const key of ['displacement','dX','dZ'])
        for(let axis=0;axis<3;axis++)result[key][axis]+=band[key][axis];
    }
    if(!Object.values(result).flat().every(Number.isFinite))
      throw RangeError('spectral cascade nonfinite sum');
    return result;
  }});
}

// Caller declares waterCascadeFields: array<vec2f> in one read-only storage buffer.
// Three bands, each three contiguous complex fields; only the real lanes are sampled.
// Preconditions: finite physical fields, cascade < 3, finite local abs(xz) <= 1e6.
export const waterCascadeSampleSource=/* wgsl */`
struct WaterCascadeSample { displacement:vec3f, dX:vec3f, dZ:vec3f }
fn waterCascadeField(cascade:u32,cell:vec2u)->vec3f{
  let base=cascade*196608u+(cell.y%256u)*256u+cell.x%256u;
  return vec3f(waterCascadeFields[base+65536u].x,
    waterCascadeFields[base].x,waterCascadeFields[base+131072u].x);
}
fn waterCascadeSampleBand(cascade:u32,xz:vec2f)->WaterCascadeSample{
  var patchLength=512.0;
  if(cascade==1u){patchLength=128.0;}
  if(cascade==2u){patchLength=16.0;}
  let periodic=xz/patchLength-floor(xz/patchLength);
  let grid=(periodic+vec2f(0.5))*256.0;
  let cell=vec2u(floor(grid));
  let f=fract(grid);
  let a=waterCascadeField(cascade,cell);
  let b=waterCascadeField(cascade,cell+vec2u(1u,0u));
  let c=waterCascadeField(cascade,cell+vec2u(0u,1u));
  let d=waterCascadeField(cascade,cell+vec2u(1u,1u));
  // Exact local bilinear derivatives, not centered differences or identity tangents.
  return WaterCascadeSample(mix(mix(a,b,f.x),mix(c,d,f.x),f.y),
    mix(b-a,d-c,f.y)*(256.0/patchLength),mix(c-a,d-b,f.x)*(256.0/patchLength));
}
fn waterCascadeSample(xz:vec2f)->WaterCascadeSample{
  var result=WaterCascadeSample(vec3f(0.0),vec3f(0.0),vec3f(0.0));
  for(var cascade=0u;cascade<3u;cascade++){
    let band=waterCascadeSampleBand(cascade,xz);
    result.displacement+=band.displacement;
    result.dX+=band.dX;
    result.dZ+=band.dZ;
  }
  return result;
}
`;
