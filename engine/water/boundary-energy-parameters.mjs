import { packSurfaceEnergyParameters } from './surface-energy-reference.mjs';

/** Shared64B fluid/solid force ABI; counts include both phase prefixes. */
export function packBoundaryEnergyParameters(countF, countB, options) {
  if (![countF,countB].every(n=>Number.isInteger(n)&&n>=0&&n<=512))
    throw RangeError('boundary energy counts');
  const {spacing,epsilon=0.05,maxVisits=512,gammaFV,gammaFB,gammaBV,gammaBF}=options;
  const packed=packSurfaceEnergyParameters(countF+countB,{spacing,epsilon,maxVisits,mass:1,sigma:gammaFV});
  if(countF+countB>maxVisits)throw RangeError('boundary energy visit budget');
  const gamma=[gammaFV,gammaFB,gammaBV,gammaBF].map(v=>{
    if(typeof v!=='number'||!Number.isFinite(v))throw TypeError('boundary energy gamma');
    if(v<0||!Number.isFinite(Math.fround(v)))throw RangeError('boundary energy gamma');
    return Math.fround(v);
  });
  const words=new Uint32Array(16),floats=new Float32Array(words.buffer);
  words.set([countF,countB,maxVisits,0]);
  const p=new Float32Array(packed.buffer);
  floats.set([p[4],p[7],0,0],4);floats.set(gamma,8);
  return words;
}
