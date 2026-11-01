import { CUBE_FACES, cubePoint } from './cube-sphere.mjs';

const DEGREES = 180 / Math.PI;
// Explicit CPU-f64/libm rounding reserve in degrees, not a GPU-f32 certificate
// or a formally directed-rounding guarantee for every JavaScript libm.
const ROUNDING_RESERVE_DEGREES = 1e-12;

/** Geographic enclosure of the entire closed angular cube cell (not a chord).
 * Air axes: +Y north, +Z Greenwich, +X 90E. Longitude is an unwrapped arc.
 */
export function cubeSphereCellGeographicBounds(cell) {
  if (!cell || !CUBE_FACES.includes(cell.face) || !Number.isInteger(cell.level)
    || cell.level < 0 || cell.level > 30) throw RangeError('Geographic cube cell');
  const count = 2 ** cell.level;
  if (![cell.x, cell.y].every(value => Number.isInteger(value) && value >= 0 && value < count)) {
    throw RangeError('Geographic cube address');
  }
  const u0 = 2 * cell.x / count - 1, u1 = 2 * (cell.x + 1) / count - 1;
  const v0 = 2 * cell.y / count - 1, v1 = 2 * (cell.y + 1) / count - 1;
  const us = [u0, u1], vs = [v0, v1];
  if (u0 <= 0 && u1 >= 0) us.push(0);
  if (v0 <= 0 && v1 >= 0) vs.push(0);
  // On side faces latitude is monotone in v, with its u extremum at zero.
  // On polar faces it is monotone in hypot(u,v). Thus endpoints and zeros
  // include every latitude extremum, including edge bulges and polar centres.
  let south = 90, north = -90;
  const longitudes = [];
  for (const u of us) for (const v of vs) {
    const [x, y, z] = cubePoint(cell.face, u, v);
    const latitude = Math.atan2(y, Math.hypot(x, z)) * DEGREES;
    south = Math.min(south, latitude);
    north = Math.max(north, latitude);
    const longitude = Math.atan2(x, z) * DEGREES;
    longitudes.push(longitude < 0 ? longitude + 360 : longitude);
  }
  south = Math.max(-90, south - ROUNDING_RESERVE_DEGREES);
  north = Math.min(90, north + ROUNDING_RESERVE_DEGREES);
  if ((cell.face === 'py' || cell.face === 'ny')
    && u0 <= 0 && u1 >= 0 && v0 <= 0 && v1 >= 0) {
    return Object.freeze({ south, north, west: -180, east: 180 });
  }
  // Away from the polar origin, the projected rectangle has a continuous
  // angular image of at most 180 degrees; its extrema occur at these corners
  // and axis crossings. Remove the largest empty circular gap, not min/max.
  longitudes.sort((a, b) => a - b);
  let gap = -1, start = 0;
  for (let i = 0; i < longitudes.length; i++) {
    const next = (i + 1) % longitudes.length;
    const distance = longitudes[next] + (next === 0 ? 360 : 0) - longitudes[i];
    if (distance > gap) { gap = distance; start = longitudes[next]; }
  }
  let west = start - ROUNDING_RESERVE_DEGREES;
  if (west < -180) west += 360;
  if (west >= 180) west -= 360;
  const east = west + Math.min(360, 360 - gap + 2 * ROUNDING_RESERVE_DEGREES);
  return Object.freeze({ south, north, west, east });
}
