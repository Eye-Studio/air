/** Optional approximate screen geometry; never a nearest-world-hit certificate. */
(function () {
  function createSpecularScreenHitWGSL() {
    return `
struct SpecularScreenDepth {
  valid: u32,
  pixel: vec2i,
  delta: f32,
  depth: f32,
};

fn specularScreenFinite(p: vec3f) -> bool {
  return all(p == p) && all(abs(p) < vec3f(1.0e18));
}

fn specularScreenProject(point: vec3f) -> vec3f {
  let invalid = vec3f(-1.0, -1.0, 0.0);
  let dims = textureDimensions(gbufHit0);
  let size = uResolution();
  if (!all(size == size) || !all(size >= vec2f(3.0)) || !all(size < vec2f(1.0e6))
      || !(uEyeOffsetX() >= 0.0 && uEyeOffsetX() < 1.0e6)) { return invalid; }
  let origin = vec2i(i32(uEyeOffsetX()), 0);
  if (any(size < vec2f(3.0)) || origin.x < 0
      || f32(origin.x) != uEyeOffsetX() || f32(origin.x) + size.x > f32(dims.x)
      || size.y > f32(dims.y)) { return invalid; }
  let forward = uCamForward();
  let right = uCamRight();
  let up = uCamUp();
  if (!specularScreenFinite(point) || !specularScreenFinite(forward)
      || !specularScreenFinite(right) || !specularScreenFinite(up)) { return invalid; }
  if (abs(dot(forward, forward) - 1.0) > 0.001 || abs(dot(right, right) - 1.0) > 0.001
      || abs(dot(up, up) - 1.0) > 0.001 || abs(dot(forward, right)) > 0.001
      || abs(dot(forward, up)) > 0.001 || abs(dot(right, up)) > 0.001) { return invalid; }
  let p = point - uCamPos();
  let z = dot(p, forward);
  let scale = tan(radians(uFov()) * 0.5);
  if (!(z > 0.001 && z < 1.0e18 && scale > 1.0e-6 && scale < 1.0e6)) { return invalid; }
  let projectedUv = vec2f(dot(p, right), dot(p, up)) / (z * scale);
  // Invert the actual shared mapping, including coverage offsets and native Y.
  let uv0 = proScreenUv(origin, dims);
  let dx = proScreenUv(origin + vec2i(1, 0), dims).x - uv0.x;
  let dy = proScreenUv(origin + vec2i(0, 1), dims).y - uv0.y;
  if (!(abs(dx) > 1.0e-9 && abs(dy) > 1.0e-9)) { return invalid; }
  let pixel = vec2f(origin) + (projectedUv - uv0) / vec2f(dx, dy);
  if (any(pixel < vec2f(origin) + vec2f(1.0))
      || any(pixel > vec2f(origin) + size - vec2f(2.0))) { return invalid; }
  return vec3f(pixel, 1.0);
}

fn specularScreenDepth(point: vec3f) -> SpecularScreenDepth {
  var result = SpecularScreenDepth(2u, vec2i(0), 0.0, 0.0);
  let projected = specularScreenProject(point);
  if (!(projected.z > 0.5)) { return result; }
  result.pixel = vec2i(floor(projected.xy + vec2f(0.5)));
  let depth = textureLoad(gbufHit0, result.pixel).w;
  result.valid = 0u;
  if (!(depth > 0.0 && depth < 2048.0)) { return result; }
  result.delta = length(point - uCamPos()) - depth;
  if (!(abs(result.delta) < 1.0e18)) { return result; }
  result.depth = depth;
  result.valid = 1u;
  return result;
}

fn specularScreenGround(pixel: vec2i) -> bool {
  let raw = textureLoad(gbufHit2, pixel);
  // Exact ground flag only: no water, ring, character, sphere or raster-rigid tag.
  return raw.b == 1.0 && raw.a < 0.0;
}

fn trySpecularScreenHit(ro: vec3f, rd: vec3f) -> Hit {
  let miss = makeHit();
  if (!specularScreenFinite(ro) || !specularScreenFinite(rd)
      || abs(dot(rd, rd) - 1.0) > 0.001) { return miss; }
  var previousT = 0.0;
  var previous = specularScreenDepth(ro);
  if (previous.valid == 2u) { return miss; }
  var t = 0.03;
  for (var step = 0; step < 32; step++) {
    if (t > 256.0) { return miss; }
    let depth = specularScreenDepth(ro + rd * t);
    if (depth.valid == 2u) { return miss; }
    if (previous.valid == 1u && depth.valid == 1u && previous.delta < 0.0 && depth.delta >= 0.0) {
      var lo = previousT;
      var hi = t;
      for (var refine = 0; refine < 6; refine++) {
        let mid = (lo + hi) * 0.5;
        let sample = specularScreenDepth(ro + rd * mid);
        if (sample.valid != 1u) { return miss; }
        if (sample.delta < 0.0) { lo = mid; } else { hi = mid; }
      }
      let sample = specularScreenDepth(ro + rd * hi);
      if (sample.valid != 1u || !specularScreenGround(sample.pixel)) { return miss; }
      let footprint = sample.depth * tan(radians(uFov()) * 0.5) / uResolution().y;
      let tolerance = 0.01 + footprint * 0.75;
      if (!(abs(sample.delta) <= tolerance)) { return miss; }
      let dims = textureDimensions(gbufHit0);
      let primaryRay = proCameraRay(proScreenUv(sample.pixel, dims), vec2f(0.0), 0.0);
      let position = uCamPos() + primaryRay * sample.depth;
      let segment = position - ro;
      let secondaryT = dot(segment, rd);
      if (!(secondaryT > 0.03 && secondaryT <= 256.0)
          || !(length(segment - rd * secondaryT) <= tolerance)) { return miss; }
      var hit = loadPrimaryHit(sample.pixel);
      if (!specularScreenFinite(hit.normal) || !specularScreenFinite(hit.color)
          || abs(dot(hit.normal, hit.normal) - 1.0) > 0.001) { return miss; }
      let offsets = array<vec2i, 4>(vec2i(-1, 0), vec2i(1, 0), vec2i(0, -1), vec2i(0, 1));
      for (var n = 0; n < 4; n++) {
        let pixel = sample.pixel + offsets[n];
        if (!specularScreenGround(pixel)) { return miss; }
        let other = loadPrimaryHit(pixel);
        if (!(other.t > 0.0 && other.t < 1.0e18)
            || !specularScreenFinite(other.normal)
            || abs(dot(other.normal, other.normal) - 1.0) > 0.001
            || !(abs(other.t - sample.depth) <= max(0.03, footprint * 4.0))
            || !(dot(other.normal, hit.normal) >= 0.995)
            || !all(abs(other.color - hit.color) <= vec3f(0.03))) { return miss; }
      }
      hit.t = secondaryT;
      return hit;
    }
    previousT = t;
    previous = depth;
    t = t * 1.35 + 0.03;
  }
  return miss;
}

fn traceSpecularScreenOrWorld(ro: vec3f, rd: vec3f) -> Hit {
  let screenHit = trySpecularScreenHit(ro, rd);
  if (screenHit.t > 0.0) { return screenHit; }
  return traceScene(ro, rd);
}
`;
  }

  function applySpecularScreenHitGraph(graph) {
    const file = 'specular-expand.wgsl';
    if (graph?.manifest?.primaryWater !== false || !graph.files?.[file]) {
      throw new Error('Screen geometry requires a dry Specular graph');
    }
    const original = graph.files[file];
    const marker = 'let h2 = traceScene(base.reflOrigin, base.reflDir);';
    const count = original.split(marker).length - 1;
    if (count < 1 || count > 2 || original.includes('fn trySpecularScreenHit(')) {
      throw new Error('Specular screen geometry source policy changed');
    }
    const source = original.replaceAll(marker, 'let h2 = traceSpecularScreenOrWorld(base.reflOrigin, base.reflDir);')
      + createSpecularScreenHitWGSL();
    return { ...graph, files: { ...graph.files, [file]: source }, manifest: { ...graph.manifest,
      screenGeometry: { approximate: true, source: 'same-view primary G-buffer', fallback: 'traceScene' },
    } };
  }
  window.EngineSpecularScreenHit = Object.freeze({ createSpecularScreenHitWGSL, applySpecularScreenHitGraph });
})();
