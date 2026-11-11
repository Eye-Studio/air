import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {readFileSync} from 'node:fs';
import {reliefSplitSources} from '../tools/relief-split-source.mjs';
test('union expansion covers inherited outcomes and absolute-error alternative without input-width expansion',()=>{
  const allowance=Math.fround(.0000681);assert.ok(allowance>=.0000681);
  for(let i=1;i<990;i++){
    const a=-.99+i*.001,b=Math.min(.99,a+.013),exact=[Math.asin(a),Math.asin(b)];
    const inherited=[exact[0]-.002,exact[1]+.002],union=[inherited[0]-allowance,inherited[1]+allowance];
    for(const v of [...inherited,exact[0]-.0000681,exact[1]+.0000681])assert.ok(v>=union[0]&&v<=union[1]);
  }
});
test('asin union is explicit OFF source option and preserves default archival sources',()=>{
  const e=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
  const canonical=e.blob(e.archive.cases.attribution.files['probe/budget-candidate-atmosphere.wgsl']).toString();
  const selector=readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8');
  const baseline=reliefSplitSources(canonical,selector),candidate=reliefSplitSources(canonical,selector,{asinUnion:true});
  for(const key of ['radial','point','compose'])assert.equal(candidate[key],baseline[key]);
  assert.notEqual(candidate.parent,baseline.parent);
  assert.ok(candidate.parent.includes('let reserve=airIvPoint(0.0000681)'));
  assert.deepEqual(reliefSplitSources(canonical,selector),baseline);
});
test('atan combined source/endpoint relative reserve exceeds worst-case conversion factor',()=>{
  const delta=4096*2**-23,coefficient=Math.fround(.001);
  assert.ok(coefficient>2*delta/(1-delta));
  for(const theta of [-1.5,-.4,-.001,1e-20,.4,1.5])for(const endpointSign of [-1,1])for(const sourceSign of [-1,1]){
    const endpoint=theta+endpointSign*delta*Math.abs(theta),source=theta+sourceSign*delta*Math.abs(theta);
    assert.ok(Math.abs(source-endpoint)<=coefficient*Math.abs(endpoint));
  }
});
test('partition pivots preserve closed coverage even when intermediate F32 pivots coincide',()=>{
  for(const [lo,hi] of [[-.99,.99],[.4,Math.fround(.40000003)],[-.8,-.1],[0,2**-126]]){
    let previous=lo;const pieces=[];
    for(let k=1;k<=8;k++){
      const pivot=k===8?hi:Math.max(previous,Math.min(hi,Math.fround(lo+Math.fround(Math.fround(hi-lo)*Math.fround(k*.125)))));
      assert.ok(pivot>=previous&&pivot<=hi);pieces.push([previous,pivot]);previous=pivot;
    }
    assert.equal(pieces[0][0],lo);assert.equal(pieces.at(-1)[1],hi);
    for(let k=1;k<pieces.length;k++)assert.equal(pieces[k-1][1],pieces[k][0]);
  }
});
