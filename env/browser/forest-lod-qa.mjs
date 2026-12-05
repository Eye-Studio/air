const LOOPBACK = Object.freeze(['localhost', '127.0.0.1', '[::1]']);

export const FOREST_MATCHED_FAR_POSE_VERSION = 'forest-matched-far-pose-v1';
/** Optional oblique ~500 m witness; shares diagnostic clock with far preset. */
export const FOREST_MATCHED_MID_POSE_VERSION = 'forest-matched-mid-pose-v1';
/** Optional ~1 km nadir over the 16× grid centroid (loopback capture arm). */
export const FOREST_MATCHED_KM_NADIR_POSE_VERSION = 'forest-matched-km-nadir-pose-v1';
/** Fixed daylight reference (pairs with diagnostic clock / lit-route UTC). */
export const FOREST_MATCHED_FAR_POSE_UTC = '2026-11-14T13:00:00.000Z';

/**
 * Authored forest ENU pose (east m, height above terrain, north m).
 * Mesh model X≈east, Y≈up, Z≈−north. Independent of tile LOD / forestLod policy.
 */
/** Authored forest microterrain patch in `createForestGroundSpec` (metres). */
export const FOREST_AUTHORED_TERRAIN_HALF_EXTENT_M = 120;

/** sceneSeed 42 tile pitch (`tools/forest-lod-scale-gate.mjs` / 16× grid). */
export const FOREST_AUTHORED_TILE_PITCH_M = 197;
/** 4×4 placement grid centroid east/north (metres). */
export const FOREST_AUTHORED_TILE_GRID_MID_EN = ((4 - 1) * FOREST_AUTHORED_TILE_PITCH_M) / 2;

export const FOREST_MATCHED_FAR_POSE_ENU = Object.freeze({
  eye: Object.freeze({ east: 486, north: 362, up: 2512 }),
  aim: Object.freeze({ east: 8, north: -14, up: 32 }),
  fovDeg: 52,
});

/**
 * Oblique ~500 m framing over the 16× centroid; aim toward the near-narrow
 * corner cluster (pitch×0.45). CPU 16-tile planner witness:
 * `tools/forest-lod-scale-gate.mjs` `preparedMidAltitude500m` (nadir planner
 * origin matches eye ENU; FOV matches gate viewport 70°).
 */
export const FOREST_MATCHED_MID_POSE_ENU = Object.freeze({
  eye: Object.freeze({
    east: FOREST_AUTHORED_TILE_GRID_MID_EN,
    north: FOREST_AUTHORED_TILE_GRID_MID_EN,
    up: 500,
  }),
  aim: Object.freeze({
    east: FOREST_AUTHORED_TILE_PITCH_M * 0.45,
    north: FOREST_AUTHORED_TILE_PITCH_M * 0.45,
    up: 12,
  }),
  fovDeg: 70,
});

/** CPU selection expect (scale gate preparedMidAltitude500m); not a WebGPU claim. */
export const FOREST_MATCHED_MID_POSE_TILE_PLAN_EXPECT = Object.freeze({
  forestTiles: '16',
  pitchMeters: FOREST_AUTHORED_TILE_PITCH_M,
  eyeHeightMeters: 500,
  admittedTiles: 16,
  coveredTrees: 17408,
  totalRuns: 22,
  maxRanges: 32,
  viewportFovDeg: 70,
  source: 'tools/forest-lod-scale-gate.mjs prepared-mid-altitude-500m',
});

/**
 * Nadir ~1 km over grid centroid; planner matches 632×352 / 70° / default caps /
 * `maxPixelError=2`. Anchored aim at centroid ENU (no ±120 m terrain sample).
 */
export const FOREST_MATCHED_KM_NADIR_POSE_ENU = Object.freeze({
  eye: Object.freeze({
    east: FOREST_AUTHORED_TILE_GRID_MID_EN,
    north: FOREST_AUTHORED_TILE_GRID_MID_EN,
    up: 1000,
  }),
  aim: Object.freeze({
    east: FOREST_AUTHORED_TILE_GRID_MID_EN,
    north: FOREST_AUTHORED_TILE_GRID_MID_EN,
    up: 0,
  }),
  fovDeg: 70,
});

