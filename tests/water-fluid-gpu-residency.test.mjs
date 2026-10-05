import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeFluidFixtures } from '../native/tools/liquid-fluid-fixture.mjs';
import { createLiquidRigidFeedbackQueue } from '../rhi/liquid-rigid-feedback-queue.mjs';
import {
  createLiquidFluidGpu,
  LiquidFluidGpuAbi,
} from '../rhi/liquid-fluid-gpu.mjs';

const CONTACT = '// mock liquid-glass-contact source verbatim\n';
const MOTION = '// mock liquid-motion source verbatim\n';
const DENSITY = '// mock liquid-density source verbatim\n';
const FRAME = '// mock liquid-frame source with prepareVesselFrame/commitVesselFrame\n';
const SOURCES = { contact: CONTACT, motion: MOTION, density: DENSITY, frame: FRAME };
const USAGE = {
  MAP_READ: 1,
  MAP_WRITE: 2,
  COPY_SRC: 4,
  COPY_DST: 8,
  UNIFORM: 64,
  STORAGE: 128,
};

test('dynamic floor snapshots propagate inside root and reject stale counts/multiple private steps before commands', async()=>{
  const mock=makeMockDevice();
  const gpu=await createLiquidFluidGpu(mock.device,{...SOURCES,root:'// root',boundaryNeighbors:'// neighbors',
    boundaryKick:readFileSync(new URL('../shaders/compute/liquid-boundary-kick.wgsl',import.meta.url),'utf8'),
    boundaryEnergy:readFileSync(new URL('../shaders/compute/liquid-surface-energy-boundary.wgsl',import.meta.url),'utf8')},
    {capacity:4,bucketCount:8,bufferUsage:USAGE,boundaryEnergy:{boundaryCapacity:2,spacing:.008,epsilon:.05,
      weightedVolumes:true,dynamicCounts:true,gammaFV:.072,gammaFB:.031,gammaBV:.092,gammaBF:.047,maxEdges:64}});
  const positions=mock.device.createBuffer({size:32,usage:132}), volumes=mock.device.createBuffer({size:8,usage:132}),
    buffer=mock.device.createBuffer({size:16,usage:132});
  const countSnapshot={buffer,countF:1,boundaryCapacity:2};
  gpu.upload(new Float32Array([0,.3,0,7]),new Float32Array(4),makeVesselState(),1);
  const density={...densityParams(),boundary:{positions,volumes,count:2,countSnapshot}};
  for(const wrong of [{...countSnapshot,countF:2},{...countSnapshot,boundaryCapacity:1},
    {...countSnapshot,buffer:gpu.positions},undefined]){
    const before=[mock.buffers.length,mock.copies.length,mock.submits.length];
    assert.throws(()=>gpu.stepFrame([makeValidParameters()],{...density,boundary:{...density.boundary,countSnapshot:wrong}}));
    assert.deepEqual([mock.buffers.length,mock.copies.length,mock.submits.length],before);
  }
  const before=[mock.buffers.length,mock.copies.length,mock.submits.length];
  assert.throws(()=>gpu.stepFrame([makeValidParameters(),makeValidParameters()],density),/single-substep/);
  assert.deepEqual([mock.buffers.length,mock.copies.length,mock.submits.length],before);
  gpu.stepFrame([makeValidParameters()],density);
  assert.ok(mock.copies.filter(c=>c.src===buffer).length>=3,'counts feed CSR, energy and kick uniforms');
  await gpu.dispose();
  assert.equal(buffer.destroyed,false);assert.equal(positions.destroyed,false);assert.equal(volumes.destroyed,false);
});

test('mixed posed root requires matching fixed glass prefix before commands',async()=>{
  const mock=makeMockDevice();
  const gpu=await createLiquidFluidGpu(mock.device,{...SOURCES,root:'// root',rigidReaction:'// reaction',boundaryPose:'// pose',
    boundaryNeighbors:'// neighbors',boundaryKick:readFileSync(new URL('../shaders/compute/liquid-boundary-kick.wgsl',import.meta.url),'utf8'),
    boundaryEnergy:readFileSync(new URL('../shaders/compute/liquid-surface-energy-boundary.wgsl',import.meta.url),'utf8')},
    {capacity:4,bucketCount:8,bufferUsage:USAGE,boundaryEnergy:{boundaryCapacity:2,spacing:.008,epsilon:.05,
      weightedVolumes:true,dynamicCounts:true,poseFromVessel:true,rigidReaction:true,
      gammaFV:.072,gammaFB:.031,gammaBV:.092,gammaBF:.047,maxEdges:64}});
  const positions=mock.device.createBuffer({size:32,usage:132}),volumes=mock.device.createBuffer({size:8,usage:132}),
    buffer=mock.device.createBuffer({size:16,usage:132});
  gpu.upload(new Float32Array([0,.3,0,7]),new Float32Array(4),makeVesselState(),1);
  for(const staticB of [undefined,0,2]){
    const before=[mock.buffers.length,mock.copies.length,mock.submits.length];
    assert.throws(()=>gpu.stepFrame([makeValidParameters()],{...densityParams(),boundary:{positions,volumes,count:2,bodyCount:1,
      countSnapshot:{buffer,countF:1,boundaryCapacity:2,staticB}}}),/glass prefix/);
    assert.deepEqual([mock.buffers.length,mock.copies.length,mock.submits.length],before);
  }
  gpu.stepFrame([makeValidParameters()],{...densityParams(),boundary:{positions,volumes,count:2,bodyCount:1,
    countSnapshot:{buffer,countF:1,boundaryCapacity:2,staticB:1}}});
  const copies=mock.copies.filter(c=>c.src===buffer);
  assert.ok(copies.length>=5,'counts feed pose, CSR, energy, reaction and kick');
  assert.ok(copies.some(c=>c.srcOffset===4&&c.dstOffset===0&&c.dst.size===16),'actual B reaches pose16');
  assert.ok(copies.some(c=>c.srcOffset===4&&c.dstOffset===8&&c.dst.size===32),'actual B reaches reaction32');
  await gpu.dispose();
});

test('rigid feedback validates before physical root publication and publishes a new frame ID only after submit', async () => {
  const mock = makeMockDevice();
  const gpu = await createLiquidFluidGpu(mock.device, { ...SOURCES, root: '// root', rigidReaction: '// reaction',
    ...Object.fromEntries(['contact', 'motion', 'frame'].map(name => [name,
      readFileSync(new URL(`../shaders/compute/liquid-${name === 'contact' ? 'glass-contact' : name}.wgsl`, import.meta.url), 'utf8')])),
    contactImpulse: '// mock contact impulse',
    boundaryNeighbors: '// neighbors', boundaryKick: '// kick', boundaryPose: '// pose',
    boundaryEnergy: readFileSync(new URL('../shaders/compute/liquid-surface-energy-boundary.wgsl', import.meta.url), 'utf8') },
  { capacity: 4, bucketCount: 8, bufferUsage: USAGE, contactReaction: true, contactImpulse: true,
    boundaryEnergy: { boundaryCapacity: 2, spacing: .008, epsilon: .05,
      weightedVolumes: true, poseFromVessel: true, rigidReaction: true,
      gammaFV: .072, gammaFB: .031, gammaBV: .092, gammaBF: .047, maxEdges: 64 } });
  const solid = mock.device.createBuffer({ label: 'authored body', size: 16, usage: USAGE.STORAGE });
  const volumes = mock.device.createBuffer({ label: 'authored volume', size: 4, usage: USAGE.STORAGE | USAGE.COPY_SRC });
  gpu.upload(new Float32Array([0, .3, 0, 7]), new Float32Array(4), makeVesselState(), 1);
  const density = { ...densityParams(), boundary: { positions: solid, volumes, count: 1, bodyCount: 1 } };
  assert.throws(() => gpu.step(makeValidParameters(), density), /stepFrame/);
  const first = gpu.stepFrame([makeValidParameters(), makeValidParameters()], density);
  assert.equal(first.boundaryReaction.frameId, 1);
  const names = entryNames(mock);
  assert.equal(names.filter(n => n === 'clearRigidReaction').length, 1);
  assert.equal(names.filter(n => n === 'accumulateRigidReaction').length, 2);
  assert.ok(names.indexOf('validateRigidReaction') < names.indexOf('publishRoot'));
  assert.ok(names.indexOf('publishRoot') < names.indexOf('publishRigidReaction'));
  assert.equal(mock.submits.length, 1);
  const before = mock.buffers.length;
  assert.throws(() => gpu.stepFrame([makeValidParameters({ 3: -1 })], density));
  assert.equal(mock.buffers.length, before);
  const second = gpu.stepFrame([makeValidParameters()], density);
  assert.equal(second.boundaryReaction.frameId, 2);
  assert.equal(first.boundaryReaction.buffer, second.boundaryReaction.buffer, 'persistent latest feedback is not an immutable snapshot');
  const snapshots = createLiquidRigidFeedbackQueue(mock.device, { capacity: 1, bufferUsage: USAGE });
  const captureReaction = { queue: snapshots, ownerGeneration: 2, bodyGeneration: 3 };
  const beforeCapture = mock.buffers.length;
  const beforeCopies = mock.copies.length;
  assert.throws(() => gpu.stepFrame([makeValidParameters()], density, {
    captureReaction, captureContactReaction: captureReaction,
  }), /separate queues/);
  assert.equal(mock.buffers.length, beforeCapture);
  assert.equal(mock.copies.length, beforeCopies);
  assert.equal(snapshots.pending, 0);
  assert.throws(() => gpu.stepFrame([makeValidParameters()], density, {
    captureReaction: { ...captureReaction, ownerGeneration: 0 },
  }), /ownerGeneration/);
  assert.equal(mock.buffers.length, beforeCapture);
  const captured = gpu.stepFrame([makeValidParameters()], density, { captureReaction });
  assert.equal(captured.boundaryReaction.snapshot.frameId, 3);
  assert.equal(captured.boundaryReaction.snapshot.ready, null);
  assert.equal(mock.copies.at(-1).src, captured.boundaryReaction.buffer);
  assert.equal(mock.copies.at(-1).size, 48);
  assert.equal(mock.submits.length, 3, 'capture shares the physical submission');
  assert.throws(() => gpu.stepFrame([makeValidParameters()], density, { captureReaction }), /capacity/);
  assert.equal(mock.submits.length, 3);
  captured.boundaryReaction.snapshot.cancel();
  const submit = mock.device.queue.submit;
  mock.device.queue.submit = () => { throw Error('snapshot submit failed'); };
  assert.throws(() => gpu.stepFrame([makeValidParameters()], density, { captureReaction }), /submit failed/);
  assert.equal(snapshots.pending, 0);
  mock.device.queue.submit = submit;
  const retry = gpu.stepFrame([makeValidParameters()], density, { captureReaction });
  assert.equal(retry.boundaryReaction.snapshot.frameId, 4, 'unsubmitted reservation may be retried');
  retry.boundaryReaction.snapshot.cancel();
  const fence = mock.device.queue.onSubmittedWorkDone;
  mock.device.queue.onSubmittedWorkDone = () => Promise.reject(Error('asynchronous feedback fence failure'));
  gpu.stepFrame([makeValidParameters()], density, { captureReaction });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(snapshots.pending, 0, 'asynchronous fence failure cancels unread snapshot');
  mock.device.queue.onSubmittedWorkDone = fence;
  const contacts = createLiquidRigidFeedbackQueue(mock.device, { capacity: 1, bufferUsage: USAGE });
  const combined = gpu.stepFrame([makeValidParameters()], density, {
    captureReaction, captureContactReaction: { ...captureReaction, queue: contacts },
  });
  assert.equal(combined.boundaryReaction.snapshot.frameId, combined.contactReaction.impulse.snapshot.frameId);
  assert.equal(snapshots.pending, 1);
  assert.equal(contacts.pending, 1);
  assert.equal(mock.copies.at(-2).src, combined.boundaryReaction.buffer);
  assert.equal(mock.copies.at(-1).src, combined.contactReaction.impulse.buffer);
  combined.boundaryReaction.snapshot.cancel();
  combined.contactReaction.impulse.snapshot.cancel();
  contacts.dispose();
  snapshots.dispose();
  await gpu.dispose();
  assert.equal(solid.destroyed, false); assert.equal(volumes.destroyed, false);
});

