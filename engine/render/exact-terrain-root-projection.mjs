import {createFrameUniformReadProjection} from './frame-uniform-read-projection.mjs';

/** Frame reads only. Source generation, shader bank, viewport and resource
 * identities remain mandatory independent cache-key inputs. */
export function createExactTerrainRootProjection(source,selector){
  const projection=createFrameUniformReadProjection([{source,
    roots:['intersectGlobalReliefDistance','proScreenUv','proCameraRay']}],selector);
  return Object.freeze({...projection,pack(uniforms){
    if(!uniforms||Object.prototype.toString.call(uniforms.buffer)!=='[object ArrayBuffer]'
      ||projection.words.some(i=>!Number.isFinite(uniforms[i])))
      throw TypeError('Owned finite terrain-ray frame reads required');
    return projection.pack(uniforms);
  }});
}
