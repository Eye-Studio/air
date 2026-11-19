import { createFocusedSunShadowFrame } from './focused-sun-shadow-frame.mjs';

const dot=(a,b)=>a.reduce((sum,v,i)=>sum+v*b[i],0);
function vector(value,label) {
  const out=Array.isArray(value)||ArrayBuffer.isView(value)?Array.from(value):['x','y','z'].map(k=>value?.[k]);
  if(out.length!==3||!out.every(Number.isFinite))throw TypeError(`Finite ${label} vec3 required`);
  return out;
}

/** Shared host conversion. camPos is relative to view.renderOrigin, NOT an
 * absolute world point. Subtract JS/F64 origins BEFORE adding the small offset.
 * Returned Number[] is in the fixed mesh frame; no global f32 conversion. */
export function cameraLocalForSunShadow({anchor,axes,view}={}) {
  const origin=vector(view?.renderOrigin,'render origin'),base=vector(anchor,'anchor');
  const offset=vector(view?.camPos,'relative camera position');
  if(!Array.isArray(axes)||axes.length!==3)throw TypeError('Three fixed mesh axes required');
  const basis=axes.map(a=>vector(a,'mesh axis'));
  for(let i=0;i<3;i++)for(let j=0;j<3;j++)
    if(Math.abs(dot(basis[i],basis[j])-Number(i===j))>1e-8)throw RangeError('Orthonormal mesh axes required');
  const delta=origin.map((v,i)=>(v-base[i])+offset[i]);
  const result=basis.map(a=>dot(a,delta));
  if(!result.every(Number.isFinite))throw RangeError('Local camera arithmetic overflow');
  return result;
}

function localVector(value,label) {
  const out=Array.isArray(value)||ArrayBuffer.isView(value)?Array.from(value):[];
  if(out.length!==3||!out.every(v=>Number.isFinite(v)&&Math.abs(v)<=1e6))
    throw TypeError(`Finite local metre ${label} vec3 required, never global coordinates`);
  return out;
}

/** Caller performs world/anchor subtraction in F64 BEFORE this policy. Camera
 * is a Number array or Float64Array, never a globalF32 position. The mesh frame
 * stays fixed in the world. Entirely outside full AABB => no near map demand.
 * Clamp center, not radius, at edges to keep resolution stable there; a forest
 * smaller than the desired window uses its full extent on that axis. */
export function selectForestSunShadowReceiverBounds({bounds,cameraLocal,
  radiusMeters=24,verticalRadiusMeters=4}={}) {
  if(!Array.isArray(cameraLocal)&&!(cameraLocal instanceof Float64Array))
    throw TypeError('Camera must be mesh-local double precision');
  // A finite double camera can be arbitrarily far away during free flight.
  // Only mesh bounds must stay small; reject outside before fitting a matrix.
  const camera=vector(cameraLocal,'local camera'),min=localVector(bounds?.min,'bounds.min'),max=localVector(bounds?.max,'bounds.max');
  if(min.some((v,i)=>v>max[i]))throw RangeError('Ordered full shadow bounds required');
  for(const radius of [radiusMeters,verticalRadiusMeters])
    if(!Number.isFinite(radius)||radius<=0||radius>1e4)throw RangeError('Focus radii must be metres in (0,10000]');
  if(camera.some((v,i)=>v<min[i]||v>max[i]))return null;
  const low=[],high=[];
  for(let i=0;i<3;i++){
    const half=Math.min(i===1?verticalRadiusMeters:radiusMeters,(max[i]-min[i])/2);
    const center=Math.max(min[i]+half,Math.min(max[i]-half,camera[i]));
    low.push(Math.max(min[i],center-half));high.push(Math.min(max[i],center+half));
  }
  return {min:low,max:high};
}

/** Optional frame policy only: no draw culling, resource allocation or host
 * defaults. Full bounds (not interest) feed the helper and preserve full caster
 * Z. Return frame includes receiverBounds for inspection; null outside forest.
 * Submit ALL original indexed casters, including distant sunward geometry. */
export function createForestSunShadowFocusFrame({bounds,axes,worldSun,cameraLocal,
  radiusMeters=24,verticalRadiusMeters=4,paddingMeters=2,resolution=1024,pcfBorderTexels=1}={}) {
  const receiverBounds=selectForestSunShadowReceiverBounds({bounds,cameraLocal,radiusMeters,verticalRadiusMeters});
  if(receiverBounds===null)return null;
  return {...createFocusedSunShadowFrame({bounds,axes,worldSun,receiverBounds,paddingMeters,resolution,pcfBorderTexels}),receiverBounds};
}

