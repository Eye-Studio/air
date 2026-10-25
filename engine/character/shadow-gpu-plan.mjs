/**
 * Bounded shared GPU refit topology plan for character shadow BVH packets.
 * Owns immutable topology and pure dispatch admission, not pose state or GPU resources.
 *
 * Packet ABI matches engine/character/shadow-bvh.mjs:
 *   node = lo.xyz, escape, hi.xyz, triangle (-1 internal)
 * Binary DFS: left = node+1, right = left.escape, parent.escape = right.escape.
 * Leaves: escape = node+1; triangle uniquely covers 0..triCount-1.
 */

import { MAX_CHARACTER_SHADOW_TRIS, getCharacterShadowTopologySnapshot } from './shadow-bvh.mjs';
import { validateCharacterShadowGpuFiniteTransform } from './shadow-gpu-input.mjs';

const ownedPlans = new WeakSet();

function requireInteger(value, label) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new RangeError(`${label} must be an integer`);
  }
  return value;
}

function readNodeInt(data, node, slot, label) {
  const v = data[node * 8 + slot];
  if (!Number.isFinite(v) || !Number.isInteger(v)) {
    throw new RangeError(`${label} at node ${node} is not an integer topology field`);
  }
  return v;
}

/**
 * @param {{ nodeCount: number, triangleOffset: number, triCount: number, data: Float32Array }} packet
 * @param {Uint16Array|Uint32Array} indices
 * @param {number} vertexCount
 * @returns {{
 *   nodeCount: number,
 *   triCount: number,
 *   vertexCount: number,
 *   triangleOffset: number,
 *   metadata: Uint32Array,
 *   levels: { offset: number, count: number }[],
 * }}
 */
