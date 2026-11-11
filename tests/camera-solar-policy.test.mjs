import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {isCameraSolarCacheEligible as eligible} from '../engine/render/camera-solar-policy.mjs';
import {CAMERA_SOLAR_VERSION} from '../shaders/webgpu/camera-solar-metadata.mjs';

function packet({camera=[0,8,0],body=[0,0,0],sun=[1,0,0],atmosphere=1,length=124}={}) {
  const data=new Float32Array(length);data.set(camera,4);data.set(body,56);data.set(sun,40);data[46]=atmosphere;return data;
}
// Independent bounded-value oracle: squared dot inequality, no normalization.
// This is a cost-domain check, never a terrain/solar visibility certificate.
function squaredBand(data) {
  const up=Array.from({length:3},(_,i)=>data[4+i]-data[56+i]);
  const sun=Array.from(data.slice(40,43));
  const dot=up.reduce((sum,v,i)=>sum+v*sun[i],0);
  const a=up.reduce((sum,v)=>sum+v*v,0),b=sun.reduce((sum,v)=>sum+v*v,0);
  return a>0&&b>0&&100*dot*dot<a*b;
}
test('packed camera/body/Sun fields select only the grazing cost band without mutating the packet',()=>{
  for(const [sun,expected]of [[[1,0,0],true],[[1,.05,0],true],[[1,-.05,0],true],
    [[1,.11,0],false],[[1,-.11,0],false],[[0,1,0],false],[[0,-1,0],false]]) {
    const data=packet({sun}),before=data.slice();assert.equal(squaredBand(data),expected);
    assert.equal(eligible(data),expected);assert.deepEqual(data,before);
  }
});
test('packed values bracketing abs cosine .1 have independent strict-boundary expectations',()=>{
  const threshold=1/Math.sqrt(99),value=new Float32Array([threshold]),bits=new Uint32Array(value.buffer);
  const center=bits[0];bits[0]=center-1;const below=value[0];bits[0]=center+1;const above=value[0];
  assert.ok(99*below*below<1);assert.ok(99*above*above>1);
  for(const sign of [-1,1]) {
    const inside=packet({sun:[1,sign*below,0]}),outside=packet({sun:[1,sign*above,0]});
    assert.equal(squaredBand(inside),true);assert.equal(eligible(inside),true);
    assert.equal(squaredBand(outside),false);assert.equal(eligible(outside),false);
  }
});
test('joint rotations, Sun scaling and relative-origin translations preserve cost eligibility',()=>{
  const rotate=[v=>v,v=>[-v[1],v[0],v[2]],v=>[v[2],v[0],v[1]]];
  for(const [sun,expected]of [[[-4,3,0],true],[[3,4,0],false]])for(const rotation of rotate)for(const scale of [2**-60,1,36,2**60]) {
    const up=rotation([300,400,0]),direction=rotation(sun).map(v=>v*scale);
    for(const body of [[0,0,0],[2**20,-(2**20),2**20]]) {
      const data=packet({body,camera:body.map((v,i)=>v+up[i]),sun:direction});
      assert.equal(squaredBand(data),expected);assert.equal(eligible(data),expected);
    }
  }
});
test('all relevant nonfinite and degenerate inputs are ineligible, not fabricated visibility results',()=>{
  for(const index of [4,5,6,56,57,58,40,41,42,46])for(const value of [NaN,Infinity,-Infinity]) {
    const data=packet();data[index]=value;assert.equal(eligible(data),false,'field '+index+' '+String(value));
  }
  assert.equal(eligible(packet({camera:[7,8,9],body:[7,8,9]})),false);
  assert.equal(eligible(packet({sun:[0,-0,0]})),false);
});
test('atmosphere enable is strict >.5 and packet type/extent contracts reject unsupported inputs',()=>{
  for(const atmosphere of [-1,0,.5])assert.equal(eligible(packet({atmosphere})),false);
  const above=new Float32Array([.5]),bits=new Uint32Array(above.buffer);bits[0]++;
  assert.equal(eligible(packet({atmosphere:above[0]})),true);
  for(const input of [undefined,null,{},Array(124).fill(0),new Float64Array(124),new Int32Array(124),
    new DataView(new ArrayBuffer(496)),new Float32Array(123)])assert.throws(()=>eligible(input),/Packed camera/);
  assert.equal(eligible(packet()),true);assert.equal(eligible(packet({length:128})),true);
  const backing=new Float32Array(128);backing.set(packet(),2);assert.equal(eligible(backing.subarray(2,126)),true);
});
test('registered version3 exposes the same pure eligibility function, not a visibility approximation',()=>{
  assert.equal(CAMERA_SOLAR_VERSION,3);
  const modules=readFileSync(new URL('../env/browser/modules.mjs',import.meta.url),'utf8');
  assert.match(modules,/eligible:isCameraSolarCacheEligible/);
});
