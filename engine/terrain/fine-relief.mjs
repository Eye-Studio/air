import { decodeReliefTile, TILE_SIZE, TILE_CELLS } from './relief-tile.mjs';
import { isOwnedGlobalRelief, globalReliefHeightRange } from './global-relief.mjs';
import { FINE_SIZE } from './fine-relief-layout.mjs';
import { createFineParentTraceMetadata } from './fine-parent-trace-bounds.mjs';

export { FINE_SIZE };
const BLEND = .5;
const wrap = value => ((value % 360) + 360) % 360;
const smooth = value => { const t = Math.max(0, Math.min(1, value)); return t * t * (3 - 2 * t); };

/** Fixed geographic residency, independent of camera-relative render origins. */
export function fineReliefPlan(lat, lon) {
  if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lon)) throw RangeError('fine relief coordinates');
  // Polar residency requires a different topology; retain the genuine global
  // source there rather than extrapolating an ERP window across the pole.
  if (Math.abs(lat) >= 84.5) return null;
  const x = Math.floor((wrap(lon + 180) / 5) - .5 + 72) % 72;
  const y = Math.max(1, Math.min(33, Math.floor((90 - lat) / 5 - .5)));
  return Object.freeze({ x, y, tiles: Object.freeze([0, 1, 2, 3].map(i =>
    Object.freeze({ x: (x + i % 2) % 72, y: y + Math.floor(i / 2) }))) });
}

