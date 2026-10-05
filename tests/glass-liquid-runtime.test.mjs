import test from 'node:test';
import assert from 'node:assert/strict';
import { createGlassLiquidScene } from '../engine/game/glass-liquid-scene.mjs';
import { createGlassLiquidRuntime } from '../rhi/glass-liquid-runtime.mjs';
import { createLiquidFluidGpu } from '../rhi/liquid-fluid-gpu.mjs';
import { readFileSync } from 'node:fs';
import { createLiquidRigidFeedbackQueue } from '../rhi/liquid-rigid-feedback-queue.mjs';
import { createGlassMixedBoundaryRuntime } from '../rhi/glass-mixed-boundary-runtime.mjs';
import { createGlassFixedBoundaryRuntime } from '../rhi/glass-fixed-boundary-runtime.mjs';

function gpuMock() {
  const buffers = [], passes = [], submits = [], writes = [];
  const device = {
    pushErrorScope() {}, async popErrorScope() { return null; },
    createBuffer(d) { const data = new ArrayBuffer(d.size); const b = { ...d, data, destroyed: false, getMappedRange: () => data, unmap() {}, destroy() { this.destroyed = true; } }; buffers.push(b); return b; },
    createBindGroupLayout: d => d, createPipelineLayout: d => d, createShaderModule: d => d,
    async createComputePipelineAsync(d) { return { entryPoint: d.compute.entryPoint }; }, createBindGroup: d => d,
    createCommandEncoder() {
      const operations = [];
      return { copyBufferToBuffer(...args) { operations.push({ copy: args }); },
        clearBuffer(...args) { operations.push({ clear:args }); },
        beginComputePass(d) {
          const pass = { label: d.label }; passes.push(pass); operations.push(pass);
          return { setPipeline(p) { pass.pipeline = p; }, setBindGroup(_, group) { pass.group = group; }, dispatchWorkgroups(n) { pass.groups = n; },
            dispatchWorkgroupsIndirect(buffer,offset) { pass.indirect = {buffer,offset}; }, end() {} };
        }, finish: () => operations };
    },
    queue: { submit(commands) { submits.push(commands); }, async onSubmittedWorkDone() {}, writeBuffer(...args) { writes.push(args); } },
  };
  return { device, buffers, passes, submits, writes };
}
const sources = Object.fromEntries(['contact', 'motion', 'density', 'frame', 'root', 'surface'].map(k => [k, `// mock ${k}`]));

function mixedSources(){
  const filenames={boundaryNeighbors:'liquid-boundary-neighbors',boundaryEnergy:'liquid-surface-energy-boundary',
    boundaryKick:'liquid-boundary-kick',boundaryPose:'liquid-boundary-pose',rigidReaction:'liquid-rigid-reaction',
    floorBoundary:'liquid-floor-boundary',boundaryCounts:'liquid-boundary-count',implicitFloor:'liquid-implicit-floor'};
  return {...sources,...Object.fromEntries(Object.entries(filenames).map(([key,file])=>[key,
    readFileSync(new URL(`../shaders/compute/${file}.wgsl`,import.meta.url),'utf8')]))};
}
async function makeBoundaryFixture(){
  const m=gpuMock(),scene={count:1,floorY:-.01,mixedBoundary:{spacing:.008,floorCapacity:16}};
  const owner=await createGlassMixedBoundaryRuntime(m.device,scene,{sampleCount:1,
    positions:new Float32Array([0,0,0,1]),volumes:new Float32Array([.008**3])},mixedSources());
  const positions=m.device.createBuffer({size:16,usage:128});
  return {...m,owner,positions};
}

test('implicit ordinary runtime uses fixed glass only and rejects incoherent floor before commands',async()=>{
  const m=gpuMock(),scene=createGlassLiquidScene();
  const runtime=await createGlassLiquidRuntime(m.device,scene,mixedSources(),{implicitBoundary:true});
  await runtime.initialized;
  const before=m.submits.length,frame=runtime.submitFrame([scene.initialMotion]);
  const entries=m.submits.slice(before).map(s=>s[0].filter(op=>op.pipeline).map(op=>op.pipeline.entryPoint));
  assert.equal(entries.length,2,'no separate floor producer submission');
  assert.ok(entries[0].includes('poseBoundarySamples'));assert.ok(entries[0].includes('forceImplicitFloor'));
  assert.ok(entries[0].includes('accumulateRigidReaction'));assert.equal(entries[0].at(-1),'publishRigidReaction');
  assert.equal(frame.boundaryDiagnostics.mode,'implicit');assert.equal(frame.boundaryDiagnostics.floorStatus,undefined);
  assert.ok(frame.simulation.boundaryReaction);
  assert.ok(!m.buffers.some(b=>/floor boundary|mixed boundary/i.test(b.label??'')));
  const invalid=scene.initialMotion.slice();invalid[11]+=.01;
  const state=[m.buffers.length,m.passes.length,m.submits.length];
  assert.throws(()=>runtime.submitFrame([invalid]),/floor/);
  assert.deepEqual([m.buffers.length,m.passes.length,m.submits.length],state);
  await frame.boundaryCompletion;await frame.render.completion;await runtime.dispose();
  assert.ok(m.buffers.every(b=>b.destroyed));
});

