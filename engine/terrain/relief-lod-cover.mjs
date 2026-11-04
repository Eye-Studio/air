import { isOwnedReliefLodAsset } from './relief-lod-asset.mjs';
import { sphericalReliefBounds, classifyReliefPatch, projectReliefLodError } from './relief-lod-projection.mjs';
import { createFineReliefRenderLod, fineReliefLodCellBounds, fineReliefLodSamplingBudget } from './fine-relief-render-lod.mjs';
import { fineReliefSourceSnapshot, FINE_SIZE } from './fine-relief.mjs';

const ownedRegions = new WeakMap();
const finite = value => typeof value === 'number' && Number.isFinite(value);

function summarize(level) {
  const summaries = [{ width: level.width - 1, height: level.height - 1,
    errors: level.errors, ranges: level.ranges }];
  let last = summaries[0];
  while (last.width > 1 || last.height > 1) {
    const width = Math.ceil(last.width / 2), height = Math.ceil(last.height / 2);
    const errors = new Float64Array(width * height), ranges = new Float64Array(width * height * 2);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const at = y * width + x;
      let low = Infinity, high = -Infinity, error = 0;
      for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
        const cx = x * 2 + dx, cy = y * 2 + dy;
        if (cx >= last.width || cy >= last.height) continue;
        const child = cy * last.width + cx;
        low = Math.min(low, last.ranges[2 * child]); high = Math.max(high, last.ranges[2 * child + 1]);
        error = Math.max(error, last.errors[child]);
      }
      errors[at] = error; ranges[2 * at] = low; ranges[2 * at + 1] = high;
    }
    last = { width, height, errors, ranges }; summaries.push(last);
  }
  return summaries;
}

function createRegion({ assets, sourceGeneration, frameId, sourceKey, radius,
  south, north, west, longitudeSpan, geodeticModel = 'sphere' }, readBounds, context = {}) {
  if (geodeticModel !== 'sphere') throw RangeError('Unsupported LOD geography model');
  if (!Array.isArray(assets) || !assets.length || assets.length > 16 || !assets.every(isOwnedReliefLodAsset)) {
    throw TypeError('Verified owned LOD assets required');
  }
  const sorted = [...assets].sort((a, b) => b.levelIndex - a.levelIndex), indices = new Set();
  const first = sorted[0];
  for (const asset of sorted) {
    if (asset.sourceGeneration !== sourceGeneration || asset.sourceWidth !== first.sourceWidth
      || asset.sourceHeight !== first.sourceHeight || indices.has(asset.levelIndex)) throw Error('Mixed LOD source/levels');
    indices.add(asset.levelIndex);
  }
  if (!indices.has(0) || !(south < north) || !(longitudeSpan > 0)) throw Error('Canonical level and nonempty geography required');
  const identity = { frameId, sourceKey, generation: sourceGeneration };
  const geography = { radius, south, north, west, longitudeSpan };
  const levels = sorted.filter(a => a.levelIndex > 0).map(asset => {
    const proof = readBounds(asset);
    return { index: asset.levelIndex, width: asset.width, height: asset.height,
      errors: proof.cellErrorBoundsM, ranges: proof.cellHeightBoundsM };
  });
  for (const level of levels) level.summaries = summarize(level);
  const envelope = context.wholeRange ?? (levels.length ? levels[0].ranges : first.heights);
  let low = Infinity, high = -Infinity;
  for (const n of envelope) { low = Math.min(low, n); high = Math.max(high, n); }
  const whole = sphericalReliefBounds({ ...identity, ...geography, heightMin: low, heightMax: high });
  const region = Object.freeze({ model: context.model ?? 'raw-relief-lod-region-v1',
    ...(context.numericContext ? { numericContext: context.numericContext } : {}),
    geometryContext: context.geometryContext ?? null, geodeticModel, sourceGeneration, frameId, sourceKey,
    levels: Object.freeze(sorted.map(asset => Object.freeze({ levelIndex: asset.levelIndex,
      width: asset.width, height: asset.height, artifactSha256: asset.artifactSha256 }))) });
  ownedRegions.set(region, { identity, geography, whole, levels });
  return region;
}

