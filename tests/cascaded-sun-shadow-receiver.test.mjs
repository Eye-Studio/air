import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { packCascadedSunShadowReceiver, disabledCascadedSunShadowReceiver } from '../engine/render/cascaded-sun-shadow-receiver.mjs';
import { packStaticSunShadowReceiver, disabledSunShadowReceiver } from '../engine/render/static-sun-shadow-receiver.mjs';
import { createStaticSunShadowFrame } from '../engine/render/static-sun-shadow-frame.mjs';
import { createFocusedSunShadowFrame } from '../engine/render/focused-sun-shadow-frame.mjs';
import { createCascadedSunShadowReceiverWGSL, cascadedSunShadowReceiverEntries } from '../shaders/webgpu/cascaded-sun-shadow-receiver.mjs';
import { createCascadedSunShadowLookupWGSL } from '../shaders/webgpu/cascaded-sun-shadow.mjs';
import { createStaticSunShadowReceiverWGSL, staticSunShadowReceiverEntries } from '../shaders/webgpu/static-sun-shadow.mjs';
import { createRigidProSurfaceWGSL, RIGID_PRO_SURFACE_WGSL } from '../shaders/webgpu/rigid-pro-surface.mjs';

const axes=[[1,0,0],[0,1,0],[0,0,1]],bounds={min:[-160,-1,-160],max:[160,40,160]};
const options={bounds,axes,worldSun:[.3,1,.2]};
const shadow=createStaticSunShadowFrame(options);
const nearShadow=createFocusedSunShadowFrame({...options,receiverBounds:{min:[-24,-1,-24],max:[24,7,24]},pcfBorderTexels:2});
const common={shadow,nearShadow,axes,anchor:[1e15,-1e15,1e15],inputOrigin:[1e15+.125,-1e15,1e15],inputOffset:[.01,2,.02]};
const sha=source=>createHash('sha256').update(source).digest('hex');

test('224B packet retains exact 144B prefix and appends near matrix and params at fixed offsets',()=>{
  const packet=packCascadedSunShadowReceiver({...common,nearBiasMeters:.005,blendTexels:12});
  assert.equal(packet.byteLength,224);assert.equal(packet.length,56);
  const far=packStaticSunShadowReceiver(common);
  assert.deepEqual(new Uint8Array(packet.buffer,0,144),new Uint8Array(far.buffer));
  assert.deepEqual(packet.slice(36,52),nearShadow.matrix);
  assert.deepEqual(Array.from(packet.slice(52)),[1,Math.fround(.005),2,12]);
  assert.equal(packet[28],Math.fround(.135));assert.equal(packet[30],Math.fround(.02));
  assert.deepEqual(shadow.matrix,createStaticSunShadowFrame(options).matrix);
});

test('disabled packet is 56 words, all matrices identity, optional null is disabled identity',()=>{
  const disabled=disabledCascadedSunShadowReceiver();assert.equal(disabled.length,56);
  assert.deepEqual(disabled.slice(0,36),disabledSunShadowReceiver());
  assert.deepEqual(disabled.slice(36,52),disabledSunShadowReceiver().slice(0,16));
  assert.deepEqual(Array.from(disabled.slice(52)),[0,0,1,8]);
  const packet=packCascadedSunShadowReceiver({...common,nearShadow:null});
  assert.equal(packet[32],1);assert.equal(packet[52],0);
  assert.deepEqual(packet.slice(36,52),disabled.slice(36,52));
  packet[0]=123;assert.notEqual(disabledCascadedSunShadowReceiver()[0],123);
});

test('near admission follows far/horizon/near flags and does not disable far fallback',()=>{
  for(const patch of [{enabled:false},{shadow:{...shadow,enabled:false}},{nearEnabled:false},{nearShadow:{...nearShadow,enabled:false}}]){
    const packet=packCascadedSunShadowReceiver({...common,...patch});assert.equal(packet[52],0);
    if(patch.nearEnabled===false||patch.nearShadow)assert.equal(packet[32],1);
  }
  for(const worldSun of [[1,0,0],[0,-1,0]]){
    const far=createStaticSunShadowFrame({...options,worldSun});
    const near=createFocusedSunShadowFrame({...options,worldSun,receiverBounds:{min:[-1,0,-1],max:[1,3,1]}});
    const packet=packCascadedSunShadowReceiver({...common,shadow:far,nearShadow:near});
    assert.equal(packet[32],0);assert.equal(packet[52],0);
  }
});

