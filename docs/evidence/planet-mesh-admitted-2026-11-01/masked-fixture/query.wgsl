struct Query { relativeMax:vec4f, directionHeader:vec4f, worldOrigin:vec4f }
@group(0) @binding(0) var<storage,read> queries:array<Query>;
@group(0) @binding(1) var<storage,read_write> results:array<vec4f>;
@group(0) @binding(16) var<storage,read> terrainPatch:array<f32>;
fn gravityBodySphereRootMasked(ro:vec3f,rd:vec3f,t:f32)->bool {
 let p=ro+rd*t; return ro.y>9.0 || (p.z<1.5 && p.x>0.125);
}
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

fn planetMeshLeafQuery(ro: vec3f, rd: vec3f, maxDist: f32, nodes: i32, triBase: i32, geometryBase: i32, maskOrigin: vec3f, maskShift: f32, stopOnHit: bool) -> vec4f {
  var node = 0;
  var best = maxDist;
  var bestInfo = vec4f(-1.0, 0.0, 0.0, -1.0);
  loop {
    if (node >= nodes) { break; }
    let b = triBase - nodes * 8 + node * 8;
    let lo = vec3f(terrainPatch[geometryBase + (b)], terrainPatch[geometryBase + (b + 1)], terrainPatch[geometryBase + (b + 2)]);
    let hi = vec3f(terrainPatch[geometryBase + (b + 4)], terrainPatch[geometryBase + (b + 5)], terrainPatch[geometryBase + (b + 6)]);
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
      node = i32(terrainPatch[geometryBase + (b + 3)]);
      continue;
    }
    let tri = i32(terrainPatch[geometryBase + (b + 7)]);
    if (tri >= 0) {
      let t = triBase + tri * 16;
      let a = vec3f(terrainPatch[geometryBase + (t)], terrainPatch[geometryBase + (t+1)], terrainPatch[geometryBase + (t+2)]);
      let c = vec3f(terrainPatch[geometryBase + (t+3)], terrainPatch[geometryBase + (t+4)], terrainPatch[geometryBase + (t+5)]);
      let d = vec3f(terrainPatch[geometryBase + (t+6)], terrainPatch[geometryBase + (t+7)], terrainPatch[geometryBase + (t+8)]);
      let hit = planetMeshLeafQueryTriangle(ro, rd, a, c, d);
      if (hit.x > 0.0 && hit.x < best && hit.x + maskShift > 0.01
          && !gravityBodySphereRootMasked(maskOrigin, rd, hit.x + maskShift)) {
        if (stopOnHit) { return vec4f(hit.xyz, f32(tri)); }
        best = hit.x;
        bestInfo = vec4f(hit.xyz, f32(tri));
      }
    }
    node = node + 1;
  }
  return bestInfo;
}