/** CPU 16-tile adaptive nadir @ 1 km (seed 42); not a WebGPU claim. */
export const FOREST_MATCHED_KM_NADIR_POSE_TILE_PLAN_EXPECT = Object.freeze({
  forestTiles: '16',
  pitchMeters: FOREST_AUTHORED_TILE_PITCH_M,
  eyeHeightMeters: 1000,
  admittedTiles: 16,
  coveredTrees: 17408,
  totalRuns: 28,
  maxRanges: 32,
  viewportFovDeg: 70,
  selectedIndexCountAdaptive: 1942272,
  selectedIndexCountAuthoredFull: 3822336,
  source: 'CPU nadir seed42 sweep (adaptive vs forestTilePlan=full)',
});

const FOREST_FAR_POSE_PRESET_CATALOG = Object.freeze({
  [FOREST_MATCHED_FAR_POSE_VERSION]: Object.freeze({
    presetId: FOREST_MATCHED_FAR_POSE_VERSION,
    enu: FOREST_MATCHED_FAR_POSE_ENU,
  }),
  [FOREST_MATCHED_MID_POSE_VERSION]: Object.freeze({
    presetId: FOREST_MATCHED_MID_POSE_VERSION,
    enu: FOREST_MATCHED_MID_POSE_ENU,
  }),
  [FOREST_MATCHED_KM_NADIR_POSE_VERSION]: Object.freeze({
    presetId: FOREST_MATCHED_KM_NADIR_POSE_VERSION,
    enu: FOREST_MATCHED_KM_NADIR_POSE_ENU,
  }),
});

export const FOREST_FAR_POSE_PRESET_IDS = Object.freeze(
  Object.keys(FOREST_FAR_POSE_PRESET_CATALOG),
);

export function resolveForestFarPosePresetCatalogEntry(presetId) {
  return FOREST_FAR_POSE_PRESET_CATALOG[presetId] ?? null;
}

export function isForestEnuOnAuthoredPatch(east, north, halfExtent = FOREST_AUTHORED_TERRAIN_HALF_EXTENT_M) {
  if (![east, north, halfExtent].every(Number.isFinite)) return false;
  return Math.abs(east) <= halfExtent && Math.abs(north) <= halfExtent;
}

/**
 * QA far eye: forest tangent frame at anchor, no terrain height query at off-patch ENU.
 * `up` is metres above the patch origin height (sampled once at east=north=0).
 */
export function forestQaEyeWorldFromEnu(
  { east, up, north },
  { patchLocalToWorld, terrainOriginHeight },
) {
  if (typeof patchLocalToWorld !== 'function') throw TypeError('patchLocalToWorld required');
  if (!Number.isFinite(terrainOriginHeight)) throw RangeError('Finite terrainOriginHeight required');
  if (![east, up, north].every(Number.isFinite)) throw RangeError('Finite forest ENU required');
  return patchLocalToWorld({ x: east, y: terrainOriginHeight + up, z: -north });
}

/**
 * QA aim at off-patch ENU: forest anchor frame at patch origin height + ENU up
 * (`localSurfacePoint` is not called outside ±`FOREST_AUTHORED_TERRAIN_HALF_EXTENT_M`).
 */
export function forestQaAimWorldFromAnchoredEnu(
  { east, up, north },
  { patchLocalToWorld, terrainOriginHeight },
) {
  return forestQaEyeWorldFromEnu({ east, up, north }, { patchLocalToWorld, terrainOriginHeight });
}

const off = () => Object.freeze({ enabled: false, version: FOREST_MATCHED_FAR_POSE_VERSION });

function parseFixedUtc(search) {
  const params = new URLSearchParams(search ?? '');
  if (params.getAll('worldTime').length !== 1) return null;
  const text = params.get('worldTime');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(text)) return null;
  const timestampMs = Date.parse(text);
  if (!Number.isFinite(timestampMs) || new Date(timestampMs).toISOString() !== text) return null;
  return Object.freeze({ utc: text, timestampMs, paused: true });
}

