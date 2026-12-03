/**
 * Opt-in floor-focused sparse glass optics paired with committed frame-198 witness ray hits.
 * Uses GPU vertical-ray XZ when present; does not redefine the shared view pass.
 */
import { packGlassViewCamera } from '../engine/game/glass-view-camera.mjs';
import { createGlassLiquidView } from '../rhi/glass-liquid-view.mjs';
import { packSparseRayFixture } from './sparse-ray-fixtures.mjs';
import { FLOOR_WITNESS_DEFAULT_CONTROLS } from './glass-sparse-floor-witness.mjs';

const f32 = Math.fround;

export const SPARSE_FLOOR_VIEW_SCOPE =
  'Floor-focused glass optics after committed sparse witness; not conserved volume, puddle quality, or full-scene FPS';

export const FLOOR_VIEW_COMMITTED_FRAME = 198;

export const FLOOR_VIEW_DEFAULT_MERGE_RADIUS_M = 0.012;

/** Authored glass-liquid-view back wall; test-only LOS guard for floorView overhead. */
export const FLOOR_VIEW_AUTHORED_BACK_WALL = Object.freeze({
  z: -0.25,
  halfExtentX: 0.55,
  yMax: 0.45,
});

export const FLOOR_VIEW_OVERHEAD_DEFAULTS = Object.freeze({
  heightM: 0.38,
  tiltXM: 0.05,
  targetHeightM: 0.002,
});

/** Merge valid vertical-ray XZ hits; cell corners must not become distinct sites. */
export function clusterFloorRayHitSites(rays, options = {}) {
  const mergeRadius = f32(options.mergeRadius ?? FLOOR_VIEW_DEFAULT_MERGE_RADIUS_M);
  if (!Array.isArray(rays) || rays.length === 0) {
    return Object.freeze({ sites: Object.freeze([]), mergeRadius, distinct: 0, inputRays: 0 });
  }
  const hits = rays
    .filter(r => r?.hit && r.valid && Array.isArray(r.xz) && r.xz.length === 2)
    .map(r => Object.freeze({
      xz: Object.freeze([f32(r.xz[0]), f32(r.xz[1])]),
      hitY: r.hitY != null ? f32(r.hitY) : null,
      kind: r.kind ?? 'evidence',
    }));
  const clusters = [];
  for (const hit of hits) {
    let merged = false;
    for (const cluster of clusters) {
      const dx = f32(hit.xz[0] - cluster.centroid[0]);
      const dz = f32(hit.xz[1] - cluster.centroid[1]);
      if (Math.hypot(dx, dz) > mergeRadius) continue;
      const n = cluster.count + 1;
      const cx = f32((cluster.centroid[0] * cluster.count + hit.xz[0]) / n);
      const cz = f32((cluster.centroid[1] * cluster.count + hit.xz[1]) / n);
      cluster.centroid = Object.freeze([cx, cz]);
      cluster.count = n;
      cluster.hits.push(hit);
      const xs = cluster.hits.map(h => h.xz[0]);
      const zs = cluster.hits.map(h => h.xz[1]);
      cluster.coverage = Object.freeze({
        count: n,
        spanX: f32(Math.max(...xs) - Math.min(...xs)),
        spanZ: f32(Math.max(...zs) - Math.min(...zs)),
      });
      merged = true;
      break;
    }
    if (!merged) {
      clusters.push({
        centroid: Object.freeze([...hit.xz]),
        count: 1,
        hits: [hit],
        coverage: Object.freeze({ count: 1, spanX: 0, spanZ: 0 }),
      });
    }
  }
  const sites = clusters.map((c, index) => Object.freeze({
    index,
    centroid: c.centroid,
    coverage: c.coverage,
    rayCount: c.count,
    orientationRad: f32(Math.atan2(c.centroid[0], c.centroid[1])),
  }));
  return Object.freeze({
    sites: Object.freeze(sites),
    mergeRadius,
    distinct: sites.length,
    inputRays: hits.length,
  });
}

