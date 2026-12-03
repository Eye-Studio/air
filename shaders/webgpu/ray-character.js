(function () {
  /** Default monolithic ray chunk; must stay byte-identical unless legacy traversal changes. */
  function createRayCharacterWGSL() {
    return RAY_CHARACTER_LEGACY_WGSL;
  }

  const CHARACTER_INDEXED_SHADOW_BVH_ROUTING = [
    {
      marker: 'fn characterBvhQuery(ro: vec3f, rd: vec3f, maxDist: f32, nodes: i32, triBase: i32, stopOnHit: bool) -> f32 {\n',
      body: '  if (charIndexedShadowBvhActive()) {\n'
        + '    return indexedCharacterBvhQuery(ro, rd, maxDist, nodes, stopOnHit);\n'
        + '  }\n',
    },
    {
      marker: 'fn characterBvhLineVisibilityFast(ro: vec3f, a: vec3f, b: vec3f,\n    nodes: i32, base: i32, physicalRadius: f32) -> f32 {\n',
      body: '  if (charIndexedShadowBvhActive()) {\n'
        + '    return indexedCharacterBvhLineVisibilityFast(ro, a, b, nodes, physicalRadius);\n'
        + '  }\n',
    },
    {
      marker: 'fn characterBvhLineVisibility(ro: vec3f, a: vec3f, b: vec3f,\n    nodes: i32, base: i32, physicalRadius: f32) -> f32 {\n',
      body: '  if (charIndexedShadowBvhActive()) {\n'
        + '    return indexedCharacterBvhLineVisibility(ro, a, b, nodes, physicalRadius);\n'
        + '  }\n',
    },
  ];

  function applyIndexedShadowBvhRouting(legacyWgsl) {
    let routed = legacyWgsl;
    for (const { marker, body } of CHARACTER_INDEXED_SHADOW_BVH_ROUTING) {
      if (!routed.includes(marker)) {
        throw new Error(`Indexed shadow BVH routing: missing marker ${marker.trim()}`);
      }
      routed = routed.replace(marker, marker + body);
    }
    return routed;
  }

  /**
   * Opt-in QA / future native indexed shadow BVH helpers. Reuses characterTris only (no new binds).
   * Layout (f32 word offsets from buffer base):
   *   [0]=1.0 tag, [1]=nodeCount, [2]=vertexCount, [3]=-triCount (negative exact),
   *   [4]=nodeAabbBase, [5]=renderRelBase, [6]=escapeBase, [7]=leafTriBase, [8]=indicesBase
   * Dynamic: 6 f32/node AABB (lo.xyz, hi.xyz), then 3 f32/vertex render-relative positions.
   * Static suffix: escape + leafTri as explicit f32 words; triangle corners as bitcast<u32>(characterTris[·]).
   */
  function createRayCharacterIndexedShadowBvhWGSL() {
    return applyIndexedShadowBvhRouting(RAY_CHARACTER_LEGACY_WGSL) + RAY_CHARACTER_INDEXED_SHADOW_BVH_WGSL;
  }

  /** Indexed query + line helpers only (GPU oracle extracts this slice). */
  function createRayCharacterIndexedShadowBvhQueryWGSL() {
    return RAY_CHARACTER_INDEXED_SHADOW_BVH_WGSL;
  }

  const RAY_CHARACTER_LEGACY_WGSL = `
fn charTriPos(tri: i32, slot: i32) -> vec3f {
  let b = tri * 16 + slot * 3;
  return vec3f(characterTris[b + 0], characterTris[b + 1], characterTris[b + 2]);
}

fn charTriUv(tri: i32, slot: i32) -> vec2f {
  let b = tri * 16 + 9 + slot * 2;
  return vec2f(characterTris[b + 0], characterTris[b + 1]);
}

fn useCharacterShadowFallback() -> bool {
  return characterCapsuleCount() <= 0 && characterTriCount() <= 0 && u.characterShadow.w > 0.0;
}

fn charCapsuleA(index: i32) -> vec3f {
  let b = characterCapsuleBase() + index * 8;
  return vec3f(characterTris[b + 0], characterTris[b + 1], characterTris[b + 2]);
}

fn charCapsuleB(index: i32) -> vec3f {
  let b = characterCapsuleBase() + index * 8;
  return vec3f(characterTris[b + 4], characterTris[b + 5], characterTris[b + 6]);
}

fn charCapsuleRadius(index: i32) -> f32 {
  let b = characterCapsuleBase() + index * 8;
  return characterTris[b + 3];
}

fn characterShadowUpDir() -> vec3f {
  if (uUseLabMaterials() > 0.5 || uGravityBodyRadius() <= 0.5) {
    return vec3f(0.0, 1.0, 0.0);
  }
  let centerWorld = u.characterShadow.xyz + uRenderOrigin();
  let up = centerWorld - uBodyCenter();
  let upLen = length(up);
  if (upLen <= 1.0e-5) {
    return vec3f(0.0, 1.0, 0.0);
  }
  return up / upLen;
}

// Clip emitter parameter t against h0 + t * dh >= 0.
fn characterClipEmitter(interval: vec2f, h0: f32, dh: f32) -> vec2f {
  if (abs(dh) < 1e-20) {
    return select(vec2f(1.0, 0.0), interval, h0 >= 0.0);
  }
  let t = -h0 / dh;
  if (dh > 0.0) { return vec2f(max(interval.x, t), interval.y); }
  return vec2f(interval.x, min(interval.y, t));
}

// Exact blocked interval of a zero-width segment emitter. The three cone
// planes bound the projected triangle; the fourth rejects emitters before it.
fn characterTriangleEmitterInterval(ro: vec3f, a: vec3f, b: vec3f,
    v0: vec3f, v1: vec3f, v2: vec3f) -> vec2f {
  let q0 = v0 - ro;
  let q1 = v1 - ro;
  let q2 = v2 - ro;
  var face = cross(v1 - v0, v2 - v0);
  var depth = dot(face, q0);
  let faceLength = length(face);
  if (faceLength < 1e-20 || abs(depth) <= faceLength * 0.001) {
    return vec2f(1.0, 0.0);
  }
  let orientation = select(-1.0, 1.0, depth > 0.0);
  face = face * orientation;
  depth = depth * orientation;
  let start = a - ro;
  let delta = b - a;
  var interval = vec2f(0.0, 1.0);
  let n0 = cross(q0, q1) * orientation;
  let n1 = cross(q1, q2) * orientation;
  let n2 = cross(q2, q0) * orientation;
  interval = characterClipEmitter(interval, dot(n0, start), dot(n0, delta));
  interval = characterClipEmitter(interval, dot(n1, start), dot(n1, delta));
  interval = characterClipEmitter(interval, dot(n2, start), dot(n2, delta));
  interval = characterClipEmitter(interval, dot(face, start) - depth, dot(face, delta));
  return interval;
}

fn characterEmitterBoundsOverlap(ro: vec3f, a: vec3f, b: vec3f, index: i32) -> bool {
  let lo = vec3f(characterTris[index], characterTris[index+1], characterTris[index+2]);
  let hi = vec3f(characterTris[index+4], characterTris[index+5], characterTris[index+6]);
  if (any(hi < min(ro, min(a, b))) || any(lo > max(ro, max(a, b)))) { return false; }
  let center = (lo + hi) * 0.5;
  let extent = (hi - lo) * 0.5 + vec3f(0.00001);
  let plane = cross(a - ro, b - ro);
  if (abs(dot(plane, center - ro)) > dot(abs(plane), extent)) { return false; }
  let edges = array<vec3f, 3>(a-ro, b-a, ro-b);
  let starts = array<vec3f, 3>(ro, a, b);
  for (var i = 0; i < 3; i++) {
    let inward = cross(plane, edges[i]);
    if (dot(inward, center-starts[i]) + dot(abs(inward), extent) < 0.0) { return false; }
  }
  return true;
}

fn characterNodeEmitterInterval(ro: vec3f, a: vec3f, b: vec3f, tri: i32, base: i32) -> vec2f {
  let t = base + tri * 16;
  return characterTriangleEmitterInterval(ro, a, b,
    vec3f(characterTris[t], characterTris[t+1], characterTris[t+2]),
    vec3f(characterTris[t+3], characterTris[t+4], characterTris[t+5]),
    vec3f(characterTris[t+6], characterTris[t+7], characterTris[t+8]));
}

// Conservative emitter-space projection of an AABB. A branch can be skipped
// only when this entire range is already covered by actual triangle intervals.
fn characterProjectEmitterBounds(ro: vec3f, axis: vec3f, perp: vec3f,
    x0: f32, lineLength: f32, lo: vec3f, hi: vec3f) -> vec2f {
  let center = (lo+hi)*0.5-ro;
  let extent = (hi-lo)*0.5+vec3f(0.00001);
  let depth = dot(center,perp);
  let radius = dot(extent,abs(perp));
  let near = depth-radius;
  let far = depth+radius;
  let height2 = dot(perp,perp);
  if (near <= 0.000001 || height2 < 1e-10) { return vec2f(0.0,1.0); }
  let x = dot(center,axis);
  let dx = dot(extent,abs(axis));
  let limits = vec4f((x-dx)/near,(x-dx)/far,(x+dx)/near,(x+dx)/far);
  let lower = min(min(limits.x,limits.y),min(limits.z,limits.w));
  let upper = max(max(limits.x,limits.y),max(limits.z,limits.w));
  return clamp((vec2f(lower,upper)*height2-vec2f(x0))/lineLength + vec2f(-0.000002,0.000002),vec2f(0.0),vec2f(1.0));
}

fn characterEmitterBoundsInterval(ro: vec3f, axis: vec3f, perp: vec3f,
    x0: f32, lineLength: f32, index: i32) -> vec2f {
  let lo = vec3f(characterTris[index], characterTris[index+1], characterTris[index+2]);
  let hi = vec3f(characterTris[index+4], characterTris[index+5], characterTris[index+6]);
  return characterProjectEmitterBounds(ro,axis,perp,x0,lineLength,lo,hi);
}

fn characterEmitterWeight(interval: vec2f, x0: f32, lineLength: f32, distance: f32) -> f32 {
  return atan((x0 + lineLength * interval.y) / distance) -
    atan((x0 + lineLength * interval.x) / distance);
}

// Integrates the blocked part of the existing inverse-square line irradiance.
// This is a center-line emitter, not a finite-radius cylinder area integral.
const CHARACTER_LINE_COVERAGE_CULL = true;
fn characterBvhLineVisibilityFast(ro: vec3f, a: vec3f, b: vec3f,
    nodes: i32, base: i32, physicalRadius: f32) -> f32 {
  let delta = b - a;
  let lineLength = length(delta);
  if (lineLength < 0.00001) {
    let d = length(a - ro);
    if (d <= 0.001) { return 1.0; }
    return select(1.0, 0.0, characterBvhHit(ro, (a-ro)/d, d, nodes, base) > 0.0);
  }
  let axis = delta / lineLength;
  let ap = a - ro;
  let x0 = dot(ap, axis);
  let distance = sqrt(max(dot(ap-axis*x0, ap-axis*x0), max(physicalRadius*physicalRadius, 1e-10)));
  var intervals: array<vec2f, 16>;
  var count = 0;
  var node = 0;
  loop {
    if (node >= nodes) { break; }
    let index = base - nodes * 8 + node * 8;
    if (!characterEmitterBoundsOverlap(ro, a, b, index)) {
      node = i32(characterTris[index+3]); continue;
    }
    let tri = i32(characterTris[index+7]);
    if (CHARACTER_LINE_COVERAGE_CULL && count > 0 && tri < 0) {
      let projected = characterEmitterBoundsInterval(ro,axis,ap-axis*x0,x0,lineLength,index);
      var covered = false;
      for (var i = 0; i < count; i++) {
        covered = covered || (projected.x >= intervals[i].x && projected.y <= intervals[i].y);
      }
      if (covered) { node = i32(characterTris[index+3]); continue; }
    }
    if (tri >= 0) {
      var interval = characterNodeEmitterInterval(ro, a, b, tri, base);
      if (interval.y > interval.x) {
        var i = 0;
        loop {
          if (i >= count) { break; }
          let other = intervals[i];
          // Adjacent triangles can disagree by a few f32 ULPs at shared edges.
          if (interval.x <= other.y + 0.000001 && interval.y + 0.000001 >= other.x) {
            interval = vec2f(min(interval.x, other.x), max(interval.y, other.y));
            count--;
            intervals[i] = intervals[count];
          } else { i++; }
        }
        if (count == 16) {
          return -1.0;
        }
        intervals[count] = interval;
        count++;
      }
    }
    node++;
  }
  var covered = 0.0;
  for (var i = 0; i < count; i++) {
    covered += characterEmitterWeight(intervals[i], x0, lineLength, distance);
  }
  return clamp(1.0 - covered / max(characterEmitterWeight(vec2f(0.0, 1.0), x0, lineLength, distance), 1e-20), 0.0, 1.0);
}

// Not wired into scene lighting yet: full-mesh probe passes, but per-pixel cost
// exceeds the real-time budget. See docs/platform-parity-goal.md before enabling.
fn characterBvhLineVisibility(ro: vec3f, a: vec3f, b: vec3f,
    nodes: i32, base: i32, physicalRadius: f32) -> f32 {
  let fast = characterBvhLineVisibilityFast(ro, a, b, nodes, base, physicalRadius);
  if (fast >= 0.0) { return fast; }
  let lineLength = length(b-a);
  let axis = (b-a) / lineLength;
  let ap = a-ro;
  let x0 = dot(ap, axis);
  let distance = sqrt(max(dot(ap-axis*x0, ap-axis*x0), max(physicalRadius*physicalRadius, 1e-10)));
  // Overflow subdivides the emitter, not the mesh. Every interval is retained;
  // narrower fan bounds also prune geometry that caused the overflow.
  var pending: array<vec2f, 24>;
  pending[0] = vec2f(0.5, 1.0);
  pending[1] = vec2f(0.0, 0.5);
  var count = 2;
  var visible = 0.0;
  loop {
    if (count == 0) { break; }
    count--;
    let interval = pending[count];
    let start = a + (b-a)*interval.x;
    let end = a + (b-a)*interval.y;
    let value = characterBvhLineVisibilityFast(ro,start,end,nodes,base,physicalRadius);
    if (value >= 0.0) {
      visible += value * characterEmitterWeight(interval,x0,lineLength,distance);
    } else if (interval.y-interval.x <= 0.000001) {
      // At f32 edge tolerance, resolve the tiny remaining measure by its center.
      // Binary subdivision reaches this after 20 levels, below the stack bound.
      let toLight = (start+end)*0.5-ro;
      let d = length(toLight);
      if (d <= 0.001 || characterBvhHit(ro,toLight/max(d,0.001),d,nodes,base)<0.0) {
        visible += characterEmitterWeight(interval,x0,lineLength,distance);
      }
    } else {
      let middle = (interval.x+interval.y)*0.5;
      pending[count] = vec2f(middle,interval.y);
      pending[count+1] = vec2f(interval.x,middle);
      count+=2;
    }
  }
  return clamp(visible/max(characterEmitterWeight(vec2f(0.0,1.0),x0,lineLength,distance),1e-20),0.0,1.0);
}

// Stackless preorder nodes: lo.xyz, escape, hi.xyz, triangle (-1 for internal).
// Bounds and triangle vertices are in the same camera-relative space as rays.
fn characterBvhQuery(ro: vec3f, rd: vec3f, maxDist: f32, nodes: i32, triBase: i32, stopOnHit: bool) -> f32 {
  var node = 0;
  var best = maxDist;
  var found = false;
  loop {
    if (node >= nodes) { break; }
    let b = triBase - nodes * 8 + node * 8;
    let lo = vec3f(characterTris[b], characterTris[b + 1], characterTris[b + 2]);
    let hi = vec3f(characterTris[b + 4], characterTris[b + 5], characterTris[b + 6]);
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
      if (hit.x > 0.0 && hit.x < best) {
        if (stopOnHit) { return hit.x; }
        best = hit.x;
        found = true;
      }
    }
    node = node + 1;
  }
  return select(-1.0, best, found);
}

fn characterBvhHit(ro: vec3f, rd: vec3f, maxDist: f32, nodes: i32, triBase: i32) -> f32 {
  return characterBvhQuery(ro, rd, maxDist, nodes, triBase, false);
}

fn characterShadowHitDistance(ro: vec3f, rd: vec3f, maxDist: f32) -> f32 {
  if (u.labMaterialParams.z < -0.5) {
    return characterBvhHit(ro, rd, maxDist, i32(-u.labMaterialParams.z), i32(u.labMaterialParams.w));
  }
  let capsuleCount = characterCapsuleCount();
  if (capsuleCount > 0) {
    var best = -1.0;
    for (var i = 0; i < capsuleCount; i = i + 1) {
      let t = intersectCapsule(ro, rd, charCapsuleA(i), charCapsuleB(i), charCapsuleRadius(i));
      if (t > 0.0 && t < maxDist && (best < 0.0 || t < best)) {
        best = t;
      }
    }
    return best;
  }
  if (!useCharacterShadowFallback()) {
    return -1.0;
  }
  let radius = u.characterShadow.w;
  let up = characterShadowUpDir();
  let halfSegment = radius * 3.0;
  let a = u.characterShadow.xyz - up * halfSegment;
  let b = u.characterShadow.xyz + up * halfSegment;
  let t = intersectCapsule(ro, rd, a, b, radius);
  if (t > 0.0 && t < maxDist) {
    return t;
  }
  return -1.0;
}

fn characterShadowBlocked(ro: vec3f, rd: vec3f, maxDist: f32) -> bool {
  if (u.labMaterialParams.z < -0.5) {
    return characterBvhQuery(ro, rd, maxDist, i32(-u.labMaterialParams.z), i32(u.labMaterialParams.w), true) > 0.0;
  }
  return characterShadowHitDistance(ro, rd, maxDist) > 0.0;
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

fn applyCharacterNormal(n: vec3f, uv: vec2f, p0: vec3f, p1: vec3f, p2: vec3f,
                        uv0: vec2f, uv1: vec2f, uv2: vec2f) -> vec3f {
  let rawMapN = textureSampleLevel(characterNormalMap, groundSampler, uv, 0.0).rgb * 2.0 - 1.0;
  let mapN = normalize(vec3f(rawMapN.x * 2.0, rawMapN.y * 2.0, rawMapN.z));
  // Derive the authored tangent frame from the posed triangle and its UVs.
  let px = p1 - p0;
  let py = p2 - p0;
  let ux = uv1 - uv0;
  let uy = uv2 - uv0;
  let uvScale = max(length(ux), length(uy));
  let pScale = max(length(px), length(py));
  if (uvScale < 1e-20 || pScale < 1e-20) { return n; }
  let dx = ux / uvScale;
  let dy = uy / uvScale;
  let det = dx.x * dy.y - dx.y * dy.x;
  if (abs(det) < 1e-6) { return n; }
  let tx = px / pScale;
  let ty = py / pScale;
  let tangent = (tx * dy.y - ty * dx.y) * sign(det);
  let bitangent = (ty * dx.x - tx * dy.x) * sign(det);
  let projected = tangent - n * dot(n, tangent);
  if (dot(projected, projected) < 1e-12) { return n; }
  let t = normalize(projected);
  let crossB = cross(n, t);
  let handedness = dot(crossB, bitangent);
  if (abs(handedness) < 1e-8) { return n; }
  let b = crossB * sign(handedness);
  return normalize(t * mapN.x + b * mapN.y + n * mapN.z);
}

fn traceCharacter(ro: vec3f, rd: vec3f) -> Hit {
  var hit = makeHit();
  let count = characterTriCount();
  if (count <= 0) {
    return hit;
  }
  for (var i = 0; i < count; i = i + 1) {
    let v0 = charTriPos(i, 0);
    let v1 = charTriPos(i, 1);
    let v2 = charTriPos(i, 2);
    let triHit = intersectTriangle(ro, rd, v0, v1, v2);
    if (triHit.x > 0.0 && (hit.t < 0.0 || triHit.x < hit.t)) {
      let w = 1.0 - triHit.y - triHit.z;
      let uv0 = charTriUv(i, 0);
      let uv1 = charTriUv(i, 1);
      let uv2 = charTriUv(i, 2);
      let uv = uv0 * w + uv1 * triHit.y + uv2 * triHit.z;
      let e1 = v1 - v0;
      let e2 = v2 - v0;
      var n = normalize(cross(e1, e2));
      if (dot(n, rd) > 0.0) {
        n = -n;
      }
      n = applyCharacterNormal(n, uv, v0, v1, v2, uv0, uv1, uv2);
      let rawAlbedo = textureSampleLevel(characterColorMap, groundSampler, uv, 0.0).rgb;
      let roughness = clamp(textureSampleLevel(characterRoughnessMap, groundSampler, uv, 0.0).r, 0.04, 1.0);
      let albedoLuma = dot(rawAlbedo, vec3f(0.299, 0.587, 0.114));
      let darkMask = 1.0 - smoothstep(0.12, 0.30, albedoLuma);
      let glassMask = 1.0 - smoothstep(0.08, 0.28, roughness);
      let visorMask = darkMask * glassMask;
      let rawMapN = textureSampleLevel(characterNormalMap, groundSampler, uv, 0.0).rgb * 2.0 - 1.0;
      let relief = clamp(1.0 - rawMapN.z, 0.0, 1.0);
      let seamShade = clamp((0.66 - roughness) * 0.58 + relief * 0.18, 0.0, 0.22);
      let albedo = clamp(rawAlbedo * vec3f(0.985, 0.988, 0.995) * (1.0 - seamShade), vec3f(0.0), vec3f(1.0));
      hit.t = triHit.x;
      hit.normal = n;
      hit.color = albedo;
      // Encode authored visor weight without changing the Hit/buffer layout.
      hit.reflectivity = mix(0.03, 0.04, visorMask);
      hit.roughness = mix(0.10, clamp(0.70 + roughness * 0.18, 0.70, 0.90), 1.0 - visorMask);
      hit.emission = 0.0;
      hit.isGravityBody = 0.0;
      hit.isCharacter = 1.0;
      hit.isRing = 0.0;
      hit.uv = uv;
      hit.sphereId = -1.0;
    }
  }
  return hit;
}
`;

  const RAY_CHARACTER_INDEXED_SHADOW_BVH_WGSL = `
const CHARACTER_INDEXED_SHADOW_BVH_TAG: f32 = 1.0;

fn charIndexedShadowBvhHeader(word: u32) -> f32 {
  return characterTris[word];
}

fn charIndexedShadowBvhActive() -> bool {
  return charIndexedShadowBvhHeader(0u) == CHARACTER_INDEXED_SHADOW_BVH_TAG
    && charIndexedShadowBvhHeader(3u) < 0.0;
}

fn charIndexedNodeAabbBase() -> u32 {
  return u32(charIndexedShadowBvhHeader(4u));
}

fn charIndexedRenderRelBase() -> u32 {
  return u32(charIndexedShadowBvhHeader(5u));
}

fn charIndexedEscapeBase() -> u32 {
  return u32(charIndexedShadowBvhHeader(6u));
}

fn charIndexedLeafTriBase() -> u32 {
  return u32(charIndexedShadowBvhHeader(7u));
}

fn charIndexedIndicesBase() -> u32 {
  return u32(charIndexedShadowBvhHeader(8u));
}

fn charIndexedNodeLo(node: i32) -> vec3f {
  let b = charIndexedNodeAabbBase() + u32(node) * 6u;
  return vec3f(characterTris[b], characterTris[b + 1u], characterTris[b + 2u]);
}

fn charIndexedNodeHi(node: i32) -> vec3f {
  let b = charIndexedNodeAabbBase() + u32(node) * 6u + 3u;
  return vec3f(characterTris[b], characterTris[b + 1u], characterTris[b + 2u]);
}

fn charIndexedNodeEscape(node: i32) -> i32 {
  let b = charIndexedEscapeBase() + u32(node);
  return i32(characterTris[b]);
}

fn charIndexedNodeLeafTri(node: i32) -> i32 {
  let b = charIndexedLeafTriBase() + u32(node);
  return i32(characterTris[b]);
}

fn charIndexedTriCornerIndex(tri: i32, corner: u32) -> u32 {
  let b = charIndexedIndicesBase() + u32(tri) * 3u + corner;
  return bitcast<u32>(characterTris[b]);
}

fn charIndexedRenderRelPos(vertexIndex: u32) -> vec3f {
  let b = charIndexedRenderRelBase() + vertexIndex * 3u;
  return vec3f(characterTris[b], characterTris[b + 1u], characterTris[b + 2u]);
}

fn charIndexedNodeEmitterInterval(ro: vec3f, a: vec3f, b: vec3f, tri: i32) -> vec2f {
  let i0 = charIndexedTriCornerIndex(tri, 0u);
  let i1 = charIndexedTriCornerIndex(tri, 1u);
  let i2 = charIndexedTriCornerIndex(tri, 2u);
  return characterTriangleEmitterInterval(
    ro, a, b,
    charIndexedRenderRelPos(i0), charIndexedRenderRelPos(i1), charIndexedRenderRelPos(i2));
}

fn charIndexedEmitterBoundsOverlap(ro: vec3f, a: vec3f, b: vec3f, node: i32) -> bool {
  let lo = charIndexedNodeLo(node);
  let hi = charIndexedNodeHi(node);
  if (any(hi < min(ro, min(a, b))) || any(lo > max(ro, max(a, b)))) { return false; }
  let center = (lo + hi) * 0.5;
  let extent = (hi - lo) * 0.5 + vec3f(0.00001);
  let plane = cross(a - ro, b - ro);
  if (abs(dot(plane, center - ro)) > dot(abs(plane), extent)) { return false; }
  let edges = array<vec3f, 3>(a-ro, b-a, ro-b);
  let starts = array<vec3f, 3>(ro, a, b);
  for (var i = 0; i < 3; i++) {
    let inward = cross(plane, edges[i]);
    if (dot(inward, center-starts[i]) + dot(abs(inward), extent) < 0.0) { return false; }
  }
  return true;
}

fn charIndexedEmitterBoundsInterval(ro: vec3f, axis: vec3f, perp: vec3f,
    x0: f32, lineLength: f32, node: i32) -> vec2f {
  return characterProjectEmitterBounds(ro, axis, perp, x0, lineLength,
    charIndexedNodeLo(node), charIndexedNodeHi(node));
}

fn indexedCharacterBvhQuery(ro: vec3f, rd: vec3f, maxDist: f32, nodes: i32, stopOnHit: bool) -> f32 {
  var node = 0;
  var best = maxDist;
  var found = false;
  loop {
    if (node >= nodes) { break; }
    let lo = charIndexedNodeLo(node);
    let hi = charIndexedNodeHi(node);
    let parallel = abs(rd) < vec3f(1e-20);
    let denominator = select(rd, vec3f(1.0), parallel);
    let t0 = (lo - ro) / denominator;
    let t1 = (hi - ro) / denominator;
    let lower = select(min(t0, t1), vec3f(0.001), parallel);
    let upper = select(max(t0, t1), vec3f(best), parallel);
    let near = max(0.001, max(lower.x, max(lower.y, lower.z)));
    let far = min(best, min(upper.x, min(upper.y, upper.z)));
    let overlap = !any(parallel & ((ro < lo) | (ro > hi)));
    if (!overlap || near > far) {
      node = charIndexedNodeEscape(node);
      continue;
    }
    let tri = charIndexedNodeLeafTri(node);
    if (tri >= 0) {
      let i0 = charIndexedTriCornerIndex(tri, 0u);
      let i1 = charIndexedTriCornerIndex(tri, 1u);
      let i2 = charIndexedTriCornerIndex(tri, 2u);
      let a = charIndexedRenderRelPos(i0);
      let c = charIndexedRenderRelPos(i1);
      let d = charIndexedRenderRelPos(i2);
      let hit = intersectTriangle(ro, rd, a, c, d);
      if (hit.x > 0.0 && hit.x < best) {
        if (stopOnHit) { return hit.x; }
        best = hit.x;
        found = true;
      }
    }
    node = node + 1;
  }
  return select(-1.0, best, found);
}

fn indexedCharacterBvhHit(ro: vec3f, rd: vec3f, maxDist: f32, nodes: i32) -> f32 {
  return indexedCharacterBvhQuery(ro, rd, maxDist, nodes, false);
}

fn indexedCharacterBvhLineVisibilityFast(ro: vec3f, a: vec3f, b: vec3f,
    nodes: i32, physicalRadius: f32) -> f32 {
  let delta = b - a;
  let lineLength = length(delta);
  if (lineLength < 0.00001) {
    let d = length(a - ro);
    if (d <= 0.001) { return 1.0; }
    return select(1.0, 0.0, indexedCharacterBvhHit(ro, (a-ro)/d, d, nodes) > 0.0);
  }
  let axis = delta / lineLength;
  let ap = a - ro;
  let x0 = dot(ap, axis);
  let distance = sqrt(max(dot(ap-axis*x0, ap-axis*x0), max(physicalRadius*physicalRadius, 1e-10)));
  var intervals: array<vec2f, 16>;
  var count = 0;
  var node = 0;
  loop {
    if (node >= nodes) { break; }
    if (!charIndexedEmitterBoundsOverlap(ro, a, b, node)) {
      node = charIndexedNodeEscape(node); continue;
    }
    let tri = charIndexedNodeLeafTri(node);
    if (CHARACTER_LINE_COVERAGE_CULL && count > 0 && tri < 0) {
      let projected = charIndexedEmitterBoundsInterval(ro,axis,ap-axis*x0,x0,lineLength,node);
      var covered = false;
      for (var i = 0; i < count; i++) {
        covered = covered || (projected.x >= intervals[i].x && projected.y <= intervals[i].y);
      }
      if (covered) { node = charIndexedNodeEscape(node); continue; }
    }
    if (tri >= 0) {
      var interval = charIndexedNodeEmitterInterval(ro, a, b, tri);
      if (interval.y > interval.x) {
        var i = 0;
        loop {
          if (i >= count) { break; }
          let other = intervals[i];
          if (interval.x <= other.y + 0.000001 && interval.y + 0.000001 >= other.x) {
            interval = vec2f(min(interval.x, other.x), max(interval.y, other.y));
            count--;
            intervals[i] = intervals[count];
          } else { i++; }
        }
        if (count == 16) {
          return -1.0;
        }
        intervals[count] = interval;
        count++;
      }
    }
    node++;
  }
  var covered = 0.0;
  for (var i = 0; i < count; i++) {
    covered += characterEmitterWeight(intervals[i], x0, lineLength, distance);
  }
  return clamp(1.0 - covered / max(characterEmitterWeight(vec2f(0.0, 1.0), x0, lineLength, distance), 1e-20), 0.0, 1.0);
}

fn indexedCharacterBvhLineVisibility(ro: vec3f, a: vec3f, b: vec3f,
    nodes: i32, physicalRadius: f32) -> f32 {
  let fast = indexedCharacterBvhLineVisibilityFast(ro, a, b, nodes, physicalRadius);
  if (fast >= 0.0) { return fast; }
  let lineLength = length(b-a);
  let axis = (b-a) / lineLength;
  let ap = a-ro;
  let x0 = dot(ap, axis);
  let distance = sqrt(max(dot(ap-axis*x0, ap-axis*x0), max(physicalRadius*physicalRadius, 1e-10)));
  var pending: array<vec2f, 24>;
  pending[0] = vec2f(0.5, 1.0);
  pending[1] = vec2f(0.0, 0.5);
  var count = 2;
  var visible = 0.0;
  loop {
    if (count == 0) { break; }
    count--;
    let interval = pending[count];
    let start = a + (b-a)*interval.x;
    let end = a + (b-a)*interval.y;
    let value = indexedCharacterBvhLineVisibilityFast(ro,start,end,nodes,physicalRadius);
    if (value >= 0.0) {
      visible += value * characterEmitterWeight(interval,x0,lineLength,distance);
    } else if (interval.y-interval.x <= 0.000001) {
      let toLight = (start+end)*0.5-ro;
      let d = length(toLight);
      if (d <= 0.001 || indexedCharacterBvhHit(ro,toLight/max(d,0.001),d,nodes)<0.0) {
        visible += characterEmitterWeight(interval,x0,lineLength,distance);
      }
    } else {
      let middle = (interval.x+interval.y)*0.5;
      pending[count] = vec2f(middle,interval.y);
      pending[count+1] = vec2f(interval.x,middle);
      count+=2;
    }
  }
  return clamp(visible/max(characterEmitterWeight(vec2f(0.0,1.0),x0,lineLength,distance),1e-20),0.0,1.0);
}
`;

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createRayCharacterWGSL,
    createRayCharacterIndexedShadowBvhWGSL,
    createRayCharacterIndexedShadowBvhQueryWGSL,
  });
})();
