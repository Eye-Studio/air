// Immutable numerical oracle from dc33e7f7b464f90ce56b5712411eff563c9652dd.
fn characterBvhHit(ro: vec3f, rd: vec3f, maxDist: f32, nodes: i32, triBase: i32) -> f32 {
  var node = 0;
  var best = maxDist;
  var found = false;
  loop {
    if (node >= nodes) { break; }
    let b = triBase - nodes * 8 + node * 8;
    var near = 0.001;
    var far = best;
    var overlap = true;
    for (var axis = 0; axis < 3; axis = axis + 1) {
      let lo = characterTris[b + axis];
      let hi = characterTris[b + 4 + axis];
      if (abs(rd[axis]) < 1e-20) {
        overlap = overlap && ro[axis] >= lo && ro[axis] <= hi;
      } else {
        let t0 = (lo - ro[axis]) / rd[axis];
        let t1 = (hi - ro[axis]) / rd[axis];
        near = max(near, min(t0, t1));
        far = min(far, max(t0, t1));
      }
    }
    if (!overlap || near > far) {
      node = i32(characterTris[b + 3]);
      continue;
    }
    let tri = i32(characterTris[b + 7]);
    if (tri >= 0) {
      let t = triBase + tri * 16;
      let a = vec3f(characterTris[t], characterTris[t+1], characterTris[t+2]);
      let c = vec3f(characterTris[t+3], characterTris[t+4], characterTris[t+5]);
      let d = vec3f(characterTris[t+6], characterTris[t+7], characterTris[t+8]);
      let hit = intersectTriangle(ro, rd, a, c, d);
      if (hit.x > 0.0 && hit.x < best) { best = hit.x; found = true; }
    }
    node = node + 1;
  }
  return select(-1.0, best, found);
}

fn intersectTriangle(ro: vec3f, rd: vec3f, v0: vec3f, v1: vec3f, v2: vec3f) -> vec4f {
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