export function createCharacterShadowGpuPlan(packet, indices, vertexCount) {
  if (packet == null || typeof packet !== 'object') {
    throw new TypeError('packet must be an object');
  }
  if (!(packet.data instanceof Float32Array)) {
    throw new TypeError('packet.data must be Float32Array');
  }
  if (!(indices instanceof Uint16Array) && !(indices instanceof Uint32Array)) {
    throw new TypeError('indices must be Uint16Array or Uint32Array');
  }

  const nodeCount = requireInteger(packet.nodeCount, 'nodeCount');
  const triCount = requireInteger(packet.triCount, 'triCount');
  const triangleOffset = requireInteger(packet.triangleOffset, 'triangleOffset');
  const verts = requireInteger(vertexCount, 'vertexCount');

  if (triCount <= 0) throw new RangeError('triCount must be positive');
  if (triCount > MAX_CHARACTER_SHADOW_TRIS) {
    throw new RangeError(`triangle count ${triCount} exceeds max ${MAX_CHARACTER_SHADOW_TRIS}`);
  }
  if (verts <= 0) throw new RangeError('vertexCount must be positive');
  if (verts > Math.floor(0xffffffff / 5)) throw new RangeError('pose addressing exceeds u32');
  if (nodeCount !== triCount * 2 - 1) {
    throw new RangeError(`nodeCount ${nodeCount} does not match 2*triCount-1 for triCount ${triCount}`);
  }
  if (triangleOffset !== nodeCount * 8) {
    throw new RangeError('triangleOffset must equal nodeCount*8');
  }

  const expectedLen = triangleOffset + triCount * 16;
  if (packet.data.length !== expectedLen) {
    throw new RangeError(
      `packet.data length ${packet.data.length} does not match bounded shape ${expectedLen}`,
    );
  }

  if (indices.length !== triCount * 3) {
    throw new RangeError('indices length must equal triCount*3');
  }

  // Snapshot indices so later caller mutation cannot corrupt the plan.
  const indexSnapshot = new Uint32Array(indices.length);
  for (let i = 0; i < indices.length; i++) {
    const idx = indices[i];
    if (!Number.isInteger(idx) || idx < 0 || idx >= verts) {
      throw new RangeError(`index ${idx} out of range for ${verts} vertices`);
    }
    indexSnapshot[i] = idx;
  }

  const data = packet.data;
  const triToLeaf = new Int32Array(triCount).fill(-1);
  const depthOf = new Int32Array(nodeCount).fill(-1);
  const isLeaf = new Uint8Array(nodeCount);
  let visited = 0;

  const pending = [{ node: 0, end: nodeCount, depth: 0 }];
  while (pending.length) {
    const { node, end, depth } = pending.pop();
    if (depth > 32) throw new RangeError('GPU refit depth exceeds 32');
    if (node < 0 || node >= nodeCount || depthOf[node] >= 0) {
      throw new RangeError('node outside packet or duplicate visit');
    }
    depthOf[node] = depth;
    visited++;
    const escape = readNodeInt(data, node, 3, 'escape');
    const triangle = readNodeInt(data, node, 7, 'triangle');
    if (escape !== end) throw new RangeError('node escape does not partition parent interval');
    if (triangle >= 0) {
      if (escape !== node + 1) throw new RangeError('leaf escape must be node+1');
      if (triangle >= triCount || triToLeaf[triangle] >= 0) {
        throw new RangeError('out of range or duplicate leaf triangle');
      }
      triToLeaf[triangle] = node;
      isLeaf[node] = 1;
    } else {
      if (triangle !== -1 || node + 1 >= end) {
        throw new RangeError('invalid internal node or missing left child');
      }
      const left = node + 1;
      const right = readNodeInt(data, left, 3, 'escape');
      if (right <= left || right >= end) throw new RangeError('invalid right child interval');
      pending.push({ node: right, end, depth: depth + 1 });
      pending.push({ node: left, end: right, depth: depth + 1 });
    }
  }
  if (visited !== nodeCount) {
    throw new RangeError('DFS did not cover every node exactly once');
  }

  for (let t = 0; t < triCount; t++) {
    if (triToLeaf[t] < 0) {
      throw new RangeError(`triangle ${t} has no leaf (incomplete partition)`);
    }
  }

  const owned = getCharacterShadowTopologySnapshot(packet);
  if (!owned || owned.vertexCount !== verts) throw new RangeError('GPU plan requires owned mesh vertex count');
  for (let i = 0; i < indices.length; i++) {
    if (indices[i] !== owned.indices[i]) throw new RangeError('indices differ from owned mesh');
  }
  for (let i = 0; i < nodeCount; i++) {
    if (data[i * 8 + 3] !== owned.nodes[i * 8 + 3] || data[i * 8 + 7] !== owned.nodes[i * 8 + 7]) {
      throw new RangeError('packet topology differs from owned mesh');
    }
  }

  // Group internal nodes by depth; emit deepest level first for bottom-up refit.
  let maxDepth = 0;
  for (let i = 0; i < nodeCount; i++) {
    if (depthOf[i] > maxDepth) maxDepth = depthOf[i];
  }
  /** @type {number[][]} */
  const byDepth = Array.from({ length: maxDepth + 1 }, () => []);
  for (let i = 0; i < nodeCount; i++) {
    if (!isLeaf[i]) byDepth[depthOf[i]].push(i);
  }

  let internalCount = 0;
  for (let d = 0; d <= maxDepth; d++) internalCount += byDepth[d].length;
  if (internalCount !== nodeCount - triCount) {
    throw new RangeError('internal node count mismatch');
  }

  const metaLen = triCount * 3 + triCount + internalCount;
  const metadata = new Uint32Array(metaLen);
  metadata.set(indexSnapshot, 0);
  for (let t = 0; t < triCount; t++) {
    metadata[triCount * 3 + t] = triToLeaf[t];
  }

  /** @type {{ offset: number, count: number }[]} */
  const levels = [];
  let cursor = triCount * 4;
  // Snapshot which pass first published each internal node (for dependency checks).
  const passOf = new Int32Array(nodeCount).fill(-1);
  let pass = 0;
  for (let d = maxDepth; d >= 0; d--) {
    const nodes = byDepth[d];
    if (nodes.length === 0) continue;
    const offset = cursor;
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      const left = node + 1;
      const right = readNodeInt(data, left, 3, 'escape');
      // Every child must be a leaf or already reduced in a deeper (earlier) pass.
      if (!isLeaf[left] && passOf[left] < 0) {
        throw new RangeError(`left child ${left} of ${node} is not yet reduced`);
      }
      if (!isLeaf[right] && passOf[right] < 0) {
        throw new RangeError(`right child ${right} of ${node} is not yet reduced`);
      }
      if (!isLeaf[left] && passOf[left] >= pass) {
        throw new RangeError(`left child ${left} depends on same or later pass`);
      }
      if (!isLeaf[right] && passOf[right] >= pass) {
        throw new RangeError(`right child ${right} depends on same or later pass`);
      }
      metadata[cursor++] = node;
      passOf[node] = pass;
    }
    levels.push(Object.freeze({ offset, count: nodes.length }));
    pass++;
  }

  const plan = Object.freeze({
    nodeCount,
    triCount,
    vertexCount: verts,
    triangleOffset,
    get metadata() { return new Uint32Array(metadata); },
    get topology() { return new Float32Array(owned.nodes); },
    levels: Object.freeze(levels),
  });
  ownedPlans.add(plan);
  return plan;
}

function validateDispatchShape(plan, { pose, model, outputBaseFloats, outputFloatCapacity }) {
  if (!ownedPlans.has(plan)) throw new TypeError('owned GPU plan required');
  const length = plan.triangleOffset + plan.triCount * 16;
  if (!Number.isSafeInteger(outputBaseFloats) || outputBaseFloats < 0
      || !Number.isSafeInteger(outputFloatCapacity) || outputFloatCapacity < 0
      || outputBaseFloats + length > 0x100000000
      || outputBaseFloats + length > outputFloatCapacity) {
    throw new RangeError('output addressing exceeds u32 or buffer capacity');
  }
  if (!(pose instanceof Float32Array) || pose.length !== plan.vertexCount * 5) {
    throw new RangeError('packed xyz/uv pose length invalid');
  }
  if (!(model instanceof Float32Array) || model.length !== 16) throw new RangeError('model must be16 floats');
}

export function validateCharacterShadowGpuDispatch(plan, input) {
  validateDispatchShape(plan, input);
  const { pose, model } = input;
  for (const value of model) if (!Number.isFinite(value)) throw new RangeError('model contains non-finite values');
  for (const value of pose) if (!Number.isFinite(value)) throw new RangeError('pose contains non-finite values');
  return true;
}

/** Complete refit preflight: address/shape checks plus one finite/budget scan. */
export function validateCharacterShadowGpuRefitDispatch(plan, input) {
  validateDispatchShape(plan, input);
  return validateCharacterShadowGpuFiniteTransform(input.pose, input.model, plan.vertexCount);
}
