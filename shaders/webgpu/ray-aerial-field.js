/** Source-only approximate aerial field, built BEFORE stage pruning.
 * Producer dispatch: ceil(viewWidth/16), ceil(viewHeight/16), 1.
 * Resolve dispatch: ceil(viewWidth/8), ceil(viewHeight/8), 1.
 * Separate passes, identical view/scene snapshot; no temporal reuse. The coarse
 * rgba32float target uses two adjacent texels per RGB quad, never eye-offset.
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
    const spectral = /\bstruct\s+AtmosphereTransport\s*\{/.test(source);
    if (/aerialField|aerialQuad|applyProEffectsAtmosLayer|[Cc]ooperative|primarySkyDeferred/.test(source)
        || /@group\(1\)\s*@binding\(10\)/.test(source)) {
      throw Error('Aerial field incompatible source or name collision');
    }
    const manifest = window.EngineRayPassManifest;
    const raw = window.EngineShaderChunks.webgpuRay;
    const ray = spectral ? manifest.createRuntimeRaySourceProvider(raw) : raw;
    const selector = window.EngineWgslModuleSelector;
    const counts = [...source.matchAll(/spheres: array<Sphere, (\d+)>;/g)];
    if (counts.length !== 1) throw Error('Aerial field canonical sphere declaration required');
    let canonical = false;
    for (const globalRelief of [undefined, false, true]) {
      for (const cloudTransport of [false, true]) {
        for (const lineLighting of [undefined, false, true]) {
          for (const orbitalGeometry of [true, false]) {
            canonical ||= source === manifest.buildRayPassWGSL(ray, 'atmosphere', {
              maxSpheres: Number(counts[0][1]), worldGeometry: true,
              primaryWater: false, primarySkyDeferred: false, pruneStageFunctions: false,
              globalRelief, cloudTransport, lineLighting, orbitalGeometry,
            });
          }
        }
      }
    }
    if (!canonical) throw Error('Aerial field requires canonical unpruned ordinary dry-world atmosphere');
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
    const layerType = spectral ? 'AtmosphereTransport' : 'vec4f';
    layer = replaceOne(layer, 'primarySegmentResolved: bool) -> vec3f',
      `primarySegmentResolved: bool, atmosphereLayer: ${layerType}) -> vec3f`);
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
  let tolerance = min(2.0, max(leader.w, 1.0) * 0.01);
  for (var y = 0u; y < 2u; y++) {
    for (var x = 0u; x < 2u; x++) {
      let pixel = proPixelCoord(vec3u(base + vec2u(x, y), 0u));
      if (any(vec2u(pixel) >= dims)) { return; }
      let hit = textureLoad(gbufHit0, pixel);
      let isRing = unpackHitFlags(textureLoad(gbufHit2, pixel).b).z;
      if (!(hit.w > 0.0 && isRing < 0.5
          && dot(hit.xyz, leader.xyz) >= 0.9999
          && abs(hit.w - leader.w) <= tolerance)) { return; }
    }
  }
  let rd = proCameraRay(proScreenUv(leaderPixel, dims), vec2f(0.0), 0.0);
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
    if (spectral) {
      producer = replaceOne(producer, 'let coord = vec2i(coarse);',
        'let coord = vec2i(coarse * vec2u(2u, 1u));');
      producer = replaceOne(producer, 'textureStore(aerialField, coord, atmosphereLayer);', `
  textureStore(aerialField, coord + vec2i(1, 0), vec4f(atmosphereLayer.transmission, 0.0));
  textureStore(aerialField, coord, vec4f(atmosphereLayer.scatter, 1.0));`);
      const rescale = selector.functionRange(resolve, 'aerialFieldRescaleLayer');
      resolve = replaceOne(resolve, rescale.text, `fn aerialFieldRescaleLayer(leader: AtmosphereTransport, ratio: f32) -> AtmosphereTransport {
  if (ratio == 1.0) { return leader; }
  let transmission = pow(clamp(leader.transmission, vec3f(0.0), vec3f(1.0)), vec3f(ratio));
  let opacity = vec3f(1.0) - leader.transmission;
  let scale = select(vec3f(ratio), (vec3f(1.0) - transmission) / max(opacity, vec3f(1e-6)), opacity > vec3f(1e-6));
  return AtmosphereTransport(leader.scatter * scale, transmission);
}`);
      resolve = replaceOne(resolve, 'var atmosphereLayer = vec4f(0.0);',
        'var atmosphereLayer = AtmosphereTransport(vec3f(0.0), vec3f(1.0));');
      resolve = replaceOne(resolve, 'let leaderLayer = textureLoad(aerialField, vec2i(coarse));',
        'let coord = vec2i(coarse * vec2u(2u, 1u));\n    let leaderLayer = textureLoad(aerialField, coord);');
      resolve = replaceOne(resolve, 'aerialFieldRescaleLayer(leaderLayer, hit.t / leaderDepth)',
        'aerialFieldRescaleLayer(AtmosphereTransport(leaderLayer.rgb, textureLoad(aerialField, coord + vec2i(1, 0)).rgb), hit.t / leaderDepth)');
    }
    return { producer, resolve };
  }
  window.EngineAerialField = Object.freeze({ build });
})();