fn planetMeshTopQuery(ro: vec3f, rd: vec3f, maxDist: f32, nodes: i32, triBase: i32, header: i32, maskOrigin: vec3f, stopOnHit: bool) -> PlanetMeshSceneHit {
  let nodeBase = i32(terrainPatch[header+5]);
  let descriptorBase = i32(terrainPatch[header+6]);
  let geometryBase = i32(terrainPatch[header+7]);
  var node = 0;
  var best = maxDist;
  var bestInfo = PlanetMeshSceneHit(vec4f(-1.0, 0.0, 0.0, -1.0), -1);
  loop {
    if (node >= nodes) { break; }
    let b = triBase - nodes * 8 + node * 8;
    let lo = vec3f(terrainPatch[nodeBase + (b)], terrainPatch[nodeBase + (b + 1)], terrainPatch[nodeBase + (b + 2)]);
    let hi = vec3f(terrainPatch[nodeBase + (b + 4)], terrainPatch[nodeBase + (b + 5)], terrainPatch[nodeBase + (b + 6)]);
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
      node = i32(terrainPatch[nodeBase + (b + 3)]);
      continue;
    }
    let tri = i32(terrainPatch[nodeBase + (b + 7)]);
    if (tri >= 0) {
      let m = tri * 8;
      let offset = vec3f(terrainPatch[descriptorBase + (m)], terrainPatch[descriptorBase + (m+1)], terrainPatch[descriptorBase + (m+2)]);
      // Rebase far rays near the conservative chunk entry before computing
      // triangle barycentrics. FMA avoids subtracting large rounded products.
      let guard = max(0.01, abs(near) * 0.000003814697265625);
      let shift = max(0.0, near - guard);
      let localOrigin = fma(rd, vec3f(shift), ro - offset);
      let localHit = planetMeshLeafQuery(localOrigin, rd, best - shift,
        i32(terrainPatch[descriptorBase + (m+3)]), i32(terrainPatch[descriptorBase + (m+4)]), geometryBase, maskOrigin, shift, stopOnHit);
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


fn planetAggregateInteger(value: f32, low: i32, high: i32) -> bool {
  return value >= f32(low) && value <= f32(high) && floor(value) == value;
}
fn planetMeshAggregateQuery(ro: vec3f, rd: vec3f, maxDist: f32, header: i32, maskOrigin: vec3f, stopOnHit: bool) -> PlanetMeshSceneHit {
  let miss = PlanetMeshSceneHit(vec4f(-1.0,0.0,0.0,-1.0),-1);
  let size = i32(min(arrayLength(&terrainPatch),16777215u));
  if (header < 16 || header > size-16 || header%64 != 0) { return miss; }
  if (terrainPatch[header] != 638217.0 || terrainPatch[header+1] != 1.0
    || !planetAggregateInteger(terrainPatch[header+2],1,16777215)
    || !planetAggregateInteger(terrainPatch[header+3],1,8191)
    || !planetAggregateInteger(terrainPatch[header+4],1,4096)
    || !planetAggregateInteger(terrainPatch[header+5],16,size)
    || !planetAggregateInteger(terrainPatch[header+6],16,size)
    || !planetAggregateInteger(terrainPatch[header+7],16,size)
    || !planetAggregateInteger(terrainPatch[header+8],1,size)
    || !planetAggregateInteger(terrainPatch[header+9],0,2)
    || terrainPatch[header+10] != 16.0 || terrainPatch[header+11] != f32(size)
    || any(vec4f(terrainPatch[header+12],terrainPatch[header+13],terrainPatch[header+14],terrainPatch[header+15]) != vec4f(0.0))) { return miss; }
  let nodes = i32(terrainPatch[header+3]);
  let chunks = i32(terrainPatch[header+4]);
  let nodeBase = i32(terrainPatch[header+5]);
  let descriptorBase = i32(terrainPatch[header+6]);
  let geometryBase = i32(terrainPatch[header+7]);
  let geometryWords = i32(terrainPatch[header+8]);
  let viewSlot = i32(terrainPatch[header+9]);
  let firstView = ((16+63)/64)*64;
  let stride = ((16+nodes*8+chunks*8+63)/64)*64;
  if (nodes != chunks*2-1 || nodeBase != header+16 || descriptorBase != nodeBase+nodes*8
    || header != firstView+viewSlot*stride || geometryBase < header+stride
    || geometryBase > firstView+3*stride || (geometryBase-firstView)%stride != 0
    || geometryBase+geometryWords != size) { return miss; }
  return planetMeshTopQuery(ro,rd,maxDist,nodes,nodes*8,header,maskOrigin,stopOnHit);
}

@compute @workgroup_size(16) fn main(@builtin(global_invocation_id) id:vec3u) {
 if(id.x>=arrayLength(&queries)){return;} let q=queries[id.x];
 let nearest=planetMeshAggregateQuery(q.relativeMax.xyz,q.directionHeader.xyz,q.relativeMax.w,i32(q.directionHeader.w),q.worldOrigin.xyz,false);
 let anyHit=planetMeshAggregateQuery(q.relativeMax.xyz,q.directionHeader.xyz,q.relativeMax.w,i32(q.directionHeader.w),q.worldOrigin.xyz,true);
 results[id.x*2u]=nearest.surface;
 results[id.x*2u+1u]=vec4f(f32(nearest.chunk),1234567.0,f32(id.x),select(0.0,1.0,anyHit.surface.x>0.0));
}
