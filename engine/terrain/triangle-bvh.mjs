const MAX_TRIANGLES = 524288;
const EPS = 2 ** -23;
const FMAX = Math.fround(3.4028234663852886e38);
const word = new Float32Array(1);
const bits = new Uint32Array(word.buffer);

function neighbor(value, upward) {
  const rounded = Math.fround(value);
  if (!Number.isFinite(rounded)) throw RangeError('Terrain BVH bound exceeds f32 range');
  if ((upward && rounded >= value) || (!upward && rounded <= value)) return rounded;
  if (rounded === 0) return upward ? 2 ** -149 : -(2 ** -149);
  word[0] = rounded;
  bits[0] += (rounded > 0) === upward ? 1 : -1;
  if (!Number.isFinite(word[0])) throw RangeError('Terrain BVH outward bound exceeds f32 range');
  return word[0];
}

/** Owned static packet. The frozen descriptor does not freeze its owned typed array.
 * Bounds enclose the tolerance-expanded barycentric polygon, with outward f32
 * storage and an arithmetic allowance. This is NOT a certificate for arbitrary
 * ray-origin cancellation in the canonical f32 leaf predicate: traversal must
 * separately establish its ray-domain/error contract. Zero-area triangles reject.
 * No character predicate, UV, material, refit or world-coordinate convention.
 */