test('implicit mode conflicts and initial floor mismatch reject before allocation',async()=>{
  for(const options of [{implicitBoundary:'1'},{implicitBoundary:true,mixedBoundary:true},
    {implicitBoundary:true,capillarity:{}},{implicitBoundary:true,boundaryEnergy:{}}]){
    const m=gpuMock();await assert.rejects(createGlassLiquidRuntime(m.device,createGlassLiquidScene(),mixedSources(),options));
    assert.equal(m.buffers.length,0);
  }
  const m=gpuMock(),scene={...createGlassLiquidScene()};scene.initialMotion=scene.initialMotion.slice();scene.initialMotion[11]+=.01;
  await assert.rejects(createGlassLiquidRuntime(m.device,scene,mixedSources(),{implicitBoundary:true}),/floor/);
  assert.equal(m.buffers.length,0);
});

test('fixed glass buffers are authored once, no producer commands, disposal fences and retries',async()=>{
  const m=gpuMock(),quad={sampleCount:1,positions:Float32Array.of(0,0,0,1),volumes:Float32Array.of(.008**3)};
  const owner=await createGlassFixedBoundaryRuntime(m.device,{count:2},quad);
  const input={size:32,usage:128},boundary=owner.stage(input,2);
  assert.ok(Object.isFrozen(boundary));assert.equal(boundary.bodyCount,1);assert.equal(m.writes.length,0);
  assert.ok(m.buffers.every(b=>(b.usage&8)===0),'no COPY_DST after immutable mapped initialization');
  assert.deepEqual([...new Float32Array(boundary.positions.data)],[...quad.positions]);
  assert.deepEqual([...new Float32Array(boundary.volumes.data)],[...quad.volumes]);
  assert.equal(owner.stage(input,0),boundary);assert.equal(m.submits.length,0);
  assert.throws(()=>owner.stage(input,3));
  m.device.queue.onSubmittedWorkDone=async()=>{throw Error('fence failed');};
  await assert.rejects(owner.dispose(),/fence failed/);assert.ok(m.buffers.every(b=>!b.destroyed));
  assert.throws(()=>owner.stage(input,2),/disposed/);
  m.device.queue.onSubmittedWorkDone=async()=>{};
  let fail=true;const buffer=m.buffers[0],destroy=buffer.destroy.bind(buffer);
  buffer.destroy=()=>{if(fail){fail=false;throw Error('destroy failed');}destroy();};
  await assert.rejects(owner.dispose(),/retirement/);assert.equal(m.buffers[1].destroyed,true);
  await owner.dispose();assert.ok(m.buffers.every(b=>b.destroyed));
});
test('mixed retirement snapshots cannot free later staging before its own fence',async()=>{
  for(const reverse of [false,true]){
    const m=await makeBoundaryFixture(),gates=[];
    m.device.queue.onSubmittedWorkDone=()=>new Promise((resolve,reject)=>gates.push({resolve,reject}));
    const beforeA=m.buffers.length;m.owner.stage(m.positions,1);const a=m.buffers.slice(beforeA),retireA=m.owner.retire();
    const beforeB=m.buffers.length;m.owner.stage(m.positions,1);const b=m.buffers.slice(beforeB),retireB=m.owner.retire();
    if(reverse){gates[1].resolve();await retireB;assert.ok([...a,...b].every(r=>r.destroyed));gates[0].resolve();await retireA;}
    else{gates[0].resolve();await retireA;assert.ok(a.every(r=>r.destroyed));assert.ok(b.every(r=>!r.destroyed));gates[1].resolve();await retireB;}
    m.device.queue.onSubmittedWorkDone=async()=>{};await m.owner.dispose();m.positions.destroy();
    assert.ok(m.buffers.every(b=>b.destroyed));
  }
});
test('mixed failed temporary fence retains resources until a confirmed retry',async()=>{
  const m=await makeBoundaryFixture(),before=m.buffers.length;m.owner.stage(m.positions,1);
  m.device.queue.onSubmittedWorkDone=async()=>{throw Error('fence fault');};
  await assert.rejects(m.owner.retire(),/fence fault/);assert.ok(m.buffers.slice(before).every(b=>!b.destroyed));
  m.device.queue.onSubmittedWorkDone=async()=>{};await m.owner.retire();assert.ok(m.buffers.slice(before).every(b=>b.destroyed));
  await m.owner.dispose();m.positions.destroy();
});
test('mixed uncertain submit retains temporary resources for fenced disposal',async()=>{
  const m=await makeBoundaryFixture(),before=m.buffers.length;
  m.device.queue.submit=()=>{throw Error('submit fault');};
  assert.throws(()=>m.owner.stage(m.positions,1),/submit fault/);
  assert.ok(m.buffers.slice(before).every(b=>!b.destroyed));
  await m.owner.dispose();m.positions.destroy();assert.ok(m.buffers.every(b=>b.destroyed));
});
test('ordinary mixed runtime stages authored glass and floor before root and coherent surface',async()=>{
  const m=gpuMock(),scene=createGlassLiquidScene();
  const runtime=await createGlassLiquidRuntime(m.device,scene,mixedSources(),{mixedBoundary:true});
  await runtime.initialized;
  const frame=runtime.submitFrame([scene.initialMotion]);
  const entries=m.submits.slice(1).map(s=>s[0].filter(op=>op.pipeline).map(op=>op.pipeline.entryPoint));
  assert.equal(entries.length,3);
  assert.equal(entries[0].at(-1),'resolveBoundaryCount');
  assert.ok(entries[1].includes('poseBoundarySamples'));assert.ok(entries[1].includes('accumulateRigidReaction'));
  assert.equal(entries[1].at(-1),'publishRigidReaction');assert.equal(entries[2].at(-1),'surfacePublish');
  assert.ok(frame.simulation.boundaryReaction);
  await frame.boundaryCompletion;await frame.render.completion;await runtime.dispose();
  assert.ok(m.buffers.every(b=>b.destroyed));
});
test('ordinary mixed runtime rejects changed floor, private multi-steps and invalid packets before staging',async()=>{
  const m=gpuMock(),scene=createGlassLiquidScene();
  const runtime=await createGlassLiquidRuntime(m.device,scene,mixedSources(),{mixedBoundary:true});
  await runtime.initialized;
  const invalid=scene.initialMotion.slice();invalid[3]=-1;
  const floor=scene.initialMotion.slice();floor[11]+=.01;
  for(const packets of [[invalid],[floor],[scene.initialMotion,scene.initialMotion]]){
    const before=[m.buffers.length,m.passes.length,m.submits.length];
    assert.throws(()=>runtime.submitFrame(packets));
    assert.deepEqual([m.buffers.length,m.passes.length,m.submits.length],before);
  }
  await runtime.dispose();
});
test('ordinary mixed option rejects conflicting capillary models before GPU allocations',async()=>{
  const m=gpuMock(),scene=createGlassLiquidScene({surfaceTension:true});
  await assert.rejects(createGlassLiquidRuntime(m.device,scene,mixedSources(),{mixedBoundary:true}),/replaces/);
  assert.equal(m.buffers.length,0);
});
test('outer mixed initialization preserves inherited cleanup on failed fences and retry',async()=>{
  for(const injected of [new Error('authored upload fault'),Object.freeze(new Error('frozen upload fault')),'primitive upload fault']){
    const m=gpuMock(),scene=createGlassLiquidScene(),write=m.device.queue.writeBuffer;
    let failFence=true;
    m.device.queue.writeBuffer=(buffer,...args)=>{if(buffer.label==='authored glass quadrature positions')throw injected;write(buffer,...args);};
    m.device.queue.onSubmittedWorkDone=async()=>{if(failFence)throw Error('fence fault');};
    let failure;try{await createGlassLiquidRuntime(m.device,scene,mixedSources(),{mixedBoundary:true});}catch(e){failure=e;}
    assert.equal(typeof failure.retireResources,'function');assert.ok(m.buffers.some(b=>!b.destroyed));
    failFence=false;await failure.retireResources();
    assert.ok(m.buffers.every(b=>b.destroyed),'inherited mixed/floor resources must be retired');
  }
});

