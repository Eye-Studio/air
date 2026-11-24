import { createGlassLiquidScene } from '../engine/game/glass-liquid-scene.mjs';
import { prepareGlassControlFrame } from '../engine/game/glass-control-frame.mjs';
import { decodeGlassGpuFeedback, GLASS_FEEDBACK_BYTES } from '../engine/game/glass-gpu-feedback.mjs';
import {
  decodeSparseGlassGpuFeedback,
  SPARSE_GLASS_FEEDBACK_BYTES,
  SPARSE_GLASS_FEEDBACK_OFFSETS as sparseOffsets,
} from '../engine/game/glass-sparse-feedback.mjs';
import { packGlassViewCamera } from '../engine/game/glass-view-camera.mjs';
import { glassInspectionTarget } from '../engine/game/glass-inspection-target.mjs';
import { toVesselLocal } from '../engine/water/vessel.mjs';
import { countGlassOpticalDiagnostics } from '../engine/water/optical-diagnostics.mjs';
import { createMassCapSideWGSL } from '../engine/water/mass-cap-side-source.mjs';
import { createComponentCapViewSource } from '../engine/water/component-cap-view-source.mjs';
import { createGlassLiquidRuntime } from '../rhi/glass-liquid-runtime.mjs';
import { createGlassLiquidView } from '../rhi/glass-liquid-view.mjs';
import { planLiquidSupportTiles } from '../engine/water/liquid-sparse-support.mjs';
import { assembleLiquidSparseSupport } from '../engine/water/liquid-sparse-source.mjs';
import { createLiquidSparseSupportGpu } from '../rhi/liquid-sparse-support-gpu.mjs';
import { createLiquidGeometricSpec } from '../engine/water/geometric-field.mjs';
import { assembleLiquidSparseGeometric } from '../engine/water/liquid-sparse-geometric-source.mjs';
import { createSparseGeometricGpu } from '../rhi/liquid-sparse-geometric-gpu.mjs';
import { encloseSparseLiquidVisibleVolume } from '../engine/water/sparse-surface-volume.mjs';
import { glassDomainFromPose } from '../engine/water/glass-pose-domain.mjs';
import {
  authenticateFloorFilmThicknessPacketWords,
  FLOOR_FILM_DEPOSIT_FIELD_STATUS_BYTES,
  FLOOR_FILM_DEPOSIT_FIELD_STATUS_FAIL,
  FLOOR_FILM_DEPOSIT_FIELD_STATUS_CELL_COUNT,
  FLOOR_FILM_DEPOSIT_FIELD_STATUS_REVISION,
  FLOOR_FILM_DEPOSIT_FIELD_STATUS_SAMPLE_COUNT,
  FLOOR_FILM_DEPOSIT_FIELD_STATUS_CURRENT,
  FLOOR_FILM_PACKET_BYTES,
  FLOOR_FILM_PACKET_HEADER_BYTES,
  FLOOR_FILM_PACKET_MAX_CELLS,
  packFloorFilmThicknessPacket,
} from '../rhi/liquid-floor-film-publication-gpu.mjs';
import {
  floorFilmAcceptedVolumeM3,
  FLOOR_FILM_DEPOSIT_GAMEPLAY_RETENTION,
} from '../rhi/liquid-fluid-gpu.mjs';
import { packSparseOracle } from './liquid-sparse-oracle.mjs';

/** Same floor-grid limits the optic thickness packet / ray reader enforce. */
export const FLOOR_FILM_FOOTPRINT_GRID_LIMITS = Object.freeze({
  packetMaxCells: FLOOR_FILM_PACKET_MAX_CELLS,
  maxLocalM: 4096,
  headerBytes: FLOOR_FILM_PACKET_HEADER_BYTES,
  cellBytes: 32,
  connectivity: '4-neighbor-(ix,iz)',
});

const FOOTPRINT_HEADER_WORDS = FLOOR_FILM_PACKET_HEADER_BYTES / 4;
const FOOTPRINT_NEIGHBORS = Object.freeze([[1, 0], [-1, 0], [0, 1], [0, -1]]);

function unmeasurableFootprint(reason, extra = {}) {
  return Object.freeze({
    measurable: false,
    reason: String(reason),
    componentCount: null,
    largestComponentCells: null,
    contactEdgeCount: null,
    geometricVolumeM3: null,
    cellCount: null,
    cellSizeM: null,
    floorY: null,
    maxCells: null,
    gridLimits: FLOOR_FILM_FOOTPRINT_GRID_LIMITS,
    scope: 'Admitted scene film field unreadable; not acceptedCount*volume and not a synthetic sample',
    ...extra,
  });
}

/**
 * 4-connected floor footprint contacts + geometric volume from already-decoded
 * occupied cells (ix,iz,volumeM3). Pure CPU; not spreading / puddle imagery.
 */
export function analyzeFloorFilmFootprintCells(cells) {
  if (!Array.isArray(cells)) {
    return unmeasurableFootprint('invalid-cells');
  }
  if (cells.length > FLOOR_FILM_PACKET_MAX_CELLS) {
    return unmeasurableFootprint('cell-capacity', { cellCount: cells.length });
  }
  const key = (ix, iz) => `${ix},${iz}`;
  const byKey = new Map();
  let geometricVolumeM3 = 0;
  for (const cell of cells) {
    if (cell == null || typeof cell !== 'object') {
      return unmeasurableFootprint('invalid-cell');
    }
    if (!Number.isInteger(cell.ix) || !Number.isInteger(cell.iz)
      || !Number.isFinite(cell.volumeM3) || !(cell.volumeM3 > 0)) {
      return unmeasurableFootprint('invalid-cell-lanes');
    }
    const k = key(cell.ix, cell.iz);
    if (byKey.has(k)) return unmeasurableFootprint('duplicate-cell');
    byKey.set(k, cell);
    geometricVolumeM3 += cell.volumeM3;
  }

  let contactEdgeCount = 0;
  for (const cell of byKey.values()) {
    for (const [dx, dz] of FOOTPRINT_NEIGHBORS) {
      if (dx < 0 || (dx === 0 && dz < 0)) continue; // undirected once
      if (byKey.has(key(cell.ix + dx, cell.iz + dz))) contactEdgeCount++;
    }
  }

  const visited = new Set();
  let componentCount = 0;
  let largestComponentCells = 0;
  for (const cell of byKey.values()) {
    const start = key(cell.ix, cell.iz);
    if (visited.has(start)) continue;
    componentCount++;
    let size = 0;
    const stack = [cell];
    visited.add(start);
    while (stack.length) {
      const cur = stack.pop();
      size++;
      for (const [dx, dz] of FOOTPRINT_NEIGHBORS) {
        const nk = key(cur.ix + dx, cur.iz + dz);
        if (!byKey.has(nk) || visited.has(nk)) continue;
        visited.add(nk);
        stack.push(byKey.get(nk));
      }
    }
    if (size > largestComponentCells) largestComponentCells = size;
  }

  return Object.freeze({
    measurable: true,
    reason: null,
    componentCount,
    largestComponentCells,
    contactEdgeCount,
    geometricVolumeM3,
    cellCount: cells.length,
    cells: Object.freeze(cells.map(c => Object.freeze({
      ix: c.ix, iz: c.iz, volumeM3: c.volumeM3,
      thicknessM: c.thicknessM ?? null, areaM2: c.areaM2 ?? null,
    }))),
    gridLimits: FLOOR_FILM_FOOTPRINT_GRID_LIMITS,
    scope: '4-neighbor floor footprint on admitted thickness cells; geometric volume = sum(cell.volumeM3)',
  });
}

