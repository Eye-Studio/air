import test from 'node:test';
import assert from 'node:assert/strict';
import {rocketRhiFrameInput} from '../tools/helpers/rocket-rhi-frame-input.mjs';

const xyz=([x,y,z])=>({x,y,z});
function fixture(){
  const radius=6371000,origin=[0,radius,0];
  return {frame:new Float32Array(128).fill(7),metadata:{targetWorld:[0,radius+25,-40],
    camera:[110,65,100],cameraHeight:65,fov:70,basis:{forward:[0,0,-1],right:[1,0,0],up:[0,1,0]}},
  scene:{body:{radius,g:9.81,center:xyz([0,0,0])},metadata:{bodyCenter:[0,0,0],origin,east:[1,0,0]},
    framePacket:{sunIntensity:36,dofMode:0},payload:{relief:{pointFrames:()=>new Float32Array(32)}},terrainPatch:{id:'resident-real-patch'},world:{
      getUpAt(){return xyz([0,1,0]);},normalize3(v){return v;},projectOnTangent(v){return v;}},
    geometry:{spheres:[{center:[1,2,3],radius:2,color:[.2,.3,.4],reflectivity:.5,roughness:.1,emission:0}],
      boxes:[{center:[4,5,6],half:[1,2,3],axis_x:[1,0,0],axis_y:[0,1,0],axis_z:[0,0,1],
        color:[.5,.6,.7],reflectivity:.2,roughness:.8,material_type:2}]}}};
}
test('Rocket RHI probe packs actual authored geometry and retains physical terrain owner',()=>{
  const f=fixture(),v=rocketRhiFrameInput(f);
  assert.strictEqual(v.packet.terrainPatch,f.scene.terrainPatch);
  assert.deepEqual([...v.packet.centers],[1,2,3]);assert.equal(v.packet.sphereCount,1);
  assert.deepEqual([...v.packet.boxHalves],[1,2,3]);assert.equal(v.packet.boxCount,1);
  assert.deepEqual([...v.packet.boxAxes],[1,0,0,0,1,0,0,0,1]);
  assert.deepEqual(v.view.bodyCenter,{x:0,y:-6371000,z:0});
  assert.equal(v.frame.renderWidth,512);assert.equal(v.frame.orbitalGeometry,false);
  assert.equal(v.frame.rasterRigidPending,true);assert.equal(v.packet.globalReliefPointFrame.length,32);
  assert.equal(v.mission.camera.fov,v.frame.fov);assert.equal(v.frame.sunIntensity,36);
  assert.equal(v.frame.dofMode,0);assert.equal(v.frame.frameGenerationMode,undefined);
  assert.equal(f.scene.framePacket.enableReflections,undefined);
  for(const a of Object.values(v.packet))if(ArrayBuffer.isView(a))assert.ok([...a].every(Number.isFinite));
});
test('headless target dimensions are explicit and bounded',()=>{
  for(const width of [0,-1,NaN,4097,1.5])assert.throws(()=>rocketRhiFrameInput(fixture(),{width}));
  const f=rocketRhiFrameInput(fixture(),{width:1024,height:640});
  assert.equal(f.view.width,1024);assert.equal(f.frame.renderHeight,640);
});
