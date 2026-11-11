import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {buildAtmosphereQueryCounters} from './helpers/atmosphere-query-counters.mjs';
import {buildAtmosphereQuerySamples} from './helpers/atmosphere-query-samples.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
export function verifyAtmosphereQueryAttribution(read,selectorSource){
  const json=n=>JSON.parse(read(n)),owner=json('owner.json'),settings=json('probe/input-settings.json');
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.equal(settings.atmosphereQueryCounters,true);assert.equal(settings.solarSubset,'0deg-horizon-only');assert.equal(settings.atmosphereQueryBudget,1e-4);
  const sweep=json('probe/sun-sweep.json');assert.equal(sweep.states.length,1);
  assert.equal(sweep.states[0].name,'horizon');assert.equal(sweep.states[0].elevation,0);assert.deepEqual(sweep.errors,[]);
  const reference=read('probe/budget-canonical-atmosphere.wgsl'),bounded=read('probe/budget-candidate-atmosphere.wgsl');assert.ok(reference.equals(bounded));
  const window={};vm.runInNewContext(selectorSource,{window});
  const built=(settings.atmosphereQuerySamples?buildAtmosphereQuerySamples:buildAtmosphereQueryCounters)(reference.toString(),{selector:window.EngineWgslModuleSelector});
  const instrumented=read('probe/atmosphere-query-counters.wgsl');assert.equal(instrumented.toString(),built.source);
  const labels=json('probe/atmosphere-query-counter-labels.json');assert.deepEqual(labels,built.labels);assert.equal(labels.length,16);
  assert.ok(!json('probe/atmosphere-query-counter-diagnostics.json').some(m=>m.type==='error'));
  const hdr=json('probe/hdr-sun-0-horizon.json');assert.equal(hdr.queryAttribution.byteExact,true);
  assert.equal(hdr.queryAttribution.referenceSha256,sha(reference));assert.equal(hdr.queryAttribution.instrumentedSha256,sha(instrumented));
  const a=read('probe/hdr-sun-0-horizon-canonical.bin'),b=read('probe/hdr-sun-0-horizon-candidate.bin');
  assert.ok(a.equals(b));assert.ok(a.length>0);assert.equal(sha(a),hdr.raw.canonicalSha256);assert.equal(sha(b),hdr.raw.candidateSha256);assert.equal(hdr.analysis.status,'PASS');
  const raw=read('probe/query-counters-sun-0-horizon.bin'),summary=json('probe/query-counters-sun-0-horizon.json');
  assert.deepEqual([summary.width,summary.height,summary.layers],[512,320,4]);assert.equal(raw.length,512*320*4*16);
  const values=labels.map((label,index)=>{let sum=0,max=0,nonzeroPixels=0;
    for(let p=0;p<512*320;p++){const n=raw.readUInt32LE((Math.floor(index/4)*512*320+p)*16+index%4*4);sum+=n;max=Math.max(max,n);if(n)nonzeroPixels++;}
    return {label,sum,max,nonzeroPixels};});
  assert.deepEqual(summary.values,values);assert.ok(values[1].sum>0);assert.ok(values[6].sum>0);assert.ok(values[9].sum>0);
  let sampled;
  if(settings.atmosphereQuerySamples){
    const contract=json('probe/atmosphere-query-sample-contract.json');
    assert.deepEqual(contract,{recordBytes:built.recordBytes,recordCount:built.recordCount,returnClasses:built.returnClasses});
    const samples=read('probe/query-samples-sun-0-horizon.bin');assert.equal(samples.length,3072*128);
    assert.equal(read('probe/query-uniforms-sun-0-horizon.bin').length,496);
    sampled={count:0,returnCounts:{},iterations:0,retries:0,stagnations:0,backwards:0};
    const classes=new Map(Object.entries(contract.returnClasses).map(([k,v])=>[v,k]));
    for(let i=0;i<3072;i++){
      const at=i*128,word=k=>samples.readUInt32LE(at+k*4),float=k=>samples.readFloatLE(at+k*4);
      if(word(31)!==0x41515259){for(let k=0;k<32;k++)assert.equal(word(k),0xdeadbeef,'Unused sample retains poison');continue;}
      const [x,y,ordinal]=[word(28),word(29),word(30)];assert.ok(x<512&&y<320&&x%32===16&&y%20===10&&ordinal<12);
      assert.equal(i,(Math.floor(y/20)*16+Math.floor(x/32))*12+ordinal);
      const name=classes.get(word(15));assert.ok(name,'Known return class');sampled.count++;sampled.returnCounts[name]=(sampled.returnCounts[name]??0)+1;
      for(let k=0;k<8;k++)assert.ok(Number.isFinite(float(k)),'Finite captured ray');
      assert.ok(Math.abs(Math.hypot(float(4),float(5),float(6))-1)<1e-5);
      if(word(15)>=5)for(const k of [8,9,10,11,12,13,14])assert.ok(Number.isFinite(float(k)));
      if([5,6,7].includes(word(15)))assert.ok(float(14)>=0);else assert.equal(float(14),-1);
      assert.ok(word(16)<=1024);for(let k=17;k<20;k++)assert.ok(word(k)<=word(16));
      for(const [k,key]of [[16,'iterations'],[17,'retries'],[18,'stagnations'],[19,'backwards']])sampled[key]+=word(k);
    }
    assert.ok(sampled.count>0);
  }
  return {hdrExact:true,values,...(sampled?{sampled}:{}),scope:'Delivered bounded atmosphere invocation work counts only; not GPU time, full-scene performance improvement or production activation'};
}

