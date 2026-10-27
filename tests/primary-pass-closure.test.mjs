import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';
import { registerWaterSecondaryGeometry } from '../shaders/webgpu/water-secondary-registration.mjs';

const context={window:{}};
registerWaterSecondaryGeometry(context.window);
vm.createContext(context);
const load=file=>vm.runInContext(readFileSync(new URL('../'+file,import.meta.url),'utf8'),context,{filename:file});
load('engine/water/wave-model.js');
load('shaders/webgpu/wgsl-module-selector.js');
load('shaders/webgpu/global-relief.js');
for(const file of readdirSync(new URL('../shaders/webgpu',import.meta.url)).filter(name=>name.startsWith('ray-')
  && name.endsWith('.js') && name!=='ray-pass-manifest.js' && !name.endsWith('-transport-builder.js')
  && name!=='ray-lighting-stage-builder.js').sort())load('shaders/webgpu/'+file);
load('shaders/webgpu/ray-pass-manifest.js');
const ray=context.window.EngineShaderChunks.webgpuRay;
const manifest=context.window.EngineRayPassManifest;
const core=context.window.EngineWgslModuleSelector;

test('simple compute passes build without glass or continuation builders',()=>{
  assert.equal(context.window.EngineGlassTransportBuilder,undefined);
  for(const id of ['trace','resolve','output','outputDof','indirect','atmosphere']){
    for(const [worldGeometry,globalRelief] of [[false,false],[true,false],[true,true]]){
      const options={maxSpheres:32,worldGeometry,globalRelief};
      const full=manifest.buildRayPassWGSL(ray,id,{...options,pruneStageFunctions:false});
      const actual=manifest.buildRayPassWGSL(ray,id,options);
      const entry=manifest.listRayPasses().find(p=>p.id===id).entryPoints.compute;
      assert.equal(actual,core.selectStageModuleSource(full,entry));
      assert.equal(actual,core.selectStageModuleSource(actual,entry));
      for(const [,name]of actual.matchAll(/\bfn\s+(\w+)\s*\(/g))
        assert.equal(core.functionRange(actual,name).text,core.functionRange(full,name).text,id+'/'+name);
      assert.deepEqual([...actual.matchAll(/@group\([^\n]+/g)].map(m=>m[0]),[...full.matchAll(/@group\([^\n]+/g)].map(m=>m[0]));
      assert.ok(actual.length<full.length,id+' should remove unused functions');
    }
  }
});

test('multi-entry render and continuation input sources remain complete',()=>{
  for(const id of ['monolithic','direct','glass','specular','glossy'])
    assert.equal(manifest.buildRayPassWGSL(ray,id,{maxSpheres:32}),
      manifest.buildRayPassWGSL(ray,id,{maxSpheres:32,pruneStageFunctions:false}));
});
