/**
 * Shared flow-state optical surface packet.
 * Packs createShallowFlow.snapshot() onto a center lattice for heightfield optics.
 * Single-valued free surface only: not overturning crests, storms, or spray.
 */

export const FLOW_SURFACE_VERSION = 3;
export const FLOW_SURFACE_DRY_LOG_DEPTH = -2048;
export const FLOW_SURFACE_HEADER_FLOATS = 16;
export const FLOW_SURFACE_FLOATS_PER_NODE = 4;
export const FLOW_SURFACE_MAX_NODES = 65536;

const HDR_VERSION = 0;
const HDR_ENABLED = 1;
const HDR_WIDTH = 2;
const HDR_HEIGHT = 3;
const HDR_FIRST_X = 4;
const HDR_FIRST_Z = 5;
const HDR_SPACING = 6;
const HDR_MIN_ETA = 8;
const HDR_MAX_ETA = 9;

function fail(reason) {
  throw new RangeError(`flow surface ${reason}`);
}

function requireFinite(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(name);
  return value;
}

function requirePositiveFinite(value, name) {
  const n = requireFinite(value, name);
  if (!(n > 0)) fail(name);
  return n;
}

function cloneFiniteField(input, length, name, { nonNegative = false, dryMomentum = null } = {}) {
  if (input == null || typeof input !== 'object' || typeof input.length !== 'number') {
    throw new TypeError(`flow surface ${name}`);
  }
  if (input.length !== length) fail(`${name} length`);
  const out = new Float64Array(length);
  for (let i = 0; i < length; i++) {
    const value = input[i];
    if (typeof value !== 'number' || !Number.isFinite(value)) fail(name);
    if (nonNegative && value < 0) fail(name);
    if (dryMomentum && dryMomentum[i] === 0 && value !== 0) fail('dry momentum');
    out[i] = value;
  }
  return out;
}

function admitLocalDomain(minX, minZ, width, height, spacing) {
  const maxX = minX + width * spacing;
  const maxZ = minZ + height * spacing;
  if (!Number.isFinite(maxX) || !Number.isFinite(maxZ) || !(maxX > minX) || !(maxZ > minZ)) {
    fail('unrepresentable domain');
  }
  // Explicit precision admission (same budget as lake-flow-grid), not water deletion.
  if (2 * Number.EPSILON * Math.max(Math.abs(minX), Math.abs(minZ), Math.abs(maxX), Math.abs(maxZ))
    > spacing * 1e-9) {
    fail('coordinates require local rebasing');
  }
  const firstCenterX = minX + 0.5 * spacing;
  const firstCenterZ = minZ + 0.5 * spacing;
  const lastCenterX = minX + (width - 0.5) * spacing;
  const lastCenterZ = minZ + (height - 0.5) * spacing;
  if (![firstCenterX, firstCenterZ, lastCenterX, lastCenterZ].every(Number.isFinite)) {
    fail('unrepresentable centers');
  }
  if (!(firstCenterX > minX && firstCenterX < maxX && firstCenterZ > minZ && firstCenterZ < maxZ)) {
    fail('coordinates require local rebasing');
  }
  if (!(lastCenterX > firstCenterX && lastCenterZ > firstCenterZ)) {
    fail('coordinates require local rebasing');
  }
  for (let i = 1; i < width; i++) {
    const x = minX + (i + 0.5) * spacing;
    if (!(x > minX + (i - 0.5) * spacing) || !Number.isFinite(x)) fail('coordinates require local rebasing');
  }
  for (let j = 1; j < height; j++) {
    const z = minZ + (j + 0.5) * spacing;
    if (!(z > minZ + (j - 0.5) * spacing) || !Number.isFinite(z)) fail('coordinates require local rebasing');
  }
  return { firstCenterX, firstCenterZ, lastCenterX, lastCenterZ, maxX, maxZ };
}

/** Disabled optical packet: header only (16 floats), enabled=0. */
export function packDisabledFlowSurface() {
  const out = new Float32Array(FLOW_SURFACE_HEADER_FLOATS);
  out[HDR_VERSION] = FLOW_SURFACE_VERSION;
  out[HDR_ENABLED] = 0;
  return out;
}

