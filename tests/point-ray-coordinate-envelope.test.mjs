import test from 'node:test';
import assert from 'node:assert/strict';
import {boundPointRayCoordinates} from '../engine/world/point-ray-coordinate-envelope.mjs';
import {pointFieldFrameCoordinate} from '../engine/terrain/point-height-field.mjs';

function frame(){const a=new Float32Array(32);a.set([0,0,6371000,6371000,1,0,0,513,0,1,0,513,0,0,1,32,256,256,10000,-10000,0,1,0,100,0,0,0,0,1,3855,0,0]);return a;}
test('supported segment bounds enclose point coordinates and explicit bilinear neighbors',()=>{
  const a=frame(),origin=[100,200,6371002],direction=[1,.5,0],r=boundPointRayCoordinates({frame:a,origin,direction,t0:0,t1:100});
  assert.equal(r.status,'bounded');assert.equal(r.gpuCertified,false);
  for(let i=0;i<=100;i++){
    const p=origin.map((v,k)=>v+direction[k]*i),[x,y]=pointFieldFrameCoordinate(a,p);
    assert.ok(r.x.min<=x&&x<=r.x.max);assert.ok(r.y.min<=y&&y<=r.y.max);
    assert.ok(r.texels.x0<=Math.floor(x)&&r.texels.x1>Math.floor(x)+1);
    assert.ok(r.texels.y0<=Math.floor(y)&&r.texels.y1>Math.floor(y)+1);
  }
});
test('zero-crossing trigonometric domain and behind-body frames stay unknown, never empty',()=>{
  for(const origin of [[0,200,6371002],[100,0,6371002],[100,200,-6371000]]){
    const r=boundPointRayCoordinates({frame:frame(),origin,direction:[0,0,0],t0:0,t1:1});
    assert.equal(r.status,'unknown');assert.equal(r.gpuCertified,false);assert.equal(r.empty,undefined);
  }
});
test('unquantized ray values and unsupported metadata reject before interval work',()=>{
  const a=frame();for(const extra of [{origin:[.1,1,6371000]},{t0:2,t1:1},{t1:Infinity},{frame:new Float32Array(31)}]){
    assert.throws(()=>boundPointRayCoordinates({frame:a,origin:[100,200,6371002],direction:[1,0,0],t0:0,t1:1,...extra}));
  }
});
