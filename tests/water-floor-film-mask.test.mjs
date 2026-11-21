import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createFloorFilmMaskGpu,
  packFloorFilmMaskParameters,
  FLOOR_FILM_MASK_MAX_PARTICLES,
  FLOOR_FILM_MASK_POSITION_BYTES,
  FLOOR_FILM_MASK_BIT_BYTES,
} from '../rhi/liquid-floor-film-mask-gpu.mjs';

function mockGpu() {
  const buffers=[],submissions=[],passes=[];
  const device={pushErrorScope(){},async popErrorScope(){return null;},
    createBuffer(d){const data=new ArrayBuffer(d.mappedAtCreation?d.size:16);
      const b={...d,data,destroyed:false,getMappedRange:()=>data,unmap(){},destroy(){this.destroyed=true;}};
      buffers.push(b);return b;},
    createBindGroupLayout:d=>d,createPipelineLayout:d=>d,createShaderModule:d=>d,
    createBindGroup:d=>d,async createComputePipelineAsync(d){return {entryPoint:d.compute.entryPoint};},
    createCommandEncoder(){const ops=[];return {copyBufferToBuffer(...copy){ops.push({copy});},clearBuffer(){},
      beginComputePass(d){const p={label:d.label};ops.push(p);passes.push(p);return{
        setPipeline(pipeline){p.pipeline=pipeline;},setBindGroup(_,group){p.group=group;},
        dispatchWorkgroups(n){p.groups=n;},end(){}};},finish:()=>ops};},
    queue:{submit(commands){submissions.push(commands[0]);},writeBuffer(){},async onSubmittedWorkDone(){}},
  };
  return {device,buffers,submissions,passes};
}

const input=(mock,size)=>mock.device.createBuffer({size,usage:128});
const shader=()=>readFileSync(new URL('../shaders/compute/liquid-floor-film-mask.wgsl',import.meta.url),'utf8');

test('packer rejects stale revision, oversize count and mask overflow',()=>{
  assert.deepEqual([...packFloorFilmMaskParameters(3,9,2)],[3,9,2,0]);
  for(const count of [-1,1.5,FLOOR_FILM_MASK_MAX_PARTICLES+1,NaN]){
    assert.throws(()=>packFloorFilmMaskParameters(count,1,0),/count/);
  }
  for(const revision of [0,-1,1.5,0x100000000]){
    assert.throws(()=>packFloorFilmMaskParameters(3,revision,0),/revision/);
  }
  assert.throws(()=>packFloorFilmMaskParameters(3,1,4),/index count/);
  assert.throws(()=>packFloorFilmMaskParameters(3,1,-1),/index count/);
});

test('owner requires WGSL and snapshots mutable buffer usage before pipeline awaits',async()=>{
  const mock=mockGpu(),usage={STORAGE:128,UNIFORM:64,COPY_SRC:4,COPY_DST:8};
  await assert.rejects(createFloorFilmMaskGpu(mock.device,''),/WGSL/);
  await assert.rejects(createFloorFilmMaskGpu(mock.device,'   '),/WGSL/);
  assert.equal(mock.buffers.length,0);
  let resume,entered;
  const paused=new Promise(r=>{resume=r;}),started=new Promise(r=>{entered=r;});
  const original=mock.device.createComputePipelineAsync;let first=true;
  mock.device.createComputePipelineAsync=async d=>{
    if(first){first=false;entered();await paused;}
    return original.call(mock.device,d);
  };
  const pending=createFloorFilmMaskGpu(mock.device,'// mask',{bufferUsage:usage});
  await started;usage.UNIFORM=512;usage.STORAGE=256;resume();
  const owner=await pending;
  assert.equal(owner.positions.size,FLOOR_FILM_MASK_POSITION_BYTES);
  assert.equal(owner.exclusionBits.size,FLOOR_FILM_MASK_BIT_BYTES);
  const particles=input(mock,48),indices=input(mock,16),status=input(mock,16);
  const encoded=owner.encode(mock.device.createCommandEncoder(),{
    particles,indices,status,count:3,revision:1,maskCount:0});
  assert.equal(encoded.uniforms[0].usage,64);
  encoded.uniforms[0].destroy();owner.destroy();
});

test('encode validates distinct external storage and leaves fluid buffers intact on rollback',async()=>{
  const mock=mockGpu(),owner=await createFloorFilmMaskGpu(mock.device,'// mask');
  const particles=input(mock,48),indices=input(mock,16),status=input(mock,16);
  assert.throws(()=>owner.encode(mock.device.createCommandEncoder(),{
    particles,indices,status:particles,count:3,revision:1,maskCount:0}),/storage/);
  assert.throws(()=>owner.encode(mock.device.createCommandEncoder(),{
    particles:owner.positions,indices,status,count:3,revision:1,maskCount:0}),/storage/);
  assert.throws(()=>owner.encode(mock.device.createCommandEncoder(),{
    particles,indices,status,count:FLOOR_FILM_MASK_MAX_PARTICLES+1,revision:1,maskCount:0}),/count/);
  assert.throws(()=>owner.encode(mock.device.createCommandEncoder(),{
    particles,indices,status,count:3,revision:0,maskCount:0}),/revision/);
  assert.throws(()=>owner.encode(mock.device.createCommandEncoder(),{
    particles,indices,status,count:3,revision:1,maskCount:4}),/index count/);
  assert.equal(mock.passes.length,0);
  assert.ok(!particles.destroyed&&!indices.destroyed&&!status.destroyed);
  owner.destroy();owner.destroy();
  assert.throws(()=>owner.positions,/destroyed/);
  assert.throws(()=>owner.exclusionBits,/destroyed/);
  assert.ok(!particles.destroyed&&!indices.destroyed&&!status.destroyed);
});

