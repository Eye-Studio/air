/** Source-only approximate aerial field, built BEFORE stage pruning.
 * Producer dispatch: ceil(viewWidth/16), ceil(viewHeight/16), 1.
 * Resolve dispatch: ceil(viewWidth/8), ceil(viewHeight/8), 1.
 * Separate passes, identical view/scene snapshot; no temporal reuse. The coarse
 * rgba32float target is local-view ceil(W/2) x ceil(H/2), never eye-offset.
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
        || /@group\(1\)\s*@binding\(1[01]\)/.test(source)) {
      throw Error('Aerial field incompatible source or name collision');
    }
    const ray = window.EngineShaderChunks.webgpuRay;
    const manifest = window.EngineRayPassManifest;
    const selector = window.EngineWgslModuleSelector;
    const counts = [...source.matchAll(/spheres: array<Sphere, (\d+)>;/g)];
    if (counts.length !== 1) throw Error('Aerial field canonical sphere declaration required');
    const maxSpheres = Number(counts[0][1]);
    const runtimeRay = manifest.createRuntimeRaySourceProvider(ray);
    const atmosphereParams = (globalRelief, cloudTransport, lineLighting) => ({
      maxSpheres, worldGeometry: true, primaryWater: false, primarySkyDeferred: false,
      pruneStageFunctions: false, globalRelief, cloudTransport, lineLighting,
    });
    let canonical = false;
    for (const provider of [runtimeRay, ray]) {
      if (canonical) break;
      for (const globalRelief of [undefined, false, true]) {
        for (const cloudTransport of [false, true]) {
          for (const lineLighting of [undefined, false, true]) {
            if (source === manifest.buildRayPassWGSL(provider, 'atmosphere',
              atmosphereParams(globalRelief, cloudTransport, lineLighting))) {
              canonical = true;
              break;
            }
          }
          if (canonical) break;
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
    const integrateSig = selector.functionRange(source, 'integrateAtmosphereToResolvedSurface').text;
    const rgbTransport = /->\s*AtmosphereTransport\b/.test(integrateSig.slice(0, integrateSig.indexOf('{')));
    const layerType = rgbTransport ? 'AtmosphereTransport' : 'vec4f';
    const layerZero = rgbTransport ? 'AtmosphereTransport(vec3f(0.0), vec3f(1.0))' : 'vec4f(0.0)';
    const layerBlock = `    var atmosphereLayer: ${layerType};
    if (primarySegmentResolved) {
      // The primary G-buffer already records the closest surface from uCamPos.
      atmosphereLayer = integrateAtmosphereToResolvedSurface(rd, hit1.t);
    } else {
      atmosphereLayer = atmosphereVolumeToSurface(rd, atmosphereDist);
    }
`;
    let layer = selector.functionRange(source, 'applyProEffectsAtmos').text;
    layer = replaceOne(layer, 'fn applyProEffectsAtmos(', 'fn applyProEffectsAtmosLayer(');
    layer = replaceOne(layer, `primarySegmentResolved: bool) -> vec3f`,
      `primarySegmentResolved: bool, atmosphereLayer: ${layerType}) -> vec3f`);
    layer = replaceOne(layer, layerBlock, '');
    const rgbBindings = `
@group(1) @binding(11) var aerialFieldTransmission: texture_storage_2d<rgba32float, write>;`;
    const packFn = rgbTransport ? `
fn aerialFieldPackLayer(layer: AtmosphereTransport) -> vec4f {
  let alpha = 1.0 - clamp(dot(layer.transmission, vec3f(0.299, 0.587, 0.114)), 0.0, 1.0);
  return vec4f(layer.scatter, alpha);
}
` : '';
    const rgbRescaleFns = rgbTransport ? `
fn aerialFieldRescaleTransmission(trans: vec3f, ratio: f32) -> vec3f {
  if (ratio == 1.0) { return trans; }
  return clamp(exp(log(max(trans, vec3f(1e-8))) * vec3f(ratio)), vec3f(0.0), vec3f(1.0));
}

fn aerialFieldRescaleAtmosphereLayer(leaderLayer: AtmosphereTransport, ratio: f32) -> AtmosphereTransport {
  if (ratio == 1.0) { return leaderLayer; }
  let scatterPacked = aerialFieldRescaleLayer(aerialFieldPackLayer(leaderLayer), ratio);
  return AtmosphereTransport(scatterPacked.rgb, aerialFieldRescaleTransmission(leaderLayer.transmission, ratio));
}
` : '';
    const producerStore = rgbTransport
      ? `textureStore(aerialField, coord, aerialFieldPackLayer(atmosphereLayer));
  textureStore(aerialFieldTransmission, coord, vec4f(atmosphereLayer.transmission, 0.0));`
      : 'textureStore(aerialField, coord, atmosphereLayer);';
    const invalidClear = `textureStore(aerialField, coord, vec4f(0.0, 0.0, 0.0, -1.0));
  textureStore(aerialFieldTransmission, coord, vec4f(0.0, 0.0, 0.0, -1.0));`;
    const resolveLayerAssign = rgbTransport
      ? `let leaderPacked = leaderLayer;
      let leaderTransmission = textureLoad(aerialFieldTransmission, vec2i(coarse));
      atmosphereLayer = aerialFieldRescaleAtmosphereLayer(
        AtmosphereTransport(leaderPacked.rgb, leaderTransmission.rgb), hit.t / leaderDepth);`
      : 'atmosphereLayer = aerialFieldRescaleLayer(leaderLayer, hit.t / leaderDepth);';
    const producer = replaceOne(source, original, `
@group(1) @binding(10) var aerialField: texture_storage_2d<rgba32float, write>;${rgbBindings}
${packFn}
@compute @workgroup_size(8, 8)
fn aerialFieldMain(@builtin(global_invocation_id) gid: vec3u) {
  let coarse = gid.xy;
  let view = vec2u(uResolution());
  if (any(coarse >= (view + vec2u(1u)) / 2u)) { return; }
  let coord = vec2i(coarse);
  ${invalidClear}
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
  ${producerStore}
}
`);
    const resolveRgbBindings = `
@group(1) @binding(11) var aerialFieldTransmission: texture_storage_2d<rgba32float, read>;`;
    const resolve = replaceOne(source, original, layer + `
@group(1) @binding(10) var aerialField: texture_storage_2d<rgba32float, read>;${resolveRgbBindings}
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
${packFn}${rgbRescaleFns}

@compute @workgroup_size(8, 8)
fn atmosphereMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = proPixelCoord(gid);
  let dims = textureDimensions(gbufHit0);
  if (any(vec2u(pixel) >= dims)) { return; }
  let hit = loadPrimaryHit(pixel);
  let rd = proCameraRay(proScreenUv(pixel, dims), vec2f(0.0), 0.0);
  var atmosphereLayer = ${layerZero};
  if (hit.t > 0.0 && hit.isRing < 0.5 && u.atmosphereParams.z > 0.5 && !waterContains(uCamPos())) {
    let coarse = gid.xy / 2u;
    let leaderLayer = textureLoad(aerialField, vec2i(coarse));
    if (leaderLayer.a >= 0.0) {
      let leaderPixel = proPixelCoord(vec3u(coarse * 2u, 0u));
      let leaderDepth = textureLoad(gbufHit0, leaderPixel).w;
      ${resolveLayerAssign}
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
    return { producer, resolve };
  }
  window.EngineAerialField = Object.freeze({ build });
})();
