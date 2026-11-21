#!/usr/bin/env node
/**
 * Offline forest lit-route pair receipt checker.
 * Read-only over retained fixed-route TEMP captures; no browser/GPU/renderer.
 */
import {createHash} from 'node:crypto';
import {existsSync, readFileSync, readdirSync, statSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {inflateSync} from 'node:zlib';

export const FORMAT = 'forest-lit-route-pair-v1';
export const CAPTURE_FORMAT = 'forest-lit-route-pair-capture-v1';
export const FIXED_ROUTE_TEMP_DIR = 'air-forest-fixed-route-tiles-16';
/** Documented left lit scene crop (excludes HUD); 450×547 = 246,150 pixels. */
export const DEFAULT_LIT_SCENE_CROP = Object.freeze({x: 0, y: 0, width: 450, height: 547});
export const NEAR_BLACK_MEAN_RGB255 = 8;
export const MIN_GPU_SAMPLES = 1;

const fail = (message) => {
  const error = new Error(message);
  error.code = 'FOREST_LIT_ROUTE_PAIR';
  throw error;
};
const requireThat = (ok, message) => {
  if (!ok) fail(message);
};
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const isHex40 = (value) => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const deepFreeze = (value) => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
};

export function candidateFixedRouteTempRoots(env = process.env) {
  const roots = [];
  const push = (base) => {
    if (typeof base === 'string' && base.length > 0) roots.push(resolve(join(base, FIXED_ROUTE_TEMP_DIR)));
  };
  if (env.AIR_FOREST_FIXED_ROUTE_TEMP) roots.push(resolve(env.AIR_FOREST_FIXED_ROUTE_TEMP));
  push(env.TEMP);
  push(env.TMP);
  push(env.TMPDIR);
  if (env.LOCALAPPDATA) push(join(env.LOCALAPPDATA, 'Temp'));
  if (env.USERPROFILE) push(join(env.USERPROFILE, 'AppData', 'Local', 'Temp'));
  return [...new Set(roots)];
}

export function defaultFixedRouteTempRoot(env = process.env) {
  const candidates = candidateFixedRouteTempRoots(env);
  const existing = candidates.find((root) => existsSync(root));
  if (existing) return existing;
  requireThat(candidates.length > 0, 'OS TEMP path unavailable');
  return candidates[0];
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

/** Minimal 8-bit non-interlaced PNG → {width,height,channels,data}. */
export function decodePngRaster(bytes) {
  requireThat(Buffer.isBuffer(bytes) || bytes instanceof Uint8Array, 'PNG bytes required');
  const buf = Buffer.from(bytes);
  requireThat(buf.length >= 33 && buf.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), 'PNG signature');
  let offset = 8;
  const idats = [];
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = -1;
  let interlace = 1;
  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const data = buf.subarray(offset + 8, offset + 8 + length);
    requireThat(offset + 12 + length <= buf.length, 'PNG chunk bounds');
    if (type === 'IHDR') {
      requireThat(length === 13, 'IHDR size');
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') idats.push(data);
    else if (type === 'IEND') break;
    offset += 12 + length;
  }
  requireThat(width > 0 && height > 0 && bitDepth === 8 && interlace === 0, '8-bit non-interlaced PNG');
  requireThat(colorType === 2 || colorType === 6, 'RGB/RGBA PNG');
  const channels = colorType === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(idats));
  const stride = width * channels;
  requireThat(raw.length === (stride + 1) * height, 'PNG inflated size');
  const out = Buffer.alloc(width * height * channels);
  const prior = Buffer.alloc(stride);
  const recon = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const row = y * (stride + 1);
    const filter = raw[row];
    const src = raw.subarray(row + 1, row + 1 + stride);
    for (let i = 0; i < stride; i++) {
      const left = i >= channels ? recon[i - channels] : 0;
      const up = prior[i];
      const upLeft = i >= channels ? prior[i - channels] : 0;
      const x = src[i];
      let value = x;
      if (filter === 1) value = (x + left) & 255;
      else if (filter === 2) value = (x + up) & 255;
      else if (filter === 3) value = (x + ((left + up) >> 1)) & 255;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        const pr = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
        value = (x + pr) & 255;
      } else requireThat(filter === 0, 'PNG filter');
      recon[i] = value;
    }
    recon.copy(out, y * stride);
    recon.copy(prior);
  }
  return {width, height, channels, data: out};
}