/** Ray segment eye→target must not cross the authored back-wall rectangle. */
export function floorViewCameraLineOfSightClear(eye, target, floorY, wall = FLOOR_VIEW_AUTHORED_BACK_WALL) {
  const ro = eye.map(f32);
  const tgt = target.map(f32);
  const seg = tgt.map((t, i) => f32(t - ro[i]));
  const len = f32(Math.hypot(...seg));
  if (!(len > 1e-6)) return Object.freeze({ clear: false, reason: 'degenerate segment' });
  const rd = seg.map(v => f32(v / len));
  const wz = f32(wall.z);
  if (Math.abs(rd[2]) <= 1e-8) {
    return Object.freeze({ clear: true, wallHitT: null });
  }
  const tWall = f32((wz - ro[2]) / rd[2]);
  if (tWall <= 1e-6 || tWall >= len) {
    return Object.freeze({ clear: true, wallHitT: tWall, segmentM: len });
  }
  const px = f32(ro[0] + rd[0] * tWall);
  const py = f32(ro[1] + rd[1] * tWall);
  const fy = f32(floorY);
  const blocked = Math.abs(px) <= f32(wall.halfExtentX) && py >= fy && py <= f32(wall.yMax);
  return Object.freeze({
    clear: !blocked,
    wallHitT: tWall,
    segmentM: len,
    hitXZ: Object.freeze([px, py]),
    reason: blocked ? 'authored back wall occludes spill' : null,
  });
}

export function pickPrimaryValidatedFloorCluster(clusterReport) {
  const sites = clusterReport?.sites ?? [];
  if (!sites.length) return null;
  let best = sites[0];
  for (const site of sites) {
    if ((site.rayCount ?? 1) > (best.rayCount ?? 1)) best = site;
  }
  return Object.freeze({
    site: best,
    index: best.index ?? 0,
    cluster: Object.freeze({
      ...clusterReport,
      sites: Object.freeze([best]),
      distinct: 1,
    }),
  });
}

export function diffFloorViewRgbPixels(wet, dry) {
  if (!(wet instanceof Uint8Array) || !(dry instanceof Uint8Array) || wet.length !== dry.length) {
    throw new TypeError('wet/dry rgba buffers must match length');
  }
  let differingChannels = 0;
  let sumAbsRgb = 0;
  let maxChannelDelta = 0;
  for (let i = 0; i < wet.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      const d = Math.abs(wet[i + c] - dry[i + c]);
      if (d) {
        differingChannels++;
        sumAbsRgb += d;
        if (d > maxChannelDelta) maxChannelDelta = d;
      }
    }
    if (wet[i + 3] !== dry[i + 3]) differingChannels++;
  }
  return Object.freeze({
    byteLength: wet.length,
    rgbChannels: wet.length / 4 * 3,
    differingChannels,
    sumAbsRgb,
    maxChannelDelta,
    rawDiffRatio: f32(differingChannels / Math.max(1, wet.length)),
  });
}

export function compositeFloorViewSideBySide(wet, dry, width, height) {
  if (wet.length !== dry.length) throw new RangeError('side-by-side rgba length');
  const out = new Uint8ClampedArray(wet.length * 2);
  const rowBytes = width * 4;
  for (let y = 0; y < height; y++) {
    const row = y * rowBytes;
    out.set(wet.subarray(row, row + rowBytes), row * 2);
    out.set(dry.subarray(row, row + rowBytes), row * 2 + rowBytes);
  }
  return Object.freeze({ data: out, width: width * 2, height });
}

