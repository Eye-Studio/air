import {writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {dirname,join} from 'node:path';
import {buildPlanetOverviewPacket,serializePlanetOverviewPacket,buildPlanetOverviewSamples} from './export-planet-overview.mjs';
import {createEngineVmHost,loadEngineScripts,loadTerrainEngine,loadEarthSpawnPatch,resolveDefaultAssetRoot} from './earth-terrain-assets.mjs';
import {serializeEngineSceneGeometry,sceneRenderOrigin,localOffset,EYE_HEIGHT,DEFAULT_SCENE_SEED,requireSceneSeed} from './export-planet-scene.mjs';
import {createRocketMissionSpec,ROCKET_SITE} from '../../engine/game/rocket-mission-spec.mjs';

/** Same actual asset loader/factory/packets as the browser; no sphere fallback. */
export async function buildEarthScenePacket({sceneSeed=DEFAULT_SCENE_SEED,assetRoot=resolveDefaultAssetRoot()}={}) {
  requireSceneSeed(sceneSeed);
  const {context,window:w}=createEngineVmHost();
  loadEngineScripts(context,['world.js','bodies.js','player.js','scene.js','terrain/gpu-packet.js']);
  loadTerrainEngine(context);
  const patch=await loadEarthSpawnPatch({assetRoot,window:w,context});
  const body=w.EngineBodies.createDefaultWorld().primaryContext,world=w.EngineWorld;
  const {MAX_SPHERES: maxSpheres,MAX_BOXES:maxBoxes,PLAYER_INDEX:playerIndex}=world.constants;
  const scene=w.EngineScene.createDefaultScene({sceneMode:'earth',spawnMode:'surface',
    maxSpheres,playerIndex,bodyCenter:body.center,bodyRadius:body.radius,normalize3:world.normalize3,
    spawnLatDeg:body.spawn?.latDeg,spawnLonDeg:body.spawn?.lonDeg,sceneSeed,terrainPatch:patch,
    playerCollisionRadius:w.EnginePlayer.COLLISION_RADIUS,playerGroundOffset:w.EnginePlayer.GROUND_OFFSET});
  const origin=sceneRenderOrigin(scene.startFrame,EYE_HEIGHT);
  const anchor=scene.localSurfacePoint(...ROCKET_SITE.vehicle),up=world.getUpAt(anchor,body.center);
  const right=world.normalize3(world.projectOnTangent(scene.startFrame.east,up));
  const rocket=createRocketMissionSpec({body,anchor,right,up});
  const camera=scene.localSurfacePoint(...ROCKET_SITE.camera),axes=['x','y','z'];
  rocket.camera.position=axes.map(k=>camera[k]-body.center[k]);
  return {schema_version:1,
    geometry:serializeEngineSceneGeometry(scene,{bodyRadius:body.radius,
      latitude:body.spawn?.latDeg??w.EngineScene.START_LAT_DEG,
      longitude:body.spawn?.lonDeg??w.EngineScene.START_LON_DEG,eyeHeight:EYE_HEIGHT,maxSpheres,maxBoxes}),
    render_origin:axes.map(k=>origin[k]-body.center[k]),
    player_center:localOffset(scene.playerSphere.pos,scene.startFrame.origin,scene.startFrame.up,EYE_HEIGHT),
    terrain:Array.from(w.EngineTerrainGpuPacket.pack(patch,origin)),rocket};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  if(!process.argv[2])throw Error('Expected Earth scene output path');
  const overview=await buildPlanetOverviewPacket();
  writeFileSync(process.argv[2],JSON.stringify(await buildEarthScenePacket()));
  writeFileSync(join(dirname(process.argv[2]),'planet-overview.bin'),serializePlanetOverviewPacket(overview));
  writeFileSync(join(dirname(process.argv[2]),'planet-overview-samples.json'),JSON.stringify(await buildPlanetOverviewSamples()));
}
