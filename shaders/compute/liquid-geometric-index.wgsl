// Bounded particle cell-index builder; entry names match the diagnostic executor.
// Combined heads+links uses one storage binding. Zero sentinel, particle IDs + 1.
struct IndexParams { control: vec4u, metric: vec4f }
@group(0) @binding(0) var<uniform> ip: IndexParams;
@group(0) @binding(1) var<storage, read> queries: array<vec4f>;
@group(0) @binding(2) var<storage, read> particles: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> candidate: array<atomic<u32>>;
@group(0) @binding(4) var<storage, read_write> status: array<atomic<u32>>;
@group(0) @binding(5) var<storage, read_write> published: array<vec4f>;
@group(0) @binding(6) var<storage, read> frozen: array<vec4f>;
fn indexMetadataOk() -> bool {
  let buckets = ip.control.w; let count = ip.control.y;
  let fieldMode = ip.metric.w == 2.0;
  let queryLimit = select(3u, 262144u, fieldMode);
  let queryWords = select(8192u, 4u, fieldMode);
  let metricsOk = select(ip.metric.z == 0.0 && ip.metric.w == 0.0
    && select(ip.metric.y == 0.0, ip.metric.y >= 1.0 && ip.metric.y <= 8192.0
      && floor(ip.metric.y) == ip.metric.y, ip.control.z > 0u),
    ip.control.z > 0u && ip.metric.y >= 1.1754943508222875e-38 && ip.metric.y < ip.metric.x
      && ip.metric.z >= 1.0 && ip.metric.z <= 8192.0 && floor(ip.metric.z) == ip.metric.z, fieldMode);
  return buckets >= 1u && buckets <= 4096u && (buckets & (buckets-1u)) == 0u
    && count <= 8192u && ip.control.z <= queryLimit && ip.control.x >= 1u
    && ip.control.x == (buckets+count+3u)/4u && ip.metric.x >= 1.1754943508222875e-38
    && ip.metric.x <= 1.0 && metricsOk
    && arrayLength(&queries) >= ip.control.z
    && arrayLength(&particles) >= count && arrayLength(&candidate) >= ip.control.x*4u+ip.control.z*queryWords
    && arrayLength(&status) >= 4u && arrayLength(&published) >= ip.control.x
    && arrayLength(&frozen) >= arrayLength(&published)
    && arrayLength(&published)*4u >= ip.control.z*queryWords;
}
fn cellHash(cell: vec3i) -> u32 {
  let v = bitcast<vec3u>(cell);
  return ((v.x*73856093u) ^ (v.y*19349663u) ^ (v.z*83492791u)) & (ip.control.w-1u);
}
fn correctedCell(p: vec3f, h: f32) -> vec3f {
  var cell = floor(p / h);
  // Division is not required to round identically across GPU backends. Test the
  // exact cell-boundary residual rather than trusting its rounded quotient.
  for (var axis = 0u; axis < 3u; axis++) {
    if (fma(-cell[axis], h, p[axis]) < 0.0) { cell[axis] -= 1.0; }
    else if (fma(-(cell[axis]+1.0), h, p[axis]) >= 0.0) { cell[axis] += 1.0; }
  }
  return cell;
}
@compute @workgroup_size(64)
fn clearGeometricField(@builtin(global_invocation_id) id: vec3u) {
  // Each index slot has exactly one clearing lane; metadata rejection is uniform.
  if (id.x == 0u && arrayLength(&status) >= 4u) {
    atomicStore(&status[0], select(1u, 0u, indexMetadataOk()));
    atomicStore(&status[1], 0u); atomicStore(&status[2], 0u); atomicStore(&status[3], 0u);
  }
  if (indexMetadataOk()) {
    for (var i = id.x; i < ip.control.x*4u; i += 64u) { atomicStore(&candidate[i], 0u); }
  }
}
@compute @workgroup_size(64)
fn reconstructGeometricField(@builtin(global_invocation_id) id: vec3u) {
  if (arrayLength(&status) < 4u || atomicLoad(&status[0]) != 0u || id.x >= ip.control.y) { return; }
  let p = particles[id.x];
  let cell = correctedCell(p.xyz, ip.metric.x);
  if (!all(abs(p) < vec4f(1e30)) || !all(abs(p.xyz) <= vec3f(4096.0))
    || !all(abs(cell) <= vec3f(4096.0))) {
    atomicOr(&status[0], 2u); atomicAdd(&status[3], 1u); return;
  }
  let bucket = cellHash(vec3i(cell));
  let previous = atomicExchange(&candidate[bucket], id.x+1u);
  atomicStore(&candidate[ip.control.w+id.x], previous);
  atomicAdd(&status[1], 1u);
}
@compute @workgroup_size(64)
fn queryGeometricIndex(@builtin(global_invocation_id) id: vec3u) {
  if (arrayLength(&status) < 4u || atomicLoad(&status[0]) != 0u || id.x >= ip.control.z) { return; }
  if (ip.metric.w != 0.0) { atomicOr(&status[0], 1u); return; }
  if (atomicLoad(&status[1]) != ip.control.y) { atomicOr(&status[0], 1u); return; }
  let p = queries[id.x]; let cell = correctedCell(p.xyz, ip.metric.x);
  if (!all(abs(p) < vec4f(1e30)) || !all(abs(p.xyz) <= vec3f(4096.0))
    || !all(abs(cell) <= vec3f(4096.0))) {
    atomicOr(&status[0], 2u); atomicAdd(&status[3], 1u); return;
  }
  let output = ip.control.x*4u + id.x*8192u;
  for (var i = 0u; i < 8192u; i++) { atomicStore(&candidate[output+i], 0u); }
  var visited = 0u;
  for (var z = -1; z <= 1; z++) { for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let targetCell = vec3i(cell) + vec3i(x,y,z);
    var link = atomicLoad(&candidate[cellHash(targetCell)]);
    loop {
      if (link == 0u) { break; }
      if (link > ip.control.y) { atomicOr(&status[0], 2u); return; }
      if (visited >= u32(ip.metric.y)) { atomicOr(&status[0], 4u); return; }
      visited += 1u;
      let particle = link-1u;
      link = atomicLoad(&candidate[ip.control.w+particle]);
      // Hash collisions never imply neighboring cells. Filter before accepting.
      if (all(vec3i(correctedCell(particles[particle].xyz, ip.metric.x)) == targetCell)) {
        atomicStore(&candidate[output+particle], 1u);
      }
    }
  } } }
  atomicAdd(&status[2], 1u);
}
@compute @workgroup_size(64)
fn publishGeometricField(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= arrayLength(&published) || arrayLength(&frozen) < arrayLength(&published)
    || arrayLength(&status) < 4u) { return; }
  if (atomicLoad(&status[0]) != 0u || atomicLoad(&status[1]) != ip.control.y
    || atomicLoad(&status[2]) != ip.control.z) {
    published[id.x] = frozen[id.x]; return;
  }
  let querySlots = select(ip.control.z*2048u, ip.control.z, ip.metric.w == 2.0);
  let activeSlots = select(ip.control.x, querySlots, ip.control.z > 0u);
  if (id.x < activeSlots) {
    let start = id.x*4u + select(0u, ip.control.x*4u, ip.control.z > 0u);
    published[id.x] = bitcast<vec4f>(vec4u(atomicLoad(&candidate[start]), atomicLoad(&candidate[start+1u]),
      atomicLoad(&candidate[start+2u]), atomicLoad(&candidate[start+3u])));
  } else { published[id.x] = frozen[id.x]; }
}