function resolvePresetIdFromParams(params) {
  const entries = params.getAll('forestFarPosePreset');
  if (entries.length === 0) return FOREST_MATCHED_FAR_POSE_VERSION;
  if (entries.length !== 1) return null;
  const presetId = entries[0];
  return resolveForestFarPosePresetCatalogEntry(presetId) ? presetId : null;
}

/**
 * Loopback-only matched far-pose QA (default OFF).
 * Requires framePerf=1 + fixed worldTime + scene=forest + forestFarPoseQa=1.
 * Optional single `forestFarPosePreset` id (default far pose; invalid/duplicate ⇒ off).
 * Does not enable tile LOD or hierarchical LOD (those stay separate query knobs).
 */
export function resolveForestFarPoseQa({ hostname, search } = {}) {
  if (!LOOPBACK.includes(hostname)) return off();
  const params = new URLSearchParams(search ?? '');
  if (params.get('scene') !== 'forest') return off();
  if (params.getAll('forestFarPoseQa').length !== 1 || params.get('forestFarPoseQa') !== '1') return off();
  if (params.getAll('framePerf').length !== 1 || params.get('framePerf') !== '1') return off();
  const clock = parseFixedUtc(search);
  if (!clock) return off();
  const presetId = resolvePresetIdFromParams(params);
  if (presetId == null) return off();
  const presetEntry = resolveForestFarPosePresetCatalogEntry(presetId);
  if (!presetEntry) return off();
  const autoIsoOff = params.getAll('autoIso').length === 1 && params.get('autoIso') === '0';
  return Object.freeze({
    enabled: true,
    version: FOREST_MATCHED_FAR_POSE_VERSION,
    presetId: presetEntry.presetId,
    enu: presetEntry.enu,
    utc: clock.utc,
    clock,
    autoIsoOff,
    lodPolicy: Object.freeze({
      tileLod: params.getAll('forestTiles').length === 1 ? params.get('forestTiles') : null,
      tilePlan: params.getAll('forestTilePlan').length === 1 ? params.get('forestTilePlan') : 'adaptive',
      forestLodVariant: params.getAll('forestLod').length === 1 ? params.get('forestLod') : null,
      note: 'Pose is identical for control (no forestTiles) and candidate (forestTiles=1|4|16); never infer tier from pose id or tilePlan.',
    }),
  });
}

function finitePoint(p) {
  return p && ['x', 'y', 'z'].every((k) => Number.isFinite(p[k]));
}

