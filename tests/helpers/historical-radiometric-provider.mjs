/** Reconstruct the captured pre-RGB radiometric-v2 policy for old archives.
 * Never use this provider in application or native export code. */
import {restoreSkyCameraAdmission} from './historical-sky-camera-admission.mjs';
export function createHistoricalRadiometricV2Provider(ray) {
  if (!ray || typeof ray.createRayStarsWGSL !== 'function' || typeof ray.createRaySkyWGSL !== 'function')
    throw TypeError('Historical stellar source factories required');
  return {...ray,stellarSourceRevision:'radiometric-v2',
    createRayStarsWGSL:options=>ray.createRayStarsWGSL({...options,stellarRadiometry:true}),
    createRaySkyWGSL:options=>restoreSkyCameraAdmission(ray.createRaySkyWGSL({...options,stellarRadiometry:true})),
    ...(typeof ray.createAtmosphereCooperativeCompositePassWGSL==='function'
      ?{createAtmosphereCooperativeCompositePassWGSL:(source,capabilities)=>
        ray.createAtmosphereCooperativeCompositePassWGSL(source,{...capabilities,stellarRadiometry:true})}: {})};
}
