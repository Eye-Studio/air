/** Current-frame opaque-ground SSR geometry only; an explicit approximation.
 * No prior-frame color, late character snapshot, new binding, or lighting reuse. */
export function createScreenReflectionGeometryWGSL() {
  return `
struct ScreenReflectionDepth {
  pixel: vec2i,
  gap: f32,
  depth: f32,
};

fn screenReflectionDepth(point: vec3f) -> ScreenReflectionDepth {
  let missing = ScreenReflectionDepth(vec2i(-1), 0.0, -1.0);
  let relative = point - uCamPos();
  let z = dot(relative, uCamForward());
  if (!(z > 0.0001)) { return missing; }
  let scale = tan(radians(uFov()) * 0.5);
  let projected = vec2f(dot(relative, uCamRight()), dot(relative, uCamUp())) / (z * scale);
  var coverage = vec2f(0.0);
  if (u.orbitalDetail.w != 0.0) { coverage = coverageSampleFramebufferOffset(u.orbitalDetail.w); }
  // Invert shared compute proScreenUv, not legacy native fragment projection.
  let frag = vec2f(projected.x, -projected.y) * uResolution().y + uResolution() * 0.5
    + vec2f(uEyeOffsetX() - coverage.x, coverage.y * u.prevCamRight.w);
  let lo = vec2f(uEyeOffsetX(), 0.0) + vec2f(1.5);
  let hi = vec2f(uEyeOffsetX(), 0.0) + uResolution() - vec2f(1.5);
  if (any(frag < lo) || any(frag >= hi)) { return missing; }
  let pixel = vec2i(floor(frag));
  let dims = vec2i(textureDimensions(gbufHit0));
  if (any(pixel < vec2i(1)) || any(pixel >= dims - vec2i(1))) { return missing; }
  let depth = textureLoad(gbufHit0, pixel).w;
  if (!(depth > 0.0) || !(depth < 1.0e12)) { return missing; }
  return ScreenReflectionDepth(pixel, length(relative) - depth, depth);
}

fn screenReflectionGround(pixel: vec2i) -> bool {
  let flags = textureLoad(gbufHit2, pixel).b;
  // Only the exact gravity-only tag; no water, ring, character or raster rigid.
  return flags >= 0.99 && flags <= 1.01;
}

fn screenReflectionGeometry(origin: vec3f, direction: vec3f) -> Hit {
  let missing = makeHit();
  var previousT = 0.0;
  var previous = screenReflectionDepth(origin);
  var t = 0.05;
  for (var step = 0; step < 28; step++) {
    let depth = screenReflectionDepth(origin + direction * t);
    if (depth.depth <= 0.0) { return missing; }
    if (previous.depth > 0.0 && previous.gap < 0.0 && depth.gap >= 0.0) {
      // A large depth jump is an occlusion edge, not a surface crossing.
      if (abs(depth.depth - previous.depth) > max(0.05, depth.depth * 0.01)) { return missing; }
      var lo = previousT;
      var hi = t;
      for (var refine = 0; refine < 6; refine++) {
        let mid = (lo + hi) * 0.5;
        let sample = screenReflectionDepth(origin + direction * mid);
        if (sample.depth <= 0.0) { return missing; }
        if (sample.gap < 0.0) { lo = mid; } else { hi = mid; }
      }
      let sample = screenReflectionDepth(origin + direction * hi);
      if (sample.depth <= 0.0 || !screenReflectionGround(sample.pixel)) { return missing; }
      let h0 = textureLoad(gbufHit0, sample.pixel);
      if (!(dot(h0.xyz, h0.xyz) > 0.9)) { return missing; }
      let normal = normalize(h0.xyz);
      let offsets = array<vec2i, 4>(vec2i(-1, 0), vec2i(1, 0), vec2i(0, -1), vec2i(0, 1));
      for (var n = 0; n < 4; n++) {
        let neighbor = sample.pixel + offsets[n];
        let h = textureLoad(gbufHit0, neighbor);
        if (!screenReflectionGround(neighbor) || !(h.w > 0.0)
          || abs(h.w - h0.w) > max(0.05, h0.w * 0.01)
          || !(dot(normal, h.xyz) >= 0.98)) { return missing; }
      }
      let ray = proCameraRay(proScreenUv(sample.pixel, textureDimensions(gbufHit0)), vec2f(0.0), 0.0);
      let point = uCamPos() + ray * sample.depth;
      let denominator = dot(direction, normal);
      if (!(denominator < -0.05)) { return missing; }
      let distance = dot(point - origin, normal) / denominator;
      let footprint = max(0.002, sample.depth * scaleForScreenReflection() / uResolution().y);
      if (!(distance > 0.05) || distance < lo - footprint || distance > hi + footprint
        || length(point - (origin + direction * distance)) > footprint) { return missing; }
      var hit = loadPrimaryHit(sample.pixel);
      hit.t = distance;
      hit.normal = normal;
      return hit;
    }
    previous = depth;
    previousT = t;
    t = t * 1.35 + 0.04;
  }
  return missing;
}

fn scaleForScreenReflection() -> f32 {
  return tan(radians(uFov()) * 0.5);
}

fn traceSceneHybridReflection(origin: vec3f, direction: vec3f) -> Hit {
  let screen = screenReflectionGeometry(origin, direction);
  if (screen.t > 0.0) { return screen; }
  return traceScene(origin, direction);
}
`;
}

/** Apply only to opaque Specular Expand after builders, before final pruning.
 * Screen crossings cannot certify hidden occluders: never label this exact. */
export function applyScreenReflectionGeometry(source, functionRange) {
  if (typeof source !== 'string' || typeof functionRange !== 'function'
      || source.includes('fn screenReflectionGeometry(')) throw TypeError('Fresh Specular Expand source required');
  const main = functionRange(source, 'specularMain');
  const call = '  let h2 = traceScene(base.reflOrigin, base.reflDir);';
  if (!main?.text || main.text.split(call).length !== 2
      || !source.includes('SpecularCompactPixel') || /WATER_SEC_INTERFACE/.test(main.text)) {
    throw TypeError('Compact opaque Specular Expand required');
  }
  return source.slice(0, main.start) + main.text.replace(call,
    '  let h2 = traceSceneHybridReflection(base.reflOrigin, base.reflDir);')
    + source.slice(main.end) + createScreenReflectionGeometryWGSL();
}
