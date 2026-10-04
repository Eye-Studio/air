/** CPU reference for packed sparse geometric publication version 3.
 *
 * intersectSparseLiquidRay(publicationUint32, options) traces one ray against
 * the published trilinear scalar in local meters. It does not decode GPU
 * pipelines, mutate publication, or replace dense liquid rendering.
 *
 * publication: Uint32Array with 32 header words, tileCapacity*4 tile words
 * (signed xyz + node offset), then nodeCapacity*4 node words (phi,0,0,0).
 * Lattice positions are f32(pitch * f32(tile*tileCells + local)), never a
 * separately rounded brick origin plus offset.
 *
 * options:
 *   status: Uint32Array(4) [sticky, completedNodes, tiles, visitedReferences]
 *   origin, direction: length-3 finite local-meter vectors (direction nonzero)
 *   tMin, tMax: finite ray interval, tMin >= 0, tMax > tMin (defaults 0, 1e30)
 *   isoLevel: canonical f32 iso, default 0
 *   maxEvaluations: traversal/root budget (admission and sorting have ABI bounds)
 *
 * Returns { valid, exhausted, hit, t, position, normal, entering }.
 * Failed/incomplete/malformed input throws. A miss is returned only after every
 * overlapping cell on [tMin,tMax] is solved. Bounded exhaustion never claims a
 * miss or an unproved nearest hit. Field is not an SDF; roots of the cubic
 * phi(origin+t*direction)-iso are isolated from derivative critical points and
 * bracketed bisection, including tangencies. No sphere tracing or fixed steps.
 */
import { decodeSparsePublication, sparseLatticeCoord as latticeCoord } from './sparse-publication.mjs';

function rayAabb(ro, rd, bmin, bmax, tMin, tMax) {
  let lo = tMin, hi = tMax;
  for (let k = 0; k < 3; k++) {
    const o = ro[k], d = rd[k], a = bmin[k], b = bmax[k];
    if (d === 0) {
      if (o < a || o > b) return null;
      continue;
    }
    const ta = (a - o) / d, tb = (b - o) / d;
    lo = Math.max(lo, Math.min(ta, tb));
    hi = Math.min(hi, Math.max(ta, tb));
    if (hi < lo) return null;
  }
  return [lo, hi];
}

function threeLinear(p0, p1, q0, q1, r0, r1) {
  return [
    p0 * q0 * r0,
    p0 * q0 * r1 + p0 * q1 * r0 + p1 * q0 * r0,
    p0 * q1 * r1 + p1 * q0 * r1 + p1 * q1 * r0,
    p1 * q1 * r1,
  ];
}

function quadraticRoots(a, b, c) {
  if (a === 0) {
    if (b === 0) return [];
    const root = -c / b;
    return Number.isFinite(root) ? [root] : [];
  }
  const disc = b * b - 4 * a * c;
  if (!(disc >= 0) || !Number.isFinite(disc)) return [];
  const s = Math.sqrt(disc);
  const q = -0.5 * (b + (b >= 0 ? s : -s));
  const roots = [];
  if (q !== 0) {
    const r0 = q / a, r1 = c / q;
    if (Number.isFinite(r0)) roots.push(r0);
    if (Number.isFinite(r1)) roots.push(r1);
  } else {
    const r0 = -b / (2 * a);
    if (Number.isFinite(r0)) roots.push(r0);
  }
  return roots;
}

function evalPoly(c, t) {
  return c[0] + t * (c[1] + t * (c[2] + t * c[3]));
}

