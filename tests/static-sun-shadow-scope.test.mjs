import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../rhi/webgpu.js',import.meta.url),'utf8');
const begin=source.indexOf('    function sunReceiver('),end=source.indexOf('    const rigidTextures',begin);
assert.ok(begin>0&&end>begin);
test('shadow receiver takes view-frame explicitly, with no dependency on try-block frame binding',()=>{
 const snapshot={view:{},matrix:new Float32Array(16)},caster={anchor:{x:0,y:0,z:0},axes:[[1,0,0],[0,1,0],[0,0,1]]};
 const calls=[],context={cascadedSunShadows:false,staticSunSnapshot:snapshot,staticSunCaster:caster,window:{EngineStaticSunShadow:{receiver:x=>{calls.push(x);return x;}}}};
 // Deliberately NO global frame: the production frame lives in the inner try.
 const receiver=vm.runInNewContext('('+source.slice(begin,end)+')',context);
 const view={renderOrigin:{x:1,y:2,z:3},camPos:{x:.01,y:0,z:0}};
 assert.equal(receiver(view,undefined,{enableSun:1,enableShadows:1}).receiver.enabled,true);
 assert.equal(receiver(view,undefined,{enableSun:0,enableShadows:1}).receiver.enabled,false);
 const volume={center:[1,2,3],axes:caster.axes,radii:[250,40,250]};
 assert.equal(receiver(view,volume,{enableSun:1,enableShadows:0}).receiver.enabled,false);
 assert.equal(calls[0].inputOrigin,view.renderOrigin);assert.equal(calls[0].inputOffset,view.camPos);assert.equal(calls[2].inputOrigin,volume.center);
 context.staticSunSnapshot=null;assert.equal(receiver(view,undefined,{}),undefined);
 assert.match(source,/sunReceiver\(view,volume,frame\)/);assert.match(source,/sunReceiver\(view,undefined,frame\)/);
});
