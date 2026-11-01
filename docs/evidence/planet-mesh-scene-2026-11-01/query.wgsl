struct Query{origin:vec4f,direction:vec4f}
@group(0) @binding(0) var<storage,read> queries:array<Query>;
@group(0) @binding(1) var<storage,read_write> results:array<vec4f>;
@group(0) @binding(2) var<uniform> settings:vec4u;
@group(0) @binding(3) var<storage,read> planetRayNodes:array<f32>;
@group(0) @binding(4) var<storage,read> planetRayDescriptors:array<f32>;
@group(0) @binding(5) var<storage,read> planetRayGeometry:array<f32>;
struct PlanetMeshSceneHit { surface: vec4f, chunk: i32 }
fn planetMeshLeafQueryTriangle(ro: vec3f, rd: vec3f, v0: vec3f, v1: vec3f, v2: vec3f) -> vec4f {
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

fn planetMeshLeafQuery(ro: vec3f, rd: vec3f, maxDist: f32, nodes: i32, triBase: i32, stopOnHit: bool) -> vec4f {
  var node = 0;
  var best = maxDist;
  var bestInfo = vec4f(-1.0, 0.0, 0.0, -1.0);
  loop {
    if (node >= nodes) { break; }
    let b = triBase - nodes * 8 + node * 8;
    let lo = vec3f(planetRayGeometry[b], planetRayGeometry[b + 1], planetRayGeometry[b + 2]);
    let hi = vec3f(planetRayGeometry[b + 4], planetRayGeometry[b + 5], planetRayGeometry[b + 6]);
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
      node = i32(planetRayGeometry[b + 3]);
      continue;
    }
    let tri = i32(planetRayGeometry[b + 7]);
    if (tri >= 0) {
      let t = triBase + tri * 16;
      let a = vec3f(planetRayGeometry[t], planetRayGeometry[t+1], planetRayGeometry[t+2]);
      let c = vec3f(planetRayGeometry[t+3], planetRayGeometry[t+4], planetRayGeometry[t+5]);
      let d = vec3f(planetRayGeometry[t+6], planetRayGeometry[t+7], planetRayGeometry[t+8]);
      let hit = planetMeshLeafQueryTriangle(ro, rd, a, c, d);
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

fn planetMeshTopQuery(ro: vec3f, rd: vec3f, maxDist: f32, nodes: i32, triBase: i32, stopOnHit: bool) -> PlanetMeshSceneHit {
  var node = 0;
  var best = maxDist;
  var bestInfo = PlanetMeshSceneHit(vec4f(-1.0, 0.0, 0.0, -1.0), -1);
  loop {
    if (node >= nodes) { break; }
    let b = triBase - nodes * 8 + node * 8;
    let lo = vec3f(planetRayNodes[b], planetRayNodes[b + 1], planetRayNodes[b + 2]);
    let hi = vec3f(planetRayNodes[b + 4], planetRayNodes[b + 5], planetRayNodes[b + 6]);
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
      node = i32(planetRayNodes[b + 3]);
      continue;
    }
    let tri = i32(planetRayNodes[b + 7]);
    if (tri >= 0) {
      let m = tri * 8;
      let offset = vec3f(planetRayDescriptors[m], planetRayDescriptors[m+1], planetRayDescriptors[m+2]);
      // Rebase far rays near the conservative chunk entry before computing
      // triangle barycentrics. FMA avoids subtracting large rounded products.
      let guard = max(0.01, abs(near) * 0.000003814697265625);
      let shift = max(0.0, near - guard);
      let localOrigin = fma(rd, vec3f(shift), ro - offset);
      let localHit = planetMeshLeafQuery(localOrigin, rd, best - shift,
        i32(planetRayDescriptors[m+3]), i32(planetRayDescriptors[m+4]), stopOnHit);
      let hit = vec4f(select(-1.0, localHit.x + shift, localHit.x > 0.0), localHit.yzw);
      if (hit.x > 0.0 && hit.x < best) {
        if (stopOnHit) { return PlanetMeshSceneHit(hit, tri); }
        best = hit.x;
        bestInfo = PlanetMeshSceneHit(hit, tri);
      }
    }
    node = node + 1;
  }
  return bestInfo;
}

fn planetMeshSceneQuery(ro: vec3f, rd: vec3f, maxDist: f32, nodes: i32, stopOnHit: bool) -> PlanetMeshSceneHit {
  return planetMeshTopQuery(ro, rd, maxDist, nodes, nodes * 8, stopOnHit);
}

@compute @workgroup_size(32) fn main(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&queries)){return;}
 let q=queries[id.x];
 let nearest=planetMeshSceneQuery(q.origin.xyz,q.direction.xyz,q.origin.w,i32(settings.x),false);
 let anyHit=planetMeshSceneQuery(q.origin.xyz,q.direction.xyz,q.origin.w,i32(settings.x),true);
 results[id.x*2u]=nearest.surface;
 results[id.x*2u+1u]=vec4f(f32(nearest.chunk),1234567.0,f32(id.x),select(0.0,1.0,anyHit.surface.x>0.0));
}
