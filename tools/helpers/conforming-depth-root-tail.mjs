import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {loadConformingDepthRootWitnessFixture} from './conforming-depth-root-witness.mjs';
import {createReliefRootContinuationWGSL} from '../../shaders/webgpu/relief-root-continuation.mjs';
import {assembleBodyQueryModule} from '../../shaders/webgpu/body-query-stage.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
export const CONFORMING_ROOT_TAIL_ABI=Object.freeze({count:8,stateBytes:96,guardBytes:16,chunkSteps:1024,deadlineMs:90000});
const names=['pending','hit','miss','invalid'];
export function validateConformingRootTailPrefix(states){
  assert.equal(states.length,8*96);const counts={pending:0,hit:0,miss:0,invalid:0};
  for(let i=0;i<8;i++){
    const at=i*96,status=states.readUInt32LE(at+80),steps=states.readUInt32LE(at+84);
    for(let k=0;k<20;k++)assert.ok(Number.isFinite(states.readFloatLE(at+k*4)),'Finite saved state');
    assert.ok(status===0||status===1,'Only recorded pending/hit prefix states');counts[names[status]]++;
    assert.equal(states.readUInt32LE(at+88),7);assert.equal(states.readUInt32LE(at+92),11);
    assert.equal(states.readFloatLE(at+12),Math.fround(.01),'Original minT, not mesh-start');
    assert.equal(states.readFloatLE(at+28),Math.fround(1e12));
    const enter=states.readFloatLE(at+32),exit=states.readFloatLE(at+36),cursor=states.readFloatLE(at+64),t=states.readFloatLE(at+72);
    assert.ok(enter>=0&&enter<=cursor&&cursor<=exit);assert.ok(states.readFloatLE(at+40)>0&&states.readFloatLE(at+44)>=0);
    assert.ok([0,1].includes(states.readFloatLE(at+76)),'Saved retry flag');
    if(status===0){assert.equal(steps,1024);assert.equal(t,-1);}
    else {assert.ok(t>=0&&steps>0&&steps<=1024);}
  }
  assert.deepEqual(counts,{pending:4,hit:4,miss:0,invalid:0});return counts;
}

export function loadConformingDepthRootTailFixture(){
  const base=loadConformingDepthRootWitnessFixture();
  const stateBytes=readFileSync(new URL('../../docs/evidence/conforming-depth-root-state-20261116.bin',import.meta.url));
  const receiptBytes=readFileSync(new URL('../../docs/evidence/conforming-depth-root-witness-20261116.json',import.meta.url));
  assert.equal(sha(stateBytes),'8fbe9818a522ef1ec6f5061233a76f6accc43c9e5d6b3055ba0d58276958f33a');
  assert.equal(sha(receiptBytes),'144d678a3be90b028d7590bc21736d5b0b79763605fedb0566a3ca4d60f402c5');
  const receipt=JSON.parse(receiptBytes);assert.equal(receipt.passed,true);assert.deepEqual(receipt.errors,[]);assert.deepEqual(receipt.cleanupErrors,[]);
  assert.deepEqual(receipt.inputs,base.provenance);assert.deepEqual(receipt.records,base.records);
  assert.equal(receipt.fenced,true);assert.equal(receipt.buffersDestroyed,5);assert.equal(receipt.seedSHA256,sha(stateBytes));
  assert.equal(receipt.scalarControl.successfulControls,4);assert.deepEqual(receipt.seedControl.counts,{pending:4,hit:4,miss:0,invalid:0});
  assert.equal(stateBytes.length,8*144);const states=Buffer.alloc(8*96);
  for(let i=0;i<8;i++){
    const at=i*144,recorded=base.inputs.readFloatLE(i*16+8),scalar=receipt.scalarControl.records[i];
    assert.equal(scalar.recorded,recorded);assert.equal(stateBytes.readFloatLE(at+32),scalar.actual);
    assert.ok(stateBytes.subarray(at,at+32).equals(stateBytes.subarray(at+48,at+80)),'Saved prefix uses original GPU ray and min/max');
    assert.equal(stateBytes.readUInt32LE(at+32),stateBytes.readUInt32LE(at+120));
    if(recorded>=0){assert.equal(scalar.successfulControlMatched,true);assert.equal(stateBytes.readUInt32LE(at+32),base.inputs.readUInt32LE(i*16+8));}
    stateBytes.copy(states,i*96,at+48,at+144);
    assert.equal(receipt.seedControl.records[i].steps,states.readUInt32LE(i*96+84));
    assert.equal(receipt.seedControl.records[i].status,names[states.readUInt32LE(i*96+80)]);
  }
  const previousCounts=validateConformingRootTailPrefix(states);
  return {...base,states,previousOutput:stateBytes,previousReceipt:receiptBytes,previousCounts,
    tailProvenance:{previousStateSHA256:sha(stateBytes),previousReceiptSHA256:sha(receiptBytes),stateArraySHA256:sha(states)}};
}

