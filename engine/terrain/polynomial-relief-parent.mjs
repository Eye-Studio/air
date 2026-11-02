import { restoreMeshReliefSource } from './relief-mesh-source.mjs';
import { decodeGlobalRelief } from './global-relief.mjs';
import { createBilinearHeightPatch, composeSmoothstepHeightPatch } from './blended-height-error.mjs';

const LIMIT = 8192;
function rectangle(rect) {
  const values = ['west', 'east', 'south', 'north'].map(key => {
    const d = rect && Object.getOwnPropertyDescriptor(rect, key);
    if (!d || !Object.hasOwn(d, 'value') || typeof d.value !== 'number' || !Number.isFinite(d.value))
      throw TypeError('Polynomial parent rectangle finite data coordinates');
    return d.value;
  });
  const [west, east, south, north] = values;
  if (!(west < east && east - west <= 5 && Math.abs(west) <= 540 && Math.abs(east) <= 540
    && -85 <= south && south < north && north <= 85)) throw RangeError('Polynomial parent rectangle bounds');
  return { west, east, south, north };
}

/** Owned global or single fine-over-global parent. maxKnots bounds the combined
 * axis entries per query (including endpoints), with a hard ceiling of 8192.
 * Coefficients model exact arithmetic, not certified floating-point/GPU error.
 */
export function preparePolynomialReliefParent({ snapshot, generation, radius, maxKnots = LIMIT } = {}) {
  if (typeof generation !== 'string' || generation.length === 0 || generation.length > 1024
    || /[\u0000-\u001f\u007f-\u009f]/.test(generation)) throw RangeError('Polynomial parent generation');
  if (!Number.isSafeInteger(maxKnots) || maxKnots < 4 || maxKnots > LIMIT) throw RangeError('Polynomial parent maxKnots');
  const source = restoreMeshReliefSource(snapshot, { radius });
  radius = snapshot.radius;
  // Canonical composition may normalize an interests root into its overview.
  // Admission is about the validated input tree, not that normalized result.
  const input = Object.getOwnPropertyDescriptor(snapshot, 'source').value;
  const kind = Object.getOwnPropertyDescriptor(input, 'kind').value;
  const inputBase = kind === 'fine' ? Object.getOwnPropertyDescriptor(input, 'base').value : null;
  if (kind !== 'global' && !(kind === 'fine' && Object.getOwnPropertyDescriptor(inputBase, 'kind').value === 'global'))
    throw TypeError('Unsupported polynomial parent: only global or single fine over global; no interests, point, camera or nesting');
  const tree = source.snapshotMeshSource();
  if (tree.kind !== 'global' && !(tree.kind === 'fine' && tree.base.kind === 'global'))
    throw TypeError('Unsupported polynomial parent: only global or single fine over global; no interests, point, camera or nesting');
  const fine = tree.kind === 'fine';
  const base = fine ? decodeGlobalRelief(tree.base.bytes) : source;
  const packet = fine ? source.gpuPacket(radius) : null;
  const offset = fine ? packet[9] : 0, size = fine ? packet[10] : 0;
  if (fine && (size !== 602 || !Number.isInteger(offset) || packet.length !== offset + size * size))
    throw RangeError('Polynomial parent fine packet layout');
  const origin = fine ? -180 + tree.x * 5 : 0, top = fine ? 90 - tree.y * 5 : 0;

  function getKnots(input) {
    const r = rectangle(input), longitude = new Set([r.west, r.east]), latitude = new Set([r.south, r.north]);
    function add(set, value, lo, hi) {
      if (value >= lo && value <= hi) {
        set.add(value);
        if (longitude.size + latitude.size > maxKnots) throw RangeError('Polynomial parent knot budget');
      }
    }
    const dx = 360 / base.width, dy = 180 / base.height;
    // Index only the requested interval, never a Cartesian grid of samples.
    for (let i = Math.floor((r.west + 180) / dx - .5); i <= Math.ceil((r.east + 180) / dx - .5); i++)
      add(longitude, -180 + (i + .5) * dx, r.west, r.east);
    for (let i = Math.max(0, Math.floor((90 - r.north) / dy - .5));
      i <= Math.min(base.height - 1, Math.ceil((90 - r.south) / dy - .5)); i++)
      add(latitude, 90 - (i + .5) * dy, r.south, r.north);
    if (fine) {
      for (let turn = -2; turn <= 2; turn++) {
        const west = origin + 360 * turn;
        for (const edge of [0, .5, 9.5, 10]) add(longitude, west + edge, r.west, r.east);
        const first = Math.max(0, Math.floor((r.west - west) * 60 + .5) - 1);
        const last = Math.min(size - 1, Math.ceil((r.east - west) * 60 + .5) + 1);
        for (let i = first; i <= last; i++) add(longitude, west + (i - .5) / 60, r.west, r.east);
      }
      for (const edge of [0, .5, 9.5, 10]) add(latitude, top - edge, r.south, r.north);
      const first = Math.max(0, Math.floor((top - r.north) * 60 + .5) - 1);
      const last = Math.min(size - 1, Math.ceil((top - r.south) * 60 + .5) + 1);
      for (let i = first; i <= last; i++) add(latitude, top - (i - .5) / 60, r.south, r.north);
    }
    return Object.freeze({ longitude: Object.freeze([...longitude].sort((a, b) => a - b)),
      latitude: Object.freeze([...latitude].sort((a, b) => a - b)) });
  }
  function patch(input) {
    const r = rectangle(input), knots = getKnots(r);
    if (knots.longitude.length !== 2 || knots.latitude.length !== 2)
      throw RangeError('Polynomial parent patch crosses internal knot');
    // Bernstein v=0 is north, v=1 is south: NW, NE, SW, SE.
    const corners = [[r.north, r.west], [r.north, r.east], [r.south, r.west], [r.south, r.east]];
    const parent = createBilinearHeightPatch(corners.map(([lat, lon]) => base.sampleHeight(lat, lon)));
    if (!fine) return parent;
    const west = origin + 360 * Math.floor(((r.west + r.east) / 2 - origin) / 360);
    const east = (r.west + r.east) / 2 - west, south = top - (r.south + r.north) / 2;
    if (east <= 0 || east >= 10 || south <= 0 || south >= 10) return parent;
    // Clamp/min switches at 0,.5,9.5,10. The entire central region is
    // explicitly constant, so the min switch at 5 introduces no extra knot.
    function weight(a, b, midpoint) {
      if (midpoint >= .5 && midpoint <= 9.5) return 1;
      const t = value => Math.max(0, Math.min(1, (midpoint < .5 ? value : 10 - value) / .5));
      return { start: t(a), end: t(b) };
    }
    function detail(lat, lon) {
      const gx = (lon - west) * 60 + .5, gy = (top - lat) * 60 + .5;
      const ix = Math.floor(gx), iy = Math.floor(gy), fx = gx - ix, fy = gy - iy;
      const row = y => packet[offset + y * size + ix] * (1 - fx) + packet[offset + y * size + ix + 1] * fx;
      return row(iy) * (1 - fy) + row(iy + 1) * fy;
    }
    return composeSmoothstepHeightPatch({ parent,
      detail: createBilinearHeightPatch(corners.map(([lat, lon]) => detail(lat, lon))),
      weightX: weight(r.west - west, r.east - west, east),
      weightY: weight(top - r.north, top - r.south, south) });
  }
  return Object.freeze({ generation, radius, getKnots, patch, sampleHeight: source.sampleHeight });
}
