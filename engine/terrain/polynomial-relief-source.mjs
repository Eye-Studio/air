import { restoreMeshReliefSource } from './relief-mesh-source.mjs';
import { preparePolynomialReliefParent } from './polynomial-relief-parent.mjs';
import { createBilinearHeightPatch, composeSmoothstepHeightPatch, boundHeightPatchInterpolation } from './blended-height-error.mjs';
import { reliefSourceNumericError } from './relief-source-numeric-error.mjs';
import { boundBernsteinPatch,addBernsteinPatches,scaleBernsteinPatch } from './bernstein-patch.mjs';

const finite = n => typeof n === 'number' && Number.isFinite(n);
const preparedSources = new WeakSet();
export const isPolynomialReliefSource = source => preparedSources.has(source);
function data(object, name) {
  const d = object && Object.getOwnPropertyDescriptor(object, name);
  if (!d || !Object.hasOwn(d, 'value')) throw TypeError('Polynomial source own data: ' + name);
  return d.value;
}
function rectangle(input) {
  const r = Object.fromEntries(['west', 'east', 'south', 'north'].map(k => [k, data(input, k)]));
  if (!Object.values(r).every(finite) || !(r.east > r.west && r.north > r.south)
    || r.east - r.west > 5 || r.north - r.south > 5 || Math.max(Math.abs(r.west), Math.abs(r.east)) > 540
    || r.south < -85 || r.north > 85) throw RangeError('Polynomial source local nonpolar rectangle');
  return Object.freeze(r);
}
const snap = n => Math.abs(n - Math.round(n)) < 1e-9 ? Math.round(n) : n;
function weight(a, b, last, blend) {
  // The knot check establishes the branch first. A midpoint only identifies
  // that branch; clamping endpoints matches canonical smoothstep saturation
  // when geographic-to-grid roundoff puts a boundary infinitesimally outside.
  const midpoint = (a + b) / 2, clamp = n => Math.max(0, Math.min(1, n));
  if (midpoint >= blend && midpoint <= last - blend) return 1;
  const t = n => clamp((midpoint < blend ? n : last - n) / blend);
  return { start: t(a), end: t(b) };
}

/** Preparation-only automatic fragment provider. Non-rectangular camera moats
 * are rejected, never silently omitted. No per-frame IO, GPU or field authority.
 */
