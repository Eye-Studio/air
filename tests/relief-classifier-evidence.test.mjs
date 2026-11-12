import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {buildComposedReliefEnvelope} from '../engine/world/composed-relief-envelope.mjs';
import {classifyEnvelopeRay} from '../engine/world/envelope-ray-classifier.mjs';

const evidence=loadRocketEvidence(new URL('../docs/evidence/relief-classifier-20261111/',import.meta.url),[]);
const upstream=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const read=n=>evidence.blob(evidence.archive.cases.classifier.files[n]);
const parent=n=>upstream.blob(upstream.archive.cases.attribution.files['probe/'+n]);
const inputs=JSON.parse(read('probe/inputs.json')),results=JSON.parse(read('probe/results.json')),report=JSON.parse(read('probe/report.json'));

test('CPU traversal archive authenticates actual requested and clipped domains, all 273 rays and controls',()=>{
  assert.equal(evidence.manifest.sha256,'52255531bf70fb6dee4f29e82604639266e8c22e2512678ea35735f2615e4463');
  assert.equal(upstream.manifest.sha256,'a1f9e06018aaae46fd680b00424cac9ab35e46ea1d11509142bb50a02961f58e');
  assert.equal(JSON.parse(read('owner.json')).code,0);assert.equal(JSON.parse(read('failed-preflight/owner.json')).code,1);
  for(const[name,file]of Object.entries({uniforms:'query-uniforms-sun-0-horizon.bin',records:'query-samples-sun-0-horizon.bin',field:'global-relief.bin'}))
    assert.equal(createHash('sha256').update(parent(file)).digest('hex'),report[name+'Sha256']);
  const u=parent('query-uniforms-sun-0-horizon.bin'),records=parent('query-samples-sun-0-horizon.bin');let next=0;
  for(let i=0;i<records.length;i+=128)if(records.readUInt32LE(i+124)===0x41515259){
    const v=inputs[next++];assert.equal(v.name,`ray${i/128}`);
    assert.deepEqual(v.origin,[0,4,8].map(k=>records.readFloatLE(i+k)));assert.deepEqual(v.direction,[16,20,24].map(k=>records.readFloatLE(i+k)));
    assert.deepEqual([v.requestedMinT,v.requestedMaxT,v.t0,v.t1],[12,28,32,36].map(k=>records.readFloatLE(i+k)));
    assert.deepEqual(v.cameraPosition,[16,20,24].map(k=>u.readFloatLE(k)));assert.deepEqual(v.bodyCenter,[224,228,232].map(k=>u.readFloatLE(k)));
    assert.equal(v.bodyRadius,u.readFloatLE(356));assert.equal(v.cameraHeight,u.readFloatLE(236));assert.ok(v.t1<v.requestedMaxT);
  }
  assert.equal(next,273);assert.equal(inputs.length,276);assert.equal(results.length,276);
  // This retained capture used the pre-elision model; do not relabel it as a
  // run of the new optional branch. Exact default outcomes are replayed below.
  assert.equal(createHash('sha256').update(read('probe/composed-relief-envelope.mjs')).digest('hex'),
    '7dada059d85e093aa2cfb674f317162da689f2bcfa2e960fa6a77d7f4bbbf253');
  // Historical classifier bytes stay pinned; the current opt-in prefix mode
  // is new source, while every default result/leaf is replayed exactly below.
  assert.equal(createHash('sha256').update(read('probe/envelope-ray-classifier.mjs')).digest('hex'),
    '67734fbec3c374f20e67c10b832e773cc299ad4ee643e2afa91baa0a248f5f86');
  for(const name of ['parent-grid-height-envelope.mjs','planet-height-envelope.mjs','height-f32-envelope.mjs'])
    assert.ok(read('probe/'+name).equals(readFileSync(new URL('../engine/world/'+name,import.meta.url))));
});

test('all recorded CPU outcomes and exact interval leaves reproduce without converting any exhaustion into a miss',()=>{
  const bytes=parent('global-relief.bin'),model=buildComposedReliefEnvelope(new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length)));
  const counts={clear:0,blocked:0,unknown:0};let queries=0;
  for(const [index,input]of inputs.entries()){
    const result=classifyEnvelopeRay({...report.policy,t0:input.t0,t1:input.t1,query:(t0,t1)=>model.querySegment({...input,t0,t1})});
    assert.equal(results[index].name,input.name);assert.deepEqual(result,results[index].result);
    assert.equal(result.gpuCertified,false);assert.equal(result.firstRootCertified,false);
    if(index<273){counts[result.status]++;queries+=result.queries;assert.equal(result.status,'unknown');
      assert.equal(result.leaves[0].t0,input.t0);assert.equal(result.leaves.at(-1).t1,input.t1);
      for(let k=1;k<result.leaves.length;k++)assert.equal(result.leaves[k-1].t1,result.leaves[k].t0);}
  }
  assert.deepEqual(counts,{clear:0,blocked:0,unknown:273});assert.deepEqual(counts,evidence.manifest.result);assert.equal(queries,34944);
  assert.equal(results[273].result.status,'blocked');assert.equal(results[274].result.status,'clear');assert.equal(results[275].result.status,'blocked');
});
