import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {pointGpuBoundsFixture} from '../tools/point-gpu-bounds-fixture.mjs';
import {canonicalPointBoundsShader,checkCanonicalPointBounds} from '../tools/canonical-point-bounds-gpu.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const zip=readFileSync(new URL('../docs/evidence/canonical-point-bounds-20261116.zip',import.meta.url));
assert.equal(sha(zip),'7da31528ad68bc0d4d682908f2638cd49e409c514f835194360e55c6ff174289');
const files=unzipSync(zip),read=n=>Buffer.from(files[n]),json=n=>JSON.parse(read(n));
const p=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const e=loadRocketEvidence(new URL('../docs/evidence/point-coordinate-envelope-20261111/',import.meta.url),[]);
const canonical=p.blob(p.archive.cases.attribution.files['probe/budget-candidate-atmosphere.wgsl']).toString();
const fixture=pointGpuBoundsFixture(JSON.parse(e.blob(e.archive.cases.point.files['probe/contexts.json'])));
const historical=e.blob(e.archive.cases.point.files['probe/actual.bin']);
const selector=readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8');
const shader=canonicalPointBoundsShader(canonical,selector,fixture.rows.length);
function verify(actual){
  const result=checkCanonicalPointBounds(fixture,actual);
  for(let i=0;i<2186;i++)for(let k=0;k<5;k++)assert.ok(actual.subarray(i*96+16+k*16,i*96+32+k*16)
    .equals(historical.subarray((i*5+k)*16,(i*5+k+1)*16)),'Canonical scalar record changed');
  return result;
}
test('actual canonical bounds authenticate inputs, source, GPU outcome and all scalar records',()=>{
  for(const[name,hash]of Object.entries(json('manifest.json').hashes))assert.equal(sha(read(name)),hash);
  for(const name of ['tools/canonical-point-bounds-gpu.mjs','shaders/webgpu/canonical-point-coordinate-bounds.mjs'])
    assert.equal(read(name).toString(),readFileSync(new URL('../'+name,import.meta.url),'utf8'));
  assert.equal(read('probe/shader.wgsl').toString(),shader);
  assert.deepEqual(json('probe/contexts.json'),fixture.rows);assert.ok(read('probe/input.bin').equals(fixture.input));
  const owner=json('owner.json'),report=json('probe/report.json');
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);assert.equal(report.resourcesDestroyed,3);
  assert.ok(!json('probe/diagnostics.json').some(m=>m.type==='error'));
  assert.deepEqual(verify(read('probe/actual.bin')),{contexts:2186,bounded:2184,unknown:2,enclosed:10920,
    maxWidth:46.794677734375,canonicalZeroAngleUnknown:true});
});
test('canonical scalar and coordinate bound wrapper use raw atan2, never quotient substitution',()=>{
  const window={};vm.runInNewContext(selector,{window});const range=window.EngineWgslModuleSelector.functionRange;
  assert.equal(range(shader,'pointHeightCoordinate').text,range(canonical,'pointHeightCoordinate').text);
  vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/global-relief.js',import.meta.url),'utf8'),{window});
  const current=window.EngineShaderChunks.webgpuRay.createGlobalReliefWGSL();
  assert.equal(range(current,'pointHeightCoordinate').text,range(canonical,'pointHeightCoordinate').text,
    'Archived scalar coordinate expression must still be the current source graph');
  const wrapper=range(shader,'airPointCoordinateBounds').text;
  assert.equal((wrapper.match(/airIvPointAtan\(/g)||[]).length,2);
  assert.doesNotMatch(wrapper,/airIvFinitePointAngle/);assert.doesNotMatch(shader,/fn pointHeightAngleFinite/);
});
test('narrowing, scalar corruption, all-unknown and zero-angle promotion reject',()=>{
  const raw=read('probe/actual.bin'),narrow=Buffer.from(raw),value=raw.readFloatLE(16);
  narrow.writeFloatLE(value+1,0);narrow.writeFloatLE(value+1,4);assert.throws(()=>verify(narrow));
  const changed=Buffer.from(raw);changed.writeFloatLE(value+.0001,16);assert.throws(()=>verify(changed));
  const unknown=Buffer.from(raw);for(let i=0;i<2186;i++)[1,-1,1,-1].forEach((v,k)=>unknown.writeFloatLE(v,i*96+k*4));
  assert.throws(()=>verify(unknown));
  const zero=Buffer.from(raw),index=fixture.rows.findIndex(c=>c.name==='zero-angle-unknown');
  [-1e6,1e6,-1e6,1e6].forEach((v,k)=>zero.writeFloatLE(v,index*96+k*4));assert.throws(()=>verify(zero));
});
const validator=fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe',import.meta.url));
test('executed canonical coordinate shader validates in Naga',{skip:!existsSync(validator)},()=>{
  const result=spawnSync(validator,[],{input:shader,windowsHide:true,timeout:30000});
  assert.ifError(result.error);assert.equal(result.status,0,String(result.stderr));
});