export function cropRasterMeanRgb(raster, crop = DEFAULT_LIT_SCENE_CROP) {
  const {x, y, width, height} = crop;
  requireThat(
    Number.isInteger(x) && Number.isInteger(y) && Number.isInteger(width) && Number.isInteger(height)
      && x >= 0 && y >= 0 && width > 0 && height > 0
      && x + width <= raster.width && y + height <= raster.height,
    'lit scene crop bounds',
  );
  const {channels, data} = raster;
  let sum = 0;
  const pixels = width * height;
  const cropBytes = Buffer.alloc(pixels * channels);
  let o = 0;
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const i = ((y + row) * raster.width + (x + col)) * channels;
      sum += data[i] + data[i + 1] + data[i + 2];
      for (let c = 0; c < channels; c++) cropBytes[o++] = data[i + c];
    }
  }
  const meanRgb255 = sum / (pixels * 3);
  return {
    crop: {...crop},
    pixels,
    channels,
    meanRgb255,
    nearBlack: meanRgb255 < NEAR_BLACK_MEAN_RGB255,
    sha256: sha256(cropBytes),
  };
}

function extractWorldTime(href) {
  requireThat(typeof href === 'string' && href.length > 0, 'frame.href required');
  let url;
  try {
    url = new URL(href);
  } catch {
    fail('frame.href must be absolute URL');
  }
  const worldTime = url.searchParams.get('worldTime');
  requireThat(worldTime, 'worldTime query required');
  return worldTime;
}

function extractExposure(href, explicit) {
  if (explicit && typeof explicit === 'object') {
    requireThat(explicit.autoIso === false || explicit.mode === 'manual', 'manual exposure required');
    return deepFreeze({
      mode: explicit.mode || 'manual',
      autoIso: false,
      value: explicit.value ?? null,
      source: 'explicit',
    });
  }
  if (typeof href === 'string') {
    try {
      const url = new URL(href);
      const autoIso = url.searchParams.get('autoIso');
      const iso = url.searchParams.get('iso');
      if (autoIso === '0' || autoIso === 'false') {
        return deepFreeze({mode: 'manual', autoIso: false, value: iso == null ? null : Number(iso), source: 'href'});
      }
    } catch {
      /* handled below */
    }
  }
  return null;
}

function coverageFingerprint(coverage) {
  requireThat(coverage && typeof coverage === 'object', 'forestTileCoverage required');
  const keys = ['ok', 'tileCount', 'plannedTiles', 'coveredTrees', 'totalRuns', 'distinctModels'];
  for (const key of keys) requireThat(key in coverage, `coverage.${key} required`);
  requireThat(coverage.ok === true, 'coverage.ok');
  for (const key of keys.slice(1)) {
    requireThat(Number.isInteger(coverage[key]) && coverage[key] >= 0, `coverage.${key}`);
  }
  return {
    ok: true,
    tileCount: coverage.tileCount,
    plannedTiles: coverage.plannedTiles,
    coveredTrees: coverage.coveredTrees,
    totalRuns: coverage.totalRuns,
    distinctModels: coverage.distinctModels,
  };
}

function timingFingerprint(gpuFrame, gpuPasses, samples, gpuCapability) {
  requireThat(gpuCapability?.available === true, 'gpuCapability.available required');
  requireThat(gpuFrame && isFiniteNumber(gpuFrame.median) && isFiniteNumber(gpuFrame.p95), 'gpuFrame median/p95');
  requireThat(Number.isInteger(gpuFrame.count) && gpuFrame.count >= MIN_GPU_SAMPLES, 'gpuFrame.count');
  requireThat(gpuFrame.median > 0 && gpuFrame.p95 >= gpuFrame.median, 'gpuFrame positive ordered quantiles');
  requireThat(gpuPasses && typeof gpuPasses === 'object', 'gpuPasses required');
  const passNames = Object.keys(gpuPasses).sort();
  requireThat(passNames.length > 0, 'gpuPasses nonempty');
  const passes = {};
  for (const name of passNames) {
    const pass = gpuPasses[name];
    requireThat(pass && Number.isInteger(pass.count) && pass.count >= 0, `gpuPasses.${name}.count`);
    requireThat(isFiniteNumber(pass.median) && isFiniteNumber(pass.p95), `gpuPasses.${name} quantiles`);
    requireThat(pass.median >= 0 && pass.p95 >= pass.median, `gpuPasses.${name} ordered`);
    passes[name] = {count: pass.count, median: pass.median, p95: pass.p95};
  }
  let sampleStats = null;
  if (samples != null) {
    requireThat(Array.isArray(samples) && samples.length >= MIN_GPU_SAMPLES, 'gpu samples array');
    requireThat(samples.length === gpuFrame.count, 'gpu samples length must match gpuFrame.count');
    const values = samples.map((sample, index) => {
      const ms = typeof sample === 'number' ? sample : sample?.gpuFrameMs;
      requireThat(isFiniteNumber(ms) && ms > 0, `gpu sample[${index}]`);
      return ms;
    });
    const sorted = values.slice().sort((a, b) => a - b);
    const quantile = (p) => sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)];
    sampleStats = {
      count: values.length,
      median: quantile(0.5),
      p95: quantile(0.95),
      min: sorted[0],
      max: sorted.at(-1),
    };
  }
  return {gpuFrame: {count: gpuFrame.count, median: gpuFrame.median, p95: gpuFrame.p95}, passes, sampleStats, hasSamples: sampleStats != null};
}

