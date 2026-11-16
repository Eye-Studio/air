import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {intervalCoreCases,intervalCoreProbeWgsl,checkIntervalCoreOutput} from '../tools/f32-interval-core-gpu.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const zip=readFileSync(new URL('../docs/evidence/f32-interval-core-gpu-20261116.zip',import.meta.url));
assert.equal(sha(zip),'2a04b0e78b6090802ed56283608135a9d420738f2e29c7580e56bfdd645062a7');
const files=unzipSync(zip),read=n=>Buffer.from(files[n]),json=n=>JSON.parse(read(n));
const cases=intervalCoreCases(),raw=read('probe/outputs.bin');
test('GPU receipt authenticates source, complete input corpus, completion and output',()=>{
  for(const [name,hash]of Object.entries(json('manifest.json').hashes))assert.equal(sha(read(name)),hash);
  for(const name of ['tools/f32-interval-core-gpu.mjs','shaders/webgpu/f32-interval-core.mjs'])
    assert.equal(read(name).toString(),readFileSync(new URL('../'+name,import.meta.url),'utf8'));
  assert.equal(read('probe/probe.wgsl').toString(),intervalCoreProbeWgsl);
  const words=new Uint32Array(cases.length*16),floats=new Float32Array(words.buffer);
  cases.forEach(({op,values},i)=>{words[i*16]=op;floats.set(values,i*16+1);});
  assert.ok(read('probe/inputs.bin').equals(Buffer.from(words.buffer)));
  const owner=json('owner.json');assert.equal(owner.code,0);assert.equal(owner.passed,true);assert.equal(owner.deadlineExpired,false);
  assert.deepEqual(json('probe/report.json'),{...checkIntervalCoreOutput(cases,raw),errors:[]});
  assert.deepEqual([cases.length,cases.filter(c=>!c.invalid).length,cases.filter(c=>c.invalid).length],[680,671,9]);
});
test('independent arithmetic checks reject narrowed bounds, invalid promotion and truncated output',()=>{
  assert.doesNotThrow(()=>checkIntervalCoreOutput(cases,raw));
  const narrowed=Buffer.from(raw);narrowed.writeFloatLE(2,0);narrowed.writeFloatLE(3,4);
  assert.throws(()=>checkIntervalCoreOutput(cases,narrowed));
  const promoted=Buffer.from(raw),invalid=cases.findIndex(c=>c.invalid);
  promoted.writeFloatLE(1,invalid*16+12);assert.throws(()=>checkIntervalCoreOutput(cases,promoted));
  assert.throws(()=>checkIntervalCoreOutput(cases,raw.subarray(0,-16)));
});
const validator=fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe',import.meta.url));
test('the actual executed interval module also validates in Naga',{skip:!existsSync(validator)},()=>{
  const result=spawnSync(validator,[],{input:intervalCoreProbeWgsl,windowsHide:true,timeout:30000});
  assert.ifError(result.error);assert.equal(result.status,0,String(result.stderr));
});