/**
 * Decode the same authenticated thickness packet the scene optic binds, then
 * report footprint components / contacts / geometric volume with grid limits.
 * CURRENT!=1, auth failure, or status/packet disagreement → unmeasurable.
 */
export function measureAdmittedSceneFilmFootprint({
  packetWords,
  statusWords,
  sceneId = 'glass-liquid',
  maxCells = null,
} = {}) {
  if (!(statusWords instanceof Uint32Array) && !Array.isArray(statusWords)) {
    return unmeasurableFootprint('invalid-field-status');
  }
  const status = statusWords instanceof Uint32Array
    ? statusWords
    : Uint32Array.from(statusWords);
  if (status.length < FLOOR_FILM_DEPOSIT_FIELD_STATUS_BYTES / 4) {
    return unmeasurableFootprint('field-status-truncated');
  }
  const fail = status[FLOOR_FILM_DEPOSIT_FIELD_STATUS_FAIL] >>> 0;
  const current = status[FLOOR_FILM_DEPOSIT_FIELD_STATUS_CURRENT] >>> 0;
  const statusCellCount = status[FLOOR_FILM_DEPOSIT_FIELD_STATUS_CELL_COUNT] >>> 0;
  if (fail !== 0) return unmeasurableFootprint('field-status-fail', { fail, current });
  // Scene optic admits empty when CURRENT=0 — do not treat live packet as rendered field.
  if (current !== 1) {
    return unmeasurableFootprint('field-not-current', { fail, current, statusCellCount });
  }
  if (!(packetWords instanceof Uint32Array) && !ArrayBuffer.isView(packetWords)) {
    return unmeasurableFootprint('invalid-packet-view');
  }
  const words = packetWords instanceof Uint32Array
    ? packetWords
    : new Uint32Array(packetWords.buffer, packetWords.byteOffset ?? 0,
      Math.floor((packetWords.byteLength ?? 0) / 4));
  const auth = authenticateFloorFilmThicknessPacketWords(words, { sceneId, maxCells });
  if (!auth.ok) {
    return unmeasurableFootprint(auth.reason ?? 'packet-auth-failed', {
      fail, current, statusCellCount,
    });
  }
  if (auth.cellCount !== statusCellCount) {
    return unmeasurableFootprint('status-packet-cell-mismatch', {
      fail, current, statusCellCount, packetCellCount: auth.cellCount,
    });
  }
  const floats = new Float32Array(words.buffer, words.byteOffset, words.length);
  const cellSizeM = floats[11];
  const floorY = floats[12];
  const headerMaxCells = words[13] >>> 0;
  const cells = [];
  for (let i = 0; i < auth.cellCount; i++) {
    const base = FOOTPRINT_HEADER_WORDS + i * 8;
    cells.push({
      ix: words[base] | 0,
      iz: words[base + 1] | 0,
      volumeM3: floats[base + 2],
      thicknessM: floats[base + 3],
      areaM2: floats[base + 4],
    });
  }
  const analysis = analyzeFloorFilmFootprintCells(cells);
  if (!analysis.measurable) return analysis;
  return Object.freeze({
    ...analysis,
    cellSizeM,
    floorY,
    maxCells: headerMaxCells,
    fail,
    current,
    statusCellCount,
    packetCellCount: auth.cellCount,
    gridLimits: Object.freeze({
      ...FLOOR_FILM_FOOTPRINT_GRID_LIMITS,
      cellSizeM,
      floorY,
      headerMaxCells,
    }),
    scope: 'Same CURRENT-admitted scene thickness packet the optic binds; footprint 4-neighbor + sum(volumeM3); not acceptedCount*particleVolume',
  });
}

/** Checkpoint metric: omit full cell array (QA summary only). */
export function conciseAdmittedFilmFootprint(footprint) {
  if (footprint == null || typeof footprint !== 'object') return null;
  const { cells: _cells, ...metric } = footprint;
  return Object.freeze({ ...metric });
}

/** Node/fixture helper: pack thickness cells with identity for footprint measure tests. */
export function packDiagnosticFilmPacketWords(cells, identity = {}) {
  const cellSizeM = Math.fround(identity.cellSizeM ?? 0.008);
  const areaM2 = Math.fround(cellSizeM * cellSizeM);
  const sorted = [...cells].sort((a, b) => (a.iz - b.iz) || (a.ix - b.ix));
  const packedCells = sorted.map((c, i) => {
    const volumeM3 = Math.fround(c.volumeM3);
    return Object.freeze({
      ix: c.ix | 0,
      iz: c.iz | 0,
      volumeM3,
      thicknessM: Math.fround(c.thicknessM ?? (volumeM3 / areaM2)),
      areaM2: Math.fround(c.areaM2 ?? areaM2),
      sampleIds: Object.freeze([c.id ?? `s${i}`]),
      owner: c.owner ?? 'coarse',
    });
  });
  const admittedVolumeM3 = Math.fround(
    packedCells.reduce((sum, c) => sum + c.volumeM3, 0),
  );
  return packFloorFilmThicknessPacket(
    Object.freeze({
      cells: Object.freeze(packedCells),
      cellCount: packedCells.length,
      cellSizeM,
      floorY: Math.fround(identity.floorY ?? -0.01),
      maxCells: identity.maxCells ?? Math.max(packedCells.length, 1),
      admittedVolumeM3,
      areaM2,
    }),
    {
      revision: identity.revision ?? 1,
      sceneId: identity.sceneId ?? 'glass-liquid',
      pose: identity.pose ?? Object.freeze({
        x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1,
      }),
    },
  );
}

export function admittedFilmFieldStatusWords({
  cellCount = 0, sampleCount = 0, current = 1, fail = 0, revision = 1,
} = {}) {
  const words = new Uint32Array(FLOOR_FILM_DEPOSIT_FIELD_STATUS_BYTES / 4);
  words[FLOOR_FILM_DEPOSIT_FIELD_STATUS_FAIL] = fail >>> 0;
  words[FLOOR_FILM_DEPOSIT_FIELD_STATUS_CELL_COUNT] = cellCount >>> 0;
  words[FLOOR_FILM_DEPOSIT_FIELD_STATUS_REVISION] = revision >>> 0;
  words[FLOOR_FILM_DEPOSIT_FIELD_STATUS_SAMPLE_COUNT] = sampleCount >>> 0;
  words[FLOOR_FILM_DEPOSIT_FIELD_STATUS_CURRENT] = current >>> 0;
  return words;
}

export function pourIntent(time) {
  if (time < .75) return { linearVelocity: { x: 0, y: .12, z: 0 } };
  if (time < 2.75) return { angularVelocity: { x: 0, y: 0, z: -Math.PI / 4 } };
  return {};
}

