import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {resolve} from 'node:path';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {fuseSinglePointTraceSample} from '../shaders/webgpu/point-sample-fusion.mjs';

const loaded=await loadRayTransport('specular');
const range=loaded.window.EngineWgslModuleSelector.functionRange;
const params={maxSpheres:32,worldGeometry:true,primaryWater:false,globalRelief:true,
  reliefSourceCapability:'single-point-v3',reliefDirectionalBounds:true,
  solarParentDirectionalBounds:true,lineLighting:false,cloudTransport:false,regionalParentElision:false};

test('shared finalization matches measured source transform after all directional rewrites',()=>{
  for(const role of ['trace','atmosphere','output']){
    const original=loaded.manifest.buildRayPassWGSL(loaded.ray,role,params);
    const candidate=loaded.manifest.buildRayPassWGSL(loaded.ray,role,{...params,pointSampleFusion:true});
    assert.equal(candidate,original.includes('fn globalReliefTraceSample(')?fuseSinglePointTraceSample(original,range):original,role);
  }
  for(const role of ['Direct','Glass','Specular']){
    const original=loaded.manifest['build'+role+'TransportWGSL'](loaded.ray,params);
    const candidate=loaded.manifest['build'+role+'TransportWGSL'](loaded.ray,{...params,pointSampleFusion:true});
    assert.deepEqual(candidate.manifest,original.manifest);
    for(const [file,code] of Object.entries(original.files))
      assert.equal(candidate.files[file],code.includes('fn globalReliefTraceSample(')?fuseSinglePointTraceSample(code,range):code,file);
  }
});

test('actual fused final modules validate through Naga',t=>{
  const exe=process.env.AIR_WGSL_VALIDATE||resolve('native/target/debug/wgsl-validate.exe');
  if(!existsSync(exe)){t.skip('Naga validation host unavailable');return;}
  const sources=Object.fromEntries(['trace','atmosphere','output'].map(role=>[role,
    loaded.manifest.buildRayPassWGSL(loaded.ray,role,{...params,pointSampleFusion:true})]));
  for(const role of ['Direct','Glass','Specular'])Object.assign(sources,
    loaded.manifest['build'+role+'TransportWGSL'](loaded.ray,{...params,pointSampleFusion:true}).files);
  for(const [file,code] of Object.entries(sources)){
    const r=spawnSync(exe,[],{input:code,encoding:'utf8',timeout:30000});
    assert.equal(r.status,0,file+': '+r.stdout+r.stderr);
  }
});

test('unsupported source/water/cloud domains reject before generation',()=>{
  for(const patch of [{reliefSourceCapability:'full'},{reliefSourceCapability:'overview-v1'},
    {reliefSourceCapability:'point-pair-v3-v4'},{primaryWater:true},{cloudTransport:true}])
    assert.throws(()=>loaded.manifest.buildRayPassWGSL(loaded.ray,'trace',{...params,...patch,pointSampleFusion:true}),/clear dry single-point/);
});

test('production bank selection applies the same guarded opt-out to primary and transport sources',()=>{
  const code=readFileSync(new URL('../rhi/webgpu-pro-pipelines.js',import.meta.url),'utf8');
  const guard="pointSampleFusion: pointSampleFusion && bank.reliefSourceCapability === 'single-point-v3'";
  // Transport, primary, staged sky and tiled exact indirect share policy.
  assert.equal(code.split(guard).length,5);
  assert.equal((code.match(/&& primaryWater === false && bank.cloudTransport === false/g)||[]).length,6);
  assert.equal(code.split("globalSupportStep: globalSupportStep && pointSampleFusion && bank.reliefSourceCapability === 'single-point-v3'").length,3);
});
