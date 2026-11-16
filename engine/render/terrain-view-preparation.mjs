import {createTerrainFrustumError} from '../world/terrain-frustum-error.mjs';
import {createTerrainProjectedError} from '../world/terrain-projected-error.mjs';
import {createTerrainViewError} from '../world/terrain-view-error.mjs';
const factories={frustum:createTerrainFrustumError,projected:createTerrainProjectedError,view:createTerrainViewError};
/** View/source pin only, NOT continuous geometry or runtime admission.
 * Identity/generation must track the actual packed data AND preparation surface
 * frame. The host must describe its submitted view truthfully; no GPU readback. */
export function captureTerrainViewPreparation(result,{sourceIdentity,sourceGeneration,view,policy='frustum'}={}){
  if(!sourceIdentity||typeof sourceIdentity!=='object'||Array.isArray(sourceIdentity)||ArrayBuffer.isView(sourceIdentity)
    ||!Number.isSafeInteger(sourceGeneration)||sourceGeneration<1||!Object.hasOwn(factories,policy))
    throw TypeError('Authoritative source identity/generation and known view policy required');
  if(result?.status!=='sampled-local-target-met'||!result.tile||result.errorPolicy!=='triangle-local'
    ||result.referenceOnly!==true||result.runtimeAdmitted!==false||result.gpuCertified!==false
    ||result.interiorErrorCertified!==false)throw TypeError('View-local reference preparation required');
  const viewKey=factories[policy](view).viewKey;
  if(result.errorPolicyKey!==viewKey)throw Error('Prepared terrain belongs to a different view policy');
  return Object.freeze({viewKey,policy,sourceGeneration,
    matches(current){
      if(current?.sourceIdentity!==sourceIdentity||current?.sourceGeneration!==sourceGeneration)return false;
      try{return factories[policy](current.view).viewKey===viewKey;}catch{return false;}
    },
  });
}
