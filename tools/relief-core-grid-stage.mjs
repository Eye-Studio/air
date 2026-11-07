// Standalone QA operation-tree transport, not a scene resource or skip decision.
const fail = message => { throw TypeError(`Relief core grid stage: ${message}`); };
const scalar = v => Number.isFinite(v) && Math.fround(v) === v && Math.abs(v) <= 1e30;
const power = v => Number.isInteger(v) && v >= 1 && v <= 1024 && (v & (v - 1)) === 0;
const literal = v => Object.is(v, -0) ? '-0.0' : /[.e]/i.test(String(v)) ? String(v) : `${v}.0`;

export function buildReliefCoreGridStage(grid) {
  if (arguments.length !== 1 || !grid || !power(grid.width) || !power(grid.height)
    || grid.width * grid.height > 1024 || grid.stride !== 8) fail('bounded power-of-two grid shape/stride required');
  const coordinate = grid.coordinate;
  if (!coordinate || !['x', 'y'].every(axis => Array.isArray(coordinate[axis]) && coordinate[axis].length === 2
    && Array.from(coordinate[axis]).every(scalar) && coordinate[axis][0] < coordinate[axis][1]
    && coordinate[axis][1] - coordinate[axis][0] >= 2 ** -126
    && coordinate[axis][1] - coordinate[axis][0] <= 1e30)) fail('finite nondegenerate F32 root domain required');
  const lower = [coordinate.x[0], coordinate.y[0]], upper = [coordinate.x[1], coordinate.y[1]];
  const code = `// QA only: inherited radial-height subtraction, one outward bit step.
// Reject small operands/results to avoid relying on subnormal preservation.
// Finite parent is an input assumption; no arbitrary reassociation certificate.
struct QaCoreCell { bounds: vec4f, height: vec4f, }
struct QaCoreOutput { heightAndCell: vec4f, field: vec4f, }
@group(0) @binding(0) var<storage, read> qaCoreCells: array<QaCoreCell>;
@group(0) @binding(1) var<storage, read> qaCoreQueries: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> qaCoreOutputs: array<QaCoreOutput>;
const qaCoreDimensions = vec2u(${grid.width}u, ${grid.height}u);
const qaCoreLower = vec2f(${lower.map(literal).join(', ')});
const qaCoreUpper = vec2f(${upper.map(literal).join(', ')});
fn qaCoreValid(v: f32) -> bool {
  return (bitcast<u32>(v) & 0x7f800000u) != 0x7f800000u && abs(v) <= 1e30;
}
fn qaCoreNormalOrZero(v: f32) -> bool {
  let magnitude = bitcast<u32>(v) & 0x7fffffffu;
  return magnitude == 0u || magnitude >= 0x00800000u;
}
fn qaCoreNextDown(v: f32) -> f32 {
  if (v == 0.0) { return bitcast<f32>(0x80000001u); }
  let bits = bitcast<u32>(v);
  if (v > 0.0) { return bitcast<f32>(bits - 1u); }
  return bitcast<f32>(bits + 1u);
}
fn qaCoreNextUp(v: f32) -> f32 {
  if (v == 0.0) { return bitcast<f32>(1u); }
  let bits = bitcast<u32>(v);
  if (v > 0.0) { return bitcast<f32>(bits + 1u); }
  return bitcast<f32>(bits - 1u);
}
@compute @workgroup_size(64, 1, 1)
fn qaReliefCoreGridMain(@builtin(global_invocation_id) gid: vec3u) {
  let id = gid.x;
  if (id >= min(arrayLength(&qaCoreQueries), arrayLength(&qaCoreOutputs))) { return; }
  qaCoreOutputs[id] = QaCoreOutput(vec4f(0.0, 0.0, -1.0, 0.0), vec4f(0.0));
  if (arrayLength(&qaCoreCells) != ${grid.width * grid.height}u) { return; }
  let query = qaCoreQueries[id];
  if (!qaCoreValid(query.x) || !qaCoreValid(query.y) || !qaCoreValid(query.z) || !qaCoreValid(query.w)) { return; }
  if (!qaCoreNormalOrZero(query.x) || !qaCoreNormalOrZero(query.y) || !qaCoreNormalOrZero(query.z)) { return; }
  if (any(query.xy < qaCoreLower) || any(query.xy > qaCoreUpper)) { return; }
  let scaled = (query.xy - qaCoreLower) / (qaCoreUpper - qaCoreLower) * vec2f(qaCoreDimensions);
  if (!qaCoreValid(scaled.x) || !qaCoreValid(scaled.y)) { return; }
  let cellXY = vec2u(clamp(floor(scaled), vec2f(0.0), vec2f(qaCoreDimensions - vec2u(1u))));
  let cellIndex = cellXY.y * qaCoreDimensions.x + cellXY.x;
  let cell = qaCoreCells[cellIndex];
  if (!qaCoreValid(cell.bounds.x) || !qaCoreValid(cell.bounds.y) || !qaCoreValid(cell.bounds.z) || !qaCoreValid(cell.bounds.w)
    || !qaCoreValid(cell.height.x) || !qaCoreValid(cell.height.y) || cell.height.z != 0.0 || cell.height.w != 0.0) { return; }
  if (!qaCoreNormalOrZero(cell.height.x) || !qaCoreNormalOrZero(cell.height.y)
    || !qaCoreNormalOrZero(cell.bounds.x) || !qaCoreNormalOrZero(cell.bounds.y)
    || !qaCoreNormalOrZero(cell.bounds.z) || !qaCoreNormalOrZero(cell.bounds.w)) { return; }
  if (any(cell.bounds.xy >= cell.bounds.zw) || any(cell.bounds.xy < qaCoreLower)
    || any(cell.bounds.zw > qaCoreUpper) || cell.height.x > cell.height.y) { return; }
  // Index arithmetic is only a hint. Both closed cell faces are valid because
  // each exported height range covers its entire closed source rectangle.
  if (any(query.xy < cell.bounds.xy) || any(query.xy > cell.bounds.zw)) { return; }
  let lo = query.z - cell.height.y;
  let hi = query.z - cell.height.x;
  if (!qaCoreValid(lo) || !qaCoreValid(hi) || lo > hi
    || abs(lo) <= 2.350988701644575e-38 || abs(hi) <= 2.350988701644575e-38) { return; }
  let field = vec2f(qaCoreNextDown(lo), qaCoreNextUp(hi));
  if (!qaCoreValid(field.x) || !qaCoreValid(field.y)) { return; }
  qaCoreOutputs[id] = QaCoreOutput(vec4f(cell.height.xy, f32(cellIndex), 1.0), vec4f(field, 0.0, 0.0));
}
`;
  return { id: 'reliefCoreGridQa', code, entryPoint: 'qaReliefCoreGridMain',
    bindGroups: [{ entries: [
      { binding: 0, visibility: 4, buffer: { type: 'read-only-storage', minBindingSize: 32 } },
      { binding: 1, visibility: 4, buffer: { type: 'read-only-storage', minBindingSize: 16 } },
      { binding: 2, visibility: 4, buffer: { type: 'storage', minBindingSize: 32 } },
    ] }],
    manifest: { qaOnly: true, activation: 'Standalone QA only; no ordinary registration or skipping',
      width: grid.width, height: grid.height, cellCount: grid.width * grid.height,
      coordinate: { x: [...coordinate.x], y: [...coordinate.y] }, cellStride: 32, queryStride: 16, outputStride: 32,
      cellsBinding: 0, queryBinding: 1, outputBinding: 2, group: 0, workgroupSize: [64, 1, 1],
      queryLanes: ['x', 'y', 'observedRadial', 'finiteParent'], finiteParentRequired: true,
      smallArithmeticFallback: true, arbitraryReassociationSupported: false,
      canRejectRay: false, fieldCertificate: false, portableWgslCertificate: false,
      qualityAccepted: false, performanceAccepted: false, fullSceneAccepted: false } };
}
