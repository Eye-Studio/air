// Caller admits only the measured dry single-point Expand graph with finite data.
export const REGIONAL_HEIGHT_ORIGINAL = `fn globalReliefPrimaryHeight(lat: f32, lon: f32) -> f32 {
  let coarse = globalReliefCoarseHeight(lat, lon);
  if (globalRelief[9] == 0.0) { return coarse; }
  let coordinate = globalReliefFineCoordinate(lat, lon);
  let weight = globalReliefFineWeight(coordinate);
  if (weight <= 0.0) { return coarse; }
  let cell = coordinate * 60.0 + vec2f(0.5);
  let ij = vec2i(floor(cell));
  let f = fract(cell);
  let offset = i32(globalRelief[9]) + ij.y * 602 + ij.x;
  let rowA = mix(globalReliefReadElev(offset), globalReliefReadElev(offset + 1), f.x);
  let rowB = mix(globalReliefReadElev(offset + 602), globalReliefReadElev(offset + 603), f.x);
  return mix(coarse, mix(rowA, rowB, f.y), weight);
}`;

export const REGIONAL_HEIGHT_SINGLE_CALL = `fn globalReliefPrimaryHeight(lat: f32, lon: f32) -> f32 {
  var fine = 0.0;
  var weight = 0.0;
  if (globalRelief[9] != 0.0) {
    let coordinate = globalReliefFineCoordinate(lat, lon);
    weight = globalReliefFineWeight(coordinate);
    if (!(weight <= 0.0)) {
      let cell = coordinate * 60.0 + vec2f(0.5);
      let ij = vec2i(floor(cell));
      let f = fract(cell);
      let offset = i32(globalRelief[9]) + ij.y * 602 + ij.x;
      let rowA = mix(globalReliefReadElev(offset), globalReliefReadElev(offset + 1), f.x);
      let rowB = mix(globalReliefReadElev(offset + 602), globalReliefReadElev(offset + 603), f.x);
      fine = mix(rowA, rowB, f.y);
      if (weight == 1.0 && abs(fine) >= 1.17549435e-38) { return fine; }
    }
  }
  let coarse = globalReliefCoarseHeight(lat, lon);
  if (weight <= 0.0) { return coarse; }
  return mix(coarse, fine, weight);
}`;

// Dry point-pair Expand specialization: sampleHeight is primary-only, so the
// measured unit-weight normal-fine early return is equivalent for the parent
// selected into globalReliefField (actor/camera mixes never reintroduce coarse).
export const EARTH_EXPAND_PAIR_COARSE_SAMPLE = `fn globalReliefSampleHeight(lat: f32, lon: f32) -> f32 {
  return globalReliefPrimaryHeight(lat, lon);
}`;

export const EARTH_EXPAND_PAIR_COARSE_FIELD_PARENT =
  'var height = globalReliefSampleHeight(ll.x, ll.y);';

export function elideRegionalCoarseParent(source, functionRange) {
  if (typeof source !== 'string' || typeof functionRange !== 'function') {
    throw TypeError('Canonical regional source and function range required');
  }
  const fn = functionRange(source, 'globalReliefPrimaryHeight');
  if (!fn || fn.text !== REGIONAL_HEIGHT_ORIGINAL || source.slice(fn.start, fn.end) !== fn.text) {
    throw Error('Exact canonical primary height required');
  }
  return source.slice(0, fn.start) + REGIONAL_HEIGHT_SINGLE_CALL + source.slice(fn.end);
}

/** Opt-in isolated candidate for dry point-pair Specular Expand only.
 * Reuses the measured single-call primary rewrite. Does not change root limits,
 * field source, ABI, normals, blend order, or fallbacks. Not a default, cost,
 * GPU, or visual acceptance. Nearest-body cutoff remains rejected. */
export function elideEarthExpandPairCoarse(source, functionRange) {
  if (typeof source !== 'string' || typeof functionRange !== 'function') {
    throw TypeError('Canonical point-pair Expand source and function range required');
  }
  if (!source.includes('// pointPairReliefSource:v3-v4-parent1\n')
      || source.split('pointPairReliefSource:').length !== 2
      || source.includes('singlePointReliefSource:')
      || source.includes('earthExpandPairCoarse:')) {
    throw TypeError('Fresh dry point-pair Expand source required');
  }
  const sample = functionRange(source, 'globalReliefSampleHeight');
  if (!sample || sample.text !== EARTH_EXPAND_PAIR_COARSE_SAMPLE
      || source.slice(sample.start, sample.end) !== sample.text) {
    throw Error('Point-pair sampleHeight must be primary-only for coarse elision');
  }
  const field = functionRange(source, 'globalReliefField');
  if (!field || !field.text.includes(EARTH_EXPAND_PAIR_COARSE_FIELD_PARENT)
      || field.text.split('globalReliefSampleHeight(').length !== 2) {
    throw Error('Point-pair field must select primary through sampleHeight');
  }
  return elideRegionalCoarseParent(source, functionRange);
}

elideRegionalCoarseParent.elideEarthExpandPairCoarse = elideEarthExpandPairCoarse;
