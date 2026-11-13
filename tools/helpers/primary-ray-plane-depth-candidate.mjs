import {createRigidPrimaryWGSL} from '../../shaders/webgpu/rigid-primary.mjs';
import {applyPrimaryRayPlaneDepth} from '../../shaders/webgpu/primary-ray-plane-depth.mjs';

/** Strict source identity guard for historical candidate diagnostics. */
export function withPrimaryRayPlaneDepth(source){
  if(source!==createRigidPrimaryWGSL({planetMaterial:true}))
    throw Error('Canonical metre planetary primary source drift');
  return applyPrimaryRayPlaneDepth(source);
}
