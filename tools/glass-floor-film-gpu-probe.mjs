/**
 * Headless Dawn floor-film GPU witness (QA).
 * One owned Dawn lifetime, one bounded stage→handoff→readback→optional optics
 * sequence covering no-transfer then partial-transfer. Not pour/FPS acceptance.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { assembleLiquidSparseSupport } from '../engine/water/liquid-sparse-source.mjs';
import { assembleLiquidSparseGeometric } from '../engine/water/liquid-sparse-geometric-source.mjs';
import { createLiquidGeometricSpec } from '../engine/water/geometric-field.mjs';
import {
  commitFloorFilmTransfer,
  FLOOR_FILM_TRANSFER_OWNER,
} from '../engine/water/floor-film-transfer.mjs';
import { publishFloorFilmVolume } from '../engine/water/floor-film-volume.mjs';
import { createMassCapSideWGSL } from '../engine/water/mass-cap-side-source.mjs';
import { createComponentCapViewSource } from '../engine/water/component-cap-view-source.mjs';
import { packGlassViewCamera } from '../engine/game/glass-view-camera.mjs';
import { createGlassLiquidScene } from '../engine/game/glass-liquid-scene.mjs';
import { createLiquidSparseSurfaceGpu } from '../rhi/liquid-sparse-surface-gpu.mjs';
import { createGlassLiquidView } from '../rhi/glass-liquid-view.mjs';
import {
  FLOOR_FILM_RENDER_STATUS_BYTES,
  FLOOR_FILM_STATUS_BYTES,
} from '../rhi/liquid-floor-film-publication-gpu.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { dawnCreateOptions } from './dawn-capture-compile.mjs';

const f32 = Math.fround;
const EXPECTED_HEAD = 'daefedb6c42669448fec7e58c2e1820cdbee1f11';
const DEFAULT_DAWN =
  'C:/Users/f-sai/.codex/worktrees/packed-light-shadow-release/gl/.air-agents/dawn-node-062/node_modules/webgpu/index.js';
const DEFAULT_OUTPUT = 'D:/Air-QA-Temp-20261120/film-first-frame-real-gpu';
const SCENE_ID = 'lab-glass';
const POSE = Object.freeze({ x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 });
const COUNT = 3;
const CELL_SIZE_M = f32(0.008);
const PARTICLE_VOLUME_M3 = 0.008 ** 3;

/** Deterministic floor-near particles (local metres). Index 2 is the authorized partial transfer. */
export const FLOOR_FILM_PROBE_PARTICLES = Object.freeze([
  Object.freeze({ id: 'p0', x: f32(0.02), y: f32(0.02), z: f32(0.02) }),
  Object.freeze({ id: 'p1', x: f32(0.03), y: f32(0.02), z: f32(0.02) }),
  Object.freeze({ id: 'p2', x: f32(0.06), y: f32(0.02), z: f32(0.02) }),
]);

export const FLOOR_FILM_PROBE_PARTIAL_INDEX = 2;

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function writeArtifact(dir, name, data) {
  const path = join(dir, name);
  writeFileSync(path, data, { flag: 'wx' });
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
  return { name, bytes: buf.length, sha256: sha256(buf) };
}

function loadWgsl(name) {
  return readFileSync(new URL(`../shaders/compute/${name}.wgsl`, import.meta.url), 'utf8');
}

function loadGlassViewWgsl({ floorFilmOptics = false } = {}) {
  const context = { window: { EngineShaderChunks: {} } };
  vm.createContext(context);
  for (const name of ['ray-liquid.js', 'ray-liquid-sparse.js', 'glass-liquid-view.js']) {
    vm.runInContext(
      readFileSync(new URL(`../shaders/webgpu/${name}`, import.meta.url), 'utf8'),
      context,
    );
  }
  const capReader =
    `${loadWgsl('liquid-mass-cap')}\n${loadWgsl('liquid-mass-cap-ray')}\n`
    + `${createMassCapSideWGSL()}\n${createComponentCapViewSource()}`;
  const filmReader = floorFilmOptics
    ? loadWgsl('liquid-floor-film-ray')
    : undefined;
  return context.window.EngineShaderChunks.webgpuRay.createGlassLiquidViewWGSL({
    surfaceModel: 'sparse-geometric',
    analyticCaps: true,
    capReaderSource: capReader,
    floorFilmOptics,
    floorFilmReaderSource: filmReader,
  });
}

