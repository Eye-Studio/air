import {createForestScene} from '../../engine/game/forest-scene.mjs';
import {createStaticWorldLayer} from '../../engine/render/static-world-layer.mjs';
export async function createForestWorld({rhi,forest,math,signal}){
  signal.throwIfAborted();
  const mesh=await rhi.uploadRigidMesh(forest.mesh,{colorURL:forest.textureURL});signal.throwIfAborted();
  await rhi.prepareLocalFog();signal.throwIfAborted();
  return createStaticWorldLayer({mesh,anchor:['x','y','z'].map(k=>forest.anchor[k]),axes:forest.axes,makeViewProjection(view,fov,aspect){
    const out=new Float32Array(16);math.mat4ViewProjRayMatch(out,view.camRight,view.camUp,view.camForward,fov,aspect,1,.1,1e7);return out;
  }});
}
window.EngineForest=Object.freeze({createScene:createForestScene,createWorld:createForestWorld});