// CPU oracle only: exact dyadic arithmetic verifies contacts that a rounded
// cubic can falsely classify as zero after cancelling a tiny positive term.
const bitsBuffer = new ArrayBuffer(8);
const bitsView = new DataView(bitsBuffer);
function dyadic(value) {
  bitsView.setFloat64(0, value, false);
  const bits = bitsView.getBigUint64(0, false);
  const exponent = Number((bits >> 52n) & 2047n);
  const fraction = bits & ((1n << 52n) - 1n);
  const mantissa = exponent ? fraction | (1n << 52n) : fraction;
  return [(bits >> 63n) ? -mantissa : mantissa, exponent ? exponent - 1075 : -1074];
}
function addExact(a, b) {
  const e = Math.min(a[1], b[1]);
  return [(a[0] << BigInt(a[1] - e)) + (b[0] << BigInt(b[1] - e)), e];
}
const negateExact = a => [-a[0], a[1]];
const multiplyExact = (a, b) => [a[0] * b[0], a[1] + b[1]];
function exactCellSign(ro, rd, t, cell, iso) {
  const time = dyadic(t);
  const widths = cell.hi.map((v,k)=>addExact(dyadic(v),negateExact(dyadic(cell.lo[k]))));
  const offsets = ro.map((v,k)=>addExact(addExact(dyadic(v),multiplyExact(dyadic(rd[k]),time)),negateExact(dyadic(cell.lo[k]))));
  let sum = [0n, 0];
  for (let i=0;i<8;i++) {
    let term = addExact(dyadic(cell.dens[i]),negateExact(dyadic(iso)));
    for (let k=0;k<3;k++) term=multiplyExact(term,(i & (1<<k)) ? offsets[k] : addExact(widths[k],negateExact(offsets[k])));
    sum=addExact(sum,term);
  }
  return sum[0] === 0n ? 0 : sum[0] > 0n ? 1 : -1;
}
function exactPointContact(ro, rd, t, cell, clippedEndpoint=false) {
  let entering=false, exiting=false;
  const inside=ro.every((v,k)=>{
    const point=addExact(dyadic(v),multiplyExact(dyadic(rd[k]),dyadic(t)));
    const lower=addExact(point,negateExact(dyadic(cell.lo[k])))[0];
    const upper=addExact(dyadic(cell.hi[k]),negateExact(point))[0];
    if(rd[k]!==0) {
      entering ||= (rd[k]>0 ? lower : upper)===0n;
      exiting ||= (rd[k]>0 ? upper : lower)===0n;
    }
    return lower>=0n && upper>=0n;
  });
  return inside && exiting && (entering || clippedEndpoint);
}

function uniqueSorted(values) {
  return [...new Set(values)].sort((a, b) => a - b);
}

function miss() {
  return { valid: true, exhausted: false, hit: false, t: -1, position: [0, 0, 0], normal: [0, 0, 0], entering: false };
}

function exhausted() {
  return { valid: false, exhausted: true, hit: false, t: -1, position: [0, 0, 0], normal: [0, 0, 0], entering: false };
}

function unresolved() {
  return { valid: false, exhausted: false, hit: false, t: -1, position: [0, 0, 0], normal: [0, 0, 0], entering: false };
}

function cellCubic(ro, rd, lo, hi, dens, iso, segment) {
  const w = lo.map((v, k) => hi[k] - v);
  if (!(w[0] > 0 && w[1] > 0 && w[2] > 0)) return null;
  // Solve in the clipped cell segment's unit interval, not global ray time.
  const start = ro.map((v, k) => (v + rd[k] * segment[0] - lo[k]) / w[k]);
  const delta = rd.map((v, k) => v * (segment[1] - segment[0]) / w[k]);
  const [au, av, aw] = start, [bu, bv, bw] = delta;
  const c = [0, 0, 0, 0];
  for (let z = 0; z < 2; z++) for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) {
    const p0 = x ? au : 1 - au, p1 = x ? bu : -bu;
    const q0 = y ? av : 1 - av, q1 = y ? bv : -bv;
    const r0 = z ? aw : 1 - aw, r1 = z ? bw : -bw;
    const term = threeLinear(p0, p1, q0, q1, r0, r1);
    const s = dens[z * 4 + y * 2 + x] - iso;
    for (let i = 0; i < 4; i++) c[i] += s * term[i];
  }
  return c;
}