test('successful encode orders validate then stage and retires uniforms to caller',async()=>{
  const mock=mockGpu(),owner=await createFloorFilmMaskGpu(mock.device,shader());
  const particles=input(mock,64),indices=input(mock,16),status=input(mock,16);
  const encoded=owner.encode(mock.device.createCommandEncoder(),{
    particles,indices,status,count:4,revision:7,maskCount:2});
  assert.notEqual(encoded.positions,particles);
  assert.equal(encoded.positions,owner.positions);
  assert.equal(encoded.exclusionBits,owner.exclusionBits);
  assert.deepEqual(mock.passes.map(p=>p.pipeline.entryPoint),
    ['validateFloorFilmMask','stageFloorFilmMask']);
  assert.deepEqual(mock.passes.map(p=>p.groups),[1,128]);
  assert.deepEqual([...new Uint32Array(encoded.uniforms[0].data)],[4,7,2,0]);
  const group=mock.passes[0].group.entries.map(e=>e.resource.buffer);
  assert.equal(group[1],particles);
  assert.equal(group[2],indices);
  assert.equal(group[3],status);
  assert.equal(group[4],owner.positions);
  assert.equal(group[5],owner.exclusionBits);
  assert.ok(!encoded.uniforms[0].destroyed);
  owner.destroy();
  assert.ok(encoded.positions.destroyed&&encoded.exclusionBits.destroyed);
  assert.ok(!encoded.uniforms[0].destroyed);
  assert.ok(!particles.destroyed&&!indices.destroyed&&!status.destroyed);
  encoded.uniforms[0].destroy();
});

test('shader source pins fail-closed staging contract without fluid writes',()=>{
  const source=shader();
  assert.match(source,/fn validateFloorFilmMask/);
  assert.match(source,/fn stageFloorFilmMask/);
  assert.match(source,/originalParticles/);
  assert.match(source,/maskedRenderParticles/);
  assert.match(source,/exclusionBits/);
  assert.match(source,/index >= count/);
  assert.match(source,/atomicLoad\(&maskStatus\[1\]\) != count/);
  assert.match(source,/atomicLoad\(&maskStatus\[2\]\) != revision/);
  assert.match(source,/@group\(0\) @binding\(1\) var<storage, read> originalParticles/);
  assert.doesNotMatch(source,/@binding\(1\) var<storage, read_write>/);
  assert.match(source,/Does NOT remove cap geometry/);
});

test('validate uses fixed 256-word scratch bitmap instead of nested duplicate scan',()=>{
  const source=shader();
  const validate=source.slice(source.indexOf('fn validateFloorFilmMask'),
    source.indexOf('fn stageFloorFilmMask'));
  assert.match(validate,/var scratch:\s*array<u32,\s*256>/);
  assert.match(validate,/scratch\[w\]\s*=\s*0u/);
  assert.match(validate,/if \(index >= count\)/);
  assert.match(validate,/\(scratch\[word\]\s*&\s*bit\)\s*!=\s*0u/);
  assert.match(validate,/scratch\[word\]\s*=\s*scratch\[word\]\s*\|\s*bit/);
  assert.match(validate,/exclusionBits\[w\]\s*=\s*scratch\[w\]/);
  assert.doesNotMatch(validate,/for \(var k = 0u; k < m; k\+\+\)/);
  assert.doesNotMatch(validate,/transferIndices\[k\]\s*==\s*index/);
  assert.doesNotMatch(validate,/mask_publish_bits/);
  assert.doesNotMatch(source,/\bfn mask_publish_bits\b/);
  // Out-of-range reject must precede scratch bit indexing in validate body.
  const oor=validate.search(/if \(index >= count\)/);
  const bitTest=validate.search(/scratch\[word\]\s*&\s*bit/);
  assert.ok(oor>=0&&bitTest>=0&&oor<bitTest);
  // Late duplicate fail path returns before any exclusionBits publish copy.
  const dup=validate.search(/scratch\[word\]\s*&\s*bit/);
  const publish=validate.search(/exclusionBits\[w\]\s*=\s*scratch\[w\]/);
  assert.ok(dup>=0&&publish>=0&&dup<publish);
  assert.match(validate,/mask_particle_ok\(originalParticles\[i\]\)/);
  assert.match(validate,/atomicLoad\(&maskStatus\[3\]\) != maskCount/);
});
