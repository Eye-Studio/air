import test from 'node:test';
import assert from 'node:assert/strict';
import { createTerrainPrimaryLayer } from '../engine/render/terrain-primary-layer.mjs';

test('terrain primary uploads resident mesh and retains local large-world transform', async () => {
  const mesh = { positions: new Float64Array([0, 0, 0, 1, 0, 0, 0, 0, 1]),
    normals: new Float32Array([0,1,0,0,1,0,0,1,0]), indices: new Uint32Array([0,2,1]) };
  const origin = { x: 1e12, y: 1e12, z: -1e12 };
  const patch = { mesh, frame: { origin, east: {x:1,y:0,z:0}, up: {x:0,y:1,z:0}, south: {x:0,y:0,z:1} } };
  const uvs = new Float32Array([0,0,1,0,0,1]), handle = {};
  const material = {roughness:.9,emission:0,reflectivity:.04}; let uploaded;
  const layer = await createTerrainPrimaryLayer({ patch, uvs, material, colorURL:'assets/earth.jpg',
    rhi: { async uploadPrimaryMesh(mesh, options) { uploaded = {mesh,options}; return handle; } },
    makeViewProjection: () => new Float32Array(16) });
  assert.equal(uploaded.mesh.positions, mesh.positions); assert.equal(uploaded.mesh.uvs, uvs);
  assert.equal(uploaded.options.colorURL,'assets/earth.jpg'); material.roughness=.1;
  const frame = layer.captureFrame();
  const draws = frame.createForView({renderOrigin:origin,camPos:{x:2,y:3,z:4},width:100,height:50},
    {fov:60,sunDir:{x:0,y:1,z:0},sunIntensity:0});
  assert.equal(draws[0].mesh,handle); assert.deepEqual(Array.from(draws[0].frame.slice(28,31)),[-2,-3,-4]);
  assert.equal(draws[0].material.roughness,.9); frame.commit(); layer.dispose();
  assert.throws(()=>layer.captureFrame(),/disposed/);
});

function setup(){
  return {patch:{mesh:{positions:new Float64Array(9)},frame:{origin:{x:0,y:0,z:0},east:{x:1,y:0,z:0},up:{x:0,y:1,z:0},south:{x:0,y:0,z:1}}},
    uvs:new Float32Array(6),material:{roughness:.9,emission:0,reflectivity:0},makeViewProjection:()=>new Float32Array(16)};
}
test('abort during upload retires the returned unclaimed handle before rejecting setup',async()=>{
  const controller=new AbortController(),reason=Error('left scene'),handle={};let released=0;
  const promise=createTerrainPrimaryLayer({...setup(),signal:controller.signal,rhi:{
    async uploadPrimaryMesh(){controller.abort(reason);return handle;},
    async releasePrimaryMesh(value){assert.equal(value,handle);released++;},
  }});
  await assert.rejects(promise,error=>error===reason);assert.equal(released,1);
});
test('pre-aborted or nonfinite frame rejects without uploading; cleanup failure retains original cause',async()=>{
  const controller=new AbortController();controller.abort();let uploads=0;
  const rhi={async uploadPrimaryMesh(){uploads++;return{};}};
  await assert.rejects(createTerrainPrimaryLayer({...setup(),rhi,signal:controller.signal}));assert.equal(uploads,0);
  const bad=setup();bad.patch.frame.origin.x=NaN;
  await assert.rejects(createTerrainPrimaryLayer({...bad,rhi}),/Finite terrain/);assert.equal(uploads,0);
  const next=new AbortController(),reason=Error('scene aborted'),failure=Error('fence failure');
  await assert.rejects(createTerrainPrimaryLayer({...setup(),signal:next.signal,rhi:{
    async uploadPrimaryMesh(){next.abort(reason);return{};},async releasePrimaryMesh(){throw failure;},
  }}),error=>error instanceof AggregateError&&error.errors[0]===reason&&error.errors[1]===failure);
});
