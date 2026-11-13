import { createAerialVolumeLayout } from '../../engine/render/aerial-volume-layout.mjs';

function once(source, before, after) {
  if (source.split(before).length !== 2) throw Error(`Aerial volume source contract changed: ${before}`);
  return source.replace(before, after);
}

function replaceComputeEntry(source, selector, name, replacement) {
  const range = selector.functionRange(source, name);
  const attribute = '@compute @workgroup_size(8, 8)';
  const start = source.lastIndexOf(attribute, range.start);
  if (start < 0 || source.slice(start, range.start).trim() !== attribute)
    throw Error(`Aerial volume entry attributes changed: ${name}`);
  return source.slice(0, start) + replacement + source.slice(range.end);
}

/** OFF source factory; callers must own matching 3D layouts and same-frame lifetime. */
export function buildAerialVolume(window, source, options) {
  const layout = createAerialVolumeLayout({ ...options, width: 1, height: 1,
    maxTextureDimension3D: 2048, maxBytes: 64 * 1024 ** 2 });
  const volumeConfig = Object.freeze({ tilePixels: options.tilePixels,
    depthSegments: layout.depthSegments, farDistance: layout.farDistance, depthScale: layout.depthScale });
  const selector = window.EngineWgslModuleSelector;
  // Authenticate the complete ordinary graph and reuse its existing typed compositor.
  const field = window.EngineAerialField.build(source);
  const core = selector.functionRange(source, 'integrateAtmosphereSegment').text;
  if (!core.includes('-> AtmosphereTransport')) throw Error('Aerial volume requires RGB transport');
  let instrumented = once(core, 'fn integrateAtmosphereSegment(', 'fn aerialVolumeIntegrate(');
  instrumented = once(instrumented, '-> AtmosphereTransport', '-> AerialVolumeSample');
  instrumented = instrumented.replaceAll('return AtmosphereTransport(vec3f(0.0), vec3f(1.0));',
    'return AerialVolumeSample(vec3f(0.0), vec3f(1.0), 0u);');
  instrumented = once(instrumented, '  var scatter = vec3f(0.0);',
    '  var scatter = vec3f(0.0);\n  var visibilityMask = 0u;');
  instrumented = once(instrumented, '    if (odSun >= 0.0) {',
    '    if (odSun >= 0.0) {\n      visibilityMask |= 1u << u32(i);');
  instrumented = once(instrumented, 'return AtmosphereTransport(scatter, transView);',
    'return AerialVolumeSample(scatter, transView, visibilityMask);');
  const literal = value => Number(value).toExponential(9);
  const common = `
const AERIAL_VOLUME_TILE: u32 = ${volumeConfig.tilePixels}u;
const AERIAL_VOLUME_SEGMENTS: u32 = ${volumeConfig.depthSegments}u;
const AERIAL_VOLUME_FAR: f32 = ${literal(layout.farDistance)};
const AERIAL_VOLUME_SCALE: f32 = ${literal(layout.depthScale)};
const AERIAL_VOLUME_LOG_RANGE: f32 = ${literal(layout.logRange)};
fn aerialVolumeGrid() -> vec2u {
  let extent = vec2u(uResolution()) - vec2u(1u);
  return extent / AERIAL_VOLUME_TILE + select(vec2u(0u), vec2u(1u),
    extent % AERIAL_VOLUME_TILE != vec2u(0u)) + vec2u(1u);
}
fn aerialVolumeLogOnePlus(x: f32) -> f32 {
  if (x < 0.01) { return x * (1.0 + x * (-0.5 + x * (1.0 / 3.0 + x * (-0.25 + x * 0.2)))); }
  return log(1.0 + x);
}
fn aerialVolumeDepth(slice: u32) -> f32 {
  if (slice == 0u) { return 0.0; }
  if (slice == AERIAL_VOLUME_SEGMENTS) { return AERIAL_VOLUME_FAR; }
  let x = AERIAL_VOLUME_LOG_RANGE * f32(slice) / f32(AERIAL_VOLUME_SEGMENTS);
  if (x < 0.01) {
    return AERIAL_VOLUME_SCALE * x * (1.0 + x * (0.5 + x * (1.0 / 6.0 + x * (1.0 / 24.0 + x / 120.0))));
  }
  return AERIAL_VOLUME_SCALE * (exp(x) - 1.0);
}
fn aerialVolumeFinite(scatter: vec3f, transmission: vec3f) -> bool {
  return all(scatter >= vec3f(0.0)) && all(scatter <= vec3f(3.402823466e38))
    && all(transmission >= vec3f(0.0)) && all(transmission <= vec3f(1.0));
}
`;
  const fractionalUv = selector.functionRange(source, 'proScreenUv').text
    .replace('fn proScreenUv(pixel: vec2i,', 'fn aerialVolumeScreenUv(pixel: vec2f,');
  const producerEntry = `
struct AerialVolumeSample { scatter: vec3f, transmission: vec3f, visibilityMask: u32, }
${common}
${fractionalUv}
${instrumented}
@compute @workgroup_size(8, 8, 1)
fn aerialVolumeMain(@builtin(global_invocation_id) gid: vec3u) {
  let grid = aerialVolumeGrid();
  if (any(gid.xy >= grid) || gid.z > AERIAL_VOLUME_SEGMENTS) { return; }
  let coord = vec3i(i32(gid.x * 2u), i32(gid.y), i32(gid.z));
  textureStore(aerialField, coord, vec4f(0.0));
  if (!(u.atmosphereParams.z > 0.5) || waterContains(uCamPos()) || uGravityBodyRadius() <= 1.0) { return; }
  if (gid.z == 0u) {
    textureStore(aerialField, coord, vec4f(0.0, 0.0, 0.0, 4097.0));
    textureStore(aerialField, coord + vec3i(1, 0, 0), vec4f(1.0, 1.0, 1.0, 0.0));
    return;
  }
  let localPixel = vec2f(gid.xy) / vec2f(max(grid - vec2u(1u), vec2u(1u)))
    * (uResolution() - vec2f(1.0));
  let rd = proCameraRay(aerialVolumeScreenUv(localPixel + vec2f(uEyeOffsetX(), 0.0),
    vec2u(uResolution())), vec2f(0.0), 0.0);
  let depth = aerialVolumeDepth(gid.z);
  // Never integrate through the solid reference body, even if the endpoint re-emerges.
  let up = normalize(uCamPos() - uBodyCenter());
  let closest = clamp(-(uGravityBodyRadius() + uCameraHeight()) * dot(up, rd), 0.0, depth);
  if (heightAboveGravityBody(uCamPos() + rd * closest) < 0.0) { return; }
  let value = aerialVolumeIntegrate(rd, depth, false);
  if (!aerialVolumeFinite(value.scatter, value.transmission)) { return; }
  textureStore(aerialField, coord, vec4f(value.scatter, f32(value.visibilityMask + 1u)));
  textureStore(aerialField, coord + vec3i(1, 0, 0), vec4f(value.transmission, depth));
}
`;
  let producer = once(field.producer,
    'var aerialField: texture_storage_2d<rgba32float, write>', 'var aerialField: texture_storage_3d<rgba32float, write>');
  producer = replaceComputeEntry(producer, selector, 'aerialFieldMain', producerEntry);
  const resolveEntry = `
${common}
struct AerialVolumeLookup { value: AtmosphereTransport, valid: bool, }
fn aerialVolumeLookup(local: vec2u, distance: f32) -> AerialVolumeLookup {
  let identity = AtmosphereTransport(vec3f(0.0), vec3f(1.0));
  if (!(distance >= 0.0 && distance <= AERIAL_VOLUME_FAR) || uGravityBodyRadius() <= 1.0) {
    return AerialVolumeLookup(identity, false);
  }
  let grid = aerialVolumeGrid();
  let node = vec2f(local) / max(uResolution() - vec2f(1.0), vec2f(1.0)) * vec2f(grid - vec2u(1u));
  let z = select(aerialVolumeLogOnePlus(distance / AERIAL_VOLUME_SCALE)
    / AERIAL_VOLUME_LOG_RANGE * f32(AERIAL_VOLUME_SEGMENTS), f32(AERIAL_VOLUME_SEGMENTS), distance == AERIAL_VOLUME_FAR);
  let location = vec3f(node, clamp(z, 0.0, f32(AERIAL_VOLUME_SEGMENTS)));
  let low = vec3u(floor(location));
  let high = min(low + vec3u(1u), vec3u(grid - vec2u(1u), AERIAL_VOLUME_SEGMENTS));
  var fraction = fract(location);
  let nearDepth = aerialVolumeDepth(low.z);
  let farDepth = aerialVolumeDepth(high.z);
  if (!(distance >= nearDepth && distance <= farDepth)) { return AerialVolumeLookup(identity, false); }
  fraction.z = select(0.0, (distance - nearDepth) / max(farDepth - nearDepth, 1e-30), farDepth > nearDepth);
  var scatter = vec3f(0.0);
  var transmission = vec3f(0.0);
  var signature = 0.0;
  for (var corner = 0u; corner < 8u; corner++) {
    let upper = vec3u(corner & 1u, (corner >> 1u) & 1u, (corner >> 2u) & 1u) != vec3u(0u);
    let weight3 = select(vec3f(1.0) - fraction, fraction, upper);
    let weight = weight3.x * weight3.y * weight3.z;
    if (weight <= 0.0) { continue; }
    let nodeCoord = select(low, high, upper);
    let coord = vec3i(i32(nodeCoord.x * 2u), i32(nodeCoord.y), i32(nodeCoord.z));
    let record = textureLoad(aerialField, coord);
    let transfer = textureLoad(aerialField, coord + vec3i(1, 0, 0));
    if (!(record.a >= 1.0 && record.a <= 4097.0) || transfer.w != aerialVolumeDepth(nodeCoord.z)
        || !aerialVolumeFinite(record.rgb, transfer.rgb)) {
      return AerialVolumeLookup(identity, false);
    }
    // Disagreeing sampled Sun masks force fallback. Agreement is NOT an error bound.
    if (record.a != 4097.0) {
      if (signature != 0.0 && record.a != signature) { return AerialVolumeLookup(identity, false); }
      signature = record.a;
    }
    scatter += record.rgb * weight;
    transmission += transfer.rgb * weight;
  }
  return AerialVolumeLookup(AtmosphereTransport(scatter, transmission), aerialVolumeFinite(scatter, transmission));
}
@compute @workgroup_size(8, 8)
fn atmosphereMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = proPixelCoord(gid);
  let dims = textureDimensions(gbufHit0);
  if (any(vec2u(pixel) >= dims)) { return; }
  let hit = loadPrimaryHit(pixel);
  let rd = proCameraRay(proScreenUv(pixel, dims), vec2f(0.0), 0.0);
  var atmosphereLayer = AtmosphereTransport(vec3f(0.0), vec3f(1.0));
  if (hit.t > 0.0 && hit.isRing < 0.5 && u.atmosphereParams.z > 0.5 && !waterContains(uCamPos())) {
    let lookup = aerialVolumeLookup(gid.xy, hit.t);
    if (lookup.valid) { atmosphereLayer = lookup.value; }
    else { atmosphereLayer = integrateAtmosphereToResolvedSurface(rd, hit.t); }
  }
  let staged = textureLoad(fxTemp, pixel);
  var color = staged.rgb;
  if (!waterContains(uCamPos())) {
    color = applyProEffectsAtmosLayer(rd, hit, color, hit.t, true, atmosphereLayer);
  }
  textureStore(fxColor, pixel, vec4f(color, 1.0));
}
`;
  let resolve = once(field.resolve,
    'var aerialField: texture_storage_2d<rgba32float, read>', 'var aerialField: texture_storage_3d<rgba32float, read>');
  resolve = replaceComputeEntry(resolve, selector, 'atmosphereMain', resolveEntry);
  return Object.freeze({ producer, resolve, volumeConfig });
}
