import {createTerrainFrustumError} from './terrain-frustum-error.mjs';
import {createTerrainProjectedError} from './terrain-projected-error.mjs';

/** Primary-view sampled metric only. Guarded offscreen triangles can coarsen;
 * visible/straddling triangles retain the canonical projected error policy. */
export function createTerrainViewError(options={}){
  const projected=createTerrainProjectedError(options);
  const frustum=createTerrainFrustumError(options);
  const {minimumMeters=.05,maximumMeters=1}=options;
  const metric=input=>frustum(input)===maximumMeters&&maximumMeters>minimumMeters
    ?maximumMeters:projected(input);
  Object.defineProperty(metric,'viewKey',{value:'terrain-view-error-v1:'+projected.viewKey,enumerable:true});
  return Object.freeze(metric);
}