test('weighted volumes enter the production root and reject aliases or missing authoring before commands', async () => {
  const mock = makeMockDevice();
  const gpu = await createLiquidFluidGpu(mock.device, { ...SOURCES, root: '// root',
    boundaryNeighbors: '// neighbors', boundaryKick: '// kick',
    boundaryEnergy: readFileSync(new URL('../shaders/compute/liquid-surface-energy-boundary.wgsl', import.meta.url), 'utf8') },
  { capacity: 4, bucketCount: 8, bufferUsage: USAGE,
    boundaryEnergy: { boundaryCapacity: 2, spacing: .008, epsilon: .05, weightedVolumes: true,
      gammaFV: .072, gammaFB: .031, gammaBV: .092, gammaBF: .047, maxEdges: 64 } });
  const solid = mock.device.createBuffer({ label: 'authored solid', size: 16, usage: USAGE.STORAGE | USAGE.COPY_SRC });
  const volumes = mock.device.createBuffer({ label: 'authored solid volume', size: 4, usage: USAGE.STORAGE | USAGE.COPY_SRC });
  gpu.upload(new Float32Array([0, .3, 0, 7]), new Float32Array(4), makeVesselState(), 1);
  const density = { ...densityParams(), boundary: { positions: solid, count: 1, volumes } };
  for (const v of [undefined, solid, { size: 4, usage: USAGE.STORAGE }, { size: 12, usage: USAGE.STORAGE | USAGE.COPY_SRC }]) {
    const before = [mock.buffers.length, mock.copies.length, mock.submits.length];
    assert.throws(() => gpu.stepFrame([makeValidParameters()], { ...density, boundary: { ...density.boundary, volumes: v } }), /volume/);
    assert.deepEqual([mock.buffers.length, mock.copies.length, mock.submits.length], before);
  }
  gpu.stepFrame([makeValidParameters(), makeValidParameters()], density);
  assert.equal(mock.copies.filter(c => c.src === volumes).length, 2);
  assert.equal(mock.submits.length, 1);
  assert.equal(entryNames(mock).filter(n => n === 'clearFrame').length, 1);
  await gpu.dispose();
  assert.equal(solid.destroyed, false); assert.equal(volumes.destroyed, false);
});

test('fluid admits STORAGE-only authored body samples and uses the frozen vessel for every pose', async () => {
  const mock = makeMockDevice();
  const gpu = await createLiquidFluidGpu(mock.device, { ...SOURCES, root: '// root',
    boundaryNeighbors: '// neighbors', boundaryKick: '// kick', boundaryPose: '// pose',
    boundaryEnergy: readFileSync(new URL('../shaders/compute/liquid-surface-energy-boundary.wgsl', import.meta.url), 'utf8') },
  { capacity: 4, bucketCount: 8, bufferUsage: USAGE,
    boundaryEnergy: { boundaryCapacity: 2, spacing: .008, epsilon: .05, poseFromVessel: true,
      gammaFV: .072, gammaFB: .031, gammaBV: .092, gammaBF: .047, maxEdges: 64 } });
  const solid = mock.device.createBuffer({ label: 'authored body', size: 16, usage: USAGE.STORAGE });
  gpu.upload(new Float32Array([0, .3, 0, 7]), new Float32Array(4), makeVesselState(), 1);
  const density = { ...densityParams(), boundary: { positions: solid, count: 1, bodyCount: 1 } };
  for (const bodyCount of [undefined, -1, 2, .5]) {
    const before = [mock.buffers.length, mock.copies.length, mock.submits.length];
    assert.throws(() => gpu.stepFrame([makeValidParameters()], { ...density,
      boundary: { ...density.boundary, bodyCount } }), /body sample count/);
    assert.deepEqual([mock.buffers.length, mock.copies.length, mock.submits.length], before);
  }
  gpu.stepFrame([makeValidParameters(), makeValidParameters()], density);
  const poses = mock.passes.filter(p => p.pipeline.entryPoint === 'poseBoundarySamples');
  assert.equal(poses.length, 2);
  for (const pose of poses) {
    assert.equal(pose.bindGroup.entries[1].resource.buffer, solid);
    assert.equal(pose.bindGroup.entries[2].resource.buffer.label, 'liquid-fluid-frozen-vessel');
  }
  assert.ok(!mock.copies.some(c => c.src === solid));
  assert.equal(mock.submits.length, 1);
  await gpu.dispose();
  assert.equal(solid.destroyed, false);
});

test('boundary energy uses pressure mass and fresh frozen inputs inside root publication', async () => {
  const mock = makeMockDevice();
  const boundarySources = { ...SOURCES, root: '// root', boundaryNeighbors: '// neighbors',
    boundaryEnergy: readFileSync(new URL('../shaders/compute/liquid-surface-energy-boundary.wgsl', import.meta.url), 'utf8'),
    boundaryKick: '// kick' };
  const gpu = await createLiquidFluidGpu(mock.device, boundarySources,
    { capacity: 4, bucketCount: 8, bufferUsage: USAGE,
      boundaryEnergy: { boundaryCapacity: 2, spacing: .008, epsilon: .05,
        gammaFV: .072, gammaFB: .031, gammaBV: .092, gammaBF: .047, maxEdges: 64 } });
  const solid = mock.device.createBuffer({ label: 'external solid', size: 16, usage: USAGE.STORAGE | USAGE.COPY_SRC });
  gpu.upload(new Float32Array([0, .3, 0, 7]), new Float32Array(4), makeVesselState(), 1);
  const density = { ...densityParams(), boundary: { positions: solid, count: 1 } };
  const result = gpu.stepFrame([makeValidParameters(), makeValidParameters()], density);
  const names = entryNames(mock);
  assert.equal(names.filter(n => n === 'clearFrame').length, 1);
  assert.equal(names.filter(n => n === 'kickBoundaryForce').length, 2);
  assert.ok(names.indexOf('publishSurfaceTension') < names.indexOf('kickBoundaryForce'));
  assert.ok(names.indexOf('publishBoundaryKick') < names.indexOf('predictLiquid'));
  const initial = mock.bindGroups.find(g => g.label === 'liquid-fluid-motion-initial');
  const bridge = mock.bindGroups.find(g => g.label === 'liquid-fluid-bridge-frame');
  assert.equal(initial.entries[2].resource.buffer.label, 'boundary kicked velocities');
  assert.equal(bridge.entries[2].resource.buffer.label, 'liquid-fluid-frozen-velocities');
  const kicks = mock.passes.filter(p => p.pipeline.entryPoint === 'kickBoundaryForce');
  for (const p of kicks) {
    const uniform = p.bindGroup.entries[0].resource.buffer;
    assert.equal(new Float32Array(uniform._map)[5], Math.fround(density.mass));
  }
  assert.ok(result.boundaryDiagnostics.candidateForces);
  assert.equal(mock.submits.length, 1);
  const allocations = mock.buffers.length, copies = mock.copies.length;
  for (const invalid of [undefined, { positions: solid, count: 3 },
    { positions: { size: 48, usage: USAGE.STORAGE | USAGE.COPY_SRC }, count: 1 }]) {
    assert.throws(() => gpu.stepFrame([makeValidParameters()], { ...density, boundary: invalid }), /boundary/);
  }
  assert.equal(mock.buffers.length, allocations);
  assert.equal(mock.copies.length, copies);
  assert.equal(mock.submits.length, 1);
  await gpu.dispose();
  assert.equal(solid.destroyed, false);
  assert.ok(mock.buffers.filter(b => b !== solid).every(b => b.destroyed));
});