function normalize3(v) {
  const len = Math.hypot(v.x, v.y, v.z);
  if (!(len > 0)) throw RangeError('Zero-length vector');
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function cross3(a, b) {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

/**
 * Build a free-camera pose from shared forest ENU; `lodPolicy` is recorded only, not applied.
 */
export function buildForestMatchedFarPose({
  localSurfacePoint,
  patchLocalToWorld,
  terrainOriginHeight,
  getBodyUp,
  enu = FOREST_MATCHED_FAR_POSE_ENU,
  presetId = FOREST_MATCHED_FAR_POSE_VERSION,
  lodPolicy = null,
  terrainSampleWitness = null,
} = {}) {
  if (typeof localSurfacePoint !== 'function') throw TypeError('localSurfacePoint required');
  if (typeof patchLocalToWorld !== 'function') throw TypeError('patchLocalToWorld required');
  if (!Number.isFinite(terrainOriginHeight)) throw RangeError('Finite terrainOriginHeight required');
  const eye = forestQaEyeWorldFromEnu(enu.eye, { patchLocalToWorld, terrainOriginHeight });
  const aimOnPatch = isForestEnuOnAuthoredPatch(enu.aim.east, enu.aim.north);
  const aim = aimOnPatch
    ? localSurfacePoint(enu.aim.east, enu.aim.up, enu.aim.north)
    : forestQaAimWorldFromAnchoredEnu(enu.aim, { patchLocalToWorld, terrainOriginHeight });
  if (aimOnPatch && terrainSampleWitness && typeof terrainSampleWitness.record === 'function') {
    terrainSampleWitness.record('aim', enu.aim);
  }
  if (!finitePoint(eye) || !finitePoint(aim)) throw RangeError('Finite forest far-pose surface points required');
  const forward = normalize3({ x: aim.x - eye.x, y: aim.y - eye.y, z: aim.z - eye.z });
  const upHint = typeof getBodyUp === 'function' ? getBodyUp(eye) : { x: 0, y: 1, z: 0 };
  if (!finitePoint(upHint)) throw RangeError('Finite body up required');
  const crossLen = (a, b) => Math.hypot(
    a.y * b.z - a.z * b.y,
    a.z * b.x - a.x * b.z,
    a.x * b.y - a.y * b.x,
  );
  const upRef = crossLen(upHint, forward) > 1e-6
    ? upHint
    : crossLen(forward, { x: 1, y: 0, z: 0 }) > 1e-6
      ? { x: 1, y: 0, z: 0 }
      : { x: 0, y: 0, z: 1 };
  const right = normalize3(cross3(upRef, forward));
  const up = normalize3(cross3(forward, right));
  return Object.freeze({
    presetId,
    enu: Object.freeze({
      eye: Object.freeze({ ...enu.eye }),
      aim: Object.freeze({ ...enu.aim }),
      fovDeg: enu.fovDeg,
    }),
    lodPolicy: lodPolicy == null ? null : Object.freeze({ ...lodPolicy }),
    eye: Object.freeze({ ...eye }),
    aim: Object.freeze({ ...aim }),
    forward: Object.freeze(forward),
    right: Object.freeze(right),
    up: Object.freeze(up),
    fovDeg: enu.fovDeg,
  });
}

export function readRenderedCameraEvidence({
  eye, forward, right, up, fovDeg, cameraMode,
} = {}) {
  if (!finitePoint(eye) || !finitePoint(forward) || !finitePoint(right) || !finitePoint(up)) {
    throw RangeError('Rendered camera basis required');
  }
  if (!Number.isFinite(fovDeg) || fovDeg <= 0 || fovDeg > 179) throw RangeError('Finite fovDeg required');
  return Object.freeze({
    source: 'rendered-free-camera',
    cameraMode: cameraMode ?? null,
    eye: Object.freeze({ x: eye.x, y: eye.y, z: eye.z }),
    forward: Object.freeze({ x: forward.x, y: forward.y, z: forward.z }),
    right: Object.freeze({ x: right.x, y: right.y, z: right.z }),
    up: Object.freeze({ x: up.x, y: up.y, z: up.z }),
    fovDeg,
  });
}

function quantilesFromSamples(values) {
  if (!values.length) return { count: 0, median: null, p95: null, values: [] };
  const sorted = values.slice().sort((a, b) => a - b);
  const at = (p) => sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)];
  return { count: values.length, median: at(0.5), p95: at(0.95), values: values.slice() };
}

const FOREST_ACCEPTED_DRAW_TIER_KEYS = Object.freeze(['high', 'simplified', 'voxel', 'aggregate']);

function isBoundedAcceptedDrawRange(range) {
  if (!range || typeof range !== 'object' || Array.isArray(range)) return false;
  const { firstIndex, indexCount } = range;
  return Number.isSafeInteger(firstIndex) && firstIndex >= 0
    && Number.isSafeInteger(indexCount) && indexCount > 0 && indexCount % 3 === 0;
}

/** Placement ids from `createForestTileGridPlacements` (`${prefix}-${tx}-${tz}`). */
function isBoundedForestTileId(tileId) {
  if (typeof tileId !== 'string' || tileId.length < 1 || tileId.length > 64) return false;
  if (/[\r\n\t]/.test(tileId)) return false;
  const match = /^([a-zA-Z][a-zA-Z0-9_-]*)-(\d+)-(\d+)$/.exec(tileId);
  if (!match) return false;
  const tx = Number(match[2]);
  const tz = Number(match[3]);
  return Number.isSafeInteger(tx) && Number.isSafeInteger(tz)
    && tx >= 0 && tx < 4 && tz >= 0 && tz < 4;
}

