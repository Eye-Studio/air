// Composed with the canonical geometric math and the shared particle index.
@compute @workgroup_size(64)
fn reconstructIndexedGeometricField(@builtin(global_invocation_id) id: vec3u) {
  if (arrayLength(&status) < 4u || atomicLoad(&status[0]) != 0u || id.x >= ip.control.z) { return; }
  if (ip.metric.w != 2.0 || atomicLoad(&status[1]) != ip.control.y) { atomicOr(&status[0], 1u); return; }
  let query = queries[id.x]; let cell = correctedCell(query.xyz, ip.metric.x);
  if (!geoValidRecord(query) || !all(abs(cell) <= vec3f(4096.0))) {
    atomicOr(&status[0], 2u); atomicAdd(&status[3], 1u); return;
  }
  var a = GeoAccumulator(vec2f(0.0), vec3f(0.0), vec3f(0.0), true);
  var visited = 0u;
  for (var z = -1; z <= 1; z++) { for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let targetCell = vec3i(cell) + vec3i(x,y,z);
    var link = atomicLoad(&candidate[cellHash(targetCell)]);
    loop {
      if (link == 0u) { break; }
      if (link > ip.control.y) { atomicOr(&status[0], 2u); return; }
      if (visited >= u32(ip.metric.z)) { atomicOr(&status[0], 4u); return; }
      visited += 1u;
      let particle = link-1u;
      link = atomicLoad(&candidate[ip.control.w+particle]);
      if (all(vec3i(correctedCell(particles[particle].xyz, ip.metric.x)) == targetCell)) {
        a = geoAccumulate(query, particles[particle], ip.metric.x, a);
        if (!a.valid) { atomicOr(&status[0], 2u); atomicAdd(&status[3], 1u); return; }
      }
    }
  } } }
  let result = geoFinish(a, ip.metric.x, ip.metric.y);
  if (result.y != 1.0) { atomicOr(&status[0], 2u); atomicAdd(&status[3], 1u); return; }
  let output = ip.control.x*4u + id.x*4u;
  atomicStore(&candidate[output], bitcast<u32>(result.x));
  atomicStore(&candidate[output+1u], 0u); atomicStore(&candidate[output+2u], 0u); atomicStore(&candidate[output+3u], 0u);
  atomicAdd(&status[2], 1u);
}