function finiteLocalBounds(bounds,label){
  const min=Array.isArray(bounds?.min)||ArrayBuffer.isView(bounds?.min)?Array.from(bounds.min):null;
  const max=Array.isArray(bounds?.max)||ArrayBuffer.isView(bounds?.max)?Array.from(bounds.max):null;
  if(!min||!max||min.length!==3||max.length!==3||![...min,...max].every(Number.isFinite)
    ||min.some((v,i)=>v>max[i])||[...min,...max].some(v=>Math.abs(v)>1e6))
    throw TypeError(`Finite local metre ${label} AABB required`);
  return {min,max};
}

function packedLocalOffsets(offsets){
  if(!(offsets instanceof Float32Array)&&!Array.isArray(offsets)&&!(offsets instanceof Float64Array))
    throw TypeError('Packed local metre caster offsets required');
  const values=offsets instanceof Float32Array?offsets:Float32Array.from(offsets);
  if(values.length%3||values.length<3||values.length>16*3||!values.every(Number.isFinite)
    ||Array.from(values).some(v=>Math.abs(v)>1e6))
    throw RangeError('Near caster offsets require 1..16 finite local metre vec3');
  return values;
}

/** Clip-space half-extent guard: PCF border + half texel + optional margin.
 * Larger guard rejects less often (fail-open / keep casters). */
export function forestNearCascadeClipGuard({resolution=1024,pcfBorderTexels=1,clipMargin=0.01}={}){
  if(!Number.isInteger(resolution)||resolution<16||resolution>1024)
    throw RangeError('Near caster admission resolution must be 16..1024');
  if(!Number.isFinite(pcfBorderTexels)||pcfBorderTexels<1||pcfBorderTexels>resolution/8)
    throw RangeError('Near caster admission PCF border must be 1..resolution/8');
  if(!Number.isFinite(clipMargin)||clipMargin<0||clipMargin>0.5)
    throw RangeError('Near caster admission clipMargin must be in [0,0.5]');
  return Math.max(clipMargin,(pcfBorderTexels+0.5)*2/resolution,2**-19);
}

/** Project translated full-tree AABB corners through the focused light matrix.
 * Reject ONLY when every corner lies strictly outside the same clip XY side after
 * the conservative F32/PCF guard. Non-finite/unknown corners fail open (admit).
 * Far cascade and canonical no-instance paths never call this helper. */
export function admitForestNearCascadeCaster({matrix,treeBounds,offset,resolution=1024,
  pcfBorderTexels=1,clipMargin=0.01}={}){
  if(!(matrix instanceof Float32Array)&&!(matrix instanceof Float64Array)&&!Array.isArray(matrix))
    return Object.freeze({admitted:true,reason:'fail-open-matrix'});
  if(matrix.length!==16||!Array.from(matrix).every(Number.isFinite))
    return Object.freeze({admitted:true,reason:'fail-open-matrix'});
  let bounds,local;
  try{
    bounds=finiteLocalBounds(treeBounds,'treeBounds');
    local=localVector(offset,'caster offset');
  }catch{
    return Object.freeze({admitted:true,reason:'fail-open-bounds'});
  }
  let guard;
  try{guard=forestNearCascadeClipGuard({resolution,pcfBorderTexels,clipMargin});}
  catch{return Object.freeze({admitted:true,reason:'fail-open-guard'});}
  // Only the actual orthographic F32 depth ABI has a bounded rounding model here.
  if (!(matrix instanceof Float32Array) || matrix[3]!==0 || matrix[7]!==0 || matrix[11]!==0 || matrix[15]!==1)
    return Object.freeze({admitted:true,reason:'fail-open-non-affine'});
  const rounding = [0,1].map(row => {
    const magnitude = Math.abs(matrix[12+row]) + local.reduce((sum, offset, i) =>
      sum + Math.abs(matrix[4*i+row]) * (Math.max(Math.abs(bounds.min[i]),Math.abs(bounds.max[i]))+Math.abs(offset)),0);
    return magnitude >= 1e38 ? Infinity : magnitude * 16 * 2**-24;
  });
  if (!rounding.every(Number.isFinite)) return Object.freeze({admitted:true,reason:'fail-open-rounding'});
  let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
  for(let n=0;n<8;n++){
    const p=[
      ((n>>0)&1?bounds.max[0]:bounds.min[0])+local[0],
      ((n>>1)&1?bounds.max[1]:bounds.min[1])+local[1],
      ((n>>2)&1?bounds.max[2]:bounds.min[2])+local[2],
    ];
    const x=matrix[0]*p[0]+matrix[4]*p[1]+matrix[8]*p[2]+matrix[12];
    const y=matrix[1]*p[0]+matrix[5]*p[1]+matrix[9]*p[2]+matrix[13];
    const w=matrix[3]*p[0]+matrix[7]*p[1]+matrix[11]*p[2]+matrix[15];
    if(![x,y,w].every(Number.isFinite)||!(w>0))
      return Object.freeze({admitted:true,reason:'fail-open-clip'});
    const qx=x/w,qy=y/w;
    if(![qx,qy].every(Number.isFinite))
      return Object.freeze({admitted:true,reason:'fail-open-ndc'});
    minX=Math.min(minX,qx);maxX=Math.max(maxX,qx);
    minY=Math.min(minY,qy);maxY=Math.max(maxY,qy);
  }
  const limit=1+guard;
  if(minX>limit+rounding[0])return Object.freeze({admitted:false,reason:'outside+x'});
  if(maxX<-limit-rounding[0])return Object.freeze({admitted:false,reason:'outside-x'});
  if(minY>limit+rounding[1])return Object.freeze({admitted:false,reason:'outside+y'});
  if(maxY<-limit-rounding[1])return Object.freeze({admitted:false,reason:'outside-y'});
  return Object.freeze({admitted:true,reason:'overlaps'});
}

