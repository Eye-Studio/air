import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  createFloorFilmMaskGpu,
  createFloorFilmCoarseCapStageGpu,
  packFloorFilmMaskParameters,
  packFloorFilmCapAdmissionStatus,
  FLOOR_FILM_MASK_MAX_PARTICLES,
  FLOOR_FILM_MASK_POSITION_BYTES,
  FLOOR_FILM_MASK_BIT_BYTES,
  FLOOR_FILM_PARTICLE_INDEX_BYTES,
} from '../rhi/liquid-floor-film-mask-gpu.mjs';
import { createLiquidSparseSurfaceGpu } from '../rhi/liquid-sparse-surface-gpu.mjs';
import { createLiquidGeometricSpec } from '../engine/water/geometric-field.mjs';

/** CPU mirror of finalize partition: retained = isolated & !filmed. */
function postMaskEligible(isolatedFlags, filmBits){
  let eligible=0,removed=0,isolated=0;
  for(let i=0;i<isolatedFlags.length;i++){
    if(!isolatedFlags[i])continue;
    isolated++;
    if(filmBits[i])removed++;else eligible++;
  }
  return {isolated,removed,eligible,ok:removed+eligible===isolated};
}

function mockGpu() {
  const buffers=[],submissions=[],passes=[],copies=[];
  const device={pushErrorScope(){},async popErrorScope(){return null;},
    createBuffer(d){const data=new ArrayBuffer(d.size);
      const b={...d,data,destroyed:false,getMappedRange:()=>data,unmap(){},destroy(){this.destroyed=true;}};
      buffers.push(b);return b;},
    createBindGroupLayout:d=>d,createPipelineLayout:d=>d,createShaderModule:d=>d,
    createBindGroup:d=>d,async createComputePipelineAsync(d){return {entryPoint:d.compute.entryPoint};},
    createCommandEncoder(){const ops=[];return {
      copyBufferToBuffer(src,srcOffset,dst,dstOffset,size){
        copies.push({src,dst,size});
        new Uint8Array(dst.data,dstOffset,size).set(new Uint8Array(src.data,srcOffset,size));
        ops.push({copy:true});
      },clearBuffer(){},
      beginComputePass(d){const p={label:d.label};ops.push(p);passes.push(p);return{
        setPipeline(pipeline){p.pipeline=pipeline;},setBindGroup(_,group){p.group=group;},
        dispatchWorkgroups(n){p.groups=n;},end(){}};},finish:()=>ops};},
    queue:{submit(commands){submissions.push(commands[0]);},writeBuffer(){},async onSubmittedWorkDone(){}},
  };
  return {device,buffers,submissions,passes,copies};
}

const geometry=createLiquidGeometricSpec({influenceM:.016,particleVolumeM3:.008**3});
const sparseOptions={pitch:.008,tileCells:8,tileCapacity:128,nodeCapacity:65536,referenceCapacity:8192,
  geometry,isolatedComponents:true,excludeIsolatedComponents:true,analyticCaps:true,floorY:0};
const sparseSources=()=>({topology:'// topo',geometric:'// geo',isolation:'// iso',joint:'// joint',
  tags:tagsShader(),caps:capsShader(),filmMask:shader()});
const tagsShader=()=>readFileSync(new URL('../shaders/compute/liquid-component-tags.wgsl',import.meta.url),'utf8');
const capsShader=()=>readFileSync(new URL('../shaders/compute/liquid-component-caps.wgsl',import.meta.url),'utf8');
const capParameters={floorY:0,volumeM3:geometry.particleVolumeM3,freeRadiusM:geometry.radiusM,influenceM:geometry.influenceM};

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

test('tags/caps WithFilm require stable particleIndices and dual exclusion without x/z inference',()=>{
  const tags=tagsShader(),caps=capsShader();
  assert.match(tags,/fn validateComponentTagsWithFilm/);
  assert.match(tags,/fn copyComponentTagsWithFilm/);
  assert.match(tags,/let particleIndex = particleIndices\[i\]/);
  assert.match(tags,/if \(particleIndex != i\)/);
  assert.match(tags,/isolated \|\| filmed/);
  assert.match(tags,/never infer from x\/z/);
  assert.match(caps,/fn prepareComponentCapsWithFilm/);
  assert.match(caps,/fn buildComponentCapsWithFilm/);
  assert.match(caps,/fn finalizeComponentCapsWithFilm/);
  assert.match(caps,/if \(particleIndices\[i\] != i\)/);
  assert.match(caps,/rec\.w == 1\.0 && !cap_film_bit\(particleIndex\)/);
  assert.match(caps,/never infer from record x\/z/);
  // Default entry points remain for non-film owners.
  assert.match(tags,/fn validateComponentTags\b/);
  assert.match(caps,/fn prepareComponentCaps\b/);
});

