import {createForestScene} from '../../engine/game/forest-scene.mjs';
import {createStaticWorldLayer} from '../../engine/render/static-world-layer.mjs';
import {buildMeshClusters} from '../../engine/render/mesh-clusters.mjs';
export async function createForestWorld({rhi,forest,math,signal}){
  signal.throwIfAborted();
  const geometry=structuredClone(forest.mesh),clusters=buildMeshClusters(geometry);
  const mesh=await rhi.uploadRigidMesh(geometry,{colorURL:forest.textureURL,repeatTexture:true});signal.throwIfAborted();
  const ground=await rhi.uploadRigidMesh(forest.ground.groundMesh,{colorURL:'assets/forest/ground.svg'});signal.throwIfAborted();
  const bounds={min:geometry.bounds.min.map((v,i)=>Math.min(v,forest.ground.groundMesh.bounds.min[i])),
    max:geometry.bounds.max.map((v,i)=>Math.max(v,forest.ground.groundMesh.bounds.max[i]))};
  await rhi.prepareStaticSunShadows([ground,mesh],{anchor:forest.anchor,axes:forest.axes,bounds,volume:forest.fog});signal.throwIfAborted();
  await rhi.prepareLocalFog();signal.throwIfAborted();
  await rhi.prepareForestGrass?.({patch:forest.ground.patch,materialMesh:mesh,anchor:forest.anchor,axes:forest.axes,
    bounds:forest.ground.groundMesh.bounds});signal.throwIfAborted();
  return createStaticWorldLayer({meshes:[ground,mesh],meshClusters:[null,clusters],anchor:['x','y','z'].map(k=>forest.anchor[k]),axes:forest.axes,
    atmosphereDomain:{gravityCenter:['x','y','z'].map(k=>forest.ground.spec.body.center[k]),radiusMeters:forest.ground.spec.body.radius},
    makeViewProjection(view,fov,aspect){
    const out=new Float32Array(16);math.mat4ViewProjRayMatch(out,view.camRight,view.camUp,view.camForward,fov,aspect,1,.1,1e7);return out;
  }});
}
window.EngineForest=Object.freeze({createScene:createForestScene,createWorld:createForestWorld});
