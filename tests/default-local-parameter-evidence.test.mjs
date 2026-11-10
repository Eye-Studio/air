import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const bytes=await readFile(new URL('../docs/evidence/default-local-parameter-20261110/qualification.zip',import.meta.url));
assert.equal(sha(bytes),'38792e5053cc150c57f704fda0d7829e9fca30032280fbb8bedca05fdf48422e');
const packed=unzipSync(bytes),index=JSON.parse(Buffer.from(packed['index.json']));
const get=name=>{
  const pin=index.entries[name];assert.ok(pin,name);
  const value=Buffer.from(packed['blobs/'+pin.sha256]);
  assert.equal(value.length,pin.bytes);assert.equal(sha(value),pin.sha256);return value;
};
const report=JSON.parse(get('probe/report.json'));
test('parameter candidate retains terminal owner and all authenticated artifacts',()=>{
  const owner=JSON.parse(get('owner.json'));
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.equal(report.passed,true);assert.equal(report.variant,'default-parameter-cost');
  assert.deepEqual(report.errors,[]);assert.equal(report.records.length,32);
  for(const [name,pin]of Object.entries(report.pins)){
    const data=get('probe/'+name);assert.equal(data.length,pin.bytes);assert.equal(sha(data),pin.sha256);
  }
});
test('parameter candidate retains every complete HDR frame and actual timing pair',()=>{
  for(const mode of [0,2,3,-1])for(const name of ['baseline','candidate'])for(let sample=0;sample<4;sample++){
    const frame=get(`probe/mode-${mode}-${name}-${sample}.bin`);
    assert.equal(frame.length,320*192*8);
    assert.deepEqual(frame,get(`probe/mode-${mode}-baseline-0.bin`));
    const rows=report.records.filter(r=>r.mode===mode&&r.name===name&&r.sample===sample);
    assert.equal(rows.length,1);
    const ticks=get(`probe/mode-${mode}-${name}-${sample}-timestamps.bin`);
    const ms=Number(ticks.readBigUInt64LE(8)-ticks.readBigUInt64LE(0))/1e6;
    assert.ok(ms>0&&Number.isFinite(ms));assert.equal(rows[0].gpuMs,ms);
  }
  const candidate=get('probe/candidate-directLighting.wgsl').toString();
  assert.doesNotMatch(candidate,/\bdefaultLocalSegment(?:End|Enabled)\b/);
  assert.match(candidate,/return intersectGravityBodyDistanceHit\(ro, rd, end\).t;/);
  assert.ok(JSON.parse(get('probe/local-light-witness.json')).headlampWitnessChannels>100);
});
test('compile regression is visible and cannot be called a startup success',()=>{
  const baseline=report.compiles.find(c=>c.label==='baseline-directLighting');
  const candidate=report.compiles.find(c=>c.label==='candidate-directLighting');
  assert.ok(baseline.ms>0&&candidate.ms>baseline.ms*1.10);
  assert.equal(baseline.cached,undefined);assert.equal(candidate.cached,undefined);
});
