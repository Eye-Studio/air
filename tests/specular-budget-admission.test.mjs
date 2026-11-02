import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {createSpecularBudgetAdmission,createSpecularBudgetExport,packSpecularBudgetParams} from '../shaders/webgpu/specular-budget-admission.mjs';
const {manifest,ray}=await loadRayTransport('specular');
const graph=manifest.buildSpecularTransportWGSL(ray,{primaryWater:false,maxSpheres:32});
const codes=createSpecularBudgetAdmission(),exported=createSpecularBudgetExport(graph.manifest);
test('budget params retain exact shared64B threshold/nonce layout',()=>{
  const a=packSpecularBudgetParams({size:[788,559],nonce:73}),b=packSpecularBudgetParams({size:[788,559],nonce:74});
  assert.equal(a.byteLength,64);assert.notEqual(a.buffer,b.buffer);
  const v=new DataView(a.buffer);assert.equal(v.getUint32(48,true),73);
  assert.equal(v.getUint32(8,true),788);assert.equal(v.getFloat32(20,true),Math.fround(.03));
  for(const params of [{size:[0,1],nonce:1},{size:[65536,1],nonce:1},{size:[1,1],nonce:0}])
    assert.throws(()=>packSpecularBudgetParams(params));
});
test('classify/reconstruct reject unknown primary classes before false zero reuse',()=>{
  assert.match(codes.classify,/textureStore\(eligibility,q,vec4u\(1\)\)/);
  assert.match(codes.classify,/m.z!=0\|\|m.w<0\|\|m.w!=floor\(m.w\)/);
  assert.ok(codes.reconstruct.indexOf('Unknown primary classes')<codes.reconstruct.indexOf('No reflected contribution'));
  assert.match(codes.reconstruct,/mat.x < recon.thresholds.y/);
});
test('approximate admission requires current four secondary guides and rejects unsupported classes',()=>{
  assert.match(codes.admit,/textureStore\(admission,vec2i\(q\),vec4u\(0\)\)/);
  assert.match(codes.admit,/completion,vec2i\(s\),0\).x!=p.epoch.x/);
  assert.match(codes.admit,/id.y!=0&&id.y!=1&&id.y!=5/);
  assert.match(codes.admit,/id.w>\.001/);
  assert.match(codes.admit,/id.x!=firstID.x/);
  assert.match(codes.admit,/normalize\(h.xyz\),normalize\(firstHit.xyz\)/);
  assert.match(codes.admit,/\.005\+\.02/);
  assert.match(codes.admit,/\(q\+vec2u\(1\)\)\*2u>=p.view.zw/);
});
test('producer never publishes skipped or stale noneligible scratch',()=>{
  const code=exported.code;
  assert.ok(code.indexOf('textureStore(completion,pixel,vec4u(0))')<code.indexOf('textureLoad(eligibility'));
  assert.ok(code.indexOf('textureLoad(eligibility')<code.indexOf('let offset=record*96u'));
  assert.match(code,/var secondaryMaterial:texture_storage_2d<rgba32float,write>/);
  assert.match(code,/kind=6\.0/);assert.match(code,/kind=0/);
  const drift=structuredClone(graph.manifest);
  drift.layouts.Hit.members.find(m=>m.name==='normal').type='vec4f';
  assert.throws(()=>createSpecularBudgetExport(drift));
});
for(const [name,code] of Object.entries({...codes,export:exported.code}))test('Naga validates budget '+name,()=>{
  const exe=process.env.AIR_WGSL_VALIDATE||fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe',import.meta.url));
  const r=spawnSync(exe,[],{input:code,encoding:'utf8',timeout:30000,windowsHide:true});
  assert.ifError(r.error);assert.equal(r.status,0,r.stderr||r.stdout);
});