test('runtime forwards immutable contact capture and cancels it when reconstruction throws', async () => {
  const mock = gpuMock(), scene = createGlassLiquidScene();
  const contactSources = { ...sources, contactImpulse: '// mock reduction',
    ...Object.fromEntries(['contact', 'motion', 'frame'].map(name => [name,
      readFileSync(new URL(`../shaders/compute/liquid-${name === 'contact' ? 'glass-contact' : name}.wgsl`, import.meta.url), 'utf8')])) };
  const runtime = await createGlassLiquidRuntime(mock.device, scene, contactSources,
    { contactReaction: true, contactImpulse: true, densityContactReaction: true });
  const queue = createLiquidRigidFeedbackQueue(mock.device, { capacity: 1 });
  const capture = { captureContactReaction: { queue, ownerGeneration: 1,
    bodyGeneration: 1, solverFrameGeneration: 1 } };
  try {
    await runtime.initialized;
    const result = runtime.submitFrame([scene.initialMotion], capture);
    assert.equal(queue.pending, 1);
    assert.equal(result.simulation.contactReaction.impulse.snapshot.frameId, 1);
    const physicalCommands = mock.submits[1][0];
    assert.ok(physicalCommands.some(op => op.copy?.[0] === result.simulation.contactReaction.impulse.buffer
      && op.copy[4] === 48));
    await result.render.completion;
    result.simulation.contactReaction.impulse.snapshot.cancel();
    assert.equal(queue.pending, 0);
    const bind = mock.device.createBindGroup;
    mock.device.createBindGroup = descriptor => {
      if (descriptor.entries[0].resource.buffer.label === 'surface immutable parameters')
        throw Error('injected reconstruction failure');
      return bind(descriptor);
    };
    assert.throws(() => runtime.submitFrame([scene.initialMotion], capture), /injected reconstruction/);
    assert.equal(queue.pending, 0, 'submitted fluid snapshot must not leak on downstream failure');
    assert.equal(mock.submits.length, 4, 'failed surface never submits; fluid already submitted');
  } finally { queue.dispose(); await runtime.dispose(); }
});

