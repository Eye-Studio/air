const f32 = Math.fround;
const MAX_INDEX = 0x7fffff;

/** CPU allocation reference for a sparse surface, separate from physical density.
 * Nodes use one global integer lattice; duplicated brick borders have identical
 * f32 coordinates. This does not reconstruct a field or change game rendering.
 */
export function planLiquidSurfaceBricks(positions, {
  stepM = .002, influenceM = .016, cellsPerBrick = 8,
  nodeCapacity = 4194304, candidateBudget = 262144,
} = {}) {
  const step = f32(stepM), influence = f32(influenceM);
  if (!Number.isFinite(stepM) || !Number.isFinite(influenceM)
    || !(step > 0) || !(influence > 0) || !Number.isFinite(step) || !Number.isFinite(influence)
    || !Number.isInteger(cellsPerBrick) || cellsPerBrick < 2 || cellsPerBrick > 16
    || !Number.isInteger(nodeCapacity) || nodeCapacity < 27 || nodeCapacity > 4194304
    || !Number.isInteger(candidateBudget) || candidateBudget < 1 || candidateBudget > 1048576) {
    throw new RangeError('invalid sparse liquid surface capacity or metric');
  }
  if (!(positions instanceof Float32Array) || positions.length % 4
    || positions.length > 8192 * 4 || !positions.every(Number.isFinite)) {
    throw new TypeError('sparse surface requires finite local vec4 particles');
  }
  const axisNodes = cellsPerBrick + 1, nodesPerBrick = axisNodes ** 3;
  const brickCapacity = Math.floor(nodeCapacity / nodesPerBrick);
  const coordinate = index => f32(step * index);
  // Bracket with actual f32 nodes, rather than ideal real-valued endpoints.
  const lowerIndex = value => {
    let i = Math.floor(value / step);
    if (!Number.isSafeInteger(i) || Math.abs(i) > MAX_INDEX - cellsPerBrick - 2) {
      throw new RangeError('sparse surface exceeds exact integer lattice');
    }
    while (coordinate(i) > value) i--;
    while (coordinate(i + 1) <= value) i++;
    return i;
  };
  const bricks = new Map();
  let candidates = 0;
  for (let p = 0; p < positions.length; p += 4) {
    const min = [], max = [];
    for (let k = 0; k < 3; k++) {
      const low = positions[p + k] - influence, high = positions[p + k] + influence;
      if (Math.max(Math.abs(low), Math.abs(high)) > 4096) {
        throw new RangeError('sparse surface requires rebased local coordinates');
      }
      min[k] = Math.floor(lowerIndex(low) / cellsPerBrick);
      max[k] = Math.floor(lowerIndex(high) / cellsPerBrick);
    }
    const work = max.reduce((n, hi, k) => n * (hi - min[k] + 1), 1);
    if (!Number.isSafeInteger(work) || work > candidateBudget - candidates) {
      throw new RangeError('sparse surface candidate work capacity exceeded');
    }
    candidates += work;
    for (let z = min[2]; z <= max[2]; z++) {
      for (let y = min[1]; y <= max[1]; y++) {
        for (let x = min[0]; x <= max[0]; x++) {
          const key = `${x},${y},${z}`;
          if (bricks.has(key)) continue;
          if (bricks.size >= brickCapacity) throw new RangeError('sparse surface node capacity exceeded');
          // Reject collapsed axes before publishing any allocation packet.
          for (const b of [x, y, z]) {
            const start = b * cellsPerBrick;
            for (let n = 0; n < cellsPerBrick; n++) {
              const a = coordinate(start + n), c = coordinate(start + n + 1);
              if (!Number.isFinite(a) || !Number.isFinite(c) || !(c > a)) {
                throw new RangeError('sparse surface f32 nodes overflow or collapse');
              }
            }
          }
          bricks.set(key, [x, y, z]);
        }
      }
    }
  }
  const sorted = [...bricks.values()].sort((a, b) => a[2] - b[2] || a[1] - b[1] || a[0] - b[0]);
  const descriptors = new Int32Array(sorted.length * 4);
  sorted.forEach((b, i) => descriptors.set([...b, i * nodesPerBrick], i * 4));
  return Object.freeze({ stepM: step, influenceM: influence, cellsPerBrick,
    axisNodes, nodesPerBrick, brickCount: sorted.length, nodeCount: sorted.length * nodesPerBrick,
    nodeCapacity, candidates, descriptors });
}

/** Decode the shared integer lattice, not per-brick rounded origin + offset. */
export function liquidSurfaceBrickNode(plan, brickIndex, localNode) {
  if (!Number.isInteger(brickIndex) || brickIndex < 0 || brickIndex >= plan.brickCount
    || !Array.isArray(localNode) || localNode.length !== 3
    || [0, 1, 2].some(k => !Number.isInteger(localNode[k])
      || localNode[k] < 0 || localNode[k] > plan.cellsPerBrick)) {
    throw new RangeError('invalid sparse surface node address');
  }
  return localNode.map((n, k) => f32(plan.stepM
    * (plan.descriptors[brickIndex * 4 + k] * plan.cellsPerBrick + n)));
}
