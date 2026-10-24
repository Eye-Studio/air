import {createWaterInverseFFTPlan} from './inverse-fft.mjs';
import {createSpectralSurfaceUniform} from './spectral-surface.mjs';
import {computeWaterSurfaceAmplitudeBound} from './surface-amplitude-bound.mjs';

/** Own the immutable frame input before any asynchronous GPU work. */
export function snapshotWaterSurfaceSeed(seed){
  const plan=createWaterInverseFFTPlan(seed?.size),count=plan.size**2;
  if(plan.size<4||!(seed.data instanceof Float32Array)||seed.data.length!==4*count
    ||!seed.data.every(Number.isFinite)||!Number.isFinite(seed.epoch??0))throw RangeError('surface renderer seed');
  for(let y=0;y<plan.size;y++)for(let x=0;x<plan.size;x++){
    const i=y*plan.size+x,other=((plan.size-y)%plan.size)*plan.size+(plan.size-x)%plan.size;
    const a=seed.data[4*i],b=seed.data[4*i+1],omega=seed.data[4*i+2];
    if(omega<0||omega!==seed.data[4*other+2]||seed.data[4*i+3]!==0
      ||(((x===0&&y===0)||x===plan.size/2||y===plan.size/2)&&(a!==0||b!==0)))
      throw RangeError('surface renderer seed symmetry');
  }
  const bound=computeWaterSurfaceAmplitudeBound(seed);
  const copy=Object.freeze({...seed,epoch:seed.epoch??0,data:seed.data.slice()});
  createSpectralSurfaceUniform(copy,{time:copy.epoch});
  if(!Number.isFinite(bound)||!Number.isFinite(Math.fround(4*bound*count)))throw RangeError('surface renderer amplitude overflow');
  return {seed:copy,plan,bound};
}