function normalizePoseEntry(entry, index, {requireLitCropBytes = false, crop = DEFAULT_LIT_SCENE_CROP, shotBytes = null} = {}) {
  requireThat(entry && typeof entry === 'object', `route[${index}] object`);
  requireThat(Array.isArray(entry.pose) && entry.pose.length === 3 && entry.pose.every(isFiniteNumber), `route[${index}].pose`);
  const frame = entry.frame;
  requireThat(frame?.ok === true, `route[${index}].frame.ok`);
  const utc = extractWorldTime(frame.href);
  const exposure = extractExposure(frame.href, entry.exposure || frame.exposure);
  requireThat(exposure, `route[${index}] manual exposure lock missing`);
  const ctx = frame.context;
  requireThat(ctx?.scene === 'forest' && ctx.backend === 'webgpu', `route[${index}] forest/webgpu`);
  requireThat(
    Number.isInteger(ctx.renderWidth) && Number.isInteger(ctx.renderHeight)
      && Number.isInteger(ctx.displayWidth) && Number.isInteger(ctx.displayHeight)
      && isFiniteNumber(ctx.pixelScale) && isFiniteNumber(ctx.fov),
    `route[${index}] resolution/fov`,
  );
  const coverages = ctx.forestTileCoverage;
  requireThat(Array.isArray(coverages) && coverages.length === 1, `route[${index}] single coverage`);
  const coverage = coverageFingerprint(coverages[0]);
  const commands = entry.commands ?? frame.commands ?? coverages[0].commands ?? null;
  const commandFingerprint = commands == null
    ? null
    : (() => {
      requireThat(typeof commands === 'object', `route[${index}].commands`);
      const json = JSON.stringify(commands);
      return {sha256: sha256(Buffer.from(json, 'utf8')), json};
    })();
  const timing = timingFingerprint(frame.gpuFrame, frame.gpuPasses, entry.samples ?? frame.samples ?? null, frame.gpuCapability);
  let litCrop = entry.litSceneCrop || entry.litCrop || frame.litSceneCrop || null;
  if (!litCrop && shotBytes) {
    const raster = decodePngRaster(shotBytes);
    const stats = cropRasterMeanRgb(raster, crop);
    requireThat(!stats.nearBlack, `route[${index}] near-black lit crop`);
    litCrop = {
      ...stats.crop,
      pixels: stats.pixels,
      meanRgb255: stats.meanRgb255,
      source: 'derived-left-hud-excluded',
      rgbaSha256: stats.sha256,
      shotSha256: sha256(shotBytes),
    };
  }
  requireThat(litCrop && typeof litCrop === 'object', `route[${index}] lit scene crop required`);
  requireThat(
    Number.isInteger(litCrop.width) && Number.isInteger(litCrop.height)
      && litCrop.width * litCrop.height === litCrop.pixels
      && litCrop.pixels === DEFAULT_LIT_SCENE_CROP.width * DEFAULT_LIT_SCENE_CROP.height,
    `route[${index}] lit crop pixel count must be 246150`,
  );
  requireThat(isFiniteNumber(litCrop.meanRgb255), `route[${index}] lit crop meanRgb255`);
  requireThat(litCrop.meanRgb255 >= NEAR_BLACK_MEAN_RGB255, `route[${index}] near-black lit crop`);
  if (requireLitCropBytes) {
    requireThat(litCrop.rgbaSha256 || litCrop.shotSha256, `route[${index}] lit crop identity hash`);
  }
  const shot = entry.shot;
  requireThat(shot?.name && Number.isInteger(shot.bytes) && typeof shot.sha256 === 'string', `route[${index}].shot`);
  return deepFreeze({
    index,
    pose: entry.pose.map(Number),
    utc,
    exposure,
    resolution: {
      renderWidth: ctx.renderWidth,
      renderHeight: ctx.renderHeight,
      displayWidth: ctx.displayWidth,
      displayHeight: ctx.displayHeight,
      pixelScale: ctx.pixelScale,
      fov: ctx.fov,
    },
    cameraHeight: ctx.cameraHeight,
    cameraMode: ctx.cameraMode,
    coverage,
    commands: commandFingerprint,
    timing,
    litCrop: {
      x: litCrop.x ?? crop.x,
      y: litCrop.y ?? crop.y,
      width: litCrop.width,
      height: litCrop.height,
      pixels: litCrop.pixels,
      meanRgb255: litCrop.meanRgb255,
      source: litCrop.source || 'explicit',
      identity: litCrop.rgbaSha256 || litCrop.shotSha256 || null,
    },
    shot: {name: shot.name, bytes: shot.bytes, sha256: shot.sha256},
  });
}

