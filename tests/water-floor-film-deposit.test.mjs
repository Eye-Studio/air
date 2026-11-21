import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  createLiquidFluidGpu,
  LiquidFluidGpuAbi,
  FLOOR_FILM_DEPOSIT_ENABLE,
  FLOOR_FILM_DEPOSIT_CLEAR,
  FLOOR_FILM_DEPOSIT_MIN_VOLUME_M3,
  FLOOR_FILM_DEPOSIT_MAX_VOLUME_M3,
  FLOOR_FILM_DEPOSIT_STATUS_COUNT,
  FLOOR_FILM_DEPOSIT_STATUS_CAPACITY,
  FLOOR_FILM_DEPOSIT_STATUS_RESERVED,
  floorFilmAcceptedVolumeM3,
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
const frameSrc = '// frame\n';

const USAGE = {
  MAP_READ: 1,
  MAP_WRITE: 2,
  COPY_SRC: 4,
  COPY_DST: 8,
  UNIFORM: 64,
  STORAGE: 128,
};

const VOLUME = Math.fround(8e-9);

/**
 * Mock WebGPU device: records buffer/module/pipeline/encode traffic only.
 * Does NOT execute compute shaders, so persistence/full/saturating behavior is
 * asserted via host contract + WGSL source invariants (not live GPU).
 */
function makeMockDevice() {
  const buffers = [];
  const layouts = [];
  const modules = [];
  const pipelines = [];
  const bindGroups = [];
  const writes = [];
  const encoders = [];
  const device = {
    queue: {
      onSubmittedWorkDone: async () => undefined,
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
        finish() { return { passes }; },
      };
      encoders.push(encoder);
      return encoder;
    },
  };
  return { device, buffers, layouts, modules, pipelines, bindGroups, writes, encoders };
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

test('deposit WGSL: saturating reserve, no float bitcast sum, epoch clear only', () => {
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
  assert.equal(FLOOR_FILM_DEPOSIT_STATUS_COUNT, 1);
  assert.equal(FLOOR_FILM_DEPOSIT_STATUS_CAPACITY, 2);
  assert.equal(FLOOR_FILM_DEPOSIT_STATUS_RESERVED, 3);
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

  const encoder = mock.device.createCommandEncoder({ label: 'deposit-encode' });
  const encoded = gpu.encodeFloorFilmDeposit(encoder, {
    requestBits: new Uint32Array([1, 0, 1, 0]),
  });
  assert.equal(encoded.depositCapacity, 2);
  assert.equal(encoded.particleVolumeM3, VOLUME);
  assert.equal(encoded.flags, FLOOR_FILM_DEPOSIT_ENABLE);
  assert.equal(encoded.persistentAppend, true);
  assert.ok(encoded.uniforms.length >= 2);
  assert.equal(encoded.requestInput, encoded.uniforms[1]);
  assert.notEqual(encoded.requestInput, gpu.depositRequestBits);
  assert.ok(mock.bindGroups.some((g) => g.label === 'liquid-floor-film-deposit'));
  assert.equal(mock.layouts.find((l) => l.label === 'liquid-floor-film-deposit-bgl').entries.length, 8);

  assert.notEqual(life.authoritativeVolumeApi.kind, 'visual-radius');

  for (const u of encoded.uniforms) u.destroy();
  await gpu.dispose();
  assert.ok(mock.buffers.every((b) => b.destroyed));
});

test('multi-step persistence: encode never sets CLEAR; mid-epoch clear rejected', async () => {
  const mock = makeMockDevice();
  const gpu = await createDepositGpu(mock, { capacity: 4, depositCapacity: 3 });
  const positions = new Float32Array([
    0, 0.1, 0, 1,
    0.05, 0.1, 0, 1,
    0.1, 0.1, 0, 1,
    0.15, 0.1, 0, 1,
  ]);
  const velocities = new Float32Array(16);
  const vessel = new Float32Array([0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0]);
  gpu.upload(positions, velocities, vessel, 4);

  const e1 = gpu.encodeFloorFilmDeposit(mock.device.createCommandEncoder(), {
    requestBits: new Uint32Array([1, 0, 0, 0]),
  });
  const e2 = gpu.encodeFloorFilmDeposit(mock.device.createCommandEncoder(), {
    requestBits: new Uint32Array([0, 1, 0, 0]),
  });
  assert.equal(e1.flags, FLOOR_FILM_DEPOSIT_ENABLE);
  assert.equal(e2.flags, FLOOR_FILM_DEPOSIT_ENABLE);
  assert.equal(e1.flags & FLOOR_FILM_DEPOSIT_CLEAR, 0);
  assert.equal(e2.flags & FLOOR_FILM_DEPOSIT_CLEAR, 0);
  assert.equal(e1.persistentAppend, true);
  assert.equal(e2.acceptedVolumeNote, 'acceptedCount * particleVolumeM3');

  assert.throws(
    () => gpu.encodeFloorFilmDeposit(mock.device.createCommandEncoder(), {
      clearCounters: true,
      requestBits: new Uint32Array([0, 0, 1, 0]),
    }),
    /mid-epoch clearCounters forbidden/,
  );

  for (const u of [...e1.uniforms, ...e2.uniforms]) u.destroy();
  await gpu.dispose();
});