/** Keep authored eye; aim at weighted floor spill centroid. */
export function buildFloorFocusedCamera(scene, clusterReport, options = {}) {
  const { sites } = clusterReport;
  if (!sites?.length) throw new RangeError('floor view requires clustered ray sites');
  const floorY = f32(scene.floorY);
  const eye = scene.camera.position.map(f32);
  let wx = 0;
  let wz = 0;
  let weight = 0;
  for (const site of sites) {
    const w = site.rayCount ?? 1;
    wx += site.centroid[0] * w;
    wz += site.centroid[1] * w;
    weight += w;
  }
  const cx = f32(wx / weight);
  const cz = f32(wz / weight);
  const lift = f32(options.targetHeightM ?? 0.003);
  const target = Object.freeze([cx, f32(floorY + lift), cz]);
  const eyeToCentroidM = f32(Math.hypot(f32(eye[0] - cx), f32(eye[2] - cz)));
  return Object.freeze({
    position: Object.freeze([...eye]),
    target,
    floorCentroid: Object.freeze([cx, floorY, cz]),
    orientation: Object.freeze({
      yawRad: f32(Math.atan2(cx - eye[0], cz - eye[2])),
      eyeToCentroidM,
      authoredEye: Object.freeze([...eye]),
    }),
  });
}

export function packFloorFocusedGlassViewCamera(scene, aspect, clusterReport, options = {}) {
  const camera = buildFloorFocusedCamera(scene, clusterReport, options);
  const viewScene = {
    ...scene,
    camera: Object.freeze({ position: camera.position, target: camera.target }),
  };
  return Object.freeze({
    packed: packGlassViewCamera(viewScene, aspect, options),
    camera,
    cluster: clusterReport,
  });
}

/** Tilted overhead eye above one validated spill cluster; LOS cleared of authored wall. */
export function buildOverheadFloorFocusedCamera(scene, primaryPick, options = {}) {
  if (!primaryPick?.site) throw new RangeError('overhead floor view requires a primary spill cluster');
  const { site } = primaryPick;
  const floorY = f32(scene.floorY);
  const cx = f32(site.centroid[0]);
  const cz = f32(site.centroid[1]);
  const heightM = f32(options.overheadHeightM ?? FLOOR_VIEW_OVERHEAD_DEFAULTS.heightM);
  const tiltXM = f32(options.overheadTiltXM ?? FLOOR_VIEW_OVERHEAD_DEFAULTS.tiltXM);
  const lift = f32(options.targetHeightM ?? FLOOR_VIEW_OVERHEAD_DEFAULTS.targetHeightM);
  const eye = Object.freeze([f32(cx + tiltXM), f32(floorY + heightM), cz]);
  const target = Object.freeze([cx, f32(floorY + lift), cz]);
  const lineOfSight = floorViewCameraLineOfSightClear(eye, target, floorY);
  if (!lineOfSight.clear) {
    throw new RangeError(lineOfSight.reason ?? 'overhead line of sight blocked');
  }
  return Object.freeze({
    mode: 'overhead',
    position: eye,
    target,
    floorCentroid: Object.freeze([cx, floorY, cz]),
    primaryCluster: Object.freeze({
      index: primaryPick.index,
      centroid: site.centroid,
      rayCount: site.rayCount ?? 1,
      coverage: site.coverage,
    }),
    orientation: Object.freeze({
      tiltXM,
      overheadHeightM: heightM,
      eyeToCentroidM: f32(Math.hypot(f32(eye[0] - cx), f32(eye[1] - floorY), f32(eye[2] - cz))),
      lineOfSight,
    }),
  });
}

export function packOverheadFloorFocusedGlassViewCamera(scene, aspect, primaryPick, options = {}) {
  const camera = buildOverheadFloorFocusedCamera(scene, primaryPick, options);
  const viewScene = {
    ...scene,
    camera: Object.freeze({ position: camera.position, target: camera.target }),
  };
  return Object.freeze({
    packed: packGlassViewCamera(viewScene, aspect, options),
    camera,
    cluster: primaryPick.cluster,
  });
}