/**
 * Pack a shallow-flow snapshot onto the optical center lattice.
 * node(i,j)=(minX+(i+.5)*spacing, minZ+(j+.5)*spacing).
 * @param {{ snapshot: object, minX: number, minZ: number } | null | undefined} input
 */
export function packFlowSurface(input) {
  if (input == null) return packDisabledFlowSurface();
  if (typeof input !== 'object') throw new TypeError('flow surface pack input');
  const snapshot = input.snapshot;
  if (!snapshot || typeof snapshot !== 'object') throw new TypeError('flow surface snapshot');
  const width = snapshot.width;
  const height = snapshot.height;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 2 || height < 2) {
    fail('width/height');
  }
  const nodeCount = width * height;
  if (!Number.isSafeInteger(nodeCount) || nodeCount > FLOW_SURFACE_MAX_NODES) fail('maxNodes');
  const spacing = requirePositiveFinite(snapshot.spacing, 'spacing');
  const minX = requireFinite(input.minX, 'minX');
  const minZ = requireFinite(input.minZ, 'minZ');
  const domain = admitLocalDomain(minX, minZ, width, height, spacing);

  const depth = cloneFiniteField(snapshot.depth, nodeCount, 'depth', { nonNegative: true });
  const bed = cloneFiniteField(snapshot.bed, nodeCount, 'bed');
  cloneFiniteField(snapshot.momentumX, nodeCount, 'momentumX', { dryMomentum: depth });
  cloneFiniteField(snapshot.momentumZ, nodeCount, 'momentumZ', { dryMomentum: depth });

  const levels=new Float64Array(nodeCount);
  for(let k=0;k<nodeCount;k++) {
    levels[k]=bed[k]+depth[k];
    if(!Number.isFinite(levels[k])) fail('eta');
  }

  const out = new Float32Array(FLOW_SURFACE_HEADER_FLOATS + nodeCount * FLOW_SURFACE_FLOATS_PER_NODE);
  out[HDR_VERSION] = FLOW_SURFACE_VERSION;
  out[HDR_ENABLED] = 1;
  out[HDR_WIDTH] = width;
  out[HDR_HEIGHT] = height;
  out[HDR_FIRST_X] = domain.firstCenterX;
  out[HDR_FIRST_Z] = domain.firstCenterZ;
  out[HDR_SPACING] = spacing;

  let minEta = Infinity;
  let maxEta = -Infinity;
  for (let k = 0; k < nodeCount; k++) {
    let eta=levels[k],clearance=depth[k];
    if(depth[k]===0) {
      const i=k%width,j=Math.floor(k/width);
      let mean=0,totalWeight=0;
      for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++) {
        if(dx===0 && dz===0)continue;
        const x=i+dx,z=j+dz;
        if(x<0 || z<0 || x>=width || z>=height)continue;
        const neighbor=x+z*width;
        if(depth[neighbor]===0)continue;
        const weight=1/(dx*dx+dz*dz),nextWeight=totalWeight+weight;
        // Bounded convex extension at shared nodes, not separate triangle planes.
        mean=mean*(totalWeight/nextWeight)+levels[neighbor]*(weight/nextWeight);
        totalWeight=nextWeight;
      }
      if(totalWeight>0)eta=Math.min(bed[k],mean);
      clearance=eta-bed[k];
    }
    if(!Number.isFinite(eta) || !Number.isFinite(clearance))fail('shore reconstruction');
    const base = FLOW_SURFACE_HEADER_FLOATS + k * FLOW_SURFACE_FLOATS_PER_NODE;
    out[base] = eta;
    out[base + 2] = bed[k];
    out[base + 1] = Math.fround(out[base] - out[base + 2]);
    // Preserve real water below geometric precision, without inventing a sheet
    // of minimum thickness or removing mass from the authoritative solver.
    out[base + 3] = depth[k] > 0 ? Math.log2(depth[k]) : FLOW_SURFACE_DRY_LOG_DEPTH;
    const packedEta = out[base];
    const packedDepth = out[base + 1];
    if (!Number.isFinite(packedEta) || !Number.isFinite(packedDepth)
      || !Number.isFinite(Math.fround(packedEta-packedDepth))
      || !Number.isFinite(out[base + 2]) || !Number.isFinite(out[base + 3])) {
      fail('float32 overflow');
    }
    if (depth[k] > 0 && packedDepth < 0) fail('wet geometry sign');
    if (packedEta < minEta) minEta = packedEta;
    if (packedEta > maxEta) maxEta = packedEta;
  }
  if (!Number.isFinite(minEta) || !Number.isFinite(maxEta) || minEta > maxEta) fail('eta range');
  out[HDR_MIN_ETA] = minEta;
  out[HDR_MAX_ETA] = maxEta;
  if (![out[HDR_FIRST_X], out[HDR_FIRST_Z], out[HDR_SPACING], out[HDR_MIN_ETA], out[HDR_MAX_ETA]]
    .every(Number.isFinite) || !(out[HDR_SPACING] > 0)) {
    fail('float32 overflow');
  }
  // GPU arithmetic must retain separate nodes, not merely finite headers.
  for (const [first, count] of [[out[HDR_FIRST_X], width], [out[HDR_FIRST_Z], height]]) {
    let previous = first;
    for (let i = 1; i < count; i++) {
      const next = Math.fround(first + Math.fround(i * out[HDR_SPACING]));
      if (!Number.isFinite(next) || !(next > previous)
        || Math.abs((next - previous) - out[HDR_SPACING]) > out[HDR_SPACING] * 1e-4) {
        fail('float32 coordinates require local rebasing');
      }
      previous = next;
    }
  }
  return out;
}

