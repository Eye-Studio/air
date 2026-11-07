import { APERTURE_LENS_STATE_ABI } from '../../engine/render/aperture-lens-state-plan.mjs';

const names = ['specular-prepare.wgsl', 'specular-expand.wgsl', 'specular-lighting.wgsl',
  'specular-solar-lighting.wgsl', 'specular-compose.wgsl'];
const once = (code, from, to) => {
  if (code.split(from).length !== 2) throw Error('Lens-state Specular anchor drift');
  return code.replace(from, to);
};

/** Optional compact tiled graph, not an ordinary renderer registration. The host
 * must retain exclusive optical primary ownership and one immutable frame/sample
 * across all stages. Bounds and sequence checks are not generation attestation. */
export function createLensStateSpecular({ h, graph, params } = {}) {
  const m = graph?.manifest;
  if (params?.primaryWater !== false || params?.primarySkyDeferred !== false
      || m?.primaryWater !== false || m.recordType !== 'SpecularCompactPixel' || m.bytesPerPixel !== 384
      || m.entryPoint !== 'specularMain' || JSON.stringify(Object.keys(graph.files ?? {})) !== JSON.stringify(names)
      || JSON.stringify(m.stages) !== JSON.stringify(names) || m.layouts?.SpecularCompactPixel?.stride !== 384
      || m.tileABI?.group !== 2 || m.tileABI.binding !== 1 || m.tileABI.bytes !== 16
      || m.binding?.group !== 2 || m.binding.binding !== 0)
    throw Error('Expected finalized dry non-deferred five-stage tiled compact Specular ABI');
  const canonical = h.manifest.buildSpecularTransportWGSL(h.ray, params);
  if (JSON.stringify(m) !== JSON.stringify(canonical.manifest)
      || names.some(name => graph.files[name] !== canonical.files[name]))
    throw Error('Canonical Specular graph drift or already specialized graph');
  const range = h.window.EngineSpecularTransportBuilder.functionRange;
  const selector = h.window.EngineWgslModuleSelector;
  const common = h.ray.createRayProGBufferCommonWGSL();
  const origin = range(common, 'proCameraPos').text.replace('fn proCameraPos(', 'fn apertureStateOrigin(');
  const cameraRay = range(common, 'proCameraRay').text;
  const header = h.ray.createRayHeaderWGSL(params.maxSpheres, params.worldGeometry);
  const legs = new Set(['integrateAtmosphereSegment', 'sunVisibilityFromCamera', 'sunVisibilityFromScene',
    'getSkyColorInternal', 'getPrimarySkyColorFromProMiss']);
  const anchors = new Set(['uCamPos', 'proCameraRay', 'intersectGravityBodyShellRange', 'heightAboveGravityBody',
    'orbitalLocalPoint', 'globalReliefRadialAltitude', 'globalReliefDirection', 'specularMain']);
  const files = {};
  for (const name of names) {
    let code = graph.files[name];
    if (/apertureState|@group\s*\(\s*3\s*\)/.test(code)) throw Error('Lens-state Specular namespace/group collision');
    const reachable = selector.selectStageModuleSource(code, 'specularMain');
    for (const match of selector.maskStageComments(reachable).matchAll(/\bfn\s+(\w+)\s*\(/g)) {
      const fn = range(code, match[1]).text;
      if (match[1] === 'proCameraRay' && fn !== cameraRay) throw Error('Canonical camera ray drift');
      if (!fn.includes('uCamPos()')) continue;
      if (match[1] === 'labSurfaceDifferentials') {
        if (fn !== range(h.ray.createRayBoxMaterialsWGSL(), match[1]).text)
          throw Error('Canonical labSurfaceDifferentials drift');
        code = once(code, fn, once(fn, 'let cameraRay = pos - uCamPos();',
          'let cameraRay = pos - apertureStateCameraPos();'));
      } else if (match[1] === 'intersectGlobalReliefDistance') {
        const anchor = 'normalize(uCamPos() - uBodyCenter()) * (R + uCameraHeight()) + ro - uCamPos()';
        if (fn.split(anchor).length !== 2 || fn.replace(anchor, '').includes('uCamPos()'))
          throw Error('Unaudited relief origin reconstruction');
      } else if (legs.has(match[1])) code = once(code, fn, fn.replaceAll('uCamPos()', 'apertureStateCameraPos()'));
      else if (!anchors.has(match[1])) throw Error(`Unaudited camera-origin consumer: ${match[1]}`);
    }
    const entry = range(code, 'specularMain').text;
    const bounds = '  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }';
    let updated = once(entry, bounds, bounds + `
  if (!aperturePixelSequenceValid(apertureStateSequence) || gid.z != 0u) { return; }
  let localPixel = glassTile.origin + gid.xy;
  let viewSize = vec2u(uResolution());
  if (any(localPixel >= viewSize) || any(textureDimensions(apertureStateDemand) != (viewSize + 7u) / 8u)) { return; }
  if ((textureLoad(apertureStateDemand, vec2i(localPixel / 8u), 0).r & 1u) == 0u) { return; }
  if (any(vec2u(pixel) >= textureDimensions(gbufHit3))) { return; }
  let storedLens = textureLoad(gbufHit3, pixel).zw;
  if (!all(storedLens >= vec2f(-1.0)) || !all(storedLens <= vec2f(1.0)) || dot(storedLens, storedLens) > 1.0) { return; }
  apertureStateLens = storedLens;
`);
    if (updated.includes('let camPos = uCamPos();')) updated = once(updated,
      'let camPos = uCamPos();', 'let camPos = apertureStateCameraPos();');
    if (updated.includes('proCameraRay(baseUv, vec2f(0.0), 0.0)')) updated = once(updated,
      'proCameraRay(baseUv, vec2f(0.0), 0.0)', 'proCameraRay(baseUv, apertureStateLens, apertureStateOpticalOn())');
    const helpers = `
@group(3) @binding(0) var<uniform> apertureStateSequence: vec4u;
@group(3) @binding(1) var apertureStateDemand: texture_2d<u32>;
var<private> apertureStateLens: vec2f;
fn apertureStateOpticalOn() -> f32 { return select(0.0, 1.0, any(apertureStateLens != vec2f(0.0))); }
${origin}
fn apertureStateCameraPos() -> vec3f {
  return apertureStateOrigin(vec2f(0.0), apertureStateLens, apertureStateOpticalOn());
}
`;
    // Finalized stages have already pruned camera getters unused by their old
    // entries. Restore only literal canonical getters needed by the new origin.
    for (const getter of ['uAperture', 'uFocusDist', 'uCamRight', 'uCamUp', 'uResolution', 'uCamPos'])
      if (!new RegExp(`\\bfn\\s+${getter}\\s*\\(`).test(code)) code += '\n' + range(header, getter).text;
    files[name] = selector.selectStageModuleSource(h.ray.createRayAperturePixelSamplingWGSL()
      + helpers + code.replace(entry, updated), 'specularMain');
  }
  return { ...structuredClone(graph), files, manifest: { ...structuredClone(m),
    apertureLensState: { group: 3, sequenceBinding: 0, demandBinding: 1, sequenceBytes: 16,
      source: `${APERTURE_LENS_STATE_ABI.target}.zw`, format: APERTURE_LENS_STATE_ABI.format,
      requiresExclusivePrimaryOwnership: APERTURE_LENS_STATE_ABI.requiresExclusivePrimaryOwnership },
    qaOnly: true, qualityAccepted: false, performanceAccepted: false, ordinaryAccepted: false } };
}