export function assembleFloorFilmProbeSources() {
  const topology = assembleLiquidSparseSupport(
    loadWgsl('liquid-sparse-support'),
    loadWgsl('liquid-surface'),
  );
  const geometric = assembleLiquidSparseGeometric(
    loadWgsl('liquid-sparse-geometric'),
    loadWgsl('liquid-geometric-field'),
  );
  return Object.freeze({
    topology,
    geometric,
    isolation: loadWgsl('liquid-isolated-components'),
    joint: loadWgsl('liquid-joint-publication'),
    tags: loadWgsl('liquid-component-tags'),
    caps: `${loadWgsl('liquid-mass-cap')}\n${loadWgsl('liquid-component-caps')}`,
    filmMask: loadWgsl('liquid-floor-film-mask'),
  });
}

export function buildFloorFilmProbeCases() {
  const volume = PARTICLE_VOLUME_M3;
  const coarseSamples = FLOOR_FILM_PROBE_PARTICLES.map((p) => ({
    id: p.id,
    x: p.x,
    z: p.z,
    volumeM3: volume,
    owner: FLOOR_FILM_TRANSFER_OWNER.COARSE,
  }));
  const emptyFilm = publishFloorFilmVolume({
    cellSizeM: CELL_SIZE_M,
    maxCells: 16,
    floorY: 0,
    samples: [],
  });
  assert.equal(emptyFilm.ok, true);

  const noTransfer = commitFloorFilmTransfer({
    revision: 1,
    sceneId: SCENE_ID,
    pose: POSE,
    cellSizeM: CELL_SIZE_M,
    maxCells: 16,
    floorY: 0,
    coarse: { revision: 1, sceneId: SCENE_ID, pose: POSE, samples: coarseSamples },
    cap: { revision: 1, sceneId: SCENE_ID, pose: POSE, samples: [] },
    film: { revision: 1, sceneId: SCENE_ID, pose: POSE, samples: [] },
    eligibleTransfers: [],
  });
  assert.equal(noTransfer.ok, true, noTransfer.reason);
  assert.equal(noTransfer.ledger.transferred.count, 0);

  const partial = commitFloorFilmTransfer({
    revision: 2,
    sceneId: SCENE_ID,
    pose: POSE,
    cellSizeM: CELL_SIZE_M,
    maxCells: 16,
    floorY: 0,
    coarse: { revision: 2, sceneId: SCENE_ID, pose: POSE, samples: coarseSamples },
    cap: { revision: 2, sceneId: SCENE_ID, pose: POSE, samples: [] },
    film: { revision: 2, sceneId: SCENE_ID, pose: POSE, samples: [] },
    eligibleTransfers: [
      { id: FLOOR_FILM_PROBE_PARTICLES[FLOOR_FILM_PROBE_PARTIAL_INDEX].id, from: FLOOR_FILM_TRANSFER_OWNER.COARSE },
    ],
  });
  assert.equal(partial.ok, true, partial.reason);
  assert.equal(partial.ledger.transferred.count, 1);
  assert.deepEqual([...partial.ledger.transferred.ids], [
    FLOOR_FILM_PROBE_PARTICLES[FLOOR_FILM_PROBE_PARTIAL_INDEX].id,
  ]);

  return Object.freeze({
    noTransfer: Object.freeze({
      name: 'no-transfer',
      revision: 1,
      maskCount: 0,
      transferIndices: Object.freeze([]),
      publication: noTransfer.ledger.film.publication ?? emptyFilm.publication,
      ledger: noTransfer.ledger,
    }),
    partialTransfer: Object.freeze({
      name: 'partial-transfer',
      revision: 2,
      maskCount: 1,
      transferIndices: Object.freeze([FLOOR_FILM_PROBE_PARTIAL_INDEX]),
      publication: partial.ledger.film.publication,
      ledger: partial.ledger,
    }),
  });
}

/** Documented mask request identity only — never forges joint success lanes. */
export function packFilmStatusIdentity({ count, revision, maskCount }) {
  const words = new Uint32Array(FLOOR_FILM_STATUS_BYTES / 4);
  words[0] = 0;
  words[1] = count >>> 0;
  words[2] = revision >>> 0;
  words[3] = maskCount >>> 0;
  return words;
}

