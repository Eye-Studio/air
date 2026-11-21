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
        writes.push({ buffer, offset, byteOffset, size: size ?? data.byteLength });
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

test('deposit WGSL requires authored volume bounds and capacity-live semantics', () => {
  assert.match(depositSrc, /authored particle volume/);
  assert.match(depositSrc, /Failed capacity: leave particle live/);
  assert.match(depositSrc, /depositStaging\[slot\]/);
  assert.match(depositSrc, /depositSlotInactive\[i\] = 1u/);
  assert.match(depositSrc, /vec4f\(p\.xyz, 0\.0\)/);
  assert.match(depositSrc, /depositFloorContactBits/);
  assert.match(depositSrc, /depositStepStatus/);
  assert.ok(FLOOR_FILM_DEPOSIT_MIN_VOLUME_M3 < FLOOR_FILM_DEPOSIT_MAX_VOLUME_M3);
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
  const gpu = await createLiquidFluidGpu(mock.device, {
    contact: contactSrc,
    motion: motionSrc,
    density: densitySrc,
    frame: frameSrc,
    deposit: depositSrc,
  }, {
    capacity: 4,
    bucketCount: 8,
    bufferUsage: USAGE,
    floorContactEvidence: true,
    floorFilmDeposit: true,
    particleVolumeM3: VOLUME,
    depositCapacity: 2,
  });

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
  assert.equal(life.removalApi.kind, 'gpu-slot-inactive-after-accepted-deposit');
  assert.equal(life.removalApi.inactivePositionW, 0);
  assert.match(life.rendererIntegration.outstanding, /renderer|surface/i);

  const encoder = mock.device.createCommandEncoder({ label: 'deposit-encode' });
  const encoded = gpu.encodeFloorFilmDeposit(encoder, {
    requestBits: new Uint32Array([1, 0, 1, 0]),
    clearCounters: true,
  });
  assert.equal(encoded.depositCapacity, 2);
  assert.equal(encoded.particleVolumeM3, VOLUME);
  assert.ok(encoded.uniforms.length >= 1);
  assert.ok(mock.bindGroups.some((g) => g.label === 'liquid-floor-film-deposit'));
  assert.equal(mock.layouts.find((l) => l.label === 'liquid-floor-film-deposit-bgl').entries.length, 8);

  // Radius must not substitute for authored volume.
  assert.notEqual(life.authoritativeVolumeApi.kind, 'visual-radius');

  // Caller owns deposit uniforms until queue fence (encode does not auto-retire).
  for (const u of encoded.uniforms) u.destroy();
  await gpu.dispose();
  assert.ok(mock.buffers.every((b) => b.destroyed));
});

test('upload resets deposit accounting; encode refuses when deposit opt-in off', async () => {
  const mock = makeMockDevice();
  const gpu = await createLiquidFluidGpu(mock.device, {
    contact: contactSrc, motion: motionSrc, density: densitySrc, frame: frameSrc, deposit: depositSrc,
  }, {
    capacity: 2, bucketCount: 4, bufferUsage: USAGE,
    floorContactEvidence: true, floorFilmDeposit: true, particleVolumeM3: VOLUME, depositCapacity: 1,
  });
  const positions = new Float32Array([0, 0.1, 0, 1, 0.05, 0.1, 0, 1]);
  const velocities = new Float32Array(8);
  const vessel = new Float32Array([0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0]);
  const uploaded = gpu.upload(positions, velocities, vessel, 2);
  assert.equal(uploaded.revision, 1);
  assert.ok(mock.writes.some((w) => w.buffer === gpu.slotInactive));
  assert.ok(mock.writes.some((w) => w.buffer === gpu.depositStatus));

  const evidenceOnly = await createLiquidFluidGpu(makeMockDevice().device, {
    contact: contactSrc, motion: motionSrc, density: densitySrc, frame: frameSrc,
  }, { capacity: 2, bucketCount: 4, bufferUsage: USAGE, floorContactEvidence: true });
  assert.throws(
    () => evidenceOnly.encodeFloorFilmDeposit(mock.device.createCommandEncoder()),
    /floorFilmDeposit opt-in required/,
  );
  await evidenceOnly.dispose();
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
