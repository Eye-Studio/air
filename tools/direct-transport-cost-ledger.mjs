const UINT32_MAX = 0xffffffff;
const MAX_STAGES = 128;
const MAX_TILES = 65_536;

function integer(value, name, minimum = 1, maximum = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new RangeError(`Direct cost ledger: invalid ${name}`);
  }
  return value;
}

const product = (a, b, name) => integer(a * b, name, 0);
const sum = (a, b, name) => integer(a + b, name, 0);

/**
 * Pure CPU accounting for the supplied production planner and manifest schedule.
 * No buffers, parameter packets, pipelines or GPU work are created. Counts are
 * launches, not active rays or timings. The production tile ABI is 8x8x1.
 * Metadata is bounded to 65,536 baseline tiles and 128 execution stages.
 */
export function directTransportCostLedger({
  planAPI, stageCatalog, executionStages, sources,
  viewWidth, viewHeight, viewOffsetX = 0,
  targetWidth = viewWidth + viewOffsetX, targetHeight = viewHeight,
  recordStride, preferredTileEdge = 128, limits = {},
}) {
  if (typeof planAPI?.selectTilePlan !== 'function') throw new TypeError('Production planAPI required');
  for (const [name, value] of Object.entries({viewWidth, viewHeight, targetWidth, targetHeight, recordStride})) {
    integer(value, name, 1, UINT32_MAX);
  }
  integer(viewOffsetX, 'viewOffsetX', 0, UINT32_MAX);
  if (preferredTileEdge !== 128 && preferredTileEdge !== 256) throw new RangeError('Invalid tile edge');
  if (!limits || typeof limits !== 'object' || Array.isArray(limits)) throw new TypeError('Limits object required');
  const pixels = product(viewWidth, viewHeight, 'view pixels');
  const targetPixels = product(targetWidth, targetHeight, 'target pixels');
  const wholeViewScratchBytes = product(pixels, recordStride, 'whole-view scratch overflow');
  const wholeTargetScratchBytes = product(targetPixels, recordStride, 'whole-target scratch overflow');
  // selectTilePlan validates a 128 plan first, even when 256 is requested.
  integer(product(Math.ceil(viewWidth / 128), Math.ceil(viewHeight / 128), 'baseline tiles'),
    'baseline tiles', 1, MAX_TILES);
  const maxDepth = integer(limits.maxComputeWorkgroupsPerDimension ?? 65535,
    'dispatch limit', 1, UINT32_MAX);
  if (!Array.isArray(stageCatalog) || !stageCatalog.length || stageCatalog.length > MAX_STAGES
      || !Array.isArray(executionStages) || !executionStages.length || executionStages.length > MAX_STAGES) {
    throw new RangeError('Bounded nonempty stage catalog and execution schedule required');
  }
  const catalog = new Map();
  for (const stage of stageCatalog) {
    if (!stage || typeof stage.id !== 'string' || !stage.id.length || catalog.has(stage.id)) {
      throw new TypeError('Unique stage catalog IDs required');
    }
    const depth = integer(stage.workgroupsZ === undefined ? 1 : stage.workgroupsZ,
      'workgroupsZ', 1, maxDepth);
    catalog.set(stage.id, {id: stage.id, depth, occurrences: 0});
  }
  for (const stage of executionStages) {
    const entry = catalog.get(typeof stage === 'string' ? stage : stage?.id);
    if (!entry) throw new TypeError('Unknown execution stage');
    if (typeof stage === 'object' && stage.workgroupsZ !== undefined
        && stage.workgroupsZ !== entry.depth) throw new RangeError('Execution stage depth differs from catalog');
    entry.occurrences++;
  }
  if ([...catalog.values()].some(stage => !stage.occurrences)) throw new TypeError('Unused catalog stage');
  let uniqueSourceCount;
  if (sources !== undefined) {
    if (!sources || typeof sources !== 'object' || Array.isArray(sources)) throw new TypeError('Source map required');
    const selected = stageCatalog.map(stage => {
      if (typeof sources[stage.file] !== 'string' || !sources[stage.file].length) throw new TypeError('Missing stage source');
      return sources[stage.file];
    });
    uniqueSourceCount = new Set(selected).size;
  }
  const plan = planAPI.selectTilePlan({viewWidth, viewHeight, viewOffsetX,
    targetWidth, targetHeight, recordStride, preferredTileEdge, limits});
  const tileCount = integer(plan.tiles.length, 'tile count', 1, MAX_TILES);
  const workgroupsXY = plan.tiles.reduce((total, tile) => sum(total,
    product(tile.workgroupsX, tile.workgroupsY, 'tile workgroups'), 'workgroups XY'), 0);
  const paddedPixels = product(workgroupsXY, 64, 'padded pixels');
  const byDepth = new Map();
  const stageTotals = [...catalog.values()].map(({id, depth, occurrences}) => {
    const dispatchCount = product(tileCount, occurrences, 'dispatch count');
    const workgroups = product(product(workgroupsXY, depth, 'depth workgroups'), occurrences, 'stage workgroups');
    const launchedInvocations = product(workgroups, 64, 'stage invocations');
    const logicalInvocations = product(product(pixels, depth, 'logical depth invocations'), occurrences, 'logical invocations');
    const row = byDepth.get(depth) ?? {depth, executionsPerTile: 0, dispatchCount: 0,
      workgroups: 0, launchedInvocations: 0, logicalInvocations: 0, edgeWasteInvocations: 0};
    for (const [key, value] of Object.entries({executionsPerTile: occurrences, dispatchCount, workgroups,
      launchedInvocations, logicalInvocations, edgeWasteInvocations: launchedInvocations - logicalInvocations})) {
      row[key] = sum(row[key], value, key);
    }
    byDepth.set(depth, row);
    return {id, depth, occurrences, dispatchCount, workgroups, launchedInvocations, logicalInvocations,
      edgeWasteInvocations: launchedInvocations - logicalInvocations};
  });
  const totals = {};
  for (const key of ['dispatchCount', 'workgroups', 'launchedInvocations', 'logicalInvocations', 'edgeWasteInvocations']) {
    totals[key] = stageTotals.reduce((total, row) => sum(total, row[key], key), 0);
  }
  return {
    scope: 'CPU launch/memory accounting only; not active query counts or measured performance',
    viewWidth, viewHeight, viewOffsetX, targetWidth, targetHeight, recordStride,
    preferredTileEdge, tileWidth: Math.min(preferredTileEdge, plan.width, plan.tiles[0].width),
    tileHeight: Math.min(preferredTileEdge, plan.height, plan.tiles[0].height),
    tileCount, pixels, targetPixels, paddedPixels, edgeWastePixels: paddedPixels - pixels,
    scratchBytes: plan.scratchBytes, scratchCapacityPixels: plan.capacity,
    parameterBytes: plan.parameterBytes, parameterStride: plan.parameterStride,
    residentBytes: sum(plan.scratchBytes, plan.parameterBytes, 'resident bytes'),
    wholeViewScratchBytes, wholeTargetScratchBytes,
    catalogStageCount: stageCatalog.length, executionsPerTile: executionStages.length,
    ...(sources === undefined ? {} : {uniqueSourceCount}),
    ...totals, byDepth: [...byDepth.values()].sort((a, b) => a.depth - b.depth), stageTotals,
  };
}
