import { TILE_CELLS } from './relief-tile.mjs';

/** Shared producer arithmetic. Inputs must already be validated owned heights.
 * These reproduce packet metadata, not a new IEEE/GPU bound certification.
 */
export function globalReliefBoundContract(elevations, width, height, radius) {
  let northPole = 0, southPole = 0;
  for (let x = 0; x < width; x++) {
    northPole += elevations[x] / width;
    southPole += elevations[(height - 1) * width + x] / width;
  }
  let minimum = Infinity, maximum = -Infinity, northDerivative = 0, eastDerivative = 0;
  const dAngle = Math.PI / height;
  for (let y = 0; y < height; y++) {
    let rowEast = 0, rowNorth = 0;
    for (let x = 0; x < width; x++) {
      const value = elevations[y * width + x];
      minimum = Math.min(minimum, value); maximum = Math.max(maximum, value);
      rowEast = Math.max(rowEast, Math.abs(value - elevations[y * width + (x + 1) % width]));
      if (y + 1 < height) rowNorth = Math.max(rowNorth, Math.abs(value - elevations[(y + 1) * width + x]));
      if (y === 0) northDerivative = Math.max(northDerivative, 2 * Math.abs(value - northPole) / dAngle);
      if (y === height - 1) northDerivative = Math.max(northDerivative, 2 * Math.abs(value - southPole) / dAngle);
    }
    northDerivative = Math.max(northDerivative, rowNorth / dAngle);
    // Match the producer's polar-cap and neighboring-row east slope envelope.
    const edge = Math.max(0.5, Math.min(y - 0.5, height - y - 1.5));
    eastDerivative = Math.max(eastDerivative, rowEast / (dAngle * Math.sin(edge * dAngle)));
  }
  const innerRadius = radius + minimum;
  if (innerRadius <= radius * 0.5) throw RangeError('global relief radial domain');
  const bound = Math.fround(Math.sqrt(1 + (northDerivative ** 2 + eastDerivative ** 2) / innerRadius ** 2) * 1.0001);
  return Object.freeze({ minimum, maximum, bound, northPole: Math.fround(northPole), southPole: Math.fround(southPole) });
}

export function fineReliefBoundContract(values, parent, radius, y) {
  const width = TILE_CELLS * 2 + 2, blend = .5;
  let minimum = Infinity, maximum = -Infinity, dx = 0, dy = 0;
  for (let j = 0; j < width; j++) for (let i = 0; i < width; i++) {
    const n = j * width + i, v = values[n];
    minimum = Math.min(minimum, v); maximum = Math.max(maximum, v);
    if (i) dx = Math.max(dx, Math.abs(v - values[n - 1]));
    if (j) dy = Math.max(dy, Math.abs(v - values[n - width]));
  }
  const radians = Math.PI / 180;
  const maxLat = Math.max(Math.abs(90 - y * 5), Math.abs(90 - (y + 2) * 5));
  const cosine = Math.cos(maxLat * radians), inner = radius + Math.min(parent.minimum, minimum);
  const cell = radians / 60;
  const fineSlope = Math.hypot(dx / cosine, dy) / (cell * inner);
  const parentSlope = Math.sqrt(Math.max(0, parent.bound ** 2 - 1));
  const difference = Math.max(Math.abs(maximum - parent.minimum), Math.abs(minimum - parent.maximum));
  const blendSlope = 1.5 * Math.hypot(1 / cosine, 1) * difference / (blend * radians * inner);
  const slope = Math.max(fineSlope, parentSlope) + blendSlope;
  return Object.freeze({ minimum: Math.min(parent.minimum, minimum), maximum: Math.max(parent.maximum, maximum),
    bound: Math.fround(Math.sqrt(1 + slope * slope) * 1.0002) });
}
