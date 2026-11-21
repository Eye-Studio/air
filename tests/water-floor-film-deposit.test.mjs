import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  createLiquidFluidGpu,
  LiquidFluidGpuAbi,
  FLOOR_CONTACT_EVIDENCE_ENABLE,
  FLOOR_CONTACT_EVIDENCE_CLEAR,
  FLOOR_FILM_DEPOSIT_ENABLE,
  FLOOR_FILM_DEPOSIT_CLEAR,
  FLOOR_FILM_DEPOSIT_GAMEPLAY_RETENTION,
  FLOOR_FILM_DEPOSIT_REQUEST_GATE,
  FLOOR_FILM_DEPOSIT_MIN_VOLUME_M3,
  FLOOR_FILM_DEPOSIT_MAX_VOLUME_M3,
  FLOOR_FILM_DEPOSIT_STATUS_COUNT,
  FLOOR_FILM_DEPOSIT_STATUS_CAPACITY,
  FLOOR_FILM_DEPOSIT_STATUS_RESERVED,
  FLOOR_FILM_SETTLE_SPEED_THRESHOLD_MPS,
  FLOOR_FILM_GAMEPLAY_RETENTION_KIND,
  FLOOR_FILM_SAME_STEP_RECEIPT_KIND,
  FLOOR_FILM_BATCH_HANDLE_KIND,
  FLOOR_FILM_STEP_STATUS_FAIL,
  FLOOR_FILM_STEP_STATUS_DENSITY_FAIL,
  FLOOR_FILM_STEP_STATUS_MOTION_FAIL,
  floorFilmAcceptedVolumeM3,
  classifyFloorFilmGameplayRetention,
  produceFloorFilmGameplayRetention,
  stripFloorContactEvidence,
  assembleFloorContactEvidence,
  stripFloorFilmDepositInactive,
  assembleFloorFilmDepositMotion,
  assembleFloorFilmDepositDensity,
} from '../rhi/liquid-fluid-gpu.mjs';

const contactSrc = readFileSync(new URL('../shaders/compute/liquid-glass-contact.wgsl', import.meta.url), 'utf8');
const motionSrc = readFileSync(new URL('../shaders/compute/liquid-motion.wgsl', import.meta.url), 'utf8');
const densitySrc = readFileSync(new URL('../shaders/compute/liquid-density.wgsl', import.meta.url), 'utf8');
const depositSrc = readFileSync(new URL('../shaders/compute/liquid-floor-film-deposit.wgsl', import.meta.url), 'utf8');
const frameSrc = readFileSync(new URL('../shaders/compute/liquid-frame.wgsl', import.meta.url), 'utf8');

const USAGE = {
  MAP_READ: 1,
  MAP_WRITE: 2,
  COPY_SRC: 4,
  COPY_DST: 8,
  UNIFORM: 64,
  STORAGE: 128,
};

const VOLUME = Math.fround(8e-9);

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

function publicEndpoints(gpu) {
  return {
    inputPositions: gpu.positions,
    inputVelocities: gpu.velocities,
    inputVessel: gpu.vessel,
    outputPositions: gpu.positions,
    outputVelocities: gpu.velocities,
    outputVessel: gpu.vessel,
  };
}

function uploadParticles(gpu, count = 4) {
  const positions = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    positions[i * 4] = i * 0.05;
    positions[i * 4 + 1] = 0.1;
    positions[i * 4 + 3] = 1;
  }
  const velocities = new Float32Array(count * 4);
  const vessel = new Float32Array([0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0]);
  return gpu.upload(positions, velocities, vessel, count);
}

/**
 * Mock WebGPU device: records buffer/module/pipeline/encode traffic only.
 * Does NOT execute compute shaders, so persistence/full/saturating behavior is
 * asserted via host contract + WGSL source invariants (not live GPU).
 * `timeline` records finish/submit order for owned-batch queue verification.
 */
function makeMockDevice({ submitImpl } = {}) {
  const buffers = [];
  const layouts = [];
  const modules = [];
  const pipelines = [];
  const bindGroups = [];
  const writes = [];
  const encoders = [];
  const timeline = [];
  const device = {
    queue: {
      onSubmittedWorkDone: async () => undefined,
      submit(commands) {
        timeline.push({ type: 'queue.submit', commands });
        if (typeof submitImpl === 'function') submitImpl(commands);
      },
      writeBuffer(buffer, offset, data, byteOffset = 0, size) {
        writes.push({ buffer, offset, byteOffset, size: size ?? data.byteLength, data });
      },
    },
    createBuffer(desc) {
      const bytes = new ArrayBuffer(desc.size || 16);
      const b = {
        ...desc,
        destroyed: false,
        _bytes: bytes,
        getMappedRange() { return bytes; },
        unmap() {},
        destroy() { this.destroyed = true; },
      };
      buffers.push(b);
      return b;
    },
    createBindGroupLayout(desc) { layouts.push(desc); return desc; },
    createPipelineLayout(desc) { return desc; },
    createShaderModule(desc) { modules.push(desc); return desc; },
    createComputePipeline(desc) {
      const p = { ...desc, entryPoint: desc.compute.entryPoint };
      pipelines.push(p);
      return p;
    },
    createComputePipelineAsync(desc) { return Promise.resolve(device.createComputePipeline(desc)); },
    createBindGroup(desc) { bindGroups.push(desc); return desc; },
    createCommandEncoder(desc) {
      const passes = [];
      let finished = false;
      const encoder = {
        label: desc?.label,
        beginComputePass() {
          const pass = {
            setPipeline() {},
            setBindGroup() {},
            dispatchWorkgroups() {},
            end() {},
          };
          passes.push(pass);
          return pass;
        },
        copyBufferToBuffer() {},
        finish() {
          if (finished) throw new Error('command encoder already finished');
          finished = true;
          const command = { passes, label: desc?.label, encoder };
          timeline.push({ type: 'encoder.finish', label: desc?.label, command });
          return command;
        },
      };
      encoders.push(encoder);
      return encoder;
    },
  };
  return { device, buffers, layouts, modules, pipelines, bindGroups, writes, encoders, timeline };
}