test('capillary kick stays inside the root transaction and preserves original rollback velocities', async () => {
  const mock = makeMockDevice();
  const settings = densityParams();
  const gpu = await createLiquidFluidGpu(mock.device,
    { ...SOURCES, root: '// root', energy: '// energy', kick: '// kick' },
    { capacity: 4, bucketCount: 8, bufferUsage: USAGE,
      capillarity: { spacing: .008, mass: settings.mass, sigma: .072 } });
  gpu.upload(new Float32Array([0, .02, 0, 1]), new Float32Array(4), makeVesselState(), 1);
  const result = gpu.stepFrame([makeValidParameters(), makeValidParameters()], settings);
  const names = entryNames(mock);
  assert.equal(names.filter(n => n === 'clearFrame').length, 1);
  assert.equal(names.filter(n => n === 'kickSurfaceEnergy').length, 2);
  assert.ok(names.indexOf('clearFrame') < names.indexOf('clearSurfaceTension'));
  assert.ok(names.indexOf('publishSurfaceTension') < names.indexOf('kickSurfaceEnergy'));
  assert.ok(names.indexOf('kickSurfaceEnergy') < names.indexOf('predictLiquid'));
  assert.equal(mock.submits.length, 1);
  const initial = mock.bindGroups.find(g => g.label === 'liquid-fluid-motion-initial');
  const bridge = mock.bindGroups.find(g => g.label === 'liquid-fluid-bridge-frame');
  assert.equal(initial.entries[2].resource.buffer.label, 'capillary kicked velocities');
  assert.equal(bridge.entries[2].resource.buffer.label, 'liquid-fluid-frozen-velocities');
  assert.equal(result.velocities, gpu.velocities);
  await gpu.dispose();
  assert.ok(mock.buffers.every(b => b.destroyed));
});

test('capillary mass mismatch rejects a frame before any commands or uniforms', async () => {
  const mock = makeMockDevice();
  const settings = densityParams();
  const gpu = await createLiquidFluidGpu(mock.device,
    { ...SOURCES, root: '// root', energy: '// energy', kick: '// kick' },
    { capacity: 4, bucketCount: 8, bufferUsage: USAGE,
      capillarity: { spacing: .008, mass: settings.mass, sigma: .072 } });
  const before = mock.buffers.length;
  assert.throws(() => gpu.stepFrame([makeValidParameters()], { ...settings, mass: settings.mass * 2 }), /mass must agree/);
  assert.equal(mock.buffers.length, before);
  assert.equal(mock.submits.length, 0);
  await gpu.dispose();
});

test('pressure strength uses the existing word3 ABI and invalid authoring allocates nothing', async () => {
  const mock = makeMockDevice();
  const gpu = await createLiquidFluidGpu(mock.device, SOURCES,
    { capacity: 4, bucketCount: 8, bufferUsage: USAGE });
  gpu.upload(new Float32Array([0, .02, 0, 1]), new Float32Array(4), makeVesselState(), 1);
  const before = mock.buffers.length;
  for (const pressureStrength of [-1, .02, Infinity, NaN, '0.001', 1e-50]) {
    assert.throws(() => gpu.step(makeValidParameters(), { ...densityParams(), pressureStrength }), /pressureStrength/);
  }
  assert.equal(mock.buffers.length, before);
  assert.equal(mock.submits.length, 0);
  gpu.step(makeValidParameters(), { ...densityParams(), pressureStrength: .001 });
  const uniform = mock.buffers.find(buffer => buffer.label === 'liquid-fluid-density-params');
  assert.equal(uniform.size, 32);
  assert.equal(new Float32Array(uniform._map)[3], Math.fround(.001));
  await gpu.dispose();
});

test('root frame publishes once, keeps substeps private and clears failure only once', async () => {
  const completion = gate();
  const mock = makeMockDevice({ submitGate: completion });
  const gpu = await createLiquidFluidGpu(mock.device, { ...SOURCES, root: '// root shader' },
    { capacity: 4, bucketCount: 8, bufferUsage: USAGE });
  const original = [gpu.positions, gpu.velocities, gpu.vessel];
  gpu.upload(new Float32Array([0, .02, 0, 1]), new Float32Array(4), makeVesselState(), 1);
  const revision = gpu.revision;
  const result = gpu.stepFrame([makeValidParameters(), makeValidParameters({ 3: 0, 10: 0 })], densityParams());
  assert.equal(mock.submits.length, 1);
  assert.equal(gpu.revision, revision + 1);
  assert.deepEqual([result.positions, result.velocities, result.vessel], original);
  assert.equal(entryNames(mock).filter(x => x === 'clearFrame').length, 1);
  assert.equal(entryNames(mock).filter(x => x === 'commitVesselFrame').length, 2);
  assert.deepEqual(entryNames(mock).slice(-2), ['validateRootPublication', 'publishRoot']);
  for (const pass of mock.passes.filter(p => ['commitFrame', 'commitVesselFrame'].includes(p.pipeline.entryPoint))) {
    assert.ok(pass.bindGroup.entries.every(e => !original.includes(e.resource.buffer)));
  }
  const publication = mock.passes.at(-1).bindGroup.entries;
  assert.deepEqual(publication.slice(5).map(e => e.resource.buffer), original);
  const params = mock.buffers.filter(b => b.label.endsWith('-params'));
  assert.equal(params.length, 7);
  assert.ok(params.every(b => !b.destroyed));
  mock.setSubmitGate(null);
  // The first completion promise is still pending; disposal must retain it.
  const disposal = gpu.dispose();
  await Promise.resolve();
  assert.ok(params.every(b => !b.destroyed));
  completion.release();
  await disposal;
  assert.ok(params.every(b => b.destroyed));
});

test('root frame validates every packet and continuity before resources or copies', async () => {
  const mock = makeMockDevice();
  const gpu = await createLiquidFluidGpu(mock.device, { ...SOURCES, root: '// root shader' },
    { capacity: 4, bucketCount: 8, bufferUsage: USAGE });
  const before = mock.buffers.length;
  for (const packets of [[], Array(17).fill(makeValidParameters()),
    [makeValidParameters(), makeValidParameters({ 3: -1 })],
    [makeValidParameters(), makeValidParameters({ 12: .1 })],
    [makeValidParameters(), makeValidParameters({ 16: 1, 19: 0 })]]) {
    assert.throws(() => gpu.stepFrame(packets, densityParams()));
  }
  assert.equal(mock.buffers.length, before);
  assert.equal(mock.copies.length, 0);
  assert.equal(mock.submits.length, 0);
  await gpu.dispose();
});

test('synchronous post-submit fence failure retains ownership and disposal can retry', async () => {
  for (const frame of [false, true]) {
    const mock = makeMockDevice();
    mock.device.lost = new Promise(() => {});
    const gpu = await createLiquidFluidGpu(mock.device, { ...SOURCES, root: '// root shader' },
      { capacity: 4, bucketCount: 8, bufferUsage: USAGE });
    gpu.upload(new Float32Array([0, .02, 0, 1]), new Float32Array(4), makeVesselState(), 1);
    const revision = gpu.revision;
    const fence = mock.device.queue.onSubmittedWorkDone;
    mock.device.queue.onSubmittedWorkDone = () => { throw new Error('fence query failure'); };
    assert.throws(() => frame ? gpu.stepFrame([makeValidParameters()], densityParams())
      : gpu.step(makeValidParameters(), densityParams()), /fence query/);
    assert.equal(mock.submits.length, 1);
    assert.equal(gpu.revision, revision + 1);
    const uniforms = mock.buffers.filter(b => b.label.endsWith('-params'));
    assert.equal(gpu._tempUniforms.size, uniforms.length);
    await assert.rejects(gpu.dispose(), /fence query/);
    assert.ok(mock.buffers.every(b => !b.destroyed));
    assert.throws(() => gpu.step(makeValidParameters(), densityParams()), /after dispose/);
    mock.device.queue.onSubmittedWorkDone = fence;
    await gpu.dispose();
    assert.ok(mock.buffers.every(b => b.destroyed));
  }
});

