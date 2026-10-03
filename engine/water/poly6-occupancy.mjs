const POLY6 = 315/(64*Math.PI);

/** Analytic occupied volume for a single normalized Poly6 particle, in SI units. */
export function isolatedPoly6Occupancy({particleVolumeM3,supportM,isoLevel}) {
  if (![particleVolumeM3,supportM,isoLevel].every(v=>typeof v==='number'&&Number.isFinite(v)&&v>0))
    throw new RangeError('positive finite Poly6 occupancy parameters');
  const volumeLength=Math.cbrt(particleVolumeM3);
  const peak=(volumeLength/supportM)**3*POLY6;
  const maximumFraction=(315/(486*Math.sqrt(3)))/isoLevel;
  const optimalSupportM=(2/3)*volumeLength*Math.cbrt(POLY6)/Math.cbrt(isoLevel);
  if (![peak,maximumFraction,optimalSupportM].every(v=>Number.isFinite(v)&&v>0))
    throw new RangeError('representable Poly6 occupancy parameters');
  const radiusM=isoLevel>=peak ? 0 : supportM*Math.sqrt(-Math.expm1(Math.log1p((isoLevel-peak)/peak)/3));
  const visibleVolumeM3=4*Math.PI/3*radiusM**3;
  const visibleFraction=visibleVolumeM3/particleVolumeM3;
  if (![radiusM,visibleVolumeM3,visibleFraction].every(Number.isFinite)) throw new RangeError('representable Poly6 volume');
  return {peak,radiusM,visibleVolumeM3,visibleFraction,
    maximumFraction,optimalSupportM};
}