export function createConformingDepthRootTailProgram(source,selector,contracts){
  assert.equal(sha(source),'e0e6b70d2c86fd7358011af67d8743b38e2026dc0e21cf4d918af30cef726a32');
  const continued=createReliefRootContinuationWGSL(source,selector.functionRange);
  const entry=`
struct RootTailPixel { pixel:vec2u,canonical:f32,candidate:f32, }
@group(3) @binding(0) var<storage,read> rootTailPrevious:array<ReliefRootState>;
@group(3) @binding(1) var<storage,read_write> rootTailNext:array<ReliefRootState>;
@group(3) @binding(2) var<storage,read> rootTailPixels:array<RootTailPixel>;
@group(3) @binding(3) var<storage,read_write> rootTailGuards:array<vec4u>;
@compute @workgroup_size(8) fn rootTailMain(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;if(i>=8u||i>=arrayLength(&rootTailPrevious)||i>=arrayLength(&rootTailNext)||i>=arrayLength(&rootTailPixels)||i>=arrayLength(&rootTailGuards)){return;}
  let state=rootTailPrevious[i];let pixel=rootTailPixels[i].pixel;
  let ro=uCamPos();let rd=proCameraRay(proScreenUv(vec2i(pixel),vec2u(uResolution())),vec2f(0.0),0.0);
  let shell=intersectGravityBodyShellRange(ro,rd,uGravityBodyRadius()+globalRelief[5]);
  let enter=max(max(0.01,shell.x),0.0);let exit=min(1.0e12,shell.y);
  let exactRay=all(bitcast<vec3u>(state.rayOrigin.xyz)==bitcast<vec3u>(ro))&&all(bitcast<vec3u>(state.rayDirection.xyz)==bitcast<vec3u>(rd));
  let originalRange=state.rayOrigin.w==0.01&&state.rayDirection.w==1.0e12&&bitcast<u32>(state.interval.x)==bitcast<u32>(enter)&&bitcast<u32>(state.interval.y)==bitcast<u32>(exit);
  let validState=state.control.z==7u&&state.control.w==11u&&state.control.x<=1u&&state.control.y<=1024u
    &&(state.control.x!=0u||state.control.y==1024u)&&state.cursor.x>=enter&&state.cursor.x<=exit;
  let valid=exactRay&&originalRange&&validState&&all(pixel<vec2u(uResolution()));
  if(!valid){var invalid=state;invalid.control.x=3u;rootTailNext[i]=invalid;rootTailGuards[i]=vec4u(0u,state.control.x,state.control.y,0u);return;}
  if(state.control.x==0u){rootTailNext[i]=advanceReliefRoot(state,1024u,7u,11u);}
  else {rootTailNext[i]=state;}
  rootTailGuards[i]=vec4u(1u,state.control.x,state.control.y,select(0u,1u,state.control.x==0u));
}`;
  const p=assembleBodyQueryModule(continued,selector,[{entries:contracts.sceneLayout},{entries:contracts.layouts.primary},{entries:[]}],entry,'rootTailMain',
    [{binding:0,visibility:4,buffer:{type:'read-only-storage',minBindingSize:96}},
      {binding:1,visibility:4,buffer:{type:'storage',minBindingSize:96}},
      {binding:2,visibility:4,buffer:{type:'read-only-storage',minBindingSize:16}},
      {binding:3,visibility:4,buffer:{type:'storage',minBindingSize:16}}]);
  for(const name of ['proCameraRay','proScreenUv'])assert.equal(selector.functionRange(p.code,name).text,selector.functionRange(source,name).text);
  assert.equal(selector.functionRange(p.code,'advanceReliefRoot').text,selector.functionRange(continued,'advanceReliefRoot').text);
  for(const [g,b]of p.bindGroups.slice(0,3).flatMap((d,g)=>d.entries.map(e=>[g,e.binding])))assert.ok(g===0&&[0,18].includes(b));
  return p;
}

export function verifyConformingDepthRootTail(previous,next,guards){
  const before=validateConformingRootTailPrefix(previous);assert.equal(next.length,8*96);assert.equal(guards.length,8*16);
  const after={pending:0,hit:0,miss:0,invalid:0},records=[];
  for(let i=0;i<8;i++){
    const at=i*96,oldStatus=previous.readUInt32LE(at+80),status=next.readUInt32LE(at+80),steps=next.readUInt32LE(at+84),oldSteps=previous.readUInt32LE(at+84);
    assert.equal(guards.readUInt32LE(i*16),1,'Exact source/ray/range/epoch GPU admission required');
    assert.equal(guards.readUInt32LE(i*16+4),oldStatus);assert.equal(guards.readUInt32LE(i*16+8),oldSteps);
    assert.equal(guards.readUInt32LE(i*16+12),Number(oldStatus===0));
    assert.ok(status<=2,'Invalid tail must fail, never become a miss');after[names[status]]++;
    assert.equal(next.readUInt32LE(at+88),7);assert.equal(next.readUInt32LE(at+92),11);
    assert.ok(next.subarray(at,at+48).equals(previous.subarray(at,at+48)),'Immutable ray, interval and derivative speed must be retained');
    for(let k=0;k<20;k++)assert.ok(Number.isFinite(next.readFloatLE(at+k*4)));
    if(oldStatus!==0)assert.ok(next.subarray(at,at+96).equals(previous.subarray(at,at+96)),'Completed hit state must stay byte-identical');
    else {
      assert.ok(steps>oldSteps&&steps<=oldSteps+1024,'Exactly one bounded chunk, no restart');
      if(status===0)assert.equal(steps,oldSteps+1024);
      assert.ok(next.readFloatLE(at+64)>=previous.readFloatLE(at+64),'Ordered traversal must not rewind');
    }
    const result=next.readFloatLE(at+72);assert.equal(result>=0,status===1);if(status!==1)assert.equal(result,-1);
    records.push({index:i,previousStatus:names[oldStatus],status:names[status],previousSteps:oldSteps,steps,
      previousCursor:previous.readFloatLE(at+64),cursor:next.readFloatLE(at+64),result,
      advanced:oldStatus===0,terminalStateUnchanged:oldStatus!==0?true:null});
  }
  return {before,after,records,continuedRays:4,unchangedTerminalControls:4,chunkSteps:1024,
    firstRootCertified:false,meshCertified:false,qualityAccepted:false,performanceAccepted:false};
}
