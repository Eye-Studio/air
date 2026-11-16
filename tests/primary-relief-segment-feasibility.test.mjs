import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {loadArchivedFrustumDepth} from '../tools/analyze-frustum-depth-residual.mjs';
import {primaryExhaustedPixels,analyzePrimarySegments,primarySegmentShader} from '../tools/primary-relief-segment-feasibility.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const zip=readFileSync(new URL('../docs/evidence/primary-segment-feasibility-20261116.zip',import.meta.url));
assert.equal(sha(zip),'e2b7948939f489e8042b12712dfb60a2d4ca23d7c757039d979b10e9f55e8076');
const files=unzipSync(zip),read=n=>Buffer.from(files[n]),json=n=>JSON.parse(read(n));
const f=loadArchivedFrustumDepth(),pixels=primaryExhaustedPixels(),raw=read('probe/output.bin');
const actual=analyzePrimarySegments(f,raw,pixels),shader=await primarySegmentShader(f,pixels);
test('fixed row-end/middle cohort authenticates actual GPU rays, source and original field',()=>{
  for(const[name,hash]of Object.entries(json('manifest.json').hashes))assert.equal(sha(read(name)),hash);
  assert.equal(read('tools/primary-relief-segment-feasibility.mjs').toString(),readFileSync(new URL('../tools/primary-relief-segment-feasibility.mjs',import.meta.url),'utf8'));
  assert.equal(pixels.length,19);assert.deepEqual(json('probe/pixels.json'),pixels);
  assert.deepEqual(pixels.at(-1),[324,64]);assert.equal(new Set(pixels.map(p=>p.join(','))).size,19);
  assert.equal(read('probe/source.wgsl').toString(),shader);
  assert.ok(read('probe/input.bin').equals(Buffer.from(Float32Array.from(pixels.flatMap(([x,y])=>[x,y,0,0])).buffer)));
  const report=json('probe/report.json'),owner=json('owner.json');
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.deepEqual(report.errors,[]);assert.ok(!report.diagnostics.some(m=>m.type==='error'));
  assert.deepEqual(report.sourceArchives,f.sourceArchives);
  const {errors,diagnostics,sourceArchives,...cpu}=report;assert.deepEqual(cpu,actual);
});
test('bounded canonical CPU model does not fabricate useful clearance or increase limits',()=>{
  assert.deepEqual([actual.queries,actual.clear,actual.blocked,actual.unknown,actual.unsupported],[152,0,0,19,0]);
  for(const row of actual.rows){
    assert.equal(row.queries,8);assert.equal(row.classification.firstRootCertified,false);
    assert.equal(row.classification.gpuCertified,false);assert.equal(row.classification.positivePrefix,null);
    assert.deepEqual(Object.values(row.reasons),[8]);
    assert.match(Object.keys(row.reasons)[0],/Parent direction requires positive normal Z and fixed normal X\/Y signs/);
    assert.equal(row.classification.firstUnresolved.reason,'query budget exhausted');
  }
  assert.equal(actual.visibilityAccepted,false);assert.equal(actual.fpsAccepted,false);
  assert.equal(actual.gpuFieldCertified,false);assert.equal(actual.ordinaryAccepted,false);
});
test('changed output markers, nonunit rays and fabricated report status reject',()=>{
  const bad=Buffer.from(raw);bad.writeFloatLE(-1,40);assert.throws(()=>analyzePrimarySegments(f,bad,pixels));
  const direction=Buffer.from(raw);direction.writeFloatLE(10,16);assert.throws(()=>analyzePrimarySegments(f,direction,pixels));
  assert.throws(()=>analyzePrimarySegments(f,raw.subarray(0,-48),pixels));
  const verifyReport=report=>assert.deepEqual(report,analyzePrimarySegments(f,raw,pixels));
  const fake=structuredClone(actual);fake.clear=19;fake.unknown=0;assert.throws(()=>verifyReport(fake));
});
const validator=fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe',import.meta.url));
test('executed primary camera/shell probe validates in Naga',{skip:!existsSync(validator)},()=>{
  const result=spawnSync(validator,[],{input:shader,windowsHide:true,timeout:30000});
  assert.ifError(result.error);assert.equal(result.status,0,String(result.stderr));
});