export function floorRaySitesFromVerticalProbe(verticalRayProbe, options = {}) {
  if (!verticalRayProbe || verticalRayProbe === 'not-run') {
    return Object.freeze({ sites: Object.freeze([]), distinct: 0, source: 'not-run', inputRays: 0 });
  }
  const useGpu = verticalRayProbe.mode === 'gpu' && Array.isArray(verticalRayProbe.gpu);
  const evidence = useGpu ? verticalRayProbe.gpu.slice(1) : (verticalRayProbe.evidence ?? []);
  const mergeRadius = f32(
    options.mergeRadius
    ?? (verticalRayProbe.plan?.rise ? verticalRayProbe.plan.rise * 0.15 : FLOOR_VIEW_DEFAULT_MERGE_RADIUS_M),
  );
  const clustered = clusterFloorRayHitSites(evidence, { mergeRadius });
  return Object.freeze({ ...clustered, source: useGpu ? 'gpu-hit-xz' : 'cpu-hit-xz' });
}

export async function readCommittedSparsePublication(device, fieldGpu) {
  const fieldSize = fieldGpu.size;
  if (!Number.isSafeInteger(fieldSize) || fieldSize <= 0) throw new RangeError('committed field size');
  const read = device.createBuffer({
    size: fieldSize,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  });
  try {
    const encoder = device.createCommandEncoder();
    encoder.copyBufferToBuffer(fieldGpu, 0, read, 0, fieldSize);
    device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const bytes = read.getMappedRange().slice(0);
    read.unmap();
    return new Uint32Array(bytes);
  } finally {
    read.destroy();
  }
}

function packEmptySparseWithCommittedPose(publication, tileCells = 8) {
  const floats = new Float32Array(publication.buffer, publication.byteOffset, publication.length);
  const pitch = f32(floats[4]);
  const { words, status } = packSparseRayFixture([], { pitch, tileCells });
  const out = new Float32Array(words.buffer);
  for (let i = 16; i <= 23; i++) out[i] = f32(floats[i]);
  return Object.freeze({ words, status, byteLength: words.byteLength });
}

/**
 * After authored-camera checkpoints: render floor-focused optics on the committed field,
 * optionally a dry empty-packet control without mutating the committed solver buffers.
 */
function summarizeOpticalCapture(optical) {
  return Object.freeze({
    gpuViewMs: optical.gpuViewMs ?? null,
    invalidPixels: optical.invalidPixels,
    exhaustedPixels: optical.exhaustedPixels,
    diagnostics: optical.diagnostics,
    samples: optical.samples,
    hasRgb: optical.data instanceof Uint8Array,
  });
}

