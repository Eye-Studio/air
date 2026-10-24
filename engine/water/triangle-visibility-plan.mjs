import {WATER_TRIANGLE_CLUSTER_SIZE} from './triangle-visibility-contract.mjs';

const CLUSTER_SIZE = WATER_TRIANGLE_CLUSTER_SIZE;
const EMPTY = 0x40000000;
const INTERNAL = 0x80000000;
const f32 = Math.fround;

/** Compact topology only; positions and bounds use generated-mesh local meters. */
export function createWaterTriangleVisibilityPlan(triangleCount) {
  if (!Number.isInteger(triangleCount) || triangleCount < 1 || triangleCount > 1048576) {
    throw new RangeError('Water triangle count must be an integer from 1 to 1048576');
  }
  const clusterCount = Math.ceil(triangleCount / CLUSTER_SIZE);
  let leafCapacity = 1;
  while (leafCapacity < clusterCount) leafCapacity *= 4;
  const levels = [];
  let nodeCount = 0;
  let childOffset = 0;
  for (let count = leafCapacity; count >= 1; count /= 4) {
    const offset = nodeCount;
    levels.push(Object.freeze({offset, count, childOffset}));
    nodeCount += count;
    childOffset = offset;
  }
  return Object.freeze({triangleCount, clusterCount, leafCapacity, nodeCount,
    nodeBytes: nodeCount * 32, root: nodeCount - 1, levels: Object.freeze(levels)});
}

function validatePlan(plan) {
  if (!plan || typeof plan !== 'object') throw new TypeError('Water triangle plan required');
  const canonical = createWaterTriangleVisibilityPlan(plan.triangleCount);
  for (const key of ['clusterCount', 'leafCapacity', 'nodeCount', 'nodeBytes', 'root']) {
    if (plan[key] !== canonical[key]) throw new TypeError('Noncanonical water triangle plan');
  }
  if (!Array.isArray(plan.levels) || plan.levels.length !== canonical.levels.length) {
    throw new TypeError('Noncanonical water triangle levels');
  }
  for (let i = 0; i < canonical.levels.length; i++) {
    for (const key of ['offset', 'count', 'childOffset']) {
      if (plan.levels[i]?.[key] !== canonical.levels[i][key]) {
        throw new TypeError('Noncanonical water triangle level');
      }
    }
  }
  return canonical;
}

/** CPU oracle, not GPU validation. Packed node: lo3f, kindu, hi3f, firstu. */
export function refitWaterTriangleVisibility(plan, {vertices, indices} = {}) {
  plan = validatePlan(plan);
  if (!(vertices instanceof Float32Array) || vertices.length === 0 || vertices.length % 8 !== 0) {
    throw new TypeError('Expected nonempty GeneratedVertex Float32Array with stride 8');
  }
  if (!(indices instanceof Uint32Array) || indices.length !== plan.triangleCount * 3) {
    throw new TypeError('Expected exactly triangleCount * 3 Uint32 indices');
  }
  const buffer = new ArrayBuffer(plan.nodeBytes);
  const floats = new Float32Array(buffer);
  const words = new Uint32Array(buffer);
  const vertexCount = vertices.length / 8;
  for (let leaf = 0; leaf < plan.leafCapacity; leaf++) {
    const at = leaf * 8;
    if (leaf >= plan.clusterCount) {
      words[at + 3] = EMPTY;
      continue;
    }
    const first = leaf * CLUSTER_SIZE;
    const count = Math.min(CLUSTER_SIZE, plan.triangleCount - first);
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    let valid = true;
    for (let triangle = first; triangle < first + count && valid; triangle++) {
      const a = indices[triangle * 3] * 8;
      const b = indices[triangle * 3 + 1] * 8;
      const c = indices[triangle * 3 + 2] * 8;
      for (const vertex of [a, b, c]) {
        if (vertex / 8 >= vertexCount || vertices[vertex + 3] !== 1) {
          valid = false;
          break;
        }
        for (let component = 0; component < 8; component++) {
          if (!Number.isFinite(vertices[vertex + component])) valid = false;
        }
        for (let axis = 0; axis < 3; axis++) {
          lo[axis] = Math.min(lo[axis], vertices[vertex + axis]);
          hi[axis] = Math.max(hi[axis], vertices[vertex + axis]);
        }
      }
      // Match the generated-mesh positive projected-area predicate, not an inflated triangle.
      const area = f32(f32(f32(vertices[b + 2] - vertices[a + 2]) *
        f32(vertices[c] - vertices[a])) - f32(f32(vertices[b] - vertices[a]) *
        f32(vertices[c + 2] - vertices[a + 2])));
      if (!(area > 0) || !Number.isFinite(area)) valid = false;
    }
    for (let axis = 0; axis < 3 && valid; axis++) {
      const pad = Math.max(f32(1e-5), f32(Math.max(Math.abs(lo[axis]), Math.abs(hi[axis])) * f32(8 * 2 ** -23)));
      lo[axis] = f32(lo[axis] - pad);
      hi[axis] = f32(hi[axis] + pad);
      if (!Number.isFinite(lo[axis]) || !Number.isFinite(hi[axis])) valid = false;
    }
    if (!valid) continue; // Zero-initialized INVALID, including first and both bounds.
    floats.set(lo, at);
    floats.set(hi, at + 4);
    words[at + 3] = count;
    words[at + 7] = first;
  }
  for (const level of plan.levels.slice(1)) {
    for (let i = 0; i < level.count; i++) {
      const at = (level.offset + i) * 8;
      const first = level.childOffset + i * 4;
      const lo = [Infinity, Infinity, Infinity];
      const hi = [-Infinity, -Infinity, -Infinity];
      let valid = true;
      let occupied = false;
      for (let child = first; child < first + 4; child++) {
        const base = child * 8;
        const kind = words[base + 3];
        if (kind === 0) valid = false;
        if (kind === EMPTY || kind === 0) continue;
        occupied = true;
        for (let axis = 0; axis < 3; axis++) {
          lo[axis] = Math.min(lo[axis], floats[base + axis]);
          hi[axis] = Math.max(hi[axis], floats[base + 4 + axis]);
        }
      }
      if (!valid) continue;
      if (!occupied) {
        words[at + 3] = EMPTY;
        continue;
      }
      floats.set(lo, at);
      floats.set(hi, at + 4);
      words[at + 3] = INTERNAL;
      words[at + 7] = first;
    }
  }
  return buffer;
}
