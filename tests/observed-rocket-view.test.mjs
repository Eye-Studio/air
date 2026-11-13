import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {withObservedRocketView,applyObservedRocketFrame,compareObservedRocketUniforms} from '../tools/helpers/observed-rocket-view.mjs';

const diagnostic=()=>JSON.parse(readFileSync('docs/evidence/rocket-ordinary-profile-20261113/point-pair-ready-followup.json','utf8'));
const fixture=()=>({frame:new Float32Array(124),metadata:{},scene:{body:{radius:6371000},
  metadata:{bodyCenter:[0,-6371000,0],origin:[0,-3881517.9815081526,5864852.102939712]}}});

test('observed F32 pose is rebased consistently without mutating source or scene geometry',()=>{
  const f=fixture(),d=diagnostic(),r=withObservedRocketView(f,d),w=new Float32Array(Uint32Array.from(d.encodedView.words).buffer);
  assert.equal(r.scene,f.scene);assert.equal(r.metadata.width,788);assert.equal(r.metadata.height,559);
  for(let i=0;i<3;i++)assert.equal(r.metadata.camera[i],w[4+i]+w[60+i]-f.scene.metadata.origin[i]);
  assert.deepEqual(r.metadata.basis.forward,Array.from(w.slice(72,75)));
  assert.equal(r.metadata.cameraHeight,w[59]);assert.equal(r.frame[7],w[7]);assert.equal(f.frame[7],0);
  const input=applyObservedRocketFrame({frame:{},view:{}},r);
  assert.equal(input.frame.sunIntensity,w[43]);assert.equal(input.frame.exposure,w[21]);
  assert.equal(input.frame.autoExposure,false);assert.equal(input.view.coverageSampleIndex,0);
  assert.equal(compareObservedRocketUniforms(r.metadata.observedView,d.encodedView).maxRayAngle,0);
});

test('malformed, incompatible and mirrored observations reject rather than silently normalize',()=>{
  const edit=(index,value)=>{const d=diagnostic(),w=new Float32Array(Uint32Array.from(d.encodedView.words).buffer);w[index]=value;d.encodedView.words=Array.from(new Uint32Array(w.buffer));return d;};
  for(const [index,value]of [[0,0],[2,1],[7,180],[72,NaN],[107,1],[119,1],[76,-.7863189]])
    assert.throws(()=>withObservedRocketView(fixture(),edit(index,value)));
  const other=diagnostic();other.scene='lab';assert.throws(()=>withObservedRocketView(fixture(),other));
  const f=fixture();f.metadata.cameraResidency={};assert.throws(()=>withObservedRocketView(f,diagnostic()),/before residency/);
  const d=diagnostic(),bad=structuredClone(d.encodedView);bad.words[0]=0;
  assert.throws(()=>compareObservedRocketUniforms({words:d.encodedView.words},bad));
  for(const lane of [4,56,59]){
    const altered=structuredClone(d.encodedView),floats=new Float32Array(Uint32Array.from(altered.words).buffer);
    floats[lane]+=1;altered.words=Array.from(new Uint32Array(floats.buffer));
    assert.throws(()=>compareObservedRocketUniforms({words:d.encodedView.words},altered));
  }
});

test('observed pose retains world coordinates across authored origin rebasing',()=>{
  const d=diagnostic(),w=new Float32Array(Uint32Array.from(d.encodedView.words).buffer);
  for(const offset of [[0,0,0],[12345,-45678,90123]]){
    const f=fixture();
    f.scene.metadata.origin=f.scene.metadata.origin.map((v,i)=>v+offset[i]);
    const r=withObservedRocketView(f,d);
    for(let i=0;i<3;i++){
      assert.ok(Math.abs(r.metadata.camera[i]+f.scene.metadata.origin[i]-(w[4+i]+w[60+i]))<1e-8);
      assert.equal(r.metadata.cameraWorld[i],w[4+i]+w[60+i]);
    }
    assert.equal(r.metadata.cameraHeight,w[59]);
  }
  const incompatible=fixture();incompatible.scene.metadata.bodyCenter[0]+=10;
  assert.throws(()=>withObservedRocketView(incompatible,d),/Compatible body frame/);
});