export function verifyAtmosphereQueryReplay(capture,replay,selectorSource){
  const json=n=>JSON.parse(replay(n)),owner=json('owner.json'),r=json('probe/report.json');
  assert.equal(owner.code,0);assert.equal(owner.passed,true);assert.equal(owner.deadlineExpired,false);
  assert.equal(r.passed,true);assert.equal(r.recordsByteExact,true);assert.equal(r.resultsByteExact,true);assert.equal(r.resourcesDestroyed,7);assert.deepEqual(r.errors,[]);
  assert.equal(r.adapter.vendor,'nvidia');assert.equal(r.field.bindingBytes,20635844);
  const records=capture('probe/query-samples-sun-0-horizon.bin'),valid=[];
  for(let i=0;i<records.length;i+=128)if(records.readUInt32LE(i+124)===0x41515259)valid.push(records.subarray(i,i+128));
  assert.equal(r.records,valid.length);assert.ok(valid.length>0);
  const inputs=Buffer.concat(valid.map(row=>Buffer.concat([row.subarray(0,32),row.subarray(112,128)]))),expected=Buffer.alloc(valid.length*4);
  valid.forEach((row,i)=>expected.writeUInt32LE(row.readUInt32LE(56),i*4));
  for(const n of ['expected-records.bin','actual-records.bin'])assert.ok(replay('probe/'+n).equals(records));
  assert.ok(replay('probe/input.bin').equals(inputs));
  for(const n of ['expected.bin','actual.bin'])assert.ok(replay('probe/'+n).equals(expected));
  assert.ok(replay('probe/uniforms.bin').equals(capture('probe/query-uniforms-sun-0-horizon.bin')));
  assert.ok(replay('probe/field.bin').equals(capture('probe/global-relief.bin')));assert.equal(r.field.packetBytes,replay('probe/field.bin').length);
  const window={};vm.runInNewContext(selectorSource,{window});const selector=window.EngineWgslModuleSelector;
  const shader=replay('probe/replay.wgsl').toString(),captured=capture('probe/atmosphere-query-counters.wgsl').toString();
  const functions=[...shader.matchAll(/\bfn\s+([A-Za-z_]\w*)\s*\(/g)].map(m=>m[1]).filter(n=>n!=='qaReplayMain');
  assert.ok(functions.length>=5);
  for(const name of functions)
    assert.equal(selector.functionRange(shader,name).text,selector.functionRange(captured,name).text);
  assert.ok(!json('probe/diagnostics.json').some(m=>m.type==='error'));
  return {records:valid.length,resultsExact:true,recordsExact:true,resourcesDestroyed:7,scope:r.scope};
}