/** Preparation-time raw-field region. Geography is trusted caller data, not encoded in ALODv1. */
export function createReliefLodRegion(options) {
  return createRegion(options, asset => asset);
}

/** Parent-aware SINGLE fine-window CPU model; no point/dual-window or GPU admission. */
export async function createFineReliefLodRegion(canonical, assets, { frameId, sourceKey, samplingError } = {}) {
  const samplingInput = samplingError === undefined ? null : {
    latitudeErrorDeg: samplingError?.latitudeErrorDeg, longitudeErrorDeg: samplingError?.longitudeErrorDeg };
  if (samplingInput && !Object.values(samplingInput).every(n => finite(n) && n >= 0 && n <= 1)) {
    throw RangeError('Explicit geographic sampling errors in degrees required');
  }
  if (!Array.isArray(assets) || !assets.length || !assets.every(isOwnedReliefLodAsset)
    || !assets.some(a => a.levelIndex === 0)) throw TypeError('Owned assets including canonical L0 required');
  const snapshot = [...assets];
  const views = await Promise.all(snapshot.map(a => createFineReliefRenderLod(canonical, a)));
  const first = views[0], geo = first.geography, extent = (FINE_SIZE - 1) / 60;
  const west = geo.x * 5 - 180 - .5 / 60, north = 90 - geo.y * 5 + .5 / 60;
  const certificates = new Map(snapshot.map((a, i) => [a, views[i]]));
  const budgets = samplingInput ? new Map(snapshot.map((a, i) => [a, fineReliefLodSamplingBudget(views[i], samplingInput)])) : null;
  let wholeRange = null;
  if (budgets || !snapshot.some(a => a.levelIndex > 0)) {
    const source = fineReliefSourceSnapshot(canonical), guard = first.blendRoundoffM
      + (budgets ? Math.max(...[...budgets.values()].map(b => b.heightErrorBudgetM)) : 0);
    wholeRange = [Math.min(source.minimum, source.parentMinimum) - guard,
      Math.max(source.maximum, source.parentMaximum) + guard];
  }
  return createRegion({ assets: snapshot, sourceGeneration: first.sourceGeneration, frameId, sourceKey,
    radius: geo.radius, south: north - extent, north, west, longitudeSpan: extent },
  asset => {
    const proof = fineReliefLodCellBounds(certificates.get(asset));
    if (!budgets) return proof;
    const error = budgets.get(asset).heightErrorBudgetM, errors = proof.cellErrorBoundsM, ranges = proof.cellHeightBoundsM;
    for (let i = 0; i < errors.length; i++) {
      errors[i] += error; ranges[2 * i] -= error; ranges[2 * i + 1] += error;
    }
    return { cellErrorBoundsM: errors, cellHeightBoundsM: ranges };
  }, {
    model: budgets ? 'blended-fine-relief-lod-region-sampling-budget-v1' : 'blended-fine-relief-lod-region-v1', wholeRange,
    numericContext: budgets ? Object.freeze({ model: 'fine-relief-lod-sampling-budget-engineering-v1',
      runtimeAdmitted: false, gpuErrorCertified: false, ...samplingInput,
      levels: Object.freeze(views.map((v, i) => Object.freeze({ levelIndex: v.levelIndex,
        heightErrorBudgetM: budgets.get(snapshot[i]).heightErrorBudgetM }))) }) : null,
    geometryContext: Object.freeze({ ...geo, canonicalPacketSha256: first.canonicalPacketSha256 }),
  });
}