export function parseFloorFilmProbeArgs(argv) {
  const dawn = argv[0] ?? DEFAULT_DAWN;
  const output = argv[1] ?? DEFAULT_OUTPUT;
  const backend = argv[2] ?? 'd3d12';
  assert.ok(isAbsolute(dawn) && basename(dawn) === 'index.js', 'absolute webgpu index.js required');
  assert.ok(isAbsolute(output), 'absolute output directory required');
  assert.ok(['d3d12', 'vulkan'].includes(backend), 'backend must be d3d12|vulkan');
  return Object.freeze({ dawn, output, backend, expectedHead: EXPECTED_HEAD });
}

async function mapCopy(device, src, size, label) {
  const read = device.createBuffer({
    size,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    label,
  });
  const encoder = device.createCommandEncoder({ label: `${label}-copy` });
  encoder.copyBufferToBuffer(src, 0, read, 0, size);
  device.queue.submit([encoder.finish()]);
  await device.queue.onSubmittedWorkDone();
  await read.mapAsync(GPUMapMode.READ);
  const bytes = Buffer.from(new Uint8Array(read.getMappedRange()));
  read.unmap();
  read.destroy();
  return bytes;
}

async function runCase(device, surface, positions, vessel, caseSpec, errors) {
  const indices = device.createBuffer({
    size: Math.max(16, caseSpec.maskCount * 4 || 16),
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
    label: `film-indices-${caseSpec.name}`,
  });
  const status = device.createBuffer({
    size: FLOOR_FILM_STATUS_BYTES,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
    label: `film-status-${caseSpec.name}`,
  });
  if (caseSpec.maskCount > 0) {
    device.queue.writeBuffer(indices, 0, new Uint32Array(caseSpec.transferIndices));
  }
  // Documented request identity for mask validation (count/revision/maskCount).
  device.queue.writeBuffer(
    status,
    0,
    packFilmStatusIdentity({ count: COUNT, revision: caseSpec.revision, maskCount: caseSpec.maskCount }),
  );

  const staged = surface.stageFloorFilmCoarseCap(positions, COUNT, vessel, {
    indices,
    status,
    revision: caseSpec.revision,
    maskCount: caseSpec.maskCount,
    sceneId: SCENE_ID,
    pose: POSE,
  });
  await staged.completion;
  assert.equal(errors.length, 0, `staging errors ${caseSpec.name}: ${errors.join('; ')}`);

  const handoff = await surface.handoffFloorFilmPublication(staged, {
    publication: caseSpec.publication,
  });
  assert.equal(handoff.ok, true, `${caseSpec.name} handoff: ${handoff.reason}`);
  const accepted = handoff.commit();

  const renderStatus = await mapCopy(
    device,
    accepted.renderStatus,
    FLOOR_FILM_RENDER_STATUS_BYTES,
    `render-status-${caseSpec.name}`,
  );
  const renderWords = new Uint32Array(
    renderStatus.buffer,
    renderStatus.byteOffset,
    FLOOR_FILM_RENDER_STATUS_BYTES / 4,
  );
  const fieldBytes = await mapCopy(device, accepted.field, accepted.fieldBytes, `field-${caseSpec.name}`);
  const capsBytes = await mapCopy(device, accepted.caps, accepted.capBytes, `caps-${caseSpec.name}`);
  const filmBytes = await mapCopy(device, accepted.film, accepted.filmBytes, `film-${caseSpec.name}`);
  const filmWords = new Uint32Array(filmBytes.buffer, filmBytes.byteOffset, filmBytes.byteLength / 4);
  const fieldHeader = new Uint32Array(fieldBytes.buffer, fieldBytes.byteOffset, 4);
  const capsHeader = new Uint32Array(capsBytes.buffer, capsBytes.byteOffset, 4);

  assert.equal(renderWords[0], 0, `${caseSpec.name} joint fail bit`);
  assert.equal(renderWords[5], caseSpec.revision >>> 0, `${caseSpec.name} joint revision`);
  assert.equal(renderWords[7], 1, `${caseSpec.name} joint admitted`);
  assert.equal(fieldHeader[0], 3, `${caseSpec.name} sparse field version`);
  assert.equal(filmWords[0], 1, `${caseSpec.name} film packet version`);
  assert.equal(filmWords[1], caseSpec.revision >>> 0, `${caseSpec.name} film packet revision`);
  assert.equal(filmWords[3], caseSpec.publication.cellCount >>> 0, `${caseSpec.name} film cellCount`);

  indices.destroy();
  status.destroy();

  return Object.freeze({
    name: caseSpec.name,
    revision: caseSpec.revision,
    maskCount: caseSpec.maskCount,
    transferIndices: [...caseSpec.transferIndices],
    jointStatus: [...renderWords],
    fieldHeader: [...fieldHeader],
    capsHeader: [...capsHeader],
    filmHeader: [...filmWords.subarray(0, 16)],
    filmCellCount: filmWords[3] >>> 0,
    fieldSha256: sha256(fieldBytes),
    capsSha256: sha256(capsBytes),
    filmSha256: sha256(filmBytes),
    renderStatusSha256: sha256(renderStatus),
    accepted,
    fieldBytes,
    capsBytes,
    filmBytes,
    renderStatus,
  });
}

