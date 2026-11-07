import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const h=await loadRayTransport('specular'),selector=h.window.EngineWgslModuleSelector;
const passes=['resolve','output','outputDof'];
const params={maxSpheres:32,worldGeometry:true,primaryWater:false,globalRelief:true,cloudTransport:false};
// Restore only the old unnecessary relief assembly, without a second shader implementation.
const oldRay={...h.ray,createRayIntersectionsWGSL:options=>h.ray.createRayIntersectionsWGSL({...options,globalRelief:true})};
const build=(ray,pass,more={})=>h.manifest.buildRayPassWGSL(ray,pass,{...params,...more});
const functions=source=>[...selector.maskStageComments(source).matchAll(/\bfn\s+(\w+)\s*\(/g)]
  .map(m=>[m[1],selector.functionRange(source,m[1]).text]);

test('post-target functions stay byte-identical without unused relief declarations',()=>{
  for(const pass of passes){
    const before=build(oldRay,pass),after=build(h.ray,pass);
    assert.deepEqual(functions(after),functions(before),pass);
    assert.doesNotMatch(after,/var<storage, read> globalRelief|struct PointHeightFrame|GLOBAL_RELIEF_HDR/);
    assert.ok(after.length<before.length,pass);
    // The only deleted syntax is an unreferenced type, binding and constants.
    const withoutUnused=selector.maskStageComments(before)
      .replace(/struct PointHeightFrame\s*\{[^}]*\};?/g,'')
      .replace('@group(0) @binding(18) var<storage, read> globalRelief: array<f32>;','')
      .replace(/const GLOBAL_RELIEF_\w+\s*:[^;]+;/g,'');
    const tokens=text=>text.replace(/\s+/g,'');
    assert.equal(tokens(withoutUnused),tokens(selector.maskStageComments(after)),pass);
  }
});
test('post-target source identity ignores relief cohort, but keeps optical world semantics',()=>{
  for(const pass of passes){
    const reference=build(h.ray,pass,{globalRelief:false});
    for(const reliefSourceCapability of ['full','overview-v1','single-point-v3','point-pair-v3-v4'])
      assert.equal(build(h.ray,pass,{reliefSourceCapability}),reference,pass+'/'+reliefSourceCapability);
  }
  assert.equal(build(h.ray,'resolve',{worldGeometry:false,globalRelief:false}),build(h.ray,'resolve'));
  assert.notEqual(build(h.ray,'output',{worldGeometry:false,globalRelief:false}),build(h.ray,'output'));
});
test('wet/cloud/sky ownership variants retain their original executable closure',()=>{
  for(const primaryWater of [false,true])for(const cloudTransport of [false,true])
    for(const primarySkyDeferred of [false,true])for(const pass of passes){
      const more={primaryWater,cloudTransport,primarySkyDeferred};
      // Deferred sky requires a dry world; the existing validation still applies.
      if(primaryWater&&primarySkyDeferred)continue;
      assert.deepEqual(functions(build(h.ray,pass,more)),functions(build(oldRay,pass,more)),
        JSON.stringify({pass,...more}));
    }
});
test('trace still owns relief and invalid input capability is not silently normalized',()=>{
  assert.match(build(h.ray,'trace'),/var<storage, read> globalRelief/);
  assert.throws(()=>build(h.ray,'resolve',{globalRelief:false,reliefSourceCapability:'single-point-v3'}));
  for(const pass of passes)for(const globalRelief of ['invalid',0,1,null,{}])
    assert.throws(()=>build(h.ray,pass,{globalRelief}),/globalRelief must be boolean/);
});
const validator=process.env.AIR_WGSL_VALIDATOR||process.env.AIR_WGSL_VALIDATE
  ||[fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe',import.meta.url)),
    fileURLToPath(new URL('../native/target/debug/wgsl-validate',import.meta.url)),
    'C:/Users/f-sai/dev/gl/.air-agents/native-source-cargo-target-20261017/debug/wgsl-validate.exe'].find(existsSync);
test('Naga validates old/new post-target modules',{skip:!validator||!existsSync(validator)},()=>{
  for(const pass of passes)for(const ray of [oldRay,h.ray]){
    const r=spawnSync(validator,[],{input:build(ray,pass),encoding:'utf8',windowsHide:true,timeout:30000});
    assert.ifError(r.error);assert.equal(r.status,0,pass+': '+r.stdout+r.stderr);
  }
});
