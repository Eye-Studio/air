import { prepareBlockedHeightRanges } from './blocked-height-ranges.mjs';
import { cubeSphereCellGeographicBounds } from '../geometry/cube-sphere-geographic.mjs';
import { assertOverviewReliefPacket, assertParentFineReliefPacket, assertPointPairReliefPacket } from './relief-source-capability.mjs';

const HALO = 1;
const wrap = (x, width) => ((x % width) + width) % width;
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

/** Preparation-only enclosure of immutable canonical SOURCE heights.
 * The blocked index does not replace the field, resample heights or read data
 * in a frame callback. GPU coordinate/numeric correspondence and publication
 * are separate gates: these records are deliberately not GPU-admitted yet.
 */
export function preparePlanetSectorHeightBounds(packet, { radius, generation, blockSize = 4,
  maxIndexBytes = 16 * 1024 * 1024 } = {}) {
  if (!Number.isFinite(radius) || radius < 100000 || typeof generation !== 'string'
    || !generation.trim() || generation.length > 1024 || /[\x00-\x1f]/.test(generation)) throw TypeError('Sector source identity/radius');
  if (!(packet instanceof Float32Array) || !(packet.buffer instanceof ArrayBuffer)
    || packet.byteLength > 64 * 1024 * 1024) throw TypeError('Bounded owned source packet required');
  if (!Number.isSafeInteger(maxIndexBytes) || maxIndexBytes < 1 || maxIndexBytes > 64 * 1024 * 1024) throw RangeError('Sector index byte budget');
  const p = packet.slice();
  if (p[2] !== 2 * p[3]) throw RangeError('Sector source ERP dimensions must be 2:1');
  let profile;
  if (p[0] === 1) profile = p[9] === 0 ? assertOverviewReliefPacket(p) : assertParentFineReliefPacket(p);
  else if (p[0] === 3 || p[0] === 4) profile = assertPointPairReliefPacket(p);
  else {
    const error = RangeError('Sector source schema not admitted; retain canonical search');
    error.code = 'AIR_SECTOR_SOURCE_UNSUPPORTED'; throw error;
  }
  const version = p[0], width = p[2], height = p[3], northPole = p[7], southPole = p[8], floats = p.length;
  let indexBytes = 0;
  function index(values, columns, rows) {
    const result = prepareBlockedHeightRanges(values, columns, rows, { blockSize, maxBytes: maxIndexBytes - indexBytes });
    indexBytes += result.byteLength; return result;
  }
  const global = index(p.subarray(16, 16 + width * height), width, height);
  const fine = p[9] ? { index: index(p.subarray(p[9], p[9] + 602 * 602), 602, 602),
    west: p[11] * 5 - 180, north: 90 - p[12] * 5 } : null;
  const pointOffsets = version >= 3 ? [p[15], ...(version === 4 ? [profile.cameraDescriptorOffset] : [])] : [];
  let pointMinimum = Infinity, pointMaximum = -Infinity;
  for (const at of pointOffsets) {
    const first = p[at + 2], count = p[at + 11] * p[at + 15];
    for (let i = first; i < first + count; i++) {
      pointMinimum = Math.min(pointMinimum, p[i]); pointMaximum = Math.max(pointMaximum, p[i]);
    }
  }
  function query(cell) {
    const bounds = cubeSphereCellGeographicBounds(cell);
    let minimum = Infinity, maximum = -Infinity, visitedNodes = 0, fineIncluded = false;
    const include = result => {
      minimum = Math.min(minimum, result.minimum); maximum = Math.max(maximum, result.maximum);
      visitedNodes += result.visitedNodes ?? 0;
    };
    const minY = clamp(Math.floor((90 - bounds.north) / 180 * height - .5) - HALO, 0, height - 1);
    const maxY = clamp(Math.floor((90 - bounds.south) / 180 * height - .5) + 2 + HALO, minY + 1, height);
    const first = Math.floor((bounds.west + 180) / 360 * width - .5) - HALO;
    const last = Math.floor((bounds.east + 180) / 360 * width - .5) + 2 + HALO;
    const columns = Math.min(width, last - first), start = wrap(first, width);
    if (columns === width) include(global.query({ minX: 0, maxX: width, minY, maxY }));
    else {
      const end = Math.min(width, start + columns);
      include(global.query({ minX: start, maxX: end, minY, maxY }));
      if (start + columns > width) include(global.query({ minX: 0, maxX: start + columns - width, minY, maxY }));
    }
    // The cap interpolates to a longitude-independent average; the queried
    // longitude strip alone does not enclose that average.
    if (bounds.north >= 90 - 90 / height) include({ minimum: northPole, maximum: northPole });
    if (bounds.south <= -90 + 90 / height) include({ minimum: southPole, maximum: southPole });
    if (fine) {
      const supportHalo = (HALO + 1) / 60;
      if (bounds.north >= fine.north - 10 - supportHalo && bounds.south <= fine.north + supportHalo) {
        const y0 = clamp(Math.floor((fine.north - clamp(bounds.north, fine.north - 10, fine.north)) * 60 + .5) - HALO, 0, 601);
        const y1 = clamp(Math.floor((fine.north - clamp(bounds.south, fine.north - 10, fine.north)) * 60 + .5) + 2 + HALO, y0 + 1, 602);
        const cycle = Math.floor((bounds.west - fine.west) / 360);
        for (let k = cycle - 1; k <= cycle + 1; k++) {
          const west = fine.west + k * 360;
          if (bounds.east < west - supportHalo || bounds.west > west + 10 + supportHalo) continue;
          const x0 = clamp(Math.floor((clamp(bounds.west, west, west + 10) - west) * 60 + .5) - HALO, 0, 601);
          const x1 = clamp(Math.floor((clamp(bounds.east, west, west + 10) - west) * 60 + .5) + 2 + HALO, x0 + 1, 602);
          include(fine.index.query({ minX: x0, maxX: x1, minY: y0, maxY: y1 })); fineIncluded = true;
        }
      }
    }
    // Point projection differs between CPU geography and the GPU local frame.
    // Until its per-cell support is certified, include ALL active point nodes:
    // a wider candidate shell is allowed, silently excluding a layer is not.
    if (pointOffsets.length) include({ minimum: pointMinimum, maximum: pointMaximum });
    const reserve = 32 * 2 ** -23 * Math.max(1, Math.abs(minimum), Math.abs(maximum));
    return Object.freeze({ minimum: minimum - reserve, maximum: maximum + reserve, geographicBounds: bounds,
      generation, sourceVersion: version, fineIncluded, pointScope: pointOffsets.length ? 'whole-source' : 'none',
      arithmeticReserveMeters: reserve, visitedNodes, gpuAdmitted: false });
  }
  return Object.freeze({ generation, radius, version, width, height, sourceFloats: floats,
    indexBytes, pointCount: pointOffsets.length, query, gpuAdmitted: false });
}
