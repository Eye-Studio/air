import test from 'node:test';
import assert from 'node:assert/strict';
import {createSeededFallbackBands} from '../tools/helpers/seeded-fallback-bands.mjs';
test('band guards partition all rows once and preserve fallback source arithmetic',async()=>{
  const observer=createSeededFallbackBands({height:320}),pipelines=[];
  const source='fn traceRasterFallbackMain(){\n  let seed = rasterTerrainSeedAt(pixel,dims);\n  originalCanonicalBody();\n}';
  const raw={createShaderModule:d=>d,async createComputePipelineAsync(d){pipelines.push(d);return {};}};
  const device=observer.wrap(raw),fallback=await device.createComputePipelineAsync({layout:{},compute:{module:device.createShaderModule({code:source}),entryPoint:'traceRasterFallbackMain'}});
  const covered=await device.createComputePipelineAsync({compute:{entryPoint:'traceRasterCoveredMain'}});
  const records=observer.snapshot();assert.equal(records.length,3);
  for(const r of records)assert.equal(r.source.replace(`  if(pixel.y<${r.minY}||pixel.y>=${r.maxY}){return;}\n`,''),source);
  for(let y=0;y<320;y++)assert.equal(records.filter(r=>y>=r.minY&&y<r.maxY).length,1);
  const log=[],encoder={beginComputePass(d){log.push(d.label);return{setPipeline(){},setBindGroup(){},dispatchWorkgroups(...n){assert.deepEqual(n,[64,40]);},end(){}};}};
  const pass=observer.encoder(encoder).beginComputePass();for(let i=0;i<3;i++)pass.setBindGroup(i,{});
  for(const p of [covered,fallback]){pass.setPipeline(p);pass.dispatchWorkgroups(64,40);}pass.end();
  assert.deepEqual(log,['seed-covered','seed-fallback-0','seed-fallback-1','seed-fallback-2']);
  assert.throws(()=>pass.dispatchWorkgroups(1));assert.throws(()=>observer.encoder(encoder));
});
test('bad bands and source drift reject rather than skipping rows silently',async()=>{
  for(const boundaries of [[1,64,128,320],[0,64,64,320],[0,64,128,319]])assert.throws(()=>createSeededFallbackBands({height:320,boundaries}));
  const observer=createSeededFallbackBands({height:320}),device=observer.wrap({createShaderModule:d=>d,async createComputePipelineAsync(){return {};}});
  await assert.rejects(device.createComputePipelineAsync({compute:{module:device.createShaderModule({code:'changed'}),entryPoint:'traceRasterFallbackMain'}}),/source drift/);
});
