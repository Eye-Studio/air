import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import vm from 'node:vm';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {buildSeededPrimaryFixture} from '../tools/helpers/seeded-primary-fixture.mjs';
import {createRasterSeedDispatches} from '../shaders/webgpu/raster-seed-dispatch.mjs';
import {instrumentSeededRootWork} from '../tools/helpers/seeded-root-work.mjs';
import {withOpaqueActorTraceBound} from '../tools/candidates/opaque-actor-trace-bound.mjs';
import {withCachedOpaqueActorBound} from '../tools/candidates/cached-opaque-actor-bound.mjs';
const f=await buildSeededPrimaryFixture(),window={};vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
const selector=window.EngineWgslModuleSelector,original=createRasterSeedDispatches(f.canonicalSource,selector).fallback;
const counter=instrumentSeededRootWork(original,selector),candidate=withOpaqueActorTraceBound(counter,selector),fn=(s,n)=>selector.functionRange(s,n).text;
const cached=withCachedOpaqueActorBound(counter,selector);
test('candidate does not change field, root loop, scalar returns or counter placement',()=>{
  for(const name of ['globalReliefField','intersectGlobalReliefDistance','globalReliefPointActorMask','traceScene'])assert.equal(fn(candidate,name),fn(counter,name));
  const trace=fn(candidate,'globalReliefTraceSample');assert.ok(trace.indexOf('qaRootWorkCalls+=1u')<trace.indexOf('qaOpaqueActorBound(pos)'));
  assert.equal(trace.replace('\n  let opaque = qaOpaqueActorBound(pos);\n  if(opaque.x>0.0){return vec4f(globalReliefField(pos),opaque.x,opaque.y,0.0);}\n',''),fn(counter,'globalReliefTraceSample'));
  assert.throws(()=>withOpaqueActorTraceBound(candidate,selector));
});
const validator=fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe',import.meta.url));
test('candidate instrumented fallback compiles in native Naga',{skip:!existsSync(validator)},()=>{
  for(const code of [candidate,cached]){const r=spawnSync(validator,[],{input:code,windowsHide:true,timeout:30000});assert.ifError(r.error);assert.equal(r.status,0,String(r.stderr));}
});
test('cached variant moves only invariant setup and reuses the exact point-distance body',()=>{
  assert.equal(fn(cached,'globalReliefField'),fn(counter,'globalReliefField'));
  assert.equal(fn(cached,'intersectGlobalReliefDistance').replace('  qaInitActorBound();\n',''),fn(counter,'intersectGlobalReliefDistance'));
  const moved=fn(cached,'qaActorDistance').replace('fn qaActorDistance(frame:PointHeightFrame,coordinate:vec2f)->f32{',
    'fn globalReliefPointTraceDistance(d: u32, pos: vec3f) -> f32 {\n  let broad = globalReliefPointDistanceAt(d, pos);\n  if (broad > 1.0) { return broad; }\n  let frame = globalReliefPointFrameAt(d);\n  let coordinate = pointHeightCoordinate(frame, pos);');
  assert.equal(moved,fn(counter,'globalReliefPointTraceDistance'));
  assert.ok(fn(cached,'globalReliefTraceSample').includes('if(field>0.05&&clearance>1.0)'));
  assert.throws(()=>withCachedOpaqueActorBound(cached,selector));
});
