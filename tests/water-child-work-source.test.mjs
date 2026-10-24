import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createWaterWaveClearanceSource} from '../shaders/webgpu/water-wave-continuation.mjs';
import {createWaterChildWorkSource} from '../shaders/webgpu/water-child-work.mjs';
import {extractUniqueFunction} from '../engine/water/wgsl-function-source.mjs';
const hashes=['a4e12adb0ed6d16df72f7acf4952408c7567e3982214a38933e5792ebd121573',
  'ed10f87c3fb6e4ae8152fb3f3354473c06751da99a730edd3cf119cad5ded92a',
  '388c70eaa8870234e7156ebdc8b600d82da1dd8ca4a11cda5e089c42f4dc791f',
  'e6e7c42f340d45a35a05eb7d8bc89b16edb81b60de5028a67166498316642098'];
const validator=fileURLToPath(new URL('../.air-agents/validate-wgsl-cpu.exe',import.meta.url));
let index=0;
for(const foldedSurface of [false,true])for(const skyContinuation of [false,true]){
  const options={foldedSurface,skyContinuation},normal=createWaterWaveClearanceSource(options),work=createWaterChildWorkSource(options),hash=hashes[index++];
  test(`child work default bytes, prefix and bounded bindings folded=${foldedSurface} sky=${skyContinuation}`,()=>{
    assert.equal(createHash('sha256').update(normal).digest('hex'),hash);
    const original=extractUniqueFunction(normal,'waterWaveClearanceMain');
    let prefix=extractUniqueFunction(work,'waterWaveClearanceWorkMain').split('  let work=')[0]
      .replace('fn waterWaveClearanceWorkMain(','fn waterWaveClearanceMain(')
      .replace('\n  children[j].spec.w=0u;children[j].weights=vec4f(0.0);children[j].radiance=vec4f(0.0);','');
    assert.equal(prefix,original.slice(0,original.indexOf('  let clear=')));
    assert.ok((work.match(/var<storage,/g)||[]).length<=8);
    assert.doesNotMatch(work,/exp\(-parameters/);
    assert.match(work,/children\[j\].spec.w=0x80000000u\|work.state/);
  });
  test(`child work Naga folded=${foldedSurface} sky=${skyContinuation}`,{skip:!existsSync(validator)&&'Naga unavailable'},()=>{
    const r=spawnSync(validator,[],{input:work,encoding:'utf8',timeout:30000});assert.ifError(r.error);assert.equal(r.status,0,r.stdout+r.stderr);
  });
}
