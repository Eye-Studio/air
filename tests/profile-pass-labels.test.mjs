import test from 'node:test';
import assert from 'node:assert/strict';
import {profilePassLabels} from '../tools/helpers/profile-pass-labels.mjs';
test('profile labels retain default identity and forward pass methods with correct receiver',()=>{
  const calls=[],pass={end(){assert.equal(this,pass);calls.push('end');},setPipeline(p){assert.equal(this,pass);calls.push(p);}},
    encoder={pushDebugGroup(s){calls.push(s);},popDebugGroup(){calls.push('pop');},
      beginComputePass(d){assert.equal(this,encoder);calls.push(d);return pass;},finish(){assert.equal(this,encoder);return 42;}};
  assert.equal(profilePassLabels(encoder),encoder);assert.throws(()=>profilePassLabels(encoder,'other'));
  const proxy=profilePassLabels(encoder,'candidate'),descriptor={label:'specular'};
  const p=proxy.beginComputePass(descriptor);p.setPipeline('pipeline');p.end();assert.equal(proxy.finish(),42);
  assert.deepEqual(calls,['AirLocalProfile/candidate/specular',descriptor,'pipeline','end','pop']);
});
test('profile ranges close on begin failure and on pass end failure',()=>{
  for(const fail of ['begin','end']){
    const calls=[],encoder={pushDebugGroup(){calls.push('push');},popDebugGroup(){calls.push('pop');},
      beginRenderPass(){if(fail==='begin')throw Error('begin');return{end(){throw Error('end');}};}};
    assert.throws(()=>profilePassLabels(encoder,'reference').beginRenderPass({}).end(),new RegExp(fail));
    assert.deepEqual(calls,['push','pop']);
  }
});

test('optional pipeline ranges map actual objects and close before pipeline changes and pass end',()=>{
  const calls=[],a={},b={},pass={
    setPipeline(p){calls.push(p===a?'set-a':'set-b');},pushDebugGroup(s){calls.push(s);},popDebugGroup(){calls.push('inner-pop');},end(){calls.push('end');}},
    encoder={pushDebugGroup(s){calls.push(s);},popDebugGroup(){calls.push('outer-pop');},beginComputePass(){return pass;}};
  const p=profilePassLabels(encoder,'candidate',v=>v===a?'p1':v===b?'p2':null).beginComputePass({label:'specular'});
  p.setPipeline(a);p.setPipeline(b);p.end();
  assert.deepEqual(calls,['AirLocalProfile/candidate/specular','set-a','AirLocalPipeline/candidate/p1','inner-pop',
    'set-b','AirLocalPipeline/candidate/p2','inner-pop','end','outer-pop']);
});

test('workload role labels pass identity without claiming reference/candidate ownership',()=>{
  const calls=[],pass={end(){calls.push('end');}},encoder={
    pushDebugGroup(label){calls.push(label);},popDebugGroup(){calls.push('pop');},beginComputePass(){return pass;}};
  profilePassLabels(encoder,'workload').beginComputePass({label:'pro-atmosphere'}).end();
  assert.deepEqual(calls,['AirLocalProfile/workload/pro-atmosphere','end','pop']);
  for(const role of ['other','canonical','',false])assert.throws(()=>profilePassLabels(encoder,role),/Profile owner role/);
});

test('optional pass resolver receives original descriptor and supports immutable phase labels',()=>{
  const calls=[],descriptor=Object.freeze({label:'atmosphere'}),pass={end(){calls.push('end');}},encoder={
    pushDebugGroup(label){calls.push(label);},popDebugGroup(){calls.push('pop');},
    beginComputePass(value){assert.strictEqual(value,descriptor);return pass;}};
  let phase='warm',reads=0;
  const wrapped=profilePassLabels(encoder,'workload',null,(value,key)=>{
    assert.strictEqual(value,descriptor);assert.equal(key,'beginComputePass');reads++;return `RocketCapture/${phase}/${value.label}`;
  });
  const first=wrapped.beginComputePass(descriptor);phase='steady';first.end();wrapped.beginComputePass(descriptor).end();
  assert.equal(reads,2);
  assert.deepEqual(calls,['AirLocalProfile/workload/RocketCapture/warm/atmosphere','end','pop',
    'AirLocalProfile/workload/RocketCapture/steady/atmosphere','end','pop']);
});

test('invalid or failed pass resolver produces no open debug group or native pass',()=>{
  const encoder={pushDebugGroup(){assert.fail('Unexpected debug group');},beginComputePass(){assert.fail('Unexpected pass');}};
  assert.throws(()=>profilePassLabels(encoder,'workload',null,{}),/pass label resolver/);
  const failure=Error('resolver failed');
  assert.throws(()=>profilePassLabels(encoder,'workload',null,()=>{throw failure;}).beginComputePass({}),error=>error===failure);
  for(const result of ['',null,42])assert.throws(()=>profilePassLabels(encoder,'workload',null,()=>result).beginComputePass({}),/pass label/);
  assert.strictEqual(profilePassLabels(encoder,null,null,{}),encoder);
});
