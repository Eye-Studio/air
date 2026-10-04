/** Offline occupied-volume oracle for packed sparse geometric nodes. */
import { encloseDirectedLiquidVolumeCells } from './surface-volume.mjs';

const MAX_NODES = 1048576;
const MAX_VISITS = 1_000_000_000;
const CLOCK_FLOOR = Math.fround(1e-30);
const f32 = Math.fround;
const MIN_NORMAL = 2 ** -126;

function isPowerOfTwo(value) {
  return Number.isInteger(value) && value >= 1 && (value & (value - 1)) === 0;
}

function canonicalFinite(value) {
  return Number.isFinite(value) && f32(value) === value;
}

function tileLess(ax, ay, az, bx, by, bz) {
  return az < bz || (az === bz && (ay < by || (ay === by && ax < bx)));
}

function latticeCoord(pitch, tile, tileCells, local) {
  return f32(pitch * f32(tile * tileCells + local));
}

function decodeSparsePublication(publication, status, isoLevel) {
  if (!(publication instanceof Uint32Array)) throw new TypeError('sparse volume publication must be packed u32');
  if (!(status instanceof Uint32Array) || status.length !== 4) throw new TypeError('sparse volume status must be Uint32Array(4)');
  if (status[0] !== 0) throw new TypeError('failed sparse volume publication');
  if (publication.length < 32) throw new RangeError('sparse publication length');
  const words = publication;
  const floats = new Float32Array(words.buffer, words.byteOffset, words.length);
  const tiles = new Int32Array(words.buffer, words.byteOffset, words.length);
  if (words[0] !== 3) throw new RangeError('invalid sparse volume header');
  const tileCount = words[1], nodeCount = words[2], particleCount = words[3];
  const pitch = floats[4], support = floats[5], radius = floats[8];
  const tileCells = words[6], nodeCapacity = words[7], tileCapacity = words[10], referenceCapacity = words[11];
  const expectedVisited = words[12];
  if (!Number.isInteger(tileCount) || tileCount < 0 || tileCount > 2048
    || !Number.isInteger(nodeCount) || nodeCount < 0 || nodeCount > MAX_NODES
    || !Number.isInteger(particleCount) || particleCount < 0 || particleCount > 8192
    || !canonicalFinite(pitch) || !(pitch >= MIN_NORMAL)
    || !canonicalFinite(support) || !(support >= MIN_NORMAL && support <= 1)
    || !Number.isInteger(tileCells) || tileCells < 2 || tileCells > 16
    || !Number.isInteger(nodeCapacity) || nodeCapacity < 1 || nodeCapacity > MAX_NODES
    || !canonicalFinite(radius) || !(radius >= MIN_NORMAL && radius < support)
    || words[9] !== 0
    || !Number.isInteger(tileCapacity) || tileCapacity < 1 || tileCapacity > 2048
    || !isPowerOfTwo(referenceCapacity) || referenceCapacity > 32768
    || expectedVisited > MAX_VISITS
    || words[13] !== 0 || words[14] !== 0 || words[15] !== 0
    || words[28] !== 0 || words[29] !== 0 || words[30] !== 0 || words[31] !== 0
    || tileCount > tileCapacity || nodeCount > nodeCapacity) {
    throw new RangeError('invalid sparse volume header');
  }
  const nodesPerTile = (tileCells + 1) ** 3;
  if (nodeCount !== tileCount * nodesPerTile) throw new RangeError('invalid sparse volume header');
  const references=expectedVisited/nodesPerTile;
  if (!Number.isInteger(references)||references>referenceCapacity||references<tileCount
    || (tileCount===0 && (expectedVisited!==0 || particleCount!==0))
    || (tileCount>0 && particleCount===0)) throw new RangeError('invalid sparse volume visit counters');
  const expectedWords = 32 + tileCapacity * 4 + nodeCapacity * 4;
  if (words.length !== expectedWords) throw new RangeError('sparse publication length');
  const pos = [floats[16], floats[17], floats[18]];
  const quat = [floats[20], floats[21], floats[22], floats[23]];
  const clockHi = floats[24], clockLo = floats[25];
  const clockBound = Math.max(CLOCK_FLOOR, f32(clockHi * 2 ** -23));
  const quatNorm2 = quat[0] ** 2 + quat[1] ** 2 + quat[2] ** 2 + quat[3] ** 2;
  if (!pos.every(v => canonicalFinite(v) && Math.abs(v) <= 4096) || floats[19] !== 0
    || !quat.every(canonicalFinite) || Math.abs(quatNorm2 - 1) > 2e-5
    || !canonicalFinite(clockHi) || !canonicalFinite(clockLo) || clockHi < 0
    || Math.abs(clockLo) > clockBound || clockHi + clockLo < 0 || !Number.isFinite(clockHi + clockLo)
    || words[26] !== 0 || words[27] !== 0) {
    throw new RangeError('invalid sparse volume header');
  }
  if (status[1] !== nodeCount || status[2] !== tileCount || status[3] !== expectedVisited) {
    throw new Error('sparse reconstruction incomplete');
  }
  if (isoLevel !== undefined && (!Number.isFinite(isoLevel) || f32(isoLevel) !== isoLevel)) {
    throw new RangeError('sparse volume isoLevel');
  }
  const iso = isoLevel === undefined ? 0 : isoLevel;
  const nodeBase = 32 + tileCapacity * 4;
  for (let i = tileCount; i < tileCapacity; i++) {
    const base = 32 + i * 4;
    if (words[base] || words[base + 1] || words[base + 2] || words[base + 3]) {
      throw new RangeError('sparse publication tail');
    }
  }
  for (let i = nodeCount; i < nodeCapacity; i++) {
    const base = nodeBase + i * 4;
    if (words[base] || words[base + 1] || words[base + 2] || words[base + 3]) {
      throw new RangeError('sparse publication tail');
    }
  }
  let prevX = 0, prevY = 0, prevZ = 0;
  const owners = new Map();
  for (let t = 0; t < tileCount; t++) {
    const base = 32 + t * 4;
    const x = tiles[base], y = tiles[base + 1], z = tiles[base + 2], offset = words[base + 3];
    if ([x,y,z].some(v=>v < -4194304 || v > 4194304)) throw new RangeError('invalid sparse volume tile');
    if (offset !== t * nodesPerTile) throw new RangeError('invalid sparse volume tile');
    if (t && !tileLess(prevX, prevY, prevZ, x, y, z)) throw new RangeError('invalid sparse volume tile');
    prevX = x; prevY = y; prevZ = z;
    owners.set(`${x},${y},${z}`,t);
    for (let axis = 0; axis < 3; axis++) {
      const tile = axis === 0 ? x : axis === 1 ? y : z;
      for (let local = 0; local < tileCells; local++) {
        const a = latticeCoord(pitch, tile, tileCells, local);
        const b = latticeCoord(pitch, tile, tileCells, local + 1);
        if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(a)>4096 || Math.abs(b)>4096
          || !(b > a)) throw new RangeError('invalid sparse volume tile');
      }
    }
    for (let n = 0; n < nodesPerTile; n++) {
      const node = nodeBase + (offset + n) * 4;
      if (!canonicalFinite(floats[node]) || words[node + 1] || words[node + 2] || words[node + 3]) {
        throw new TypeError('sparse volume requires finite canonical records');
      }
    }
  }
  // Compare only overlaps of neighboring tiles, including isolated edge/corner
  // contacts. No million-node string map or per-tile volume double counting.
  const n=tileCells+1;
  const node=(t,x,y,z)=>nodeBase+(t*nodesPerTile+(z*n+y)*n+x)*4;
  for(let t=0;t<tileCount;t++){
    const base=32+t*4;
    for(let dz=-1;dz<=1;dz++)for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
      if(!(dz>0 || (dz===0 && (dy>0 || (dy===0 && dx>0)))))continue;
      const other=owners.get(`${tiles[base]+dx},${tiles[base+1]+dy},${tiles[base+2]+dz}`);
      if(other===undefined)continue;
      const delta=[dx,dy,dz];
      const axes=delta.map(d=>d===0?Array.from({length:n},(_,i)=>i):[d>0?tileCells:0]);
      for(const z of axes[2])for(const y of axes[1])for(const x of axes[0]){
        const local=[x,y,z],adjacent=local.map((v,k)=>v-delta[k]*tileCells);
        if(words[node(t,x,y,z)]!==words[node(other,...adjacent)])throw new RangeError('sparse shared node mismatch');
      }
    }
  }
  return { floats, tiles, pitch, tileCells, tileCount, nodeCount, nodeBase, nodesPerTile, iso };
}

