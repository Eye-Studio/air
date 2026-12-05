const LOOPBACK = Object.freeze(['localhost', '127.0.0.1', '[::1]']);

export const FOREST_MATCHED_FAR_POSE_VERSION = 'forest-matched-far-pose-v1';
/** Optional oblique ~500 m witness; shares diagnostic clock with far preset. */
export const FOREST_MATCHED_MID_POSE_VERSION = 'forest-matched-mid-pose-v1';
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

const FOREST_FAR_POSE_PRESET_CATALOG = Object.freeze({
  [FOREST_MATCHED_FAR_POSE_VERSION]: Object.freeze({
    presetId: FOREST_MATCHED_FAR_POSE_VERSION,
    enu: FOREST_MATCHED_FAR_POSE_ENU,
  }),
  [FOREST_MATCHED_MID_POSE_VERSION]: Object.freeze({
    presetId: FOREST_MATCHED_MID_POSE_VERSION,
    enu: FOREST_MATCHED_MID_POSE_ENU,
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
  if (!isForestEnuOnAuthoredPatch(enu.aim.east, enu.aim.north)) {
    throw RangeError('Forest far-pose aim must lie on authored terrain patch');
  }
  const eye = forestQaEyeWorldFromEnu(enu.eye, { patchLocalToWorld, terrainOriginHeight });
  const aim = localSurfacePoint(enu.aim.east, enu.aim.up, enu.aim.north);
  if (terrainSampleWitness && typeof terrainSampleWitness.record === 'function') {
    terrainSampleWitness.record('aim', enu.aim);
  }
  if (!finitePoint(eye) || !finitePoint(aim)) throw RangeError('Finite forest far-pose surface points required');
  const forward = normalize3({ x: aim.x - eye.x, y: aim.y - eye.y, z: aim.z - eye.z });
  const upHint = typeof getBodyUp === 'function' ? getBodyUp(eye) : { x: 0, y: 1, z: 0 };
  if (!finitePoint(upHint)) throw RangeError('Finite body up required');
  let right = normalize3(cross3(upHint, forward));
  let up = normalize3(cross3(forward, right));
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
  panel.append(button, status);
  const dispose = () => {
    button.removeEventListener('click', click);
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
  FOREST_MATCHED_FAR_POSE_UTC,
  FOREST_MATCHED_FAR_POSE_ENU,
  FOREST_MATCHED_MID_POSE_ENU,
  FOREST_MATCHED_MID_POSE_TILE_PLAN_EXPECT,
  FOREST_AUTHORED_TILE_PITCH_M,
  FOREST_AUTHORED_TILE_GRID_MID_EN,
  FOREST_AUTHORED_TERRAIN_HALF_EXTENT_M,
  FOREST_FAR_POSE_PRESET_IDS,
  resolveForestFarPosePresetCatalogEntry,
  isForestEnuOnAuthoredPatch,
  forestQaEyeWorldFromEnu,
  resolveFarPose: resolveForestFarPoseQa,
  buildMatchedFarPose: buildForestMatchedFarPose,
  readRenderedCameraEvidence,
  captureForestFarPoseEvidence,
  installFarPose: installForestFarPoseQa,
});

if (typeof window !== 'undefined') window.EngineForestLodQa = api;