test('encoder-owned request input: two payloads distinct; absent after nonzero is zeros; no shared writeBuffer', async () => {
  const mock = makeMockDevice();
  const gpu = await createDepositGpu(mock, { capacity: 4, depositCapacity: 3 });
  const positions = new Float32Array([
    0, 0.1, 0, 1,
    0.05, 0.1, 0, 1,
    0.1, 0.1, 0, 1,
    0.15, 0.1, 0, 1,
  ]);
  const velocities = new Float32Array(16);
  const vessel = new Float32Array([0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0]);
  gpu.upload(positions, velocities, vessel, 4);
  const writesAfterUpload = mock.writes.length;

  const encoder = mock.device.createCommandEncoder({ label: 'deposit-same-encoder' });
  const a = gpu.encodeFloorFilmDeposit(encoder, {
    requestBits: new Uint32Array([1, 0, 1, 0]),
  });
  const b = gpu.encodeFloorFilmDeposit(encoder, {
    requestBits: new Uint32Array([0, 1, 0, 1]),
  });
  const c = gpu.encodeFloorFilmDeposit(encoder);

  assert.equal(mock.writes.length, writesAfterUpload, 'encode must not queue.writeBuffer request bits');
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
  await gpu.dispose();
});

test('capacity-full contract: host volume formula + WGSL saturating reserve (mocked device)', async () => {
  const mock = makeMockDevice();
  const gpu = await createDepositGpu(mock, { capacity: 4, depositCapacity: 2 });
  assert.equal(floorFilmAcceptedVolumeM3(2, VOLUME), 2 * VOLUME);
  assert.equal(floorFilmAcceptedVolumeM3(0, VOLUME), 0);
  assert.match(depositSrc, /cur >= maxDeposits/);
  assert.match(depositSrc, /return 0xffffffffu/);
  const encoded = gpu.encodeFloorFilmDeposit(mock.device.createCommandEncoder(), {
    requestBits: new Uint32Array([1, 1, 1, 1]),
  });
  assert.equal(encoded.depositCapacity, 2);
  assert.equal(encoded.flags & FLOOR_FILM_DEPOSIT_CLEAR, 0);
  for (const u of encoded.uniforms) u.destroy();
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

  const step = gpu.encodeFloorFilmDeposit(mock.device.createCommandEncoder(), {
    requestBits: new Uint32Array([1, 0]),
  });
  assert.equal(step.flags, FLOOR_FILM_DEPOSIT_ENABLE);

  // Replay epoch: second upload must re-zero deposit accounting buffers.
  const writesBeforeReplay = mock.writes.length;
  const replayed = gpu.upload(positions, velocities, vessel, 2);
  assert.equal(replayed.revision, 2);
  const replayWrites = mock.writes.slice(writesBeforeReplay);
  assert.ok(replayWrites.some((w) => w.buffer === gpu.slotInactive && w.size === 2 * 4));
  assert.ok(replayWrites.some((w) => w.buffer === gpu.depositStatus && w.size === 16));
  assert.ok(replayWrites.some((w) => w.buffer === gpu.depositStaging && w.size === 1 * 16));
  assert.ok(replayWrites.some((w) => w.buffer === gpu.floorContactBits));

  const evidenceOnly = await createLiquidFluidGpu(makeMockDevice().device, {
    contact: contactSrc, motion: motionSrc, density: densitySrc, frame: frameSrc,
  }, { capacity: 2, bucketCount: 4, bufferUsage: USAGE, floorContactEvidence: true });
  assert.throws(
    () => evidenceOnly.encodeFloorFilmDeposit(mock.device.createCommandEncoder()),
    /floorFilmDeposit opt-in required/,
  );
  await evidenceOnly.dispose();
  for (const u of step.uniforms) u.destroy();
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