test('reject mismatched full Z/light basis, malformed near snapshots and unsafe bias/filter inputs',()=>{
  const changed=i=>{const matrix=new Float32Array(nearShadow.matrix);matrix[i]+=.01;return {...nearShadow,matrix};};
  for(const patch of [{nearShadow:changed(14)},{nearShadow:changed(0)},{nearShadow:changed(3)},
    {nearShadow:{...nearShadow,matrix:new Float32Array(15)}},{nearShadow:{...nearShadow,enabled:1}},
    {nearShadow:{...nearShadow,resolution:2048}},
    {nearShadow:{...nearShadow,pcfBorderTexels:NaN},pcfBorderTexels:2},
    {nearEnabled:1},{nearBiasMeters:-.1},{nearBiasMeters:Infinity},
    {pcfBorderTexels:1},{pcfBorderTexels:NaN},{pcfBorderTexels:129},{blendTexels:0},{blendTexels:Infinity},{blendTexels:1025}])
    assert.throws(()=>packCascadedSunShadowReceiver({...common,...patch}));
  assert.throws(()=>packCascadedSunShadowReceiver());
});

test('optional WGSL preserves drop-in identifiers, byte layout and exact shared helper composition',()=>{
  for(const group of [0,1,2,3]){
    const source=createCascadedSunShadowReceiverWGSL(group);
    assert.ok(source.startsWith(createCascadedSunShadowLookupWGSL()));
    assert.match(source,/localToShadow:mat4x4f, inputToLocal:mat4x4f, params:vec4f,\s+nearMatrix:mat4x4f, nearParams:vec4f/);
    assert.match(source,new RegExp(`@group\\(${group}\\) @binding\\(2\\) var staticSunNearMap:texture_depth_2d`));
    assert.match(source,/var<uniform> staticSunReceiver:CascadedSunShadowReceiver/);
    assert.match(source,/var staticSunMap:texture_depth_2d/);
    assert.match(source,/fn staticSunVisibility\(inputPosition:vec3f\)->f32/);
    assert.match(source,/staticSunReceiver.inputToLocal\*vec4f\(inputPosition,1.0\)/);
    assert.match(source,/vec2f\(staticSunReceiver.params.y,staticSunReceiver.nearParams.y\)/);
    assert.match(source,/nearParams.x>=0.5/);assert.match(source,/nearParams.z,staticSunReceiver.nearParams.w/);
    assert.equal((source.match(/fn staticSunShadowVisibility/g)||[]).length,1);
  }
  for(const visibility of [2,4,6]){
    const entries=cascadedSunShadowReceiverEntries(visibility);
    assert.equal(entries[0].buffer.minBindingSize,224);
    assert.deepEqual(entries.slice(1).map(e=>e.binding),[1,2]);
    for(const entry of entries)assert.equal(entry.visibility,visibility);
  }
  for(const group of [-1,4,1.5,null])assert.throws(()=>createCascadedSunShadowReceiverWGSL(group));
  for(const visibility of [0,1,3,8])assert.throws(()=>cascadedSunShadowReceiverEntries(visibility));
});

test('default 144B packet/shader and native-exported rigid baseline remain unchanged',()=>{
  assert.equal(packStaticSunShadowReceiver(common).byteLength,144);
  assert.equal(staticSunShadowReceiverEntries(2)[0].buffer.minBindingSize,144);
  assert.equal(sha(createStaticSunShadowReceiverWGSL()),'294f892248916951c6a7800f438002554a80998a0a0ccd260f8d580fb37c9ca8');
  assert.equal(sha(RIGID_PRO_SURFACE_WGSL),'7cfb7c948ecff81ff2c6d6838725a8377bb28c55fa2fb4c916783c1b47dc8d76');
  assert.equal(createRigidProSurfaceWGSL(),RIGID_PRO_SURFACE_WGSL);
  const native=readFileSync(new URL('../native/tools/assemble-shaders.mjs',import.meta.url),'utf8');
  assert.match(native,/writeFileSync\(join\(outDir, 'rigid-pro.wgsl'\), RIGID_PRO_SURFACE_WGSL\)/);
  assert.doesNotMatch(native,/cascaded-sun-shadow-receiver|CascadedSunShadowReceiver/);
});
