import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { withPrimaryRayPlaneDepth as build } from '../tools/helpers/primary-ray-plane-depth-candidate.mjs';
import { createRigidPrimaryWGSL } from '../shaders/webgpu/rigid-primary.mjs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {readFileSync} from 'node:fs';
const original=()=>createRigidPrimaryWGSL({planetMaterial:true});

test('owned opt-in emits exact GPU-qualified candidate; unsupported modes reject',()=>{
  const files=unzipSync(readFileSync('docs/evidence/terrain-primary-ray-plane-grazing-20261113/gpu.zip'));
  assert.equal(createRigidPrimaryWGSL({planetMaterial:true,rayPlaneDepth:true}),Buffer.from(files['ray-plane-depth.wgsl']).toString());
  for(const options of [{rayPlaneDepth:true},{planetMaterial:true,rayPlaneDepth:1},
    {planetMaterial:true,rayPlaneDepth:true,scaledMetricDepth:true}])assert.throws(()=>createRigidPrimaryWGSL(options));
});
test('only helper insertion and one depth expression change; discard/material graph retained',()=>{
  const source=original(), candidate=build(source);
  const start=candidate.indexOf('// qaPrimaryRayPlaneDepth:'),end=candidate.indexOf('@fragment fn fsMain');
  const restored=(candidate.slice(0,start)+candidate.slice(end)).replace(
    'qaPrimaryRayPlaneDepth(input,length(input.position-frame.camera.xyz))','length(input.position-frame.camera.xyz)');
  assert.equal(restored,source);
  assert.ok(candidate.indexOf('dpdx(input.position)')<candidate.indexOf('discard;'));
  assert.match(candidate,/frame\.motion\.w/);assert.match(candidate,/frame\.viewport\.x/);
  assert.match(candidate,/denominator==0\.0/);assert.match(candidate,/!\(distance>0\.0\)/);
  assert.doesNotMatch(candidate,/epsilon|clamp\(/);
});
test('reapplication, scaled/static source, namespace and source-anchor drift reject',()=>{
  for(const source of [undefined,build(original()),createRigidPrimaryWGSL(),
    createRigidPrimaryWGSL({planetMaterial:true,scaledMetricDepth:true}),
    original().replace('sceneDistance+0.003','sceneDistance+0.004'),
    original().replace('length(input.position-frame.camera.xyz)','0.0'),
    original()+'\nfn qaPrimaryPlaneFinite()->bool{return true;}'])assert.throws(()=>build(source));
});
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const normalize=a=>a.map(v=>v/Math.hypot(...a));
// F64 derivation controls only, not emulation of WGSL derivative/interpolation
// or a bound on the candidate's rounded output.
test('projection row nullspace and plane intersection match tilted-plane analytic distances',()=>{
  for(const viewport of [{x:0,y:0,w:65,h:65},{x:7,y:13,w:81,h:57}])
    for(const pixel of [[.5,.5],[25.5,20.5],[40.5,35.5]]) {
      const sx=2.7,sy=3.1,ndc=[2*pixel[0]/viewport.w-1,1-2*pixel[1]/viewport.h];
      const clip=[pixel[0]+viewport.x,pixel[1]+viewport.y];
      const reconstructed=[2*(clip[0]-viewport.x)/viewport.w-1,1-2*(clip[1]-viewport.y)/viewport.h];
      assert.deepEqual(reconstructed,ndc);
      const a=[sx,0,-ndc[0]],b=[0,sy,-ndc[1]];
      let ray=normalize(cross(a,b));if(ray[2]<0)ray=ray.map(v=>-v);
      const expected=normalize([ndc[0]/sx,ndc[1]/sy,1]);
      for(let k=0;k<3;k++)assert.ok(Math.abs(ray[k]-expected[k])<1e-15);
      for(const n of [[0,0,1],[.2,-.3,1],[-.4,.1,1]]) {
        const planePoint=[.5,.75,5],distance=dot(planePoint,n)/dot(ray,n);
        const hit=ray.map(v=>v*distance);
        assert.ok(Math.abs(dot(hit,n)-dot(planePoint,n))<1e-13);
        // An interpolated point displaced within the same plane gives same t.
        const tangent=[1,0,-n[0]/n[2]],interpolated=planePoint.map((v,k)=>v+tangent[k]*.02);
        assert.ok(Math.abs(dot(interpolated,n)/dot(ray,n)-distance)<1e-13);
      }
    }
});
const validator=process.env.AIR_WGSL_VALIDATOR||'native/target/debug/wgsl-validate.exe';
test('coordinator-only optional Naga validation',{skip:!existsSync(validator)},()=>{
  const r=spawnSync(validator,[],{input:build(original()),encoding:'utf8',windowsHide:true,timeout:30000});
  assert.ifError(r.error);assert.equal(r.status,0,r.stderr+r.stdout);
});