function cellGradient(p, lo, hi, dens) {
  const w = lo.map((v, k) => hi[k] - v);
  if (!(w[0] > 0 && w[1] > 0 && w[2] > 0)) return [0, 0, 0];
  const u = Math.min(1, Math.max(0, (p[0] - lo[0]) / w[0]));
  const v = Math.min(1, Math.max(0, (p[1] - lo[1]) / w[1]));
  const ww = Math.min(1, Math.max(0, (p[2] - lo[2]) / w[2]));
  const g = [0, 0, 0];
  for (let z = 0; z < 2; z++) for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) {
    const density = dens[z * 4 + y * 2 + x];
    const wxu = x ? u : 1 - u, wyv = y ? v : 1 - v, wzw = z ? ww : 1 - ww;
    g[0] += density * (x ? 1 : -1) / w[0] * wyv * wzw;
    g[1] += density * (y ? 1 : -1) / w[1] * wxu * wzw;
    g[2] += density * (z ? 1 : -1) / w[2] * wxu * wyv;
  }
  return g;
}

function isolateCubicRoots(c, tLo, tHi, budget, exactSign) {
  const roots = [];
  if (!(tHi >= tLo) || budget.count >= budget.max) return { roots, done: false };
  const scale = Math.max(...c.map(Math.abs));
  if (!Number.isFinite(scale)) return { roots, done: true, uncertain: true };
  if (scale === 0) return exactSign(tLo) === 0
    ? { roots: [tLo], done: true } : { roots, done: true, uncertain: true };
  const powerScale = 2 ** Math.floor(Math.log2(scale));
  c = c.map(v => v / powerScale);
  const eps = 64 * Number.EPSILON;
  const points = uniqueSorted([
    tLo, tHi,
    ...quadraticRoots(3 * c[3], 2 * c[2], c[1]).filter(t => t > tLo && t < tHi),
  ]);
  const consider = t => {
    if (t >= tLo - 32 * Number.EPSILON && t <= tHi + 32 * Number.EPSILON) {
      roots.push(Math.min(tHi, Math.max(tLo, t)));
    }
  };
  for (const t of points) {
    budget.count++;
    if (budget.count > budget.max) return { roots, done: false };
    const ft = evalPoly(c, t);
    if (ft === 0) {
      if (exactSign(t) !== 0) return { roots, done: true, uncertain: true };
      consider(t);
    }
    else if (Math.abs(ft) <= eps) return { roots, done: true, uncertain: true };
  }
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i], b = points[i + 1];
    if (!(b > a)) continue;
    budget.count++;
    if (budget.count > budget.max) return { roots, done: false };
    let fa = evalPoly(c, a), fb = evalPoly(c, b);
    if (fa === 0) consider(a);
    if (fb === 0) consider(b);
    if (!(fa * fb < 0)) continue;
    let lo = a, hi = b, flo = exactSign(a);
    if (flo * exactSign(b) >= 0) return { roots, done: true, uncertain: true };
    for (let n = 0; n < 64; n++) {
      budget.count++;
      if (budget.count > budget.max) return { roots, done: false };
      const mid = 0.5 * (lo + hi);
      if (mid === lo || mid === hi) break;
      // A certified sign-changing bracket does not require its real root to
      // be representable. Exact original-ray signs retain that bracket even
      // when rounded cubic evaluation spuriously cancels to zero.
      const fm = exactSign(mid);
      if (fm === 0) {
        lo = hi = mid; break;
      }
      if (flo * fm <= 0) hi = mid;
      else { lo = mid; flo = fm; }
    }
    consider(0.5 * (lo + hi));
  }
  return { roots: uniqueSorted(roots), done: true };
}

