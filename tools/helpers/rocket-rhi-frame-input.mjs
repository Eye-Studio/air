import {createRocketMissionSpec} from '../../engine/game/rocket-mission-spec.mjs';

const xyz = a => ({x:a[0],y:a[1],z:a[2]});
const flatten = (items, key) => new Float32Array(items.flatMap(x=>x[key]));

/** Authored stationary pad input for production RHI, not a browser-state capture. */
export function rocketRhiFrameInput(f, {width=512,height=320}={}) {
  if(![width,height].every(v=>Number.isInteger(v)&&v>0&&v<=4096))throw RangeError('Bounded RHI target');
  const {scene,metadata:m}=f,g=scene.geometry;
  const up=scene.world.getUpAt(xyz(m.targetWorld),scene.body.center);
  const right=scene.world.normalize3(scene.world.projectOnTangent(xyz(scene.metadata.east),up));
  const mission=createRocketMissionSpec({body:scene.body,anchor:xyz(m.targetWorld),up,right});
  const view={x:0,y:0,width,height,resolutionWidth:width,resolutionHeight:height,eyeOffsetX:0,
    camPos:xyz(m.camera),camForward:xyz(m.basis.forward),camRight:xyz(m.basis.right),camUp:xyz(m.basis.up),
    camYaw:0,camPitch:0,camRoll:0,bodyCenter:xyz(scene.metadata.bodyCenter.map((v,i)=>v-scene.metadata.origin[i])),
    renderOrigin:xyz(scene.metadata.origin),cameraHeight:m.cameraHeight};
  const frame={...scene.framePacket,fov:m.fov,focusDist:f.frame[11],
    orbitalGeometry:false,rasterRigidPending:true,renderWidth:width,renderHeight:height,primaryViewCount:1,
    enableReflections:1,enableReflectionShadows:1,enableAA:1,proceduralMipFiltering:1,
    computePostMode:1,computeSharpness:.35,motionBlurAmount:.35,pathDenoise:0,
    glowStrength:.2,enableLensGhosts:1,enableLensStreak:1,
    indirectTechnique:'exact',frameAlpha:1,resetMotionBlur:true,autoExposure:false};
  const packet={sphereCount:g.spheres.length,centers:flatten(g.spheres,'center'),
    radii:new Float32Array(g.spheres.map(x=>x.radius)),colors:flatten(g.spheres,'color'),
    refls:new Float32Array(g.spheres.map(x=>x.reflectivity)),roughs:new Float32Array(g.spheres.map(x=>x.roughness)),
    emissions:new Float32Array(g.spheres.map(x=>x.emission)),boxCount:g.boxes.length,
    boxCenters:flatten(g.boxes,'center'),boxHalves:flatten(g.boxes,'half'),
    boxAxes:new Float32Array(g.boxes.flatMap(x=>[...x.axis_x,...x.axis_y,...x.axis_z])),
    boxColors:flatten(g.boxes,'color'),boxMaterials:new Float32Array(g.boxes.flatMap(x=>[x.reflectivity,x.roughness,x.material_type])),
    lineLightCount:0,terrainPatch:scene.terrainPatch,renderOrigin:view.renderOrigin,
    globalReliefPointFrame:scene.payload.relief.pointFrames({bodyCenter:scene.metadata.bodyCenter,renderOrigin:scene.metadata.origin})};
  const frameWords = f.metadata.cameraResidency && scene.relief?.[0] === 4 ? 64 : 32;
  if(!(packet.globalReliefPointFrame instanceof Float32Array)||packet.globalReliefPointFrame.length!==frameWords)
    throw Error('Actual point relief view frame required');
  return {view,frame,packet,mission};
}