test('authored glass scene retains millimeter data at astronomical world origins', () => {
  const local = createGlassLiquidScene(), distant = createGlassLiquidScene({ origin: { x: 1e12, y: -1e12, z: 1e12 } });
  assert.deepEqual(local.positions, distant.positions);
  assert.deepEqual(local.initialMotion, distant.initialMotion);
  assert.equal(local.count, 483);
  assert.equal(local.surface.nodeCount, 29791);
  assert.deepEqual(local.surfaceRuntime, { fitSurfaceDomain: true, growDomain: true, nodeCapacity: 1048576 });
  assert.ok(Object.isFrozen(local.surfaceRuntime));
  assert.notDeepEqual(local.origin, distant.origin);
  for (let i = 0; i < local.count; i++) for (let k = 0; k < 3; k++) {
    const p = local.positions[i * 4 + k];
    assert.ok(p - local.surface.support >= local.surface.min[k] && p + local.surface.support <= local.surface.max[k]);
  }
});

test('glass runtime queues root simulation before coherent surface using the same live GPU endpoints', async () => {
  const mock = gpuMock(), scene = createGlassLiquidScene();
  const runtime = await createGlassLiquidRuntime(mock.device, scene, sources);
  await runtime.initialized;
  assert.equal(mock.submits.length, 1);
  const frame = runtime.submitFrame([scene.initialMotion]);
  assert.equal(mock.submits.length, 3);
  assert.equal(mock.submits[1][0].at(-1).pipeline.entryPoint, 'publishRoot');
  const surfacePass = mock.submits[2][0].at(-1);
  assert.equal(surfacePass.pipeline.entryPoint, 'surfacePublish');
  assert.equal(surfacePass.group.entries[1].resource.buffer, frame.simulation.positions);
  assert.equal(surfacePass.group.entries[8].resource.buffer, frame.simulation.vessel);
  assert.equal(surfacePass.group.entries[8].resource.buffer.size, 48);
  const params = surfacePass.group.entries[0].resource.buffer;
  assert.equal(new Float32Array(params.data)[17], 1);
  assert.equal(new Float32Array(params.data)[18], 1);
  assert.ok(mock.submits[2][0].some(pass => pass.pipeline?.entryPoint === 'surfaceFitDomain'));
  assert.equal(runtime.renderData.field, frame.render.field);
  assert.equal(runtime.renderData.poseHeaderVec4, 4);
  assert.equal(runtime.renderData.domainMode, 'fit');
  assert.equal(mock.writes.length, 3); // Initial seed only, no normal particle readback/upload.
  const changedRadius = scene.initialMotion.slice(); changedRadius[4] *= .8;
  assert.throws(() => runtime.submitFrame([changedRadius]), /dimensions differ/);
  assert.equal(mock.submits.length, 3);
  await frame.render.completion;
  await runtime.dispose();
  assert.ok(mock.buffers.every(b => b.destroyed));
  assert.throws(() => runtime.submitFrame([scene.initialMotion]), /disposed/);
});

test('asynchronous disposal fence rejection retains both owners and permits safe retry', async () => {
  const mock = gpuMock(), scene = createGlassLiquidScene();
  const runtime = await createGlassLiquidRuntime(mock.device, scene, sources);
  await runtime.initialized;
  const frame = runtime.submitFrame([scene.initialMotion]); await frame.render.completion;
  mock.device.queue.onSubmittedWorkDone = async () => { throw new Error('async fence rejected'); };
  await assert.rejects(runtime.dispose(), /async fence rejected/);
  const persistent = mock.buffers.filter(b => !b.mappedAtCreation);
  assert.ok(persistent.every(b => !b.destroyed));
  mock.device.queue.onSubmittedWorkDone = async () => {};
  await runtime.dispose();
  assert.ok(mock.buffers.every(b => b.destroyed));
});

test('glass runtime rejects missing shader roots before allocating GPU state', async () => {
  const mock = gpuMock();
  await assert.rejects(createGlassLiquidRuntime(mock.device, createGlassLiquidScene(), { ...sources, root: null }), /root/);
  assert.equal(mock.buffers.length, 0);
  const sparse = { ...createGlassLiquidScene(), dimensions: new Array(4) };
  await assert.rejects(createGlassLiquidRuntime(mock.device, sparse, sources), /dimensions/);
  assert.equal(mock.buffers.length, 0);
});

