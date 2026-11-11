import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {instrumentPrimaryTerrainCounters,summarizePrimaryTerrainCounters} from '../tools/helpers/primary-terrain-counters.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';

test('counter transform changes only root-loop side effects and unused UV channels',async()=>{
  const h=await loadRayTransport('glass');
  const source=h.manifest.buildRayPassWGSL(h.ray,'trace',{worldGeometry:true,globalRelief:true,
    orbitalGeometry:false,primaryWater:false,cloudTransport:false,lineLighting:true,
    reliefSourceCapability:'single-point-v3',pointSampleFusion:true,globalSupportStep:true});
  const range=h.window.EngineWgslModuleSelector.functionRange;
  const code=instrumentPrimaryTerrainCounters(source,range);
  const a=range(source,'intersectGlobalReliefDistance').text,b=range(code,'intersectGlobalReliefDistance').text;
  assert.equal(b.replace('\n    airTerrainSteps += 1.0;\n    if (retryConservative) { airTerrainRetries += 1.0; }',''),a);
  for(const name of ['globalReliefTraceSample','storePrimaryHit','traceScene'])assert.equal(range(code,name).text,range(source,name).text);
  assert.match(code,/select\(airTerrainSteps, -1\.0, airTerrainSteps > 2048\.0\)/);
  const chunks={};vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/ray-pro-gbuffer.js',import.meta.url),'utf8'),{window:{EngineShaderChunks:{webgpuRay:chunks}}});
  const loader=chunks.createRayProGBufferLoadWGSL();
  assert.ok(!/h3\.(?:z|w|zw|zwxy|rgba)/.test(loader),'Normal shading must not consume counters');
  assert.throws(()=>instrumentPrimaryTerrainCounters(code,range),/Fresh primary/);
  assert.throws(()=>instrumentPrimaryTerrainCounters(source.replace('i < stepLimit','i <= stepLimit'),range),/Unique terrain/);
});
test('counter summary retains zeros and rejects overflow/fractional/nonfinite/impossible values',()=>{
  const r=summarizePrimaryTerrainCounters(new Float32Array([0,0,10,2,10,1,1024,512]));
  assert.equal(r.activePixels,3);assert.equal(r.steps.total,1044);assert.equal(r.retries.total,515);
  assert.deepEqual(r.steps.histogram,{0:1,10:2,1024:1});
  for(const values of [[-1,0],[2049,0],[1,2],[NaN,0],[1.5,0]])assert.throws(()=>summarizePrimaryTerrainCounters(new Float32Array(values)));
});
