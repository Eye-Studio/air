import { decodeReliefTile, encodeReliefTile, TILE_SIZE, TILE_CELLS } from './relief-tile.mjs';
import { fineReliefBoundContract } from './relief-bound-contract.mjs';

export const FINE_SIZE = TILE_CELLS * 2 + 2;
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
    if (!(data instanceof Uint8Array) || !(data.buffer instanceof ArrayBuffer)) throw TypeError('fine relief owned tile storage');
    const tile = decodeReliefTile(data);
    if (tile.x !== (x + i % 2) % 72 || tile.y !== y + Math.floor(i / 2)) throw RangeError('fine relief tile address');
    return new DataView(data.buffer, data.byteOffset, data.byteLength);
  });
  const meshPoles = sources.map(view => [view.getFloat32(20,true),view.getFloat32(24,true)]);
  const at = (tile, cx, cy) => sources[tile].getFloat32(32 + (cy * TILE_SIZE + cx) * 4, true);
  // Reject mismatched generations at their shared two-pixel halos.
  for (let row = 0; row < TILE_SIZE; row++) for (let h = 0; h < 2; h++) {
    for (const pair of [[0, 1], [2, 3]]) if (at(pair[0], TILE_CELLS + h, row) !== at(pair[1], h, row)) throw Error('fine relief east halo');
    for (const pair of [[0, 2], [1, 3]]) if (at(pair[0], row, TILE_CELLS + h) !== at(pair[1], row, h)) throw Error('fine relief south halo');
  }
  const values = new Float32Array(FINE_SIZE * FINE_SIZE);
  for (let j = 0; j < FINE_SIZE; j++) for (let i = 0; i < FINE_SIZE; i++) {
    const right = i > TILE_CELLS, bottom = j > TILE_CELLS;
    const v = at(Number(right) + 2 * Number(bottom), i - Number(right) * TILE_CELLS, j - Number(bottom) * TILE_CELLS);
    const n = j * FINE_SIZE + i;
    values[n] = v;
  }
  const parent = base.gpuPacket(radius), offset = parent.length;
  const packet = new Float32Array(offset + values.length);
  packet.set(parent); packet.set(values, offset);
  const bounds = fineReliefBoundContract(values,
    { minimum: parent[4], maximum: parent[5], bound: parent[6] }, radius, y);
  packet[4] = bounds.minimum; packet[5] = bounds.maximum; packet[6] = bounds.bound;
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
  return Object.freeze({ ...base, sampleHeight, detail: Object.freeze({ x, y, size: FINE_SIZE, blendDegrees: BLEND }),
    snapshotMeshSource() {
      if (typeof base.snapshotMeshSource !== 'function') throw TypeError('fine relief mesh source parent');
      const tiles=meshPoles.map(([northPole,southPole],tile)=>{
        const right=tile%2,bottom=Math.floor(tile/2),samples=new Float32Array(TILE_SIZE*TILE_SIZE);
        for(let j=0;j<TILE_SIZE;j++)for(let i=0;i<TILE_SIZE;i++)samples[j*TILE_SIZE+i]=values[(j+bottom*TILE_CELLS)*FINE_SIZE+i+right*TILE_CELLS];
        return encodeReliefTile({x:(x+right)%72,y:y+bottom,values:samples,northPole,southPole});
      });
      return { kind: 'fine', base: base.snapshotMeshSource(), tiles, x, y, radius };
    },
    gpuPacket(bodyRadius) {
      if (bodyRadius !== radius) throw RangeError('fine relief radius changed');
      return packet.slice();
    } });
}