/** Compress an admission mask into contiguous firstInstance runs for the existing
 * instance offset buffer. No GPU buffer rewrite; caller issues drawIndexed runs. */
export function compressForestNearCascadeCasterRuns(admitted){
  if(!Array.isArray(admitted)&&!(admitted instanceof Uint8Array)&&!(admitted instanceof Uint8ClampedArray))
    throw TypeError('Boolean near-caster admission mask required');
  if(admitted.length<1||admitted.length>16)
    throw RangeError('Near caster admission mask admits 1..16 instances');
  const runs=[];
  for(let i=0;i<admitted.length;){
    if(!admitted[i]){i++;continue;}
    const firstInstance=i;
    while(i<admitted.length&&admitted[i])i++;
    runs.push(Object.freeze({firstInstance,instanceCount:i-firstInstance}));
  }
  return Object.freeze(runs);
}

/** Opt-in near-only plan over packed offsets. mode 'all' keeps the original draw;
 * 'none'/'subset' use firstInstance runs against the same offset buffer. */
export function planForestNearCascadeCasterAdmission({matrix,treeBounds,offsets,resolution=1024,
  pcfBorderTexels=1,clipMargin=0.01}={}){
  let packed;
  try{packed=packedLocalOffsets(offsets);}
  catch{return Object.freeze({mode:'all',admittedCount:0,instanceCount:0,runs:Object.freeze([]),
    mask:Object.freeze([]),reason:'fail-open-offsets'});}
  const instanceCount=packed.length/3;
  const mask=[];
  let admittedCount=0,failOpen=false;
  for(let i=0;i<instanceCount;i++){
    const decision=admitForestNearCascadeCaster({
      matrix,treeBounds,offset:[packed[i*3],packed[i*3+1],packed[i*3+2]],
      resolution,pcfBorderTexels,clipMargin,
    });
    if(decision.reason?.startsWith('fail-open'))failOpen=true;
    const keep=decision.admitted!==false;
    mask.push(keep);
    if(keep)admittedCount++;
  }
  if(failOpen||admittedCount===instanceCount)
    return Object.freeze({mode:'all',admittedCount:instanceCount,instanceCount,
      runs:Object.freeze([{firstInstance:0,instanceCount}]),mask:Object.freeze(mask),
      reason:failOpen?'fail-open':'all'});
  if(admittedCount===0)
    return Object.freeze({mode:'none',admittedCount:0,instanceCount,runs:Object.freeze([]),
      mask:Object.freeze(mask),reason:'none'});
  return Object.freeze({mode:'subset',admittedCount,instanceCount,
    runs:compressForestNearCascadeCasterRuns(mask),mask:Object.freeze(mask),reason:'subset'});
}

/** Apply opt-in near admission to a borrowed geometry list. Far callers must keep
 * the original list. Draws without nearCasterAdmission stay byte-identical. */
export function selectForestNearCascadeGeometry(geometry,nearFrame){
  const draws=Array.isArray(geometry)?geometry:[geometry];
  if(!nearFrame||nearFrame.enabled===false)return geometry;
  let changed=false;
  const out=draws.map(draw=>{
    if(draw?.nearCasterAdmission!==true)return draw;
    if(!(draw.instanceOffsets instanceof Float32Array)&&!Array.isArray(draw.instanceOffsets))
      return draw;
    if(!draw.treeBounds)return draw;
    const plan=planForestNearCascadeCasterAdmission({
      matrix:nearFrame.matrix,treeBounds:draw.treeBounds,offsets:draw.instanceOffsets,
      resolution:nearFrame.resolution??1024,
      pcfBorderTexels:nearFrame.pcfBorderTexels??1,
      clipMargin:draw.clipMargin??0.01,
    });
    if(plan.mode==='all')return draw;
    changed=true;
    return Object.freeze({...draw,instanceRuns:plan.runs,nearCasterPlan:plan});
  });
  return changed?out:geometry;
}
