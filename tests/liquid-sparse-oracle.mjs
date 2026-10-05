/** Independent CPU plan packed into the published GPU ABI for diagnostics only. */
export function packSparseOracle(plan, { tileCapacity, referenceCapacity }) {
  if (plan.tileCount > tileCapacity || plan.referenceCount > referenceCapacity) {
    throw new RangeError('oracle capacity exceeded');
  }
  const expected = new Uint32Array(8 + tileCapacity * 4 + referenceCapacity);
  expected.set([1, plan.tileCount, plan.referenceCount, plan.count]);
  new Float32Array(expected.buffer).set([plan.pitch, plan.supportRadius], 4);
  expected[6] = plan.tileCells;
  expected[7] = plan.planarFilm ? 2 : 0;
  for (let t = 0; t < plan.tileCount; t++) {
    expected.set([plan.tileCoords[t * 3] >>> 0, plan.tileCoords[t * 3 + 1] >>> 0,
      plan.tileCoords[t * 3 + 2] >>> 0, plan.offsets[t]], 8 + t * 4);
  }
  expected.set(plan.indices, 8 + tileCapacity * 4);
  return expected;
}