test('substep endpoint aliases, capacity and usage reject before encoding', async () => {
  const mock = makeMockDevice();
  const gpu = await createLiquidFluidGpu(mock.device, SOURCES, { capacity: 4, bucketCount: 8, bufferUsage: USAGE });
  gpu.upload(new Float32Array([0, .02, 0, 1]), new Float32Array(4), makeVesselState(), 1);
  const endpoints = { inputPositions: gpu.positions, inputVelocities: gpu.velocities, inputVessel: gpu.vessel,
    outputPositions: gpu.positions, outputVelocities: gpu.velocities, outputVessel: gpu.vessel };
  for (const change of [{ outputVelocities: gpu.positions }, { outputPositions: gpu._trialPositions },
    { inputVessel: { size: 16, usage: USAGE.COPY_SRC } },
    { outputPositions: { size: 64, usage: USAGE.COPY_SRC } }]) {
    const before = mock.buffers.length;
    assert.throws(() => gpu._encodeSubstep(mock.device.createCommandEncoder(), makeValidParameters(),
      densityParams(), { ...endpoints, ...change }), /alias|capacity|usage/);
    assert.equal(mock.buffers.length, before);
    assert.equal(mock.copies.length, 0);
  }
  await gpu.dispose();
});

test('actual device-loss signal retires resources retained after a failed fence query', async () => {
  const mock = makeMockDevice(), lost = gate();
  mock.device.lost = lost.promise;
  const gpu = await createLiquidFluidGpu(mock.device, SOURCES,
    { capacity: 1, bucketCount: 8, bufferUsage: USAGE });
  mock.device.queue.onSubmittedWorkDone = () => { throw new Error('query failure'); };
  assert.throws(() => gpu.step(makeValidParameters(), densityParams()), /query failure/);
  assert.ok(mock.buffers.every(b => !b.destroyed));
  lost.release();
  await Promise.resolve(); await Promise.resolve();
  assert.ok(mock.buffers.every(b => b.destroyed));
  assert.throws(() => gpu.upload(new Float32Array(), new Float32Array(), makeVesselState(), 0), /after dispose/);
  await gpu.dispose();
});

test('empty root still dispatches vessel publication and missing source rejects', async () => {
  const mock = makeMockDevice();
  const gpu = await createLiquidFluidGpu(mock.device, { ...SOURCES, root: '// root shader' },
    { capacity: 1, bucketCount: 8, bufferUsage: USAGE });
  gpu.upload(new Float32Array(), new Float32Array(), makeVesselState(), 0);
  gpu.stepFrame([makeValidParameters()], densityParams());
  assert.deepEqual(mock.passes.at(-1).dispatch, [1, 1, 1]);
  assert.ok(mock.copies.every(c => c.size === 48));
  await gpu.dispose();
  const old = await createLiquidFluidGpu(mock.device, SOURCES, { capacity: 1, bucketCount: 8, bufferUsage: USAGE });
  assert.throws(() => old.stepFrame([makeValidParameters()], densityParams()), /root WGSL/);
  await old.dispose();
});

test('non-normalized endpoint parameters reject before submission', async () => {
  const mock = makeMockDevice();
  const gpu = await createLiquidFluidGpu(mock.device, SOURCES, { capacity: 1, bucketCount: 127, bufferUsage: USAGE });
  for (const offset of [19, 27]) assert.throws(() => gpu.step(makeValidParameters({ [offset]: 2 }), densityParams()), /normalized/);
  assert.equal(mock.submits.length, 0);
  await gpu.dispose();
});

function makeValidParameters(overrides = {}) {
  const base = new Float32Array([
    0, -9.81, 0, 0.01,
    0.04, 0.045, 0.12, 0.004,
    0.001, 1e-6, 0.02, 0,
    0, 0, 0, 0,
    0, 0, 0, 1,
    0, 0, 0, 0,
    0, 0, 0, 1,
  ]);
  for (const [key, value] of Object.entries(overrides)) {
    base[Number(key)] = value;
  }
  return base;
}

function makeVesselState(overrides = {}) {
  const base = new Float32Array([
    0, 0, 0, 0,
    0, 0, 0, 1,
    0, 0, 0, 0,
  ]);
  for (const [key, value] of Object.entries(overrides)) {
    base[Number(key)] = value;
  }
  return base;
}

function vesselStateFromParameters(parameters) {
  return new Float32Array([
    parameters[12], parameters[13], parameters[14], parameters[15],
    parameters[16], parameters[17], parameters[18], parameters[19],
    0, 0, 0, 0,
  ]);
}

function densityParams(overrides = {}) {
  return {
    h: 0.02,
    mass: 0.001,
    restDensity: 1000,
    epsilon: 1e-6,
    maxVisits: 64,
    iterations: 1,
    maxWork: 64,
    ...overrides,
  };
}

function makeMockDevice(hooks = {}) {
  const buffers = [];
  const writes = [];
  const submits = [];
  const copies = [];
  const passes = [];
  const bindGroups = [];
  const pipelines = [];
  const modules = [];
  const layouts = [];
  const clears = [];
  let failLabel = hooks.failBufferLabel || null;
  let submitGate = hooks.submitGate || null;
  let scopeDepth = 0;
  let validationError = hooks.validationError || null;

  const device = {
    pushErrorScope(filter) {
      assert.equal(filter, 'validation');
      scopeDepth += 1;
    },
    async popErrorScope() {
      assert.ok(scopeDepth > 0);
      scopeDepth -= 1;
      return validationError;
    },
    createBindGroupLayout(desc) {
      layouts.push(desc);
      return { kind: 'bgl', desc };
    },
    createPipelineLayout(desc) {
      return { kind: 'pll', desc };
    },
    createShaderModule(desc) {
      modules.push(desc);
      return { kind: 'module', code: desc.code };
    },
    async createComputePipelineAsync(desc) {
      const pipeline = { kind: 'pipeline', entryPoint: desc.compute.entryPoint, desc };
      pipelines.push(pipeline);
      return pipeline;
    },
    createBuffer(desc) {
      if (desc.label === hooks.validationBufferLabel) validationError = new Error('buffer validation');
      if (failLabel && desc.label === failLabel) {
        throw new Error(`alloc fail:${failLabel}`);
      }
      const buffer = {
        label: desc.label,
        size: desc.size,
        usage: desc.usage,
        mappedAtCreation: !!desc.mappedAtCreation,
        destroyed: false,
        _map: null,
        getMappedRange() {
          if (!this.mappedAtCreation) throw new Error('not mapped');
          this._map = new ArrayBuffer(this.size);
          return this._map;
        },
        unmap() {
          this.mappedAtCreation = false;
        },
        destroy() {
          this.destroyed = true;
        },
      };
      buffers.push(buffer);
      return buffer;
    },
    createBindGroup(desc) {
      bindGroups.push(desc);
      return desc;
    },
    createCommandEncoder() {
      const encoder = {
        clearBuffer(buffer) { clears.push(buffer); },
        copyBufferToBuffer(src, srcOffset, dst, dstOffset, size) {
          copies.push({ src, srcOffset, dst, dstOffset, size });
        },
        beginComputePass(desc) {
          const pass = {
            label: desc?.label,
            pipeline: null,
            bindGroup: null,
            dispatch: null,
            setPipeline(p) { this.pipeline = p; },
            setBindGroup(index, group) {
              assert.equal(index, 0);
              this.bindGroup = group;
            },
            dispatchWorkgroups(x, y, z) { this.dispatch = [x, y, z]; },
            end() { passes.push(this); },
          };
          return pass;
        },
        finish() {
          return { kind: 'commands', copies: copies.slice(), passes: passes.slice() };
        },
      };
      return encoder;
    },
    queue: {
      writeBuffer(buffer, offset, data, dataOffset = 0, size) {
        writes.push({ buffer, offset, data, dataOffset, size });
      },
      submit(commands) {
        submits.push(commands);
        if (submitGate) return;
      },
      onSubmittedWorkDone() {
        if (submitGate) return submitGate.promise;
        return Promise.resolve();
      },
    },
  };

  return {
    device,
    buffers,
    writes,
    submits,
    copies,
    passes,
    bindGroups,
    pipelines,
    modules,
    layouts,
    clears,
    setFailLabel(label) { failLabel = label; },
    setValidationError(err) { validationError = err; },
    setSubmitGate(gate) { submitGate = gate; },
  };
}

test('contact reaction specializes only physical stages and publishes after root', async () => {
  const mock = makeMockDevice();
  const sources = Object.fromEntries(['contact', 'motion', 'density', 'frame', 'root'].map(name =>
    [name, readFileSync(new URL(`../shaders/compute/liquid-${name === 'contact' ? 'glass-contact' : name}.wgsl`, import.meta.url), 'utf8')]));
  const gpu = await createLiquidFluidGpu(mock.device, sources, {
    capacity: 4, bucketCount: 8, bufferUsage: USAGE, contactReaction: true,
  });
  gpu.upload(new Float32Array([0, .03, 0, 0]), new Float32Array(4), makeVesselState(), 1);
  assert.throws(() => gpu.step(makeValidParameters(), densityParams()), /stepFrame/);
  const original = makeValidParameters();
  const result = gpu.stepFrame([original, original], densityParams({ mass: .002 }));
  assert.equal(result.contactReaction.frameId, 1);
  assert.equal(result.contactReaction.includesPressure, false);
  assert.equal(result.contactReaction.stride, 32);
  assert.equal(mock.clears.length, 1);
  const names = entryNames(mock);
  assert.ok(names.indexOf('publishRoot') < names.indexOf('publishContactReaction'));
  const initial = mock.bindGroups.filter(x => x.label === 'liquid-fluid-motion-initial');
  assert.equal(initial.length, 2);
  for (const group of initial) {
    assert.equal(group.entries.length, 9);
    const uniform = group.entries[0].resource.buffer;
    assert.equal(new Float32Array(uniform._map)[30], Math.fround(.002));
  }
  for (const group of mock.bindGroups.filter(x => x.label === 'liquid-fluid-motion-static'))
    assert.equal(group.entries.length, 8, 'pseudo-time density corrections must not export impulses');
  const staticPredict = mock.passes.filter(x => x.label?.includes('static-predict'));
  assert.ok(staticPredict.every(x => !x.pipeline.desc.compute.module.code.includes('var<storage, read_write> contactReaction')));
  assert.equal(original.length, 28, 'caller packet must not acquire private mass word');
  assert.throws(() => gpu.stepFrame([original], densityParams({ mass: 1e-40 })), /normal positive/);
  const second = gpu.stepFrame([original], densityParams());
  assert.equal(second.contactReaction.frameId, 2);
  assert.equal(second.contactReaction.buffer, result.contactReaction.buffer, 'latest output is not an immutable snapshot');
  await gpu.dispose();
  assert.equal(result.contactReaction.buffer.destroyed, true);
});

