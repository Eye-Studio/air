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
