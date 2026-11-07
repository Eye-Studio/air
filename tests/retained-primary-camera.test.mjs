import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { verifiedEvidence } from './helpers/verified-evidence.mjs';
import { buildRetainedPrimaryCamera as build } from '../tools/retained-primary-camera.mjs';

const scene = verifiedEvidence(new URL('../docs/evidence/point-shell-observer-20261107/',import.meta.url)).get('scene.bin');
const sha = b => createHash('sha256').update(b).digest('hex');
const dot = (a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
const cross = (a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
function assertAxes(m) {
  const {forward:f,right:r,up:u}=m.newCameraAxes;
  for(const v of [f,r,u])assert.ok(Math.abs(dot(v,v)-1)<2e-7);
  for(const [a,b] of [[f,r],[f,u],[r,u]])assert.ok(Math.abs(dot(a,b))<2e-7);
  assert.ok(dot(cross(f,r),u)>1-2e-7);
  assert.ok(Math.abs(dot(f,m.localUp))<2e-7);
  assert.ok(dot(u,m.localUp)>1-2e-7);
}

test('retained 496B fixture changes only the nine camera xyz slots and keeps height370',()=>{
  assert.equal(scene.length,496); assert.equal(sha(scene),'7285741b890d249a56d545edfeea3e989a88b35b415c719361d660582ca0fc53');
  const before=Buffer.from(scene),r=build(scene),m=r.manifest;
  assert.equal(m.originalSHA256,sha(scene));assert.equal(m.changedSHA256,sha(r.bytes));
  assert.equal(m.cameraHeight,370);assert.deepEqual(m.cameraPosition,[0,0,0]);
  assert.deepEqual(m.bodyCenter,[0,-2489465,-5864888.5]);assert.notDeepEqual(m.localUp,[0,1,0]);
  assert.equal(m.headingSource,'projected-forward');assertAxes(m);
  const allowed=new Set([72,73,74,76,77,78,80,81,82]),changed=[];
  for(let word=0;word<124;word++){
    const old=scene.subarray(word*4,word*4+4),next=Buffer.from(r.bytes.subarray(word*4,word*4+4));
    if(!old.equals(next)){assert.ok(allowed.has(word));changed.push(word);}
  }
  assert.deepEqual(m.changedWords,changed);assert.ok(changed.length>0);
  assert.deepEqual(scene,before);
  const old=m.oldCameraAxes.forward,vertical=dot(old,m.localUp);
  const tangent=old.map((x,i)=>x-vertical*m.localUp[i]);
  const length=Math.hypot(...tangent);
  assert.ok(dot(tangent.map(x=>x/length),m.newCameraAxes.forward)>1-2e-7);
  for(const flag of ['ordinaryFrame','qualityAccepted','performanceAccepted'])assert.equal(m[flag],false);
});

test('field offsets derive only from shared WGSL and explicit-axis ray consumers',()=>{
  const m=build(scene).manifest;
  assert.deepEqual([m.fieldOffsets.cameraForward,m.fieldOffsets.cameraRight,m.fieldOffsets.cameraUp],[288,304,320]);
  assert.deepEqual(m.scalarOffsets,{cameraHeight:236,gravityBodyRadius:356,fov:28,coverageSampleIndex:428});
  const header=readFileSync(new URL('../shaders/webgpu/ray-header.js',import.meta.url),'utf8');
  const body=header.match(/struct FrameUniforms \{([\s\S]*?)\n\};/)[1].replace(/\/\/[^\n]*/g,'');
  const fields=[...body.matchAll(/\b(\w+)\s*:\s*vec4f\s*,/g)];
  assert.equal(fields.length,31);
  fields.forEach((field,i)=>assert.equal(m.fieldOffsets[field[1]],i*16));
  assert.ok(m.limits.some(s=>s.includes('does not certify a native uniform packer')));
  for(const [name,field] of [['uCamForward','cameraForward'],['uCamRight','cameraRight'],['uCamUp','cameraUp']])assert.match(header,new RegExp(`fn ${name}\\(\\) -> vec3f \\{ return normalize\\(u\\.${field}\\.xyz\\); \\}`));
});

test('vertical-forward fallback uses projected right with the same handedness',()=>{
  const b=Buffer.from(scene);
  // Synthetic frame only tests construction: up=+Y, forward vertical, right=+X.
  for(const [at,values] of [[56,[0,-1000,0]],[72,[0,1,0]],[76,[1,0,0]],[80,[0,0,-1]]])values.forEach((x,i)=>b.writeFloatLE(x,(at+i)*4));
  const r=build(b);assert.equal(r.manifest.headingSource,'projected-right-fallback');assertAxes(r.manifest);
  assert.deepEqual(r.manifest.newCameraAxes.forward,[0,0,1]);
  assert.deepEqual(r.manifest.newCameraAxes.right,[1,0,0]);
});

test('output is fresh, metadata frozen, and caller byteOffset is respected',()=>{
  const container=Buffer.alloc(520,0x55);scene.copy(container,8);
  const sub=container.subarray(8,504),r=build(sub),again=build(sub);
  assert.ok(r.bytes instanceof Uint8Array);assert.notEqual(r.bytes.buffer,sub.buffer);
  assert.deepEqual(r.bytes,again.bytes);assert.ok(Object.isFrozen(r.manifest.newCameraAxes.forward));
  r.bytes.fill(0);assert.ok(sub.equals(scene));assert.ok(container.subarray(0,8).equals(Buffer.alloc(8,0x55)));
  assert.notEqual(sha(again.bytes),sha(r.bytes));
});

test('malformed/shared/nonfinite/basis/world-frame drift fails closed',()=>{
  for(const input of [null,Array(496),new Uint8Array(495),new Uint8Array(497),new Uint8Array(new SharedArrayBuffer(496))])assert.throws(()=>build(input));
  for(const [word,value] of [[0,0],[7,180],[4,NaN],[56,Infinity],[59,NaN],[89,0],[72,0.5],[76,1]]){
    const b=Buffer.from(scene);b.writeFloatLE(value,word*4);assert.throws(()=>build(b),String(word));
  }
  const centered=Buffer.from(scene);for(let i=0;i<3;i++)centered.writeFloatLE(centered.readFloatLE((4+i)*4),(56+i)*4);
  assert.throws(()=>build(centered),/degenerate/);
});
