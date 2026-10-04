import { packLiquidGeometricParameters } from './geometric-field.mjs';

export const INDEXED_GEOMETRIC_MAX_QUERIES = 262144;

/** Indexed work is visit-bounded, not a query-by-particle all-pairs product. */
export function packIndexedGeometricParameters(queryCount, particleCount, spec, { bucketCount = 4096 } = {}) {
  // Reuse canonical metric/particle validation without relaxing the all-pairs API.
  const metrics = { influenceM:spec?.influenceM, radiusM:spec?.radiusM, maxVisits:spec?.maxVisits };
  packLiquidGeometricParameters(1, particleCount, metrics);
  if (!Number.isInteger(queryCount) || queryCount < 1 || queryCount > INDEXED_GEOMETRIC_MAX_QUERIES
    || !Number.isInteger(bucketCount) || bucketCount < 1 || bucketCount > 4096
    || (bucketCount & (bucketCount-1)) !== 0) throw new RangeError('invalid indexed geometric capacity');
  const indexSlots = Math.ceil((bucketCount+particleCount)/4);
  const words = new Uint32Array(8), floats = new Float32Array(words.buffer);
  words.set([indexSlots, particleCount, queryCount, bucketCount]);
  floats.set([metrics.influenceM, metrics.radiusM, metrics.maxVisits, 2],4);
  return { words, indexSlots, queryCount, particleCount, candidateBytes: (indexSlots+queryCount)*16 };
}
