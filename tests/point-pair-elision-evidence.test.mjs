import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyPointPairElision} from '../tools/point-pair-elision-evidence.mjs';

const e=loadRocketEvidence(new URL('../docs/evidence/point-pair-elision-20261111/',import.meta.url),[]);
const p=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const c=loadRocketEvidence(new URL('../docs/evidence/composed-relief-controls-20261111/',import.meta.url),[]);
const read=n=>e.blob(e.archive.cases.elision.files[n]),parent=n=>p.blob(p.archive.cases.attribution.files['probe/'+n]);
const ref=n=>c.blob(c.archive.cases.composed.files['probe/'+n]);
const options={plain:parent('budget-candidate-atmosphere.wgsl').toString(),instrumented:parent('atmosphere-query-counters.wgsl').toString(),
  uniforms:parent('query-uniforms-sun-0-horizon.bin'),field:parent('global-relief.bin'),records:parent('query-samples-sun-0-horizon.bin'),
  referenceInput:ref('input.bin'),referenceActual:ref('actual.bin'),selectorSource:readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8')};

test('actual exact point-pair field/query replay preserves failed scalar and passed query cost gates separately',()=>{
  assert.equal(e.manifest.sha256,'4814f8fb297a480a30fae413b78cebfe5214af48684c7e79b70019ba15c8fd45');
  assert.equal(p.manifest.sha256,'a1f9e06018aaae46fd680b00424cac9ab35e46ea1d11509142bb50a02961f58e');
  assert.equal(c.manifest.sha256,'cd6938b8269b5836c87440e9eab6de60abb1a75b3a14f5a3bac9e8b7a7152c19');
  assert.deepEqual(verifyPointPairElision(read,options),e.manifest.result);
  for(const role of ['scalar','query'])assert.ok(read(role+'/probe/builder.mjs').equals(readFileSync(new URL('../shaders/webgpu/point-pair-parent-elision.mjs',import.meta.url))));
  assert.ok(read('scalar/probe/driver.mjs').equals(readFileSync(new URL('../tools/point-pair-elision-gpu.mjs',import.meta.url))));
  // Historical driver lacked input hashes; the future metadata-only fix is
  // not retroactively part of this captured run.
  assert.equal(createHash('sha256').update(read('query/probe/driver.mjs')).digest('hex'),'5687a798778cd1a2b1387720655d0458cfa18edb68e26e3c50e833c413fa1ebd');
  assert.ok(read('query/probe/timing-helper.mjs').equals(readFileSync(new URL('../tools/helpers/timed-compute-pair.mjs',import.meta.url))));
});

test('raw record changes cannot hide behind identical final capped misses',()=>{
  const records=Buffer.from(read('query/probe/candidate-records.bin'));records.writeUInt32LE(0,1536*128+64);
  assert.throws(()=>verifyPointPairElision(n=>n==='query/probe/candidate-records.bin'?records:read(n),options));
  const scalar=Buffer.from(read('scalar/probe/candidate-actual.bin'));scalar.writeFloatLE(0,0);
  assert.throws(()=>verifyPointPairElision(n=>n==='scalar/probe/candidate-actual.bin'?scalar:read(n),options));
});

test('timing corruption, source mutation and relabeling a failed cost gate reject',()=>{
  const raw=Buffer.from(read('query/probe/timestamps.bin'));raw.writeBigUInt64LE(0n,8);
  assert.throws(()=>verifyPointPairElision(n=>n==='query/probe/timestamps.bin'?raw:read(n),options));
  const report=JSON.parse(read('scalar/probe/report.json'));report.costPass=true;
  assert.throws(()=>verifyPointPairElision(n=>n==='scalar/probe/report.json'?Buffer.from(JSON.stringify(report)):read(n),options));
  const code=read('query/probe/candidate.wgsl').toString().replace('if (sample.y == 1.0)','if (sample.y >= 0.0)');
  assert.throws(()=>verifyPointPairElision(n=>n==='query/probe/candidate.wgsl'?Buffer.from(code):read(n),options));
});
