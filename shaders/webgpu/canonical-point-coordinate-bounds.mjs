import {pointCoordinateBoundsWgsl} from './point-coordinate-bounds.mjs';

/** OFF alternate module for the ORIGINAL raw-atan2 point coordinate graph.
 * Same ABI/helpers as finite-angle bounds: include one module, never both.
 * Normal-domain atan2 bounds only; zero/sign crossings remain UNKNOWN.
 * No quotient substitution, runtime registration or field-clear authority. */
const replacements=[
  ['let longitude=airIvFinitePointAngle(x,h);','let longitude=airIvPointAtan(x,h);'],
  ['let latitude=airIvFinitePointAngle(','let latitude=airIvPointAtan('],
];
let source=pointCoordinateBoundsWgsl;
for(const [before,after]of replacements){
  if(source.split(before).length!==2)throw Error('Point-coordinate bounds graph changed');
  source=source.replace(before,after);
}
export const canonicalPointCoordinateBoundsWgsl=source;