async function renderOpticFrame(device, snapshot, errors) {
  const source = loadGlassViewWgsl({ floorFilmOptics: true });
  const view = await createGlassLiquidView(device, snapshot.field, source, 'rgba8unorm', {
    surfaceModel: 'sparse-geometric',
    status: snapshot.renderStatus,
    components: snapshot.caps,
    analyticCaps: true,
    qaFloorFilmSnapshot: snapshot,
  });
  const width = 32;
  const height = 24;
  const texture = device.createTexture({
    size: { width, height },
    format: 'rgba8unorm',
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    label: 'floor-film-optic-offscreen',
  });
  const scene = createGlassLiquidScene({ floorY: 0 });
  const camera = packGlassViewCamera(scene, width / height);
  const drawn = view.draw(texture.createView(), camera);
  await drawn.completion;
  assert.equal(errors.length, 0, `optics errors: ${errors.join('; ')}`);

  const rowBytes = Math.ceil((width * 4) / 256) * 256;
  const read = device.createBuffer({
    size: rowBytes * height,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    label: 'floor-film-optic-readback',
  });
  const encoder = device.createCommandEncoder({ label: 'floor-film-optic-copy' });
  encoder.copyTextureToBuffer(
    { texture },
    { buffer: read, bytesPerRow: rowBytes, rowsPerImage: height },
    { width, height, depthOrArrayLayers: 1 },
  );
  device.queue.submit([encoder.finish()]);
  await device.queue.onSubmittedWorkDone();
  await read.mapAsync(GPUMapMode.READ);
  const raw = Buffer.from(new Uint8Array(read.getMappedRange()));
  read.unmap();
  read.destroy();
  texture.destroy();
  await view.dispose();

  // Unpack tightly for artifact (drop row padding).
  const rgba = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    raw.copy(rgba, y * width * 4, y * rowBytes, y * rowBytes + width * 4);
  }
  let nonzero = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i] | rgba[i + 1] | rgba[i + 2] | rgba[i + 3]) nonzero++;
  }
  return Object.freeze({
    width,
    height,
    bytesPerPixel: 4,
    nonzeroPixels: nonzero,
    rgba,
    sourceSha256: sha256(Buffer.from(source)),
  });
}