test('contact impulse reduces before root and captures immutable48B in the same submission', async () => {
  const mock = makeMockDevice();
  const sources = Object.fromEntries(['contact', 'motion', 'density', 'frame', 'root'].map(name =>
    [name, readFileSync(new URL(`../shaders/compute/liquid-${name === 'contact' ? 'glass-contact' : name}.wgsl`, import.meta.url), 'utf8')]));
  sources.contactImpulse = '// mock reduction module';
  await assert.rejects(createLiquidFluidGpu(mock.device, sources, {
    capacity: 4, bucketCount: 8, contactImpulse: true,
  }), /requires contact reaction/);
  const gpu = await createLiquidFluidGpu(mock.device, sources, {
    capacity: 4, bucketCount: 8, bufferUsage: USAGE, contactReaction: true, contactImpulse: true,
  });
  const snapshots = createLiquidRigidFeedbackQueue(mock.device, { capacity: 2, bufferUsage: USAGE });
  const capture = { queue: snapshots, ownerGeneration: 7, bodyGeneration: 9, solverFrameGeneration: 5 };
  gpu.upload(new Float32Array([0, .03, 0, 0]), new Float32Array(4), makeVesselState(), 1);
  const before = mock.buffers.length;
  assert.throws(() => gpu.stepFrame([makeValidParameters()], densityParams(), {
    captureContactReaction: { ...capture, ownerGeneration: 0 },
  }), /ownerGeneration/);
  assert.equal(mock.buffers.length, before);
  const state = gpu.stepFrame([makeValidParameters()], densityParams(), { captureContactReaction: capture });
  const names = entryNames(mock);
  assert.ok(names.indexOf('sumContactImpulse') < names.indexOf('validateRootPublication'));
  assert.ok(names.indexOf('publishRoot') < names.indexOf('publishContactImpulse'));
  assert.equal(state.contactReaction.impulse.snapshot.frameId, 1);
  assert.equal(mock.copies.at(-1).src, state.contactReaction.impulse.buffer);
  assert.equal(mock.copies.at(-1).size, 48);
  assert.equal(mock.submits.length, 1);
  state.contactReaction.impulse.snapshot.cancel();
  const submit = mock.device.queue.submit;
  mock.device.queue.submit = () => { throw Error('contact submit failure'); };
  assert.throws(() => gpu.stepFrame([makeValidParameters()], densityParams(), {
    captureContactReaction: capture,
  }), /contact submit failure/);
  mock.device.queue.submit = submit;
  const retry = gpu.stepFrame([makeValidParameters()], densityParams(), { captureContactReaction: capture });
  assert.equal(retry.contactReaction.impulse.snapshot.frameId, 2);
  retry.contactReaction.impulse.snapshot.cancel();
  snapshots.dispose(); await gpu.dispose();
  assert.equal(state.contactReaction.impulse.buffer.destroyed, true);
});

test('density contact uses physical dt coefficient only for unpaused static CCD', async () => {
  const mock = makeMockDevice();
  const sources = Object.fromEntries(['contact', 'motion', 'density', 'frame', 'root'].map(name =>
    [name, readFileSync(new URL(`../shaders/compute/liquid-${name === 'contact' ? 'glass-contact' : name}.wgsl`, import.meta.url), 'utf8')]));
  await assert.rejects(createLiquidFluidGpu(mock.device, sources, { capacity:4, bucketCount:8,
    densityContactReaction:true }), /requires contact reaction/);
  const gpu = await createLiquidFluidGpu(mock.device, sources, { capacity:4, bucketCount:8,
    bufferUsage:USAGE, contactReaction:true, densityContactReaction:true });
  gpu.upload(new Float32Array([.025,.06,0,0]), new Float32Array(4), makeVesselState(), 1);
  const state = gpu.stepFrame([makeValidParameters({3:.01})], densityParams({mass:.001}));
  assert.equal(state.contactReaction.includesDensityConstraint,true);
  assert.equal(state.contactReaction.includesPressure,false);
  const uniform = mock.buffers.find(b=>b.label==='liquid-fluid-static-params');
  assert.equal(new Float32Array(uniform._map)[30],Math.fround(Math.fround(.001) / Math.fround(.01)));
  const active = mock.bindGroups.find(g=>g.label==='liquid-fluid-motion-static');
  assert.equal(active.entries.length,9);
  assert.equal(active.layout.desc.label,'liquid-contact-motion-bgl');
  const before = mock.buffers.length;
  assert.throws(()=>gpu.stepFrame([makeValidParameters({3:1e-30})],densityParams({mass:1e20})),/coefficient/);
  assert.equal(mock.buffers.length,before);
  assert.throws(()=>gpu._encodeSubstep(mock.device.createCommandEncoder(),
    makeValidParameters({3:1e-30}),densityParams({mass:1e20}),{
      inputPositions:gpu.positions,inputVelocities:gpu.velocities,inputVessel:gpu.vessel,
      outputPositions:gpu.positions,outputVelocities:gpu.velocities,outputVessel:gpu.vessel,
    }),/coefficient/);
  assert.equal(mock.buffers.length,before,'direct encode also validates before uniforms');
  const pausedPacket = makeValidParameters({3:0,10:0});
  pausedPacket.set(pausedPacket.slice(12,15),20);
  pausedPacket.set(pausedPacket.slice(16,20),24);
  gpu.stepFrame([pausedPacket],densityParams({mass:.001}));
  const paused = mock.bindGroups.filter(g=>g.label==='liquid-fluid-motion-static').at(-1);
  assert.equal(paused.entries.length,8);
  await gpu.dispose();
});

function gate() {
  let release;
  const promise = new Promise((resolve) => { release = resolve; });
  return { promise, release: () => release() };
}

function entryNames(mock) {
  return mock.passes.map((p) => p.pipeline.entryPoint);
}

test('production fluid fixtures fit owner upload/step ABI without queue reads', async () => {
  const mock = makeMockDevice();
  const gpu = await createLiquidFluidGpu(mock.device, SOURCES, {
    capacity: 16,
    bucketCount: 127,
    bufferUsage: USAGE,
  });
  for (const f of makeFluidFixtures().filter(f => !f.expectFailure)) {
    const parameters = new Float32Array(f.parameters);
    const vessel = new Float32Array(f.vesselState);
    gpu.upload(new Float32Array(f.positions), new Float32Array(f.velocities), vessel, f.limits[0]);
    const result = gpu.step(parameters, {
      ...f.density,
      maxWork: f.limits[1],
    });
    assert.equal(result.positions, gpu.positions);
    assert.equal(result.velocities, gpu.velocities);
    assert.equal(result.vessel, gpu.vessel);
    assert.equal(result.status, gpu.status);
    assert.equal('ok' in result, false);
    const motion = mock.buffers.filter((b) => b.label === 'liquid-fluid-motion-params').at(-1);
    const density = mock.buffers.filter((b) => b.label === 'liquid-fluid-density-params').at(-1);
    assert.deepEqual(Array.from(new Float32Array(motion._map, 0, 28)), f.parameters);
    assert.deepEqual(Array.from(new Uint32Array(motion._map, 112, 4)), f.limits);
    const densityWords = new Uint32Array(density._map);
    const densityFloats = new Float32Array(density._map);
    assert.equal(densityWords[0], f.limits[0]);
    assert.equal(densityWords[1], gpu.bucketCount);
    assert.equal(densityWords[2], f.density.maxVisits);
    assert.equal(densityFloats[4], f.density.h);
    assert.equal(densityFloats[5], f.density.mass);
    assert.equal(densityFloats[6], f.density.restDensity);
    assert.equal(densityFloats[7], f.density.epsilon);
  }
  assert.equal(mock.writes.every((w) => w.buffer.label !== 'liquid-fluid-status'), true);
  await gpu.dispose();
});