function assertOpaqueBatchHandle(batch) {
  assert.ok(batch && typeof batch === 'object');
  assert.equal(batch.kind, FLOOR_FILM_BATCH_HANDLE_KIND);
  assert.equal(Object.hasOwn(batch, 'encoder'), false);
  assert.equal(Object.hasOwn(batch, 'commandBuffer'), false);
  assert.equal(Object.hasOwn(batch, 'command'), false);
  assert.equal(batch.encoder, undefined);
  assert.equal(batch.commandBuffer, undefined);
}

async function createDepositGpu(mock, {
  capacity = 4,
  bucketCount = 8,
  depositCapacity = 2,
  particleVolumeM3 = VOLUME,
} = {}) {
  return createLiquidFluidGpu(mock.device, {
    contact: contactSrc,
    motion: motionSrc,
    density: densitySrc,
    frame: frameSrc,
    deposit: depositSrc,
  }, {
    capacity,
    bucketCount,
    bufferUsage: USAGE,
    floorContactEvidence: true,
    floorFilmDeposit: true,
    particleVolumeM3,
    depositCapacity,
  });
}

test('canonical motion/density keep deposit markers stripped; assemble injects inactive skips', () => {
  assert.match(motionSrc, /\/\*FLOOR_FILM_DEPOSIT_PREDICT_SKIP\*\//);
  assert.match(densitySrc, /\/\*FLOOR_FILM_DEPOSIT_BUILD_SKIP\*\//);
  assert.doesNotMatch(stripFloorFilmDepositInactive(motionSrc), /Retired deposit slots/);
  const motionAssembled = assembleFloorFilmDepositMotion(assembleFloorContactEvidence(motionSrc));
  assert.match(motionAssembled, /motionPositions\[i\]\.w == 0\.0/);
  const densityAssembled = assembleFloorFilmDepositDensity(densitySrc);
  assert.match(densityAssembled, /positions\[i\]\.w == 0\.0/);
  assert.match(densityAssembled, /next\[i\] = SENTINEL/);
  assert.equal(FLOOR_FILM_DEPOSIT_ENABLE, 1);
  assert.equal(FLOOR_FILM_DEPOSIT_CLEAR, 2);
  assert.equal(LiquidFluidGpuAbi.BINDINGS.deposit.slotInactive, 4);
  assert.equal(LiquidFluidGpuAbi.BINDINGS.deposit.staging, 5);
});

test('deposit WGSL: saturating reserve, real status lanes, epoch clear only', () => {
  assert.match(depositSrc, /authored particle volume/);
  assert.match(depositSrc, /deposit_try_reserve/);
  assert.match(depositSrc, /atomicCompareExchangeWeak/);
  assert.match(depositSrc, /Failed capacity: leave particle live; accepted count unchanged/);
  assert.doesNotMatch(depositSrc, /atomicAdd\(&depositStatus\[DEPOSIT_STATUS_VOLUME/);
  assert.doesNotMatch(depositSrc, /bitcast<u32>\(volume\)/);
  assert.match(depositSrc, /Authoritative sum is acceptedCount \* volume/);
  assert.match(depositSrc, /deposit_epoch_clear/);
  assert.match(depositSrc, /Failed preflight/);
  assert.match(depositSrc, /depositStaging\[slot\]/);
  assert.match(depositSrc, /depositSlotInactive\[i\] = 1u/);
  assert.match(depositSrc, /arrayLength\(&depositStepStatus\) < 132u/);
  assert.match(depositSrc, /atomicLoad\(&depositStepStatus\[64\]\)/);
  assert.match(depositSrc, /atomicLoad\(&depositStepStatus\[128\]\)/);
  assert.equal(FLOOR_FILM_DEPOSIT_STATUS_COUNT, 1);
  assert.equal(FLOOR_FILM_DEPOSIT_STATUS_CAPACITY, 2);
  assert.equal(FLOOR_FILM_DEPOSIT_STATUS_RESERVED, 3);
  assert.equal(FLOOR_FILM_STEP_STATUS_FAIL, 0);
  assert.equal(FLOOR_FILM_STEP_STATUS_DENSITY_FAIL, 64);
  assert.equal(FLOOR_FILM_STEP_STATUS_MOTION_FAIL, 128);
  assert.equal(LiquidFluidGpuAbi.STATUS_BYTES, 528);
  assert.equal(LiquidFluidGpuAbi.STATUS_DENSITY_OFFSET, 256);
  assert.equal(LiquidFluidGpuAbi.STATUS_MOTION_OFFSET, 512);
  assert.ok(FLOOR_FILM_DEPOSIT_MIN_VOLUME_M3 < FLOOR_FILM_DEPOSIT_MAX_VOLUME_M3);
  assert.equal(floorFilmAcceptedVolumeM3(3, VOLUME), 3 * VOLUME);
});

test('default owner unchanged; deposit requires evidence + authored volume + deposit WGSL', async () => {
  const sources = { contact: contactSrc, motion: motionSrc, density: densitySrc, frame: frameSrc };
  const def = makeMockDevice();
  const defaultGpu = await createLiquidFluidGpu(def.device, sources, {
    capacity: 4, bucketCount: 8, bufferUsage: USAGE,
  });
  assert.equal(defaultGpu.floorFilmDeposit, false);
  assert.equal(defaultGpu.slotInactive, null);
  assert.equal(defaultGpu.particleVolumeM3, null);
  assert.equal(defaultGpu.particleSlotLifecycle, null);
  await defaultGpu.dispose();

  const evidenceOnly = makeMockDevice();
  const evidenceGpu = await createLiquidFluidGpu(evidenceOnly.device, sources, {
    capacity: 4, bucketCount: 8, bufferUsage: USAGE, floorContactEvidence: true,
  });
  assert.equal(evidenceGpu.floorFilmDeposit, false);
  assert.equal(evidenceGpu.particleSlotLifecycle.authoritativeVolumeApi, null);
  assert.equal(evidenceGpu.particleSlotLifecycle.removalApi, null);
  await evidenceGpu.dispose();

  await assert.rejects(
    () => createLiquidFluidGpu(makeMockDevice().device, sources, {
      capacity: 4, bucketCount: 8, bufferUsage: USAGE, floorFilmDeposit: true,
    }),
    /floorFilmDeposit requires floorContactEvidence/,
  );

  await assert.rejects(
    () => createLiquidFluidGpu(makeMockDevice().device, {
      ...sources, deposit: depositSrc,
    }, {
      capacity: 4, bucketCount: 8, bufferUsage: USAGE,
      floorContactEvidence: true, floorFilmDeposit: true,
    }),
    /particleVolumeM3/,
  );

  await assert.rejects(
    () => createLiquidFluidGpu(makeMockDevice().device, {
      ...sources, deposit: depositSrc,
    }, {
      capacity: 4, bucketCount: 8, bufferUsage: USAGE,
      floorContactEvidence: true, floorFilmDeposit: true,
      particleVolumeM3: 1, // above max
    }),
    /particleVolumeM3/,
  );
});

test('opt-in deposit allocates staging/inactive and exposes volume+removal APIs', async () => {
  const mock = makeMockDevice();
  const gpu = await createDepositGpu(mock, { depositCapacity: 2 });

  assert.equal(gpu.floorFilmDeposit, true);
  assert.equal(gpu.particleVolumeM3, VOLUME);
  assert.ok(gpu.slotInactive);
  assert.ok(gpu.depositStaging);
  assert.equal(gpu.depositStaging.size, 2 * 16);
  assert.ok(gpu.depositStatus);
  assert.ok(gpu.depositRequestBits);
  assert.ok(mock.modules.some((m) => m.label === 'liquid-floor-film-deposit-module'));
  assert.ok(mock.modules.some((m) => m.label === 'liquid-fluid-density-floor-deposit-module'));
  assert.match(
    mock.modules.find((m) => m.label === 'liquid-fluid-motion-floor-deposit-module').code,
    /motionPositions\[i\]\.w == 0\.0/,
  );

  const life = gpu.particleSlotLifecycle;
  assert.equal(life.floorFilmDeposit, true);
  assert.equal(life.authoritativeVolumeApi.kind, 'authored-particle-volume-m3');
  assert.equal(life.authoritativeVolumeApi.volumeM3, VOLUME);
  assert.equal(life.authoritativeVolumeApi.epochVolume, 'acceptedCount * particleVolumeM3');
  assert.equal(life.removalApi.kind, 'gpu-slot-inactive-after-accepted-deposit');
  assert.equal(life.removalApi.inactivePositionW, 0);
  assert.equal(life.removalApi.persistentAppend, 'upload-epoch');
  assert.match(life.rendererIntegration.outstanding, /renderer|surface/i);

  uploadParticles(gpu, 4);
  const encoded = gpu.encodeFloorFilmDeposit({
    parameters: makeValidParameters(),
    density: densityParams({ maxWork: 4 }),
    endpoints: publicEndpoints(gpu),
    requestBits: new Uint32Array([1, 0, 1, 0]),
  });
  assert.equal(encoded.depositCapacity, 2);
  assert.equal(encoded.particleVolumeM3, VOLUME);
  assert.equal(encoded.flags, FLOOR_FILM_DEPOSIT_ENABLE | FLOOR_FILM_DEPOSIT_REQUEST_GATE);
  assert.equal(encoded.persistentAppend, true);
  assert.equal(encoded.stepStatusBindingBytes, 528);
  assert.ok(encoded.stepReceipt);
  assert.equal(encoded.stepReceipt.kind, FLOOR_FILM_SAME_STEP_RECEIPT_KIND);
  assertOpaqueBatchHandle(encoded.batch);
  assert.ok(encoded.uniforms.length >= 2);
  assert.equal(encoded.requestInput, encoded.uniforms[encoded.uniforms.length - 1]);
  assert.notEqual(encoded.requestInput, gpu.depositRequestBits);
  assert.ok(mock.bindGroups.some((g) => g.label === 'liquid-floor-film-deposit'));
  assert.equal(mock.layouts.find((l) => l.label === 'liquid-floor-film-deposit-bgl').entries.length, 9);
  const depositGroup = mock.bindGroups.find((g) => g.label === 'liquid-floor-film-deposit');
  assert.equal(depositGroup.entries[7].resource.buffer, gpu.status);
  assert.equal(depositGroup.entries[7].resource.size, 528);
  assert.equal(depositGroup.entries[8].resource.buffer, gpu.velocities);
  assert.ok(mock.encoders.some((e) => e.label === 'liquid-floor-film-owned-batch'));
  assert.match(depositSrc, /DEPOSIT_FLAG_GAMEPLAY_RETENTION/);
  assert.match(depositSrc, /depositVelocities/);
  assert.match(depositSrc, /settle/);

  assert.notEqual(life.authoritativeVolumeApi.kind, 'visual-radius');

  for (const u of encoded.uniforms) u.destroy();
  gpu.discardFloorFilmBatch(encoded.batch);
  await gpu.dispose();
  assert.ok(mock.buffers.every((b) => b.destroyed));
});

test('multi-step persistence: encode never sets CLEAR; mid-epoch clear rejected', async () => {
  const mock = makeMockDevice();
  const gpu = await createDepositGpu(mock, { capacity: 4, depositCapacity: 3 });
  uploadParticles(gpu, 4);

  const e1 = gpu.encodeFloorFilmDeposit({
    parameters: makeValidParameters(),
    density: densityParams({ maxWork: 4 }),
    endpoints: publicEndpoints(gpu),
    requestBits: new Uint32Array([1, 0, 0, 0]),
  });
  gpu.submitFloorFilmBatch(e1.batch);
  const e2 = gpu.encodeFloorFilmDeposit({
    parameters: makeValidParameters(),
    density: densityParams({ maxWork: 4 }),
    endpoints: publicEndpoints(gpu),
    requestBits: new Uint32Array([0, 1, 0, 0]),
  });
  assert.equal(e1.flags, FLOOR_FILM_DEPOSIT_ENABLE | FLOOR_FILM_DEPOSIT_REQUEST_GATE);
  assert.equal(e2.flags, FLOOR_FILM_DEPOSIT_ENABLE | FLOOR_FILM_DEPOSIT_REQUEST_GATE);
  assert.equal(e1.flags & FLOOR_FILM_DEPOSIT_CLEAR, 0);
  assert.equal(e2.flags & FLOOR_FILM_DEPOSIT_CLEAR, 0);
  assert.equal(e1.persistentAppend, true);
  assert.equal(e2.acceptedVolumeNote, 'acceptedCount * particleVolumeM3');
  assert.notEqual(e1.stepReceipt.stepSeq, e2.stepReceipt.stepSeq);
  assert.notEqual(e1.batch, e2.batch);

  assert.throws(
    () => gpu.encodeFloorFilmDeposit({
      clearCounters: true,
      parameters: makeValidParameters(),
      density: densityParams({ maxWork: 4 }),
      endpoints: publicEndpoints(gpu),
      requestBits: new Uint32Array([0, 0, 1, 0]),
    }),
    /mid-epoch clearCounters forbidden/,
  );

  for (const u of [...e1.uniforms, ...e2.uniforms]) u.destroy();
  gpu.discardFloorFilmBatch(e2.batch);
  await gpu.dispose();
});

test('encoder-owned request input: two payloads distinct; absent after nonzero is zeros; no shared writeBuffer', async () => {
  const mock = makeMockDevice();
  const gpu = await createDepositGpu(mock, { capacity: 4, depositCapacity: 3 });
  uploadParticles(gpu, 4);
  const writesAfterUpload = mock.writes.length;

  const a = gpu.encodeFloorFilmDeposit({
    parameters: makeValidParameters(),
    density: densityParams({ maxWork: 4 }),
    endpoints: publicEndpoints(gpu),
    requestBits: new Uint32Array([1, 0, 1, 0]),
  });
  const b = gpu.encodeFloorFilmDeposit({
    parameters: makeValidParameters(),
    density: densityParams({ maxWork: 4 }),
    endpoints: publicEndpoints(gpu),
    requestBits: new Uint32Array([0, 1, 0, 1]),
  });
  const c = gpu.encodeFloorFilmDeposit({
    parameters: makeValidParameters(),
    density: densityParams({ maxWork: 4 }),
    endpoints: publicEndpoints(gpu),
  });

  assert.equal(mock.writes.length, writesAfterUpload, 'encode must not queue.writeBuffer request bits');
  assert.equal(a.batch, b.batch);
  assert.equal(b.batch, c.batch);
  assertOpaqueBatchHandle(a.batch);
  assert.ok(a.requestInput && b.requestInput && c.requestInput);
  assert.notEqual(a.requestInput, b.requestInput);
  assert.notEqual(b.requestInput, c.requestInput);
  assert.notEqual(a.requestInput, gpu.depositRequestBits);
  assert.ok(a.uniforms.includes(a.requestInput));
  assert.ok(b.uniforms.includes(b.requestInput));
  assert.ok(c.uniforms.includes(c.requestInput));

  // Mock keeps mappedAtCreation contents on `_bytes` after unmap.
  const readU32 = (buf) => new Uint32Array(buf._bytes, 0, 4);
  assert.deepEqual(Array.from(readU32(a.requestInput)), [1, 0, 1, 0]);
  assert.deepEqual(Array.from(readU32(b.requestInput)), [0, 1, 0, 1]);
  assert.deepEqual(Array.from(readU32(c.requestInput)), [0, 0, 0, 0]);

  const groups = mock.bindGroups.filter((g) => g.label === 'liquid-floor-film-deposit');
  assert.equal(groups.length, 3);
  assert.equal(groups[0].entries[3].resource.buffer, a.requestInput);
  assert.equal(groups[1].entries[3].resource.buffer, b.requestInput);
  assert.equal(groups[2].entries[3].resource.buffer, c.requestInput);

  for (const u of [...a.uniforms, ...b.uniforms, ...c.uniforms]) u.destroy();
  gpu.discardFloorFilmBatch(a.batch);
  await gpu.dispose();
});

test('capacity-full contract: host volume formula + WGSL saturating reserve (mocked device)', async () => {
  const mock = makeMockDevice();
  const gpu = await createDepositGpu(mock, { capacity: 4, depositCapacity: 2 });
  uploadParticles(gpu, 4);
  assert.equal(floorFilmAcceptedVolumeM3(2, VOLUME), 2 * VOLUME);
  assert.equal(floorFilmAcceptedVolumeM3(0, VOLUME), 0);
  assert.match(depositSrc, /cur >= maxDeposits/);
  assert.match(depositSrc, /return 0xffffffffu/);
  const encoded = gpu.encodeFloorFilmDeposit({
    parameters: makeValidParameters(),
    density: densityParams({ maxWork: 4 }),
    endpoints: publicEndpoints(gpu),
    requestBits: new Uint32Array([1, 1, 1, 1]),
  });
  assert.equal(encoded.depositCapacity, 2);
  assert.equal(encoded.flags & FLOOR_FILM_DEPOSIT_CLEAR, 0);
  assertOpaqueBatchHandle(encoded.batch);
  for (const u of encoded.uniforms) u.destroy();
  gpu.discardFloorFilmBatch(encoded.batch);
  await gpu.dispose();
});

test('upload reset + replay: coherent particle/deposit wipe; encode still refuses without opt-in', async () => {
  const mock = makeMockDevice();
  const gpu = await createDepositGpu(mock, { capacity: 2, bucketCount: 4, depositCapacity: 1 });
  const positions = new Float32Array([0, 0.1, 0, 1, 0.05, 0.1, 0, 1]);
  const velocities = new Float32Array(8);
  const vessel = new Float32Array([0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0]);
  const uploaded = gpu.upload(positions, velocities, vessel, 2);
  assert.equal(uploaded.revision, 1);
  assert.ok(mock.writes.some((w) => w.buffer === gpu.slotInactive));
  assert.ok(mock.writes.some((w) => w.buffer === gpu.depositStatus));
  assert.ok(mock.writes.some((w) => w.buffer === gpu.depositRequestBits));
  assert.ok(mock.writes.some((w) => w.buffer === gpu.depositStaging));
  assert.ok(mock.writes.some((w) => w.buffer === gpu.floorContactBits));

  const committed = gpu.encodeCommittedFloorFilmStep(
    makeValidParameters(),
    densityParams({ maxWork: 2 }),
    publicEndpoints(gpu),
  );
  const step = gpu.encodeFloorFilmDeposit({
    stepReceipt: committed.stepReceipt,
    requestBits: new Uint32Array([1, 0]),
  });
  assert.equal(step.flags, FLOOR_FILM_DEPOSIT_ENABLE | FLOOR_FILM_DEPOSIT_REQUEST_GATE);
  assert.equal(step.batch, committed.batch);
  assertOpaqueBatchHandle(step.batch);
  // Pending owned batch must be submitted before epoch reset.
  assert.throws(
    () => gpu.upload(positions, velocities, vessel, 2),
    /submit or discard pending floor-film encoder batch before upload/,
  );
  gpu.submitFloorFilmBatch(step.batch);

  // Replay epoch: second upload must re-zero deposit accounting buffers and drop receipts.
  const writesBeforeReplay = mock.writes.length;
  const replayed = gpu.upload(positions, velocities, vessel, 2);
  assert.equal(replayed.revision, 2);
  const replayWrites = mock.writes.slice(writesBeforeReplay);
  assert.ok(replayWrites.some((w) => w.buffer === gpu.slotInactive && w.size === 2 * 4));
  assert.ok(replayWrites.some((w) => w.buffer === gpu.depositStatus && w.size === 16));
  assert.ok(replayWrites.some((w) => w.buffer === gpu.depositStaging && w.size === 1 * 16));
  assert.ok(replayWrites.some((w) => w.buffer === gpu.floorContactBits));
  assert.throws(
    () => gpu.encodeFloorFilmDeposit({ stepReceipt: committed.stepReceipt }),
    /missing|stale|replayed/,
  );

  const evidenceOnly = await createLiquidFluidGpu(makeMockDevice().device, {
    contact: contactSrc, motion: motionSrc, density: densitySrc, frame: frameSrc,
  }, { capacity: 2, bucketCount: 4, bufferUsage: USAGE, floorContactEvidence: true });
  assert.throws(
    () => evidenceOnly.encodeFloorFilmDeposit({}),
    /floorFilmDeposit opt-in required/,
  );
  await evidenceOnly.dispose();
  for (const u of [...committed.uniforms, ...step.uniforms]) u.destroy();
  await gpu.dispose();
});

test('owned step+deposit batch: encode-before-upload rejected; submit/discard then reset; counts/volume', async () => {
  const mock = makeMockDevice();
  const gpu = await createDepositGpu(mock, { capacity: 4, depositCapacity: 3 });
  uploadParticles(gpu, 4);
  const endpoints = publicEndpoints(gpu);
  const density = densityParams({ maxWork: 4 });
  const positions = new Float32Array(16);
  const velocities = new Float32Array(16);
  const vessel = new Float32Array([0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0]);
  for (let i = 0; i < 4; i++) {
    positions[i * 4] = i * 0.05;
    positions[i * 4 + 1] = 0.1;
    positions[i * 4 + 3] = 1;
  }

  // Encode-before-upload then submit: reset must not run while batch pending.
  const pendingStep = gpu.encodeCommittedFloorFilmStep(
    makeValidParameters(), density, endpoints,
  );
  const pendingDeposit = gpu.encodeFloorFilmDeposit({
    stepReceipt: pendingStep.stepReceipt,
    requestBits: new Uint32Array([1, 0, 0, 0]),
  });
  assert.equal(floorFilmAcceptedVolumeM3(1, VOLUME), VOLUME);
  assert.equal(pendingDeposit.batch, pendingStep.batch);
  assertOpaqueBatchHandle(pendingStep.batch);
  assert.throws(
    () => gpu.upload(positions, velocities, vessel, 4),
    /submit or discard pending floor-film encoder batch before upload/,
  );
  // Same private batch continues; a second concurrent encode is not opened.
  const continued = gpu.encodeFloorFilmDeposit({
    parameters: makeValidParameters(),
    density,
    endpoints,
    requestBits: new Uint32Array([0, 1, 0, 0]),
  });
  assert.equal(continued.batch, pendingStep.batch);
  // Owner finish+queue.submit unlocks reset; handle stays opaque.
  const beforeSubmit = mock.timeline.length;
  gpu.submitFloorFilmBatch(pendingStep.batch);
  const submitSlice = mock.timeline.slice(beforeSubmit);
  assert.equal(submitSlice.map((e) => e.type).join(','), 'encoder.finish,queue.submit');
  assert.throws(
    () => gpu.submitFloorFilmBatch(pendingStep.batch),
    /stale|replayed/,
  );
  const afterSubmit = gpu.upload(positions, velocities, vessel, 4);
  assert.equal(afterSubmit.revision, 2);
  assert.equal(afterSubmit.count, 4);

  // Normal ordered submit then reset.
  const ordered = gpu.encodeFloorFilmDeposit({
    parameters: makeValidParameters(),
    density,
    endpoints,
    requestBits: new Uint32Array([1, 0, 1, 0]),
  });
  assert.equal(ordered.depositCapacity, 3);
  assert.equal(floorFilmAcceptedVolumeM3(2, VOLUME), 2 * VOLUME);
  gpu.submitFloorFilmBatch(ordered.batch);
  const orderedReset = gpu.upload(positions, velocities, vessel, 3);
  assert.equal(orderedReset.count, 3);
  assert.equal(orderedReset.revision, 3);

  // Discard permanently abandons unsubmitted private commands and unlocks upload.
  const discarded = gpu.encodeCommittedFloorFilmStep(
    makeValidParameters(), density, endpoints,
  );
  assert.ok(discarded.stepReceipt);
  assert.throws(() => gpu.upload(positions, velocities, vessel, 2), /before upload/);
  gpu.discardFloorFilmBatch(discarded.batch);
  gpu.discardFloorFilmBatch(discarded.batch); // no-op once cleared
  assert.throws(
    () => gpu.submitFloorFilmBatch(discarded.batch),
    /stale|replayed/,
  );
  const afterDiscard = gpu.upload(positions, velocities, vessel, 2);
  assert.equal(afterDiscard.count, 2);
  assert.equal(floorFilmAcceptedVolumeM3(afterDiscard.count, VOLUME), 2 * VOLUME);

  for (const u of [
    ...pendingStep.uniforms, ...pendingDeposit.uniforms, ...continued.uniforms,
    ...ordered.uniforms, ...discarded.uniforms,
  ]) {
    u.destroy();
  }
  await gpu.dispose();
});

test('same-step receipt: two steps prior-contact then no-contact; replay and cross-batch fail closed', async () => {
  const mock = makeMockDevice();
  const gpu = await createDepositGpu(mock, { capacity: 4, depositCapacity: 3 });
  uploadParticles(gpu, 4);
  const endpoints = publicEndpoints(gpu);
  const density = densityParams({ maxWork: 4 });

  const first = gpu.encodeCommittedFloorFilmStep(
    makeValidParameters(), density, endpoints,
  );
  assert.equal(first.stepReceipt.kind, FLOOR_FILM_SAME_STEP_RECEIPT_KIND);
  assertOpaqueBatchHandle(first.batch);
  assert.equal(
    first.contactEvidenceFlags,
    FLOOR_CONTACT_EVIDENCE_ENABLE | FLOOR_CONTACT_EVIDENCE_CLEAR,
  );
  assert.equal(first.status, gpu.status);
  assert.equal(first.statusFailIndex, FLOOR_FILM_STEP_STATUS_FAIL);
  assert.equal(first.statusDensityFailIndex, FLOOR_FILM_STEP_STATUS_DENSITY_FAIL);
  assert.equal(first.statusMotionFailIndex, FLOOR_FILM_STEP_STATUS_MOTION_FAIL);
  // Initial motion params must pack ENABLE|CLEAR so prior contact cannot linger.
  const initialMotion = first.uniforms.find((u) => u.label === 'liquid-fluid-motion-params');
  assert.ok(initialMotion);
  const evidenceFlags = new Uint32Array(initialMotion._bytes)[30];
  assert.equal(evidenceFlags, FLOOR_CONTACT_EVIDENCE_ENABLE | FLOOR_CONTACT_EVIDENCE_CLEAR);
  const staticMotion = first.uniforms.find((u) => u.label === 'liquid-fluid-static-params');
  assert.equal(new Uint32Array(staticMotion._bytes)[30], FLOOR_CONTACT_EVIDENCE_ENABLE);

  const depositA = gpu.encodeFloorFilmDeposit({
    stepReceipt: first.stepReceipt,
    requestBits: new Uint32Array([1, 0, 0, 0]),
  });
  assert.equal(depositA.stepReceipt, first.stepReceipt);
  assert.equal(depositA.batch, first.batch);

  // Replay of the consumed receipt fails closed.
  assert.throws(
    () => gpu.encodeFloorFilmDeposit({ stepReceipt: first.stepReceipt }),
    /missing|stale|replayed/,
  );
  assert.throws(
    () => gpu.encodeFloorFilmDeposit({}),
    /receipt missing/,
  );

  // Release A before opening a second owned private batch.
  gpu.submitFloorFilmBatch(first.batch);

  // Second step on a fresh private batch: CLEAR again; prior receipt is not reusable.
  const second = gpu.encodeCommittedFloorFilmStep(
    makeValidParameters(), density, endpoints,
  );
  assert.notEqual(second.stepReceipt.stepSeq, first.stepReceipt.stepSeq);
  assert.notEqual(second.batch, first.batch);
  assert.equal(
    new Uint32Array(second.uniforms.find((u) => u.label === 'liquid-fluid-motion-params')._bytes)[30],
    FLOOR_CONTACT_EVIDENCE_ENABLE | FLOOR_CONTACT_EVIDENCE_CLEAR,
  );

  // Cross-batch: latest receipt belongs to batch B only; stale A handle fails.
  assert.throws(
    () => gpu.encodeFloorFilmDeposit({ stepReceipt: second.stepReceipt, batch: first.batch }),
    /stale|replayed|cross-batch/,
  );
  assert.throws(
    () => gpu.encodeFloorFilmDeposit({ stepReceipt: first.stepReceipt }),
    /stale|replayed/,
  );

  // No-contact request on the latest same-step receipt still encodes (GPU skips
  // retirement when floorContactBits are clear after this step's CLEAR).
  const depositB = gpu.encodeFloorFilmDeposit({
    stepReceipt: second.stepReceipt,
    requestBits: new Uint32Array([0, 0, 0, 0]),
  });
  assert.deepEqual(
    Array.from(new Uint32Array(depositB.requestInput._bytes, 0, 4)),
    [0, 0, 0, 0],
  );

  // Default step()/submit path must not leave a live deposit receipt.
  gpu.submitFloorFilmBatch(second.batch);
  gpu.step(makeValidParameters(), density);
  assert.throws(
    () => gpu.encodeFloorFilmDeposit({ stepReceipt: second.stepReceipt }),
    /missing|stale|replayed/,
  );

  for (const u of [...first.uniforms, ...depositA.uniforms, ...second.uniforms, ...depositB.uniforms]) {
    u.destroy();
  }
  await gpu.dispose();
});

test('owned private batch timeline: finish+submit before unlock; submit throw discards; stale/replay', async () => {
  let submitCalls = 0;
  const mock = makeMockDevice({
    submitImpl() {
      submitCalls += 1;
      if (submitCalls === 2) throw new Error('mock queue submit failed');
    },
  });
  const gpu = await createDepositGpu(mock, { capacity: 2, depositCapacity: 1 });
  uploadParticles(gpu, 2);
  const density = densityParams({ maxWork: 2 });
  const endpoints = publicEndpoints(gpu);
  const positions = new Float32Array([0, 0.1, 0, 1, 0.05, 0.1, 0, 1]);
  const velocities = new Float32Array(8);
  const vessel = new Float32Array([0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0]);

  const encoded = gpu.encodeFloorFilmDeposit({
    parameters: makeValidParameters(),
    density,
    endpoints,
    requestBits: new Uint32Array([1, 0]),
  });
  assertOpaqueBatchHandle(encoded.batch);
  assert.equal(mock.encoders.filter((e) => e.label === 'liquid-floor-film-owned-batch').length, 1);
  assert.throws(() => gpu.upload(positions, velocities, vessel, 2), /before upload/);

  const t0 = mock.timeline.length;
  gpu.submitFloorFilmBatch(encoded.batch);
  const ok = mock.timeline.slice(t0);
  assert.deepEqual(ok.map((e) => e.type), ['encoder.finish', 'queue.submit']);
  assert.equal(ok[1].commands[0], ok[0].command);
  // Reset guard released only after submit: upload now succeeds.
  assert.equal(gpu.upload(positions, velocities, vessel, 2).revision, 2);
  assert.throws(() => gpu.submitFloorFilmBatch(encoded.batch), /stale|replayed/);

  const failing = gpu.encodeFloorFilmDeposit({
    parameters: makeValidParameters(),
    density,
    endpoints,
    requestBits: new Uint32Array([0, 1]),
  });
  const privateEncoder = mock.encoders[mock.encoders.length - 1];
  assert.equal(privateEncoder.label, 'liquid-floor-film-owned-batch');
  assert.throws(() => gpu.submitFloorFilmBatch(failing.batch), /mock queue submit failed/);
  // Permanent discard on submit throw: upload unlocked; encoder already finished once.
  assert.equal(gpu.upload(positions, velocities, vessel, 1).count, 1);
  assert.throws(() => privateEncoder.finish(), /already finished/);
  assert.throws(() => gpu.submitFloorFilmBatch(failing.batch), /stale|replayed/);

  const discarded = gpu.encodeCommittedFloorFilmStep(
    makeValidParameters(), density, endpoints,
  );
  const discardEncoder = mock.encoders[mock.encoders.length - 1];
  gpu.discardFloorFilmBatch(discarded.batch);
  // Discarded private encoder is never exposed; upload/reset unlocked without submit.
  assert.equal(gpu.upload(positions, velocities, vessel, 2).count, 2);
  assert.equal(Object.hasOwn(discarded.batch, 'encoder'), false);
  assert.notEqual(discardEncoder, discarded.batch);
  // Default step path still submits on its own encoder without owned-batch handles.
  const stepBefore = mock.timeline.length;
  gpu.step(makeValidParameters(), density);
  const stepTimeline = mock.timeline.slice(stepBefore).map((e) => e.type);
  assert.deepEqual(stepTimeline, ['encoder.finish', 'queue.submit']);

  for (const u of [...encoded.uniforms, ...failing.uniforms, ...discarded.uniforms]) u.destroy();
  await gpu.dispose();
});

test('gameplay retention producer: settle/grounded positive; flight/bounce/rebound negative', () => {
  const policy = produceFloorFilmGameplayRetention({
    floorY: -0.01,
    groundedClearanceM: 0.01,
    settleSpeedThresholdMps: FLOOR_FILM_SETTLE_SPEED_THRESHOLD_MPS,
    particleVolumeM3: VOLUME,
  }).policy;
  assert.equal(policy.kind, FLOOR_FILM_GAMEPLAY_RETENTION_KIND);
  assert.equal(policy.settleSpeedUnits, 'm/s');
  assert.equal(policy.volumeUnits, 'm^3');
  assert.equal(policy.noHostReadback, true);
  assert.equal(policy.settleSpeedThresholdMps, FLOOR_FILM_SETTLE_SPEED_THRESHOLD_MPS);

  const retain = classifyFloorFilmGameplayRetention({
    floorContact: true, y: -0.005, vx: 0.01, vy: 0, vz: 0,
  }, policy);
  assert.equal(retain.disposition, 'retain');

  const flight = classifyFloorFilmGameplayRetention({
    floorContact: false, y: 0.2, vx: 0, vy: -1, vz: 0,
  }, policy);
  assert.equal(flight.disposition, 'in-flight');

  const bounce = classifyFloorFilmGameplayRetention({
    floorContact: true, y: -0.005, vx: 0.4, vy: 0, vz: 0,
  }, policy);
  assert.equal(bounce.disposition, 'bounce');

  // Vertical rebound after contact must keep the slot live.
  const rebound = classifyFloorFilmGameplayRetention({
    floorContact: true, y: -0.005, vx: 0, vy: 0.2, vz: 0,
  }, policy);
  assert.equal(rebound.disposition, 'bounce');
  assert.equal(rebound.reason, 'committed-speed-above-settle-threshold');

  const mixed = produceFloorFilmGameplayRetention({
    floorY: -0.01,
    groundedMaxLocalY: 0.0,
    settleSpeedThresholdMps: 0.05,
    particleVolumeM3: VOLUME,
    samples: [
      { particleIndex: 0, floorContact: true, y: -0.005, vx: 0, vy: 0, vz: 0 },
      { particleIndex: 1, floorContact: true, y: -0.005, vx: 0, vy: 0.3, vz: 0 },
      { particleIndex: 2, floorContact: false, y: 0.1, vx: 0, vy: -0.5, vz: 0 },
    ],
  });
  assert.equal(mixed.retainedCount, 1);
  assert.equal(mixed.rejectedCount, 2);
  assert.deepEqual(mixed.decisions.map((d) => d.disposition), ['retain', 'bounce', 'in-flight']);
  assert.notEqual(mixed.retainedCount, mixed.decisions.length);
});

test('gameplay deposit encode: scene policy flags without marking all request bits', async () => {
  const mock = makeMockDevice();
  const gpu = await createLiquidFluidGpu(mock.device, {
    contact: contactSrc, motion: motionSrc, density: densitySrc, frame: frameSrc, deposit: depositSrc,
  }, {
    capacity: 3, bucketCount: 4, bufferUsage: USAGE,
    floorContactEvidence: true, floorFilmDeposit: true, particleVolumeM3: VOLUME, depositCapacity: 3,
    floorFilmGameplayRetention: true,
    floorFilmFloorY: -0.01,
    floorFilmGroundedClearanceM: 0.01,
    floorFilmSettleSpeedThresholdMps: 0.05,
  });
  assert.equal(gpu.floorFilmGameplayRetention, true);
  assert.equal(gpu.floorFilmGameplayRetentionPolicy.kind, FLOOR_FILM_GAMEPLAY_RETENTION_KIND);
  uploadParticles(gpu, 3);
  const encoded = gpu.encodeFloorFilmDeposit({
    parameters: makeValidParameters(),
    density: densityParams({ maxWork: 3 }),
    endpoints: publicEndpoints(gpu),
    gameplayRetention: true,
  });
  assert.equal(
    encoded.flags,
    FLOOR_FILM_DEPOSIT_ENABLE | FLOOR_FILM_DEPOSIT_GAMEPLAY_RETENTION,
  );
  assert.equal(encoded.gameplayRetention, true);
  assert.equal(encoded.settleSpeedThresholdMps, Math.fround(0.05));
  assert.equal(encoded.noHostReadback, true);
  assert.deepEqual(Array.from(new Uint32Array(encoded.requestInput._bytes, 0, 3)), [0, 0, 0]);
  assert.equal(mock.bindGroups.at(-1).entries[8].resource.buffer, gpu.velocities);
  for (const u of encoded.uniforms) u.destroy();
  gpu.discardFloorFilmBatch(encoded.batch);
  await gpu.dispose();
});

test('strip restores raw motion ABI without deposit/evidence storage binding 8', () => {
  const assembled = assembleFloorFilmDepositMotion(assembleFloorContactEvidence(motionSrc));
  assert.match(assembled, /@binding\(8\)/);
  const strippedEvidence = stripFloorContactEvidence(assembled);
  const stripped = stripFloorFilmDepositInactive(strippedEvidence);
  assert.doesNotMatch(stripFloorContactEvidence(motionSrc), /@binding\(8\)/);
  assert.match(stripped, /\/\*FLOOR_FILM_DEPOSIT_PREDICT_SKIP\*\//);
});

const validatorPath = process.env.AIR_WGSL_VALIDATOR
  || (existsSync('D:/Air-QA-Temp-20261120/archived-rust-target-rocket-world-release/debug/wgsl-validate.exe')
    ? 'D:/Air-QA-Temp-20261120/archived-rust-target-rocket-world-release/debug/wgsl-validate.exe'
    : (existsSync(fileURLToPath(new URL('../.air-agents/validate-wgsl-cpu.exe', import.meta.url)))
      ? fileURLToPath(new URL('../.air-agents/validate-wgsl-cpu.exe', import.meta.url))
      : null));

test('optional Naga: deposit + assembled motion/density; not GPU/runtime', {
  skip: validatorPath ? false : 'AIR_WGSL_VALIDATOR / archived wgsl-validate absent',
}, () => {
  const depositResult = spawnSync(validatorPath, [], {
    input: depositSrc, encoding: 'utf8', timeout: 30000,
  });
  assert.equal(depositResult.status, 0, depositResult.stdout + depositResult.stderr);

  const motionSource = `${contactSrc}\n${assembleFloorFilmDepositMotion(assembleFloorContactEvidence(motionSrc))}`;
  const motionResult = spawnSync(validatorPath, [], {
    input: motionSource, encoding: 'utf8', timeout: 30000,
  });
  assert.equal(motionResult.status, 0, motionResult.stdout + motionResult.stderr);

  const densityResult = spawnSync(validatorPath, [], {
    input: assembleFloorFilmDepositDensity(densitySrc), encoding: 'utf8', timeout: 30000,
  });
  assert.equal(densityResult.status, 0, densityResult.stdout + densityResult.stderr);

  const rawMotion = `${contactSrc}\n${stripFloorFilmDepositInactive(stripFloorContactEvidence(motionSrc))}`;
  const rawResult = spawnSync(validatorPath, [], {
    input: rawMotion, encoding: 'utf8', timeout: 30000,
  });
  assert.equal(rawResult.status, 0, rawResult.stdout + rawResult.stderr);
});
