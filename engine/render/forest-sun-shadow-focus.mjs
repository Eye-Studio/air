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