function readRevision(meta, capture) {
  const fromCapture = capture?.revision || capture?.sourceRevision;
  if (isHex40(fromCapture)) {
    return {
      revision: fromCapture,
      dirty: capture.dirty === true,
      labeledCurrent: capture.labeledCurrent === true || capture.role === 'current',
      source: 'capture',
    };
  }
  const build = meta?.packageHashes?.buildInfo;
  const stage = meta?.packageHashes?.stageMeta?.revision;
  const revision = build?.revision || stage?.revision;
  requireThat(isHex40(revision), 'revision-tagged capture required (40-hex)');
  return {
    revision,
    dirty: build?.dirty === true || stage?.dirty === true,
    labeledCurrent: meta?.labeledCurrent === true || capture?.labeledCurrent === true || meta?.role === 'current',
    source: 'meta',
  };
}

/**
 * Load one fixed-route-style capture directory (…/results or parent with results/).
 * Optional capture.json supplies lit-pair envelope fields (revision/exposure/crops).
 */
export function loadForestLitRouteCapture(directory, options = {}) {
  requireThat(typeof directory === 'string' && directory.length > 0, 'capture directory');
  const root = resolve(directory);
  requireThat(existsSync(root) && statSync(root).isDirectory(), `capture directory missing: ${root}`);
  const resultsDir = existsSync(join(root, 'route.json')) ? root : join(root, 'results');
  requireThat(existsSync(join(resultsDir, 'route.json')), `route.json missing under ${root}`);
  const route = readJson(join(resultsDir, 'route.json'));
  requireThat(Array.isArray(route) && route.length >= 2, 'route.json must list >=2 poses');
  const metaPath = join(resultsDir, 'meta.json');
  const summaryPath = join(resultsDir, 'summary.json');
  const capturePath = [join(resultsDir, 'capture.json'), join(root, 'capture.json')].find((path) => existsSync(path));
  const meta = existsSync(metaPath) ? readJson(metaPath) : null;
  const summary = existsSync(summaryPath) ? readJson(summaryPath) : null;
  const capture = capturePath ? readJson(capturePath) : (options.capture || null);
  if (capture) requireThat(capture.format === CAPTURE_FORMAT || capture.format === FORMAT, 'capture format');
  const revisionInfo = readRevision(meta, capture);
  const crop = capture?.litSceneCrop || options.litSceneCrop || DEFAULT_LIT_SCENE_CROP;
  const deriveCrops = options.deriveLitCropsFromShots === true;
  const poses = route.map((entry, index) => {
    const shotName = entry.shot?.name;
    const shotPath = shotName ? join(resultsDir, shotName) : null;
    let shotBytes = null;
    if (shotPath && existsSync(shotPath)) {
      shotBytes = readFileSync(shotPath);
      if (entry.shot?.sha256) requireThat(sha256(shotBytes) === entry.shot.sha256, `shot hash ${shotName}`);
    }
    const enriched = capture?.poses?.[index] ? {...entry, ...capture.poses[index]} : entry;
    if (capture?.exposure && !enriched.exposure) enriched.exposure = capture.exposure;
    return normalizePoseEntry(enriched, index, {
      crop,
      shotBytes: deriveCrops ? shotBytes : null,
      requireLitCropBytes: Boolean(capture?.poses?.[index]?.litSceneCrop),
    });
  });
  const utc = poses[0].utc;
  const exposure = poses[0].exposure;
  const resolution = poses[0].resolution;
  for (const pose of poses) {
    requireThat(pose.utc === utc, 'route UTC must be constant');
    requireThat(JSON.stringify(pose.exposure) === JSON.stringify(exposure), 'route exposure must be constant');
    requireThat(JSON.stringify(pose.resolution) === JSON.stringify(resolution), 'route resolution must be constant');
  }
  return deepFreeze({
    format: FORMAT,
    directory: root,
    resultsDir,
    revision: revisionInfo.revision,
    dirty: revisionInfo.dirty,
    labeledCurrent: revisionInfo.labeledCurrent,
    revisionSource: revisionInfo.source,
    utc,
    exposure,
    resolution,
    poseCount: poses.length,
    poses,
    summaryVerdict: summary?.verdict ?? null,
    metaVariant: meta?.VARIANT ?? null,
    targetPath: meta?.targetPath ?? summary?.targetPath ?? null,
  });
}

