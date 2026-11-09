import test from 'node:test';
import assert from 'node:assert/strict';
import {packLocalFogFrame} from '../engine/render/local-fog-frame.mjs';
import {createLocalFogVolume} from '../engine/world/local-fog-volume.mjs';

const input=()=>({viewport:{x:32,y:4,width:32,height:24},
  view:{renderOrigin:{x:1e15,y:0,z:0},camPos:{x:.01,y:0,z:0},
    camForward:{x:0,y:0,z:1},camRight:{x:1,y:0,z:0},camUp:{x:0,y:1,z:0}},
  frame:{fov:60},volume:createLocalFogVolume({center:[1e15,0,0]}),sourceRadiance:[.1,.13,.15]});

test('fog frame preserves local centimetres before F32 packing at astronomical anchors',()=>{
  const a=input(),packet=packLocalFogFrame(a);
  assert.equal(packet.byteLength,128);
  assert.deepEqual([...new Uint32Array(packet.buffer,0,4)],[32,4,32,24]);
  assert.equal(a.view.renderOrigin.x+a.view.camPos.x,a.volume.center[0],'Regression requires lossy global addition');
  assert.equal(packet[4],Math.fround(.01/250));
  const near=input();near.view.renderOrigin.x=0;near.volume=createLocalFogVolume();
  assert.deepEqual(packet,packLocalFogFrame(near));
  assert.deepEqual([...packet.slice(28)],[0,0,0,0]);
});

test('fog frame transforms origin and camera axes into the same anisotropic volume',()=>{
  const a=input();a.view.renderOrigin={x:0,y:0,z:0};a.view.camPos={x:3,y:4,z:5};
  a.volume=createLocalFogVolume({axes:[[0,0,1],[0,1,0],[-1,0,0]],radii:[100,20,50]});
  const p=packLocalFogFrame(a);
  assert.deepEqual([...p.slice(4,7)],[5/100,4/20,-3/50].map(Math.fround));
  assert.deepEqual([...p.slice(8,11)],[.01,0,0].map(Math.fround));
  assert.deepEqual([...p.slice(12,15)],[0,0,-.02].map(Math.fround));
  assert.equal(p[20],Math.fround(Math.tan(Math.PI/6)));
});

test('fog frame rejects malformed projection and radiance instead of publishing a partial packet',()=>{
  const mutations=[a=>a.frame.fov=180,a=>a.frame.fov=NaN,a=>a.view.camRight.x=2,
    a=>a.view.camUp=a.view.camRight,a=>a.view.camPos.x=Infinity,
    a=>a.sourceRadiance=[1,,1],a=>a.sourceRadiance=[1,-1,1],a=>a.viewport.width=2**32];
  for(const mutate of mutations){const a=input();mutate(a);assert.throws(()=>packLocalFogFrame(a));}
  const a=input();a.viewport.x=0x7f800000;
  assert.equal(new Uint32Array(packLocalFogFrame(a).buffer)[0],a.viewport.x,'Integer rect bits must not be interpreted as nonfinite float data');
});

test('fog solar packet preserves physical angles through anisotropic volume coordinates',()=>{
 const a=input();a.frame={fov:60,enableSun:true,sunDir:{x:3,y:4,z:0},sunIntensity:36};
 const p=packLocalFogFrame(a);
 assert.equal(p[11],0);assert.equal(p[15],Math.fround(.6));assert.equal(p[19],Math.fround(.8));
 assert.deepEqual([...p.slice(28,31)],[.6/250,.8/40,0].map(Math.fround));
 assert.equal(p[27],Math.fround(.8));assert.equal(p[31],36);
 for(const sun of [{x:0,y:0,z:0},{x:NaN,y:1,z:0}])assert.throws(()=>packLocalFogFrame({...a,frame:{...a.frame,sunDir:sun}}));
 assert.throws(()=>packLocalFogFrame({...a,frame:{...a.frame,sunIntensity:-1}}));
});
