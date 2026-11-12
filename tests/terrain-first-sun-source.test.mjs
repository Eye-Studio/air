import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {buildTerrainFirstSunSource as build} from '../shaders/webgpu/terrain-first-sun-source.mjs';
const e=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const source=e.blob(e.archive.cases.attribution.files['probe/budget-candidate-atmosphere.wgsl']).toString();
const window={};vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
const range=window.EngineWgslModuleSelector.functionRange;

test('actual canonical source differs only in optical/bounded Sun queries and appended helper',()=>{
  const candidate=build(source,range),before=range(source,'opticalDepthToSun'),after=range(candidate,'opticalDepthToSun');
  assert.equal(candidate.slice(0,after.start),source.slice(0,before.start));
  assert.equal(after.text.replace('select(-1.0, 1.0, terrainFirstSunBlocked(pos + up * SURFACE_RAY_BIAS, sunDir))',
    'intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir)'),before.text);
  const bounded=range(candidate,'integrateAtmosphereSegmentBounded').text;
  assert.equal(bounded.replace('!terrainFirstSunBlocked(samplePos + sunUp * SURFACE_RAY_BIAS, sunDir)',
    '!(intersectGravityBody(samplePos + sunUp * SURFACE_RAY_BIAS, sunDir) > 0.0)'),range(source,'integrateAtmosphereSegmentBounded').text);
  assert.ok(bounded.includes('let bodyHit = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);'));
  const helper=range(candidate,'terrainFirstSunBlocked');let recovered=candidate.slice(0,helper.start-1);
  const replacements=[['opticalDepthToSun',before.text],['integrateAtmosphereSegmentBounded',range(source,'integrateAtmosphereSegmentBounded').text]]
    .map(([name,text])=>({...range(recovered,name),text})).sort((a,b)=>b.start-a.start);
  for(const edit of replacements)recovered=recovered.slice(0,edit.start)+edit.text+recovered.slice(edit.end);
  assert.equal(recovered,source);
  for(const name of ['intersectGravityBody','intersectGravityBodyDistanceHit','intersectGlobalReliefDistance','integrateAtmosphereSegment'])
    assert.equal(range(candidate,name).text,range(source,name).text,name);
});

test('local hit exits before global; local miss preserves exact full original fallback block',()=>{
  const candidate=build(source,range),helper=range(candidate,'terrainFirstSunBlocked').text,body=range(source,'intersectGravityBodyDistanceHit').text;
  const middle=body.slice(body.indexOf('  var sphereT = -1.0;'),body.indexOf('  let terrainMinT ='));
  assert.ok(helper.includes(middle));assert.ok(helper.indexOf('intersectTerrainPatch(')<helper.indexOf('var sphereT'));
  assert.ok(helper.indexOf('if (terrain.x > terrainMinT) { return true; }')<helper.indexOf('var sphereT'));
  assert.match(helper,/if \(uGravityBodyRadius\(\) < 0.5\) \{ return false; \}/);
  assert.match(helper,/return sphereT > 0.0;/);
  assert.equal((helper.match(/gravityBodySphereRootMasked\(/g)||[]).length,3);
  assert.ok(helper.includes('} else {\n  let range = intersectGravityBodyShellRange'));
});

test('pins, unique declarations, namespace and returned ranges fail closed',()=>{
  for(const name of ['intersectGravityBodyDistanceHit','opticalDepthToSun','integrateAtmosphereSegmentBounded']){
    const r=range(source,name);
    assert.throws(()=>build(source+'\n'+r.text,range),/Unique/);
    assert.throws(()=>build(source.slice(0,r.start)+r.text.replace('{','{\n // drift')+source.slice(r.end),range),/drift/);
  }
  assert.throws(()=>build(source+'\nfn terrainFirstSunBlocked() {}',range),/collision/);
  assert.throws(()=>build(build(source,range),range),/collision/);
  assert.throws(()=>build(source,(s,n)=>({...range(s,n),start:range(s,n).start+1})),/drift/);
  assert.ok(build('/* outer /* fn opticalDepthToSun(){} */ terrainFirstSunBlocked */\n'+source,range));
});

test('boolean-only combination matches nearest positive result, including miss/NaN controls',()=>{
  // Pinned middle block admits sphereT=-1 or >.01 only (never zero/NaN).
  for(const sphere of [-1,.010001,1,100,Infinity])for(const terrain of [-1,0,.001,.01,2,200,NaN]){
    const min=.01;let nearest=sphere;
    if(terrain>min&&(nearest<0||terrain<nearest))nearest=terrain;
    assert.equal(terrain>min||sphere>0,nearest>0);
  }
});
