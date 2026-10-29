/** Tools-only rejected masked-lane prototype; no game admission. Transform BEFORE pruning.
 * Nearby endpoints/normals do not bound atmospheric visibility or radiance error.
 */
(function () {
  function replaceOne(source, anchor, replacement) {
    const at = source.indexOf(anchor);
    if (at < 0 || source.indexOf(anchor, at + anchor.length) >= 0) {
      throw Error('Aerial quad canonical anchor changed: ' + anchor);
    }
    return source.slice(0, at) + replacement + source.slice(at + anchor.length);
  }

  function extend(source) {
    if (typeof source !== 'string') throw TypeError('Aerial quad requires WGSL source');
    if (/aerialQuad|applyProEffectsAtmosLayer|[Cc]ooperative|primarySkyDeferred/.test(source)) {
      throw Error('Aerial quad incompatible source or name collision');
    }
    const ray = window.EngineShaderChunks.webgpuRay;
    const manifest = window.EngineRayPassManifest;
    const fn = (text, name) => window.EngineWgslModuleSelector.functionRange(text, name).text;
    const sphereCounts = [...source.matchAll(/spheres: array<Sphere, (\d+)>;/g)];
    if (sphereCounts.length !== 1) throw Error('Aerial quad canonical sphere declaration required');
    // Whole-module equality rejects pruned, deferred, cached/custom and mutated
    // source policies, rather than silently accepting altered helper dependencies.
    let canonical = false;
    for (const globalRelief of [undefined, false, true]) {
      for (const cloudTransport of [false, true]) {
        for (const lineLighting of [undefined, false, true]) {
          canonical ||= source === manifest.buildRayPassWGSL(ray, 'atmosphere', {
            maxSpheres: Number(sphereCounts[0][1]), worldGeometry: true,
            primaryWater: false, primarySkyDeferred: false, pruneStageFunctions: false,
            globalRelief, cloudTransport, lineLighting,
          });
        }
      }
    }
    if (!canonical) throw Error('Aerial quad requires canonical unpruned ordinary world atmosphere');
    const original = ray.createRayEffectsAtmosEntryWGSL(false).trim();
    let layer = fn(source, 'applyProEffectsAtmos');
    layer = replaceOne(layer, 'fn applyProEffectsAtmos(', 'fn applyProEffectsAtmosLayer(');
    layer = replaceOne(layer, 'primarySegmentResolved: bool) -> vec3f',
      'primarySegmentResolved: bool, atmosphereLayer: vec4f) -> vec3f');
    layer = replaceOne(layer, `    var atmosphereLayer: vec4f;
    if (primarySegmentResolved) {
      // The primary G-buffer already records the closest surface from uCamPos.
      atmosphereLayer = integrateAtmosphereToResolvedSurface(rd, hit1.t);
    } else {
      atmosphereLayer = atmosphereVolumeToSurface(rd, atmosphereDist);
    }
`, '');
    const entry = `
var<workgroup> aerialQuadDepth: array<f32, 64>;
var<workgroup> aerialQuadNormal: array<vec3f, 64>;
var<workgroup> aerialQuadEligible: array<u32, 64>;
var<workgroup> aerialQuadLayers: array<vec4f, 16>;

// Homogeneous-transfer length correction only; no terrain/solar visibility bound.
fn aerialQuadRescaleLayer(leaderLayer: vec4f, ratio: f32) -> vec4f {
  if (ratio == 1.0) { return leaderLayer; }
  if (leaderLayer.a >= 1.0) { return leaderLayer; }
  if (leaderLayer.a <= 1e-6) {
    return vec4f(leaderLayer.rgb * ratio, clamp(leaderLayer.a * ratio, 0.0, 1.0));
  }
  let alpha = clamp(1.0 - exp(log(max(1.0 - leaderLayer.a, 1e-8)) * ratio), 0.0, 1.0);
  return vec4f(leaderLayer.rgb * (alpha / leaderLayer.a), alpha);
}

@compute @workgroup_size(8, 8)
fn atmosphereMain(@builtin(global_invocation_id) gid: vec3u,
    @builtin(local_invocation_id) lid: vec3u) {
  let pixel = proPixelCoord(gid);
  let dims = textureDimensions(gbufHit0);
  let pixelActive = u32(pixel.x) < dims.x && u32(pixel.y) < dims.y;
  let lane = lid.y * 8u + lid.x;
  let quad = (lid.y / 2u) * 4u + lid.x / 2u;
  let leader = (lid.y / 2u) * 16u + (lid.x / 2u) * 2u;
  var hit: Hit;
  var rd = vec3f(0.0);
  aerialQuadDepth[lane] = 0.0;
  aerialQuadNormal[lane] = vec3f(0.0);
  aerialQuadEligible[lane] = 0u;
  if (lane == leader) { aerialQuadLayers[quad] = vec4f(0.0); }
  if (pixelActive) {
    hit = loadPrimaryHit(pixel);
    rd = proCameraRay(proScreenUv(pixel, dims), vec2f(0.0), 0.0);
    aerialQuadDepth[lane] = hit.t;
    aerialQuadNormal[lane] = hit.normal;
    aerialQuadEligible[lane] = select(0u, 1u, hit.t > 0.0
      && hit.isRing < 0.5 && u.atmosphereParams.z > 0.5 && !waterContains(uCamPos()));
  }
  workgroupBarrier();
  var share = true;
  let tolerance = min(2.0, max(aerialQuadDepth[leader], 1.0) * 0.01);
  for (var y = 0u; y < 2u; y++) {
    for (var x = 0u; x < 2u; x++) {
      let member = leader + y * 8u + x;
      share = share && aerialQuadEligible[member] != 0u
        && dot(aerialQuadNormal[member], aerialQuadNormal[leader]) >= 0.9999
        && abs(aerialQuadDepth[member] - aerialQuadDepth[leader]) <= tolerance;
    }
  }
  var ownLayer = vec4f(0.0);
  if (aerialQuadEligible[lane] != 0u && (!share || lane == leader)) {
    ownLayer = integrateAtmosphereToResolvedSurface(rd, hit.t);
  }
  if (lane == leader) { aerialQuadLayers[quad] = ownLayer; }
  workgroupBarrier();
  if (!pixelActive) { return; }
  var atmosphereLayer = vec4f(0.0);
  if (aerialQuadEligible[lane] != 0u) {
    if (share) {
      atmosphereLayer = aerialQuadRescaleLayer(aerialQuadLayers[quad], hit.t / aerialQuadDepth[leader]);
    } else {
      atmosphereLayer = ownLayer;
    }
  }
  let staged = textureLoad(fxTemp, pixel);
  var color = staged.rgb;
  if (!waterContains(uCamPos())) {
    color = applyProEffectsAtmosLayer(rd, hit, color, hit.t, true, atmosphereLayer);
  }
  textureStore(fxColor, pixel, vec4f(color, 1.0));
}
`;
    return replaceOne(source, original, layer + '\n' + entry);
  }
  window.EngineAerialQuad = Object.freeze({ extend });
})();