function headerEnabled(packet) {
  return packet instanceof Float32Array
    && packet.length >= FLOW_SURFACE_HEADER_FLOATS
    && (packet[HDR_VERSION] === 1 || packet[HDR_VERSION] === 2 || packet[HDR_VERSION] === FLOW_SURFACE_VERSION)
    && packet[HDR_ENABLED] === 1;
}

function nodeOffset(width, i, j) {
  return FLOW_SURFACE_HEADER_FLOATS + (i + j * width) * FLOW_SURFACE_FLOATS_PER_NODE;
}

function readNode(packet, width, i, j) {
  const o = nodeOffset(width, i, j);
  return {
    x: packet[HDR_FIRST_X] + i * packet[HDR_SPACING],
    z: packet[HDR_FIRST_Z] + j * packet[HDR_SPACING],
    eta: packet[o],
    depth: packet[o + 1],
    bed: packet[HDR_VERSION] === 3 ? packet[o + 2] : packet[o] - packet[o + 1],
    logDepth: packet[HDR_VERSION] === 3 ? packet[o + 3] : FLOW_SURFACE_DRY_LOG_DEPTH,
    explicitBed: packet[HDR_VERSION] === 3,
  };
}

function latticeBounds(packet) {
  const width = packet[HDR_WIDTH] | 0;
  const height = packet[HDR_HEIGHT] | 0;
  const spacing = packet[HDR_SPACING];
  const firstX = packet[HDR_FIRST_X];
  const firstZ = packet[HDR_FIRST_Z];
  return {
    width,
    height,
    spacing,
    cellsX: width - 1,
    cellsZ: height - 1,
    minX: firstX,
    maxX: firstX + (width - 1) * spacing,
    minZ: firstZ,
    maxZ: firstZ + (height - 1) * spacing,
    minY: packet[HDR_MIN_ETA],
    maxY: packet[HDR_MAX_ETA],
  };
}

function interpolateTri(h00, h01, h10, fu, fv) {
  // Split 00/01/10: barycentric on (00,01,10).
  const w01 = fv;
  const w10 = fu;
  const w00 = 1 - w01 - w10;
  return w00 * h00 + w01 * h01 + w10 * h10;
}

function interpolateTriB(h10, h01, h11, fu, fv) {
  // Split 10/01/11.
  const w10 = 1 - fv;
  const w01 = 1 - fu;
  const w11 = fu + fv - 1;
  return w10 * h10 + w01 * h01 + w11 * h11;
}