export async function renderCommittedSparseFloorViews(ctx) {
  const {
    device,
    renderer,
    capture,
    scene,
    aspect,
    floorWitness,
    opticalSource,
    renderOptions = {},
    committedPublication = null,
    dryControl = FLOOR_WITNESS_DEFAULT_CONTROLS.dry,
    viewMode = 'authored',
  } = ctx;
  const vertical = floorWitness?.verticalRayProbe;
  if (!vertical || vertical === 'not-run') {
    return Object.freeze({
      scope: SPARSE_FLOOR_VIEW_SCOPE,
      committedFrame: FLOOR_VIEW_COMMITTED_FRAME,
      unavailable: Object.freeze({ reason: 'verticalRayProbe missing; set floorWitness=1' }),
    });
  }
  if (vertical.mode === 'unavailable') {
    return Object.freeze({
      scope: SPARSE_FLOOR_VIEW_SCOPE,
      committedFrame: FLOOR_VIEW_COMMITTED_FRAME,
      unavailable: Object.freeze({ reason: vertical.reason ?? 'vertical probe unavailable' }),
    });
  }
  const cluster = floorRaySitesFromVerticalProbe(vertical);
  if (!cluster.distinct) {
    return Object.freeze({
      scope: SPARSE_FLOOR_VIEW_SCOPE,
      committedFrame: FLOOR_VIEW_COMMITTED_FRAME,
      cluster,
      unavailable: Object.freeze({ reason: 'no clustered valid floor ray sites' }),
    });
  }
  const overhead = viewMode === 'overhead';
  const primaryPick = overhead ? pickPrimaryValidatedFloorCluster(cluster) : null;
  if (overhead && !primaryPick) {
    return Object.freeze({
      scope: SPARSE_FLOOR_VIEW_SCOPE,
      committedFrame: FLOOR_VIEW_COMMITTED_FRAME,
      viewMode,
      cluster,
      unavailable: Object.freeze({ reason: 'no primary validated floor cluster' }),
    });
  }
  const packCamera = overhead
    ? () => packOverheadFloorFocusedGlassViewCamera(scene, aspect, primaryPick)
    : () => packFloorFocusedGlassViewCamera(scene, aspect, cluster);
  const { packed, camera, cluster: viewCluster } = packCamera();
  const floorOptical = await capture(renderer, packed);
  const authoredEye = scene.camera.position.map(f32);
  const authoredLos = overhead
    ? floorViewCameraLineOfSightClear(
      authoredEye,
      [f32(primaryPick.site.centroid[0]), f32(scene.floorY + 0.003), f32(primaryPick.site.centroid[1])],
      scene.floorY,
    )
    : null;
  const base = Object.freeze({
    scope: SPARSE_FLOOR_VIEW_SCOPE,
    committedFrame: FLOOR_VIEW_COMMITTED_FRAME,
    viewMode: overhead ? 'overhead' : 'authored',
    cluster: viewCluster,
    camera,
    dryControlXZ: Object.freeze([f32(dryControl[0]), f32(dryControl[2])]),
    authoredCameraUnchanged: !overhead,
    ...(overhead ? Object.freeze({
      primaryClusterIndex: primaryPick.index,
      authoredEyeLosToPrimary: authoredLos,
      wall: FLOOR_VIEW_AUTHORED_BACK_WALL,
    }) : null),
    floorOptical: summarizeOpticalCapture(floorOptical),
  });
  if (!opticalSource || !committedPublication) {
    return Object.freeze({
      ...base,
      dryOptical: Object.freeze({
        available: false,
        reason: 'dry visual needs optics shader and committed publication readback',
      }),
    });
  }
  try {
    const pub = committedPublication instanceof Uint32Array
      ? committedPublication
      : new Uint32Array(committedPublication);
    const empty = packEmptySparseWithCommittedPose(pub);
    const fieldDry = device.createBuffer({
      size: empty.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    const statusDry = device.createBuffer({
      size: 16,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(fieldDry, 0, empty.words);
    device.queue.writeBuffer(statusDry, 0, empty.status);
    const dryRenderer = await createGlassLiquidView(device, fieldDry, opticalSource, 'rgba8unorm', {
      surfaceModel: 'sparse-geometric',
      status: statusDry,
      ...renderOptions,
    });
    try {
      const dryOptical = await capture(dryRenderer, packed);
      const wetData = floorOptical.data;
      const dryData = dryOptical.data;
      const rgbDiff = (wetData instanceof Uint8Array && dryData instanceof Uint8Array)
        ? diffFloorViewRgbPixels(wetData, dryData)
        : Object.freeze({ unavailable: true, reason: 'capture did not retain rgba buffers' });
      return Object.freeze({
        ...base,
        rgbDiff,
        dryOptical: Object.freeze({
          available: true,
          ...summarizeOpticalCapture(dryOptical),
          scope: 'empty sparse packet, final pose copied; committed pour field untouched',
        }),
        ...(overhead && wetData instanceof Uint8Array && dryData instanceof Uint8Array
          ? Object.freeze({ wetRgb: wetData, dryRgb: dryData })
          : null),
      });
    } finally {
      await dryRenderer.dispose();
      fieldDry.destroy();
      statusDry.destroy();
    }
  } catch (error) {
    return Object.freeze({
      ...base,
      dryOptical: Object.freeze({
        available: false,
        reason: String(error?.message ?? error),
      }),
    });
  }
}