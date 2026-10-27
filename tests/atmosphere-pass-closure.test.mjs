import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { ray, manifest, builder } = await loadRayTransport('glass');
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/global-relief.js',import.meta.url),'utf8'),
  {window:{EngineShaderChunks:{webgpuRay:ray}}});
test('atmosphere submits only its exact reachable function closure while preserving declarations', () => {
  for (const [worldGeometry,globalRelief] of [[false,false],[true,false],[true,true]]) {
    const params={maxSpheres:32,worldGeometry,globalRelief};
    const full=manifest.buildRayPassWGSL(ray,'atmosphere',{...params,pruneStageFunctions:false});
    const actual=manifest.buildRayPassWGSL(ray,'atmosphere',params);
    assert.equal(actual,builder.selectStageModuleSource(full,'atmosphereMain'));
    assert.equal(actual,builder.selectStageModuleSource(actual,'atmosphereMain'));
    // Every retained body is byte-identical; no approximation of lighting/air.
    const names=[...actual.matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m=>m[1]);
    for(const name of names)assert.equal(builder.functionRange(actual,name).text,builder.functionRange(full,name).text);
    assert.match(actual,/@compute @workgroup_size\(8, 8\)\s*fn atmosphereMain/);
    assert.doesNotMatch(actual,/fn getSkyColorInternal\(/);
    if(globalRelief){
      assert.match(actual,/fn intersectGlobalReliefDistance\(/);
      assert.doesNotMatch(actual,/fn globalReliefNormal\(/);
    }
    assert.ok(actual.length < full.length*.7);
    assert.deepEqual([...actual.matchAll(/@group\([^\n]+/g)].map(m=>m[0]),[...full.matchAll(/@group\([^\n]+/g)].map(m=>m[0]));
  }
});
test('transport builder inputs are not prematurely trimmed by primary-pass selection',()=>{
  const full=manifest.buildRayPassWGSL(ray,'glass',{maxSpheres:32,pruneStageFunctions:false});
  assert.equal(manifest.buildRayPassWGSL(ray,'glass',{maxSpheres:32}),full);
});
