import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {assertOverviewReliefPacket} from '../engine/terrain/relief-source-capability.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const archive=await readFile(new URL('../docs/evidence/default-overview-20261110/qualification.zip',import.meta.url));
assert.equal(sha(archive),'d887271a398cf39a1401737d16423a982ff3d93f27d694ebb8afe759d5404505');
const files=unzipSync(archive),index=JSON.parse(Buffer.from(files['index.json']));
const get=name=>{
  const pin=index.entries[name];assert.ok(pin);
  const value=Buffer.from(files['blobs/'+pin.sha256]);
  assert.equal(value.length,pin.bytes);assert.equal(sha(value),pin.sha256);return value;
};
const admission=JSON.parse(await readFile(new URL('../docs/evidence/default-overview-20261110/admission.json',import.meta.url),'utf8'));
test('equal full images do not qualify a shader that rejects the actual fine terrain packet',()=>{
  const owner=JSON.parse(get('owner.json')),report=JSON.parse(get('probe/report.json'));
  assert.equal(owner.passed,true);assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
  const raw=get('probe/scene-18.bin');
  const packet=new Float32Array(raw.buffer,raw.byteOffset,raw.byteLength/4);
  assert.equal(packet[0],1);assert.equal(packet[9],2332816);assert.equal(packet[10],602);
  assert.equal(packet.length,2695220);
  assert.throws(()=>assertOverviewReliefPacket(packet),/extent/);
  const code=get('probe/candidate-directLighting.wgsl').toString();
  assert.match(code,/return globalRelief\[9\] == 0\.0 && globalRelief\[15\] == 0\.0;/);
  for(const mode of [0,2,3,-1])for(const name of ['baseline','candidate'])for(let sample=0;sample<4;sample++)
    assert.deepEqual(get(`probe/mode-${mode}-${name}-${sample}.bin`),get(`probe/mode-${mode}-baseline-0.bin`));
  assert.equal(admission.accepted,false);assert.equal(admission.runtimeActivation,false);
});