test('createLiquidFluidGpu builds three verbatim modules and exact RO layouts', async () => {
  const mock = makeMockDevice();
  const gpu = await createLiquidFluidGpu(mock.device, SOURCES, {
    capacity: 8,
    bucketCount: 16,
    bufferUsage: USAGE,
    shaderStageCompute: 4,
  });
  assert.equal(mock.modules.length, 3);
  assert.equal(mock.modules[0].code, `${CONTACT}\n${MOTION}`);
  assert.equal(mock.modules[1].code, DENSITY);
  assert.equal(mock.modules[2].code, `${CONTACT}\n${FRAME}`);
  assert.deepEqual(
    mock.pipelines.map((p) => p.entryPoint),
    [
      ...LiquidFluidGpuAbi.MOTION_ENTRIES,
      ...LiquidFluidGpuAbi.DENSITY_ENTRIES,
      ...LiquidFluidGpuAbi.FRAME_ENTRIES,
    ],
  );
  assert.ok(LiquidFluidGpuAbi.FRAME_ENTRIES.includes('prepareVesselFrame'));
  assert.ok(LiquidFluidGpuAbi.FRAME_ENTRIES.includes('commitVesselFrame'));

  assert.equal(mock.layouts.length, 3);
  assert.deepEqual(mock.layouts[0].entries.map((e) => e.buffer.type), [
    'uniform', 'read-only-storage', 'read-only-storage',
    'storage', 'storage', 'storage', 'storage', 'storage',
  ]);
  assert.deepEqual(mock.layouts[1].entries.map((e) => e.buffer.type), [
    'uniform', 'read-only-storage',
    'storage', 'storage', 'storage', 'storage', 'storage', 'storage',
  ]);
  assert.deepEqual(mock.layouts[2].entries.map((e) => e.buffer.type), [
    'uniform', 'read-only-storage', 'read-only-storage', 'read-only-storage',
    'storage', 'storage', 'storage', 'storage',
  ]);

  const byLabel = Object.fromEntries(mock.buffers.map((b) => [b.label, b]));
  assert.equal(byLabel['liquid-fluid-committed-positions'].size, 8 * 16);
  assert.equal(byLabel['liquid-fluid-committed-velocities'].size, 8 * 16);
  assert.equal(byLabel['liquid-fluid-frozen-positions'].size, 8 * 16);
  assert.equal(byLabel['liquid-fluid-frozen-velocities'].size, 8 * 16);
  assert.equal(byLabel['liquid-fluid-trial-positions'].size, 8 * 16);
  assert.equal(byLabel['liquid-fluid-trial-velocities'].size, 8 * 16);
  assert.equal(byLabel['liquid-fluid-new-trial-positions'].size, 8 * 16);
  assert.equal(byLabel['liquid-fluid-new-trial-velocities'].size, 8 * 16);
  assert.equal(byLabel['liquid-fluid-motion-cand-positions'].size, 8 * 16);
  assert.equal(byLabel['liquid-fluid-motion-cand-velocities'].size, 8 * 16);
  assert.equal(byLabel['liquid-fluid-heads'].size, 16 * 4);
  assert.equal(byLabel['liquid-fluid-next'].size, 8 * 4);
  assert.equal(byLabel['liquid-fluid-constraints'].size, 8 * 16);
  assert.equal(byLabel['liquid-fluid-density-corrected'].size, 8 * 16);
  assert.equal(byLabel['liquid-fluid-density-private'].size, 8 * 16);
  assert.equal(byLabel['liquid-fluid-status'].size, 528);
  assert.equal(byLabel['liquid-fluid-frozen-vessel'].size, 48);
  assert.equal(byLabel['liquid-fluid-candidate-vessel'].size, 48);
  assert.equal(byLabel['liquid-fluid-committed-vessel'].size, 48);
  await gpu.dispose();
});

test('upload validates all payloads before any queue write', async () => {
  const mock = makeMockDevice();
  const gpu = await createLiquidFluidGpu(mock.device, SOURCES, {
    capacity: 4,
    bucketCount: 8,
    bufferUsage: USAGE,
  });
  const positions = new Float32Array([1, 2, 3, 9, -1, 0.5, 0.25, 8]);
  const velocities = new Float32Array([0.1, -0.2, 0.3, 0, 0, 0, 0, 0]);
  const vessel = makeVesselState();
  const out = gpu.upload(positions, velocities, vessel, 2);
  assert.equal(out.count, 2);
  assert.equal(out.revision, 1);
  assert.equal(out.positions, gpu.positions);
  assert.equal(out.velocities, gpu.velocities);
  assert.equal(out.vessel, gpu.vessel);
  assert.equal(mock.writes.length, 3);
  assert.equal(mock.writes[0].buffer.label, 'liquid-fluid-committed-positions');
  assert.equal(mock.writes[1].buffer.label, 'liquid-fluid-committed-velocities');
  assert.equal(mock.writes[2].buffer.label, 'liquid-fluid-committed-vessel');
  assert.equal(mock.writes[2].size, 48);

  const writeCount = mock.writes.length;
  assert.throws(
    () => gpu.upload(new Float32Array([1, 2, 3, 1]), new Float32Array([0, NaN, 0, 0]), makeVesselState(), 1),
    /finite/,
  );
  assert.throws(
    () => gpu.upload(new Float32Array([1e5, 0, 0, 1]), new Float32Array(4), makeVesselState(), 1),
    /world-scale|local/,
  );
  assert.throws(
    () => gpu.upload(new Float32Array(4), new Float32Array(4), makeVesselState({ 4: 0, 5: 0, 6: 0, 7: 0 }), 1),
    /quaternion/,
  );
  assert.throws(
    () => gpu.upload(new Float32Array(4), new Float32Array(4), makeVesselState({ 8: -1, 9: -1 }), 1),
    /clock/,
  );
  assert.throws(
    () => gpu.upload(new Float32Array(4), new Float32Array(4), new Float32Array(11), 1),
    /length 12/,
  );
  assert.equal(mock.writes.length, writeCount);
  await gpu.dispose();
});

test('step freezes particles+vessel and dispatches exact prepare/commit vessel order', async () => {
  const mock = makeMockDevice();
  const gpu = await createLiquidFluidGpu(mock.device, SOURCES, {
    capacity: 8,
    bucketCount: 16,
    bufferUsage: USAGE,
  });
  gpu.upload(
    new Float32Array([0, 0, 0, 1, 0.2, 0, 0, 1, 0.4, 0, 0, 1]),
    new Float32Array(12),
    makeVesselState({ 8: 1, 9: 0.5 }),
    3,
  );
  mock.writes.length = 0;
  const result = gpu.step(makeValidParameters(), densityParams({ iterations: 2, maxWork: 64 }));
  assert.equal(result.count, 3);
  assert.equal('ok' in result, false);

  assert.equal(mock.copies[0].src.label, 'liquid-fluid-committed-positions');
  assert.equal(mock.copies[0].dst.label, 'liquid-fluid-frozen-positions');
  assert.equal(mock.copies[0].size, 48);
  assert.equal(mock.copies[1].src.label, 'liquid-fluid-committed-velocities');
  assert.equal(mock.copies[1].dst.label, 'liquid-fluid-frozen-velocities');
  assert.equal(mock.copies[2].src.label, 'liquid-fluid-committed-vessel');
  assert.equal(mock.copies[2].dst.label, 'liquid-fluid-frozen-vessel');
  assert.equal(mock.copies[2].size, 48);

  const names = entryNames(mock);
  assert.deepEqual(names.slice(0, 5), [
    'clearFrame', 'clearMotion', 'predictLiquid', 'commitMotion', 'foldMotion',
  ]);
  const firstDensity = names.indexOf('clearCells');
  assert.deepEqual(names.slice(firstDensity, firstDensity + 5), [...LiquidFluidGpuAbi.DENSITY_ENTRIES]);
  assert.equal(names[firstDensity + 5], 'foldDensity');
  assert.equal(names[firstDensity + 6], 'prepareCorrection');
  assert.deepEqual(names.slice(firstDensity + 7, firstDensity + 10), [...LiquidFluidGpuAbi.MOTION_ENTRIES]);
  assert.equal(names[firstDensity + 10], 'foldMotion');
  assert.equal(mock.copies.some((c) => (
    c.src.label === 'liquid-fluid-new-trial-positions'
    && c.dst.label === 'liquid-fluid-trial-positions'
    && c.size === 48
  )), true);

  assert.equal(names.at(-5), 'reconstructVelocity');
  assert.equal(names.at(-4), 'validateVesselCommit');
  assert.equal(names.at(-3), 'prepareVesselFrame');
  assert.equal(names.at(-2), 'commitFrame');
  assert.equal(names.at(-1), 'commitVesselFrame');
  assert.deepEqual(mock.passes.at(-3).dispatch, [1, 1, 1]);
  assert.deepEqual(mock.passes.at(-1).dispatch, [1, 1, 1]);
  assert.equal(names.filter((n) => n === 'clearCells').length, 2);
  assert.equal(mock.submits.length, 1);

  const prepareVessel = mock.bindGroups.find((g) => g.label === 'liquid-fluid-prepare-vessel');
  const commitVessel = mock.bindGroups.find((g) => g.label === 'liquid-fluid-commit-vessel');
  assert.equal(mock.passes.at(-4).bindGroup, commitVessel);
  assert.equal(prepareVessel.entries[1].resource.buffer.label, 'liquid-fluid-frozen-vessel');
  assert.equal(prepareVessel.entries[2].resource.buffer.label, 'liquid-fluid-frozen-vessel');
  assert.equal(prepareVessel.entries[6].resource.buffer.label, 'liquid-fluid-candidate-vessel');
  assert.equal(prepareVessel.entries[7].resource.buffer.label, 'liquid-fluid-committed-vessel');
  assert.equal(commitVessel.entries[1].resource.buffer.label, 'liquid-fluid-frozen-vessel');
  assert.equal(commitVessel.entries[2].resource.buffer.label, 'liquid-fluid-candidate-vessel');
  assert.equal(commitVessel.entries[6].resource.buffer.label, 'liquid-fluid-committed-vessel');
  assert.equal(commitVessel.entries[7].resource.buffer.label, 'liquid-fluid-committed-velocities');

  const prepareCorrection = mock.bindGroups.find((g) => g.label === 'liquid-fluid-bridge-prepare');
  assert.equal(prepareCorrection.entries[6].resource.buffer.label, 'liquid-fluid-density-private');

  const motionInitial = mock.bindGroups.find((g) => g.label === 'liquid-fluid-motion-initial');
  assert.equal(motionInitial.entries[5].resource.offset, 512);
  assert.equal(motionInitial.entries[5].resource.size, 16);
  const densityGroup = mock.bindGroups.find((g) => g.label === 'liquid-fluid-density');
  assert.equal(densityGroup.entries[6].resource.offset, 256);
  assert.equal(densityGroup.entries[6].resource.size, 16);
  const bridgeFrame = mock.bindGroups.find((g) => g.label === 'liquid-fluid-bridge-frame');
  assert.equal(bridgeFrame.entries[5].resource.size, 528);

  const staticParams = mock.buffers.find((b) => b.label === 'liquid-fluid-static-params');
  const staticFloats = new Float32Array(staticParams._map);
  assert.equal(staticFloats[0], 0);
  assert.equal(staticFloats[1], 0);
  assert.equal(staticFloats[2], 0);
  assert.equal(staticFloats[3], 1);
  assert.equal(staticFloats[10], 0);
  assert.deepEqual(Array.from(staticFloats.slice(12, 20)), Array.from(staticFloats.slice(20, 28)));
  await gpu.dispose();
});

