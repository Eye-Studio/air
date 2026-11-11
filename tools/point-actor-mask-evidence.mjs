import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {pointActorMaskFixture,pointActorMaskShader,checkPointActorMask} from './point-actor-mask-probe.mjs';

export function verifyPointActorMask(read,{field,records,canonicalSource,selectorSource}){
  const json=n=>JSON.parse(read(n)),owner=json('owner.json'),report=json('probe/report.json');
  assert.equal(owner.code,0);assert.equal(owner.passed,true);assert.equal(owner.deadlineExpired,false);
  assert.equal(report.passed,true);assert.equal(report.adapter.vendor,'nvidia');assert.equal(report.resourcesDestroyed,8);
  assert.deepEqual(report.errors,[]);assert.equal(report.validationError,undefined);
  const sha=b=>createHash('sha256').update(b).digest('hex');
  assert.equal(sha(field),report.fieldSha256);assert.equal(sha(records),report.recordsSha256);
  assert.equal(report.fieldBinding.packetBytes,field.length);assert.equal(report.fieldBinding.bindingBytes,20635844);
  const fixture=pointActorMaskFixture(field,records);
  assert.deepEqual(json('probe/contexts.json'),fixture.contexts);assert.deepEqual(json('probe/cases.json'),fixture.cases);
  assert.ok(read('probe/input.bin').equals(fixture.input));assert.ok(read('probe/toy-field.bin').equals(fixture.toyField));
  assert.equal(read('probe/shader.wgsl').toString(),pointActorMaskShader(canonicalSource,selectorSource));
  assert.ok(!json('probe/diagnostics.json').some(m=>m.type==='error'));
  const actual=read('probe/actual.bin'),result=checkPointActorMask(fixture,actual);assert.deepEqual(result,report.result);
  // Post-run independent acceptance: enclosure alone also admits all-zero
  // crossing outputs. Require the retained crossing to actually leave support.
  const crossing=fixture.contexts.findIndex(c=>c.name==='crossing');assert.ok(crossing>=0);
  const values=Array.from({length:5},(_,i)=>actual.readFloatLE((crossing*5+i)*16+8));
  assert.equal(values[0],0);assert.ok(values.at(-1)>0&&values.at(-1)<1);
  for(let i=1;i<values.length;i++)assert.ok(values[i]>=values[i-1]);
  return {...result,scope:report.scope};
}