// Diagnostic interpolation only: this is not a conservative volume integral.
export function fieldAt(field, point) {
  const dimensions = [field[2], field[3], field[4]];
  const q = point.map((p, k) => (p - field[8 + k]) / field[12 + k]);
  if (q.some((v, k) => v < 0 || v > dimensions[k] - 1)) return 0;
  const base = q.map((v, k) => Math.min(Math.floor(v), dimensions[k] - 2));
  const fraction = q.map((v, k) => v - base[k]);
  let value = 0;
  for (let z = 0; z < 2; z++) for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) {
    const index = ((base[2] + z) * dimensions[1] + base[1] + y) * dimensions[0] + base[0] + x;
    const weight = [x, y, z].reduce((a, v, k) => a * (v ? fraction[k] : 1 - fraction[k]), 1);
    value += weight * field[32 + index * 4];
  }
  return value;
}

/**
 * Floor-film optic acceptance (QA). Fail closed.
 * nonBlackPixels and continuityWater/liquid do NOT identify floor film.
 * Pass only with dedicatedFilmHitPixels>=1 OR same-pose paired optics ON/OFF
 * with identical suspended field and qualifying differingPixels.
 */
export function evaluateOpticsFilmEvidence(optics = {}) {
  const failures = [];
  const gates = {
    imageCaptured: optics.imageCaptured === true,
    dedicatedFilmHitPixels: Number(optics.dedicatedFilmHitPixels ?? 0),
    paired: null,
    refusedProxies: {
      nonBlackPixels: Number(optics.nonBlackPixels ?? 0),
      filmHitPixelsProxy: Number(optics.filmHitPixels ?? 0),
      continuityWaterPixels: Number(optics.continuityWaterPixels ?? 0),
      liquidPixels: Number(optics.liquidPixels ?? 0),
    },
  };
  if (optics.required !== true) {
    return { passed: true, failures, gates: { ...gates, required: false } };
  }
  if (optics.imageCaptured !== true) failures.push('optics image not captured');

  const dedicated = gates.dedicatedFilmHitPixels;
  const hasDedicated = Number.isFinite(dedicated) && dedicated >= 1;

  const paired = optics.paired;
  const minDiff = Number(paired?.minDifferingPixels ?? 1);
  const differing = Number(paired?.differingPixels ?? NaN);
  const pairedOk = paired != null
    && paired.opticsOnCaptured === true
    && paired.opticsOffCaptured === true
    && paired.samePose === true
    && paired.identicalSuspendedField === true
    && Number.isFinite(minDiff) && minDiff >= 1
    && Number.isFinite(differing) && differing >= minDiff;
  gates.paired = paired == null ? null : {
    opticsOnCaptured: paired.opticsOnCaptured === true,
    opticsOffCaptured: paired.opticsOffCaptured === true,
    samePose: paired.samePose === true,
    identicalSuspendedField: paired.identicalSuspendedField === true,
    differingPixels: Number.isFinite(differing) ? differing : null,
    minDifferingPixels: Number.isFinite(minDiff) ? minDiff : null,
    accepted: pairedOk,
  };

  if (!hasDedicated && !pairedOk) {
    failures.push(
      'optics: need dedicated film hit pixels or same-pose paired ON/OFF with identical suspended field and qualifying pixel difference (fail closed; nonBlack/continuityWater/liquid are not film proof)',
    );
  }
  return {
    passed: failures.length === 0,
    failures,
    gates: { ...gates, required: true, dedicatedAccepted: hasDedicated, pairedAccepted: pairedOk },
  };
}

/** Pure acceptance of gameplay-retention pour checkpoints (QA; not fixture deposits). */
export function evaluateGameplayRetentionPour(checkpoints, options = {}) {
  const failures = [];
  if (!Array.isArray(checkpoints) || checkpoints.length < 3) {
    return { passed: false, failures: ['need initial/pour/rest checkpoints'], gates: null };
  }
  const initial = checkpoints.find(c => c.stage === 'initial' || c.frame === 0);
  const afterPour = checkpoints.find(c => c.stage === 'afterPour');
  const restEarly = checkpoints.find(c => c.stage === 'restEarly');
  const restLate = checkpoints.find(c => c.stage === 'restLate') ?? checkpoints.at(-1);
  if (!initial || !afterPour || !restEarly || !restLate) {
    return { passed: false, failures: ['missing staged checkpoints'], gates: null };
  }
  const empty = c => (c.film?.cellCount ?? 0) === 0
    && (c.film?.sampleCount ?? 0) === 0
    && (c.inactiveSlots ?? 0) === 0;
  const retained = c => (c.film?.sampleCount ?? 0) > 0
    || (c.film?.cellCount ?? 0) > 0
    || (c.inactiveSlots ?? 0) > 0;
  const initialEmpty = empty(initial);
  const retainedAfterPour = retained(afterPour);
  const persistentThroughRest = (restLate.film?.sampleCount ?? 0) >= (restEarly.film?.sampleCount ?? 0)
    && (restLate.inactiveSlots ?? 0) >= (restEarly.inactiveSlots ?? 0)
    && (restLate.film?.cellCount ?? 0) >= (restEarly.film?.cellCount ?? 0);
  if (!initialEmpty) failures.push('initial film not empty');
  if (!retainedAfterPour) failures.push('no gameplay retention after pour/settle');
  if (!persistentThroughRest) failures.push('retention not persistent through resting steps');
  if (options.requireGameplayRetentionFlag === true && afterPour.gameplayRetention !== true) {
    failures.push('gameplayRetention flag missing on film path');
  }
  if (options.forbidFixtureRequestBits === true && afterPour.requestBitsAbsentMeansZero !== true) {
    failures.push('fixture requestBits present; expected GPU gameplay producer');
  }
  const optics = options.optics;
  const opticsGate = evaluateOpticsFilmEvidence(optics ?? {});
  if (optics?.required === true) failures.push(...opticsGate.failures);
  return {
    passed: failures.length === 0,
    failures,
    gates: {
      initialEmpty,
      retainedAfterPour,
      persistentThroughRest,
      accounting: {
        afterPourInactive: afterPour.inactiveSlots ?? 0,
        afterPourSamples: afterPour.film?.sampleCount ?? 0,
        afterPourCells: afterPour.film?.cellCount ?? 0,
        afterPourVolumeM3: afterPour.film?.acceptedVolumeM3 ?? null,
        restEarlySamples: restEarly.film?.sampleCount ?? 0,
        restLateSamples: restLate.film?.sampleCount ?? 0,
      },
      optics: opticsGate.gates,
    },
  };
}

/** Count RGB bytes that differ between two same-size RGBA8 images (alpha ignored). */
export function countDifferingRgbPixels(a, b) {
  if (!(a instanceof Uint8Array || a instanceof Uint8ClampedArray)
    || !(b instanceof Uint8Array || b instanceof Uint8ClampedArray)
    || a.length !== b.length || a.length % 4 !== 0) {
    throw new TypeError('paired optic images require equal-length RGBA bytes');
  }
  let differing = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) differing++;
  }
  return differing;
}

function queryFlag(params, ...names) {
  return names.some(name => params.get(name) === '1');
}

function median(values) {
  const finite = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!finite.length) return null;
  return finite[Math.floor(finite.length / 2)];
}

