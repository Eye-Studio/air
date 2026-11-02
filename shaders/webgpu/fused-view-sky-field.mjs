import { buildViewSkyField } from './view-sky-field.mjs';

// This exact anchor preserves the accepted positive-surface path, including math.
const canonicalMain = `fn aerialFieldMain(@builtin(global_invocation_id) gid: vec3u) {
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
}`;

const skyBranch = `  // Negative SKY tags cannot alias bounded surface layers or invalid -1.
  let skyEnd = proPixelCoord(vec3u(base + vec2u(1u), 0u));
  if (all(vec2u(skyEnd) < dims) &&
      textureLoad(gbufHit0, leaderPixel).w < 0.0 &&
      textureLoad(gbufHit0, proPixelCoord(vec3u(base + vec2u(1u, 0u), 0u))).w < 0.0 &&
      textureLoad(gbufHit0, proPixelCoord(vec3u(base + vec2u(0u, 1u), 0u))).w < 0.0 &&
      textureLoad(gbufHit0, skyEnd).w < 0.0) {
    let uv = (proScreenUv(leaderPixel, dims) + proScreenUv(skyEnd, dims)) * 0.5;
    let rd = proCameraRay(uv, vec2f(0.0), 0.0);
    let layer = integrateAtmosphereSegment(rd, -1.0, false);
    if (layer.a >= 0.0 && layer.a <= 1.0 && all(abs(layer) <= vec4f(3.402823e38))) {
      textureStore(aerialField, coord, vec4f(layer.rgb, -2.0 - layer.a));
    }
    return;
  }
`;

function replaceOne(source, anchor, replacement) {
  const at = source.indexOf(anchor);
  if (at < 0 || source.indexOf(anchor, at + anchor.length) >= 0) {
    throw Error('Fused view sky field canonical anchor changed: ' + anchor);
  }
  return source.slice(0, at) + replacement + source.slice(at + anchor.length);
}

export function buildFusedViewSkyField({ directPrepare, specularSolar, aerialProducer,
  functionRange, selectStageModuleSource } = {}) {
  const standalone = buildViewSkyField({ directPrepare, specularSolar, functionRange, selectStageModuleSource });
  if (typeof aerialProducer !== 'string' || !aerialProducer.length || aerialProducer.length > 2 ** 22) {
    throw Error('Fused view sky field requires canonical aerial producer');
  }
  if (/\bviewSkyField\w*\b/.test(aerialProducer)) throw Error('Fused view sky field name collision');
  const bindings = [...aerialProducer.matchAll(/(?:@group\s*\(\s*1\s*\)\s*@binding\s*\(\s*10\s*\)|@binding\s*\(\s*10\s*\)\s*@group\s*\(\s*1\s*\))/g)];
  if (bindings.length !== 1 || !aerialProducer.includes(
    '@group(1) @binding(10) var aerialField: texture_storage_2d<rgba32float, write>;')) {
    throw Error('Fused view sky field binding10 collision or policy drift');
  }
  const fn = (s, n) => functionRange(s, n).text;
  for (const name of ['integrateAtmosphereSegment', 'proScreenUv', 'proCameraRay', 'proPixelCoord']) {
    if (fn(aerialProducer, name) !== fn(directPrepare, name)) {
      throw Error('Fused view sky field policy mismatch: ' + name);
    }
  }
  if (/\bfn\s+integrateClouds\s*\(/.test(aerialProducer) &&
      fn(aerialProducer, 'integrateClouds') !== fn(directPrepare, 'integrateClouds')) {
    throw Error('Fused view sky field policy mismatch: integrateClouds');
  }
  if (fn(aerialProducer, 'waterContains') !== `fn waterContains(p: vec3f) -> bool {
  if (!waterEnabled()) { return false; }
  let local = waterLocal(p);
  return length(local.xz) < waterSurface[4]
    && local.y < waterSurface[3] + waterWaveSample(local.xz).x;
}`) {
    throw Error('Fused view sky field canonical water guard changed');
  }
  if (fn(aerialProducer, 'aerialFieldMain') !== canonicalMain) {
    throw Error('Fused view sky field canonical positive path changed');
  }
  const anchor = '  // Only metric depth/normal and packed ring metadata belong to this pass.';
  const attributes = '@compute @workgroup_size(8, 8)\n';
  const producer = selectStageModuleSource(replaceOne(aerialProducer, attributes + canonicalMain,
    attributes + replaceOne(canonicalMain, anchor, skyBranch + anchor)), 'aerialFieldMain');
  const consumer = (source, entry) => {
    source = replaceOne(source, '@group(1) @binding(10) var viewSkyField: texture_storage_2d<rgba16float, read>;',
      '@group(1) @binding(10) var viewSkyField: texture_storage_2d<rgba32float, read>;');
    source = replaceOne(source, 'return v.a >= 0.0 && all(abs(v) <= vec4f(65504.0));',
      'return v.a >= -3.0 && v.a <= -2.0 && all(abs(v) <= vec4f(3.402823e38));');
    source = replaceOne(source, 'return mix(mix(a, b, weight.x), mix(c, d, weight.x), weight.y);',
      `let encoded = mix(mix(a, b, weight.x), mix(c, d, weight.x), weight.y);
  return vec4f(encoded.rgb, -encoded.a - 2.0);`);
    const range = functionRange(source, 'viewSkyFieldAtmosphere');
    const fallback = 'return integrateAtmosphereSegment(rd, bodyBlockRay, false);';
    const branches = range.text.split(fallback);
    if (branches.length !== 6) throw Error('Fused view sky field fallback policy drift');
    let lookup = replaceOne(range.text,
      'fn viewSkyFieldAtmosphere(rd: vec3f, bodyBlockRay: f32) -> vec4f {',
      'fn viewSkyFieldLookup(rd: vec3f, bodyBlockRay: f32) -> vec4f {');
    lookup = lookup.split(fallback).join('return vec4f(0.0, 0.0, 0.0, -1.0);');
    if (/\bintegrateAtmosphereSegment\s*\(/.test(lookup)) {
      throw Error('Fused view sky field unexpected lookup integral');
    }
    // Keep the expensive canonical fallback at one source call site.
    const wrapper = `
fn viewSkyFieldAtmosphere(rd: vec3f, bodyBlockRay: f32) -> vec4f {
  let cached = viewSkyFieldLookup(rd, bodyBlockRay);
  if (cached.a >= 0.0) { return cached; }
  return integrateAtmosphereSegment(rd, bodyBlockRay, false);
}
`;
    return selectStageModuleSource(
      source.slice(0, range.start) + lookup + wrapper + source.slice(range.end), entry);
  };
  return { producer, directPrepare: consumer(standalone.directPrepare, 'directMain'),
    specularSolar: consumer(standalone.specularSolar, 'specularMain') };
}
