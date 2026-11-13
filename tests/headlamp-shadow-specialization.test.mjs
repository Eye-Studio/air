import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {headlampShadowMode,specializeHeadlampShadow as build} from '../shaders/webgpu/headlamp-shadow-specialization.mjs';
const h=await loadRayTransport('direct'),s=h.window.EngineWgslModuleSelector;
const source=h.manifest.buildRayPassWGSL(h.manifest.createRuntimeRaySourceProvider(h.ray),'direct',{
  maxSpheres:32,worldGeometry:true,globalRelief:true,primaryWater:false,cloudTransport:false});
test('method classification follows uploaded F32 thresholds',()=>{
  for(const [v,mode]of [[-1,'hard'],[0,'hard'],[.5,'sample4'],[2,'sample4'],[2.5,'analytic'],[3,'analytic'],[.5-1e-9,'sample4']])
    assert.equal(headlampShadowMode(v),mode);
  for(const v of [NaN,Infinity,1e100,'0',null])assert.throws(()=>headlampShadowMode(v));
});
test('each branch preserves query arithmetic and leaves unrelated functions untouched',()=>{
  for(const mode of ['hard','sample4','analytic']){
    const out=build(source,s,{mode}),fn=s.functionRange(out,'headlampShadow').text;
    assert.doesNotMatch(fn,/u\.flags0\.z/);assert.match(fn,/if \(u.flags0.y < 0.5\)/);
    assert.equal(fn.includes('let sampleCount = 4;'),mode==='sample4');
    assert.equal(fn.includes('headlampSphereVisibilityAnalytic('),mode==='analytic');
    assert.equal(fn.includes('if (headlampShadowBlocked(ro, lightDir, distToLight))'),mode==='hard');
    for(const name of ['headlampShadowBlocked','shadeInternal','opticalDepthToSun'])
      assert.equal(s.functionRange(out,name).text,s.functionRange(source,name).text);
  }
  assert.throws(()=>build(source,s,{mode:'unknown'}));
  assert.throws(()=>build(source.replace('if (u.flags0.z < 2.5)','if (u.flags0.z < 3.0)'),s,{mode:'hard'}));
  assert.throws(()=>build(source.replace('  let lampRadius = max(uHeadlampRadius(), 0.01);',
    '  let leftover = u /* guard */ . flags0 . z;\n  let lampRadius = max(uHeadlampRadius(), 0.01);'),s,{mode:'analytic'}),/Unresolved headlamp/);
});
const validator=process.env.AIR_WGSL_VALIDATOR||'native/target/debug/wgsl-validate.exe';
test('all selected headlamp closures validate through Naga',{skip:!existsSync(validator)},()=>{
  for(const mode of ['hard','sample4','analytic']){
    const code=s.selectStageModuleSource(build(source,s,{mode}),'directMain');
    const r=spawnSync(validator,[],{input:code,encoding:'utf8',windowsHide:true,timeout:30000});
    assert.ifError(r.error);assert.equal(r.status,0,r.stderr+r.stdout);
  }
});

test('actual direct and specular local stage closures retain only chosen headlamp capability',{skip:!existsSync(validator)},()=>{
  const runtime=h.manifest.createRuntimeRaySourceProvider(h.ray),params={
    maxSpheres:32,worldGeometry:true,globalRelief:true,primaryWater:false,cloudTransport:false};
  for(const kind of ['direct','specular']){
    const graph=h.manifest[kind==='direct'?'buildDirectTransportWGSL':'buildSpecularTransportWGSL'](runtime,params);
    const original=graph.files[kind+'-lighting.wgsl'];
    for(const mode of ['hard','sample4','analytic']){
      const code=s.selectStageModuleSource(build(original,s,{mode}),kind+'Main');
      const fn=s.functionRange(code,'headlampShadow').text;
      assert.equal(fn.includes('headlampSphereVisibilityAnalytic'),mode==='analytic');
      assert.equal(fn.includes('diskSample('),mode==='sample4');
      const r=spawnSync(validator,[],{input:code,encoding:'utf8',windowsHide:true,timeout:30000});
      assert.ifError(r.error);assert.equal(r.status,0,r.stderr+r.stdout);
    }
  }
});
