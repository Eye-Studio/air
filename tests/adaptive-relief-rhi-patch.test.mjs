import test from 'node:test';
import assert from 'node:assert/strict';
import {buildAdaptiveReliefRhiPatch} from '../tools/helpers/adaptive-relief-rhi-patch.mjs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {createPackedReliefSurface} from '../engine/world/packed-relief-surface.mjs';
const root=n=>new URL('../docs/evidence/'+n+'/',import.meta.url);
const e=loadRocketEvidence(root('composed-relief-controls-20261111'),[]),p=loadRocketEvidence(root('atmosphere-query-samples-complete-20261111'),[]);
const raw=p.blob(p.archive.cases.attribution.files['probe/global-relief.bin']);
const packet=new Float32Array(Uint8Array.from(raw).buffer);
const frame=JSON.parse(e.blob(e.archive.cases.composed.files['probe/contexts.json']))[0];
const u=new Float32Array(124);u.set(frame.cameraPosition,4);u.set(frame.bodyCenter,56);u[59]=frame.cameraHeight;u[89]=frame.bodyRadius;
const radial=frame.cameraPosition.map((v,k)=>v-frame.bodyCenter[k]),length=Math.hypot(...radial);
const field=createPackedReliefSurface(packet).samplePosition(frame.cameraPosition,frame).field;
const target=radial.map((v,k)=>u[4+k]-v/length*field);
const forward=target.map((v,k)=>v-u[4+k]),n=Math.hypot(...forward);u.set(forward.map(v=>v/n),72);
test('constant composed patch adds only the F64 render origin and retains ERP imagery UVs',()=>{
  const R=6371000,d=24,c=73,flat=new Float32Array(c+121);flat.set([4,1,4,2,0,400,2,100,100]);flat.fill(100,16,24);flat[15]=d;
  for(const[at,width,value]of [[d,3,100],[c,9,0]]){
    flat[at]=1;flat[at+2]=at+40;flat[at+3]=1;
    flat.set([0,0,R,R,1,0,0,width,0,1,0,width,0,0,1,1,(width-1)/2,(width-1)/2,1000,-1000,0,1,0,value,0,0,0,0,1,3855,0,0],at+4);
    flat.fill(value,at+40,at+40+width*width);flat[at+36]=40000;
  }
  flat[d+37]=c;flat[d+38]=1;flat[d+39]=1;
  const words=new Float32Array(124);words.set([0,0,R+120],4);words[59]=120;words[89]=R;words.set([0,0,-1],72);
  const origin=[1e12,-1e12,1e12],f={frame:words,metadata:{target:[0,0,R+100]},scene:{relief:flat,metadata:{origin}}};
  const a=buildAdaptiveReliefRhiPatch(f),b=buildAdaptiveReliefRhiPatch({...f,scene:{...f.scene,metadata:{origin:[0,0,0]}}});
  assert.ok(a.metadata.tile.triangleCount>0&&a.metadata.tile.triangleCount<=32768);assert.equal(a.metadata.validation.aboveTarget,0);
  assert.equal(a.uvs,a.patch.mesh.uvs);assert.ok(a.uvs.every(v=>v>=0&&v<=1));
  for(const[k,i]of [['x',0],['y',1],['z',2]])
    assert.ok(Math.abs(a.patch.frame.origin[k]-origin[i]-b.patch.frame.origin[k])<.0001);
  assert.deepEqual(a.patch.mesh.positions,b.patch.mesh.positions);
  assert.deepEqual(a.patch.frame.up,b.patch.frame.up);
  assert.ok(a.metadata.centreRayHitDistance>0);
});
test('view-centred real packet fails closed under the original preparation budget',()=>{
  assert.throws(()=>buildAdaptiveReliefRhiPatch({frame:u,metadata:{target},scene:{relief:packet,metadata:{origin:[0,0,0]}}}),/finite-sample admission/);
});
test('base-only source is not admitted as composed adaptive RHI',()=>{
  const bad=packet.slice();bad[0]=1;
  assert.throws(()=>buildAdaptiveReliefRhiPatch({frame:u,scene:{relief:bad}}),/composed-v4/);
});
