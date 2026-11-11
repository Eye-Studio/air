import assert from 'node:assert/strict';
import {boundHeightF32Envelope} from '../engine/world/height-f32-envelope.mjs';

export function verifyHeightF32EnvelopeEvidence(read){
  const json=n=>JSON.parse(read(n)),owner=json('owner.json'),r=json('probe/report.json');
  assert.equal(owner.code,0);assert.equal(owner.passed,true);assert.equal(owner.deadlineExpired,false);
  assert.equal(r.passed,true);assert.equal(r.adapter.vendor,'nvidia');assert.equal(r.resourcesDestroyed,3);assert.deepEqual(r.errors,[]);
  assert.equal(r.records,518);const cases=json('probe/cases.json'),bounds=json('probe/bounds.json'),input=read('probe/input.bin'),actual=read('probe/actual.bin');
  assert.equal(cases.length,518);assert.equal(bounds.length,518);assert.equal(input.length,518*32);assert.equal(actual.length,518*16);
  let misses=0;for(let i=0;i<518;i++){
    const[p,a,c,alpha,w,m]=cases[i].values,box=x=>({min:x,max:x});
    for(let k=0;k<8;k++)assert.equal(input.readFloatLE(i*32+k*4),cases[i].values[k]);
    const b=boundHeightF32Envelope({parent:box(p),actor:box(a),camera:box(c),actorWeight:[alpha,alpha],cameraWeight:[w,w],actorMask:[m,m]});assert.deepEqual(b,bounds[i]);
    assert.equal(b.gpuCertified,false);assert.equal(b.arithmeticModel,'linear-height-f32-64ops-v1');
    for(let k=0;k<4;k++){const v=actual.readFloatLE(i*16+k*4);assert.ok(Number.isFinite(v)&&b.min<=v&&v<=b.max);if(v<b.reference.min||v>b.reference.max)misses++;}
  }
  assert.ok(misses>0);assert.equal(misses,r.referenceMisses);
  assert.ok(!json('probe/diagnostics.json').some(m=>m.type==='error'));
  const source=read('probe/shader.wgsl').toString();assert.match(source,/canonical=mix\(p,a,alpha\);canonical\+=\(c-p\)\*w\*m/);assert.match(source,/outputs\[gid.x\]=vec4f\(canonical,expanded,alternate,fused\)/);
  return {records:518,variants:4,enclosed:2072,referenceMisses:misses,scope:r.scope};
}
