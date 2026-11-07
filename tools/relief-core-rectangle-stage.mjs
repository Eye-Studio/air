// QA only. Upload ownership must guarantee a complete immutable row-major regular
// grid, ordered on both axes, with valid closed-cell source height enclosures.
const scalar = v => Number.isFinite(v) && Math.fround(v) === v && Math.abs(v) <= 1e30;
const power = v => Number.isInteger(v) && v >= 1 && v <= 1024 && (v & (v - 1)) === 0;
export function buildReliefCoreRectangleStage(grid) {
  if (arguments.length !== 1 || !grid || !power(grid.width) || !power(grid.height)
    || grid.width * grid.height > 1024 || grid.stride !== 8
    || !grid.coordinate || !['x', 'y'].every(axis => Array.isArray(grid.coordinate[axis]) && grid.coordinate[axis].length === 2
      && Array.from(grid.coordinate[axis]).every(scalar) && grid.coordinate[axis][0] < grid.coordinate[axis][1]
      && grid.coordinate[axis][1] - grid.coordinate[axis][0] >= 2 ** -126
      && grid.coordinate[axis][1] - grid.coordinate[axis][0] <= 1e30)) throw TypeError('Bounded power-of-two source grid and F32 domain required');
  const code = `// QA conditional operation-tree union, not clearance or skipping.
// HOST INVARIANT: complete immutable regular row-major grid, both axes ordered.
// No shader-wide validation scan. Finite canonical parent is independently required.
struct QaRectCell { bounds: vec4f, height: vec4f, }
struct QaRectWorld { positionLo: vec4f, positionHi: vec4f, coordinate: vec4f, radial: vec4f, }
struct QaRectOutput { heightAndCount: vec4f, field: vec4f, }
@group(0) @binding(0) var<storage, read> qaRectCells: array<QaRectCell>;
@group(0) @binding(1) var<storage, read> qaRectWorlds: array<QaRectWorld>;
@group(0) @binding(2) var<storage, read_write> qaRectOutputs: array<QaRectOutput>;
const qaRectDimensions = vec2u(${grid.width}u, ${grid.height}u);
var<private> qaRectValid: bool;
fn qaRectFinite(v: f32) -> bool {
  return (bitcast<u32>(v) & 0x7f800000u) != 0x7f800000u && abs(v) <= 1e30;
}
fn qaRectVectorFinite(v: vec4f) -> bool {
  return qaRectFinite(v.x) && qaRectFinite(v.y) && qaRectFinite(v.z) && qaRectFinite(v.w);
}
fn qaRectNormalOrZero(v: f32) -> bool {
  let magnitude = bitcast<u32>(v) & 0x7fffffffu;
  return magnitude == 0u || magnitude >= 0x00800000u;
}
fn qaRectCellValid(cell: QaRectCell) -> bool {
  if (!qaRectVectorFinite(cell.bounds) || !qaRectVectorFinite(cell.height)
    || any(cell.bounds.xy >= cell.bounds.zw) || cell.height.x > cell.height.y
    || cell.height.z != 0.0 || cell.height.w != 0.0) { return false; }
  return qaRectNormalOrZero(cell.bounds.x) && qaRectNormalOrZero(cell.bounds.y)
    && qaRectNormalOrZero(cell.bounds.z) && qaRectNormalOrZero(cell.bounds.w)
    && qaRectNormalOrZero(cell.height.x) && qaRectNormalOrZero(cell.height.y);
}
fn qaRectEdge(index: u32, axis: u32, lower: bool) -> f32 {
  var address = index;
  if (axis == 1u) { address = index * qaRectDimensions.x; }
  let cell = qaRectCells[address];
  if (!qaRectCellValid(cell)) { qaRectValid = false; return 0.0; }
  if (lower) { return cell.bounds[axis]; }
  return cell.bounds[axis + 2u];
}
// lower=false: first upper >= queryLo; lower=true: first lower > queryHi.
// Exact comparisons retain BOTH closed cells on an internal shared face.
fn qaRectFind(value: f32, axis: u32, lower: bool) -> u32 {
  var lo = 0u; var hi = qaRectDimensions[axis];
  loop {
    if (lo >= hi) { break; }
    let mid = lo + (hi - lo) / 2u;
    let edge = qaRectEdge(mid, axis, lower);
    var advance = edge < value;
    if (lower) { advance = edge <= value; }
    if (advance) { lo = mid + 1u; } else { hi = mid; }
  }
  return lo;
}
fn qaRectDown(v: f32) -> f32 {
  if (v == 0.0) { return bitcast<f32>(0x80000001u); }
  let bits = bitcast<u32>(v);
  if (v > 0.0) { return bitcast<f32>(bits - 1u); }
  return bitcast<f32>(bits + 1u);
}
fn qaRectUp(v: f32) -> f32 {
  if (v == 0.0) { return bitcast<f32>(1u); }
  let bits = bitcast<u32>(v);
  if (v > 0.0) { return bitcast<f32>(bits + 1u); }
  return bitcast<f32>(bits - 1u);
}
@compute @workgroup_size(64, 1, 1)
fn qaReliefCoreRectangleMain(@builtin(global_invocation_id) gid: vec3u) {
  let id = gid.x;
  if (id >= min(arrayLength(&qaRectWorlds), arrayLength(&qaRectOutputs))) { return; }
  qaRectOutputs[id] = QaRectOutput(vec4f(0.0), vec4f(0.0));
  if (arrayLength(&qaRectCells) != ${grid.width * grid.height}u) { return; }
  let query = qaRectWorlds[id];
  if (!qaRectVectorFinite(query.positionLo) || !qaRectVectorFinite(query.positionHi)
    || !qaRectVectorFinite(query.coordinate) || !qaRectVectorFinite(query.radial)
    || query.positionLo.w != 1.0 || query.positionHi.w != 1.0 || query.radial.z != 1.0 || query.radial.w != 0.0
    || any(query.positionLo.xyz > query.positionHi.xyz)
    || query.coordinate.x > query.coordinate.y || query.coordinate.z > query.coordinate.w || query.radial.x > query.radial.y) { return; }
  for (var k = 0u; k < 4u; k++) { if (!qaRectNormalOrZero(query.coordinate[k])) { return; } }
  if (!qaRectNormalOrZero(query.radial.x) || !qaRectNormalOrZero(query.radial.y)) { return; }
  let first = qaRectCells[0u]; let last = qaRectCells[${grid.width * grid.height - 1}u];
  if (!qaRectCellValid(first) || !qaRectCellValid(last)) { return; }
  let rootLo = first.bounds.xy; let rootHi = last.bounds.zw;
  let queryLo = query.coordinate.xz; let queryHi = query.coordinate.yw;
  if (any(rootLo >= rootHi) || any(queryLo < rootLo) || any(queryHi > rootHi)) { return; }
  qaRectValid = true;
  let begin = vec2u(qaRectFind(queryLo.x, 0u, false), qaRectFind(queryLo.y, 1u, false));
  let end = vec2u(qaRectFind(queryHi.x, 0u, true), qaRectFind(queryHi.y, 1u, true));
  if (!qaRectValid || any(begin >= end) || any(end > qaRectDimensions)) { return; }
  // Validate selected boundary coverage and adjacency; global ordering remains
  // an immutable host upload invariant, not something a binary search proves.
  if (qaRectEdge(begin.x, 0u, true) > queryLo.x || qaRectEdge(end.x - 1u, 0u, false) < queryHi.x
    || qaRectEdge(begin.y, 1u, true) > queryLo.y || qaRectEdge(end.y - 1u, 1u, false) < queryHi.y || !qaRectValid) { return; }
  var heightLo = 1e30; var heightHi = -1e30; var count = 0u;
  var previousTop = qaRectEdge(begin.y, 1u, true);
  for (var y = begin.y; y < end.y; y++) {
    let rowLo = qaRectEdge(y, 1u, true); let rowHi = qaRectEdge(y, 1u, false);
    if (!qaRectValid || rowLo != previousTop) { return; }
    var previousRight = qaRectEdge(begin.x, 0u, true);
    for (var x = begin.x; x < end.x; x++) {
      let cell = qaRectCells[y * qaRectDimensions.x + x];
      if (!qaRectCellValid(cell) || any(cell.bounds.xy < rootLo) || any(cell.bounds.zw > rootHi)
        || cell.bounds.x != previousRight || cell.bounds.y != rowLo || cell.bounds.w != rowHi
        || cell.bounds.x != qaRectEdge(x, 0u, true) || cell.bounds.z != qaRectEdge(x, 0u, false)
        || !qaRectValid || any(cell.bounds.xy > queryHi) || any(cell.bounds.zw < queryLo)) { return; }
      heightLo = min(heightLo, cell.height.x); heightHi = max(heightHi, cell.height.y);
      previousRight = cell.bounds.z; count++;
    }
    if (previousRight < queryHi.x) { return; }
    previousTop = rowHi;
  }
  if (!qaRectValid || count == 0u || previousTop < queryHi.y) { return; }
  let lo = query.radial.x - heightHi; let hi = query.radial.y - heightLo;
  // Fail closed before bit steps can rely on preserved subnormal arithmetic.
  if (!qaRectFinite(lo) || !qaRectFinite(hi) || lo > hi
    || abs(lo) <= 2.350988701644575e-38 || abs(hi) <= 2.350988701644575e-38) { return; }
  let field = vec2f(qaRectDown(lo), qaRectUp(hi));
  if (!qaRectFinite(field.x) || !qaRectFinite(field.y)) { return; }
  qaRectOutputs[id] = QaRectOutput(vec4f(heightLo, heightHi, f32(count), 1.0), vec4f(field, 0.0, 0.0));
}
`;
  return { id: 'reliefCoreRectangleQa', code, entryPoint: 'qaReliefCoreRectangleMain', bindGroups: [{ entries: [
    { binding: 0, visibility: 4, buffer: { type: 'read-only-storage', minBindingSize: 32 } },
    { binding: 1, visibility: 4, buffer: { type: 'read-only-storage', minBindingSize: 64 } },
    { binding: 2, visibility: 4, buffer: { type: 'storage', minBindingSize: 32 } },
  ] }], manifest: { qaOnly: true, activation: 'Standalone QA only; no ordinary consumer or skipping',
    width: grid.width, height: grid.height, cellCount: grid.width * grid.height, compileKey: `${grid.width}x${grid.height}`,
    cellStride: 32, inputStride: 64, outputStride: 32, cellsBinding: 0, inputBinding: 1, outputBinding: 2, group: 0,
    workgroupSize: [64, 1, 1], cellSelection: 'Exact closed-edge binary searches on row0/col0, nested candidate union',
    countMeaning: 'Intersecting gathered cells only; excludes binary-search and validation reads',
    hostUploadInvariant: 'Complete immutable ordered regular row-major grid with valid closed-cell source enclosures',
    conditionalFiniteParentRequired: true, worldProjectionAndRadialValidationRequired: true,
    arbitraryReassociationSupported: false, canRejectRay: false, fieldCertificate: false,
    portableWgslCertificate: false, performanceAccepted: false, completeFieldAccepted: false } };
}