/** One uniform level over the entire raw region, not independent per-cell LOD/stitching. */
export function planReliefLodRegion(region, { camera, errorBudgetPx = 1, maxChecks = 4096, extraErrorM = 0 } = {}) {
  const data = ownedRegions.get(region);
  if (!data) throw TypeError('Owned LOD region required');
  if (!finite(errorBudgetPx) || errorBudgetPx <= 0 || !finite(extraErrorM) || extraErrorM < 0
    || !Number.isInteger(maxChecks) || maxChecks < 1 || maxChecks > 1048576) throw RangeError('Invalid LOD cover budget');
  let checkedBounds = 0;
  const rejected = [];
  const result = (kind, reason, extra = {}) => Object.freeze({ kind, reason, runtimeAdmitted: false,
    ...(region.numericContext ? { numericContext: region.numericContext } : {}),
    geometryModel: region.model, geometryContext: region.geometryContext,
    sourceGeneration: region.sourceGeneration, checkedBounds,
    rejectedLevels: Object.freeze([...rejected]), ...extra });
  const whole = classifyReliefPatch({ bounds: data.whole, camera, extraErrorM });
  if (whole.kind === 'outside') return result('culled', 'whole-region-outside');
  if (whole.kind === 'unknown') return result('canonical', whole.reason);
  const longitude = u => data.geography.west + data.geography.longitudeSpan * u;
  const latitude = v => data.geography.north + (data.geography.south - data.geography.north) * v;
  for (const level of data.levels) {
    const nx = level.width - 1, ny = level.height - 1;
    let potentiallyVisibleCellsUpperBound = 0, maximum = 0, failureValue = null, uncertain = false;
    const visit = (depth, x, y) => {
      if (checkedBounds >= maxChecks) return 'work-budget';
      checkedBounds++;
      const summary = level.summaries[depth], at = y * summary.width + x, scale = 2 ** depth;
      const x0 = x * scale, y0 = y * scale, x1 = Math.min(nx, x0 + scale), y1 = Math.min(ny, y0 + scale);
      const bounds = sphericalReliefBounds({ ...data.identity, radius: data.geography.radius,
        south: latitude(y1 / ny), north: latitude(y0 / ny), west: longitude(x0 / nx),
        longitudeSpan: longitude(x1 / nx) - longitude(x0 / nx),
        heightMin: summary.ranges[2 * at], heightMax: summary.ranges[2 * at + 1] });
      const visibility = classifyReliefPatch({ bounds, camera, extraErrorM });
      if (visibility.kind === 'outside') return null;
      if (visibility.kind === 'unknown') { uncertain = true; return visibility.reason; }
      const projected = projectReliefLodError({ bounds, camera, boundsMethod: 'spherical-patch',
        error: { ...data.identity, metres: summary.errors[at] }, extraErrorM });
      if (projected.kind === 'bounded' && projected.pixelErrorBound <= errorBudgetPx) {
        maximum = Math.max(maximum, projected.pixelErrorBound);
        potentiallyVisibleCellsUpperBound += (x1 - x0) * (y1 - y0);
        return null;
      }
      if (depth) {
        const child = level.summaries[depth - 1];
        for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
          const cx = x * 2 + dx, cy = y * 2 + dy;
          if (cx >= child.width || cy >= child.height) continue;
          const failure = visit(depth - 1, cx, cy);
          if (failure) return failure;
        }
        return null;
      }
      failureValue = projected.pixelErrorBound;
      return projected.kind === 'bounded' ? 'pixel-budget' : projected.reason;
    };
    const failure = visit(level.summaries.length - 1, 0, 0);
    if (uncertain || failure === 'work-budget') return result('canonical', failure);
    if (!failure) return potentiallyVisibleCellsUpperBound ? result('selected', 'all-potentially-visible-cells-bounded', {
      levelIndex: level.index, potentiallyVisibleCellsUpperBound, pixelErrorBound: maximum,
    }) : result('culled', 'all-cells-outside');
    rejected.push(Object.freeze({ levelIndex: level.index, reason: failure, pixelErrorBound: failureValue }));
  }
  return result('canonical', data.levels.length ? 'no-level-within-budget' : 'no-coarse-level');
}
