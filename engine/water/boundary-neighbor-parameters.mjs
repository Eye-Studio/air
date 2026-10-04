export const BOUNDARY_NEIGHBOR_ENTRIES = Object.freeze([
  'clearBoundaryNeighbors', 'binBoundaryNeighbors', 'sortBoundaryNeighbors',
  'countBoundaryNeighbors', 'scanBoundaryNeighbors', 'fillBoundaryNeighbors', 'finalizeBoundaryNeighbors',
]);
const normal = v => Number.isFinite(v) && v >= 2 ** -126;

export function packBoundaryNeighborParameters({ count, sortCapacity, maxEdges,
  maxVisits = 2_000_000, kernelSupport, sortK = 0, sortJ = 0,
  countF = 0, reuseStatic = false } = {}) {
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
    || (!reuseStatic && countF !== 0) || (reuseStatic && (sortK !== 0 || sortJ !== 0)))
    throw new RangeError('boundary neighbor static cache mode');
  const words = new Uint32Array(12);
  words.set([count, sortCapacity, maxEdges, maxVisits]);
  new Float32Array(words.buffer).set([h, width, radius, 0], 4);
  words.set([sortK, sortJ, countF, Number(reuseStatic)], 8);
  return words;
}
