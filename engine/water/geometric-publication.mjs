const f32 = Math.fround;

export function validateGeometricPublicationWork(count, particleCount, sourceKind = 'all-pairs') {
  if (sourceKind !== 'all-pairs' && sourceKind !== 'indexed') throw new RangeError('invalid geometric source kind');
  if (!Number.isInteger(count) || count < 8 || count > (sourceKind === 'indexed' ? 262144 : 4096)
    || !Number.isInteger(particleCount) || particleCount < 0 || particleCount > 8192
    || (sourceKind === 'all-pairs' && count * Math.max(1, particleCount) > 16777216)) {
    throw new RangeError('geometric publication work bound');
  }
}

/** Fixed dense-grid publication packet; does not reconstruct particles or calibrate mass. */
export function packGeometricPublication({ min, step, dimensions, isoLevel = 0,
  influenceM, particleVolumeM3, particleCount, sourceKind = 'all-pairs' } = {}) {
  const triple = (values, name) => {
    if (!Array.isArray(values) || values.length !== 3 || Array.from(values).some(v => !Number.isFinite(v))) {
      throw new RangeError(`invalid geometric publication ${name}`);
    }
    return values.map(f32);
  };
  const origin = triple(min, 'min'), spacing = triple(step, 'step');
  if (!Array.isArray(dimensions) || dimensions.length !== 3
    || Array.from(dimensions).some(v => !Number.isInteger(v) || v < 2 || v > 64)) {
    throw new RangeError('invalid geometric publication dimensions');
  }
  const count = dimensions.reduce((a, b) => a * b, 1);
  validateGeometricPublicationWork(count, particleCount, sourceKind);
  const influence = f32(influenceM), volume = f32(particleVolumeM3), iso = f32(isoLevel);
  if (![influenceM, particleVolumeM3, isoLevel].every(v => typeof v === 'number' && Number.isFinite(v))
    || !Number.isFinite(iso) || Math.abs(iso) >= 1e30 || !(influence >= 2 ** -126 && influence <= 1)
    || !(volume > 0 && volume < 1e30) || spacing.some(v => !(v > 0 && Number.isFinite(v)))) {
    throw new RangeError('invalid geometric publication metrics');
  }
  const axes = origin.map((o, k) => Array.from({ length: dimensions[k] }, (_, i) => f32(o + f32(spacing[k] * i))));
  if (axes.some(axis => axis.some((v, i) => !Number.isFinite(v) || Math.abs(v) > 4096 || (i > 0 && v <= axis[i - 1])))) {
    throw new RangeError('geometric publication lattice collapses or exceeds local range');
  }
  const words = new Uint32Array(20), floats = new Float32Array(words.buffer);
  words.set([...dimensions, count]); floats.set([...origin, iso], 4);
  floats.set([...spacing, influence], 8); floats[12] = volume; words[16] = particleCount;
  words[17] = sourceKind === 'indexed' ? 1 : 0;
  const queries = new Float32Array(count * 4);
  for (let z = 0; z < dimensions[2]; z++) for (let y = 0; y < dimensions[1]; y++) for (let x = 0; x < dimensions[0]; x++) {
    queries.set([axes[0][x], axes[1][y], axes[2][z], 1], ((z * dimensions[1] + y) * dimensions[0] + x) * 4);
  }
  return { words, queries, nodeCount: count, sourceKind };
}