test('runtime growth profile owns capacity and reconstructs through COPY_DST|INDIRECT', async () => {
  const mock = gpuMock(), scene = createGlassLiquidScene(), capacity = 32768;
  const runtime = await createGlassLiquidRuntime(mock.device, scene, sources, {
    fitSurfaceDomain: true, growDomain: true, nodeCapacity: capacity,
  });
  await runtime.initialized;
  assert.equal(runtime.renderData.domainMode, 'grow');
  assert.equal(runtime.renderData.field.size, (capacity + 8) * 16);
  const indirect = mock.buffers.find(buffer => buffer.label === 'surface dispatch');
  const candidate = mock.buffers.find(buffer => buffer.label === 'surface candidate');
  assert.equal(candidate.size, (capacity + 3) * 16);
  assert.equal(indirect.usage, 8 | 256);
  const ops = mock.submits[0][0];
  const reconstruct = ops.find(pass => pass.pipeline?.entryPoint === 'surfaceReconstruct');
  assert.deepEqual(reconstruct.indirect, { buffer: indirect, offset: 0 });
  assert.ok(ops.some(op => op.copy && op.copy[0] === candidate && op.copy[1] === 32 && op.copy[2] === indirect));
  const params = ops.find(pass => pass.pipeline?.entryPoint === 'surfacePublish').group.entries[0].resource.buffer;
  assert.equal(new Float32Array(params.data)[18], 1);
  assert.equal(new Float32Array(params.data)[19], 1);
  assert.equal(new Uint32Array(params.data)[3], capacity);
  await runtime.dispose();
  assert.ok(mock.buffers.every(buffer => buffer.destroyed));
});

