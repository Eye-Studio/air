import assert from 'node:assert/strict';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import {buildCharacterRootUniform} from '../shaders/webgpu/character-root-uniform.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
export function verifyCharacterRootQueryEvidence(read,selectorSource){
  const json=n=>JSON.parse(read(n)),owner=json('owner.json'),r=json('probe/report.json');
  assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);assert.equal(owner.passed,true);
  assert.equal(r.passed,true);assert.equal(r.resourcesDestroyed,5);assert.deepEqual(r.errors,[]);
  assert.equal(r.adapter.vendor,'nvidia');assert.equal(r.alignment,256);assert.equal(r.states.length,8);
  const window={};vm.runInNewContext(selectorSource,{window});const selector=window.EngineWgslModuleSelector;
  const canonical=read('probe/canonical-character.wgsl').toString(),reference=read('probe/reference.wgsl').toString();
  assert.equal(selector.functionRange(reference,'characterBvhQuery').text,selector.functionRange(canonical,'characterBvhQuery').text);
  for(const base of [0,131264]){
    assert.equal(read(`probe/candidate-${base}.wgsl`).toString(),buildCharacterRootUniform(reference,{entryPoint:'main',rootFloatBase:base,selector,canonicalCharacterSource:canonical}));
  }
  const poses=[];
  const names=['synthetic','escape-mismatch','actor-0','actor-0.4'];
  assert.deepEqual(r.states.map(s=>s.name),names.flatMap(n=>[n+'-base0',n+'-base131264']));
  for(const s of r.states){
    const name=s.name.slice(0,s.name.lastIndexOf('-base')),packet=read('probe/'+name+'-packet.bin'),rays=read('probe/'+name+'-rays.bin');
    assert.equal(sha(packet),s.packetSha256);assert.equal(rays.length,s.rayCount*32);
    assert.equal(s.nodeCount*8,s.triangleOffset);assert.equal(s.duplicateBase,Math.ceil(packet.length/256)*64);
    assert.equal(s.count,s.rayCount*3);assert.equal(s.base*4%r.alignment,0);
    assert.equal(s.escapeMismatch,name==='escape-mismatch');
    const input=read('probe/'+s.name+'-input.bin');assert.equal(input.length,s.count*48);
    const a=read('probe/'+s.name+'-reference.bin'),b=read('probe/'+s.name+'-candidate.bin');
    assert.ok(a.equals(b));assert.equal(a.length,s.count*16);assert.equal(sha(a),s.sha256);
    let hits=0,misses=0;
    for(let kind=0;kind<3;kind++)for(let i=0;i<s.rayCount;i++){
      const at=(kind*s.rayCount+i)*48;assert.ok(input.subarray(at,at+32).equals(rays.subarray(i*32,i*32+32)));
      assert.equal(input.readInt32LE(at+32),kind===2?0:s.nodeCount);
      assert.equal(input.readInt32LE(at+36),kind===2?0:s.base+(kind===1?s.duplicateBase:0)+s.triangleOffset);
      assert.equal(input.readInt32LE(at+40),kind);
      const pos=(kind*s.rayCount+i)*16,values=[0,4,8,12].map(k=>a.readFloatLE(pos+k));
      assert.ok(values.every(Number.isFinite));assert.equal(values[3],kind);
      if(kind===2)assert.deepEqual(values,[-1,-1,0,2]);
      else{
        assert.equal(values[2],values[0]>0?1:0);
        if(kind===1)assert.ok(a.subarray(pos,pos+12).equals(a.subarray(i*16,i*16+12)));
        else if(values[0]>0)hits++;else misses++;
      }
    }
    assert.ok(hits>0&&misses>0);assert.equal(hits,s.hits);assert.equal(misses,s.misses);
    if(s.pose){assert.equal(s.pose.triangleCount,94800);assert.equal(s.nodeCount,189599);if(s.base===0)poses.push(a);}
  }
  assert.equal(poses.length,2);assert.ok(!poses[0].equals(poses[1]));
  for(const name of ['reference','candidate-0','candidate-131264'])assert.ok(!json(`probe/${name}-diagnostics.json`).some(m=>m.type==='error'));
  return {states:8,queryRecords:r.states.reduce((n,s)=>n+s.count,0),scope:r.scope};
}
