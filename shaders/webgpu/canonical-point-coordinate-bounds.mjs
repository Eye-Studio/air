import {pointCoordinateBoundsWgsl} from './point-coordinate-bounds.mjs';

/** OFF alternate module for the ORIGINAL raw-atan2 point coordinate graph.
 * Same ABI/helpers as finite-angle bounds: include one module, never both.
 * Normal-domain atan2 bounds only; zero/sign crossings remain UNKNOWN.
 * No quotient substitution, runtime registration or field-clear authority. */
const replacements=[
  ['let longitude=airIvFinitePointAngle(x,h);','let longitude=airIvPointAtan(x,h);'],
  ['let latitude=airIvFinitePointAngle(','let latitude=airIvPointAtan('],
];
function canonicalAngles(source){
  for(const [before,after]of replacements){
    if(source.split(before).length!==2)throw Error('Point-coordinate bounds graph changed');
    source=source.replace(before,after);
  }
  return source;
}
export const canonicalPointCoordinateBoundsWgsl=canonicalAngles(pointCoordinateBoundsWgsl);

/** Apply the same policy to an already assembled library without changing
 * helper order, unrelated functions, or the finite-angle default path. */
export function useCanonicalPointCoordinateBounds(source,functionRange){
  if(typeof source!=='string'||typeof functionRange!=='function')throw TypeError('Source and function selector required');
  const part=functionRange(source,'airPointCoordinateBounds');
  if(!part||source.slice(part.start,part.end)!==part.text)throw Error('Point-coordinate selector drift');
  return source.slice(0,part.start)+canonicalAngles(part.text)+source.slice(part.end);
}