async function sha256Hex(text) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text.replaceAll('\r\n', '\n')));
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
}

async function fetchShader(file) {
  const response = await fetch(`../shaders/compute/${file}.wgsl`, { cache: 'no-store' });
  if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`);
  return response.text();
}

async function runDensePour(report, device, params) {
  const owned = [];
  let runtime, feedbackBuffer, sparseGpu, sparseField;
  const capillary = params.get('capillary') === '1';
  const sparseFieldEnabled = params.get('sparseField') === '1';
  const sparseVolumeEnabled = sparseFieldEnabled && params.get('sparseVolume') === '1';
  const sparseGpuEnabled = sparseFieldEnabled || params.get('sparseGpu') === '1';
  try {
    const sources = {};
    const names = ['contact', 'motion', 'density', 'frame', 'root', 'surface'];
    if (capillary) names.push('energy', 'kick');
    if (sparseGpuEnabled) names.push('sparse-support');
    if (sparseFieldEnabled) names.push('sparse-geometric', 'geometric-field');
    for (const name of names) {
      const file = name === 'contact' ? 'liquid-glass-contact' : name === 'energy' ? 'liquid-surface-energy'
        : name === 'kick' ? 'liquid-capillary-kick' : `liquid-${name}`;
      sources[name] = await fetchShader(file);
      report.shaderHashes[name] = await sha256Hex(sources[name]);
    }
    const scene = createGlassLiquidScene({ surfaceTension: capillary });
    report.capillarity = scene.capillarity;
    report.count = scene.count;
    report.authoredVolumeM3 = scene.count * scene.surface.particleVolume;
    report.dt = .025; report.substeps = 3; report.iterations = scene.density.iterations;
    runtime = await createGlassLiquidRuntime(device, scene, sources, scene.surfaceRuntime);
    await runtime.initialized;
    if (sparseGpuEnabled) sparseGpu = await createLiquidSparseSupportGpu(device,
      assembleLiquidSparseSupport(sources['sparse-support'], sources.surface), {
        pitch: scene.surface.step[0], supportRadius: scene.surface.support,
        tileCells: 8, referenceCapacity: 8192, tileCapacity: 2048 });
    if (sparseFieldEnabled) sparseField = await createSparseGeometricGpu(device,
      assembleLiquidSparseGeometric(sources['sparse-geometric'], sources['geometric-field']), {
        ...sparseGpu.parameters, nodeCapacity: 1048576,
        geometry: createLiquidGeometricSpec({ influenceM: scene.surface.support,
          particleVolumeM3: scene.surface.particleVolume }) });
    const readback = size => {
      const buffer = device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
      owned.push(buffer); return buffer;
    };
    feedbackBuffer = readback(GLASS_FEEDBACK_BYTES);
    const sparseWitness = particles => {
      const plan = planLiquidSupportTiles({ positions: particles, count: scene.count,
        pitch: scene.surface.step[0], supportRadius: scene.surface.support,
        tileCells: 8, maxTiles: 2048, maxReferences: 32768 });
      return { tileCount: plan.tileCount, references: plan.referenceCount,
        nodesIncludingSharedFaces: plan.tileCount * plan.nodesPerTile,
        pitch: plan.pitch, support: plan.supportRadius,
        scope: 'CPU diagnostic coverage of actual GPU particles, not reconstructed liquid or visible-volume proof' };
    };
    const sparseGpuWitness = async (positions, particles, vessel) => {
      if (!sparseGpu) return null;
      const start = performance.now();
      const encoder = device.createCommandEncoder();
      const result = sparseGpu.encode(encoder, { positions, count: scene.count });
      const geometry = sparseField?.encode(encoder, { positions, plan: result.plan,
        planStatus: result.status, planParameters: sparseGpu.parameters, vessel, count: scene.count });
      const fieldOffset = sparseGpu.byteLength + 16;
      const buffer = readback(fieldOffset + (sparseField ? sparseField.byteLength + 16 : 0));
      encoder.copyBufferToBuffer(sparseGpu.plan, 0, buffer, 0, sparseGpu.byteLength);
      encoder.copyBufferToBuffer(sparseGpu.status, 0, buffer, sparseGpu.byteLength, 16);
      if (geometry) {
        encoder.copyBufferToBuffer(geometry.field, 0, buffer, fieldOffset, sparseField.byteLength);
        encoder.copyBufferToBuffer(geometry.status, 0, buffer, fieldOffset + sparseField.byteLength, 16);
      }
      device.queue.submit([encoder.finish()]);
      let words;
      try {
        await buffer.mapAsync(GPUMapMode.READ);
        try { words = new Uint32Array(buffer.getMappedRange().slice(0)); } finally { buffer.unmap(); }
      } finally {
        await device.queue.onSubmittedWorkDone(); result.uniforms.forEach(b => b.destroy());
        geometry?.uniforms.forEach(b => b.destroy());
      }
      const elapsed = performance.now() - start;
      const cpu = planLiquidSupportTiles({ positions: particles, count: scene.count,
        pitch: sparseGpu.parameters.pitch, supportRadius: sparseGpu.parameters.supportRadius,
        tileCells: 8, maxTiles: 2048, maxReferences: 8192 });
      const expected = packSparseOracle(cpu, sparseGpu.parameters);
      const mismatch = expected.findIndex((v, i) => v !== words[i]);
      const status = Array.from(words.slice(expected.length, expected.length + 4));
      if (status[0] !== 0 || mismatch !== -1) throw new Error(`sparse GPU oracle failed word${mismatch}, status${status}`);
      let geometricField = null;
      if (geometry) {
        const offset = fieldOffset / 4;
        const fieldWords = words.subarray(offset, offset + sparseField.byteLength / 4);
        const fieldStatus = Array.from(words.subarray(offset + fieldWords.length));
        const fieldFloats = new Float32Array(fieldWords.buffer, fieldWords.byteOffset, fieldWords.length);
        const nodeBase = 32 + sparseField.parameters.tileCapacity * 4;
        let positiveNodes = 0, finiteNodes = 0;
        for (let i = 0; i < fieldWords[2]; i++) {
          const phi = fieldFloats[nodeBase + i * 4];
          if (Number.isFinite(phi)) finiteNodes++;
          if (phi > 0) positiveNodes++;
        }
        geometricField = { status: fieldStatus, tiles: fieldWords[1], nodes: fieldWords[2],
          positiveNodes, finiteNodes, clock: Array.from(fieldFloats.subarray(24, 26)),
          scope: 'Raw sparse geometry from committed fluid handles; not mass conservation or visible liquid' };
        if (fieldStatus[0] || fieldStatus[1] !== fieldWords[2] || fieldStatus[2] !== fieldWords[1]
          || fieldStatus[3] !== fieldWords[12] || finiteNodes !== fieldWords[2]) {
          report.rejectedSparseGeometricField = geometricField;
          throw new Error(`sparse geometric publication failed: ${fieldStatus}`);
        }
        if (sparseVolumeEnabled) {
          const startVolume = performance.now();
          const target = report.authoredVolumeM3;
          const glass = glassDomainFromPose(fieldFloats.subarray(16,19),fieldFloats.subarray(20,24),scene.dimensions.map(Math.fround));
          const bounds = encloseSparseLiquidVisibleVolume(fieldWords, {
            status: new Uint32Array(fieldStatus), glass,
            clipPlanes: [[0,1,0,Math.fround(-scene.floorY)]],
            absoluteToleranceM3: target * .0025, maxRefinements: 1000000, maxFrontier: 1000000,
          });
          geometricField.occupiedVolume = { targetVolumeM3: target, bounds,
            fractionLower: bounds.lowerVolumeM3 / target, fractionUpper: bounds.upperVolumeM3 / target,
            massWindowAccepted: bounds.converged && bounds.lowerVolumeM3 >= target*.98 && bounds.upperVolumeM3 <= target*1.02,
            cpuMs: performance.now()-startVolume,
            scope: 'Offline joint-clipped trilinear occupied volume, not physical conservation or frame performance' };
        }
      }
      return { status, tileCount: words[1], references: words[2],
        nodesIncludingSharedFaces: words[1] * 729, elapsedEncodeQueueReadbackMs: elapsed,
        exactCpuMatch: true, geometricField,
        scope: 'Actual GPU support plan and optional raw field, not gameplay frame time' };
    };
    async function readFrame(result) {
      const encoder = device.createCommandEncoder();
      encoder.copyBufferToBuffer(runtime.renderData.field, 0, feedbackBuffer, 0, 32);
      encoder.copyBufferToBuffer(runtime.renderData.field, 64, feedbackBuffer, 32, 48);
      encoder.copyBufferToBuffer(result.simulation.status, 0, feedbackBuffer, 80, 4);
      encoder.copyBufferToBuffer(runtime.renderData.status, 0, feedbackBuffer, 84, 16);
      device.queue.submit([encoder.finish()]);
      await feedbackBuffer.mapAsync(GPUMapMode.READ);
      try {
        const bytes = feedbackBuffer.getMappedRange().slice(0);
        try { return decodeGlassGpuFeedback(bytes, runtime.renderData.feedbackOptions); }
        catch (error) {
          report.rejectedFeedback = { header: Array.from(new Float32Array(bytes, 0, 8)),
            root: new Uint32Array(bytes, 80, 1)[0], surface: Array.from(new Uint32Array(bytes, 84, 4)) };
          throw error;
        }
      }
      finally { feedbackBuffer.unmap(); }
    }
    async function snapshot(result, feedback) {
      const fieldBytes = (32 + feedback.nodeCount * 4) * 4;
      const particleBytes = scene.count * 16;
      const buffer = readback(fieldBytes + particleBytes);
      const encoder = device.createCommandEncoder();
      encoder.copyBufferToBuffer(runtime.renderData.field, 0, buffer, 0, fieldBytes);
      encoder.copyBufferToBuffer(result.simulation.positions, 0, buffer, fieldBytes, particleBytes);
      device.queue.submit([encoder.finish()]);
      await buffer.mapAsync(GPUMapMode.READ);
      let bytes;
      try { bytes = buffer.getMappedRange().slice(0); } finally { buffer.unmap(); }
      const field = new Float32Array(bytes, 0, fieldBytes / 4);
      const particles = new Float32Array(bytes, fieldBytes, particleBytes / 4);
      let onFloor = 0, inVessel = 0, centersUnderIso = 0, occupiedNodes = 0;
      for (let i = 0; i < scene.count; i++) {
        const p = Array.from(particles.slice(i * 4, i * 4 + 3));
        if (!p.every(Number.isFinite)) throw new Error('Nonfinite published particle');
        const local = toVesselLocal(scene.vessel, { x: p[0], y: p[1], z: p[2] });
        if (Math.hypot(local.x, local.z) < scene.vessel.innerRadius && local.y >= scene.vessel.bottomThickness && local.y <= scene.vessel.height) inVessel++;
        if (p[1] <= scene.floorY + scene.radius + 1e-4) onFloor++;
        if (fieldAt(field, p) < field[5]) centersUnderIso++;
      }
      for (let i = 0; i < feedback.nodeCount; i++) if (field[32 + i * 4] >= field[5]) occupiedNodes++;
      report.checkpoints.push({ clock: feedback.clock, nodeCount: feedback.nodeCount, onFloor, inVessel,
        centersUnderIso, occupiedNodes, pose: scene.vessel.pose, sparseSupport: sparseWitness(particles),
        sparseGpuSupport: await sparseGpuWitness(result.simulation.positions, particles, result.simulation.vessel) });
    }
    for (let frame = 0; frame < 240; frame++) {
      report.phase = 'simulating'; report.frame = frame;
      const result = runtime.submitFrame(prepareGlassControlFrame(scene, pourIntent(frame * report.dt), report.dt));
      await result.render.completion;
      let feedback;
      try { feedback = await readFrame(result); }
      catch (error) {
        const particleBytes = scene.count * 16;
        const buffer = readback(particleBytes + 528 + (result.simulation.capillaryStatus ? 16 : 0));
        const encoder = device.createCommandEncoder();
        encoder.copyBufferToBuffer(result.simulation.positions, 0, buffer, 0, scene.count * 16);
        encoder.copyBufferToBuffer(result.simulation.status, 0, buffer, particleBytes, 528);
        if (result.simulation.capillaryStatus) encoder.copyBufferToBuffer(result.simulation.capillaryStatus, 0, buffer, particleBytes + 528, 16);
        device.queue.submit([encoder.finish()]);
        await buffer.mapAsync(GPUMapMode.READ);
        let particles;
        try {
          const bytes = buffer.getMappedRange().slice(0);
          particles = new Float32Array(bytes, 0, scene.count * 4);
          const status = new Uint32Array(bytes, particleBytes, 132);
          report.rejectedStages = { root: Array.from(status.slice(0, 4)),
            density: Array.from(status.slice(64, 68)), motion: Array.from(status.slice(128, 132)),
            capillary: result.simulation.capillaryStatus ? Array.from(new Uint32Array(bytes, particleBytes + 528, 4)) : null };
        }
        finally { buffer.unmap(); }
        const lower = [Infinity, Infinity, Infinity], upper = [-Infinity, -Infinity, -Infinity];
        for (let i = 0; i < scene.count; i++) for (let k = 0; k < 3; k++) {
          lower[k] = Math.min(lower[k], particles[i * 4 + k] - scene.surface.support);
          upper[k] = Math.max(upper[k], particles[i * 4 + k] + scene.surface.support);
        }
        const minimumDimensions = lower.map((v, k) => Math.ceil((upper[k] - v) / scene.surface.step[k]) + 1);
        report.rejectedParticleDomain = { lower, upper, minimumDimensions,
          approximateMinimumNodes: minimumDimensions.reduce((a, b) => a * b, 1),
          nodeCapacity: scene.surfaceRuntime.nodeCapacity };
        report.rejectedSparseSupport = sparseWitness(particles);
        report.rejectedSparseGpuSupport = await sparseGpuWitness(result.simulation.positions, particles, result.simulation.vessel);
        throw error;
      }
      scene.vessel.pose = { position: feedback.position, orientation: feedback.orientation };
      scene.vessel.previousPose = structuredClone(scene.vessel.pose);
      if ([0, 29, 109, 159, 239].includes(frame)) await snapshot(result, feedback);
    }
    report.phase = 'complete';
    report.scope = 'Real GPU trajectory/particle counts and sampled field; NOT conserved visible volume, optical acceptance or gameplay FPS';
  } finally {
    const retired = await Promise.allSettled([runtime?.dispose(), device.queue.onSubmittedWorkDone()]);
    if (retired[1].status === 'rejected') { /* caller destroys device */ }
    sparseGpu?.destroy();
    sparseField?.destroy();
    owned.forEach(buffer => buffer.destroy());
    if (retired.some(r => r.status === 'rejected')) report.retirementFailure = true;
  }
}

async function loadFilmSources(report, { optics }) {
  const sources = {};
  const files = {
    contact: 'liquid-glass-contact',
    motion: 'liquid-motion',
    density: 'liquid-density',
    frame: 'liquid-frame',
    root: 'liquid-root',
    surface: 'liquid-surface',
    energy: 'liquid-surface-energy',
    kick: 'liquid-capillary-kick',
    sparseSupport: 'liquid-sparse-support',
    sparseGeometric: 'liquid-sparse-geometric',
    geometricField: 'liquid-geometric-field',
    isolation: 'liquid-isolated-components',
    joint: 'liquid-joint-publication',
    tags: 'liquid-component-tags',
    massCap: 'liquid-mass-cap',
    capCandidate: 'liquid-component-caps',
    deposit: 'liquid-floor-film-deposit',
    depositField: 'liquid-floor-film-deposit-field',
  };
  if (optics) {
    files.capRay = 'liquid-mass-cap-ray';
    files.floorFilmRay = 'liquid-floor-film-ray';
  }
  for (const [name, file] of Object.entries(files)) {
    sources[name] = await fetchShader(file);
    report.shaderHashes[name] = await sha256Hex(sources[name]);
  }
  sources.caps = `${sources.massCap}\n${sources.capCandidate}`;
  return sources;
}

async function readFilmAccounting(device, runtime, result, scene, owned) {
  const packet = runtime.renderData.floorFilmPacket;
  const fieldStatus = runtime.renderData.floorFilmFieldStatus;
  if (!packet || !fieldStatus) throw new Error('floor film buffers missing on film runtime');
  const particleBytes = scene.count * 16;
  const statusBytes = FLOOR_FILM_DEPOSIT_FIELD_STATUS_BYTES;
  const buffer = device.createBuffer({
    size: particleBytes + statusBytes + FLOOR_FILM_PACKET_BYTES,
    usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
  });
  owned.push(buffer);
  const encoder = device.createCommandEncoder();
  encoder.copyBufferToBuffer(result.simulation.positions, 0, buffer, 0, particleBytes);
  encoder.copyBufferToBuffer(fieldStatus, 0, buffer, particleBytes, statusBytes);
  encoder.copyBufferToBuffer(packet, 0, buffer, particleBytes + statusBytes, FLOOR_FILM_PACKET_BYTES);
  device.queue.submit([encoder.finish()]);
  await buffer.mapAsync(GPUMapMode.READ);
  let particles, statusWords, packetWords;
  try {
    const bytes = buffer.getMappedRange().slice(0);
    particles = new Float32Array(bytes, 0, scene.count * 4);
    statusWords = Array.from(new Uint32Array(bytes, particleBytes, statusBytes / 4));
    packetWords = new Uint32Array(bytes, particleBytes + statusBytes, FLOOR_FILM_PACKET_BYTES / 4);
  } finally { buffer.unmap(); }

  let inactiveSlots = 0, onFloor = 0, inVessel = 0, liveSlots = 0;
  for (let i = 0; i < scene.count; i++) {
    const w = particles[i * 4 + 3];
    const p = [particles[i * 4], particles[i * 4 + 1], particles[i * 4 + 2]];
    if (!p.every(Number.isFinite)) throw new Error('Nonfinite published particle');
    if (!(w > 0)) { inactiveSlots++; continue; }
    liveSlots++;
    const local = toVesselLocal(scene.vessel, { x: p[0], y: p[1], z: p[2] });
    if (Math.hypot(local.x, local.z) < scene.vessel.innerRadius
      && local.y >= scene.vessel.bottomThickness && local.y <= scene.vessel.height) inVessel++;
    if (p[1] <= scene.floorY + scene.radius + 1e-4) onFloor++;
  }

  const sampleCount = statusWords[FLOOR_FILM_DEPOSIT_FIELD_STATUS_SAMPLE_COUNT] >>> 0;
  const cellCount = statusWords[FLOOR_FILM_DEPOSIT_FIELD_STATUS_CELL_COUNT] >>> 0;
  const current = statusWords[FLOOR_FILM_DEPOSIT_FIELD_STATUS_CURRENT] >>> 0;
  const fail = statusWords[FLOOR_FILM_DEPOSIT_FIELD_STATUS_FAIL] >>> 0;
  const sceneId = scene.id ?? 'glass-liquid';
  const auth = authenticateFloorFilmThicknessPacketWords(packetWords, {
    sceneId,
    maxCells: scene.count,
  });
  const packetCellCount = auth.ok ? auth.cellCount : null;
  const acceptedVolumeM3 = sampleCount > 0
    ? floorFilmAcceptedVolumeM3(sampleCount, scene.surface.particleVolume)
    : 0;
  // Reuse already-mapped packet/status words; no extra GPU copy for footprint.
  const footprint = conciseAdmittedFilmFootprint(measureAdmittedSceneFilmFootprint({
    packetWords,
    statusWords,
    sceneId,
    maxCells: scene.count,
  }));
  return {
    inactiveSlots, liveSlots, onFloor, inVessel,
    film: {
      fail, current, sampleCount, cellCount, packetCellCount,
      packetOk: auth.ok === true, packetReason: auth.reason ?? null,
      acceptedVolumeM3,
      authoredParticleVolumeM3: scene.surface.particleVolume,
      gameplayRetentionFlagBit: FLOOR_FILM_DEPOSIT_GAMEPLAY_RETENTION,
      footprint,
      scope: 'QA readback of deposit-field status + live packet + inactive w==0 slots; not fixture deposits',
    },
  };
}

async function readSparsePose(device, runtime, simulation, owned) {
  const buffer = device.createBuffer({
    size: SPARSE_GLASS_FEEDBACK_BYTES,
    usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
  });
  owned.push(buffer);
  const encoder = device.createCommandEncoder();
  encoder.copyBufferToBuffer(runtime.renderData.field, 0, buffer, sparseOffsets.header, 64);
  encoder.copyBufferToBuffer(runtime.renderData.field, 64, buffer, sparseOffsets.pose, 48);
  if (simulation?.status) {
    encoder.copyBufferToBuffer(simulation.status, 0, buffer, sparseOffsets.root, 4);
  }
  encoder.copyBufferToBuffer(runtime.renderData.status, 0, buffer, sparseOffsets.surface, 16);
  device.queue.submit([encoder.finish()]);
  await buffer.mapAsync(GPUMapMode.READ);
  try {
    return decodeSparseGlassGpuFeedback(
      buffer.getMappedRange().slice(0),
      runtime.renderData.feedbackOptions,
    );
  } finally { buffer.unmap(); }
}

async function runSparseDurationCohort(device, sources, report, label) {
  const scene = createGlassLiquidScene({ surfaceTension: true });
  const owned = [];
  const runtime = await createGlassLiquidRuntime(device, scene, sources, {
    surfaceModel: 'sparse-geometric',
    sparsePrototype: true,
    isolatedComponents: true,
    excludeIsolatedComponents: true,
    analyticCaps: true,
  });
  const samples = [];
  try {
    await runtime.initialized;
    const dt = .025;
    for (let frame = 0; frame < 240; frame++) {
      const started = performance.now();
      const packets = prepareGlassControlFrame(scene, pourIntent(frame * dt), dt);
      const result = runtime.submitFrame(packets);
      await result.render.completion;
      const ms = performance.now() - started;
      if (frame >= 120) samples.push(ms);
      const feedback = await readSparsePose(device, runtime, result.simulation, owned);
      scene.vessel.pose = { position: feedback.position, orientation: feedback.orientation };
      scene.vessel.previousPose = structuredClone(scene.vessel.pose);
      if (frame % 40 === 0) report.phase = `${label}-frame-${frame}`;
    }
  } finally {
    owned.forEach(buffer => buffer.destroy());
    await runtime.dispose().catch(error => report.errors.push(String(error?.message ?? error)));
  }
  return {
    label,
    sampleCount: samples.length,
    medianSubmitCompletionMs: median(samples),
    scope: 'QA submitFrame+await completion wall on resting half; not presentation FPS / not synthetic offscreen FPS',
  };
}

async function runGameplayRetentionPour(report, device, params, show) {
  const film = queryFlag(params, 'film', 'glassFloorFilm');
  const optics = queryFlag(params, 'optics');
  const compare = queryFlag(params, 'compare');
  const owned = [];
  let runtime, renderer, rendererOff, target, pixels, pixelsOff;
  report.kind = 'gameplay-retention-pour-v1';
  report.changeUnderTest = '521557bde gameplay retention (not fixture deposits)';
  report.flags = {
    film, optics, compare,
    sparse: true, runtime: 'sparse-geometric+floorFilmScene',
    gameplayRetention: true,
    fixtureDeposits: false,
  };
  report.dt = .025;
  try {
    const sources = await loadFilmSources(report, { optics });
    const scene = createGlassLiquidScene({ surfaceTension: true });
    report.count = scene.count;
    report.authoredVolumeM3 = scene.count * scene.surface.particleVolume;
    report.tiltControl = {
      method: 'pourIntent lift→quarter-turn→rest',
      liftUntilS: .75, tiltUntilS: 2.75, angularVelocityZ: -Math.PI / 4,
    };

    runtime = await createGlassLiquidRuntime(device, scene, sources, {
      surfaceModel: 'sparse-geometric',
      sparsePrototype: true,
      isolatedComponents: true,
      excludeIsolatedComponents: true,
      analyticCaps: true,
      floorFilmScene: true,
    });
    await runtime.initialized;
    if (!runtime.floorFilmScene || !runtime.renderData.floorFilmPacket) {
      throw new Error('floorFilmScene runtime did not publish film buffers');
    }

    if (optics) {
      const canvas = document.getElementById('image');
      const dimensions = glassInspectionTarget(params.get('size'));
      report.opticsResolution = [dimensions.width, dimensions.height];
      canvas.width = dimensions.width;
      canvas.height = dimensions.height;
      canvas.classList.add('show');
      const capReaderSource = `${sources.massCap}\n${sources.capRay}\n${createMassCapSideWGSL()}\n${createComponentCapViewSource()}`;
      const viewSource = window.EngineShaderChunks.webgpuRay.createGlassLiquidViewWGSL({
        floorY: scene.floorY,
        surfaceModel: 'sparse-geometric',
        analyticCaps: true,
        capReaderSource,
        floorFilmOptics: true,
        floorFilmSceneAdmission: true,
        floorFilmReaderSource: sources.floorFilmRay,
      });
      const viewSourceOff = window.EngineShaderChunks.webgpuRay.createGlassLiquidViewWGSL({
        floorY: scene.floorY,
        surfaceModel: 'sparse-geometric',
        analyticCaps: true,
        capReaderSource,
        floorFilmOptics: false,
      });
      report.shaderHashes.view = await sha256Hex(viewSource);
      report.shaderHashes.viewOpticsOff = await sha256Hex(viewSourceOff);
      const viewOpts = {
        surfaceModel: 'sparse-geometric',
        status: runtime.renderData.status,
        analyticCaps: true,
        components: runtime.renderData.components,
        profileGpu: device.features?.has?.('timestamp-query') === true,
      };
      renderer = await createGlassLiquidView(device, runtime.renderData.field, viewSource, 'rgba8unorm', {
        ...viewOpts,
        sceneFloorFilmPacket: runtime.renderData.floorFilmPacket,
        sceneFloorFilmFieldStatus: runtime.renderData.floorFilmFieldStatus,
      });
      // Same suspended field + status/caps; film optics disabled (no binding 4/5).
      rendererOff = await createGlassLiquidView(
        device, runtime.renderData.field, viewSourceOff, 'rgba8unorm', viewOpts);
      target = device.createTexture({
        size: [dimensions.width, dimensions.height],
        format: 'rgba8unorm',
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
      });
      pixels = device.createBuffer({
        size: dimensions.byteLength,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      });
      pixelsOff = device.createBuffer({
        size: dimensions.byteLength,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      });
      owned.push(pixels, pixelsOff);
    }

    const durationSamples = [];
    // Tilt ends at t=2.75s (frame 110). Sample after settle, then two resting witnesses.
    const stageFor = frame => {
      if (frame === 0) return 'initial';
      if (frame === 159) return 'afterPour';
      if (frame === 199) return 'restEarly';
      if (frame === 239) return 'restLate';
      return null;
    };
    const readViewRgba = async (viewRenderer, buffer) => {
      const dimensions = glassInspectionTarget(params.get('size'));
      const camera = packGlassViewCamera(scene, 1);
      const rendered = viewRenderer.draw(target.createView(), camera);
      await rendered.completion;
      const encoder = device.createCommandEncoder();
      encoder.copyTextureToBuffer({ texture: target }, {
        buffer, bytesPerRow: dimensions.bytesPerRow,
      }, [dimensions.width, dimensions.height]);
      device.queue.submit([encoder.finish()]);
      await buffer.mapAsync(GPUMapMode.READ);
      try {
        const mapped = new Uint8Array(buffer.getMappedRange());
        const packed = new Uint8ClampedArray(dimensions.width * dimensions.height * 4);
        for (let y = 0; y < dimensions.height; y++) {
          const offset = y * dimensions.bytesPerRow;
          packed.set(mapped.subarray(offset, offset + dimensions.width * 4), y * dimensions.width * 4);
        }
        return { packed, measurement: await rendered.measurement, camera, dimensions };
      } finally { buffer.unmap(); }
    };
    const captureOptics = async () => {
      if (!renderer || !rendererOff) return null;
      // Same pose + identical suspended field between ON (film packet) and OFF (no film optics).
      const on = await readViewRgba(renderer, pixels);
      const off = await readViewRgba(rendererOff, pixelsOff);
      const image = new ImageData(on.packed, on.dimensions.width, on.dimensions.height);
      document.getElementById('image').getContext('2d').putImageData(image, 0, 0);
      const diag = countGlassOpticalDiagnostics(image.data);
      let nonBlackPixels = 0;
      for (let i = 0; i < image.data.length; i += 4) {
        if (image.data[i] | image.data[i + 1] | image.data[i + 2]) nonBlackPixels++;
      }
      const differingPixels = countDifferingRgbPixels(on.packed, off.packed);
      return {
        imageCaptured: true,
        // Proxies retained for diagnostics only — acceptance refuses them as film proof.
        nonBlackPixels,
        continuityWaterPixels: diag.diagnostics.continuityWater ?? 0,
        liquidPixels: diag.diagnostics.liquid ?? 0,
        filmHitPixels: 0,
        dedicatedFilmHitPixels: 0,
        paired: {
          opticsOnCaptured: true,
          opticsOffCaptured: true,
          samePose: true,
          identicalSuspendedField: true,
          differingPixels,
          minDifferingPixels: 1,
          suspendedField: 'runtime.renderData.field (shared; not mutated between ON/OFF draws)',
        },
        gpuViewMs: on.measurement,
        gpuViewOffMs: off.measurement,
        diagnostics: diag.diagnostics,
        invalidPixels: diag.invalidPixels,
        exhaustedPixels: diag.exhaustedPixels,
        scope: 'Same-pose paired optics ON/OFF offscreen QA; wall/timestamp view ms — never FPS; nonBlack/continuityWater/liquid are not film proof',
      };
    };

    for (let frame = 0; frame < 240; frame++) {
      report.phase = 'film-simulating';
      report.frame = frame;
      const started = performance.now();
      const packets = prepareGlassControlFrame(scene, pourIntent(frame * report.dt), report.dt);
      const result = runtime.submitFrame(packets);
      await result.render.completion;
      const submitCompletionMs = performance.now() - started;
      if (frame >= 120) durationSamples.push(submitCompletionMs);

      const feedback = await readSparsePose(device, runtime, result.simulation, owned);
      scene.vessel.pose = { position: feedback.position, orientation: feedback.orientation };
      scene.vessel.previousPose = structuredClone(scene.vessel.pose);

      const stage = stageFor(frame);
      if (stage) {
        const accounting = await readFilmAccounting(device, runtime, result, scene, owned);
        const optical = stage === 'restLate' || stage === 'afterPour' ? await captureOptics() : null;
        report.checkpoints.push({
          stage, frame, submitCompletionMs, clock: feedback.clock,
          gameplayRetention: result.gameplayRetention === true,
          requestBitsAbsentMeansZero: result.simulation?.requestBitsAbsentMeansZero === true,
          noHostReadback: result.simulation?.noHostReadback === true,
          pose: scene.vessel.pose,
          ...accounting,
          optics: optical,
        });
        show();
      } else if (frame % 20 === 0) show();
    }

    const opticsSummary = report.checkpoints.map(c => c.optics).filter(Boolean).at(-1) ?? null;
    const acceptance = evaluateGameplayRetentionPour(report.checkpoints, {
      requireGameplayRetentionFlag: true,
      forbidFixtureRequestBits: true,
      optics: optics ? {
        required: true,
        imageCaptured: opticsSummary?.imageCaptured === true,
        dedicatedFilmHitPixels: opticsSummary?.dedicatedFilmHitPixels ?? 0,
        paired: opticsSummary?.paired ?? null,
        // Refused proxies (diagnostic only; must not pass optics gate alone):
        nonBlackPixels: opticsSummary?.nonBlackPixels ?? 0,
        filmHitPixels: opticsSummary?.filmHitPixels ?? 0,
        continuityWaterPixels: opticsSummary?.continuityWaterPixels ?? 0,
        liquidPixels: opticsSummary?.liquidPixels ?? 0,
      } : undefined,
    });
    report.acceptance = acceptance;
    report.gpuDuration = {
      candidate: {
        medianSubmitCompletionMs: median(durationSamples),
        sampleCount: durationSamples.length,
        scope: 'Film floorFilmScene submitFrame+completion wall (resting half); not presentation FPS',
      },
    };

    if (compare) {
      report.phase = 'baseline-sparse-duration';
      show();
      const baselineSources = { ...sources };
      delete baselineSources.deposit;
      delete baselineSources.depositField;
      report.gpuDuration.baseline = await runSparseDurationCohort(
        device, baselineSources, report, 'baseline-sparse-no-film');
      report.gpuDuration.deltaMedianMs =
        report.gpuDuration.candidate.medianSubmitCompletionMs != null
        && report.gpuDuration.baseline.medianSubmitCompletionMs != null
          ? report.gpuDuration.candidate.medianSubmitCompletionMs
            - report.gpuDuration.baseline.medianSubmitCompletionMs
          : null;
      report.gpuDuration.scope = 'Baseline=sparse+caps without floorFilmScene; candidate=gameplay retention film path; wall durations only';
    }

    report.phase = acceptance.passed ? 'passed' : 'failed';
    if (!acceptance.passed) report.failure = acceptance.failures.join('; ');
    report.scope = 'Real tilt pour → gameplay GPU retention/accounting'
      + (optics ? ' + offscreen optic hit/image' : '')
      + '; NOT fixture deposits, conserved mass proof, or presentation FPS';
  } finally {
    await renderer?.dispose().catch(e => report.errors.push(e.message));
    await rendererOff?.dispose().catch(e => report.errors.push(e.message));
    target?.destroy();
    await runtime?.dispose().catch(e => report.errors.push(e.message));
    owned.forEach(b => b.destroy?.());
  }
}

async function run() {
  const output = document.getElementById('results');
  const params = new URLSearchParams(window.location.search);
  const film = queryFlag(params, 'film', 'glassFloorFilm');
  const report = {
    kind: film ? 'gameplay-retention-pour-v1' : 'production-glass-pour-v1',
    phase: 'initializing',
    checkpoints: [],
    errors: [],
    shaderHashes: {},
  };
  const show = () => { output.textContent = JSON.stringify(report, null, 2); };
  let device;
  try {
    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter) throw new Error('WebGPU unavailable');
    const wantProfile = film && queryFlag(params, 'optics')
      && adapter.features.has('timestamp-query');
    device = await adapter.requestDevice({
      requiredFeatures: wantProfile ? ['timestamp-query'] : [],
    });
    report.adapter = { vendor: adapter.info?.vendor, architecture: adapter.info?.architecture };
    device.addEventListener('uncapturederror', e => { report.errors.push(e.error.message); show(); });
    if (film) await runGameplayRetentionPour(report, device, params, show);
    else await runDensePour(report, device, params);
    if (report.phase !== 'failed' && report.phase !== 'passed') report.phase = 'complete';
  } catch (error) {
    report.phase = 'failed';
    report.failure = error.message;
  } finally {
    if (device) {
      try { await device.queue.onSubmittedWorkDone(); } catch { /* ignore */ }
      device.destroy();
    }
    show();
  }
}

if (typeof document !== 'undefined') void run();
