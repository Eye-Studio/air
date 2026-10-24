import {jonswapShape,tmaDepthFactor,phaseFromSeed} from './wave-spectrum.mjs';

function positive(value,name){
  if(typeof value!=='number'||!Number.isFinite(value)||value<=0)throw RangeError(`spectral surface ${name}`);
  return value;
}
function finite(value,name){
  if(typeof value!=='number'||!Number.isFinite(value))throw RangeError(`spectral surface ${name}`);
  return value;
}
function frequency(index,size){return index<size/2?index:index-size;}
function validateSize(size){
  if(!Number.isSafeInteger(size)||size<4||size>1024||(size&(size-1))!==0)
    throw RangeError('spectral surface size must be a power of two in4..1024');
}

/** Random-phase directional JONSWAP/TMA, in the normalized inverse FFT convention. */
export function createSpectralSurfaceSeed(options={}){
  const {size}=options;
  validateSize(size);
  const patchLength=positive(Math.fround(positive(options.patchLength,'patchLength')),'f32 patchLength');
  const depth=positive(options.depth,'depth'),peakPeriod=positive(options.peakPeriod,'peakPeriod');
  const significantHeight=finite(options.significantHeight,'significantHeight');
  if(significantHeight<0)throw RangeError('spectral surface significantHeight');
  const gravity=positive(options.gravity??9.81,'gravity'),gamma=positive(options.peakEnhancement??3.3,'peakEnhancement');
  const seed=options.seed??1;
  if(!Number.isInteger(seed)||seed<0||seed>0xffffffff)throw RangeError('spectral surface seed');
  const waveNumberMin=options.waveNumberMin===undefined?0:options.waveNumberMin;
  const waveNumberMax=options.waveNumberMax===undefined?Infinity:options.waveNumberMax;
  if(typeof waveNumberMin!=='number'||!Number.isFinite(waveNumberMin)||waveNumberMin<0
    ||typeof waveNumberMax!=='number'||!(waveNumberMax>waveNumberMin))
    throw RangeError('spectral surface wave number band');
  const direction=options.direction??{x:1,z:0};
  const dx=finite(direction.x,'direction.x'),dz=finite(direction.z,'direction.z');
  const scale=Math.max(Math.abs(dx),Math.abs(dz));
  if(scale===0)throw RangeError('spectral surface direction');
  const length=Math.hypot(dx/scale,dz/scale),ux=(dx/scale)/length,uz=(dz/scale)/length;
  const data=new Float32Array(size*size*4),energies=new Float64Array(size*size);
  const dk=2*Math.PI/patchLength,peak=2*Math.PI/peakPeriod;
  let totalEnergy=0;
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    // Remove DC and Nyquist lines: odd displacement multipliers otherwise
    // cannot preserve conjugate symmetry at self-mirrored frequencies.
    if((x===0&&y===0)||x===size/2||y===size/2)continue;
    const index=y*size+x,kx=frequency(x,size)*dk,kz=frequency(y,size)*dk,k=Math.hypot(kx,kz);
    if(k<waveNumberMin||k>=waveNumberMax)continue;
    const kh=k*depth,th=Math.tanh(kh),omega=Math.sqrt(gravity*k*th);
    positive(Math.fround(omega),'f32 dispersion');
    data[4*index+2]=omega;
    const directional=Math.max(0,(kx*ux+kz*uz)/k)**4;
    const derivative=gravity*(th+kh*(1-th*th))/(2*omega);
    const energy=jonswapShape(omega,peak,gamma)*tmaDepthFactor(kh)*derivative/k*dk*dk*directional;
    if(!Number.isFinite(energy)||energy<0)throw RangeError('spectral surface energy');
    energies[index]=energy;totalEnergy+=energy;
  }
  const variance=(significantHeight/4)**2;
  if(!Number.isFinite(variance)||(significantHeight>0&&variance===0))throw RangeError('spectral surface variance');
  if(significantHeight>0&&(!(totalEnergy>0)||!Number.isFinite(totalEnergy)))throw RangeError('spectral surface unresolved spectrum');
  const normalization=significantHeight===0?0:size*size*Math.sqrt(variance/(2*totalEnergy));
  if(!Number.isFinite(normalization))throw RangeError('spectral surface normalization');
  for(let i=0;i<energies.length;i++){
    const amplitude=Math.sqrt(energies[i])*normalization,phase=phaseFromSeed(seed,i);
    data[4*i]=amplitude*Math.cos(phase);data[4*i+1]=amplitude*Math.sin(phase);
  }
  if(!data.every(Number.isFinite))throw RangeError('spectral surface f32 overflow');
  return Object.freeze({size,patchLength,depth,significantHeight,peakPeriod,gravity,seed,epoch:0,
    direction:Object.freeze({x:ux,z:uz}),data});
}

function validateSeedData(seed){
  validateSize(seed.size);
  if(!(seed.data instanceof Float32Array)||seed.data.length!==seed.size**2*4||!seed.data.every(Number.isFinite))
    throw RangeError('spectral surface seed data');
}

/** Rephase outside the frame loop (worker/native CPU), then upload once.
 * The GPU uses local elapsed time, never a large absolute world clock.
 */