function invalidTierTally(perTier) {
  return Object.freeze({ status: 'invalid', perTier, acceptedTileRuns: null, tileIds: null });
}

function tierIndexCountsFromCommands(commandsRow) {
  const tiers = Object.freeze({
    high: Object.freeze({ ranges: 0, indices: 0 }),
    simplified: Object.freeze({ ranges: 0, indices: 0 }),
    voxel: Object.freeze({ ranges: 0, indices: 0 }),
    aggregate: Object.freeze({ ranges: 0, indices: 0 }),
  });
  const tally = { high: { ranges: 0, indices: 0 }, simplified: { ranges: 0, indices: 0 },
    voxel: { ranges: 0, indices: 0 }, aggregate: { ranges: 0, indices: 0 } };
  if (!commandsRow || commandsRow.source !== 'accepted-forest-tile-draws' || commandsRow.ok !== true) {
    return Object.freeze({ status: 'missing', perTier: tiers, acceptedTileRuns: null, tileIds: null });
  }
  const tiles = Array.isArray(commandsRow.commands) ? commandsRow.commands : null;
  if (!tiles) return invalidTierTally(tiers);
  let acceptedTileRuns = 0;
  const seenTileIds = new Set();
  for (const tile of tiles) {
    if (!tile || typeof tile !== 'object' || Array.isArray(tile)) return invalidTierTally(tiers);
    if (!isBoundedForestTileId(tile.tileId) || seenTileIds.has(tile.tileId)) return invalidTierTally(tiers);
    seenTileIds.add(tile.tileId);
    if (!Number.isSafeInteger(tile.runs) || tile.runs < 0) return invalidTierTally(tiers);
    acceptedTileRuns += tile.runs;
    for (const tier of FOREST_ACCEPTED_DRAW_TIER_KEYS) {
      const ranges = tile[tier];
      if (!Array.isArray(ranges)) return invalidTierTally(tiers);
      tally[tier].ranges += ranges.length;
      for (const range of ranges) {
        if (!isBoundedAcceptedDrawRange(range)) return invalidTierTally(tiers);
        tally[tier].indices += range.indexCount;
      }
    }
  }
  if (Number.isSafeInteger(commandsRow.totalRuns) && acceptedTileRuns !== commandsRow.totalRuns) {
    return invalidTierTally(tiers);
  }
  return Object.freeze({
    status: 'accepted',
    perTier: Object.freeze({
      high: Object.freeze({ ...tally.high }),
      simplified: Object.freeze({ ...tally.simplified }),
      voxel: Object.freeze({ ...tally.voxel }),
      aggregate: Object.freeze({ ...tally.aggregate }),
    }),
    acceptedTileRuns,
    tileIds: Object.freeze([...seenTileIds]),
  });
}

/**
 * One-shot summary of same-commit accepted forest tile draws from FramePerf only.
 * Distinguishes missing / invalid / rejected coverage from numeric zero.
 */