export function intersectSparseLiquidRay(publicationUint32, {
  status,
  origin,
  direction,
  tMin = 0,
  tMax = 1e30,
  isoLevel,
  maxEvaluations = 300_000,
} = {}) {
  if (![origin, direction].every(v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite))
    || !direction.some(v => v !== 0)
    || !Number.isFinite(tMin) || !Number.isFinite(tMax) || !(tMin >= 0) || !(tMax > tMin)) {
    throw new RangeError('invalid sparse liquid ray');
  }
  if (!Number.isSafeInteger(maxEvaluations) || maxEvaluations < 1) {
    throw new RangeError('sparse liquid ray reference budget');
  }
  const pub = decodeSparsePublication(publicationUint32, status, isoLevel);
  const { floats, tiles, pitch, tileCells, tileCount, nodeBase, nodesPerTile, iso } = pub;
  if (tileCount === 0) return miss();
  const budget = { count: 0, max: maxEvaluations };
  const n = tileCells + 1;
  const cells = [];
  for (let t = 0; t < tileCount; t++) {
    budget.count++;
    if (budget.count > budget.max) return exhausted();
    const tb = 32 + t * 4;
    const tx = tiles[tb], ty = tiles[tb + 1], tz = tiles[tb + 2];
    const xs = Array.from({ length: n }, (_, i) => latticeCoord(pitch, tx, tileCells, i));
    const ys = Array.from({ length: n }, (_, i) => latticeCoord(pitch, ty, tileCells, i));
    const zs = Array.from({ length: n }, (_, i) => latticeCoord(pitch, tz, tileCells, i));
    const tileHit = rayAabb(origin, direction, [xs[0], ys[0], zs[0]], [xs[tileCells], ys[tileCells], zs[tileCells]], tMin, tMax);
    if (!tileHit) continue;
    const offset = t * nodesPerTile;
    const phi = (lx, ly, lz) => floats[nodeBase + (offset + (lz * n + ly) * n + lx) * 4];
    for (let z = 0; z < tileCells; z++) for (let y = 0; y < tileCells; y++) for (let x = 0; x < tileCells; x++) {
      budget.count++;
      if (budget.count > budget.max) return exhausted();
      const lo = [xs[x], ys[y], zs[z]], hi = [xs[x + 1], ys[y + 1], zs[z + 1]];
      const segment = rayAabb(origin, direction, lo, hi, 0, tMax);
      if (!segment || segment[1] < tMin) continue;
      const dens = Array.from({ length: 8 }, (_, i) => phi(x + (i & 1), y + ((i >> 1) & 1), z + ((i >> 2) & 1)));
      cells.push({ segment, lo, hi, dens, tEnter: Math.max(tMin, segment[0]) });
    }
  }
  cells.sort((a, b) => a.tEnter - b.tEnter);
  let best = null;
  for (const cell of cells) {
    if (best && cell.tEnter > best.t) break;
    budget.count++;
    if (budget.count > budget.max) return exhausted();
    // Trilinear interpolation is a convex combination inside the cell.
    if (cell.dens.every(v => v > iso) || cell.dens.every(v => v < iso)) continue;
    if (cell.segment[1] === cell.segment[0]) {
      if (!exactPointContact(origin,direction,cell.segment[0],cell,
        cell.segment[0] === 0)) return unresolved();
      if (exactCellSign(origin,direction,cell.segment[0],cell,iso) !== 0) continue;
    }
    const cubic = cellCubic(origin, direction, cell.lo, cell.hi, cell.dens, iso, cell.segment);
    if (!cubic) return unresolved();
    const duration = cell.segment[1] - cell.segment[0];
    const localMin = duration > 0 ? (cell.tEnter - cell.segment[0]) / duration : 0;
    const exactSign = u => exactCellSign(origin, direction,
      cell.segment[0] + u * duration, cell, iso);
    const isolated = isolateCubicRoots(cubic, localMin, 1, budget, exactSign);
    if (!isolated.done) return exhausted();
    if (isolated.uncertain) return unresolved();
    for (const u of isolated.roots) {
      const t = cell.segment[0] + u * (cell.segment[1] - cell.segment[0]);
      if (best && t >= best.t) continue;
      const position = origin.map((v, k) => v + direction[k] * t);
      const gradient = cellGradient(position, cell.lo, cell.hi, cell.dens);
      const length = Math.hypot(...gradient);
      if (!(length > 0) || !Number.isFinite(length)) return unresolved();
      const normal = gradient.map(v => -v / length);
      const entering = normal.reduce((s, v, k) => s + v * direction[k], 0) < 0;
      best = { valid: true, exhausted: false, hit: true, t, position, normal, entering };
    }
  }
  return best ?? miss();
}
