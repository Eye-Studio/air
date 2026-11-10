import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {restorePreCascadedSunShadowHost,CASCADED_SUN_SHADOW_HOST_REVERSALS} from './helpers/cascaded-sun-shadow-host-revision.mjs';
import {createStaticSunShadowFrame} from '../engine/render/static-sun-shadow-frame.mjs';
import {packCascadedSunShadowReceiver} from '../engine/render/cascaded-sun-shadow-receiver.mjs';
import {cameraLocalForSunShadow,createForestSunShadowFocusFrame} from '../engine/render/forest-sun-shadow-focus.mjs';
import {restoreUnpreparedFogHost} from './helpers/prepared-fog-revision.mjs';
import {restoreStandardGrassHost} from './helpers/dense-grass-host-revision.mjs';
import {restoreBeforeSkyQueryHost} from './helpers/sky-query-host-revision.mjs';
const source=restoreBeforeSkyQueryHost(readFileSync(new URL('../rhi/webgpu.js',import.meta.url),'utf8'));

test('exact reviewed cascade reversal preserves historical host identity and rejects mutations',()=>{
 const previous=restorePreCascadedSunShadowHost(source);
 assert.equal(createHash('sha256').update(previous).digest('hex'),'8b1f1b4c64fe8ec325b8cb96fe631c0fe4d9880574989e71d817368913575df2');
 assert.equal(restorePreCascadedSunShadowHost(previous),previous);
 const reviewed=restoreUnpreparedFogHost(restoreStandardGrassHost(source));
 for(const [after]of CASCADED_SUN_SHADOW_HOST_REVERSALS){
  assert.equal(reviewed.split(after).length,2);
  assert.throws(()=>restorePreCascadedSunShadowHost(reviewed.replace(after,after.replace(/\S/,'X'))),/Unreviewed cascaded/);
  assert.throws(()=>restorePreCascadedSunShadowHost(reviewed+'\n'+after),/Unreviewed cascaded/);
 }
});

function host(){
 const start=source.indexOf('    function ensureForestSunMap('),end=source.indexOf('    const rigidTextures',start);
 const geometry=[{},{}],axes=[[1,0,0],[0,1,0],[0,0,1]],maps=[];
 const caster={anchor:[1e15,0,0],axes,bounds:{min:[-64,-1,-64],max:[64,40,64]},geometry};
 const env={cascadedSunShadows:true,staticSunCaster:caster,staticSunPass:{encode(encoder,input){
  maps.push(input);return {...input.frame,view:{far:true},near:{...(input.nearFrame??input.frame),enabled:!!input.nearFrame?.enabled,resolution:1024,view:{near:true}}};
 }},window:{EngineStaticSunShadow:{frame:createStaticSunShadowFrame,cascadeReceiver:packCascadedSunShadowReceiver,
  cameraLocal:cameraLocalForSunShadow,focusFrame:createForestSunShadowFocusFrame}}};
 const api=new Function(...Object.keys(env),'let staticSunSnapshot=null;'+source.slice(start,end)+
  'return {ensureForestSunMap,sunReceiver,reset(){staticSunSnapshot=null;}};')(...Object.values(env));
 return {api,maps,geometry,view:{renderOrigin:{x:1e15,y:0,z:0},camPos:{x:.01,y:2,z:.01}},
  frame:{enableSun:1,enableShadows:1,sunDir:[.3,1,.2]}};
}

test('actual host uses shared F64 focus, both original casters and224B receiver once across views',()=>{
 const h=host(),encoder={};h.api.ensureForestSunMap(h.frame,encoder,h.view);
 h.api.ensureForestSunMap(h.frame,encoder,h.view);assert.equal(h.maps.length,1);
 assert.equal(h.maps[0].geometry,h.geometry);const near=h.maps[0].nearFrame;
 assert.equal(near.receiverBounds.max[0]-near.receiverBounds.min[0],48);
 const packet=h.api.sunReceiver(h.view,null,h.frame);
 assert.equal(packet.receiver.length,56);assert.equal(packet.receiver[28],Math.fround(.01));
 assert.equal(packet.receiver[32],1);assert.equal(packet.receiver[52],1);
 assert.equal(packet.view.far,true);assert.equal(packet.nearView.near,true);
 const off=h.api.sunReceiver(h.view,null,{...h.frame,enableShadows:0});
 assert.equal(off.receiver[32],0);assert.equal(off.receiver[52],0);
});

test('night/disabled views never demand maps; far free-flight only uses distant coverage',()=>{
 const h=host();
 h.api.ensureForestSunMap({...h.frame,enableSun:0},{},h.view);
 h.api.ensureForestSunMap({...h.frame,enableShadows:0},{},h.view);
 assert.equal(h.maps.length,0);assert.equal(h.api.sunReceiver(h.view,null,h.frame),undefined);
 const far={...h.view,camPos:{x:1e12,y:2,z:0}};
 h.api.ensureForestSunMap(h.frame,{},far);assert.equal(h.maps.length,1);assert.equal(h.maps[0].nearFrame,null);
 const receiver=h.api.sunReceiver(far,null,h.frame);assert.equal(receiver.receiver[32],1);assert.equal(receiver.receiver[52],0);
});