export function summarizeAcceptedForestTileDrawsFromSnapshot(snapshot, renderedCamera = null) {
  if (!snapshot || typeof snapshot !== 'object') {
    return Object.freeze({ ok: false, reason: 'missing-snapshot' });
  }
  const ctx = snapshot.context;
  if (!ctx || ctx.scene !== 'forest') {
    return Object.freeze({ ok: false, reason: 'invalid-context' });
  }
  const coverages = Array.isArray(ctx.forestTileCoverage) ? ctx.forestTileCoverage : null;
  if (!coverages || coverages.length !== 1) {
    return Object.freeze({
      ok: false,
      reason: coverages == null ? 'missing-coverage' : 'invalid-coverage-length',
      witness: null,
    });
  }
  const row = coverages[0];
  if (!row || typeof row !== 'object') {
    return Object.freeze({ ok: false, reason: 'invalid-coverage-row', witness: null });
  }
  const witnessStatus = row.ok === true ? 'accepted' : 'rejected';
  const commands = row.commands ?? null;
  const tierTally = tierIndexCountsFromCommands(commands);
  const commandsStatus = commands == null
    ? 'missing'
    : commands.ok === true && commands.source === 'accepted-forest-tile-draws'
      ? tierTally.status
      : commands.ok === false
        ? 'rejected'
        : 'invalid';
  return Object.freeze({
    ok: witnessStatus === 'accepted',
    witness: Object.freeze({
      coverageStatus: witnessStatus,
      commandsStatus,
      reason: witnessStatus === 'rejected' ? (row.reason ?? row.message ?? 'plan-failed') : null,
      tileIds: tierTally.tileIds ?? null,
      tileGridSlots: Number.isInteger(row.tileCount) ? row.tileCount : null,
      plannedTiles: Number.isInteger(row.plannedTiles) ? row.plannedTiles : null,
      coveredTrees: Number.isInteger(row.coveredTrees) ? row.coveredTrees : null,
      totalRuns: Number.isInteger(row.totalRuns) ? row.totalRuns : null,
      distinctModels: Number.isInteger(row.distinctModels) ? row.distinctModels : null,
      perTier: tierTally.perTier,
      acceptedTileRuns: tierTally.acceptedTileRuns,
    }),
    camera: Object.freeze({
      rendered: renderedCamera ?? null,
      contextFovDeg: Number.isFinite(ctx.fov) ? ctx.fov : null,
      contextCameraHeightM: Number.isFinite(ctx.cameraHeight) ? ctx.cameraHeight : null,
      renderWidth: Number.isInteger(ctx.renderWidth) ? ctx.renderWidth : null,
      renderHeight: Number.isInteger(ctx.renderHeight) ? ctx.renderHeight : null,
      displayWidth: Number.isInteger(ctx.displayWidth) ? ctx.displayWidth : null,
      displayHeight: Number.isInteger(ctx.displayHeight) ? ctx.displayHeight : null,
      pixelScale: Number.isFinite(ctx.pixelScale) ? ctx.pixelScale : null,
    }),
    source: 'EngineFramePerf.snapshotActive',
  });
}

function coverageWitnessRow(row) {
  if (!row || typeof row !== 'object' || row.ok !== true) return null;
  const keys = ['tileCount', 'plannedTiles', 'coveredTrees', 'totalRuns', 'distinctModels'];
  for (const key of keys) {
    if (!Number.isInteger(row[key]) || row[key] < 0) return null;
  }
  return {
    ok: true,
    tileCount: row.tileCount,
    plannedTiles: row.plannedTiles,
    coveredTrees: row.coveredTrees,
    totalRuns: row.totalRuns,
    distinctModels: row.distinctModels,
    commands: row.commands ?? null,
  };
}

function catalogEnuForPreset(presetId) {
  const entry = resolveForestFarPosePresetCatalogEntry(presetId);
  if (!entry) throw RangeError('Unknown forest far-pose preset for evidence');
  return entry.enu;
}

/**
 * In-page evidence read after the host stabilizes the free camera.
 * Uses actual rendered eye/forward/FOV from getRenderedCamera — not pose names or href tier flags.
 */
