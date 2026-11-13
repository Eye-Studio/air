/** QA-only ray-aligned edge test inspired by Woop/Benthin/Wald (JCGT2013).
 * No F64 fallback or conservative traversal proof: NOT advertised watertight.
 * https://jcgt.org/published/0002/01/05/ */
export const RAY_ALIGNED_TRIANGLE_CANDIDATE = `fn intersectTriangle(ro: vec3f, rd: vec3f, v0: vec3f, v1: vec3f, v2: vec3f) -> vec4f {
  let ad = abs(rd);
  var kz = 0u;
  if (ad.y > ad.x) { kz = 1u; }
  if (ad.z > ad[kz]) { kz = 2u; }
  if (ad[kz] == 0.0) { return vec4f(-1.0, 0.0, 0.0, 0.0); }
  var kx = (kz + 1u) % 3u;
  var ky = (kx + 1u) % 3u;
  if (rd[kz] < 0.0) { let swap = kx; kx = ky; ky = swap; }
  let sx = rd[kx] / rd[kz]; let sy = rd[ky] / rd[kz];
  let a = v0 - ro; let b = v1 - ro; let c = v2 - ro;
  let ax = a[kx] - sx * a[kz]; let ay = a[ky] - sy * a[kz];
  let bx = b[kx] - sx * b[kz]; let by = b[ky] - sy * b[kz];
  let cx = c[kx] - sx * c[kz]; let cy = c[ky] - sy * c[kz];
  let u = cx * by - cy * bx;
  let v = ax * cy - ay * cx;
  let w = bx * ay - by * ax;
  if ((min(u, min(v, w)) < 0.0) && (max(u, max(v, w)) > 0.0)) {
    return vec4f(-1.0, 0.0, 0.0, 0.0);
  }
  let det = u + v + w;
  if (det == 0.0) { return vec4f(-1.0, 0.0, 0.0, 0.0); }
  let t = (u * a[kz] + v * b[kz] + w * c[kz]) / (det * rd[kz]);
  if (t <= 0.001) { return vec4f(-1.0, 0.0, 0.0, 0.0); }
  return vec4f(t, v / det, w / det, 1.0);
}`;
