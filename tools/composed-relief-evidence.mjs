import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {composedReliefFixture,composedReliefShader,checkComposedRelief} from './composed-relief-probe.mjs';

export function verifyComposedRelief(read,{uniforms,records,field,canonicalSource,selectorSource}){
  const json=n=>JSON.parse(read(n)),owner=json('owner.json'),report=json('probe/report.json');
  assert.equal(owner.code,0);assert.equal(owner.passed,true);assert.equal(owner.deadlineExpired,false);
  assert.equal(report.passed,true);assert.equal(report.adapter.vendor,'nvidia');assert.equal(report.resourcesDestroyed,5);
  assert.deepEqual(report.errors,[]);assert.equal(report.validationError,undefined);
  const sha=b=>createHash('sha256').update(b).digest('hex');
  for(const[name,value]of Object.entries({uniforms,records,field}))assert.equal(sha(value),report[name+'Sha256']);
  assert.equal(report.fieldBinding.bindingBytes,20635844);assert.equal(report.fieldBinding.packetBytes,field.length);
  const fixture=composedReliefFixture(uniforms,records,field);
  assert.deepEqual(json('probe/contexts.json'),fixture.contexts);assert.deepEqual(json('probe/cases.json'),fixture.cases);
  assert.ok(read('probe/input.bin').equals(fixture.input));assert.ok(read('probe/uniforms.bin').equals(uniforms));
  assert.equal(read('probe/shader.wgsl').toString(),composedReliefShader(canonicalSource,selectorSource,fixture.cases.length));
  assert.ok(!json('probe/diagnostics.json').some(m=>m.type==='error'));
  const actual=read('probe/actual.bin'),result=checkComposedRelief(fixture,actual);assert.deepEqual(result,report.result);
  for(const name of ['actor-blend','camera-correction']){
    const index=fixture.contexts.findIndex(c=>c.name===name);
    for(let k=0;k<5;k++){
      const at=(index*5+k)*32,fieldValue=actual.readFloatLE(at),parent=actual.readFloatLE(at+4),altitude=actual.readFloatLE(at+8);
      const actor=actual.readFloatLE(at+16),weight=actual.readFloatLE(at+20);
      const mutedHeight=name==='actor-blend'?parent:Math.fround(Math.fround(parent*Math.fround(1-weight))+Math.fround(actor*weight));
      assert.ok(Math.abs(fieldValue-Math.fround(altitude-mutedHeight))>.001,'Actual field must witness '+name);
    }
  }
  return {...result,scope:report.scope};
}
