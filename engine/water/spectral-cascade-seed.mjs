import {createSpectralSurfaceSeed} from './spectral-surface.mjs';
import {jonswapShape,tmaDepthFactor,solveDispersionWaveNumber} from './wave-spectrum.mjs';

const TAU=2*Math.PI;
// Eight samples per shortest geometric wave; this is an authored quality policy.
const DOMAINS=Object.freeze([
  Object.freeze({patchLength:512,minWavelength:32,maxWavelength:512}),
  Object.freeze({patchLength:128,minWavelength:4,maxWavelength:32}),
  Object.freeze({patchLength:16,minWavelength:.5,maxWavelength:4}),
]);
const QUADRATURE_BINS=4096;
const LOG_RADIUS=6;

/** Finite gravity-wave reference measure, shared by all disjoint cascades.
 * Never renormalize a truncated geometric band to the entire requested Hs.
 * The log-frequency interval is explicit; it is not an infinite-tail oracle.
 */
export function spectralCascadeVariance({peakPeriod,depth,gravity=9.81,peakEnhancement=3.3}={}){
  if(![peakPeriod,depth,gravity,peakEnhancement].every(v=>typeof v==='number'&&Number.isFinite(v)&&v>0))
    throw RangeError('spectral cascade sea state');
  const peak=TAU/peakPeriod,step=2*LOG_RADIUS/QUADRATURE_BINS;
  const energies=[0,0,0];let unresolvedShort=0,unresolvedLong=0,total=0;
  for(let i=0;i<QUADRATURE_BINS;i++){
    const omega=peak*Math.exp(-LOG_RADIUS+(i+.5)*step);
    const k=solveDispersionWaveNumber(omega,gravity,depth),wavelength=TAU/k;
    const energy=jonswapShape(omega,peak,peakEnhancement)*tmaDepthFactor(k*depth)*omega*step;
    if(!Number.isFinite(energy)||energy<0)throw RangeError('spectral cascade quadrature');
    const band=DOMAINS.findIndex(d=>wavelength>d.minWavelength&&wavelength<=d.maxWavelength);
    if(band<0){if(wavelength<=DOMAINS[2].minWavelength)unresolvedShort+=energy;else unresolvedLong+=energy;}
    else energies[band]+=energy;
    total+=energy;
  }
  if(!(total>0&&Number.isFinite(total)))throw RangeError('spectral cascade empty reference');
  const fractions=energies.map(e=>e/total),unresolvedShortFraction=unresolvedShort/total,
    unresolvedLongFraction=unresolvedLong/total;
  return Object.freeze({fractions:Object.freeze(fractions),
    unresolvedShortFraction,unresolvedLongFraction,
    unresolvedFraction:unresolvedShortFraction+unresolvedLongFraction,
    reference:Object.freeze({bins:QUADRATURE_BINS,minOmega:peak*Math.exp(-LOG_RADIUS),
      maxOmega:peak*Math.exp(LOG_RADIUS)})});
}

/** Shared CPU/worker initialization only. Renderer composition is a separate gate.
 * Each band has a separately seeded phase stream and a256-square FFT.
 * Omitted short/long variance remains explicit, not amplified into other waves.
 */
export function createSpectralCascadeSeeds(options={}){
  const height=options.significantHeight;
  if(typeof height!=='number'||!Number.isFinite(height)||height<0)
    throw RangeError('spectral cascade significant height');
  const variance=spectralCascadeVariance(options);
  const cascades=DOMAINS.map((domain,index)=>{
    const significantHeight=height*Math.sqrt(variance.fractions[index]);
    const seed=createSpectralSurfaceSeed({...options,size:256,patchLength:domain.patchLength,
      significantHeight,waveNumberMin:TAU/domain.maxWavelength,waveNumberMax:TAU/domain.minWavelength,
      seed:index===0?(options.seed??1):((options.seed??1)^Math.imul(index,0x9e3779b9))>>>0});
    return Object.freeze({...domain,varianceFraction:variance.fractions[index],seed});
  });
  return Object.freeze({cascades:Object.freeze(cascades),variance,
    unresolvedSignificantHeight:height*Math.sqrt(variance.unresolvedFraction)});
}
