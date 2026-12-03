import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadRayTransport } from './ray-transport.mjs';

const baseline=JSON.parse(readFileSync(new URL('../fixtures/scene-body-query-baseline.json',import.meta.url),'utf8'));
const {ray,builder}=await loadRayTransport('glass');
const compact=s=>s.replace(/\s+/g,'');
const fn=(source,name)=>builder.functionRange(source,name).text;
const scene=ray.createRaySceneWGSL(),shading=ray.createRayShadingWGSL();
const pairs=[];
function checked(actual,inverse,expected){
  assert.equal(compact(inverse(actual)),compact(expected),'Only exact independently checked body-result routing may be projected');
  pairs.push([compact(actual),compact(expected)]);
}
for(const [legacy,result]of[['traceOpaqueSceneEx','traceOpaqueSceneResult'],['traceSceneEx','traceSceneResult']]){
  const actual=fn(scene,legacy);
  assert.equal(compact(actual),compact(`fn ${legacy}(ro:vec3f,rd:vec3f,skipRing:f32)->Hit{return ${result}(ro,rd,skipRing).hit;}`));
  pairs.push([compact(actual),'']);
}
const groundCallSite =
  'sampleGroundTexture(bodyN, photoFootprint, rd)';
const legacyGroundCallSite = 'sampleGroundTexture(bodyN, photoFootprint)';
checked(fn(scene,'traceOpaqueSceneResult'),s=>s
  .replace('fn traceOpaqueSceneResult(','fn traceOpaqueSceneEx(')
  .replace('-> SceneTraceResult','-> Hit')
  .replace(groundCallSite, legacyGroundCallSite)
  .replace('return SceneTraceResult(hit, tBody);','return hit;'),fn(baseline.scene,'traceOpaqueSceneEx'));
pairs.push([compact(groundCallSite), compact(legacyGroundCallSite)]);
checked(fn(scene,'traceSceneResult'),s=>s
  .replace('fn traceSceneResult(','fn traceSceneEx(').replace('-> SceneTraceResult','-> Hit')
  .replace('let opaque = traceOpaqueSceneResult(ro, rd, skipRing);\n  var hit = opaque.hit;',
    'var hit = traceOpaqueSceneEx(ro, rd, skipRing);')
  .replace('return SceneTraceResult(hit, opaque.bodyDistance);','return hit;'),fn(baseline.scene,'traceSceneEx'));
const declaration=scene.match(/struct SceneTraceResult\s*\{[^}]*\}/)?.[0];
assert.equal(compact(declaration),compact('struct SceneTraceResult { hit: Hit, bodyDistance: f32, }'));
pairs.push([compact(declaration),'']);
checked(fn(shading,'glassTransmissionPrepare'),s=>s
  .replace('let behindTrace = traceSceneResult(exitRo, exitDir, 1.0);\n  let behind = behindTrace.hit;',
    'let behind = resolveSceneHit(exitRo, exitDir, 1.0);')
  .replace('behindTrace.bodyDistance','intersectGravityBody(exitRo, exitDir)'),fn(baseline.shading,'glassTransmissionPrepare'));
checked(fn(shading,'composeGlassColor'),s=>s
  .replace('let reflectionTrace = traceSceneResult(reflOrigin, reflDir, 1.0);\n    reflHit = reflectionTrace.hit;',
    'reflHit = resolveSceneHit(reflOrigin, reflDir, 1.0);')
  .replace('reflectionTrace.bodyDistance','intersectGravityBody(reflOrigin, reflDir)'),fn(baseline.shading,'composeGlassColor'));

// A test-only inverse of the exact reviewed local result routing, not new golden hashes.
export function restoreSceneBodyQueryHistory(source){
  let result=compact(source);
  for(const [current,previous]of pairs){
    assert.ok(result.split(current).length<=2,'Duplicate body-query history fragment');
    result=result.replace(current,previous);
  }
  if(/SceneTraceResult|traceOpaqueSceneResult\(|traceSceneResult\(|\.bodyDistance/.test(result)){
    throw Error('Changed body-query result policy cannot be projected');
  }
  return result;
}
