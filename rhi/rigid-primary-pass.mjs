import {createRigidProPass} from './rigid-pro-pass.mjs';

/** Explicit static-material owner, sharing geometry uploads/UBO arena/lifetime
 * with the late-raster implementation. Caller supplies existing G-buffer views. */
export async function createRigidPrimaryPass(device,{frontFace='cw',maxDraws=64}={}){
 const owner=await createRigidProPass(device,{frontFace,maxDraws,primaryOpaque:true});
 return {...owner,encode(encoder,mesh,{albedoView,...options}){
  if(!albedoView||options.colorView)throw Error('Primary pass requires explicit albedoView, not HDR colorView');
  return owner.encode(encoder,mesh,{...options,colorView:albedoView});
 }};
}