test('runtime disposal waits for both owners when one fence rejects early', async () => {
  const mock = gpuMock();
  const runtime = await createGlassLiquidRuntime(mock.device, createGlassLiquidScene(), sources);
  await runtime.initialized;
  let releaseFence, calls = 0, settled = false;
  const delayedFence = new Promise(resolve => { releaseFence = resolve; });
  mock.device.queue.onSubmittedWorkDone = () => {
    calls++;
    return calls === 1 ? Promise.reject(new Error('first owner fence rejected')) : delayedFence;
  };
  const result = runtime.dispose().then(() => { settled = true; return null; }, error => { settled = true; return error; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 2);
  assert.equal(settled, false, 'a rejection must not bypass the other owner retirement');
  assert.throws(() => runtime.submitFrame([]), /disposed/);
  releaseFence();
  assert.match((await result).message, /first owner fence rejected/);
  mock.device.queue.onSubmittedWorkDone = async () => {};
  await runtime.dispose();
  assert.ok(mock.buffers.every(buffer => buffer.destroyed));
});

const geometricSources={...sources,publication:readFileSync(new URL('../shaders/compute/liquid-geometric-publication.wgsl',import.meta.url),'utf8'),
  geometricField:readFileSync(new URL('../shaders/compute/liquid-geometric-field.wgsl',import.meta.url),'utf8'),
  geometricIndex:readFileSync(new URL('../shaders/compute/liquid-geometric-index.wgsl',import.meta.url),'utf8'),
  geometricKernel:readFileSync(new URL('../shaders/compute/liquid-geometric-indexed-kernel.wgsl',import.meta.url),'utf8')};

test('geometric runtime queues the actual fluid endpoints into indexed reconstruction and typed publication',async () => {
  const mock=gpuMock(),scene=createGlassLiquidScene();
  const runtime=await createGlassLiquidRuntime(mock.device,scene,geometricSources,{
    surfaceModel:'geometric',fixedGeometricDomain:true,
  });
  await runtime.initialized; assert.equal(mock.submits.length,2);
  const frame=runtime.submitFrame([scene.initialMotion]);
  assert.equal(mock.submits.length,5);
  assert.equal(mock.submits[2][0].at(-1).pipeline.entryPoint,'publishRoot');
  const reconstruction=mock.submits[3][0].at(-1),publication=mock.submits[4][0].at(-1);
  assert.equal(reconstruction.pipeline.entryPoint,'publishGeometricField');
  assert.equal(reconstruction.group.entries[2].resource.buffer,frame.simulation.positions);
  assert.equal(publication.group.entries[2].resource.buffer,reconstruction.group.entries[5].resource.buffer);
  assert.equal(publication.group.entries[3].resource.buffer,reconstruction.group.entries[4].resource.buffer);
  assert.equal(publication.group.entries[4].resource.buffer,frame.simulation.vessel);
  assert.equal(new Uint32Array(publication.group.entries[0].resource.buffer.data)[17],1);
  assert.deepEqual(runtime.renderData.feedbackOptions,{expectedModel:2,geometricNodeCapacity:29791});
  assert.equal(runtime.renderData.domainMode,'fixed'); assert.equal(runtime.renderData.surfaceModel,'geometric');
  await frame.render.completion; await runtime.dispose();
  assert.ok(mock.buffers.every(b => b.destroyed));
});

test('geometric runtime cannot silently replace the fit-domain density path',async () => {
  for (const options of [{surfaceModel:'unknown'},{surfaceModel:'geometric'},
    {surfaceModel:'geometric',fixedGeometricDomain:true,fitSurfaceDomain:true}]) {
    const mock=gpuMock(); await assert.rejects(createGlassLiquidRuntime(mock.device,createGlassLiquidScene(),geometricSources,options));
    assert.equal(mock.buffers.length,0);
  }
});

test('invalid growth options reject before fluid allocations', async () => {
  for (const options of [
    { fitSurfaceDomain: false, growDomain: true, nodeCapacity: 32768 },
    { fitSurfaceDomain: true, growDomain: true, nodeCapacity: 8 },
    { fitSurfaceDomain: true, growDomain: true, nodeCapacity: 1048577 },
    { fitSurfaceDomain: true, growDomain: 'yes', nodeCapacity: 32768 },
    { surfaceModel: 'geometric', fixedGeometricDomain: true, growDomain: true, nodeCapacity: 32768 },
  ]) {
    const mock = gpuMock();
    const src = options.surfaceModel === 'geometric' ? geometricSources : sources;
    await assert.rejects(createGlassLiquidRuntime(mock.device, createGlassLiquidScene(), src, options), /growth|fitDomain|capacity|geometric/);
    assert.equal(mock.buffers.length, 0);
  }
});

const geometricOptions = { surfaceModel: 'geometric', fixedGeometricDomain: true };

test('explicit certified glass mode delivers common shaders and routes live endpoints to accepted field', async () => {
  const mock = gpuMock(), scene = createGlassLiquidScene(), requests = [];
  const mutableSources = {...geometricSources};
  const runtime = await createGlassLiquidRuntime(mock.device, scene, mutableSources, {
    ...geometricOptions,isoCertification:true,fetch:async url => {
      requests.push(url);
      scene.surface = {...scene.surface,dimensions:[2,2,2],particleVolume:1};
      mutableSources.publication = '';
      return new Response(readFileSync(new URL(`../shaders/compute/${url.split('/').at(-1)}`,import.meta.url)));
    },
  });
  assert.equal(requests.length,9); await runtime.initialized;
  assert.equal(mock.submits.length,3);
  const initialCertificate = mock.submits[2][0].find(pass=>pass.pipeline?.entryPoint==='publishLiquidIso');
  assert.equal(initialCertificate.group.entries[3].resource.buffer,runtime.renderData.field);
  assert.notEqual(initialCertificate.group.entries[2].resource.buffer,runtime.renderData.field);
  assert.equal(initialCertificate.group.entries[1].resource.buffer,runtime.renderData.isoState);
  const frame = runtime.submitFrame([scene.initialMotion]);
  assert.equal(mock.submits.length,7);
  const reconstruction = mock.submits[4][0].at(-1),candidate = mock.submits[5][0].at(-1);
  assert.equal(reconstruction.group.entries[2].resource.buffer,frame.simulation.positions);
  assert.equal(candidate.group.entries[4].resource.buffer,frame.simulation.vessel);
  const initialize = mock.submits[6][0].find(pass=>pass.pipeline?.entryPoint==='initializeLiquidIso');
  assert.equal(initialize.group.entries[1].resource.buffer,candidate.group.entries[6].resource.buffer);
  assert.equal(frame.render.field,runtime.renderData.field);
  await frame.render.completion; await runtime.dispose();
  assert.ok(mock.buffers.every(buffer=>buffer.destroyed));
});

test('aborted source initialization allocates no GPU scene even if a custom fetch ignores the signal', async () => {
  const mock = gpuMock(), controller = new AbortController();
  await assert.rejects(createGlassLiquidRuntime(mock.device,createGlassLiquidScene(),geometricSources,{
    ...geometricOptions,isoCertification:true,signal:controller.signal,fetch:async url => {
      controller.abort(new Error('initialization canceled'));
      return new Response(readFileSync(new URL(`../shaders/compute/${url.split('/').at(-1)}`,import.meta.url)));
    },
  }),/initialization canceled/);
  assert.equal(mock.buffers.length,0);
});

test('certification source delivery failure cannot allocate a partial fluid scene', async () => {
  const mock = gpuMock();
  await assert.rejects(createGlassLiquidRuntime(mock.device,createGlassLiquidScene(),geometricSources,{
    ...geometricOptions,isoCertification:true,fetch:async()=>new Response('missing',{status:404}),
  }),/shader response rejected/);
  assert.equal(mock.buffers.length,0);
  await assert.rejects(createGlassLiquidRuntime(mock.device,createGlassLiquidScene(),sources,{isoCertification:true}),/geometric surface/);
});

test('geometric initialization failure retires fluid and partial surface allocations', async () => {
  const mock = gpuMock(), original = mock.device.createComputePipelineAsync;
  mock.device.createComputePipelineAsync = async descriptor => {
    if (descriptor.compute.entryPoint === 'clearGeometricField') throw new Error('index pipeline rejected');
    return original(descriptor);
  };
  await assert.rejects(createGlassLiquidRuntime(mock.device, createGlassLiquidScene(), geometricSources,
    geometricOptions), /index pipeline rejected/);
  assert.equal(mock.submits.length, 0);
  assert.ok(mock.buffers.length > 0);
  assert.ok(mock.buffers.every(buffer => buffer.destroyed));
});

test('initial geometric publication failure retires the already submitted reconstruction', async () => {
  const mock = gpuMock();
  const submit = mock.device.queue.submit;
  mock.device.queue.submit = commands => {
    if (mock.submits.length === 1) throw new Error('publication submit rejected');
    submit(commands);
  };
  await assert.rejects(createGlassLiquidRuntime(mock.device, createGlassLiquidScene(), geometricSources,
    geometricOptions), /publication submit rejected/);
  assert.equal(mock.submits.length, 1);
  assert.equal(mock.submits[0][0].at(-1).pipeline.entryPoint, 'publishGeometricField');
  assert.ok(mock.buffers.every(buffer => buffer.destroyed));
});

test('geometric frame publication failure retains owners through rejected disposal and safely retries', async () => {
  const mock = gpuMock(), scene = createGlassLiquidScene();
  const runtime = await createGlassLiquidRuntime(mock.device, scene, geometricSources, geometricOptions);
  await runtime.initialized;
  const field = runtime.renderData.field, status = runtime.renderData.status;
  const submit = mock.device.queue.submit;
  mock.device.queue.submit = commands => {
    if (mock.submits.length === 4) throw new Error('frame publication rejected');
    submit(commands);
  };
  assert.throws(() => runtime.submitFrame([scene.initialMotion]), /frame publication rejected/);
  assert.equal(mock.submits.length, 4);
  assert.equal(mock.submits[2][0].at(-1).pipeline.entryPoint, 'publishRoot');
  assert.equal(mock.submits[3][0].at(-1).pipeline.entryPoint, 'publishGeometricField');
  assert.equal(runtime.renderData.field, field);
  assert.equal(runtime.renderData.status, status);
  mock.device.queue.onSubmittedWorkDone = async () => { throw new Error('geometric fence rejected'); };
  await assert.rejects(runtime.dispose(), /geometric fence rejected/);
  assert.ok(mock.buffers.filter(buffer => !buffer.mappedAtCreation).every(buffer => !buffer.destroyed));
  assert.throws(() => runtime.submitFrame([scene.initialMotion]), /disposed/);
  mock.device.queue.onSubmittedWorkDone = async () => {};
  await runtime.dispose();
  assert.ok(mock.buffers.every(buffer => buffer.destroyed));
});

test('initialization error preserves its identity and cause while transferring retryable cleanup ownership', async () => {
  const mock = gpuMock(), cause = new Error('seed source failed');
  const original = new Error('seed upload rejected', { cause });
  mock.device.queue.writeBuffer = () => { throw original; };
  let fences = 0;
  mock.device.queue.onSubmittedWorkDone = async () => { fences++; throw new Error('cleanup fence rejected'); };
  await assert.rejects(createGlassLiquidRuntime(mock.device, createGlassLiquidScene(), sources), error => {
    assert.equal(error, original); assert.equal(error.cause, cause);
    assert.equal(typeof error.retireResources, 'function'); return true;
  });
  assert.equal(fences, 2);
  assert.ok(mock.buffers.length > 0 && mock.buffers.every(buffer => !buffer.destroyed));
  await assert.rejects(original.retireResources(), error => {
    assert.ok(error instanceof AggregateError); assert.equal(error.errors.length, 2); return true;
  });
  assert.equal(fences, 4);
  const releases = [];
  mock.device.queue.onSubmittedWorkDone = () => { fences++; return new Promise(resolve => releases.push(resolve)); };
  const first = original.retireResources(), concurrent = original.retireResources();
  assert.equal(first, concurrent);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(releases.length, 2);
  assert.ok(mock.buffers.every(buffer => !buffer.destroyed));
  releases.forEach(resolve => resolve()); await first;
  assert.ok(mock.buffers.every(buffer => buffer.destroyed));
  const completedFences = fences; await original.retireResources();
  assert.equal(fences, completedFences, 'successful cleanup stays idempotent');
  assert.equal(original.cause, cause);
});

test('failed initial publication retains already submitted resources until cleanup retry is fenced', async () => {
  const mock = gpuMock(), original = new Error('publication submit rejected');
  const submit = mock.device.queue.submit;
  mock.device.queue.submit = commands => {
    if (mock.submits.length === 1) throw original;
    submit(commands);
  };
  mock.device.queue.onSubmittedWorkDone = async () => { throw new Error('retirement fence rejected'); };
  await assert.rejects(createGlassLiquidRuntime(mock.device, createGlassLiquidScene(), geometricSources,
    geometricOptions), error => error === original && typeof error.retireResources === 'function');
  assert.equal(mock.submits.length, 1);
  const submitted = mock.submits[0][0].filter(op => op.group).flatMap(op => op.group.entries.map(entry => entry.resource.buffer));
  assert.ok(submitted.length > 0 && submitted.every(buffer => !buffer.destroyed));
  const releases = [];
  mock.device.queue.onSubmittedWorkDone = () => new Promise(resolve => releases.push(resolve));
  const retirement = original.retireResources();
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(releases.length >= 2);
  assert.ok(submitted.every(buffer => !buffer.destroyed));
  releases.forEach(resolve => resolve()); await retirement;
  assert.ok(mock.buffers.every(buffer => buffer.destroyed));
});

test('initialization cleanup attempts and awaits both owners even when one dispose throws synchronously', async t => {
  const bootstrap = gpuMock();
  const owner = await createLiquidFluidGpu(bootstrap.device, sources, { capacity: 1, bucketCount: 16 });
  await owner.dispose();
  const prototype = Object.getPrototypeOf(owner), dispose = prototype.dispose;
  let throws = true, fluidAttempts = 0;
  t.mock.method(prototype, 'dispose', function () {
    fluidAttempts++;
    if (throws) throw new Error('synchronous owner disposal failure');
    return dispose.call(this);
  });
  const mock = gpuMock(), original = new Error('upload failed');
  mock.device.queue.writeBuffer = () => { throw original; };
  let release, fences = 0, settled = false;
  mock.device.queue.onSubmittedWorkDone = () => { fences++; return new Promise(resolve => { release = resolve; }); };
  const initialization = createGlassLiquidRuntime(mock.device, createGlassLiquidScene(), sources).catch(error => {
    settled = true; return error;
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(fluidAttempts, 1); assert.equal(fences, 1);
  assert.equal(settled, false, 'synchronous failure must not bypass the other owner fence');
  release(); assert.equal(await initialization, original);
  assert.equal(typeof original.retireResources, 'function');
  throws = false; mock.device.queue.onSubmittedWorkDone = async () => {};
  await original.retireResources();
  assert.equal(fluidAttempts, 2);
  assert.ok(mock.buffers.every(buffer => buffer.destroyed));
});

test('sparse invalid upload exposes cleanup retry instead of orphaning both allocated owners', async () => {
  const mock = gpuMock(), scene = { ...createGlassLiquidScene(), positions: new Float32Array(0) };
  const shader = name => readFileSync(new URL(`../shaders/compute/${name}.wgsl`, import.meta.url), 'utf8');
  const sparseSources = { ...sources, surface: shader('liquid-surface'),
    sparseSupport: shader('liquid-sparse-support'), sparseGeometric: shader('liquid-sparse-geometric'),
    geometricField: shader('liquid-geometric-field') };
  mock.device.queue.onSubmittedWorkDone = async () => { throw new Error('cleanup fence failed'); };
  let original;
  await assert.rejects(createGlassLiquidRuntime(mock.device, scene, sparseSources,
    { surfaceModel: 'sparse-geometric', sparsePrototype: true }), error => {
    original = error;
    assert.match(error.message, /partial positions payload rejected/);
    assert.equal(typeof error.retireResources, 'function'); return true;
  });
  assert.equal(mock.submits.length, 0);
  assert.ok(mock.buffers.length > 0 && mock.buffers.every(buffer => !buffer.destroyed));
  mock.device.queue.onSubmittedWorkDone = async () => {};
  await original.retireResources();
  assert.ok(mock.buffers.every(buffer => buffer.destroyed));
});

test('frozen initialization error transfers cleanup ownership through a wrapper with the original cause', async () => {
  const mock = gpuMock(), cause = new Error('original seed cause');
  const original = Object.freeze(new Error('frozen upload failure', { cause }));
  mock.device.queue.writeBuffer = () => { throw original; };
  mock.device.queue.onSubmittedWorkDone = async () => { throw new Error('cleanup fence rejected'); };
  let failure;
  await assert.rejects(createGlassLiquidRuntime(mock.device, createGlassLiquidScene(), sources), error => {
    failure = error;
    assert.ok(error instanceof Error); assert.notEqual(error, original);
    assert.equal(error.message, original.message); assert.equal(error.cause, original);
    assert.equal(error.cause.cause, cause); assert.equal(typeof error.retireResources, 'function');
    return true;
  });
  assert.ok(mock.buffers.length > 0 && mock.buffers.every(buffer => !buffer.destroyed));
  await assert.rejects(failure.retireResources(), /retirement failed/);
  assert.ok(mock.buffers.every(buffer => !buffer.destroyed));
  mock.device.queue.onSubmittedWorkDone = async () => {};
  await failure.retireResources();
  assert.ok(mock.buffers.every(buffer => buffer.destroyed));
  assert.equal(Object.hasOwn(original, 'retireResources'), false);
});

test('primitive initialization throws retain their message and value while exposing safe cleanup retry', async () => {
  for (const original of ['primitive upload failure', '', 42, null, undefined, Symbol('upload failure')]) {
    const mock = gpuMock();
    mock.device.queue.writeBuffer = () => { throw original; };
    mock.device.queue.onSubmittedWorkDone = async () => { throw new Error('cleanup fence rejected'); };
    let failure;
    await assert.rejects(createGlassLiquidRuntime(mock.device, createGlassLiquidScene(), sources), error => {
      failure = error;
      assert.ok(error instanceof Error); assert.equal(error.message, String(original));
      assert.equal(error.cause, original); assert.equal(typeof error.retireResources, 'function');
      return true;
    });
    assert.ok(mock.buffers.length > 0 && mock.buffers.every(buffer => !buffer.destroyed));
    await assert.rejects(failure.retireResources(), /retirement failed/);
    assert.ok(mock.buffers.every(buffer => !buffer.destroyed));
    mock.device.queue.onSubmittedWorkDone = async () => {};
    await failure.retireResources();
    assert.ok(mock.buffers.every(buffer => buffer.destroyed));
  }
});
