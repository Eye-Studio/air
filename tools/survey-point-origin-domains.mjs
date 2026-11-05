import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { assertSinglePointReliefPacket } from '../engine/terrain/relief-source-capability.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const pins = Object.freeze({
  'canonical.bin': 'f89ef1f8b3cc797479832525602dba328d461ed1ec1dfa5bbe100b48ca41b3e4',
  'rays.bin': 'd7d0a937a39a42e643d4084deda0d32bf3203944f7dbd7cf537271a73d801bcd',
});

// Double-precision projection of the canonical WGSL formula, NOT a GPU oracle.
export function projectPointOrigin(frame, position) {
  if (frame?.length !== 32 || position?.length !== 3
      || ![...frame, ...position].every(Number.isFinite)) throw TypeError('Finite point frame and origin required');
  const q = Array.from(position, (v, i) => v - frame[i]);
  const dot = offset => q.reduce((sum, v, i) => sum + v * frame[offset + i], 0);
  const x = dot(4), y = dot(8), z = frame[3] + dot(12);
  const s = frame[20], c = frame[21], h = c * z - s * y;
  if (h <= 0) return null;
  const correction = x * x / (Math.sqrt(h * h + x * x) + h);
  return [frame[16] + Math.atan2(x, h) * frame[18],
    frame[17] + Math.atan2(y - s * correction, z + c * correction) * frame[19]];
}

export function surveyPointCoordinates(coordinates, width, height) {
  if (!Array.isArray(coordinates) || coordinates.length === 0
      || ![width, height].every(n => Number.isInteger(n) && n >= 4 && n <= 1025)) {
    throw TypeError('Nonempty coordinate census and local-trace dimensions required');
  }
  const last = [width - 1, height - 1], min = [Infinity, Infinity], max = [-Infinity, -Infinity];
  const cells = new Map();
  let outside = 0, singleCellAdmitted = 0, neighborhoodAdmitted = 0, maxNearestCellEdge = 0;
  for (const coordinate of coordinates) {
    if (coordinate === null) { outside++; continue; }
    if (!Array.isArray(coordinate) || coordinate.length !== 2 || !coordinate.every(Number.isFinite)) {
      throw TypeError('Finite coordinate pair or unsupported null required');
    }
    for (let axis = 0; axis < 2; axis++) {
      min[axis] = Math.min(min[axis], coordinate[axis]); max[axis] = Math.max(max[axis], coordinate[axis]);
    }
    if (coordinate.some((v, i) => v < 0 || v > last[i])) { outside++; continue; }
    const cell = coordinate.map(Math.floor), key = cell.join(',');
    cells.set(key, (cells.get(key) ?? 0) + 1);
    const nearest = Math.min(...coordinate.map((v, i) => Math.min(v - cell[i], cell[i] + 1 - v)));
    maxNearestCellEdge = Math.max(maxNearestCellEdge, nearest);
    singleCellAdmitted += Number(nearest > .125 && cell.every((v, i) => v + 1 <= last[i]));
    const lower = cell.map((v, i) => Math.max(0, Math.min(v - 1, last[i] - 3)));
    neighborhoodAdmitted += Number(coordinate.every((v, i) => v - lower[i] > .125 && lower[i] + 3 - v > .125));
  }
  return { count: coordinates.length, inside: coordinates.length - outside, outside,
    coordinateRange: min.every(Number.isFinite) ? { min, max } : null,
    guardCells: .125, singleCellAdmitted, neighborhoodAdmitted, maxNearestCellEdge,
    cells: [...cells].map(([cell, count]) => ({ cell: cell.split(',').map(Number), count })) };
}

export async function surveyCapturedPointOrigins(directory) {
  const bytes = {}, hashes = {};
  for (const [name, expected] of Object.entries(pins)) {
    bytes[name] = await readFile(path.join(directory, name)); hashes[name] = sha(bytes[name]);
    if (hashes[name] !== expected) throw Error(`Authentic frame75 input differs: ${name}`);
  }
  const floats = name => {
    const b = bytes[name]; return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  };
  const packet = floats('canonical.bin'), rays = floats('rays.bin');
  const descriptor = assertSinglePointReliefPacket(packet), d = descriptor.descriptorOffset;
  if (rays.length !== 5052 * 8 || !rays.every(Number.isFinite)) throw Error('Ray census extent/finite values');
  const frame = [...packet.subarray(d + 4, d + 36)], coordinates = [];
  for (let at = 0; at < rays.length; at += 8) {
    if (Math.hypot(...rays.subarray(at + 4, at + 7)) === 0) throw Error('Zero ray direction');
    coordinates.push(projectPointOrigin(frame, [...rays.subarray(at, at + 3)]));
  }
  return { schema: 1, scope: 'CPU float64 origin-only census of authentic frame75 reflected rays',
    hashes, descriptorOffset: d, pointSize: [descriptor.pointWidth, descriptor.pointHeight],
    ...surveyPointCoordinates(coordinates, descriptor.pointWidth, descriptor.pointHeight),
    limitations: ['Not GPU/f32 admission proof or trace-iteration distribution',
      'Retains existing 0.125-cell guard; no smaller-domain derivative certificate',
      'No field/root equivalence, safe-distance admission, timing, whole-frame or FPS claim'] };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const directory = process.argv[2];
  if (!directory || !path.isAbsolute(directory)) throw Error('Absolute authentic fixture directory required');
  console.log(JSON.stringify(await surveyCapturedPointOrigins(directory), null, 2));
}
