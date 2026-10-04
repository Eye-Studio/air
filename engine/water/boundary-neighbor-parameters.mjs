export const BOUNDARY_NEIGHBOR_ENTRIES = Object.freeze([
  'clearBoundaryNeighbors', 'binBoundaryNeighbors', 'sortBoundaryNeighbors',
  'countBoundaryNeighbors', 'scanBoundaryNeighborBlocks', 'scanBoundaryNeighborBlockOffsets',
  'scanBoundaryNeighbors', 'fillBoundaryNeighbors', 'finalizeBoundaryNeighbors',
]);
const normal = v => Number.isFinite(v) && v >= 2 ** -126;

export function packBoundaryNeighborParameters({ count, sortCapacity, maxEdges,
  maxVisits = 2_000_000, kernelSupport, sortK = 0, sortJ = 0,
  countF = 0, reuseStatic = false, staticIndexed = false, cacheNeighborWords = 0 } = {}) {
  if (!Number.isInteger(count) || count < 0 || count > 65536
    || !Number.isInteger(sortCapacity) || sortCapacity < 1 || sortCapacity > 65536
    || (sortCapacity & (sortCapacity - 1)) || count > sortCapacity)
    throw new RangeError('boundary neighbor count/sort capacity');
  if (!Number.isInteger(maxEdges) || maxEdges < 1 || maxEdges > 16_000_000
    || !Number.isInteger(maxVisits) || maxVisits < 1 || maxVisits > 2_000_000)
    throw new RangeError('boundary neighbor edge/visit budget');
  const h = Math.fround(kernelSupport), radius = Math.fround(h * (1 + 32 * 2 ** -23));
  const width = Math.fround(2 * radius);
  if (typeof kernelSupport !== 'number' || !normal(h) || !normal(radius) || !normal(width)
    || !normal(Math.fround(radius * radius)))
    throw new RangeError('boundary neighbor normal metrics');
  if (!Number.isInteger(sortK) || !Number.isInteger(sortJ)
    || !((sortK === 0 && sortJ === 0) || (sortK >= 2 && sortK <= sortCapacity
      && !(sortK & (sortK - 1)) && sortJ >= 1 && sortJ < sortK && !(sortJ & (sortJ - 1)))))
    throw new RangeError('boundary neighbor sort stage');
  if (typeof reuseStatic !== 'boolean' || !Number.isInteger(countF) || countF < 0 || countF > count
    || (!reuseStatic && countF !== 0) || (reuseStatic && !staticIndexed && (sortK !== 0 || sortJ !== 0)))
    throw new RangeError('boundary neighbor static cache mode');
  const fluidSortCapacity = 2 ** Math.ceil(Math.log2(Math.max(1, countF)));
  if (typeof staticIndexed !== 'boolean' || !Number.isInteger(cacheNeighborWords)
    || (staticIndexed ? !reuseStatic || cacheNeighborWords < 1 || cacheNeighborWords > maxEdges
      || sortK > fluidSortCapacity : cacheNeighborWords !== 0))
    throw new RangeError('boundary neighbor static cell index');
  const words = new Uint32Array(16);
  words.set([count, sortCapacity, maxEdges, maxVisits]);
  new Float32Array(words.buffer).set([h, width, radius, 0], 4);
  words.set([sortK, sortJ, countF, staticIndexed ? 2 : Number(reuseStatic)], 8);
  if (staticIndexed) words.set([cacheNeighborWords, sortCapacity, fluidSortCapacity, 0], 12);
  return words;
}
