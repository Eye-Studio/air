import { APERTURE_LENS_STATE_ABI as stateABI } from '../../engine/render/aperture-lens-state-plan.mjs';
const once = (source, from, to) => {
  if (source.split(from).length !== 2) throw Error('Optical lens-state source contract changed');
  return source.replace(from, to);
};

function visibilityState(source, h) {
  if (source.includes('apertureQuantizedStateLens')) throw Error('Lens-state visibility already specialized');
  const entry = h.window.EngineDirectTransportBuilder.functionRange(source, 'apertureVisibilityMain').text;
  let replacement = once(entry,
    'let opticalOn = select(0.0, 1.0, any(apertureSample.xy != vec2f(0.0)));',
    'let stateLens = apertureQuantizedStateLens(apertureSample.xy);\n  let opticalOn = select(0.0, 1.0, any(stateLens != vec2f(0.0)));');
  replacement = once(replacement, 'proCameraPos(baseUv, apertureSample.xy, opticalOn)', 'proCameraPos(baseUv, stateLens, opticalOn)');
  replacement = once(replacement, 'proCameraRay(baseUv, apertureSample.xy, opticalOn)', 'proCameraRay(baseUv, stateLens, opticalOn)');
  replacement = once(replacement, 'let direction = proCameraRay(baseUv, stateLens, opticalOn);',
    'let direction = proCameraRay(baseUv, stateLens, opticalOn);\n  aperturePrimaryOrigin = origin;');
  replacement = once(replacement, 'storePrimaryHit(pixel, traceScene(origin, direction));',
    'let stateHit = traceScene(origin, direction);\n  storePrimaryHit(pixel, stateHit);\n  textureStore(gbufHit3, pixel, vec4f(stateHit.uv, stateLens));');
  source = once(source, '  textureStore(gbufHit3, pixel, vec4f(hit.uv, 0.0, 0.0));', '  // Hit3 is published by the optical entry with its authoritative lens.');
  if (source.includes('fn labSurfaceDifferentials(')) {
    const range = h.window.EngineDirectTransportBuilder.functionRange;
    const differentials = range(source, 'labSurfaceDifferentials').text;
    const canonical = range(h.ray.createRayBoxMaterialsWGSL(), 'labSurfaceDifferentials').text;
    if (differentials !== canonical) throw Error('Optical material differential policy changed');
    source = source.replace(differentials, once(differentials, 'pos - uCamPos()', 'pos - aperturePrimaryOrigin'));
  }
  const quantizer = `
var<private> aperturePrimaryOrigin: vec3f;
fn apertureQuantizedStateLens(lens: vec2f) -> vec2f {
  let rounded = quantizeToF16(lens);
  if (dot(rounded, rounded) <= 1.0) { return rounded; }
  // One F16 rounding step can push a boundary point outside the aperture.
  // The inward margin exceeds the largest unit-disc F16 coordinate error.
  return quantizeToF16(lens * 0.9990234375);
}
`;
  return h.window.EngineWgslModuleSelector.selectStageModuleSource(quantizer + source.replace(entry, replacement), 'apertureVisibilityMain');
}

function directState(graph, h) {
  const range = h.window.EngineDirectTransportBuilder.functionRange, files = {};
  for (const [name, initial] of Object.entries(graph.files)) {
    if (initial.includes('apertureStateLens')) throw Error('Lens-state Direct already specialized');
    let source = initial;
    for (const helper of ['apertureDirectOpticalOn', 'apertureDirectCameraPos']) {
      const body = range(source, helper).text;
      source = source.replace(body, once(body, 'apertureSample.xy', 'apertureStateLens'));
    }
    const entry = range(source, 'directMain').text;
    let replacement = once(entry, 'let camPos = apertureDirectCameraPos();', `
  let stateLens = textureLoad(gbufHit3, pixel).zw;
  if (!all(stateLens >= vec2f(-1.0)) || !all(stateLens <= vec2f(1.0)) || dot(stateLens, stateLens) > 1.0) { return; }
  apertureStateLens = stateLens;
  let camPos = apertureDirectCameraPos();`);
    replacement = once(replacement, 'proCameraRay(baseUv, apertureSample.xy, apertureDirectOpticalOn())',
      'proCameraRay(baseUv, apertureStateLens, apertureDirectOpticalOn())');
    files[name] = h.window.EngineWgslModuleSelector.selectStageModuleSource(
      'var<private> apertureStateLens: vec2f;\n' + source.replace(entry, replacement), 'directMain');
  }
  return { ...graph, files, manifest: { ...graph.manifest, opticalLensStateABI: stateABI,
    limitations: [...graph.manifest.limitations,
      'Hit3 lens state requires exclusive optical primary ownership; stale/late-raster metadata is not detected by lens bounds.'] } };
}

/** Scoped factories, not a mutation of the ordinary renderer or a readiness flag.
 * The host must prohibit late pinhole raster overwrites of optical primary data. */
export function withApertureLensState(h) {
  const builder = h.window.EngineDirectTransportBuilder, manifest = h.manifest;
  const scopedBuilder = Object.freeze({ ...builder,
    createApertureDirectTransport: graph => directState(builder.createApertureDirectTransport(graph), h),
  });
  const scopedManifest = Object.freeze({ ...manifest,
    buildRayPassWGSL: (ray, id, params) => {
      const code = manifest.buildRayPassWGSL(ray, id, params);
      return id === 'apertureVisibility' ? visibilityState(code, h) : code;
    },
  });
  return { ...h, window: { ...h.window, EngineDirectTransportBuilder: scopedBuilder, EngineRayPassManifest: scopedManifest },
    manifest: scopedManifest, opticalLensStateABI: stateABI };
}