export function createTerrainTriangleBvh(positions, indices) {
  if (!(positions instanceof Float32Array)
      || !(indices instanceof Uint16Array || indices instanceof Uint32Array)) {
    throw TypeError('Terrain BVH requires Float32Array positions and Uint16/32Array indices');
  }
  if (!positions.length || positions.length % 3 || positions.length > MAX_TRIANGLES * 9
      || !indices.length || indices.length % 3 || indices.length / 3 > MAX_TRIANGLES) {
    throw RangeError('Terrain BVH dimensions/budget');
  }
  const p = new Float32Array(positions), ids = new Uint32Array(indices);
  if (!p.every(Number.isFinite)) throw RangeError('Terrain BVH finite positions required');
  const triangleCount = ids.length / 3;
  for (const index of ids) if (index >= p.length / 3) throw RangeError('Terrain BVH index out of range');
  const nodeCount = triangleCount * 2 - 1, triangleOffset = nodeCount * 8;
  if (nodeCount >= 2 ** 24 || triangleOffset >= 2 ** 24) throw RangeError('Terrain BVH index precision');
  const data = new Float32Array(triangleOffset + triangleCount * 16);
  const bounds = new Float32Array(triangleCount * 6);
  const centers = new Float64Array(triangleCount * 3);
  const order = new Uint32Array(triangleCount);

  for (let tri = 0; tri < triangleCount; tri++) {
    const a = ids[tri * 3] * 3, b = ids[tri * 3 + 1] * 3, c = ids[tri * 3 + 2] * 3;
    const e1 = [], e2 = [];
    let scale = 1;
    for (let k = 0; k < 3; k++) {
      const x = p[a + k], y = p[b + k], z = p[c + k];
      data[triangleOffset + tri * 16 + k] = x;
      data[triangleOffset + tri * 16 + 3 + k] = y;
      data[triangleOffset + tri * 16 + 6 + k] = z;
      e1[k] = Math.fround(y - x); e2[k] = Math.fround(z - x);
      if (!Number.isFinite(e1[k]) || !Number.isFinite(e2[k])) throw RangeError('Terrain BVH edge overflow');
      scale = Math.max(scale, Math.abs(x), Math.abs(y), Math.abs(z));
      centers[tri * 3 + k] = x / 3 + y / 3 + z / 3;
    }
    const cross = [e1[1] * e2[2] - e1[2] * e2[1],
      e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    if (!cross.some(v => v !== 0)) throw RangeError('Terrain BVH zero-area triangle');
    // Canonical g = 4*epsilon*coordinateScale/max(1e-12,min(edge lengths)).
    // Lower the denominator / inflate g for conventional f32 length/product
    // rounding. GPU FTZ/relaxed operations are not certified by this CPU model.
    const edge = Math.min(Math.hypot(...e1), Math.hypot(...e2));
    const denominator = Math.max(Math.fround(1e-12), edge * (1 - 16 * EPS));
    const g = neighbor(4 * Math.fround(1.1920929e-7) * scale / denominator * (1 + 16 * EPS), true);
    // Vertices of u>=-g,u<=1+g,v>=-g,u+v<=1+g.
    const polygon = [[-g, -g], [1 + g, -g], [1 + g, 0], [-g, 1 + 2 * g]];
    for (let k = 0; k < 3; k++) {
      const x = p[a + k], d1 = p[b + k] - x, d2 = p[c + k] - x;
      let lo = Infinity, hi = -Infinity;
      for (const [u, v] of polygon) {
        const value = x + u * d1 + v * d2;
        lo = Math.min(lo, value); hi = Math.max(hi, value);
      }
      // Includes edge subtraction and barycentric position reconstruction
      // rounding for this coordinate-domain envelope, not ray intersection error.
      const allowance = 32 * EPS * Math.max(1, Math.abs(x)
        + (1 + g) * (Math.abs(d1) + Math.abs(e1[k]))
        + (1 + 2 * g) * (Math.abs(d2) + Math.abs(e2[k])));
      if (!Number.isFinite(lo - allowance) || !Number.isFinite(hi + allowance)
          || lo - allowance < -FMAX || hi + allowance > FMAX) throw RangeError('Terrain BVH expanded bound overflow');
      bounds[tri * 6 + k] = neighbor(lo - allowance, false);
      bounds[tri * 6 + 3 + k] = neighbor(hi + allowance, true);
    }
    order[tri] = tri;
  }

  const compare = (a, b, axis) => centers[a * 3 + axis] - centers[b * 3 + axis] || a - b;
  function sortSmall(begin, end, axis) {
    for (let i = begin + 1; i < end; i++) {
      const id = order[i]; let j = i;
      while (j > begin && compare(id, order[j - 1], axis) < 0) { order[j] = order[j - 1]; j--; }
      order[j] = id;
    }
  }
  function swap(a, b) { const id = order[a]; order[a] = order[b]; order[b] = id; }
  // Median-of-medians selection: worst-case linear per tree level, rather than
  // repeated full sorting (O(n log^2 n)) or adversarial quadratic quickselect.
  function select(begin, end, nth, axis) {
    while (end - begin > 5) {
      let count = 0;
      for (let i = begin; i < end; i += 5) {
        const stop = Math.min(i + 5, end);
        sortSmall(i, stop, axis);
        swap(begin + count++, i + ((stop - i) >> 1));
      }
      const middle = begin + (count >> 1);
      select(begin, begin + count, middle, axis);
      const pivot = order[middle];
      let lower = begin, current = begin, upper = end;
      while (current < upper) {
        const cmp = compare(order[current], pivot, axis);
        if (cmp < 0) swap(lower++, current++);
        else if (cmp > 0) swap(current, --upper);
        else current++;
      }
      if (nth < lower) end = lower;
      else if (nth >= upper) begin = upper;
      else return;
    }
    sortSmall(begin, end, axis);
  }
  let next = 0;
  function build(begin, end) {
    const node = next++, offset = node * 8;
    data[offset + 7] = -1;
    if (end - begin === 1) {
      const tri = order[begin];
      for (let k = 0; k < 3; k++) {
        data[offset + k] = bounds[tri * 6 + k];
        data[offset + 4 + k] = bounds[tri * 6 + 3 + k];
      }
      data[offset + 7] = tri;
    } else {
      const lower = [Infinity, Infinity, Infinity], upper = [-Infinity, -Infinity, -Infinity];
      for (let i = begin; i < end; i++) for (let k = 0; k < 3; k++) {
        const value = centers[order[i] * 3 + k];
        lower[k] = Math.min(lower[k], value); upper[k] = Math.max(upper[k], value);
      }
      let axis = 0;
      for (let k = 1; k < 3; k++) if (upper[k] - lower[k] > upper[axis] - lower[axis]) axis = k;
      const mid = begin + ((end - begin) >> 1);
      select(begin, end, mid, axis);
      const left = build(begin, mid), right = build(mid, end);
      for (let k = 0; k < 3; k++) {
        data[offset + k] = Math.min(data[left * 8 + k], data[right * 8 + k]);
        data[offset + 4 + k] = Math.max(data[left * 8 + 4 + k], data[right * 8 + 4 + k]);
      }
    }
    data[offset + 3] = next;
    return node;
  }
  build(0, triangleCount);
  return Object.freeze({ data, nodeCount, triangleOffset, triangleCount, bytes: data.byteLength });
}