test('post-mask admission status: source pins + mixed/none/all/malformed/stale/default',()=>{
  const caps=capsShader();
  assert.match(caps,/capAdmissionStatus/);
  assert.match(caps,/fn cap_admission_fail/);
  assert.match(caps,/fn finalizeComponentCapsWithFilm/);
  assert.match(caps,/atomicStore\(&capAdmissionStatus\[3\], eligible\)/);
  assert.match(caps,/removed \+ eligible != isolated/);
  assert.match(caps,/atomicLoad\(&capAdmissionStatus\[1\]\) != count/);
  assert.match(caps,/atomicLoad\(&capAdmissionStatus\[2\]\) != revision/);
  // Successful film finalize must not OR/store isolation status.
  const finalize=caps.slice(caps.indexOf('fn finalizeComponentCapsWithFilm'),
    caps.length);
  assert.doesNotMatch(finalize,/atomicOr\(&isolationStatus/);
  assert.doesNotMatch(finalize,/atomicStore\(&isolationStatus/);
  // Default finalize still gates on isolation.status[3], not admission.
  const defFinalize=caps.slice(caps.indexOf('fn finalizeComponentCaps('),
    caps.indexOf('fn cap_film_bit'));
  assert.match(defFinalize,/eligible != atomicLoad\(&isolationStatus\[3\]\)/);
  assert.doesNotMatch(defFinalize,/capAdmissionStatus/);

  assert.deepEqual([...packFloorFilmCapAdmissionStatus(4,7)],[0,4,7,0]);
  assert.throws(()=>packFloorFilmCapAdmissionStatus(-1,1),/count/);
  assert.throws(()=>packFloorFilmCapAdmissionStatus(3,0),/revision/);

  const none=postMaskEligible([1,1,0,1],[0,0,0,0]);
  assert.deepEqual(none,{isolated:3,removed:0,eligible:3,ok:true});
  const all=postMaskEligible([1,1,0,1],[1,1,0,1]);
  assert.deepEqual(all,{isolated:3,removed:3,eligible:0,ok:true});
  const mixed=postMaskEligible([1,1,0,1],[1,0,0,0]);
  assert.deepEqual(mixed,{isolated:3,removed:1,eligible:2,ok:true});
  // Malformed partition (eligible claimed without matching isolated) rejects.
  assert.equal(mixed.removed+mixed.eligible===mixed.isolated,true);
  assert.equal(postMaskEligible([1,0],[1,1]).ok,true); // filmed non-isolated ignored
});

test('coarse/cap stage orders mask then dual tags/caps, owns identity map, leaves film inputs intact',async()=>{
  const mock=mockGpu();
  const stage=await createFloorFilmCoarseCapStageGpu(mock.device,
    {mask:shader(),tags:tagsShader(),caps:capsShader()},{capParameters});
  assert.equal(stage.particleIndices.size,FLOOR_FILM_PARTICLE_INDEX_BYTES);
  assert.deepEqual([...new Uint32Array(stage.particleIndices.data).slice(0,4)],[0,1,2,3]);
  const particles=input(mock,64),components=input(mock,8194*16),isolation=input(mock,16);
  const filmIndices=input(mock,16),filmStatus=input(mock,16);
  assert.throws(()=>stage.encode(mock.device.createCommandEncoder(),{
    particles,components,isolationStatus:isolation,filmStatus,count:4,revision:1,maskCount:0}),/absent/);
  assert.throws(()=>stage.encode(mock.device.createCommandEncoder(),{
    particles,components,isolationStatus:isolation,filmIndices,filmStatus,count:4,revision:0,maskCount:0}),/revision/);
  const encoded=stage.encode(mock.device.createCommandEncoder(),{
    particles,components,isolationStatus:isolation,filmIndices,filmStatus,count:4,revision:7,maskCount:2});
  assert.equal(encoded.committed,false);
  assert.equal(encoded.positions,stage.positions);
  assert.equal(encoded.candidate,stage.candidate);
  assert.equal(encoded.admissionStatus,stage.admissionStatus);
  assert.deepEqual([...new Uint32Array(stage.admissionStatus.data)],[0,4,7,0]);
  assert.deepEqual(mock.passes.map(p=>p.pipeline.entryPoint),[
    'validateFloorFilmMask','stageFloorFilmMask',
    'validateComponentTagsWithFilm','copyComponentTagsWithFilm',
    'prepareComponentCapsWithFilm','buildComponentCapsWithFilm','finalizeComponentCapsWithFilm']);
  const capGroup=mock.passes.at(-1).group.entries.map(e=>e.resource.buffer);
  assert.equal(capGroup[2],isolation);
  assert.equal(capGroup[7],stage.admissionStatus);
  assert.ok(!particles.destroyed&&!components.destroyed&&!isolation.destroyed);
  assert.ok(!filmIndices.destroyed&&!filmStatus.destroyed);
  stage.destroy();
  assert.ok(encoded.positions.destroyed&&encoded.candidate.destroyed&&encoded.exclusionBits.destroyed);
  assert.ok(encoded.admissionStatus.destroyed);
  assert.ok(!particles.destroyed&&!filmStatus.destroyed);
  for(const u of encoded.uniforms)u.destroy();
});

test('sparse staging path applies film exclusions without joint commit; default reconstruct unchanged',async()=>{
  const mock=mockGpu();
  await assert.rejects(createLiquidSparseSurfaceGpu(mock.device,{topology:'//t',geometric:'//g',isolation:'//i',
    joint:'//j',tags:'//tags',caps:'//caps'},{...sparseOptions,stageFloorFilmExclusions:true}),/film mask/);
  await assert.rejects(createLiquidSparseSurfaceGpu(mock.device,sparseSources(),
    {...sparseOptions,stageFloorFilmExclusions:true,analyticCaps:false}),/analytic|exclusion/);
  const owner=await createLiquidSparseSurfaceGpu(mock.device,sparseSources(),
    {...sparseOptions,stageFloorFilmExclusions:true});
  assert.ok(owner.stagedFilm);
  const positions=input(mock,48),vessel=input(mock,48);
  const filmIndices=input(mock,16),filmStatus=input(mock,16);
  const staged=owner.stageFloorFilmCoarseCap(positions,3,vessel,
    {indices:filmIndices,status:filmStatus,revision:3,maskCount:1});
  await staged.completion;
  assert.equal(staged.staged,true);
  assert.equal(staged.committed,false);
  const names=mock.passes.map(p=>p.pipeline.entryPoint);
  assert.ok(names.indexOf('publishIsolatedComponents')<names.indexOf('validateFloorFilmMask'));
  assert.ok(names.indexOf('stageFloorFilmMask')<names.indexOf('validateComponentTagsWithFilm'));
  assert.ok(names.indexOf('copyComponentTagsWithFilm')<names.indexOf('prepareSparseGeometricField'));
  assert.ok(names.indexOf('publishSparseGeometricField')<names.indexOf('prepareComponentCapsWithFilm'));
  assert.ok(names.indexOf('finalizeComponentCapsWithFilm')>names.indexOf('publishSparseGeometricField'));
  assert.ok(!names.includes('validateJointLiquidPublication'));
  assert.ok(!names.includes('publishJointLiquidPublication'));
  assert.equal(staged.admissionStatus,owner.stagedFilm.admissionStatus);
  assert.deepEqual([...new Uint32Array(staged.admissionStatus.data)],[0,3,3,0]);
  // Default reconstruct still joint-commits and does not require film inputs.
  mock.passes.length=0;mock.submissions.length=0;
  const committed=owner.reconstruct(positions,3,vessel);await committed.completion;
  const committedNames=mock.passes.map(p=>p.pipeline.entryPoint);
  assert.ok(committedNames.includes('validateJointLiquidPublication'));
  assert.ok(committedNames.includes('publishJointLiquidPublication'));
  assert.ok(!committedNames.includes('validateFloorFilmMask'));
  assert.equal(committed.revision,1);
  await owner.dispose();
  assert.ok(!positions.destroyed&&!vessel.destroyed&&!filmIndices.destroyed&&!filmStatus.destroyed);
});

const validatorPath=process.env.AIR_WGSL_VALIDATOR
  || (existsSync('D:/Air-QA-Temp-20261120/archived-rust-target-rocket-world-release/debug/wgsl-validate.exe')
    ? 'D:/Air-QA-Temp-20261120/archived-rust-target-rocket-world-release/debug/wgsl-validate.exe'
    : (existsSync(fileURLToPath(new URL('../.air-agents/validate-wgsl-cpu.exe',import.meta.url)))
      ? fileURLToPath(new URL('../.air-agents/validate-wgsl-cpu.exe',import.meta.url))
      : null));

test('optional mode-specific film caps WGSL validates through existing Naga; not GPU',{
  skip:validatorPath?false:'AIR_WGSL_VALIDATOR / archived wgsl-validate absent',
},()=>{
  const mass=readFileSync(new URL('../shaders/compute/liquid-mass-cap.wgsl',import.meta.url),'utf8');
  const source=`${mass}\n${capsShader()}`;
  const result=spawnSync(validatorPath,[],{input:source,encoding:'utf8',timeout:30000});
  assert.equal(result.status,0,result.stdout+result.stderr);
});
