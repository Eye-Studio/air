import test from 'node:test';
import assert from 'node:assert/strict';

test('forest uploads and selects the same geometry snapshot despite asynchronous caller mutation',async()=>{
  globalThis.window??={};
  const {createForestWorld}=await import('../env/browser/forest-world.mjs');
  const bounds={min:[-.1,-.1,.2],max:[.1,.1,.4]},forest={
    mesh:{positions:new Float32Array([-.1,-.1,.2,.1,-.1,.2,0,.1,.4]),indices:new Uint32Array([0,1,2]),bounds},
    textureURL:'bark',anchor:{x:0,y:0,z:0},axes:[[1,0,0],[0,1,0],[0,0,1]],fog:{},
    ground:{groundMesh:{bounds},patch:{},spec:{body:{center:{x:0,y:-1000,z:0},radius:1000}}}};
  const uploaded=[],handles=[{},{}],rhi={async uploadRigidMesh(mesh){
    uploaded.push(mesh);
    if(uploaded.length===1){forest.mesh.positions.fill(100);forest.mesh.indices.fill(2);forest.mesh.bounds.min.fill(100);}
    await Promise.resolve();return handles[uploaded.length-1];
  },async prepareStaticSunShadows(){},async prepareLocalFog(){}};
  const math={mat4ViewProjRayMatch(out){out.set([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);}};
  const layer=await createForestWorld({rhi,forest,math,signal:new AbortController().signal});
  assert.notEqual(uploaded[0],forest.mesh);
  assert.deepEqual([...uploaded[0].indices],[0,1,2]);
  assert.ok(uploaded[0].positions[0]<0);
  const capture=layer.captureFrame(),draws=capture.createForView({renderOrigin:{x:0,y:0,z:0},camPos:{x:0,y:0,z:0}},
    {renderWidth:64,renderHeight:64,fov:60,sunDir:{x:0,y:1,z:0},sunIntensity:1,enableSun:true});
  assert.deepEqual(draws[1].indexRanges,[{firstIndex:0,indexCount:3}]);
  assert.equal(draws[0].indexRanges,undefined);
  capture.discard();layer.dispose();
});