export async function runFloorFilmGpuWitness(options = {}) {
  const cfg = parseFloorFilmProbeArgs([
    options.dawn ?? DEFAULT_DAWN,
    options.output ?? DEFAULT_OUTPUT,
    options.backend ?? 'd3d12',
  ]);
  if (!existsSync(cfg.dawn)) {
    return Object.freeze({
      ok: false,
      reason: 'dawn-webgpu-missing',
      dawn: cfg.dawn,
      expectedHead: cfg.expectedHead,
      gpu: false,
      image: false,
      fps: null,
    });
  }
  if (existsSync(cfg.output)) {
    return Object.freeze({
      ok: false,
      reason: 'output-exists',
      output: cfg.output,
      expectedHead: cfg.expectedHead,
      gpu: false,
      image: false,
      fps: null,
    });
  }
  mkdirSync(cfg.output, { recursive: true });
  const cases = buildFloorFilmProbeCases();
  const sources = assembleFloorFilmProbeSources();
  const geometry = createLiquidGeometricSpec({
    influenceM: 0.016,
    particleVolumeM3: PARTICLE_VOLUME_M3,
  });
  const sparseOptions = {
    pitch: 0.008,
    tileCells: 8,
    tileCapacity: 128,
    nodeCapacity: 65536,
    referenceCapacity: 1024,
    geometry,
    isolatedComponents: true,
    excludeIsolatedComponents: true,
    analyticCaps: true,
    floorY: 0,
    stageFloorFilmExclusions: true,
    floorFilmPublication: true,
  };

  const api = await import(pathToFileURL(cfg.dawn).href);
  Object.assign(globalThis, api.globals);

  const result = await withDawnRuntime(api.create(dawnCreateOptions(cfg.backend)), async (gpu) => {
    const adapter = await gpu.requestAdapter({
      forceFallbackAdapter: false,
      powerPreference: 'high-performance',
    });
    assert.ok(adapter && adapter.info?.isFallbackAdapter === false, 'hardware Dawn adapter required');
    const device = await adapter.requestDevice();
    const errors = [];
    let closed = false;
    const onError = (e) => errors.push(String(e.error?.message ?? e.error));
    device.addEventListener('uncapturederror', onError);
    const lost = device.lost.then((info) => {
      if (!(closed && info.reason === 'destroyed')) {
        errors.push(`Device lost: ${info.reason}: ${info.message}`);
      }
    });

    let surface;
    const owned = [];
    const own = (b) => {
      owned.push(b);
      return b;
    };
    try {
      device.pushErrorScope('validation');
      surface = await createLiquidSparseSurfaceGpu(device, sources, sparseOptions);
      const scopeErr = await device.popErrorScope();
      if (scopeErr) throw Error(`surface create validation: ${scopeErr.message}`);

      const positionData = new Float32Array(COUNT * 4);
      for (let i = 0; i < COUNT; i++) {
        const p = FLOOR_FILM_PROBE_PARTICLES[i];
        positionData.set([p.x, p.y, p.z, 1], i * 4);
      }
      const positions = own(device.createBuffer({
        size: positionData.byteLength,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
        label: 'floor-film-probe-positions',
        mappedAtCreation: true,
      }));
      new Float32Array(positions.getMappedRange()).set(positionData);
      positions.unmap();
      const vessel = own(device.createBuffer({
        size: 48,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
        label: 'floor-film-probe-vessel',
        mappedAtCreation: true,
      }));
      new Float32Array(vessel.getMappedRange()).set([0, 0, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0]);
      vessel.unmap();

      // Single owned dispatch sequence: no-transfer then partial-transfer.
      const noTransfer = await runCase(device, surface, positions, vessel, cases.noTransfer, errors);
      const partialTransfer = await runCase(
        device,
        surface,
        positions,
        vessel,
        cases.partialTransfer,
        errors,
      );

      let optics = null;
      try {
        optics = await renderOpticFrame(device, partialTransfer.accepted, errors);
      } catch (error) {
        optics = Object.freeze({
          ok: false,
          reason: String(error?.message ?? error),
        });
      }

      assert.equal(errors.length, 0, `uncaptured: ${errors.join('; ')}`);
      assert.equal(noTransfer.filmCellCount, 0);
      assert.equal(partialTransfer.filmCellCount, cases.partialTransfer.publication.cellCount);
      assert.ok(partialTransfer.filmCellCount >= 1, 'partial transfer must publish film cells');

      const pins = {};
      pins['cases.json'] = writeArtifact(
        cfg.output,
        'cases.json',
        Buffer.from(JSON.stringify({
          expectedHead: cfg.expectedHead,
          particles: FLOOR_FILM_PROBE_PARTICLES,
          noTransfer: {
            revision: noTransfer.revision,
            maskCount: noTransfer.maskCount,
            jointStatus: noTransfer.jointStatus,
            filmCellCount: noTransfer.filmCellCount,
            fieldSha256: noTransfer.fieldSha256,
            capsSha256: noTransfer.capsSha256,
            filmSha256: noTransfer.filmSha256,
            renderStatusSha256: noTransfer.renderStatusSha256,
          },
          partialTransfer: {
            revision: partialTransfer.revision,
            maskCount: partialTransfer.maskCount,
            transferIndices: partialTransfer.transferIndices,
            jointStatus: partialTransfer.jointStatus,
            filmCellCount: partialTransfer.filmCellCount,
            fieldSha256: partialTransfer.fieldSha256,
            capsSha256: partialTransfer.capsSha256,
            filmSha256: partialTransfer.filmSha256,
            renderStatusSha256: partialTransfer.renderStatusSha256,
          },
        }, null, 2)),
      );
      pins['no-transfer-field.bin'] = writeArtifact(cfg.output, 'no-transfer-field.bin', noTransfer.fieldBytes);
      pins['no-transfer-caps.bin'] = writeArtifact(cfg.output, 'no-transfer-caps.bin', noTransfer.capsBytes);
      pins['no-transfer-film.bin'] = writeArtifact(cfg.output, 'no-transfer-film.bin', noTransfer.filmBytes);
      pins['no-transfer-joint-status.bin'] = writeArtifact(
        cfg.output,
        'no-transfer-joint-status.bin',
        noTransfer.renderStatus,
      );
      pins['partial-transfer-field.bin'] = writeArtifact(
        cfg.output,
        'partial-transfer-field.bin',
        partialTransfer.fieldBytes,
      );
      pins['partial-transfer-caps.bin'] = writeArtifact(
        cfg.output,
        'partial-transfer-caps.bin',
        partialTransfer.capsBytes,
      );
      pins['partial-transfer-film.bin'] = writeArtifact(
        cfg.output,
        'partial-transfer-film.bin',
        partialTransfer.filmBytes,
      );
      pins['partial-transfer-joint-status.bin'] = writeArtifact(
        cfg.output,
        'partial-transfer-joint-status.bin',
        partialTransfer.renderStatus,
      );

      let opticsOk = false;
      if (optics?.rgba) {
        pins['optic-frame.rgba'] = writeArtifact(cfg.output, 'optic-frame.rgba', optics.rgba);
        opticsOk = true;
      }

      return Object.freeze({
        ok: true,
        reason: null,
        expectedHead: cfg.expectedHead,
        backend: cfg.backend,
        adapter: {
          vendor: adapter.info?.vendor,
          architecture: adapter.info?.architecture,
          device: adapter.info?.device,
          description: adapter.info?.description,
          isFallbackAdapter: adapter.info?.isFallbackAdapter,
        },
        gpu: true,
        image: opticsOk,
        fps: null,
        errors,
        noTransfer: {
          revision: noTransfer.revision,
          maskCount: noTransfer.maskCount,
          jointStatus: noTransfer.jointStatus,
          filmCellCount: noTransfer.filmCellCount,
          fieldSha256: noTransfer.fieldSha256,
          capsSha256: noTransfer.capsSha256,
          filmSha256: noTransfer.filmSha256,
        },
        partialTransfer: {
          revision: partialTransfer.revision,
          maskCount: partialTransfer.maskCount,
          transferIndices: partialTransfer.transferIndices,
          jointStatus: partialTransfer.jointStatus,
          filmCellCount: partialTransfer.filmCellCount,
          fieldSha256: partialTransfer.fieldSha256,
          capsSha256: partialTransfer.capsSha256,
          filmSha256: partialTransfer.filmSha256,
        },
        optics: opticsOk
          ? {
            ok: true,
            width: optics.width,
            height: optics.height,
            nonzeroPixels: optics.nonzeroPixels,
            sourceSha256: optics.sourceSha256,
            rgbaSha256: sha256(optics.rgba),
          }
          : { ok: false, reason: optics?.reason ?? 'optics-unavailable' },
        pins,
        scope:
          'Isolated headless Dawn sparse/film/joint stage+handoff readback + optional QA optic frame; '
          + 'not pour/visual acceptance/FPS/native/browser.',
      });
    } finally {
      try {
        if (surface) await surface.dispose();
      } catch { /* best-effort */ }
      for (const b of owned.reverse()) {
        try { b.destroy(); } catch { /* best-effort */ }
      }
      closed = true;
      try { device.destroy(); } catch { /* best-effort */ }
      device.removeEventListener('uncapturederror', onError);
      await lost.catch(() => {});
    }
  });

  writeArtifact(cfg.output, 'report.json', Buffer.from(JSON.stringify(result, null, 2)));
  return result;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  runFloorFilmGpuWitness(parseFloorFilmProbeArgs(process.argv.slice(2)))
    .then((report) => {
      console.log(JSON.stringify({
        ok: report.ok,
        reason: report.reason,
        gpu: report.gpu,
        image: report.image,
        noTransfer: report.noTransfer,
        partialTransfer: report.partialTransfer,
        optics: report.optics,
      }, null, 2));
      if (!report.ok) process.exitCode = 1;
    })
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    });
}
