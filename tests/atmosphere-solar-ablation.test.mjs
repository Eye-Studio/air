import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {buildAtmosphereSolarAblation as build} from '../tools/helpers/atmosphere-solar-ablation.mjs';
import {createSolarAblationDevice} from '../tools/helpers/atmosphere-solar-ablation-device.mjs';
const h=await loadRayTransport('direct'),selector=h.window.EngineWgslModuleSelector;
const source=h.manifest.buildRayPassWGSL(h.manifest.createRuntimeRaySourceProvider(h.ray),'atmosphere',{
  maxSpheres:32,worldGeometry:true,globalRelief:true,primaryWater:false,cloudTransport:false});

test('visibility ablation retains optical density and ordered view integration',()=>{
  const r=build(source,selector,{mode:'visibility-bypass'});
  assert.equal(r.diagnosticOnly,true);assert.equal(r.qualityPreserving,false);
  const optical=selector.functionRange(r.code,'opticalDepthToSun').text;
  assert.doesNotMatch(optical,/intersectGravityBody\(/);
  assert.match(optical,/i < 4/);assert.match(optical,/atmosphereDensity\(samplePos, scaleHeight\)/);
  for(const name of ['integrateAtmosphereSegment','atmosphereDensity','atmosphereMain'])
    assert.equal(selector.functionRange(r.code,name).text,selector.functionRange(source,name).text);
});

test('unit solar transmission removes only the optical helper body',()=>{
  const r=build(source,selector,{mode:'unit-solar-transmission'});
  assert.match(selector.functionRange(r.code,'opticalDepthToSun').text,/\{\s*return 0\.0;\s*\}$/);
  assert.equal(selector.functionRange(r.code,'integrateAtmosphereSegment').text,
    selector.functionRange(source,'integrateAtmosphereSegment').text);
  assert.throws(()=>build(source,selector));
  assert.throws(()=>build(source.replace('let stepLen = path / 12.0;','let stepLen = path / 2.0;'),selector,{mode:'visibility-bypass'}));
});

const validator=process.env.AIR_WGSL_VALIDATOR||'native/target/debug/wgsl-validate.exe';
test('device adapter changes only the prepared atmosphere pipeline and preserves resources',async()=>{
  const selected=[],saved=[],layout={};
  const d={createShaderModule:desc=>({desc,getCompilationInfo:async()=>({messages:[]})}),
    createComputePipelineAsync:async desc=>({desc}),
    createCommandEncoder:()=>({beginComputePass:()=>({setPipeline:p=>selected.push(p),end(){}}),finish:()=>42})};
  const owner=createSolarAblationDevice({selector:()=>selector,save:async(n)=>saved.push(n)}),device=owner.wrap(d);
  const module=device.createShaderModule({code:source});
  const pipeline=await device.createComputePipelineAsync({layout,compute:{module,entryPoint:'atmosphereMain'}});
  assert.equal(owner.prepared,1);assert.equal(saved.length,3);
  const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();
  pass.setPipeline(pipeline);owner.select('visibility-bypass');pass.setPipeline(pipeline);
  assert.equal(selected[0],pipeline);assert.notEqual(selected[1],pipeline);
  assert.equal(selected[1].desc.layout,layout);assert.equal(encoder.finish(),42);
  const unrelated={};pass.setPipeline(unrelated);assert.equal(selected.at(-1),unrelated);
  owner.select('canonical');pass.setPipeline(pipeline);assert.equal(selected.at(-1),pipeline);
  assert.throws(()=>owner.select('other'));
});
test('both diagnostic closures validate through Naga',{skip:!existsSync(validator)},()=>{
  for(const mode of ['visibility-bypass','unit-solar-transmission']){
    const code=selector.selectStageModuleSource(build(source,selector,{mode}).code,'atmosphereMain');
    const r=spawnSync(validator,[],{input:code,encoding:'utf8',windowsHide:true,timeout:30000});
    assert.ifError(r.error);assert.equal(r.status,0,r.stderr+r.stdout);
  }
});