export function captureForestFarPoseEvidence(args = {}, globals = globalThis) {
  if (!args || typeof args !== 'object') throw TypeError('capture args required');
  if (typeof args.getRenderedCamera !== 'function') throw TypeError('getRenderedCamera required');
  const rendered = readRenderedCameraEvidence(args.getRenderedCamera());
  const doc = globals.document;
  const perf = globals.window?.EngineFramePerf ?? globals.EngineFramePerf;
  if (!perf?.snapshotActive || !perf?.copyActiveGpuFrameSamples) {
    throw Error('EngineFramePerf snapshotActive/copyActiveGpuFrameSamples required');
  }
  const snapshot = perf.snapshotActive(doc);
  const sampleExport = perf.copyActiveGpuFrameSamples();
  if (!snapshot || !sampleExport) throw Error('No active framePerf session');
  const ctx = snapshot.context;
  if (!ctx || ctx.scene !== 'forest') throw Error('snapshot.context must be forest');
  const coverages = Array.isArray(ctx.forestTileCoverage) ? ctx.forestTileCoverage.map(coverageWitnessRow) : null;
  const sampleValues = ArrayBuffer.isView(sampleExport.samples)
    ? Array.from(sampleExport.samples)
    : [...(sampleExport.samples ?? [])];
  const sampleStats = quantilesFromSamples(sampleValues);
  const gpuFrame = snapshot.gpuFrame ?? null;
  const presetId = args.presetId ?? FOREST_MATCHED_FAR_POSE_VERSION;
  const presetENU = catalogEnuForPreset(presetId);
  return Object.freeze({
    ok: true,
    version: FOREST_MATCHED_FAR_POSE_VERSION,
    presetId,
    renderedCamera: rendered,
    presetENU,
    href: String(globals.location?.href ?? ''),
    frame: Object.freeze({
      gpuFrame: gpuFrame ? Object.freeze({ ...gpuFrame }) : null,
      gpuPasses: snapshot.gpuPasses ? Object.freeze({ ...snapshot.gpuPasses }) : null,
      gpuCapability: snapshot.gpuCapability ?? sampleExport.gpuCapability ?? null,
      sampleExport: Object.freeze({
        source: sampleExport.source ?? null,
        count: sampleStats.count,
        median: sampleStats.median,
        p95: sampleStats.p95,
      }),
      forestTileCoverage: coverages,
      contextFov: ctx.fov ?? null,
      cameraHeight: ctx.cameraHeight ?? null,
    }),
    lodPolicy: args.lodPolicy ?? null,
  });
}

/**
 * Apply the shared pose through the host free-camera pipeline; optional CDP motion hook.
 */