function mixF32(a,b,c,wa,wb,wc) {
  const f=Math.fround;
  return f(f(f(wa*a)+f(wb*b))+f(wc*c));
}

/** Optional CPU bottom sampler: finite height or reject. Snapshot arrays stay untouched. */
function resolveAuthoritativeBed(bottomSampler, x, z) {
  if (bottomSampler == null) return undefined;
  if (typeof bottomSampler !== 'function') fail('bottom sampler');
  const bed = bottomSampler(x, z);
  if (typeof bed !== 'number' || !Number.isFinite(bed)) return null;
  return bed;
}

/** Sample eta/signed optical clearance; bed is continuous across the terrain split. */
export function sampleFlowSurfaceLocal(packet, x, z, bottomSampler) {
  if (!headerEnabled(packet)) return null;
  const b = latticeBounds(packet);
  if (!(x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ)) return null;
  const u = (x - b.minX) / b.spacing;
  const v = (z - b.minZ) / b.spacing;
  let i = Math.floor(u);
  let j = Math.floor(v);
  if (i < 0) i = 0;
  if (j < 0) j = 0;
  if (i > b.cellsX - 1) i = b.cellsX - 1;
  if (j > b.cellsZ - 1) j = b.cellsZ - 1;
  const explicitBed=packet[HDR_VERSION]===3;
  const fu = explicitBed ? Math.fround(u-i) : u-i;
  const fv = explicitBed ? Math.fround(v-j) : v-j;
  const n00 = readNode(packet, b.width, i, j);
  const n10 = readNode(packet, b.width, i + 1, j);
  const n01 = readNode(packet, b.width, i, j + 1);
  const n11 = readNode(packet, b.width, i + 1, j + 1);
  let eta;
  let depth;
  let bed;
  let bulkSupported=false;
  if ((explicitBed?Math.fround(fu+fv):fu+fv) <= 1) {
    bulkSupported=(1-fu-fv)>0 && n00.depth>0 || fv>0 && n01.depth>0 || fu>0 && n10.depth>0;
    eta = interpolateTri(n00.eta, n01.eta, n10.eta, fu, fv);
    depth = interpolateTri(n00.depth, n01.depth, n10.depth, fu, fv);
    bed = interpolateTri(n00.bed, n01.bed, n10.bed, fu, fv);
    if(explicitBed) {
      const w00=Math.fround(Math.fround(1-fv)-fu);
      eta=mixF32(n00.eta,n01.eta,n10.eta,w00,fv,fu);
      bed=mixF32(n00.bed,n01.bed,n10.bed,w00,fv,fu);
    }
  } else {
    bulkSupported=(1-fv)>0 && n10.depth>0 || (1-fu)>0 && n01.depth>0 || (fu+fv-1)>0 && n11.depth>0;
    eta = interpolateTriB(n10.eta, n01.eta, n11.eta, fu, fv);
    depth = interpolateTriB(n10.depth, n01.depth, n11.depth, fu, fv);
    bed = interpolateTriB(n10.bed, n01.bed, n11.bed, fu, fv);
    if(explicitBed) {
      const w10=Math.fround(1-fv),w01=Math.fround(1-fu),w11=Math.fround(Math.fround(fu+fv)-1);
      eta=mixF32(n10.eta,n01.eta,n11.eta,w10,w01,w11);
      bed=mixF32(n10.bed,n01.bed,n11.bed,w10,w01,w11);
    }
  }
  if (explicitBed) depth = Math.fround(eta-bed);
  else bed = eta - depth;
  // Authoritative mesh bed replaces coarse hydro clearance; do not pre-reject on lattice depth.
  if (bottomSampler != null) {
    const auth = resolveAuthoritativeBed(bottomSampler, x, z);
    if (auth == null) return null;
    bed = auth;
    if(!bulkSupported)eta=bed;
    depth = explicitBed ? Math.fround(eta - bed) : eta - bed;
  }
  return { eta, depth, bed, i, j, fu, fv };
}

