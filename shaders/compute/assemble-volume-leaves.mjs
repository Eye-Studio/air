export const leafABI = `
struct LiquidVolumeLeaf {
  info: vec4u,
  t0: vec4f,
  t1: vec4f,
  reserved: vec4u,
}
struct LiquidVolumeLeafQueue {
  count: atomic<u32>,
  flags: atomic<u32>,
  consumed: atomic<u32>,
  reserved1: u32,
  records: array<LiquidVolumeLeaf>,
}
@group(0) @binding(4) var<storage, read_write> lvlQueue: LiquidVolumeLeafQueue;
@group(0) @binding(5) var<storage, read_write> lvlHeads: array<atomic<u32>>;
@group(0) @binding(6) var<storage, read_write> lvlBounds: array<vec4f>;
`;

export function assembleVolumeLeaves(bounds, tetra, cell, { withMask = false } = {}) {
  const original = bounds.replaceAll('\r\n', '\n');
  const point = original.indexOf('fn lvbIsPow2_1_32');
  const terminal = `            if (inside) {
              lower = max(0.0, lvbAdd(lower, boxVol.x, false));
            }
            upper = lvbAdd(upper, boxVol.y, true);`;
  if (point < 0 || original.split(terminal).length !== 2 ||
      !tetra.includes('fn ltvPositiveFraction') || !cell.includes('fn ltcFraction')) {
    throw new Error('volume-leaves assembly contract');
  }
  const replacement = `            if (inside) {
              lower = max(0.0, lvbAdd(lower, boxVol.x, false));
              upper = lvbAdd(upper, boxVol.y, true);
            } else {
              let capacity = arrayLength(&lvlQueue.records);
              let slot = atomicAdd(&lvlQueue.count, 1u);
              if (slot >= capacity || cell >= arrayLength(&lvlHeads) || slot >= arrayLength(&lvlBounds)) {
                atomicOr(&lvlQueue.flags, 2u);
              } else {
                let next = atomicExchange(&lvlHeads[cell], slot);
                lvlQueue.records[slot] = LiquidVolumeLeaf(
                  vec4u(cell, next, select(0u, 1u, glass == 1u && floorC == 1u), 0u),
                  vec4f(t0, boxVol.x), vec4f(t1, boxVol.y), vec4u(0u));
              }
            }`;
  const helpers = original.slice(0, point) + leafABI;
  let prepare = original.replace(terminal, replacement) + leafABI;
  let integrate = helpers + tetra + cell + `
@compute @workgroup_size(64)
fn integrateLiquidLeaves(@builtin(global_invocation_id) invocation: vec3u) {
  let slot = invocation.x;
  let count = atomicLoad(&lvlQueue.count);
  let sourceError = atomicLoad(&lvbStatus[0]);
  if (sourceError != 0u) { atomicOr(&lvlQueue.flags, sourceError); return; }
  if (slot >= min(count, arrayLength(&lvlQueue.records))) { return; }
  if (atomicLoad(&lvlQueue.flags) != 0u) { return; }
  lvb_bad = false;
  let leaf = lvlQueue.records[slot];
  let nx = lvb.grid.x; let ny = lvb.grid.y;
  if (slot >= arrayLength(&lvlBounds) || leaf.info.x >= lvb.policy.x ||
      leaf.info.z > 1u || leaf.info.w != 0u || any(leaf.reserved != vec4u(0u)) ||
      any(leaf.t0.xyz < vec3f(0.0)) || any(leaf.t1.xyz > vec3f(1.0)) ||
      any(leaf.t1.xyz <= leaf.t0.xyz) || !lvbIsNormalOrZero(leaf.t0.w) || !lvbIsNormalOrZero(leaf.t1.w) ||
      !lvbFinite(leaf.t0.w) || !lvbFinite(leaf.t1.w) || leaf.t0.w < 0.0 || !(leaf.t1.w >= leaf.t0.w)) {
    atomicOr(&lvlQueue.flags, 2u); return;
  }
  let cx = leaf.info.x % (nx - 1u);
  let cy = (leaf.info.x / (nx - 1u)) % (ny - 1u);
  let cz = leaf.info.x / ((nx - 1u) * (ny - 1u));
  var corners: array<f32, 8>;
  for (var vertex = 0u; vertex < 8u; vertex++) {
    let index = ((cz + ((vertex >> 2u) & 1u)) * ny + cy + ((vertex >> 1u) & 1u)) * nx + cx + (vertex & 1u);
    corners[vertex] = lvbField[8u + index].x;
  }
  let c0 = vec4f(corners[0], corners[1], corners[2], corners[3]);
  let c1 = vec4f(corners[4], corners[5], corners[6], corners[7]);
  var lo: array<f32, 8>; var hi: array<f32, 8>;
  for (var vertex = 0u; vertex < 8u; vertex++) {
    let uvw = vec3f(select(leaf.t0.x, leaf.t1.x, (vertex & 1u) != 0u),
      select(leaf.t0.y, leaf.t1.y, (vertex & 2u) != 0u),
      select(leaf.t0.z, leaf.t1.z, (vertex & 4u) != 0u));
    lo[vertex] = lvbAdd(ltcSample(c0, c1, uvw, false), -lvb.metric.x, false);
    hi[vertex] = lvbAdd(ltcSample(c0, c1, uvw, true), -lvb.metric.x, true);
  }
  let fraction = ltcFraction(vec4f(lo[0], lo[1], lo[2], lo[3]), vec4f(lo[4], lo[5], lo[6], lo[7]),
    vec4f(hi[0], hi[1], hi[2], hi[3]), vec4f(hi[4], hi[5], hi[6], hi[7]));
  let lower = select(0.0, max(0.0, lvbMul(leaf.t0.w, fraction.x, false)), leaf.info.z == 1u);
  let upper = lvbMul(leaf.t1.w, fraction.y, true);
  if (lvb_bad || !lvbFinite(lower) || !lvbFinite(upper) || upper < lower) {
    atomicOr(&lvlQueue.flags, 2u); return;
  }
  lvlBounds[slot] = vec4f(lower, upper, 1.0, 0.0);
}
`;
  const finalize = helpers + `
@compute @workgroup_size(64)
fn finalizeLiquidCells(@builtin(global_invocation_id) invocation: vec3u) {
  let cell = invocation.x;
  if (cell >= lvb.policy.x) { return; }
  let before = lvbCellBounds[cell];
  let sourceFlags = atomicLoad(&lvlQueue.flags);
  // Queue overflow or prior errors invalidate the whole evaluation, not a partial volume.
  if (sourceFlags != 0u) {
    lvbCellBounds[cell] = vec4f(0.0, 0.0, before.z, f32(sourceFlags));
    atomicOr(&lvbStatus[0], sourceFlags); atomicStore(&lvbStatus[1], 0u); return;
  }
  lvb_bad = false;
  var lower = before.x; var upper = before.y;
  var next = atomicLoad(&lvlHeads[cell]); var visited = 0u;
  let count = min(atomicLoad(&lvlQueue.count), arrayLength(&lvlQueue.records));
  while (next != 0xffffffffu) {
    if (next >= count || next >= arrayLength(&lvlBounds) || visited >= count) { lvbMarkBad(); break; }
    let leaf = lvlQueue.records[next]; let value = lvlBounds[next];
    if (leaf.info.x != cell || value.w != 0.0 || value.z != 1.0 ||
        !lvbFinite(value.x) || !lvbFinite(value.y) || value.x < 0.0 || value.y < value.x) {
      lvbMarkBad(); break;
    }
    lower = max(0.0, lvbAdd(lower, value.x, false)); upper = lvbAdd(upper, value.y, true);
    next = leaf.info.y; visited += 1u;
  }
  if (lvb_bad) {
    lvbCellBounds[cell] = vec4f(0.0, 0.0, before.z, 2.0);
    atomicOr(&lvbStatus[0], 2u); atomicSub(&lvbStatus[1], 1u);
  } else {
    lvbCellBounds[cell] = vec4f(lower, upper, before.z, 0.0);
    atomicAdd(&lvlQueue.consumed, visited);
  }
}

// Separate pass: every finalize invocation has completed before the audit reads consumed.
@compute @workgroup_size(64)
fn auditLiquidLeaves(@builtin(global_invocation_id) invocation: vec3u) {
  let cell = invocation.x;
  if (cell >= lvb.policy.x) { return; }
  if (atomicLoad(&lvlQueue.flags) == 0u &&
      atomicLoad(&lvlQueue.consumed) != atomicLoad(&lvlQueue.count)) {
    let before = lvbCellBounds[cell];
    lvbCellBounds[cell] = vec4f(0.0, 0.0, before.z, 2.0);
    atomicOr(&lvbStatus[0], 2u); atomicStore(&lvbStatus[1], 0u);
  }
}
`;
  if (withMask) {
    prepare = prepare.replace('select(0u, 1u, glass == 1u && floorC == 1u)',
      'lvlMaskClass(cSpaceLo, cSpaceHi, glass, floorC)') + `
fn lvlMaskClass(lo: vec3f, hi: vec3f, glass: u32, floorC: u32) -> u32 {
  var flags = select(0u, 1u, glass == 1u);
  if (glass == 0u) {
    let ranges = lvbAffineRange(lo, hi);
    let radiusUpper = lvbAdd(lvbSquareInterval(ranges[0]).y, lvbSquareInterval(ranges[2]).y, true);
    let innerLower = lvbMul(lvb.dims.x, lvb.dims.x, false);
    if (!lvb_bad && radiusUpper <= innerLower) { flags = 2u; }
  }
  return flags | select(0u, 4u, floorC == 1u);
}
`;
    integrate = integrate.replace('leaf.info.z > 1u || leaf.info.w != 0u || any(leaf.reserved != vec4u(0u))',
      'leaf.info.z > 7u || (leaf.info.z & 3u) == 3u || leaf.info.w != 0u || leaf.reserved.z != 1u || leaf.reserved.w != 0u');
    integrate = integrate.replace(
      '  let lower = select(0.0, max(0.0, lvbMul(leaf.t0.w, fraction.x, false)), leaf.info.z == 1u);\n  let upper = lvbMul(leaf.t1.w, fraction.y, true);',
      `  let maskLo = bitcast<f32>(leaf.reserved.x); let maskHi = bitcast<f32>(leaf.reserved.y);
  if (!lvbIsNormalOrZero(maskLo) || !lvbIsNormalOrZero(maskHi) || !lvbFinite(maskLo) || !lvbFinite(maskHi) ||
      maskLo < 0.0 || maskHi > 1.0 || maskHi < maskLo) { atomicOr(&lvlQueue.flags, 2u); return; }
  // Frechet intersection bounds retain correlation; multiplying fractions would be unsound.
  let jointLo = max(0.0, lvbAdd(lvbAdd(fraction.x, maskLo, false), -1.0, false));
  let jointHi = min(fraction.y, maskHi);
  let lower = max(0.0, lvbMul(leaf.t0.w, jointLo, false));
  let upper = lvbMul(leaf.t1.w, jointHi, true);`);
  }
  return { prepare, integrate, finalize };
}
