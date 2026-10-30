// Fixture-only scheduling experiment; not production traceScene admission.
export function createQueuedReliefCheckEntry() {
  return `
var<workgroup> queuedReliefNext: atomic<u32>;

@compute @workgroup_size(64)
fn checkMain(@builtin(workgroup_id) group: vec3u,
  @builtin(local_invocation_index) lane: u32) {
  if (lane == 0u) { atomicStore(&queuedReliefNext, 0u); }
  workgroupBarrier();
  let start = group.x * 256u;
  let end = min(arrayLength(&cases), start + 256u);
  var index = start + atomicAdd(&queuedReliefNext, 1u);
  var ro = vec3f(0.0);
  var rd = vec3f(0.0);
  var stateCursor = GlobalReliefCursor();
  var hasJob = false;
  loop {
    if (!hasJob) {
      if (index >= end) { break; }
      ro = cases[index].origin.xyz;
      rd = cases[index].direction.xyz;
      queryCount = 0u;
      advanceCount = 0u;
      stateCursor = beginGlobalReliefTrace(ro, rd, 0.01, 40000.0);
      hasJob = true;
    }
    if (stateCursor.status == 0u) {
      stateCursor = advanceGlobalReliefTrace(stateCursor, ro, rd);
    }
    // Zero quantum is the deliberately unfinished fixture control only.
    if (stateCursor.status != 0u || cases[index].origin.w == 0.0) {
      results[index] = vec4f(stateCursor.result, f32(queryCount), f32(advanceCount), 1234.0);
      index = start + atomicAdd(&queuedReliefNext, 1u);
      hasJob = false;
    }
  }
}
`;
}