/** Material response of unresolved films, not a bulk-water volume or solver depth. */
export function sampleFlowFilmResponseLocal(packet,x,z,responseDepth,bottomSampler) {
  requirePositiveFinite(responseDepth,'film response depth');
  if(!headerEnabled(packet) || packet[HDR_VERSION]!==3)return null;
  const sample=sampleFlowSurfaceLocal(packet,x,z,bottomSampler);
  if(!sample)return null;
  const width=packet[HDR_WIDTH],{i,j,fu,fv}=sample;
  if(sample.depth!==0)return {bed:sample.bed,response:0};
  const n00=readNode(packet,width,i,j),n01=readNode(packet,width,i,j+1);
  const n10=readNode(packet,width,i+1,j),n11=readNode(packet,width,i+1,j+1);
  const nodes=Math.fround(fu+fv)<=1?[n00,n01,n10]:[n10,n01,n11];
  const weights=Math.fround(fu+fv)<=1
    ? [Math.fround(Math.fround(1-fv)-fu),fv,fu]
    : [Math.fround(1-fv),Math.fround(1-fu),Math.fround(Math.fround(fu+fv)-1)];
  let maxLog=FLOW_SURFACE_DRY_LOG_DEPTH;
  for(let k=0;k<3;k++)if(weights[k]>0 && nodes[k].logDepth!==FLOW_SURFACE_DRY_LOG_DEPTH)
    maxLog=Math.max(maxLog,nodes[k].logDepth);
  if(maxLog===FLOW_SURFACE_DRY_LOG_DEPTH)return {bed:sample.bed,response:0};
  let scaled=0;
  for(let k=0;k<3;k++)if(weights[k]>0 && nodes[k].logDepth!==FLOW_SURFACE_DRY_LOG_DEPTH)
    scaled+=weights[k]*2**(nodes[k].logDepth-maxLog);
  const ratioLog=maxLog+Math.log2(scaled)-Math.fround(Math.log2(responseDepth));
  const ratio=2**(-Math.abs(ratioLog));
  const wetness=ratioLog>=0?1/(1+ratio):ratio/(1+ratio);
  return {bed:sample.bed,response:wetness};
}

/** True when local point lies in wet optical water under the packed free surface. */
export function mirrorFlowSurfaceContainsLocal(packet, point, bottomSampler) {
  if (!headerEnabled(packet) || !point) return false;
  const sample = sampleFlowSurfaceLocal(packet, point.x, point.z, bottomSampler);
  if (!sample || !(sample.depth > 0)) return false;
  const y = point.y;
  if (!Number.isFinite(y)) return false;
  return y >= sample.bed && y <= sample.eta;
}

function clipSlab(ox, oy, oz, dx, dy, dz, b, tMin, tMax) {
  let t0 = tMin;
  let t1 = tMax;
  const axes = [
    [ox, dx, b.minX, b.maxX],
    [oy, dy, b.minY, b.maxY],
    [oz, dz, b.minZ, b.maxZ],
  ];
  for (let a = 0; a < 3; a++) {
    const o = axes[a][0];
    const d = axes[a][1];
    const mn = axes[a][2];
    const mx = axes[a][3];
    if (d === 0) {
      if (o < mn || o > mx) return null;
      continue;
    }
    const inv = 1 / d;
    let ta = (mn - o) * inv;
    let tb = (mx - o) * inv;
    if (ta > tb) {
      const tmp = ta;
      ta = tb;
      tb = tmp;
    }
    if (ta > t0) t0 = ta;
    if (tb < t1) t1 = tb;
    if (t0 > t1) return null;
  }
  return { t0, t1 };
}