export function encloseSparseLiquidVisibleVolume(publicationUint32, {
  status,
  isoLevel,
  absoluteToleranceM3 = 1e-9,
  maxRefinements = 100000,
  maxFrontier = 250000,
  maxDepth = 16,
  clipPlanes = [],
  glass = null,
} = {}) {
  const pub = decodeSparsePublication(publicationUint32, status, isoLevel);
  const { floats, tiles, pitch, tileCells, tileCount, nodeCount, nodeBase, nodesPerTile, iso } = pub;
  const n = tileCells + 1;
  return encloseDirectedLiquidVolumeCells(add => {
    for (let t = 0; t < tileCount; t++) {
      const tb = 32 + t * 4;
      const tx = tiles[tb], ty = tiles[tb + 1], tz = tiles[tb + 2], offset = t * nodesPerTile;
      const coord = (tile, local) => latticeCoord(pitch, tile, tileCells, local);
      const xs = Array.from({ length: n }, (_, i) => coord(tx, i));
      const ys = Array.from({ length: n }, (_, i) => coord(ty, i));
      const zs = Array.from({ length: n }, (_, i) => coord(tz, i));
      const phi = (lx, ly, lz) => floats[nodeBase + (offset + (lz * n + ly) * n + lx) * 4];
      for (let z = 0; z < tileCells; z++) for (let y = 0; y < tileCells; y++) for (let x = 0; x < tileCells; x++) {
        const values = Array.from({ length: 8 }, (_, i) => phi(x + (i & 1), y + ((i >> 1) & 1), z + ((i >> 2) & 1)));
        const spaceLo = [xs[x], ys[y], zs[z]], spaceHi = [xs[x + 1], ys[y + 1], zs[z + 1]];
        const corners = Array.from({ length: 8 }, (_, i) => [xs[x + (i & 1)], ys[y + ((i >> 1) & 1)], zs[z + ((i >> 2) & 1)]]);
        add(values, corners, spaceLo, spaceHi);
      }
    }
  }, { iso, nodeCount, absoluteToleranceM3, maxRefinements, maxFrontier, maxDepth, clipPlanes, glass });
}