export function preparePolynomialReliefSource({ snapshot, generation, maxFragments = 4096, maxKnots = 8192 } = {}) {
  if (typeof generation !== 'string' || !generation.trim() || generation.length > 1024 || /[\x00-\x1f]/.test(generation)) throw TypeError('Polynomial source generation');
  if (!Number.isInteger(maxFragments) || maxFragments < 1 || maxFragments > 65536
    || !Number.isInteger(maxKnots) || maxKnots < 4 || maxKnots > 8192) throw RangeError('Polynomial source work budgets');
  const root = data(snapshot, 'source'), kind = data(root, 'kind');
  if (!['global', 'fine', 'point'].includes(kind)) throw RangeError('Unsupported composed source; retain canonical field');
  if (kind === 'point' && !['global', 'fine'].includes(data(data(root, 'parent'), 'kind')))
    throw RangeError('Unsupported point parent; retain canonical field');
  const radius = data(snapshot, 'radius'), relief = restoreMeshReliefSource(snapshot, { radius });
  const field = kind === 'point' ? relief.pointField : null;
  const parentSnapshot = field ? { schema: 1, kind: 'air-mesh-relief', radius, source: relief.parentRelief.snapshotMeshSource() } : snapshot;
  const parent = preparePolynomialReliefParent({ snapshot: parentSnapshot, generation, radius, maxKnots });
  const point = field?.snapshotMeshSource();
  const header = relief.gpuPacket(radius);
  const numericPolicy = { radius, minimumHeight: header[4], maximumHeight: header[5], slopeBound: header[6],
    point: field ? { neighborDeltaX: field.maximumNeighborDelta[0], neighborDeltaY: field.maximumNeighborDelta[1], blendCells: field.blendCells } : null };
  const origin = point?.metadata.origin, step = point?.metadata.step;
  const lastX = field ? field.width - 1 : 0, lastY = field ? field.height - 1 : 0;

  function cycles(r) {
    if (!field || r.north < origin[1] + step[1] * lastY || r.south > origin[1]) return [];
    const first = Math.ceil((r.west - origin[0] - step[0] * lastX) / 360), last = Math.floor((r.east - origin[0]) / 360);
    if (last - first > 2) throw RangeError('Polynomial point wrap budget');
    return Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => first + i);
  }
  function getKnots(input) {
    const r = rectangle(input), base = parent.getKnots(r);
    const longitude = new Set(base.longitude), latitude = new Set(base.latitude), repeats = cycles(r);
    const add = (set, value, lo, hi) => {
      if (value > lo && value < hi) set.add(value);
      if (longitude.size + latitude.size > maxKnots) throw RangeError('Polynomial source knot budget');
    };
    if (repeats.length) {
      for (const cycle of repeats) {
        const first = Math.max(0, Math.floor((r.west - origin[0] - cycle * 360) / step[0]) - 1);
        const last = Math.min(lastX, Math.ceil((r.east - origin[0] - cycle * 360) / step[0]) + 1);
        for (let i = first; i <= last; i++) add(longitude, origin[0] + step[0] * i + cycle * 360, r.west, r.east);
        for (const i of [field.blendCells, lastX - field.blendCells]) add(longitude, origin[0] + step[0] * i + cycle * 360, r.west, r.east);
      }
      const first = Math.max(0, Math.floor((r.north - origin[1]) / step[1]) - 1);
      const last = Math.min(lastY, Math.ceil((r.south - origin[1]) / step[1]) + 1);
      for (let i = first; i <= last; i++) add(latitude, origin[1] + step[1] * i, r.south, r.north);
      for (const i of [field.blendCells, lastY - field.blendCells]) add(latitude, origin[1] + step[1] * i, r.south, r.north);
    }
    return Object.freeze({ longitude: Object.freeze([...longitude].sort((a, b) => a - b)), latitude: Object.freeze([...latitude].sort((a, b) => a - b)) });
  }
  function patch(input) {
    const r = rectangle(input), knots = getKnots(r);
    if (knots.longitude.length !== 2 || knots.latitude.length !== 2) throw Error('Polynomial fragment crosses source/blend knots');
    const base = parent.patch(r);
    if (!field) return base;
    const inside = cycles(r).some(cycle => r.west >= origin[0] + cycle * 360
      && r.east <= origin[0] + step[0] * lastX + cycle * 360 && r.south >= origin[1] + step[1] * lastY && r.north <= origin[1]);
    if (!inside) return base;
    const coordinates = [[r.north, r.west], [r.north, r.east], [r.south, r.west], [r.south, r.east]];
    const values = coordinates.map(([lat, lon]) => {
      const sample = field.sample(lat, lon);
      if (!sample || !finite(sample.height)) throw Error('Point fragment source correspondence failed');
      return sample.height;
    });
    // This snap is the canonical point sampler's existing exact-node policy.
    const a = field.coordinate(r.north, r.west).map(snap), b = field.coordinate(r.south, r.east).map(snap);
    return composeSmoothstepHeightPatch({ parent: base, detail: createBilinearHeightPatch(values),
      weightX: weight(a[0], b[0], lastX, field.blendCells), weightY: weight(a[1], b[1], lastY, field.blendCells) });
  }
  function partitionFrame(input) {
    const r = rectangle(input), knots = getKnots(r);
    const count = (knots.longitude.length - 1) * (knots.latitude.length - 1);
    if (count > maxFragments) throw RangeError('Polynomial source fragment budget; retain canonical field');
    return { r, knots, count };
  }
  function queryHeightRange(input) {
    const { r, knots, count } = partitionFrame(input);
    let minimumHeight = Infinity, maximumHeight = -Infinity;
    for (let y = 0; y + 1 < knots.latitude.length; y++) for (let x = 0; x + 1 < knots.longitude.length; x++) {
      const domain = { west: knots.longitude[x], east: knots.longitude[x + 1], south: knots.latitude[y], north: knots.latitude[y + 1] };
      const polynomial = patch(domain), hull = boundBernsteinPatch(polynomial);
      // Range-only consumers do not need a corner interpolant, residual algebra
      // or mesh error proof. Keep a conservative coefficient-operation reserve.
      const scale = Math.max(1, Math.abs(hull.minimum), Math.abs(hull.maximum));
      const arithmeticReserve = Math.max(8192, 256 * polynomial.coefficients.length) * Number.EPSILON * scale;
      const numeric = reliefSourceNumericError({ ...numericPolicy, rectangle: domain }).allowanceMeters;
      minimumHeight = Math.min(minimumHeight, (hull.minimum - arithmeticReserve) - numeric);
      maximumHeight = Math.max(maximumHeight, (hull.maximum + arithmeticReserve) + numeric);
    }
    if (![minimumHeight, maximumHeight].every(finite)) throw RangeError('Source height range overflow');
    return Object.freeze({ generation, rectangle: r, minimumHeight, maximumHeight, fragments: count,
      gpuAdmitted: false, arithmeticCertified: false });
  }
  function partition(input) {
    const { r, knots } = partitionFrame(input);
    const fragments = [];
    for (let y = 0; y + 1 < knots.latitude.length; y++) for (let x = 0; x + 1 < knots.longitude.length; x++) {
      const domain = Object.freeze({ west: knots.longitude[x], east: knots.longitude[x + 1], south: knots.latitude[y], north: knots.latitude[y + 1] });
      const polynomial = patch(domain);
      const ideal = boundHeightPatchInterpolation(polynomial), numeric = reliefSourceNumericError({ ...numericPolicy, rectangle: domain });
      const heightErrorMeters = ideal.heightErrorMeters + numeric.allowanceMeters;
      const minimumHeight = ideal.minimumHeight - numeric.allowanceMeters, maximumHeight = ideal.maximumHeight + numeric.allowanceMeters;
      if (![heightErrorMeters, minimumHeight, maximumHeight].every(Number.isFinite)) throw RangeError('Source fragment bound overflow');
      const interpolation = Object.freeze({ ...ideal, heightErrorMeters, minimumHeight, maximumHeight,
        idealHeightErrorMeters: ideal.heightErrorMeters, sourceNumeric: numeric });
      fragments.push(Object.freeze({ generation, radius, rectangle: domain, patch: polynomial, interpolation }));
    }
    return Object.freeze({ generation, rectangle: r, fragments: Object.freeze(fragments), knots,
      gpuAdmitted: false, arithmeticCertified: false });
  }
  function queryAffineResidual(input,plane) {
    const {r,knots,count}=partitionFrame(input);
    const names=['height','latitude','longitude','slopeLatitude','slopeLongitude'];
    if(!plane||!names.every(k=>finite(data(plane,k))))throw TypeError('Source affine plane');
    const at=(lat,lon)=>plane.height+plane.slopeLatitude*(lat-plane.latitude)+plane.slopeLongitude*(lon-plane.longitude);
    let residualMeters=0;
    for(let y=0;y+1<knots.latitude.length;y++)for(let x=0;x+1<knots.longitude.length;x++){
      const domain={west:knots.longitude[x],east:knots.longitude[x+1],south:knots.latitude[y],north:knots.latitude[y+1]};
      const polynomial=patch(domain),values=[[domain.north,domain.west],[domain.north,domain.east],
        [domain.south,domain.west],[domain.south,domain.east]].map(([lat,lon])=>at(lat,lon));
      const hull=boundBernsteinPatch(addBernsteinPatches(polynomial,scaleBernsteinPatch(createBilinearHeightPatch(values),-1)));
      const scale=Math.max(1,...polynomial.coefficients.map(Math.abs),...values.map(Math.abs));
      const coordinateScale=Math.abs(plane.slopeLatitude)*(Math.abs(plane.latitude)+Math.abs(domain.north)+Math.abs(domain.south))
        +Math.abs(plane.slopeLongitude)*(Math.abs(plane.longitude)+Math.abs(domain.west)+Math.abs(domain.east));
      const reserve=Math.max(8192,256*polynomial.coefficients.length)*Number.EPSILON*(scale+coordinateScale);
      const numeric=reliefSourceNumericError({...numericPolicy,rectangle:domain}).allowanceMeters;
      residualMeters=Math.max(residualMeters,Math.max(Math.abs(hull.minimum),Math.abs(hull.maximum))+hull.arithmeticAllowanceMeters+reserve+numeric);
    }
    if(!finite(residualMeters))throw RangeError('Source affine residual overflow');
    return Object.freeze({generation,rectangle:r,residualMeters,fragments:count,arithmeticCertified:false,gpuAdmitted:false});
  }
  const result = Object.freeze({ generation, radius, pointCount: field ? 1 : 0, getKnots, patch, partition, queryHeightRange,queryAffineResidual,
    numericPolicy: Object.freeze({ ...numericPolicy, point: numericPolicy.point ? Object.freeze({ ...numericPolicy.point }) : null }),
    sampleHeight: relief.sampleHeight, gpuAdmitted: false, arithmeticCertified: false,
    scope: 'Automatic local geographic source fragments only; no inter-fragment joins, GPU/world/normal/ray/physics authority' });
  preparedSources.add(result);
  return result;
}