function intersectWetTriangle(packet, ox, oy, oz, dx, dy, dz, a, b, c, bottomSampler, tMin, tMax) {
  const e1x = b.x - a.x;
  const e1y = b.eta - a.eta;
  const e1z = b.z - a.z;
  const e2x = c.x - a.x;
  const e2y = c.eta - a.eta;
  const e2z = c.z - a.z;
  const px = dy * e2z - dz * e2y;
  const py = dz * e2x - dx * e2z;
  const pz = dx * e2y - dy * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (det === 0 || !Number.isFinite(det)) return null;
  const inv = 1 / det;
  const tx = ox - a.x;
  const ty = oy - a.eta;
  const tz = oz - a.z;
  const u = (tx * px + ty * py + tz * pz) * inv;
  if (!(u >= 0) || !(u <= 1)) return null;
  const qx = ty * e1z - tz * e1y;
  const qy = tz * e1x - tx * e1z;
  const qz = tx * e1y - ty * e1x;
  const v = (dx * qx + dy * qy + dz * qz) * inv;
  if (!(v >= 0) || !(u + v <= 1)) return null;
  const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
  if (!Number.isFinite(t) || !(t >= tMin && t <= tMax)) return null;
  const eta = (1 - u - v) * a.eta + u * b.eta + v * c.eta;
  if (bottomSampler != null) {
    // Classify every candidate triangle hit against actual mesh bed; no coarse pre-reject.
    const hx = ox + t * dx;
    const hz = oz + t * dz;
    const hy = oy + t * dy;
    const sample=sampleFlowSurfaceLocal(packet,hx,hz,bottomSampler);
    if(!sample || !(sample.depth>0) || !(hy>=sample.bed))return null;
  } else {
    const depth = (1 - u - v) * a.depth + u * b.depth + v * c.depth;
    if (!(depth > 0)) return null;
    if (a.explicitBed) {
      const fu=Math.fround(u),fv=Math.fround(v),w=Math.fround(Math.fround(1-fu)-fv);
      const etaF=mixF32(a.eta,b.eta,c.eta,w,fu,fv);
      const bed=mixF32(a.bed,b.bed,c.bed,w,fu,fv);
      if (!(etaF>bed)) return null;
    }
  }
  let nx = e1y * e2z - e1z * e2y;
  let ny = e1z * e2x - e1x * e2z;
  let nz = e1x * e2y - e1y * e2x;
  if (ny < 0) {
    nx = -nx;
    ny = -ny;
    nz = -nz;
  }
  const len = Math.hypot(nx, ny, nz);
  if (!(len > 0) || !Number.isFinite(len)) return null;
  return { t, normal: { x: nx / len, y: ny / len, z: nz / len } };
}

/**
 * CPU mirror of flowSurfaceIntersectLocal. Miss => { t: -1 }.
 * Bounded XZ DDA over center-lattice cells; not a full-grid brute force.
 */
