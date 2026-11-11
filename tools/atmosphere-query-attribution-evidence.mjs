import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {buildAtmosphereQueryCounters} from './helpers/atmosphere-query-counters.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
export function verifyAtmosphereQueryAttribution(read,selectorSource){
  const json=n=>JSON.parse(read(n)),owner=json('owner.json'),settings=json('probe/input-settings.json');
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.equal(settings.atmosphereQueryCounters,true);assert.equal(settings.solarSubset,'0deg-horizon-only');assert.equal(settings.atmosphereQueryBudget,1e-4);
  const sweep=json('probe/sun-sweep.json');assert.equal(sweep.states.length,1);
  assert.equal(sweep.states[0].name,'horizon');assert.equal(sweep.states[0].elevation,0);assert.deepEqual(sweep.errors,[]);
  const reference=read('probe/budget-canonical-atmosphere.wgsl'),bounded=read('probe/budget-candidate-atmosphere.wgsl');assert.ok(reference.equals(bounded));
  const window={};vm.runInNewContext(selectorSource,{window});
  const built=buildAtmosphereQueryCounters(reference.toString(),{selector:window.EngineWgslModuleSelector});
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
  return {hdrExact:true,values,scope:'Delivered bounded atmosphere invocation work counts only; not GPU time, full-scene performance improvement or production activation'};
}