export function rebaseSpectralSurfaceSeed(seed,epoch){
  validateSeedData(seed);finite(epoch,'epoch');
  const delta=epoch-finite(seed.epoch??0,'epoch');
  if(!Number.isFinite(delta))throw RangeError('spectral surface epoch delta');
  const data=seed.data.slice();
  for(let i=0;i<data.length;i+=4){
    const phase=seed.data[i+2]*delta,c=Math.cos(phase),s=Math.sin(phase);
    data[i]=seed.data[i]*c+seed.data[i+1]*s;
    data[i+1]=seed.data[i+1]*c-seed.data[i]*s;
  }
  if(!data.every(Number.isFinite))throw RangeError('spectral surface rebase overflow');
  return Object.freeze({...seed,epoch,data});
}

export function createSpectralSurfaceUniform(seed,{time=0,choppiness=1}={}){
  validateSize(seed.size);
  positive(seed.patchLength,'patchLength');finite(time,'time');finite(choppiness,'choppiness');
  const elapsed=time-finite(seed.epoch??0,'epoch');
  if(!Number.isFinite(elapsed)||Math.abs(elapsed)>16)throw RangeError('spectral surface clock requires rebase within16 seconds');
  if(choppiness<0||choppiness>1)throw RangeError('spectral surface choppiness must be0..1');
  const bytes=new Uint8Array(16),view=new DataView(bytes.buffer);
  view.setUint32(0,seed.size,true);view.setFloat32(4,elapsed,true);
  view.setFloat32(8,seed.patchLength,true);view.setFloat32(12,choppiness,true);
  for(const offset of [4,8,12])if(!Number.isFinite(view.getFloat32(offset,true)))throw RangeError('spectral surface f32 uniform');
  if(view.getFloat32(8,true)<=0)throw RangeError('spectral surface f32 patchLength');
  return bytes;
}

/** Three contiguous complex spectra: height, horizontal X, horizontal Z. */
export function referenceSpectralSurface(seed,options={}){
  const uniform=createSpectralSurfaceUniform(seed,options),view=new DataView(uniform.buffer);
  const time=view.getFloat32(4,true),choppiness=view.getFloat32(12,true),n=seed.size,count=n*n;
  validateSeedData(seed);
  const output=new Float64Array(count*6),dk=2*Math.PI/view.getFloat32(8,true);
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const i=y*n+x,other=((n-y)%n)*n+(n-x)%n;
    const ar=seed.data[i*4],ai=seed.data[i*4+1],br=seed.data[other*4],bi=seed.data[other*4+1];
    const phase=seed.data[i*4+2]*time,c=Math.cos(phase),s=Math.sin(phase);
    const real=(ar+br)*c+(ai+bi)*s,imag=(ai-bi)*c+(br-ar)*s;
    output[i*2]=real;output[i*2+1]=imag;
    const kx=frequency(x,n)*dk,kz=frequency(y,n)*dk,k=Math.hypot(kx,kz);
    if(k>0){
      output[2*count+2*i]=-choppiness*kx/k*imag;output[2*count+2*i+1]=choppiness*kx/k*real;
      output[4*count+2*i]=-choppiness*kz/k*imag;output[4*count+2*i+1]=choppiness*kz/k*real;
    }
  }
  if(!output.every(Number.isFinite))throw RangeError('spectral surface output nonfinite');
  return output;
}

export const spectralSurfaceSource=/* wgsl */`
struct SurfaceParameters { size:u32, time:f32, patchLength:f32, choppiness:f32 }
@group(0) @binding(0) var<storage,read> surfaceSeed:array<vec4<f32>>;
@group(0) @binding(1) var<storage,read_write> surfaceSpectrum:array<vec2<f32>>;
@group(0) @binding(2) var<uniform> surface:SurfaceParameters;
@compute @workgroup_size(64)
fn spectralSurfaceMain(@builtin(global_invocation_id) invocation:vec3<u32>){
  let i=invocation.x;
  let count=surface.size*surface.size;
  if(i>=count){return;}
  let x=i%surface.size;let y=i/surface.size;
  let opposite=((surface.size-y)%surface.size)*surface.size+(surface.size-x)%surface.size;
  let a=surfaceSeed[i];let b=surfaceSeed[opposite];
  let phase=a.z*surface.time;let c=cos(phase);let s=sin(phase);
  let h=vec2<f32>((a.x+b.x)*c+(a.y+b.y)*s,(a.y-b.y)*c+(b.x-a.x)*s);
  let k=vec2<f32>(f32(i32(x)-select(0,i32(surface.size),x>=surface.size/2u)),
    f32(i32(y)-select(0,i32(surface.size),y>=surface.size/2u)));
  let magnitude=length(k);
  var direction=vec2<f32>(0.0);
  if(magnitude>0.0){direction=k/magnitude;}
  let displacement=vec2<f32>(-h.y,h.x)*surface.choppiness;
  surfaceSpectrum[i]=h;
  surfaceSpectrum[count+i]=displacement*direction.x;
  surfaceSpectrum[2u*count+i]=displacement*direction.y;
}
`;