function sameJson(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Compare two revision-tagged lit-route captures. Fail closed on incomplete or incomparable evidence.
 */
export function compareForestLitRoutePair(baseline, candidate, options = {}) {
  requireThat(baseline?.format === FORMAT && candidate?.format === FORMAT, 'normalized captures required');
  requireThat(baseline.revision !== candidate.revision, 'two distinct revision-tagged captures required');
  const currentRevision = options.currentRevision || null;
  for (const side of [baseline, candidate]) {
    if (side.labeledCurrent) {
      requireThat(isHex40(currentRevision), 'currentRevision required when a capture is labelled current');
      requireThat(side.revision === currentRevision, 'old artifact mislabelled as current');
      requireThat(side.dirty === false, 'current-labelled capture must be clean');
    }
  }
  requireThat(baseline.utc === candidate.utc, 'UTC mismatch');
  requireThat(sameJson(baseline.exposure, candidate.exposure), 'exposure mismatch');
  requireThat(sameJson(baseline.resolution, candidate.resolution), 'resolution mismatch');
  requireThat(baseline.poseCount === candidate.poseCount, 'route length mismatch');
  const poseReports = [];
  for (let i = 0; i < baseline.poseCount; i++) {
    const a = baseline.poses[i];
    const b = candidate.poses[i];
    requireThat(sameJson(a.pose, b.pose), `pose[${i}] camera pose mismatch`);
    requireThat(a.cameraMode === b.cameraMode, `pose[${i}] cameraMode mismatch`);
    requireThat(sameJson(a.coverage, b.coverage), `pose[${i}] LOD coverage mismatch`);
    if (a.commands || b.commands) {
      requireThat(a.commands && b.commands, `pose[${i}] commands must be present on both sides`);
      requireThat(a.commands.sha256 === b.commands.sha256, `pose[${i}] LOD commands mismatch`);
    }
    requireThat(a.timing.hasSamples === b.timing.hasSamples, `pose[${i}] incomparable FPS (samples presence)`);
    if (a.timing.hasSamples) {
      requireThat(a.timing.sampleStats.count === b.timing.sampleStats.count, `pose[${i}] incomparable FPS (sample count)`);
    } else {
      requireThat(
        a.timing.gpuFrame.count === b.timing.gpuFrame.count,
        `pose[${i}] incomparable FPS (gpuFrame.count)`,
      );
    }
    requireThat(a.litCrop.pixels === b.litCrop.pixels, `pose[${i}] lit crop size mismatch`);
    requireThat(a.litCrop.width === b.litCrop.width && a.litCrop.height === b.litCrop.height, `pose[${i}] lit crop shape`);
    poseReports.push({
      index: i,
      pose: a.pose,
      coverage: a.coverage,
      baselineGpuMs: a.timing.gpuFrame,
      candidateGpuMs: b.timing.gpuFrame,
      baselineMeanRgb255: a.litCrop.meanRgb255,
      candidateMeanRgb255: b.litCrop.meanRgb255,
      hasSamples: a.timing.hasSamples,
    });
  }
  return deepFreeze({
    status: 'forest-lit-route-pair-comparable',
    format: FORMAT,
    baselineRevision: baseline.revision,
    candidateRevision: candidate.revision,
    utc: baseline.utc,
    exposure: baseline.exposure,
    resolution: baseline.resolution,
    poseCount: baseline.poseCount,
    poses: poseReports,
    performanceAccepted: false,
    fpsAccepted: false,
    visualAccepted: false,
    ordinaryAccepted: false,
    scope: 'Offline receipt comparability only. Not warmed FPS, browser visual, or deploy acceptance.',
  });
}

export function inspectRetainedFixedRouteTemp(options = {}) {
  const root = options.root || defaultFixedRouteTempRoot(options.env || process.env);
  if (!existsSync(root)) {
    return deepFreeze({
      available: false,
      root,
      status: 'fixed-route-temp-missing',
      usableAsLitPairCapture: false,
      gaps: ['TEMP air-forest-fixed-route-tiles-16 not present'],
    });
  }
  const gaps = [];
  let capture = null;
  try {
    capture = loadForestLitRouteCapture(root, {deriveLitCropsFromShots: true, ...options});
  } catch (error) {
    gaps.push(error.message);
    // Structural probe without lit/exposure gates for diagnostics.
    try {
      const resultsDir = existsSync(join(root, 'route.json')) ? root : join(root, 'results');
      const meta = existsSync(join(resultsDir, 'meta.json')) ? readJson(join(resultsDir, 'meta.json')) : null;
      const route = readJson(join(resultsDir, 'route.json'));
      const revision = meta?.packageHashes?.buildInfo?.revision || null;
      const href = route?.[0]?.frame?.href || '';
      const exposure = extractExposure(href, route?.[0]?.exposure);
      if (!exposure) gaps.push('manual exposure lock absent on retained fixed-route href');
      if (!isHex40(revision)) gaps.push('revision tag missing/invalid');
      const hasSamples = route.some((entry) => Array.isArray(entry.samples) || Array.isArray(entry.frame?.samples));
      if (!hasSamples) gaps.push('explicit GPU timing samples not recorded (quantiles only)');
      const shotNames = readdirSync(resultsDir).filter((name) => /^pose-\d+\.png$/i.test(name));
      if (shotNames.length !== route.length) gaps.push('pose PNG count mismatch');
      return deepFreeze({
        available: true,
        root,
        resultsDir,
        status: 'fixed-route-temp-incomplete-for-lit-pair',
        usableAsLitPairCapture: false,
        revision,
        dirty: meta?.packageHashes?.buildInfo?.dirty === true,
        poseCount: Array.isArray(route) ? route.length : 0,
        gaps: [...new Set(gaps)],
      });
    } catch (inner) {
      gaps.push(inner.message);
      return deepFreeze({
        available: true,
        root,
        status: 'fixed-route-temp-unreadable',
        usableAsLitPairCapture: false,
        gaps: [...new Set(gaps)],
      });
    }
  }
  return deepFreeze({
    available: true,
    root,
    status: 'fixed-route-temp-loadable',
    usableAsLitPairCapture: true,
    revision: capture.revision,
    dirty: capture.dirty,
    poseCount: capture.poseCount,
    gaps,
    capture,
  });
}

export function main(argv = process.argv.slice(2), env = process.env) {
  if (argv[0] === 'inspect-temp') {
    const report = inspectRetainedFixedRouteTemp({env});
    console.log(JSON.stringify(report, null, 2));
    return report.usableAsLitPairCapture ? 0 : 2;
  }
  if (argv[0] === 'compare') {
    requireThat(argv.length === 3 || argv.length === 4, 'Usage: compare <baselineDir> <candidateDir> [currentRevision]');
    const baseline = loadForestLitRouteCapture(argv[1], {deriveLitCropsFromShots: true});
    const candidate = loadForestLitRouteCapture(argv[2], {deriveLitCropsFromShots: true});
    const report = compareForestLitRoutePair(baseline, candidate, {currentRevision: argv[3] || null});
    console.log(JSON.stringify(report, null, 2));
    return 0;
  }
  fail('Usage: forest-lit-route-pair.mjs inspect-temp | compare <baseline> <candidate> [currentRevision]');
}

const isDirect = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirect) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(error.message || error);
    process.exitCode = 1;
  }
}
