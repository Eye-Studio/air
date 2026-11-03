export const POINT_VIEW_PLAN_PACKET_MAGIC = 0x50565731;
export const POINT_VIEW_PLAN_PACKET_HEADER_BYTES = 32;
export const POINT_VIEW_PLAN_PACKET_CELL_BYTES = 48;

const MAX_BYTES = 16 * 1024;
const candidateStatus = 'continuous-ray-bundle-candidate';
const interval = (value, low, high) => Array.isArray(value) && value.length === 2
  && Array.from(value).every(Number.isFinite) && value[0] >= low && value[1] <= high && value[0] <= value[1];

// Step only when nearest-f32 rounding would shrink the supplied enclosure.
function outward(value, upper, scratch) {
  const rounded = Math.fround(value);
  if (upper ? rounded >= value : rounded <= value) return rounded;
  if (rounded === 0) return upper ? 2 ** -149 : -(2 ** -149);
  scratch.setFloat32(0, rounded, true);
  const bits = scratch.getUint32(0, true);
  scratch.setUint32(0, bits + ((upper === (rounded > 0)) ? 1 : -1), true);
  return scratch.getFloat32(0, true);
}

/** Owned little-endian CPU-to-GPU codec only; not source/view/GPU admission.
 * Cells are row-major, recursively bisecting integer pixel boundaries.
 * The current planner carries dimensions implicitly in its leaf rectangles. */
export function packPointViewPlanPacket(plan) {
  if (!plan || !Number.isInteger(plan.maxDepth) || plan.maxDepth < 0 || plan.maxDepth > 4)
    throw Error('Point view packet maxDepth');
  const gridSize = 2 ** plan.maxDepth;
  const byteLength = POINT_VIEW_PLAN_PACKET_HEADER_BYTES + gridSize * gridSize * POINT_VIEW_PLAN_PACKET_CELL_BYTES;
  if (byteLength > MAX_BYTES) throw Error('Point view packet byte budget');
  if (!Array.isArray(plan.coveragePhases) || !plan.coveragePhases.length || plan.coveragePhases.length > 5)
    throw Error('Point view packet phases');
  let phaseMask = 0;
  for (const phase of plan.coveragePhases) {
    if (!Number.isInteger(phase) || phase < 0 || phase > 4 || (phaseMask & (1 << phase)))
      throw Error('Point view packet phases');
    phaseMask |= 1 << phase;
  }
  if (!Array.isArray(plan.leaves) || !plan.leaves.length || plan.leaves.length > gridSize * gridSize)
    throw Error('Point view packet leaves');
  let width = 0, height = 0;
  for (const leaf of plan.leaves) {
    const r = leaf?.rectangle;
    if (!r || ![r.x0, r.y0, r.x1, r.y1].every(Number.isInteger)
      || r.x0 < 0 || r.y0 < 0 || r.x1 <= r.x0 || r.y1 <= r.y0 || r.x1 > 32768 || r.y1 > 32768)
      throw Error('Point view packet rectangle');
    width = Math.max(width, r.x1); height = Math.max(height, r.y1);
  }
  if ((plan.width !== undefined && plan.width !== width) || (plan.height !== undefined && plan.height !== height)
    || (plan.totalPixels !== undefined && plan.totalPixels !== width * height))
    throw Error('Point view packet image extent');
  const boundaries = extent => {
    let edges = [0, extent];
    for (let level = 0; level < plan.maxDepth; level++) {
      const split = [0];
      for (let i = 0; i < edges.length - 1; i++)
        split.push(Math.floor((edges[i] + edges[i + 1]) / 2), edges[i + 1]);
      edges = split;
    }
    return edges;
  };
  const xs = boundaries(width), ys = boundaries(height);
  for (const leaf of plan.leaves) {
    const r = leaf.rectangle, result = leaf.result;
    if (!xs.includes(r.x0) || !xs.includes(r.x1) || !ys.includes(r.y0) || !ys.includes(r.y1))
      throw Error('Point view packet unaligned rectangle');
    if (result?.status !== 'fallback' && result?.status !== candidateStatus)
      throw Error('Point view packet leaf status');
    if (result.status === candidateStatus) {
      const directions = leaf.directionBounds;
      if (!Array.isArray(directions) || directions.length !== 3 || !Array.from(directions).every(a => interval(a, -2, 2))
        || !Array.isArray(result.directionBounds) || result.directionBounds.length !== 3
        || !Array.from(result.directionBounds).every((a, i) => interval(a, -2, 2)
          && a.every((v, j) => v === directions[i][j]))
        || !interval(result.sourceHeight, -12000, 10000)
        || !interval(result.tRange, 0, 50000) || result.tRange[0] !== 0 || result.tRange[1] <= 0)
        throw Error('Point view packet candidate bounds');
    }
  }
  const owners = [];
  for (let y = 0; y < gridSize; y++) for (let x = 0; x < gridSize; x++) {
    if (xs[x] === xs[x + 1] || ys[y] === ys[y + 1]) { owners.push(null); continue; }
    let owner = null;
    for (const leaf of plan.leaves) {
      const r = leaf.rectangle;
      if (r.x0 < xs[x + 1] && r.x1 > xs[x] && r.y0 < ys[y + 1] && r.y1 > ys[y]) {
        if (owner || r.x0 > xs[x] || r.x1 < xs[x + 1] || r.y0 > ys[y] || r.y1 < ys[y + 1])
          throw Error('Point view packet overlap or partial cell');
        owner = leaf;
      }
    }
    if (!owner) throw Error('Point view packet coverage gap');
    owners.push(owner);
  }
  // All validation, including the fixed byte budget, precedes packet allocation.
  const data = new Uint8Array(byteLength), view = new DataView(data.buffer);
  const scratch = new DataView(new ArrayBuffer(4));
  [POINT_VIEW_PLAN_PACKET_MAGIC, gridSize, width, height, phaseMask].forEach((v, i) => view.setUint32(i * 4, v, true));
  owners.forEach((leaf, i) => {
    if (leaf?.result.status !== candidateStatus) return;
    const offset = POINT_VIEW_PLAN_PACKET_HEADER_BYTES + i * POINT_VIEW_PLAN_PACKET_CELL_BYTES;
    for (let axis = 0; axis < 3; axis++) {
      view.setFloat32(offset + axis * 4, outward(leaf.directionBounds[axis][0], false, scratch), true);
      view.setFloat32(offset + 16 + axis * 4, outward(leaf.directionBounds[axis][1], true, scratch), true);
    }
    view.setFloat32(offset + 12, outward(leaf.result.sourceHeight[0], false, scratch), true);
    view.setFloat32(offset + 28, outward(leaf.result.sourceHeight[1], true, scratch), true);
    view.setFloat32(offset + 32, 1, true);
    view.setFloat32(offset + 36, outward(leaf.result.tRange[1], true, scratch), true);
  });
  return { data, gridSize, width, height };
}