export function installForestFarPoseQa({
  document,
  signal,
  preset,
  localSurfacePoint,
  patchLocalToWorld,
  terrainOriginHeight,
  getBodyUp,
  applyPose,
  getRenderedCamera,
  forestTileLodActive = false,
} = {}) {
  if (!preset?.enabled) return null;
  if (signal?.aborted) return null;
  if (typeof applyPose !== 'function' || typeof getRenderedCamera !== 'function'
      || typeof localSurfacePoint !== 'function' || typeof patchLocalToWorld !== 'function'
      || !Number.isFinite(terrainOriginHeight) || typeof document?.createElement !== 'function') {
    return Object.freeze({
      ok: false,
      reason: 'Forest far-pose QA host hooks required',
      dispose() {},
    });
  }
  const presetId = preset.presetId ?? FOREST_MATCHED_FAR_POSE_VERSION;
  const enu = preset.enu ?? catalogEnuForPreset(presetId);
  let pose;
  try {
    pose = buildForestMatchedFarPose({
      localSurfacePoint,
      patchLocalToWorld,
      terrainOriginHeight,
      getBodyUp,
      enu,
      presetId,
      lodPolicy: { forestTileLodActive: forestTileLodActive === true },
    });
  } catch (error) {
    return Object.freeze({
      ok: false,
      reason: String(error?.message ?? error),
      dispose() {},
    });
  }
  const apply = () => applyPose(pose);
  apply();
  const inject = ({ eye, yawDeg, pitchDeg, rollDeg } = {}) => {
    if (eye && finitePoint(eye)) {
      applyPose({
        ...pose,
        eye: Object.freeze({ ...eye }),
        forward: pose.forward,
        right: pose.right,
        up: pose.up,
        fovDeg: pose.fovDeg,
      });
    } else {
      applyPose({
        ...pose,
        yawDeg,
        pitchDeg,
        rollDeg,
      });
    }
  };
  if (typeof globalThis !== 'undefined') {
    globalThis.__airForestFarPoseQaInjectFreeEye = inject;
    globalThis.captureForestFarPoseEvidence = (extra = {}) => captureForestFarPoseEvidence({
      getRenderedCamera,
      presetId,
      lodPolicy: preset.lodPolicy ?? null,
      ...extra,
    }, globalThis);
  }
  const panel = document.createElement('aside');
  panel.id = 'forestFarPoseQA';
  panel.style.cssText = 'position:fixed;left:12px;top:420px;z-index:9945;max-width:420px;padding:8px;background:#121a14;color:#cfe;font:11px monospace';
  panel.textContent = `Forest matched far pose (${preset.presetId}); LOD-agnostic`;
  const status = document.createElement('pre');
  status.id = 'forestFarPoseQAStatus';
  status.style.cssText = 'max-height:160px;overflow:auto;white-space:pre-wrap;margin:6px 0 0';
  const refresh = () => {
    try {
      status.textContent = JSON.stringify({
        presetENU: pose.enu,
        rendered: getRenderedCamera(),
        tileLodActive: forestTileLodActive === true,
      }, null, 2);
    } catch (error) {
      status.textContent = String(error?.message ?? error);
    }
  };
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = 'Re-apply shared far pose';
  const click = () => { apply(); refresh(); };
  button.addEventListener('click', click);
  const captureOut = document.createElement('pre');
  captureOut.id = 'forestFarPoseQACapture';
  captureOut.style.cssText = 'max-height:200px;overflow:auto;white-space:pre-wrap;margin:6px 0 0';
  const captureBtn = document.createElement('button');
  captureBtn.type = 'button';
  captureBtn.textContent = 'Capture accepted tile draws (snapshot)';
  const captureClick = () => {
    try {
      const perf = globalThis.window?.EngineFramePerf ?? globalThis.EngineFramePerf;
      if (!perf?.snapshotActive) throw Error('EngineFramePerf.snapshotActive required');
      const snapshot = perf.snapshotActive(document);
      const rendered = getRenderedCamera();
      captureOut.textContent = JSON.stringify(
        summarizeAcceptedForestTileDrawsFromSnapshot(snapshot, rendered),
        null,
        2,
      );
    } catch (error) {
      captureOut.textContent = String(error?.message ?? error);
    }
  };
  captureBtn.addEventListener('click', captureClick);
  panel.append(button, captureBtn, status, captureOut);
  const dispose = () => {
    button.removeEventListener('click', click);
    captureBtn.removeEventListener('click', captureClick);
    panel.remove();
    signal?.removeEventListener('abort', dispose);
    if (globalThis.__airForestFarPoseQaInjectFreeEye === inject) delete globalThis.__airForestFarPoseQaInjectFreeEye;
    if (globalThis.captureForestFarPoseEvidence) delete globalThis.captureForestFarPoseEvidence;
  };
  signal?.addEventListener('abort', dispose, { once: true });
  document.body.append(panel);
  refresh();
  return Object.freeze({ ok: true, dispose, pose, refresh, inject });
}

const api = Object.freeze({
  FOREST_MATCHED_FAR_POSE_VERSION,
  FOREST_MATCHED_MID_POSE_VERSION,
  FOREST_MATCHED_KM_NADIR_POSE_VERSION,
  FOREST_MATCHED_FAR_POSE_UTC,
  FOREST_MATCHED_FAR_POSE_ENU,
  FOREST_MATCHED_MID_POSE_ENU,
  FOREST_MATCHED_KM_NADIR_POSE_ENU,
  FOREST_MATCHED_MID_POSE_TILE_PLAN_EXPECT,
  FOREST_MATCHED_KM_NADIR_POSE_TILE_PLAN_EXPECT,
  FOREST_AUTHORED_TILE_PITCH_M,
  FOREST_AUTHORED_TILE_GRID_MID_EN,
  FOREST_AUTHORED_TERRAIN_HALF_EXTENT_M,
  FOREST_FAR_POSE_PRESET_IDS,
  resolveForestFarPosePresetCatalogEntry,
  isForestEnuOnAuthoredPatch,
  forestQaEyeWorldFromEnu,
  forestQaAimWorldFromAnchoredEnu,
  summarizeAcceptedForestTileDrawsFromSnapshot,
  resolveFarPose: resolveForestFarPoseQa,
  buildMatchedFarPose: buildForestMatchedFarPose,
  readRenderedCameraEvidence,
  captureForestFarPoseEvidence,
  installFarPose: installForestFarPoseQa,
});

if (typeof window !== 'undefined') window.EngineForestLodQa = api;