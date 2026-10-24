import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createWaterWaveClearanceSource} from '../shaders/webgpu/water-wave-continuation.mjs';
import {createCompactWaterChildSource,createWaterChildReferenceSource,createSplitWaterChildSources} from '../shaders/webgpu/water-child-variants.mjs';
import {extractUniqueFunction} from '../engine/water/wgsl-function-source.mjs';
const validator=fileURLToPath(new URL('../.air-agents/validate-wgsl-cpu.exe',import.meta.url));
const removed=['triangleVisibilityInvalid','waterRasterWitness','triangleIAffine','waterTriangleNearestCandidate','waterTriangleNearest'];
for(const foldedSurface of [false,true])for(const skyContinuation of [false,true]){
  const options={foldedSurface,skyContinuation},original=createWaterWaveClearanceSource(options),compact=createCompactWaterChildSource(options);
  test(`compact child keeps all retained bodies and resource declarations folded=${foldedSurface} sky=${skyContinuation}`,()=>{
    const before=[...original.matchAll(/\bfn\s+([A-Za-z_][A-Za-z_0-9]*)\s*\(/g)].map(x=>x[1]);
    const after=[...compact.matchAll(/\bfn\s+([A-Za-z_][A-Za-z_0-9]*)\s*\(/g)].map(x=>x[1]);
    assert.deepEqual(before.filter(x=>!after.includes(x)),removed);
    for(const name of after)assert.equal(extractUniqueFunction(compact,name),extractUniqueFunction(original,name));
    assert.equal(compact.length,original.length);assert.equal(compact.split('\n').length,original.split('\n').length);
    const bindings=s=>s.split('\n').filter(x=>x.includes('@group('));assert.deepEqual(bindings(compact),bindings(original));
    assert.equal(createWaterChildReferenceSource(options).replace('fn waterWaveClearanceReferenceMain(','fn waterWaveClearanceMain('),original);
  });
  test(`compact child actual Naga folded=${foldedSurface} sky=${skyContinuation}`,{skip:!existsSync(validator)&&'Naga unavailable'},()=>{
    for(const code of [compact,createWaterChildReferenceSource(options)]){
      const r=spawnSync(validator,[],{input:code,encoding:'utf8',timeout:30000});assert.ifError(r.error);assert.equal(r.status,0,r.stdout+r.stderr);
    }
  });
  const split=createSplitWaterChildSources(options);
  test(`split child retains canonical proof and separates query from RGB folded=${foldedSurface} sky=${skyContinuation}`,()=>{
    const launch=extractUniqueFunction(original,'waterTriangleIntervalLaunch'),proof=extractUniqueFunction(split.apply,'waterChildLaunchProof');
    assert.equal(proof.replace('fn waterChildLaunchProof(','fn waterTriangleIntervalLaunch(').slice(0,-'  return 1u;\n}'.length),
      launch.slice(0,launch.indexOf('  var stack:array<u32,32>;')));
    assert.equal(extractUniqueFunction(split.query,'waterTriangleIntervalLaunch'),launch);
    assert.doesNotMatch(split.query,/exp\(-parameters/);assert.doesNotMatch(split.apply,/fn waterTriangleIntervalLaunch\(/);
    assert.match(split.apply,/let clear=q.clearance.w/);assert.match(split.apply,/q.clearance.w>2u/);
    for(const code of Object.values(split))assert.equal((code.match(/var<storage,/g)||[]).length,8);
  });
  test(`split child actual Naga folded=${foldedSurface} sky=${skyContinuation}`,{skip:!existsSync(validator)&&'Naga unavailable'},()=>{
    for(const code of Object.values(split)){
      const r=spawnSync(validator,[],{input:code,encoding:'utf8',timeout:30000});assert.ifError(r.error);assert.equal(r.status,0,r.stdout+r.stderr);
    }
  });
}