test('count 0 skips particle copies, keeps min-16 bindings, vessel entries one group', async () => {
  const mock = makeMockDevice();
  const gpu = await createLiquidFluidGpu(mock.device, SOURCES, {
    capacity: 4,
    bucketCount: 8,
    bufferUsage: USAGE,
  });
  gpu.upload(new Float32Array(0), new Float32Array(0), makeVesselState(), 0);
  assert.equal(mock.writes.length, 1);
  assert.equal(mock.writes[0].buffer.label, 'liquid-fluid-committed-vessel');
  const result = gpu.step(makeValidParameters(), densityParams({ iterations: 1, maxWork: 1 }));
  assert.equal(result.count, 0);
  assert.equal(mock.copies.length, 1);
  assert.equal(mock.copies[0].src.label, 'liquid-fluid-committed-vessel');
  assert.deepEqual(mock.passes.find((p) => p.pipeline.entryPoint === 'clearFrame').dispatch, [1, 1, 1]);
  assert.deepEqual(mock.passes.find((p) => p.pipeline.entryPoint === 'predictLiquid').dispatch, [0, 1, 1]);
  assert.deepEqual(mock.passes.find((p) => p.pipeline.entryPoint === 'prepareVesselFrame').dispatch, [1, 1, 1]);
  assert.deepEqual(mock.passes.find((p) => p.pipeline.entryPoint === 'commitVesselFrame').dispatch, [1, 1, 1]);
  const motionInitial = mock.bindGroups.find((g) => g.label === 'liquid-fluid-motion-initial');
  for (const binding of [1, 2, 3, 4, 6, 7]) {
    assert.equal(motionInitial.entries[binding].resource.size, 16);
  }
  await gpu.dispose();
});

test('consecutive steps use distinct immutable motion/static/density uniforms', async () => {
  const mock = makeMockDevice();
  const gpu = await createLiquidFluidGpu(mock.device, SOURCES, {
    capacity: 4,
    bucketCount: 8,
    bufferUsage: USAGE,
  });
  gpu.upload(new Float32Array([0, 0, 0, 1]), new Float32Array(4), makeVesselState(), 1);
  gpu.step(makeValidParameters(), densityParams({ maxWork: 8 }));
  gpu.step(makeValidParameters({ 3: 0.02 }), densityParams({ maxWork: 16, h: 0.03 }));
  const motion = mock.buffers.filter((b) => b.label === 'liquid-fluid-motion-params');
  const staticU = mock.buffers.filter((b) => b.label === 'liquid-fluid-static-params');
  const density = mock.buffers.filter((b) => b.label === 'liquid-fluid-density-params');
  assert.equal(motion.length, 2);
  assert.equal(staticU.length, 2);
  assert.equal(density.length, 2);
  assert.notEqual(motion[0], motion[1]);
  assert.notEqual(staticU[0], staticU[1]);
  assert.notEqual(density[0], density[1]);
  await gpu.dispose();
});

test('dispose waits for in-flight work before destroying resources', async () => {
  const pending = gate();
  const mock = makeMockDevice({ submitGate: pending });
  const gpu = await createLiquidFluidGpu(mock.device, SOURCES, {
    capacity: 4,
    bucketCount: 8,
    bufferUsage: USAGE,
  });
  gpu.upload(new Float32Array([0, 0, 0, 1]), new Float32Array(4), makeVesselState(), 1);
  gpu.step(makeValidParameters(), densityParams({ maxWork: 4 }));
  const positions = gpu.positions;
  const velocities = gpu.velocities;
  const vessel = gpu.vessel;
  const status = gpu.status;
  const params = mock.buffers.find((b) => b.label === 'liquid-fluid-motion-params');
  const disposePromise = gpu.dispose();
  assert.equal(gpu.dispose(), disposePromise);
  await Promise.resolve();
  assert.equal(positions.destroyed, false);
  assert.equal(velocities.destroyed, false);
  assert.equal(vessel.destroyed, false);
  assert.equal(status.destroyed, false);
  assert.equal(params.destroyed, false);
  pending.release();
  await disposePromise;
  assert.equal(positions.destroyed, true);
  assert.equal(velocities.destroyed, true);
  assert.equal(vessel.destroyed, true);
  assert.equal(status.destroyed, true);
  assert.equal(params.destroyed, true);
  assert.throws(
    () => gpu.upload(new Float32Array([0, 0, 0, 1]), new Float32Array(4), makeVesselState(), 1),
    /dispose/,
  );
  assert.throws(() => gpu.step(makeValidParameters(), densityParams()), /dispose/);
  await gpu.dispose();
});

test('invalid creation/upload/step never queue-write or submit', async () => {
  const mock = makeMockDevice();
  await assert.rejects(
    () => createLiquidFluidGpu(mock.device, SOURCES, { capacity: 0, bucketCount: 4, bufferUsage: USAGE }),
    /capacity/,
  );
  assert.equal(mock.buffers.length, 0);

  const gpu = await createLiquidFluidGpu(mock.device, SOURCES, {
    capacity: 4,
    bucketCount: 8,
    bufferUsage: USAGE,
  });
  const writesBefore = mock.writes.length;
  assert.throws(() => gpu.step(makeValidParameters({ 3: -0.1 }), densityParams()), /dt/);
  assert.throws(() => gpu.step(makeValidParameters({ 10: Math.PI }), densityParams()), /angularPath/);
  assert.throws(() => gpu.step(makeValidParameters(), densityParams({ iterations: 0 })), /iterations/);
  assert.throws(() => gpu.step(makeValidParameters(), densityParams({ iterations: 5 })), /iterations/);
  assert.throws(() => gpu.step(makeValidParameters(), densityParams({ h: 0 })), /h/);
  assert.throws(() => gpu.step(makeValidParameters(), densityParams({ mass: -1 })), /mass/);
  assert.throws(() => gpu.step(makeValidParameters(), densityParams({ maxWork: 0 })), /maxWork/);
  assert.throws(() => gpu.step(makeValidParameters({ 3: 0, 20: 1 }), densityParams()), /paused/);
  assert.equal(mock.submits.length, 0);
  assert.equal(mock.writes.length, writesBefore);
  await gpu.dispose();
});

test('buffer validation remains scoped through allocation and cleans all resources', async () => {
  const mock = makeMockDevice({ validationBufferLabel: 'liquid-fluid-status' });
  await assert.rejects(
    () => createLiquidFluidGpu(mock.device, SOURCES, {
      capacity: 4,
      bucketCount: 8,
      bufferUsage: USAGE,
    }),
    /buffer validation/,
  );
  assert.ok(mock.buffers.length > 0);
  assert.ok(mock.buffers.every((b) => b.destroyed));
});

test('rejected queue completion retains uniforms until a later confirmed fence', async () => {
  let reject;
  const pending = { promise: new Promise((_, fail) => { reject = fail; }) };
  const mock = makeMockDevice({ submitGate: pending });
  const gpu = await createLiquidFluidGpu(mock.device, SOURCES, {
    capacity: 4,
    bucketCount: 8,
    bufferUsage: USAGE,
  });
  gpu.upload(new Float32Array([0, 0, 0, 1]), new Float32Array(4), makeVesselState(), 1);
  gpu.step(makeValidParameters(), densityParams({ maxWork: 4 }));
  const uniforms = mock.buffers.filter((b) => b.label.includes('-params'));
  assert.ok(uniforms.every((b) => !b.destroyed));
  reject(new Error('fence query rejected'));
  await Promise.resolve();
  await Promise.resolve();
  assert.ok(uniforms.every((b) => !b.destroyed));
  await assert.rejects(gpu.dispose(), /fence query rejected/);
  assert.ok(mock.buffers.every((b) => !b.destroyed));
  mock.setSubmitGate(null);
  await gpu.dispose();
  assert.ok(mock.buffers.every((b) => b.destroyed));
});