export function mirrorFlowSurfaceIntersectLocal(packet, ro, rd, tMin, tMax, bottomSampler) {
  const miss = { t: -1, normal: { x: 0, y: 1, z: 0 } };
  if (!headerEnabled(packet)) return miss;
  if (![ro?.x, ro?.y, ro?.z, rd?.x, rd?.y, rd?.z, tMin, tMax].every(Number.isFinite)) return miss;
  if (!(tMax >= tMin) || tMin < 0) return miss;
  const b = latticeBounds(packet);
  if (b.cellsX < 1 || b.cellsZ < 1) return miss;
  const clip = clipSlab(ro.x, ro.y, ro.z, rd.x, rd.y, rd.z, b, tMin, tMax);
  if (!clip) return miss;

  let sx = ro.x + rd.x * clip.t0;
  let sz = ro.z + rd.z * clip.t0;
  if (sx < b.minX) sx = b.minX;
  if (sx > b.maxX) sx = b.maxX;
  if (sz < b.minZ) sz = b.minZ;
  if (sz > b.maxZ) sz = b.maxZ;
  let i = Math.floor((sx - b.minX) / b.spacing);
  let j = Math.floor((sz - b.minZ) / b.spacing);
  if (i < 0) i = 0;
  if (j < 0) j = 0;
  if (i > b.cellsX - 1) i = b.cellsX - 1;
  if (j > b.cellsZ - 1) j = b.cellsZ - 1;

  const stepI = rd.x > 0 ? 1 : rd.x < 0 ? -1 : 0;
  const stepJ = rd.z > 0 ? 1 : rd.z < 0 ? -1 : 0;
  const tDeltaI = stepI === 0 ? Infinity : b.spacing / Math.abs(rd.x);
  const tDeltaJ = stepJ === 0 ? Infinity : b.spacing / Math.abs(rd.z);
  const nextPlaneI = stepI > 0 ? b.minX + (i + 1) * b.spacing : b.minX + i * b.spacing;
  const nextPlaneJ = stepJ > 0 ? b.minZ + (j + 1) * b.spacing : b.minZ + j * b.spacing;
  let tNextI = stepI === 0 ? Infinity : (nextPlaneI - ro.x) / rd.x;
  let tNextJ = stepJ === 0 ? Infinity : (nextPlaneJ - ro.z) / rd.z;

  let bestT = null;
  let bestN = null;
  const maxSteps = b.width + b.height + 2;
  for (let step = 0; step < maxSteps; step++) {
    const n00 = readNode(packet, b.width, i, j);
    const n10 = readNode(packet, b.width, i + 1, j);
    const n01 = readNode(packet, b.width, i, j + 1);
    const n11 = readNode(packet, b.width, i + 1, j + 1);
    // Terrain split: 00/01/10 then 10/01/11. Rejected belowground hits do not stop DDA.
    const hit0 = intersectWetTriangle(packet, ro.x, ro.y, ro.z, rd.x, rd.y, rd.z, n00, n01, n10, bottomSampler, tMin, tMax);
    if (hit0 && hit0.t >= tMin && hit0.t <= tMax && (bestT == null || hit0.t < bestT)) {
      bestT = hit0.t;
      bestN = hit0.normal;
    }
    const hit1 = intersectWetTriangle(packet, ro.x, ro.y, ro.z, rd.x, rd.y, rd.z, n10, n01, n11, bottomSampler, tMin, tMax);
    if (hit1 && hit1.t >= tMin && hit1.t <= tMax && (bestT == null || hit1.t < bestT)) {
      bestT = hit1.t;
      bestN = hit1.normal;
    }
    const tCross = tNextI < tNextJ ? tNextI : tNextJ;
    if (bestT != null && bestT <= tCross) break;
    if (!(tCross <= clip.t1)) break;
    if (tNextI < tNextJ) {
      i += stepI;
      tNextI += tDeltaI;
    } else if (tNextJ < tNextI) {
      j += stepJ;
      tNextJ += tDeltaJ;
    } else {
      i += stepI;
      j += stepJ;
      tNextI += tDeltaI;
      tNextJ += tDeltaJ;
    }
    if (i < 0 || i >= b.cellsX || j < 0 || j >= b.cellsZ) break;
  }
  if (bestT == null) return miss;
  return { t: bestT, normal: bestN };
}

/** Independent geometric oracle: tests every lattice triangle (tests only). */
export function oracleFlowSurfaceIntersectLocal(packet, ro, rd, tMin, tMax, bottomSampler) {
  const miss = { t: -1, normal: { x: 0, y: 1, z: 0 } };
  if (!headerEnabled(packet)) return miss;
  const b = latticeBounds(packet);
  let bestT = null;
  let bestN = null;
  for (let j = 0; j < b.cellsZ; j++) {
    for (let i = 0; i < b.cellsX; i++) {
      const n00 = readNode(packet, b.width, i, j);
      const n10 = readNode(packet, b.width, i + 1, j);
      const n01 = readNode(packet, b.width, i, j + 1);
      const n11 = readNode(packet, b.width, i + 1, j + 1);
      for (const tri of [[n00, n01, n10], [n10, n01, n11]]) {
        const hit = intersectWetTriangle(
          packet, ro.x, ro.y, ro.z, rd.x, rd.y, rd.z, tri[0], tri[1], tri[2], bottomSampler, tMin, tMax,
        );
        if (hit && hit.t >= tMin && hit.t <= tMax && (bestT == null || hit.t < bestT)) {
          bestT = hit.t;
          bestN = hit.normal;
        }
      }
    }
  }
  if (bestT == null) return miss;
  return { t: bestT, normal: bestN };
}
