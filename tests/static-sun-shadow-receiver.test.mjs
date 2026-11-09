import test from 'node:test';
import assert from 'node:assert/strict';
import {packStaticSunShadowReceiver,disabledSunShadowReceiver} from '../engine/render/static-sun-shadow-receiver.mjs';
import {createRigidProSurfaceWGSL,RIGID_PRO_SURFACE_WGSL} from '../shaders/webgpu/rigid-pro-surface.mjs';
import {createLocalFogComposeWGSL} from '../shaders/webgpu/local-fog-compose.mjs';

const axes=[[1,0,0],[0,1,0],[0,0,1]];
const shadow={matrix:disabledSunShadowReceiver().slice(0,16),enabled:true};
test('receiver subtracts planetary F64 anchors before packing camera-relative offsets',()=>{
 const packet=packStaticSunShadowReceiver({shadow,axes,anchor:[6371000,0,0],inputOrigin:[6371000.125,2,3],inputOffset:[.0625,0,0]});
 assert.equal(packet.byteLength,144);
 assert.deepEqual(Array.from(packet.slice(28,31)),[.1875,2,3]);
 assert.equal(packet[32],1);
});
test('normalized fog uses scaled world axes and disabled snapshots cannot expose an old map',()=>{
 const packet=packStaticSunShadowReceiver({shadow:{...shadow,enabled:false},axes,anchor:[0,0,0],inputOrigin:[1,2,3],inputBasis:[[250,0,0],[0,40,0],[0,0,250]]});
 assert.equal(packet[16],250);assert.equal(packet[21],40);assert.equal(packet[26],250);assert.equal(packet[32],0);
 assert.throws(()=>packStaticSunShadowReceiver({shadow,axes,anchor:[0,0,0],inputOrigin:[0,0,0],biasMeters:-1}));
});
test('shadow variants mask only direct sunlight and preserve the default rigid source',()=>{
 assert.equal(createRigidProSurfaceWGSL(),RIGID_PRO_SURFACE_WGSL);
 const rigid=createRigidProSurfaceWGSL({staticSunShadows:true});
 assert.match(rigid,/frame.lightRadiance.rgb\*staticSunVisibility\(input.position\),frame.ambient.rgb/);
 const fog=createLocalFogComposeWGSL({staticSunShadows:true});
 assert.match(fog,/staticSunVisibility\(sample\)/);
 assert.doesNotMatch(createLocalFogComposeWGSL(),/staticSunVisibility/);
});