test('allocation failure destroys partial persistent buffers', async () => {
  const mock = makeMockDevice({ failBufferLabel: 'liquid-fluid-candidate-vessel' });
  await assert.rejects(
    () => createLiquidFluidGpu(mock.device, SOURCES, {
      capacity: 4,
      bucketCount: 8,
      bufferUsage: USAGE,
    }),
    /alloc fail/,
  );
  const persistent = mock.buffers.filter((b) => b.label.startsWith('liquid-fluid-')
    && !b.label.endsWith('-params'));
  assert.ok(persistent.length > 0);
  assert.ok(persistent.every((b) => b.destroyed));
  assert.equal(mock.submits.length, 0);
});

test('module import does not require GPU globals', async () => {
  assert.equal(globalThis.GPUShaderStage, undefined);
  assert.equal(globalThis.GPUBufferUsage, undefined);
  assert.deepEqual(LiquidFluidGpuAbi.MOTION_ENTRIES, [
    'clearMotion', 'predictLiquid', 'commitMotion',
  ]);
  assert.deepEqual(LiquidFluidGpuAbi.FRAME_ENTRIES.slice(-3), [
    'prepareVesselFrame', 'commitVesselFrame', 'validateVesselCommit',
  ]);
  assert.equal(LiquidFluidGpuAbi.STATUS_BYTES, 528);
  assert.equal(LiquidFluidGpuAbi.STATUS_MOTION_OFFSET, 512);
  assert.equal(LiquidFluidGpuAbi.STATUS_DENSITY_OFFSET, 256);
  assert.equal(LiquidFluidGpuAbi.VESSEL_BYTES, 48);
});

test('step public handles and scheduling stay unchanged after encode extraction', async () => {
  const mock = makeMockDevice();
  const gpu = await createLiquidFluidGpu(mock.device, SOURCES, {
    capacity: 4,
    bucketCount: 8,
    bufferUsage: USAGE,
  });
  gpu.upload(new Float32Array([0, 0, 0, 1]), new Float32Array(4), makeVesselState(), 1);
  const before = gpu.revision;
  const result = gpu.step(makeValidParameters(), densityParams({ maxWork: 4 }));
  assert.equal(result.positions, gpu.positions);
  assert.equal(result.velocities, gpu.velocities);
  assert.equal(result.vessel, gpu.vessel);
  assert.equal(result.status, gpu.status);
  assert.equal(result.revision, before + 1);
  assert.equal(mock.submits.length, 1);
  assert.equal(mock.copies[0].src, gpu.positions);
  assert.equal(mock.copies[0].dst.label, 'liquid-fluid-frozen-positions');
  const bridgeFrame = mock.bindGroups.find((g) => g.label === 'liquid-fluid-bridge-frame');
  assert.equal(bridgeFrame.entries[6].resource.buffer, gpu.positions);
  assert.equal(bridgeFrame.entries[7].resource.buffer, gpu.velocities);
  const commitVessel = mock.bindGroups.find((g) => g.label === 'liquid-fluid-commit-vessel');
  assert.equal(commitVessel.entries[6].resource.buffer, gpu.vessel);
  assert.equal(entryNames(mock).at(-1), 'commitVesselFrame');
  await gpu.dispose();
});

test('direct _encodeSubstep uses private endpoints and does not submit or revise', async () => {
  const mock = makeMockDevice();
  const gpu = await createLiquidFluidGpu(mock.device, SOURCES, {
    capacity: 4,
    bucketCount: 8,
    bufferUsage: USAGE,
  });
  gpu.upload(new Float32Array([0, 0, 0, 1]), new Float32Array(4), makeVesselState(), 1);
  const privateIn = {
    positions: mock.device.createBuffer({
      label: 'private-input-positions', size: 64, usage: USAGE.STORAGE | USAGE.COPY_SRC,
    }),
    velocities: mock.device.createBuffer({
      label: 'private-input-velocities', size: 64, usage: USAGE.STORAGE | USAGE.COPY_SRC,
    }),
    vessel: mock.device.createBuffer({
      label: 'private-input-vessel', size: 48, usage: USAGE.STORAGE | USAGE.COPY_SRC,
    }),
  };
  const privateOut = {
    positions: mock.device.createBuffer({
      label: 'private-output-positions', size: 64, usage: USAGE.STORAGE,
    }),
    velocities: mock.device.createBuffer({
      label: 'private-output-velocities', size: 64, usage: USAGE.STORAGE,
    }),
    vessel: mock.device.createBuffer({
      label: 'private-output-vessel', size: 48, usage: USAGE.STORAGE,
    }),
  };
  const revisionBefore = gpu.revision;
  const submitsBefore = mock.submits.length;
  const encoder = mock.device.createCommandEncoder();
  const uniforms = gpu._encodeSubstep(
    encoder,
    makeValidParameters(),
    densityParams({ maxWork: 4 }),
    {
      inputPositions: privateIn.positions,
      inputVelocities: privateIn.velocities,
      inputVessel: privateIn.vessel,
      outputPositions: privateOut.positions,
      outputVelocities: privateOut.velocities,
      outputVessel: privateOut.vessel,
    },
  );
  assert.equal(uniforms.length, 3);
  assert.equal(mock.submits.length, submitsBefore);
  assert.equal(gpu.revision, revisionBefore);
  assert.equal(mock.copies[0].src, privateIn.positions);
  assert.equal(mock.copies[0].dst.label, 'liquid-fluid-frozen-positions');
  assert.equal(mock.copies[1].src, privateIn.velocities);
  assert.equal(mock.copies[2].src, privateIn.vessel);
  const bridgeFrame = mock.bindGroups.find((g) => g.label === 'liquid-fluid-bridge-frame');
  assert.equal(bridgeFrame.entries[6].resource.buffer, privateOut.positions);
  assert.equal(bridgeFrame.entries[7].resource.buffer, privateOut.velocities);
  assert.notEqual(bridgeFrame.entries[6].resource.buffer, gpu.positions);
  const commitVessel = mock.bindGroups.find((g) => g.label === 'liquid-fluid-commit-vessel');
  assert.equal(commitVessel.entries[6].resource.buffer, privateOut.vessel);
  assert.notEqual(commitVessel.entries[6].resource.buffer, gpu.vessel);
  assert.equal(entryNames(mock).at(-4), 'validateVesselCommit');
  assert.equal(entryNames(mock).at(-1), 'commitVesselFrame');
  for (const buffer of uniforms) buffer.destroy();
  await gpu.dispose();
});

test('malformed _encodeSubstep inputs allocate no uniforms and copy nothing', async () => {
  const mock = makeMockDevice();
  const gpu = await createLiquidFluidGpu(mock.device, SOURCES, {
    capacity: 4,
    bucketCount: 8,
    bufferUsage: USAGE,
  });
  gpu.upload(new Float32Array([0, 0, 0, 1]), new Float32Array(4), makeVesselState(), 1);
  const buffersBefore = mock.buffers.length;
  const copiesBefore = mock.copies.length;
  const encoder = mock.device.createCommandEncoder();
  const endpoints = {
    inputPositions: gpu.positions,
    inputVelocities: gpu.velocities,
    inputVessel: gpu.vessel,
    outputPositions: gpu.positions,
    outputVelocities: gpu.velocities,
    outputVessel: gpu.vessel,
  };
  assert.throws(
    () => gpu._encodeSubstep(encoder, makeValidParameters({ 3: -0.1 }), densityParams(), endpoints),
    /dt/,
  );
  assert.throws(
    () => gpu._encodeSubstep(encoder, makeValidParameters(), densityParams({ iterations: 0 }), endpoints),
    /iterations/,
  );
  assert.throws(
    () => gpu._encodeSubstep(encoder, makeValidParameters(), densityParams(), {
      ...endpoints,
      outputVessel: null,
    }),
    /outputVessel/,
  );
  assert.equal(mock.buffers.length, buffersBefore);
  assert.equal(mock.copies.length, copiesBefore);
  assert.equal(mock.submits.length, 0);
  await gpu.dispose();
});

test('encode failure cleans caller-owned uniform batch without submit', async () => {
  const mock = makeMockDevice();
  const gpu = await createLiquidFluidGpu(mock.device, SOURCES, {
    capacity: 4,
    bucketCount: 8,
    bufferUsage: USAGE,
  });
  gpu.upload(new Float32Array([0, 0, 0, 1]), new Float32Array(4), makeVesselState(), 1);
  const encoder = mock.device.createCommandEncoder();
  const originalCreateBindGroup = mock.device.createBindGroup.bind(mock.device);
  mock.device.createBindGroup = (desc) => {
    if (desc.label === 'liquid-fluid-bridge-frame') {
      throw new Error('bind-group fail');
    }
    return originalCreateBindGroup(desc);
  };
  const paramsBefore = mock.buffers.filter((b) => b.label.endsWith('-params')).length;
  assert.throws(
    () => gpu._encodeSubstep(
      encoder,
      makeValidParameters(),
      densityParams({ maxWork: 4 }),
      {
        inputPositions: gpu.positions,
        inputVelocities: gpu.velocities,
        inputVessel: gpu.vessel,
        outputPositions: gpu.positions,
        outputVelocities: gpu.velocities,
        outputVessel: gpu.vessel,
      },
    ),
    /bind-group fail/,
  );
  const params = mock.buffers.filter((b) => b.label.endsWith('-params'));
  assert.ok(params.length > paramsBefore);
  assert.ok(params.slice(paramsBefore).every((b) => b.destroyed));
  assert.equal(mock.submits.length, 0);
  await gpu.dispose();
});
