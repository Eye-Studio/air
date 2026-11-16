import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {conformingDepthRootTailFixture} from '../tools/conforming-depth-root-tail-gpu.mjs';
import {CONFORMING_ROOT_TAIL_ABI as ABI,validateConformingRootTailPrefix,verifyConformingDepthRootTail} from '../tools/helpers/conforming-depth-root-tail.mjs';
import {createReliefRootContinuationWGSL} from '../shaders/webgpu/relief-root-continuation.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';

const data=await conformingDepthRootTailFixture(),h=await loadRayTransport('direct'),selector=h.window.EngineWgslModuleSelector;
const fn=(source,name)=>selector.functionRange(source,name).text;
const driver=readFileSync(new URL('../tools/conforming-depth-root-tail-gpu.mjs',import.meta.url),'utf8');

test('retained actual tail buffers independently replay four new hits and four immutable controls',()=>{
  const read=name=>readFileSync(new URL('../docs/evidence/'+name,import.meta.url));
  const next=read('conforming-depth-root-tail-state-20261116.bin'),guards=read('conforming-depth-root-tail-guards-20261116.bin');
  const receipt=JSON.parse(read('conforming-depth-root-tail-20261116.json'));
  const sha=b=>createHash('sha256').update(b).digest('hex');
  assert.equal(sha(next),receipt.nextStateSHA256);assert.equal(sha(guards),receipt.guardSHA256);
  const replay=verifyConformingDepthRootTail(data.states,next,guards);
  assert.deepEqual(replay.after,{pending:0,hit:8,miss:0,invalid:0});
  assert.deepEqual(replay.records.slice(4).map(r=>r.steps),[1055,1189,1042,1052]);
  assert.equal(receipt.passed,true);assert.deepEqual(receipt.errors,[]);assert.deepEqual(receipt.cleanupErrors,[]);
  for(let i=0;i<8;i++)assert.equal(replay.records[i].result,receipt.result.records[i].result);
});

test('tracked receipt and saved 144B output yield four original hits and four pending 96B states',()=>{
  assert.equal(data.previousOutput.length,1152);assert.equal(data.states.length,768);
  assert.deepEqual(data.previousCounts,{pending:4,hit:4,miss:0,invalid:0});
  for(let i=0;i<8;i++)assert.ok(data.states.subarray(i*96,(i+1)*96).equals(data.previousOutput.subarray(i*144+48,(i+1)*144)));
  assert.equal(ABI.chunkSteps,1024);assert.equal(ABI.deadlineMs,90000);
  assert.doesNotMatch(readFileSync(new URL('../tools/helpers/conforming-depth-root-tail.mjs',import.meta.url),'utf8'),/\.air-agents/);
});

