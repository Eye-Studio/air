import { APERTURE_LENS_STATE_ABI } from '../../engine/render/aperture-lens-state-plan.mjs';

export const OPTICAL_STAGE_BINDINGS = Object.freeze({ group: 3, sequenceBinding: 0, demandBinding: 1,
  sequenceBytes: 16, target: APERTURE_LENS_STATE_ABI.target, channels: APERTURE_LENS_STATE_ABI.channels });
const once = (source, from, to) => {
  if (source.split(from).length !== 2) throw Error('Optical stage source anchor drift');
  return source.replace(from, to);
};

/** Common tiled-stage camera specialization. Role wrappers must first validate
 * their canonical graph, layout and lane ownership. It does not attest freshness. */
export function adaptOpticalCameraStage({ h, source, params, entryPoint, laneCount }) {
  if (!['specularMain', 'glossyMain', 'glassMain'].includes(entryPoint)
      || !Number.isInteger(laneCount) || laneCount < 1 || laneCount > 12)
    throw Error('Unsupported optical stage entry or lane count');
  if (/apertureState|@group\s*\(\s*3\s*\)/.test(source)) throw Error('Optical stage namespace/group collision');
  const range = h.window.EngineDirectTransportBuilder.functionRange, selector = h.window.EngineWgslModuleSelector;
  const common = h.ray.createRayProGBufferCommonWGSL(), canonicalRay = range(common, 'proCameraRay').text;
  const origin = range(common, 'proCameraPos').text.replace('fn proCameraPos(', 'fn apertureStateOrigin(');
  const legs = new Set(['integrateAtmosphereSegment', 'sunVisibilityFromCamera', 'sunVisibilityFromScene',
    'getSkyColorInternal', 'getPrimarySkyColorFromProMiss']);
  const anchors = new Set(['uCamPos', 'proCameraRay', 'intersectGravityBodyShellRange', 'heightAboveGravityBody',
    'orbitalLocalPoint', 'globalReliefRadialAltitude', 'globalReliefDirection', entryPoint]);
  const reachable = selector.selectStageModuleSource(source, entryPoint);
  for (const match of selector.maskStageComments(reachable).matchAll(/\bfn\s+(\w+)\s*\(/g)) {
    const body = range(source, match[1]).text;
    if (match[1] === 'proCameraRay' && body !== canonicalRay) throw Error('Canonical camera ray drift');
    if (!body.includes('uCamPos()')) continue;
    if (match[1] === 'labSurfaceDifferentials') {
      if (body !== range(h.ray.createRayBoxMaterialsWGSL(), match[1]).text) throw Error('Canonical material differential drift');
      source = source.replace(body, once(body, 'let cameraRay = pos - uCamPos();', 'let cameraRay = pos - apertureStateCameraPos();'));
    } else if (entryPoint === 'glassMain' && ['glassStagePrepare', 'glassTransmissionPrepare',
      'glassSpecularGlint', 'composeGlassColor'].includes(match[1])) {
      const predicate = 'insideOrbitalTube(uCamPos() - uBodyCenter())';
      if (body.split(predicate).length !== 2 || body.replace(predicate, '').includes('uCamPos()'))
        throw Error(`Unaudited Glass medium predicate: ${match[1]}`);
      source = source.replace(body, body.replace(predicate, 'insideOrbitalTube(apertureStateCameraPos() - uBodyCenter())'));
    } else if (match[1] === 'intersectGlobalReliefDistance') {
      const anchor = 'normalize(uCamPos() - uBodyCenter()) * (R + uCameraHeight()) + ro - uCamPos()';
      if (body.split(anchor).length !== 2 || body.replace(anchor, '').includes('uCamPos()')) throw Error('Unaudited relief origin reconstruction');
    } else if (legs.has(match[1])) source = source.replace(body, body.replaceAll('uCamPos()', 'apertureStateCameraPos()'));
    else if (!anchors.has(match[1])) throw Error(`Unaudited camera-origin consumer: ${match[1]}`);
  }
  const entry = range(source, entryPoint).text;
  const bounds = '  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }';
  let updated = once(entry, bounds, bounds + `
  if (!aperturePixelSequenceValid(apertureStateSequence) || gid.z >= ${laneCount}u) { return; }
  let opticalLocalPixel = glassTile.origin + gid.xy;
  let opticalViewSize = vec2u(uResolution());
  if (any(opticalLocalPixel >= opticalViewSize) || any(textureDimensions(apertureStateDemand) != (opticalViewSize + 7u) / 8u)) { return; }
  if ((textureLoad(apertureStateDemand, vec2i(opticalLocalPixel / 8u), 0).r & 1u) == 0u) { return; }
  if (any(vec2u(pixel) >= textureDimensions(gbufHit3))) { return; }
  let opticalStoredLens = textureLoad(gbufHit3, pixel).zw;
  if (!all(opticalStoredLens >= vec2f(-1.0)) || !all(opticalStoredLens <= vec2f(1.0)) || dot(opticalStoredLens, opticalStoredLens) > 1.0) { return; }
  apertureStateLens = opticalStoredLens;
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
  const header = h.ray.createRayHeaderWGSL(params.maxSpheres, params.worldGeometry);
  for (const getter of ['uAperture', 'uFocusDist', 'uCamRight', 'uCamUp', 'uResolution', 'uCamPos'])
    if (!new RegExp(`\\bfn\\s+${getter}\\s*\\(`).test(source)) source += '\n' + range(header, getter).text;
  return selector.selectStageModuleSource(h.ray.createRayAperturePixelSamplingWGSL()
    + helpers + source.replace(entry, updated), entryPoint);
}
