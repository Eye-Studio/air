import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  createLiquidFluidGpu,
  FLOOR_FILM_BATCH_HANDLE_KIND,
  FLOOR_FILM_DEPOSIT_FIELD_RECEIPT_KIND,
  FLOOR_FILM_DEPOSIT_FIELD_ENTRIES,
  FLOOR_FILM_DEPOSIT_FIELD_ENABLE,
  FLOOR_FILM_PACKET_BYTES,
  FLOOR_FILM_DEPOSIT_FIELD_STATUS_BYTES,
  FLOOR_FILM_DEPOSIT_FIELD_PARAMS_BYTES,
  LiquidFluidGpuAbi,
  FLOOR_FILM_GAMEPLAY_RETENTION_KIND,
  FLOOR_FILM_DEPOSIT_GAMEPLAY_RETENTION,
  FLOOR_FILM_SETTLE_SPEED_THRESHOLD_MPS,
  packFloorFilmDepositRequestBitsFromRetention,
  packEmptyFloorFilmThicknessPacket,
  produceFloorFilmGameplayRetention,
} from '../rhi/liquid-fluid-gpu.mjs';
import {
  packFloorFilmDepositFieldParams,
  authenticateFloorFilmThicknessPacketWords,
  packFloorFilmThicknessPacket,
  floorFilmSceneToken,
  FLOOR_FILM_DEPOSIT_FIELD_STATUS_CURRENT,
  FLOOR_FILM_PACKET_VERSION,
} from '../rhi/liquid-floor-film-publication-gpu.mjs';
import { publishFloorFilmVolume, FLOOR_FILM_OWNER } from '../engine/water/floor-film-volume.mjs';
import { createGlassLiquidView } from '../rhi/glass-liquid-view.mjs';

const contactSrc = readFileSync(new URL('../shaders/compute/liquid-glass-contact.wgsl', import.meta.url), 'utf8');
const motionSrc = readFileSync(new URL('../shaders/compute/liquid-motion.wgsl', import.meta.url), 'utf8');
const densitySrc = readFileSync(new URL('../shaders/compute/liquid-density.wgsl', import.meta.url), 'utf8');
const depositSrc = readFileSync(new URL('../shaders/compute/liquid-floor-film-deposit.wgsl', import.meta.url), 'utf8');
const depositFieldSrc = readFileSync(new URL('../shaders/compute/liquid-floor-film-deposit-field.wgsl', import.meta.url), 'utf8');
const frameSrc = readFileSync(new URL('../shaders/compute/liquid-frame.wgsl', import.meta.url), 'utf8');
const rootSrc = readFileSync(new URL('../shaders/compute/liquid-root.wgsl', import.meta.url), 'utf8');
const raySrc = readFileSync(new URL('../shaders/compute/liquid-floor-film-ray.wgsl', import.meta.url), 'utf8');

const USAGE = {
  MAP_READ: 1,
  MAP_WRITE: 2,
  COPY_SRC: 4,
  COPY_DST: 8,
  UNIFORM: 64,
  STORAGE: 128,
};

const VOLUME = Math.fround(8e-9);
const CELL = Math.fround(0.008);
const POSE = Object.freeze({ x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 });
const SCENE = 'qa-floor-film-deposit-field';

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

function makeMockDevice() {
  const buffers = [];
  const modules = [];
  const pipelines = [];
  const bindGroups = [];
  const layouts = [];
  const encoders = [];
  const passes = [];
  const writes = [];
  const timeline = [];
  const device = {
    queue: {
      onSubmittedWorkDone: async () => undefined,
      submit(commands) {
        timeline.push({ type: 'queue.submit', commands });
      },
      writeBuffer(buffer, offset, data, byteOffset = 0, size) {
        writes.push({ buffer, offset, byteOffset, size: size ?? data.byteLength, data });
      },
    },
    createBuffer(desc) {
      const bytes = new ArrayBuffer(desc.size || 16);
      const buffer = {
        ...desc,
        _bytes: bytes,
        destroyed: false,
        destroy() { this.destroyed = true; },
        getMappedRange() { return bytes; },
        unmap() {},
      };
      buffers.push(buffer);
      return buffer;
    },
    createBindGroupLayout(desc) { layouts.push(desc); return desc; },
    createPipelineLayout(desc) { return desc; },
    createShaderModule(desc) { modules.push(desc); return desc; },
    createBindGroup(desc) { bindGroups.push(desc); return desc; },
    createComputePipeline(desc) {
      const pipeline = { ...desc, entryPoint: desc.compute.entryPoint };
      pipelines.push(pipeline);
      return pipeline;
    },
    createComputePipelineAsync(desc) { return Promise.resolve(device.createComputePipeline(desc)); },
    createRenderPipelineAsync(desc) {
      const pipeline = { ...desc, kind: 'render' };
      pipelines.push(pipeline);
      return Promise.resolve(pipeline);
    },
    createCommandEncoder(desc) {
      const encoderPasses = [];
      let finished = false;
      const encoder = {
        label: desc?.label,
        passes: encoderPasses,
        beginComputePass(d) {
          const pass = {
            label: d?.label,
            pipeline: null,
            group: null,
            setPipeline(p) { this.pipeline = p; },
            setBindGroup(_i, g) { this.group = g; },
            dispatchWorkgroups() {},
            end() {
              passes.push(this);
              encoderPasses.push(this);
            },
          };
          return pass;
        },
        copyBufferToBuffer() {},
        clearBuffer() {},
        finish() {
          if (finished) throw new Error('command encoder already finished');
          finished = true;
          timeline.push({ type: 'encoder.finish', label: desc?.label });
          return { label: desc?.label, passes: encoderPasses.slice(), encoder };
        },
      };
      encoders.push(encoder);
      return encoder;
    },
    pushErrorScope() {},
    async popErrorScope() { return null; },
  };
  return { device, buffers, modules, pipelines, bindGroups, layouts, encoders, passes, writes, timeline };
}