/** One continuous radial height field for rendering AND local mesh generation. */
export function createFineRelief(base, bytes, { x, y, radius } = {}) {
  if (base?.verticalCrs !== 3855 || base?.coverage !== 'global' || typeof base.sampleHeight !== 'function'
    || typeof base.gpuPacket !== 'function') throw TypeError('fine relief global parent');
  if (!Number.isInteger(x) || x < 0 || x >= 72 || !Number.isInteger(y) || y < 1 || y > 33
    || !Array.isArray(bytes) || bytes.length !== 4) throw RangeError('fine relief window');
  const sources = bytes.map((data, i) => {
    const tile = decodeReliefTile(data);
    if (tile.x !== (x + i % 2) % 72 || tile.y !== y + Math.floor(i / 2)) throw RangeError('fine relief tile address');
    return new DataView(data.buffer, data.byteOffset, data.byteLength);
  });
  const at = (tile, cx, cy) => sources[tile].getFloat32(32 + (cy * TILE_SIZE + cx) * 4, true);
  // Reject mismatched generations at their shared two-pixel halos.
  for (let row = 0; row < TILE_SIZE; row++) for (let h = 0; h < 2; h++) {
    for (const pair of [[0, 1], [2, 3]]) if (at(pair[0], TILE_CELLS + h, row) !== at(pair[1], h, row)) throw Error('fine relief east halo');
    for (const pair of [[0, 2], [1, 3]]) if (at(pair[0], row, TILE_CELLS + h) !== at(pair[1], row, h)) throw Error('fine relief south halo');
  }
  const values = new Float32Array(FINE_SIZE * FINE_SIZE);
  let minimum = Infinity, maximum = -Infinity, dx = 0, dy = 0;
  for (let j = 0; j < FINE_SIZE; j++) for (let i = 0; i < FINE_SIZE; i++) {
    const right = i > TILE_CELLS, bottom = j > TILE_CELLS;
    const v = at(Number(right) + 2 * Number(bottom), i - Number(right) * TILE_CELLS, j - Number(bottom) * TILE_CELLS);
    const n = j * FINE_SIZE + i;
    values[n] = v; minimum = Math.min(minimum, v); maximum = Math.max(maximum, v);
    if (i) dx = Math.max(dx, Math.abs(v - values[n - 1]));
    if (j) dy = Math.max(dy, Math.abs(v - values[n - FINE_SIZE]));
  }
  const parent = base.gpuPacket(radius), offset = parent.length;
  const packet = new Float32Array(offset + values.length);
  packet.set(parent); packet.set(values, offset);
  packet[4] = Math.min(parent[4], minimum); packet[5] = Math.max(parent[5], maximum);
  const radians = Math.PI / 180;
  const maxLat = Math.max(Math.abs(90 - y * 5), Math.abs(90 - (y + 2) * 5));
  const cosine = Math.cos(maxLat * radians);
  let inner = radius + packet[4];
  const packedRadius = Math.fround(radius);
  if (Number.isFinite(packedRadius)) {
    // Cover both the physical radius and the uploaded F32 radial domain.
    const minimum = Math.min(inner, packedRadius + packet[4]);
    const roundedInner = new Float32Array([minimum]), innerBits = new Uint32Array(roundedInner.buffer);
    if (roundedInner[0] > minimum) innerBits[0]--;
    inner = roundedInner[0];
  }
  const cell = radians / 60;
  const fineSlope = Math.hypot(dx / cosine, dy) / (cell * inner);
  const parentSlope = Math.sqrt(Math.max(0, parent[6] ** 2 - 1)) * ((radius + parent[4]) / inner);
  // Only parent values inside the fine blend support contribute to its gradient.
  // Unowned adapters retain the original whole-parent range.
  const range = isOwnedGlobalRelief(base) ? globalReliefHeightRange(base, {
    south: 80 - y * 5, north: 90 - y * 5, west: x * 5 - 180, longitudeSpan: 10,
  }) : { minimum: parent[4], maximum: parent[5] };
  const difference = Math.max(Math.abs(maximum - range.minimum), Math.abs(minimum - range.maximum));
  // Smoothstep derivative <=1.5; product of latitude/longitude edge weights.
  const blendSlope = 1.5 * Math.hypot(1 / cosine, 1) * difference / (BLEND * radians * inner);
  const slope = Math.max(fineSlope, parentSlope) + blendSlope;
  const bound = Math.sqrt(1 + slope * slope) * 1.0002;
  const rounded = new Float32Array([bound]), bits = new Uint32Array(rounded.buffer);
  if (rounded[0] < bound) bits[0]++;
  packet[6] = rounded[0];
  if (!(packet[6] >= 1 && packet[6] <= 10000)) throw RangeError('fine relief trace bound');
  packet.set([offset, FINE_SIZE, x, y, BLEND, 10800, 0], 9);
  function sampleHeight(lat, lon) {
    const coarse = base.sampleHeight(lat, lon);
    const east = wrap(lon + 180 - x * 5), south = 90 - y * 5 - lat;
    if (east >= 10 || south <= 0 || south >= 10) return coarse;
    const weight = smooth(Math.min(east, 10 - east) / BLEND) * smooth(Math.min(south, 10 - south) / BLEND);
    if (!weight) return coarse;
    const gx = east * 60 + .5, gy = south * 60 + .5;
    const ix = Math.floor(gx), iy = Math.floor(gy), fx = gx - ix, fy = gy - iy;
    const row = cy => values[cy * FINE_SIZE + ix] * (1 - fx) + values[cy * FINE_SIZE + ix + 1] * fx;
    const fine = row(iy) * (1 - fy) + row(iy + 1) * fy;
    return coarse + (fine - coarse) * weight;
  }
  const parentHeader = parent.slice(0, 16);
  let domainMetadata = null;
  function fineParentTraceMetadata(bodyRadius) {
    if (bodyRadius !== radius) throw RangeError('fine relief radius changed');
    if (!isOwnedGlobalRelief(base)) throw TypeError('Fine parent domain requires owned global source');
    domainMetadata ??= createFineParentTraceMetadata(packet, parentHeader, { radius });
    return Object.freeze({ offset: packet.length, words: domainMetadata.slice() });
  }
  return Object.freeze({ ...base, sampleHeight, detail: Object.freeze({ x, y, size: FINE_SIZE, blendDegrees: BLEND }),
    fineParentTraceMetadata,
    gpuPacket(bodyRadius, options) {
      if (bodyRadius !== radius) throw RangeError('fine relief radius changed');
      const fineParentDomain = options?.fineParentDomain === undefined ? false : options.fineParentDomain;
      if (typeof fineParentDomain !== 'boolean') throw TypeError('Fine parent domain policy');
      if (fineParentDomain) {
        const metadata = fineParentTraceMetadata(bodyRadius);
        const result = new Float32Array(packet.length + metadata.words.length);
        result.set(packet); result[15] = packet.length; result.set(metadata.words, packet.length);
        return result;
      }
      return packet.slice();
    } });
}
