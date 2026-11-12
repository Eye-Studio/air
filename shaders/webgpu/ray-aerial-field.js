/** Source-only approximate aerial field, built BEFORE stage pruning.
 * Producer dispatch: ceil(viewWidth/16), ceil(viewHeight/16), 1.
 * Resolve dispatch: ceil(viewWidth/8), ceil(viewHeight/8), 1.
 * Separate passes, identical view/scene snapshot; no temporal reuse. The coarse
 * rgba32float target is local-view 2*ceil(W/2) x ceil(H/2), never eye-offset.
 * RGB scatter/validity and transmission occupy adjacent texels per coarse cell.
 * Depth/normal agreement is NOT an atmospheric visibility/radiance error bound.
 */
(function () {
  function replaceOne(source, anchor, replacement) {
    const at = source.indexOf(anchor);
    if (at < 0 || source.indexOf(anchor, at + anchor.length) >= 0) {
      throw Error('Aerial field canonical anchor changed: ' + anchor);
    }
    return source.slice(0, at) + replacement + source.slice(at + anchor.length);
  }

  function build(source) {
    if (typeof source !== 'string') throw TypeError('Aerial field requires WGSL source');
    if (/aerialField|aerialQuad|applyProEffectsAtmosLayer|[Cc]ooperative|primarySkyDeferred/.test(source)
        || /@group\(1\)\s*@binding\(10\)/.test(source)) {
      throw Error('Aerial field incompatible source or name collision');
    }
    const ray = window.EngineShaderChunks.webgpuRay;
    const manifest = window.EngineRayPassManifest;
    const providers = [ray, manifest.createRuntimeRaySourceProvider(ray)];
    const selector = window.EngineWgslModuleSelector;
    const counts = [...source.matchAll(/spheres: array<Sphere, (\d+)>;/g)];
    if (counts.length !== 1) throw Error('Aerial field canonical sphere declaration required');
    let canonical = false;
    for (const globalRelief of [undefined, false, true]) {
      for (const cloudTransport of [false, true]) {
        for (const lineLighting of [undefined, false, true]) {
          canonical ||= providers.some(provider => source === manifest.buildRayPassWGSL(provider, 'atmosphere', {
            maxSpheres: Number(counts[0][1]), worldGeometry: true,
            primaryWater: false, primarySkyDeferred: false, pruneStageFunctions: false,
            globalRelief, cloudTransport, lineLighting,
          }));
        }
      }
    }
    if (!canonical) throw Error('Aerial field requires canonical unpruned ordinary dry-world atmosphere');
    const rgb = selector.functionRange(source, 'applyProEffectsAtmos').text.includes('var atmosphereLayer: AtmosphereTransport;');
    const layerType = rgb ? 'AtmosphereTransport' : 'vec4f';
    const original = `@compute @workgroup_size(8, 8)
fn atmosphereMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = proPixelCoord(gid);
  let dims = textureDimensions(gbufHit0);
  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }
  let baseUv = proScreenUv(pixel, dims);
  let hit = loadPrimaryHit(pixel);
  let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);
  let staged = textureLoad(fxTemp, pixel);
  // Integrate only the primary segment. Secondary glass paths are shaded separately.
  // Half-float log distance can jump tens of kilometres at orbital distances.
  var color = staged.rgb;
  if (!waterContains(uCamPos())) {
    color = applyProEffectsAtmos(rd, hit, color, hit.t, true);
  }
  textureStore(fxColor, pixel, vec4f(color, 1.0));
}`;
    let layer = selector.functionRange(source, 'applyProEffectsAtmos').text;
    layer = replaceOne(layer, 'fn applyProEffectsAtmos(', 'fn applyProEffectsAtmosLayer(');
    layer = replaceOne(layer, 'primarySegmentResolved: bool) -> vec3f',
      'primarySegmentResolved: bool, atmosphereLayer: ' + layerType + ') -> vec3f');
    layer = replaceOne(layer, `    var atmosphereLayer: ${layerType};
    if (primarySegmentResolved) {
      // The primary G-buffer already records the closest surface from uCamPos.
      atmosphereLayer = integrateAtmosphereToResolvedSurface(rd, hit1.t);
    } else {
      atmosphereLayer = atmosphereVolumeToSurface(rd, atmosphereDist);
    }
`, '');
    let producer = replaceOne(source, original, `
@group(1) @binding(10) var aerialField: texture_storage_2d<rgba32float, write>;

// Perspective depth gradients on one plane are not surface discontinuities.
// This is geometric support only, not an atmospheric visibility certificate.
fn aerialQuadPlaneSupport(leader: vec4f, hit: vec4f, leaderRay: vec3f, ray: vec3f) -> bool {
  let a = dot(leader.xyz, leaderRay);
  let b = dot(leader.xyz, ray);
  if (!(abs(a) >= 0.001 && abs(b) >= 0.001 && a * b > 0.0)) { return false; }
  let predicted = leader.w * (a / b);
  let relativeLimit = max(leader.w, 1.0) * 0.01;
  let residualLimit = min(2.0, relativeLimit);
  return predicted > 0.0 && predicted <= 3.402823466e38
    && abs(hit.w - predicted) <= residualLimit
    && abs(hit.w - leader.w) <= relativeLimit;
}

@compute @workgroup_size(8, 8)
fn aerialFieldMain(@builtin(global_invocation_id) gid: vec3u) {
  let coarse = gid.xy;
  let view = vec2u(uResolution());
  if (any(coarse >= (view + vec2u(1u)) / 2u)) { return; }
  let coord = vec2i(coarse);
  textureStore(aerialField, coord, vec4f(0.0, 0.0, 0.0, -1.0));
  let base = gid.xy * 2u;
  if (any(base + vec2u(1u) >= view)) { return; }
  if (!(u.atmosphereParams.z > 0.5) || waterContains(uCamPos())) { return; }
  let dims = textureDimensions(gbufHit0);
  let leaderPixel = proPixelCoord(vec3u(base, 0u));
  if (any(vec2u(leaderPixel) >= dims)) { return; }
  // Only metric depth/normal and packed ring metadata belong to this pass.
  let leader = textureLoad(gbufHit0, leaderPixel);
  let leaderRay = proCameraRay(proScreenUv(leaderPixel, dims), vec2f(0.0), 0.0);
  for (var y = 0u; y < 2u; y++) {
    for (var x = 0u; x < 2u; x++) {
      let pixel = proPixelCoord(vec3u(base + vec2u(x, y), 0u));
      if (any(vec2u(pixel) >= dims)) { return; }
      let hit = textureLoad(gbufHit0, pixel);
      let isRing = unpackHitFlags(textureLoad(gbufHit2, pixel).b).z;
      if (!(hit.w > 0.0 && isRing < 0.5
          && dot(hit.xyz, leader.xyz) >= 0.9999
          && aerialQuadPlaneSupport(leader, hit, leaderRay,
            proCameraRay(proScreenUv(pixel, dims), vec2f(0.0), 0.0)))) { return; }
    }
  }
  let rd = leaderRay;
  let atmosphereLayer = integrateAtmosphereToResolvedSurface(rd, leader.w);
  textureStore(aerialField, coord, atmosphereLayer);
}
`);
    let resolve = replaceOne(source, original, layer + `
@group(1) @binding(10) var aerialField: texture_storage_2d<rgba32float, read>;

// Homogeneous length correction, not a visibility correction.
fn aerialFieldRescaleLayer(leaderLayer: vec4f, ratio: f32) -> vec4f {
  if (ratio == 1.0) { return leaderLayer; }
  if (leaderLayer.a >= 1.0) { return leaderLayer; }
  if (leaderLayer.a <= 1e-6) {
    return vec4f(leaderLayer.rgb * ratio, clamp(leaderLayer.a * ratio, 0.0, 1.0));
  }
  let alpha = clamp(1.0 - exp(log(max(1.0 - leaderLayer.a, 1e-8)) * ratio), 0.0, 1.0);
  return vec4f(leaderLayer.rgb * (alpha / leaderLayer.a), alpha);
}

@compute @workgroup_size(8, 8)
fn atmosphereMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = proPixelCoord(gid);
  let dims = textureDimensions(gbufHit0);
  if (any(vec2u(pixel) >= dims)) { return; }
  let hit = loadPrimaryHit(pixel);
  let rd = proCameraRay(proScreenUv(pixel, dims), vec2f(0.0), 0.0);
  var atmosphereLayer = vec4f(0.0);
  if (hit.t > 0.0 && hit.isRing < 0.5 && u.atmosphereParams.z > 0.5 && !waterContains(uCamPos())) {
    let coarse = gid.xy / 2u;
    let leaderLayer = textureLoad(aerialField, vec2i(coarse));
    if (leaderLayer.a >= 0.0) {
      let leaderPixel = proPixelCoord(vec3u(coarse * 2u, 0u));
      let leaderDepth = textureLoad(gbufHit0, leaderPixel).w;
      atmosphereLayer = aerialFieldRescaleLayer(leaderLayer, hit.t / leaderDepth);
    } else {
      atmosphereLayer = integrateAtmosphereToResolvedSurface(rd, hit.t);
    }
  }
  let staged = textureLoad(fxTemp, pixel);
  var color = staged.rgb;
  if (!waterContains(uCamPos())) {
    color = applyProEffectsAtmosLayer(rd, hit, color, hit.t, true, atmosphereLayer);
  }
  textureStore(fxColor, pixel, vec4f(color, 1.0));
}
`);
    if (rgb) {
      // Two adjacent texels preserve six spectral components without another binding.
      producer = replaceOne(producer, 'let coord = vec2i(coarse);', 'let coord = vec2i(coarse * vec2u(2u, 1u));');
      producer = replaceOne(producer, 'textureStore(aerialField, coord, atmosphereLayer);',
        `if (!(all(atmosphereLayer.transmission >= vec3f(0.0)) && all(atmosphereLayer.transmission <= vec3f(1.0))
      && all(atmosphereLayer.scatter >= vec3f(0.0)) && all(atmosphereLayer.scatter <= vec3f(3.402823466e38)))) { return; }
  textureStore(aerialField, coord, vec4f(atmosphereLayer.scatter, 1.0));
  textureStore(aerialField, coord + vec2i(1, 0), vec4f(atmosphereLayer.transmission, 0.0));`);
      const rescale = selector.functionRange(resolve, 'aerialFieldRescaleLayer');
      resolve = resolve.slice(0, rescale.start) + `
fn aerialFieldOneMinusExpNeg(x: f32) -> f32 {
  if (x < 0.01) { return x * (1.0 + x * (-0.5 + x * (1.0 / 6.0 + x * (-1.0 / 24.0 + x / 120.0)))); }
  return 1.0 - exp(-x);
}
fn aerialFieldRescaleChannel(transmission: f32, scatter: f32, ratio: f32) -> vec2f {
  if (ratio <= 0.0) { return vec2f(0.0, 1.0); }
  if (transmission <= 0.0) { return vec2f(scatter, 0.0); }
  if (transmission >= 1.0) { return vec2f(scatter * ratio, 1.0); }
  let depth = -log(transmission);
  let scaled = depth * ratio;
  return vec2f(scatter * (aerialFieldOneMinusExpNeg(scaled) / aerialFieldOneMinusExpNeg(depth)), exp(-scaled));
}
fn aerialFieldRescaleLayer(leaderLayer: AtmosphereTransport, ratio: f32) -> AtmosphereTransport {
  if (ratio == 1.0) { return leaderLayer; }
  let r = aerialFieldRescaleChannel(leaderLayer.transmission.r, leaderLayer.scatter.r, ratio);
  let g = aerialFieldRescaleChannel(leaderLayer.transmission.g, leaderLayer.scatter.g, ratio);
  let b = aerialFieldRescaleChannel(leaderLayer.transmission.b, leaderLayer.scatter.b, ratio);
  return AtmosphereTransport(vec3f(r.x, g.x, b.x), vec3f(r.y, g.y, b.y));
}
` + resolve.slice(rescale.end);
      resolve = replaceOne(resolve, 'var atmosphereLayer = vec4f(0.0);',
        'var atmosphereLayer = AtmosphereTransport(vec3f(0.0), vec3f(1.0));');
      resolve = replaceOne(resolve, 'let leaderLayer = textureLoad(aerialField, vec2i(coarse));',
        'let fieldCoord = vec2i(coarse * vec2u(2u, 1u));\n    let leaderRecord = textureLoad(aerialField, fieldCoord);');
      resolve = replaceOne(resolve, 'if (leaderLayer.a >= 0.0) {',
        'var reuse = leaderRecord.a >= 0.0;\n    if (reuse) {\n      let leaderLayer = AtmosphereTransport(leaderRecord.rgb, textureLoad(aerialField, fieldCoord + vec2i(1, 0)).rgb);');
      resolve = replaceOne(resolve, `      atmosphereLayer = aerialFieldRescaleLayer(leaderLayer, hit.t / leaderDepth);
    } else {`, `      atmosphereLayer = aerialFieldRescaleLayer(leaderLayer, hit.t / leaderDepth);
      reuse = all(atmosphereLayer.transmission >= vec3f(0.0)) && all(atmosphereLayer.transmission <= vec3f(1.0))
        && all(atmosphereLayer.scatter >= vec3f(0.0)) && all(atmosphereLayer.scatter <= vec3f(3.402823466e38));
    }
    if (!reuse) {`);
    }
    return { producer, resolve };
  }
  window.EngineAerialField = Object.freeze({ build });
})();