function assertOpaqueBatchHandle(handle) {
  assert.equal(handle.kind, FLOOR_FILM_BATCH_HANDLE_KIND);
  assert.equal(Object.hasOwn(handle, 'encoder'), false);
  assert.equal(Object.hasOwn(handle, 'commandBuffer'), false);
}

async function createFieldGpu(mock, options = {}) {
  return createLiquidFluidGpu(mock.device, {
    contact: contactSrc,
    motion: motionSrc,
    density: densitySrc,
    frame: frameSrc,
    root: rootSrc,
    deposit: depositSrc,
    depositField: depositFieldSrc,
  }, {
    capacity: options.capacity ?? 4,
    bucketCount: options.bucketCount ?? 8,
    bufferUsage: USAGE,
    floorContactEvidence: true,
    floorFilmDeposit: true,
    floorFilmDepositField: true,
    floorFilmScene: options.floorFilmScene === true,
    floorFilmSceneId: SCENE,
    floorFilmCellSizeM: CELL,
    floorFilmFloorY: 0,
    particleVolumeM3: VOLUME,
    depositCapacity: options.depositCapacity ?? 4,
  });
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

test('deposit-field WGSL owns packet ABI only; does not duplicate ray intersect math', () => {
  assert.match(depositFieldSrc, /publishFloorFilmDepositField/);
  assert.match(depositFieldSrc, /FF_DF_STATUS_CURRENT/);
  assert.match(depositFieldSrc, /never mark|CURRENT only|keep CURRENT cleared/i);
  assert.doesNotMatch(depositFieldSrc, /floorFilmRayIntersect|ffRayAuthenticate|DDA/);
  assert.match(raySrc, /floorFilmRayIntersect|ffRayAuthenticate/);
  assert.deepEqual([...FLOOR_FILM_DEPOSIT_FIELD_ENTRIES], [
    'clearFloorFilmDepositField',
    'buildFloorFilmDepositField',
    'publishFloorFilmDepositField',
  ]);
  assert.equal(LiquidFluidGpuAbi.BINDINGS.depositField.livePacket, 5);
});

test('GPU dirty gate: dry skip / rebuild / unchanged vs changed grid / upload reset', async () => {
  // Source contract: skip only when accepted + upload-epoch revision + grid/pose identity match.
  assert.match(depositFieldSrc, /ffDfTryIdleSkip/);
  assert.match(depositFieldSrc, /FF_DF_STATUS_IDLE_SKIP/);
  assert.match(depositFieldSrc, /FF_DF_STATUS_SAMPLE_COUNT/);
  assert.match(depositFieldSrc, /ffDfLiveGridIdentityOk/);
  assert.match(depositFieldSrc, /ffDfLivePoseMatches/);
  assert.match(depositFieldSrc, /Safe metadata-only|ffDfWriteLivePoseAndScene/);
  assert.match(depositFieldSrc, /O\(samples\*log\(samples\)\)/);
  assert.match(depositFieldSrc, /ffDfHeapSortKeys|stage per-sample|Reduce consecutive/i);
  assert.doesNotMatch(depositFieldSrc, /O\(samples\*cells\)/);
  assert.match(depositFieldSrc, /cellCount >= maxCells/);
  // Clear preserves identity lanes; does not wipe all 8 status words.
  assert.match(depositFieldSrc, /FF_DF_STATUS_FAIL \|\| id\.x == FF_DF_STATUS_BUILD \|\| id\.x == FF_DF_STATUS_IDLE_SKIP/);
  assert.doesNotMatch(depositFieldSrc, /if \(id\.x < 8u && id\.x < arrayLength\(&ffDfStatus\)\)/);
  // Changed grid identity must not take the idle skip (live cellSize/floorY mismatch).
  assert.match(depositFieldSrc, /ffDfLive\[11\] != bitcast<u32>\(ffDf\.grid\.x\)/);
  assert.match(depositFieldSrc, /ffDfLive\[12\] != bitcast<u32>\(ffDf\.grid\.y\)/);
  // Publish must not clobber live when idle-skip (candidate was cleared).
  assert.match(depositFieldSrc, /idleSkip/);
  assert.match(depositFieldSrc, /leave live untouched|leaves the prior live packet untouched/i);

  const mock = makeMockDevice();
  const gpu = await createFieldGpu(mock, { depositCapacity: 3 });
  uploadParticles(gpu, 3);
  const deposit = gpu.encodeFloorFilmDeposit({
    parameters: makeValidParameters(),
    density: densityParams({ maxWork: 3 }),
    endpoints: publicEndpoints(gpu),
    requestBits: new Uint32Array([1, 0, 0]),
  });
  const field = gpu.encodeFloorFilmDepositField({
    depositFieldReceipt: deposit.depositFieldReceipt,
    batch: deposit.batch,
    cellSizeM: CELL,
    maxCells: 3,
    sceneId: SCENE,
    pose: POSE,
  });
  assert.equal(field.gpuIdleDirtyGate, true);
  assert.equal(field.worstCaseRebuild, 'O(samples*log(samples))');
  assert.equal(field.rebuildAlgorithm, 'stage+heapsort+reduce');
  assert.equal(field.noCpuReadback, true);
  // Host always encodes the trio; skip is GPU-side (mock does not execute WGSL).
  const fieldPasses = mock.passes.filter((p) => String(p.label || '').includes('deposit-field'));
  assert.deepEqual(
    fieldPasses.map((p) => p.pipeline?.entryPoint),
    [...FLOOR_FILM_DEPOSIT_FIELD_ENTRIES],
  );
  for (const u of [...deposit.uniforms, ...field.uniforms]) u.destroy();
  gpu.discardFloorFilmBatch(deposit.batch);

  // Upload reset: field status cleared + empty live packet seeded (forces rebuild).
  const writesBefore = mock.writes.length;
  uploadParticles(gpu, 3);
  const statusWrite = mock.writes.slice(writesBefore).find((w) => w.buffer === gpu.floorFilmFieldStatus);
  assert.ok(statusWrite);
  const statusWords = new Uint32Array(
    statusWrite.data.buffer || statusWrite.data,
    statusWrite.data.byteOffset || 0,
    FLOOR_FILM_DEPOSIT_FIELD_STATUS_BYTES / 4,
  );
  assert.ok([...statusWords].every((w) => w === 0));
  const packetWrite = mock.writes.slice(writesBefore).find((w) => w.buffer === gpu.floorFilmPacket);
  assert.ok(packetWrite);
  const seeded = new Uint32Array(packetWrite.data.buffer || packetWrite.data, packetWrite.data.byteOffset || 0, 16);
  assert.equal(seeded[0], FLOOR_FILM_PACKET_VERSION);
  assert.equal(seeded[3], 0);
  assert.equal(seeded[1], gpu.revision >>> 0);

  // Unchanged grid: still dispatches full trio (GPU gate decides dry skip).
  const deposit2 = gpu.encodeFloorFilmDeposit({
    parameters: makeValidParameters(),
    density: densityParams({ maxWork: 3 }),
    endpoints: publicEndpoints(gpu),
    requestBits: new Uint32Array([0, 0, 0]),
  });
  const fieldUnchanged = gpu.encodeFloorFilmDepositField({
    depositFieldReceipt: deposit2.depositFieldReceipt,
    batch: deposit2.batch,
    cellSizeM: CELL,
    maxCells: 3,
    sceneId: SCENE,
    pose: POSE,
  });
  assert.equal(fieldUnchanged.cellSizeM, CELL);
  assert.equal(fieldUnchanged.gpuIdleDirtyGate, true);
  for (const u of [...deposit2.uniforms, ...fieldUnchanged.uniforms]) u.destroy();
  gpu.discardFloorFilmBatch(deposit2.batch);

  // Changed grid: host packs new cellSize (WGSL skips only when live grid matches).
  const changedCell = Math.fround(0.016);
  assert.notEqual(changedCell, CELL);
  const deposit3 = gpu.encodeFloorFilmDeposit({
    parameters: makeValidParameters(),
    density: densityParams({ maxWork: 3 }),
    endpoints: publicEndpoints(gpu),
    requestBits: new Uint32Array([0, 0, 0]),
  });
  const fieldChanged = gpu.encodeFloorFilmDepositField({
    depositFieldReceipt: deposit3.depositFieldReceipt,
    batch: deposit3.batch,
    cellSizeM: changedCell,
    maxCells: 3,
    sceneId: SCENE,
    pose: POSE,
  });
  assert.equal(fieldChanged.cellSizeM, changedCell);
  const params = packFloorFilmDepositFieldParams({
    maxDeposits: 3, maxCells: 3, revision: Math.max(gpu.revision, 1),
    sceneId: SCENE, cellSizeM: changedCell, floorY: 0, particleVolumeM3: VOLUME, pose: POSE,
  });
  const floats = new Float32Array(params.buffer, params.byteOffset, params.length);
  assert.equal(floats[8], changedCell);
  for (const u of [...deposit3.uniforms, ...fieldChanged.uniforms]) u.destroy();
  gpu.discardFloorFilmBatch(deposit3.batch);
  await gpu.dispose();
});

/** CPU mirror of WGSL stage+heapsort+reduce (lexicographic iz,ix). Counts compare work. */
function stageHeapSortReduce(samples, { cellSizeM, maxCells, particleVolumeM3 }) {
  const keys = [];
  let admitted = 0;
  let compares = 0;
  for (const s of samples) {
    const ix = Math.floor(s.x / cellSizeM);
    const iz = Math.floor(s.z / cellSizeM);
    assert.equal(Math.fround(s.volumeM3), Math.fround(particleVolumeM3));
    keys.push({ ix, iz, volume: Math.fround(s.volumeM3) });
    admitted = Math.fround(admitted + Math.fround(s.volumeM3));
  }
  const less = (a, b) => {
    compares += 1;
    return (a.iz < b.iz) || (a.iz === b.iz && a.ix < b.ix);
  };
  const greater = (a, b) => less(b, a);
  const siftDown = (start, heapLen) => {
    let root = start;
    for (;;) {
      const left = root * 2 + 1;
      if (left >= heapLen) break;
      let swap = root;
      if (greater(keys[left], keys[swap])) swap = left;
      const right = left + 1;
      if (right < heapLen && greater(keys[right], keys[swap])) swap = right;
      if (swap === root) break;
      const tmp = keys[root];
      keys[root] = keys[swap];
      keys[swap] = tmp;
      root = swap;
    }
  };
  const n = keys.length;
  if (n >= 2) {
    for (let start = Math.floor(n / 2) - 1; start >= 0; start -= 1) siftDown(start, n);
    for (let end = n - 1; end >= 1; end -= 1) {
      const tmp = keys[0];
      keys[0] = keys[end];
      keys[end] = tmp;
      siftDown(0, end);
    }
  }
  const cells = [];
  let overflow = false;
  for (const keyed of keys) {
    const last = cells[cells.length - 1];
    if (last && last.ix === keyed.ix && last.iz === keyed.iz) {
      last.volume = Math.fround(last.volume + keyed.volume);
    } else {
      if (cells.length >= maxCells) {
        overflow = true;
        break;
      }
      if (last) assert.ok(less(last, keyed));
      cells.push({ ix: keyed.ix, iz: keyed.iz, volume: keyed.volume });
    }
  }
  const logn = Math.ceil(Math.log2(Math.max(n, 2)));
  // Heapsort compare budget (~O(n log n)), strictly below quadratic samples*cells.
  const compareBudget = 3 * n * logn + 16 * n;
  return { cells, admitted, compares, compareBudget, overflow, n, logn };
}

test('fresh spill stage+heapsort+reduce: dense and sparse adversarial work bounds', () => {
  assert.match(depositFieldSrc, /ffDfHeapSortKeys/);
  assert.match(depositFieldSrc, /ffDfSiftDown/);
  assert.match(depositFieldSrc, /Reduce consecutive equal keys/);
  assert.doesNotMatch(depositFieldSrc, /var found = 0xffffffffu/);

  const denseN = 64;
  const denseSamples = Array.from({ length: denseN }, () => ({
    x: Math.fround(0.001), z: Math.fround(0.002), volumeM3: VOLUME,
  }));
  const dense = stageHeapSortReduce(denseSamples, {
    cellSizeM: CELL, maxCells: 8, particleVolumeM3: VOLUME,
  });
  assert.equal(dense.overflow, false);
  assert.equal(dense.cells.length, 1);
  let denseExpected = 0;
  for (let i = 0; i < denseN; i += 1) denseExpected = Math.fround(denseExpected + VOLUME);
  assert.equal(dense.cells[0].volume, denseExpected);
  assert.equal(dense.admitted, denseExpected);
  assert.ok(dense.compares <= dense.compareBudget, `dense compares ${dense.compares} > ${dense.compareBudget}`);
  assert.ok(dense.compares < denseN * denseN, 'dense must stay under quadratic samples*cells');

  const sparseN = 64;
  const sparseSamples = Array.from({ length: sparseN }, (_, i) => ({
    x: Math.fround((i - 32) * CELL + CELL * 0.25),
    z: Math.fround(((i % 7) - 3) * CELL + CELL * 0.25),
    volumeM3: VOLUME,
  }));
  const sparse = stageHeapSortReduce(sparseSamples, {
    cellSizeM: CELL, maxCells: sparseN, particleVolumeM3: VOLUME,
  });
  assert.equal(sparse.overflow, false);
  assert.equal(sparse.cells.length, sparseN);
  for (let i = 1; i < sparse.cells.length; i += 1) {
    const a = sparse.cells[i - 1];
    const b = sparse.cells[i];
    assert.ok((a.iz < b.iz) || (a.iz === b.iz && a.ix < b.ix), 'lexicographic (iz,ix)');
  }
  assert.ok(sparse.compares <= sparse.compareBudget, `sparse compares ${sparse.compares} > ${sparse.compareBudget}`);
  // Old find+insert worst case ~ n*cells/2 with cells=n; require strict sub-quadratic budget.
  assert.ok(sparse.compareBudget < sparseN * sparseN, 'budget must be sub-quadratic in samples');
  assert.ok(sparse.compares < (sparseN * sparseN) / 2, 'sparse heapsort under half of O(samples*cells)');

  const over = stageHeapSortReduce(
    Array.from({ length: 5 }, (_, i) => ({
      x: Math.fround(i * CELL + CELL * 0.1),
      z: Math.fround(i * CELL + CELL * 0.1),
      volumeM3: VOLUME,
    })),
    { cellSizeM: CELL, maxCells: 4, particleVolumeM3: VOLUME },
  );
  assert.equal(over.overflow, true);
  assert.ok(over.cells.length <= 4);
});

test('packFloorFilmDepositFieldParams + CPU volume packet share ray ABI words', () => {
  const words = packFloorFilmDepositFieldParams({
    maxDeposits: 4,
    maxCells: 4,
    revision: 3,
    sceneId: SCENE,
    cellSizeM: CELL,
    floorY: 0,
    particleVolumeM3: VOLUME,
    pose: POSE,
  });
  assert.equal(words.byteLength, FLOOR_FILM_DEPOSIT_FIELD_PARAMS_BYTES);
  assert.equal(words[0], 4);
  assert.equal(words[2], 3);
  assert.equal(words[3], floorFilmSceneToken(SCENE));
  assert.equal(words[4], FLOOR_FILM_DEPOSIT_FIELD_ENABLE);

  const published = publishFloorFilmVolume({
    samples: [
      { id: 'a', x: Math.fround(0.001), z: Math.fround(0.002), volumeM3: VOLUME, owner: FLOOR_FILM_OWNER.COARSE },
      { id: 'b', x: Math.fround(0.001), z: Math.fround(0.002), volumeM3: VOLUME, owner: FLOOR_FILM_OWNER.COARSE },
    ],
    cellSizeM: CELL,
    maxCells: 8,
    floorY: 0,
  });
  assert.equal(published.ok, true);
  const packet = packFloorFilmThicknessPacket(published.publication, {
    revision: 3, sceneId: SCENE, pose: POSE,
  });
  const auth = authenticateFloorFilmThicknessPacketWords(packet, {
    revision: 3, sceneId: SCENE, maxCells: 8,
  });
  assert.equal(auth.ok, true);
  assert.equal(auth.cellCount, 1);
  assert.equal(packet[0], FLOOR_FILM_PACKET_VERSION);
  assert.equal(packet.byteLength, FLOOR_FILM_PACKET_BYTES);
});

test('authenticate rejects truncated / unordered packets (never current-worthy)', () => {
  const truncated = new Uint32Array(8);
  truncated[0] = 1;
  assert.equal(authenticateFloorFilmThicknessPacketWords(truncated).ok, false);

  const published = publishFloorFilmVolume({
    samples: [
      { id: 1, x: Math.fround(-1), z: Math.fround(1), volumeM3: VOLUME, owner: FLOOR_FILM_OWNER.CAP },
      { id: 2, x: Math.fround(1), z: Math.fround(-1), volumeM3: VOLUME, owner: FLOOR_FILM_OWNER.CAP },
    ],
    cellSizeM: CELL,
    maxCells: 8,
  });
  const packet = packFloorFilmThicknessPacket(published.publication, {
    revision: 1, sceneId: SCENE, pose: POSE,
  });
  // Swap two cells to break (iz,ix) order.
  const a = HEADER_SWAP(packet, 0);
  const b = HEADER_SWAP(packet, 1);
  packet.set(b, 16);
  packet.set(a, 16 + 8);
  assert.equal(authenticateFloorFilmThicknessPacketWords(packet, { revision: 1, sceneId: SCENE }).reason, 'cell-order');
});

function HEADER_SWAP(packet, cellIndex) {
  return packet.slice(16 + cellIndex * 8, 16 + cellIndex * 8 + 8);
}

test('opt-in deposit-field allocates packet/status and encodes after deposit on owned batch', async () => {
  const mock = makeMockDevice();
  const gpu = await createFieldGpu(mock, { depositCapacity: 3 });
  assert.equal(gpu.floorFilmDepositField, true);
  assert.ok(gpu.floorFilmPacket);
  assert.equal(gpu.floorFilmPacket.size, FLOOR_FILM_PACKET_BYTES);
  assert.equal(gpu.floorFilmFieldStatus.size, FLOOR_FILM_DEPOSIT_FIELD_STATUS_BYTES);
  assert.ok(mock.modules.some((m) => m.label === 'liquid-floor-film-deposit-field-module'));
  assert.equal(mock.layouts.find((l) => l.label === 'liquid-floor-film-deposit-field-bgl').entries.length, 7);

  uploadParticles(gpu, 3);
  const deposit = gpu.encodeFloorFilmDeposit({
    parameters: makeValidParameters(),
    density: densityParams({ maxWork: 3 }),
    endpoints: publicEndpoints(gpu),
    requestBits: new Uint32Array([1, 1, 0]),
  });
  assertOpaqueBatchHandle(deposit.batch);
  assert.equal(deposit.depositFieldReceipt.kind, FLOOR_FILM_DEPOSIT_FIELD_RECEIPT_KIND);

  const field = gpu.encodeFloorFilmDepositField({
    depositFieldReceipt: deposit.depositFieldReceipt,
    batch: deposit.batch,
    cellSizeM: CELL,
    maxCells: 3,
    sceneId: SCENE,
    pose: POSE,
  });
  assert.equal(field.batch, deposit.batch);
  assert.equal(field.packet, gpu.floorFilmPacket);
  assert.equal(field.marksCurrentOnlyAfterPublish, true);
  assert.equal(field.noCpuReadback, true);
  assert.match(field.rayAbi, /liquid-floor-film-ray/);

  const fieldPasses = mock.passes.filter((p) => String(p.label || '').includes('deposit-field'));
  assert.deepEqual(
    fieldPasses.map((p) => p.pipeline?.entryPoint),
    [...FLOOR_FILM_DEPOSIT_FIELD_ENTRIES],
  );
  // Deposit passes precede field passes on the same private encoder.
  const owned = mock.encoders.find((e) => e.label === 'liquid-floor-film-owned-batch');
  assert.ok(owned);
  const labels = owned.passes.map((p) => p.label);
  const depositIdx = labels.findIndex((l) => l === 'liquid-floor-film-deposit-stage');
  const clearIdx = labels.findIndex((l) => l === 'liquid-floor-film-deposit-field-clear');
  const buildIdx = labels.findIndex((l) => l === 'liquid-floor-film-deposit-field-build');
  const publishIdx = labels.findIndex((l) => l === 'liquid-floor-film-deposit-field-publish');
  assert.ok(depositIdx >= 0 && clearIdx > depositIdx);
  assert.ok(buildIdx === clearIdx + 1 && publishIdx === buildIdx + 1);

  assert.throws(
    () => gpu.encodeFloorFilmDepositField({
      depositFieldReceipt: deposit.depositFieldReceipt,
      cellSizeM: CELL,
      maxCells: 3,
      sceneId: SCENE,
      pose: POSE,
    }),
    /stale or replayed floor-film deposit-field receipt|missing/,
  );

  for (const u of [...deposit.uniforms, ...field.uniforms]) u.destroy();
  gpu.discardFloorFilmBatch(deposit.batch);
  await gpu.dispose();
});

test('field encode rejects without deposit receipt / without opt-in; no encoder on handle', async () => {
  const mock = makeMockDevice();
  const gpu = await createFieldGpu(mock);
  uploadParticles(gpu, 2);
  assert.throws(
    () => gpu.encodeFloorFilmDepositField({
      cellSizeM: CELL, maxCells: 2, sceneId: SCENE, pose: POSE,
    }),
    /no pending floor-film encoder batch|receipt missing/,
  );

  const depositOnly = await createLiquidFluidGpu(mock.device, {
    contact: contactSrc, motion: motionSrc, density: densitySrc, frame: frameSrc, deposit: depositSrc,
  }, {
    capacity: 2, bucketCount: 4, bufferUsage: USAGE,
    floorContactEvidence: true, floorFilmDeposit: true, particleVolumeM3: VOLUME,
  });
  uploadParticles(depositOnly, 2);
  const encoded = depositOnly.encodeFloorFilmDeposit({
    parameters: makeValidParameters(),
    density: densityParams({ maxWork: 2 }),
    endpoints: publicEndpoints(depositOnly),
  });
  assert.equal(encoded.depositFieldReceipt, null);
  assert.equal(depositOnly.floorFilmDepositField, false);
  assert.throws(
    () => depositOnly.encodeFloorFilmDepositField({
      depositFieldReceipt: { kind: FLOOR_FILM_DEPOSIT_FIELD_RECEIPT_KIND },
      cellSizeM: CELL, maxCells: 2, sceneId: SCENE, pose: POSE,
    }),
    /floorFilmDepositField opt-in required/,
  );
  assertOpaqueBatchHandle(encoded.batch);
  for (const u of encoded.uniforms) u.destroy();
  depositOnly.discardFloorFilmBatch(encoded.batch);
  await depositOnly.dispose();
  await gpu.dispose();
});

test('host volume cases: single/merged cells conserved; out-of-domain metrics reject', () => {
  const single = publishFloorFilmVolume({
    samples: [{ id: 's', x: Math.fround(0.002), z: Math.fround(0.003), volumeM3: VOLUME, owner: FLOOR_FILM_OWNER.COARSE }],
    cellSizeM: CELL,
    maxCells: 4,
  });
  assert.equal(single.ok, true);
  assert.equal(single.publication.cells[0].areaM2 * single.publication.cells[0].thicknessM, VOLUME);

  const merged = publishFloorFilmVolume({
    samples: [
      { id: 'a', x: Math.fround(0.001), z: Math.fround(0.001), volumeM3: VOLUME, owner: FLOOR_FILM_OWNER.COARSE },
      { id: 'b', x: Math.fround(0.002), z: Math.fround(0.001), volumeM3: VOLUME, owner: FLOOR_FILM_OWNER.COARSE },
    ],
    cellSizeM: CELL,
    maxCells: 4,
  });
  assert.equal(merged.ok, true);
  assert.equal(merged.publication.cellCount, 1);
  assert.equal(merged.publication.admittedVolumeM3, 2 * VOLUME);

  assert.throws(
    () => packFloorFilmDepositFieldParams({
      maxDeposits: 2, maxCells: 2, revision: 1, sceneId: SCENE,
      cellSizeM: Math.fround(1e40), floorY: 0, particleVolumeM3: VOLUME, pose: POSE,
    }),
    /cellSizeM/,
  );
  assert.throws(
    () => packFloorFilmDepositFieldParams({
      maxDeposits: 2, maxCells: 2, revision: 1, sceneId: SCENE,
      cellSizeM: CELL, floorY: 0, particleVolumeM3: 2, pose: POSE,
    }),
    /particleVolumeM3/,
  );
  assert.equal(FLOOR_FILM_DEPOSIT_FIELD_STATUS_CURRENT, 7);
});

test('createFloorFilmDepositField requires depositField source; upload seeds empty live packet', async () => {
  const mock = makeMockDevice();
  await assert.rejects(
    () => createLiquidFluidGpu(mock.device, {
      contact: contactSrc, motion: motionSrc, density: densitySrc, frame: frameSrc, deposit: depositSrc,
    }, {
      capacity: 2, bucketCount: 4, bufferUsage: USAGE,
      floorContactEvidence: true, floorFilmDeposit: true, floorFilmDepositField: true,
      particleVolumeM3: VOLUME,
    }),
    /depositField WGSL/,
  );
  const gpu = await createFieldGpu(mock, { capacity: 2, depositCapacity: 2 });
  const before = mock.writes.length;
  uploadParticles(gpu, 2);
  assert.ok(mock.writes.slice(before).some((w) => w.buffer === gpu.floorFilmFieldStatus));
  const packetWrite = mock.writes.slice(before).find((w) => w.buffer === gpu.floorFilmPacket);
  assert.ok(packetWrite);
  const seeded = new Uint32Array(packetWrite.data.buffer || packetWrite.data, packetWrite.data.byteOffset || 0, 16);
  assert.equal(seeded[0], FLOOR_FILM_PACKET_VERSION);
  assert.equal(seeded[3], 0);
  await gpu.dispose();
});

test('retention→requestBits: only retain; absent policy is all-zero (no fixture deposits)', () => {
  const empty = packFloorFilmDepositRequestBitsFromRetention(null, 4);
  assert.deepEqual([...empty], [0, 0, 0, 0]);
  const bits = packFloorFilmDepositRequestBitsFromRetention({
    decisions: [
      { particleIndex: 1, disposition: 'retain' },
      { particleIndex: 3, disposition: 'bounce' },
      { particleIndex: 0, disposition: 'in-flight' },
    ],
  }, 4);
  assert.deepEqual([...bits], [0, 1, 0, 0]);
  assert.throws(
    () => packFloorFilmDepositRequestBitsFromRetention({
      decisions: [{ particleIndex: 9, disposition: 'retain' }],
    }, 4),
    /out of bounds/,
  );
  const emptyPacket = packEmptyFloorFilmThicknessPacket({
    revision: 2, sceneId: SCENE, cellSizeM: CELL, floorY: 0, maxCells: 4, pose: POSE,
  });
  assert.equal(authenticateFloorFilmThicknessPacketWords(emptyPacket, { revision: 2, sceneId: SCENE }).ok, true);
  assert.equal(emptyPacket[3], 0);
});

test('scene opt-in encodeFloorFilmSceneFrame: hands off gameplay settle policy; optic bind accepts live packet', async () => {
  const mock = makeMockDevice();
  const gpu = await createFieldGpu(mock, { capacity: 3, depositCapacity: 3, floorFilmScene: true });
  assert.equal(gpu.floorFilmScene, true);
  assert.equal(gpu.floorFilmGameplayRetention, true);
  assert.equal(gpu.floorFilmGameplayRetentionPolicy.kind, FLOOR_FILM_GAMEPLAY_RETENTION_KIND);
  assert.equal(gpu.floorFilmSettleSpeedThresholdMps, FLOOR_FILM_SETTLE_SPEED_THRESHOLD_MPS);
  uploadParticles(gpu, 3);
  const encoded = gpu.encodeFloorFilmSceneFrame(
    [makeValidParameters()],
    densityParams({ maxWork: 3 }),
    { sceneId: SCENE, pose: POSE, cellSizeM: CELL, floorY: 0 },
  );
  assert.equal(encoded.requestBitsAbsentMeansZero, true);
  assert.equal(encoded.noFixtureDeposits, true);
  assert.equal(encoded.gameplayRetention, true);
  assert.equal(encoded.noHostReadback, true);
  assert.equal(encoded.retentionPolicy.kind, FLOOR_FILM_GAMEPLAY_RETENTION_KIND);
  assert.equal(encoded.retentionPolicy.settleSpeedUnits, 'm/s');
  assert.ok(encoded.deposit.flags & FLOOR_FILM_DEPOSIT_GAMEPLAY_RETENTION);
  assert.ok(encoded.field);
  assert.equal(encoded.floorFilmPacket, gpu.floorFilmPacket);
  assertOpaqueBatchHandle(encoded.batch);
  // Default path without scene/gameplay still requires explicit bits — producer is selective.
  const mixed = produceFloorFilmGameplayRetention({
    floorY: 0,
    groundedMaxLocalY: 0.02,
    settleSpeedThresholdMps: 0.05,
    particleVolumeM3: VOLUME,
    samples: [
      { particleIndex: 0, floorContact: true, y: 0.01, vx: 0, vy: 0, vz: 0 },
      { particleIndex: 1, floorContact: true, y: 0.01, vx: 0, vy: 0.4, vz: 0 },
      { particleIndex: 2, floorContact: false, y: 0.2, vx: 0, vy: 0, vz: 0 },
    ],
  });
  assert.equal(mixed.retainedCount, 1);
  assert.notEqual(mixed.retainedCount, mixed.decisions.length);
  gpu.submitFloorFilmBatch(encoded.batch, encoded.uniforms);

  const field = { size: 128, usage: USAGE.STORAGE };
  const status = { size: 32, usage: USAGE.STORAGE };
  const components = { size: 8194 * 16, usage: USAGE.STORAGE };
  const view = await createGlassLiquidView(mock.device, field, '@vertex fn vsMain() -> @builtin(position) vec4f { return vec4f(0.0); }\n@fragment fn fsMain() -> @location(0) vec4f { return vec4f(0.0); }', 'rgba8unorm', {
    surfaceModel: 'sparse-geometric',
    analyticCaps: true,
    status,
    components,
    sceneFloorFilmPacket: gpu.floorFilmPacket,
    sceneFloorFilmFieldStatus: gpu.floorFilmFieldStatus,
  });
  assert.ok(view);
  await view.dispose();
  await gpu.dispose();
});

test('floorFilmScene create requires deposit+field; scene and QA optic binders are exclusive', async () => {
  const mock = makeMockDevice();
  await assert.rejects(
    () => createLiquidFluidGpu(mock.device, {
      contact: contactSrc, motion: motionSrc, density: densitySrc, frame: frameSrc, deposit: depositSrc,
    }, {
      capacity: 2, bucketCount: 4, bufferUsage: USAGE,
      floorContactEvidence: true, floorFilmDeposit: true, floorFilmScene: true, particleVolumeM3: VOLUME,
    }),
    /floorFilmScene requires floorFilmDeposit and floorFilmDepositField/,
  );
  const field = { size: 128, usage: USAGE.STORAGE };
  const status = { size: 32, usage: USAGE.STORAGE };
  const components = { size: 8194 * 16, usage: USAGE.STORAGE };
  const film = { size: FLOOR_FILM_PACKET_BYTES, usage: USAGE.STORAGE };
  const filmStatus = { size: FLOOR_FILM_DEPOSIT_FIELD_STATUS_BYTES, usage: USAGE.STORAGE };
  await assert.rejects(
    () => createGlassLiquidView(mock.device, field, 'fn vsMain(){}\nfn fsMain(){}', 'rgba8unorm', {
      surfaceModel: 'sparse-geometric', analyticCaps: true, status, components,
      sceneFloorFilmPacket: film,
      sceneFloorFilmFieldStatus: filmStatus,
      qaFloorFilmSnapshot: { film, field, caps: components, renderStatus: status, revision: 1 },
    }),
    /mutually exclusive/,
  );
  await assert.rejects(
    () => createGlassLiquidView(mock.device, field, 'fn vsMain(){}\nfn fsMain(){}', 'rgba8unorm', {
      surfaceModel: 'sparse-geometric', analyticCaps: true, status, components,
      sceneFloorFilmPacket: film,
    }),
    /packet and deposit-field status/,
  );
});

const validatorPath = process.env.AIR_WGSL_VALIDATOR
  || (existsSync('D:/Air-QA-Temp-20261120/archived-rust-target-rocket-world-release/debug/wgsl-validate.exe')
    ? 'D:/Air-QA-Temp-20261120/archived-rust-target-rocket-world-release/debug/wgsl-validate.exe'
    : (existsSync(fileURLToPath(new URL('../.air-agents/validate-wgsl-cpu.exe', import.meta.url)))
      ? fileURLToPath(new URL('../.air-agents/validate-wgsl-cpu.exe', import.meta.url))
      : null));

test('optional Naga: deposit-field module only; not GPU/visual acceptance', {
  skip: validatorPath ? false : 'AIR_WGSL_VALIDATOR / archived wgsl-validate absent',
}, () => {
  const result = spawnSync(validatorPath, [], {
    input: depositFieldSrc, encoding: 'utf8', timeout: 30000,
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
