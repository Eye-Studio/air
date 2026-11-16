import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {primaryPrefixFixture,primaryPrefixStepShader,checkPrimaryPrefix} from '../tools/primary-relief-prefix-probe.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const zip=readFileSync(new URL('../docs/evidence/primary-prefix-20261116.zip',import.meta.url));
assert.equal(sha(zip),'46dde331354198773e7d2766869fe9f5c2f3d009ed5cb2d25636474874541f6f');
const files=unzipSync(zip),read=n=>Buffer.from(files[n]),json=n=>JSON.parse(read(n));
const fixture=primaryPrefixFixture(),raw=read('probe/output.bin'),actual=checkPrimaryPrefix(fixture,raw);
const shader=await primaryPrefixStepShader(fixture.f);
test('prefix and actual GPU first conservative step retain authenticated source and rays',()=>{
  for(const[name,hash]of Object.entries(json('manifest.json').hashes))assert.equal(sha(read(name)),hash);
  assert.equal(read('tools/primary-relief-prefix-probe.mjs').toString(),readFileSync(new URL('../tools/primary-relief-prefix-probe.mjs',import.meta.url),'utf8'));
  assert.equal(read('probe/source.wgsl').toString(),shader);assert.ok(read('probe/input.bin').equals(Buffer.from(fixture.input.buffer)));
  const owner=json('owner.json'),report=json('probe/report.json');
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.deepEqual(report.errors,[]);assert.ok(!report.diagnostics.some(m=>m.type==='error'));
  const {errors,diagnostics,...data}=report;assert.deepEqual(data,actual);
});
test('one source-cell prefix is positive in CPU model but shorter than current safe step',()=>{
  assert.equal(fixture.span,28.438681975192555);
  assert.deepEqual([actual.queries,actual.positive,actual.longerThanBaseline],[19,19,0]);
  for(const row of actual.rows){
    assert.equal(row.bound.status,'bounded');assert.ok(row.bound.field.min>64);
    assert.ok(row.field>=row.bound.field.min&&row.field<=row.bound.field.max);
    assert.ok(row.baselineSpan>29.59&&row.baselineSpan<29.60);
    assert.ok(row.prefixSpan<row.baselineSpan);
  }
  assert.equal(actual.visibilityAccepted,false);assert.equal(actual.gpuFieldCertified,false);
  assert.equal(actual.ordinaryAccepted,false);assert.equal(actual.fpsAccepted,false);
});
test('all sampled field and coordinate helper bodies remain the canonical source',async()=>{
  const h=await loadRayTransport('direct'),range=h.window.EngineWgslModuleSelector.functionRange;
  for(const name of ['globalReliefTraceSample','globalReliefField','globalReliefRadialAltitude','proCameraRay','intersectGravityBodyShellRange'])
    assert.equal(range(shader,name).text,range(fixture.f.source,name).text);
  const root=range(fixture.f.source,'intersectGlobalReliefDistance').text;
  const rate=root.slice(root.indexOf('    var rate = trace.y * rdLen;'),root.indexOf('    let factor = select(GLOBAL_RELIEF_OVERRELAX, 1.0, retryConservative);'));
  assert.ok(range(shader,'airFirstConservativeStep').text.includes(rate));
  assert.doesNotMatch(range(shader,'airFirstConservativeStep').text,/GLOBAL_RELIEF_OVERRELAX|for\s*\(/);
});
test('invalid GPU step metadata and fabricated benefit reject',()=>{
  const bad=Buffer.from(raw);bad.writeFloatLE(-1,8);assert.throws(()=>checkPrimaryPrefix(fixture,bad));
  const start=Buffer.from(raw);start.writeFloatLE(1,12);assert.throws(()=>checkPrimaryPrefix(fixture,start));
  assert.throws(()=>checkPrimaryPrefix(fixture,raw.subarray(0,-16)));
  const forged=structuredClone(actual);forged.longerThanBaseline=19;
  assert.throws(()=>assert.deepEqual(forged,checkPrimaryPrefix(fixture,raw)));
});
const validator=fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe',import.meta.url));
test('executed first-step probe validates in Naga',{skip:!existsSync(validator)},()=>{
  const result=spawnSync(validator,[],{input:shader,windowsHide:true,timeout:30000});
  assert.ifError(result.error);assert.equal(result.status,0,String(result.stderr));
});
