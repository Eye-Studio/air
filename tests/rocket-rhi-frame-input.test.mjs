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

test('explicit camera residency and schema 4 preserve all 64 actual point-frame words',()=>{
  const f=fixture(),words=Float32Array.from({length:64},(_,i)=>(i-32)*1.25);
  f.metadata.cameraResidency={actorKey:'actual-actor'};
  f.scene.relief=new Float32Array([4]);
  let calls=0;
  f.scene.payload.relief.pointFrames=options=>{
    calls++;
    assert.deepEqual(options,{bodyCenter:f.scene.metadata.bodyCenter,renderOrigin:f.scene.metadata.origin});
    return words;
  };
  const expected=words.slice(),v=rocketRhiFrameInput(f);
  assert.equal(calls,1);
  assert.strictEqual(v.packet.globalReliefPointFrame,words);
  assert.deepEqual(v.packet.globalReliefPointFrame,expected);
  assert.deepEqual([...v.packet.globalReliefPointFrame.slice(32)],[...expected.slice(32)]);
  assert.strictEqual(v.packet.terrainPatch,f.scene.terrainPatch);
});

test('64 point-frame words require both camera residency and schema 4',()=>{
  for(const [marker,schema] of [[undefined,undefined],[undefined,4],[null,4],[false,4],[{},undefined],[{},3],[{},5]]){
    const f=fixture();
    f.metadata.cameraResidency=marker;
    if(schema!==undefined)f.scene.relief=new Float32Array([schema]);
    f.scene.payload.relief.pointFrames=()=>new Float32Array(64);
    assert.throws(()=>rocketRhiFrameInput(f),/Actual point relief view frame required/,
      `marker=${JSON.stringify(marker)}, schema=${schema}`);
  }
});

test('point-frame word count and type must match the explicit admission contract',()=>{
  for(const dual of [false,true])for(const words of [0,31,32,33,63,64,65]){
    const f=fixture();
    if(dual){f.metadata.cameraResidency={};f.scene.relief=new Float32Array([4]);}
    const actual=Float32Array.from({length:words},(_,i)=>i+.5);
    f.scene.payload.relief.pointFrames=()=>actual;
    if(words===(dual?64:32)){
      const v=rocketRhiFrameInput(f);
      assert.strictEqual(v.packet.globalReliefPointFrame,actual);
      assert.strictEqual(v.packet.terrainPatch,f.scene.terrainPatch);
    }else assert.throws(()=>rocketRhiFrameInput(f),/Actual point relief view frame required/,
      `dual=${dual}, words=${words}`);
  }
  for(const dual of [false,true])for(const Type of [Array,Float64Array,Uint32Array]){
    const f=fixture();
    if(dual){f.metadata.cameraResidency={};f.scene.relief=new Float32Array([4]);}
    f.scene.payload.relief.pointFrames=()=>new Type(dual?64:32);
    assert.throws(()=>rocketRhiFrameInput(f),/Actual point relief view frame required/);
  }
});

test('partial camera admission markers retain the legacy 32-word contract',()=>{
  for(const [marker,schema] of [[undefined,4],[{},3],[{},undefined]]){
    const f=fixture(),words=Float32Array.from({length:32},(_,i)=>i+.25);
    f.metadata.cameraResidency=marker;
    if(schema!==undefined)f.scene.relief=new Float32Array([schema]);
    f.scene.payload.relief.pointFrames=()=>words;
    const v=rocketRhiFrameInput(f);
    assert.strictEqual(v.packet.globalReliefPointFrame,words);
    assert.strictEqual(v.packet.terrainPatch,f.scene.terrainPatch);
  }
});