test('one entry retains original continuation arithmetic; completed states never enter advance',()=>{
  const original=createReliefRootContinuationWGSL(data.source,selector.functionRange);
  assert.equal(fn(data.program.code,'advanceReliefRoot'),fn(original,'advanceReliefRoot'));
  for(const name of ['proCameraRay','proScreenUv'])assert.equal(fn(data.program.code,name),fn(data.source,name));
  const entry=fn(data.program.code,'rootTailMain');
  assert.ok(entry.includes('if(state.control.x==0u){rootTailNext[i]=advanceReliefRoot(state,1024u,7u,11u);}'));
  assert.ok(entry.includes('else {rootTailNext[i]=state;}'));
  assert.equal(entry.split('advanceReliefRoot(').length,2);
  assert.doesNotMatch(data.program.code,/fn seedReliefRoot\(|fn beginReliefRoot\(|fn intersectGlobalReliefDistance\(/);
  assert.deepEqual(data.program.bindGroups.flatMap((d,g)=>d.entries.map(e=>g+':'+e.binding)),['0:0','0:18','3:0','3:1','3:2','3:3']);
});

test('GPU admission reconstructs production rays, shell range, original min/max and exact epoch',()=>{
  const entry=fn(data.program.code,'rootTailMain');
  for(const anchor of ['bitcast<vec3u>(state.rayOrigin.xyz)==bitcast<vec3u>(ro)',
    'bitcast<vec3u>(state.rayDirection.xyz)==bitcast<vec3u>(rd)',
    'state.rayOrigin.w==0.01&&state.rayDirection.w==1.0e12',
    'bitcast<u32>(state.interval.x)==bitcast<u32>(enter)',
    'bitcast<u32>(state.interval.y)==bitcast<u32>(exit)',
    'state.control.z==7u&&state.control.w==11u',
    'state.control.x!=0u||state.control.y==1024u',
    'if(!valid){var invalid=state;invalid.control.x=3u;'])assert.ok(entry.includes(anchor));
});

function syntheticTail(){
  const next=Buffer.from(data.states),guards=Buffer.alloc(128);
  let pendingIndex=0;
  for(let i=0;i<8;i++){
    const at=i*96,status=data.states.readUInt32LE(at+80),steps=data.states.readUInt32LE(at+84);
    [1,status,steps,Number(status===0)].forEach((v,k)=>guards.writeUInt32LE(v,i*16+k*4));
    if(status!==0)continue;
    const cursor=data.states.readFloatLE(at+64)+1;next.writeFloatLE(cursor,at+64);
    if(pendingIndex++%2===0){next.writeUInt32LE(1,at+80);next.writeUInt32LE(steps+1,at+84);next.writeFloatLE(cursor,at+72);}
    else next.writeUInt32LE(steps+1024,at+84);
  }
  return {next,guards};
}

test('synthetic one-chunk results preserve all terminal bytes and pending is not a miss',()=>{
  const {next,guards}=syntheticTail(),r=verifyConformingDepthRootTail(data.states,next,guards);
  assert.deepEqual(r.after,{pending:2,hit:6,miss:0,invalid:0});assert.equal(r.continuedRays,4);assert.equal(r.unchangedTerminalControls,4);
  assert.equal(r.records.filter(r=>r.terminalStateUnchanged===true).length,4);
  for(const key of ['firstRootCertified','meshCertified','qualityAccepted','performanceAccepted'])assert.equal(r[key],false);
});

test('unknown epoch, mesh-start, corrupted state, over-budget chunks and terminal mutations reject',()=>{
  for(const [offset,value,type]of [[88,8,'uint'],[12,100,'float'],[84,1025,'uint'],[64,NaN,'float']]){
    const previous=Buffer.from(data.states);previous[type==='uint'?'writeUInt32LE':'writeFloatLE'](value,offset);
    assert.throws(()=>validateConformingRootTailPrefix(previous));
  }
  const pending=Array.from({length:8},(_,i)=>i).find(i=>data.states.readUInt32LE(i*96+80)===0),at=pending*96;
  for(const mutate of [r=>r.next.writeUInt32LE(2049,at+84),r=>r.next.writeUInt32LE(3,at+80),
    r=>r.next.writeFloatLE(data.states.readFloatLE(at+64)-1,at+64),r=>r.next.writeFloatLE(1,48),
    r=>r.guards.writeUInt32LE(0,pending*16),r=>r.next.writeFloatLE(123,0)]){
    const r=syntheticTail();mutate(r);assert.throws(()=>verifyConformingDepthRootTail(data.states,r.next,r.guards));
  }
  const r=syntheticTail();assert.throws(()=>verifyConformingDepthRootTail(data.states,data.states,r.guards),/bounded chunk/);
});

test('tool has exactly one GPU dispatch, no prefix/scalar/field rerun and strict fence/failure receipts',()=>{
  assert.equal((driver.match(/dispatchWorkgroups\(/g)||[]).length,1);
  assert.match(driver,/pass\.dispatchWorkgroups\(1,1,1\)/);assert.match(driver,/deadlineMs:ABI.deadlineMs/);
  assert.doesNotMatch(driver,/seedReliefRoot\(|intersectGlobalReliefDistance\(|globalReliefField\(|prepareAdaptive|\.air-agents/);
  assert.ok(driver.includes("'previous-states.bin':data.states"));assert.ok(driver.includes("await save('next-states.bin',stateBytes)"));
  assert.ok(driver.indexOf('await device.queue.onSubmittedWorkDone()')<driver.indexOf('for(const b of owned.reverse())'));
  assert.ok(driver.includes("finally{await save('report.json',report);}"));
});

test('Naga validates the actual archived-source tail entry without GPU execution',t=>{
  const validator=process.env.AIR_WGSL_VALIDATOR??fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe',import.meta.url));
  if(!existsSync(validator)){t.skip('Existing Naga validator unavailable');return;}
  const r=spawnSync(validator,[],{input:data.program.code,encoding:'utf8',timeout:30000,windowsHide:true});
  assert.ifError(r.error);assert.equal(r.status,0,r.stderr+r.stdout);
});
