struct Query { origin:vec4f, direction:vec4f }
@group(0) @binding(0) var<storage,read> queries:array<Query>;
@group(0) @binding(1) var<storage,read_write> results:array<vec4f>;
@group(0) @binding(2) var<uniform> settings:vec4u;
@group(0) @binding(3) var<storage,read> triangleData:array<f32>;
fn triangleMeshQueryTriangle(ro: vec3f, rd: vec3f, v0: vec3f, v1: vec3f, v2: vec3f) -> vec4f {
  let e1 = v1 - v0;
  let e2 = v2 - v0;
  let p = cross(rd, e2);
  let det = dot(e1, p);
  if (abs(det) < 1e-7) {
    return vec4f(-1.0, 0.0, 0.0, 0.0);
  }
  let invDet = 1.0 / det;
  let tvec = ro - v0;
  let u = dot(tvec, p) * invDet;
  if (u < 0.0 || u > 1.0) {
    return vec4f(-1.0, 0.0, 0.0, 0.0);
  }
  let q = cross(tvec, e1);
  let v = dot(rd, q) * invDet;
  if (v < 0.0 || u + v > 1.0) {
    return vec4f(-1.0, 0.0, 0.0, 0.0);
  }
  let t = dot(e2, q) * invDet;
  if (t <= 0.001) {
    return vec4f(-1.0, 0.0, 0.0, 0.0);
  }
  return vec4f(t, u, v, 1.0);
}

fn triangleMeshQuery(ro: vec3f, rd: vec3f, maxDist: f32, nodes: i32, triBase: i32, stopOnHit: bool) -> vec4f {
  var node = 0;
  var best = maxDist;
  var bestInfo = vec4f(-1.0, 0.0, 0.0, -1.0);
  loop {
    if (node >= nodes) { break; }
    let b = triBase - nodes * 8 + node * 8;
    let lo = vec3f(triangleData[b], triangleData[b + 1], triangleData[b + 2]);
    let hi = vec3f(triangleData[b + 4], triangleData[b + 5], triangleData[b + 6]);
    let parallel = abs(rd) < vec3f(1e-20);
    // Parallel slabs use the original interval and never divide by zero.
    let denominator = select(rd, vec3f(1.0), parallel);
    let t0 = (lo - ro) / denominator;
    let t1 = (hi - ro) / denominator;
    let lower = select(min(t0, t1), vec3f(0.001), parallel);
    let upper = select(max(t0, t1), vec3f(best), parallel);
    let near = max(0.001, max(lower.x, max(lower.y, lower.z)));
    let far = min(best, min(upper.x, min(upper.y, upper.z)));
    let overlap = !any(parallel & ((ro < lo) | (ro > hi)));
    if (!overlap || near > far) {
      node = i32(triangleData[b + 3]);
      continue;
    }
    let tri = i32(triangleData[b + 7]);
    if (tri >= 0) {
      let t = triBase + tri * 16;
      let a = vec3f(triangleData[t], triangleData[t+1], triangleData[t+2]);
      let c = vec3f(triangleData[t+3], triangleData[t+4], triangleData[t+5]);
      let d = vec3f(triangleData[t+6], triangleData[t+7], triangleData[t+8]);
      let hit = triangleMeshQueryTriangle(ro, rd, a, c, d);
      if (hit.x > 0.0 && hit.x < best) {
        if (stopOnHit) { return vec4f(hit.xyz, f32(tri)); }
        best = hit.x;
        bestInfo = vec4f(hit.xyz, f32(tri));
      }
    }
    node = node + 1;
  }
  return bestInfo;
}

@compute @workgroup_size(32) fn main(@builtin(global_invocation_id) id:vec3u) {
 if(id.x>=arrayLength(&queries)){return;}
 let q=queries[id.x];
 results[id.x*2u]=triangleMeshQuery(q.origin.xyz,q.direction.xyz,q.origin.w,i32(settings.x),i32(settings.y),false);
 results[id.x*2u+1u]=vec4f(1234567.0,f32(id.x),q.origin.w,1.0);
}
