/** Exact per-view solar data prototype. No ordinary renderer admission. */
(function () {
  function replaceOnce(source, before, after) {
    if (source.split(before).length !== 2) throw Error('Sky frame policy changed: ' + before);
    return source.replace(before, after);
  }

  function skyPolicy() {
    const ray = window.EngineShaderChunks.webgpuRay;
    const source = ray.createRaySkyWGSL();
    const sky = window.EngineWgslModuleSelector.functionRange(source, 'getSkyColorInternal').text;
    const start = '  let atmosphereThicknessForGlow =';
    const transmission = '  var sunViewTransmittance = vec3f(1.0);';
    const end = '  let sunViewLuma =';
    for (const marker of [start, transmission, end]) replaceOnce(sky, marker, marker);
    const a = sky.indexOf(start), b = sky.indexOf(transmission), c = sky.indexOf(end);
    if (!(a < b && b < c)) throw Error('Sky frame transmission ordering changed');
    return { source, sky, calculation: sky.slice(a, c), transmission: sky.slice(b, c) };
  }

  function createSkyFrameStructWGSL() {
    return `
struct SkyFrame {
  visibility: vec4f,
  cameraSolarTransmittance: vec4f,
}
`;
  }

  const RELIEF_ENABLED = 'fn globalReliefEnabled() -> bool {\n  return globalReliefHeaderOk();\n}';
  const SKY_FRAME_UNIFORM = '@group(0) @binding(19) var<uniform> skyFrameData: SkyFrame;';

  function createSkyFrameProducerWGSL(base, { reliefFrame = false } = {}) {
    if (typeof reliefFrame !== 'boolean') throw TypeError('reliefFrame must be boolean');
    if (typeof base !== 'string' || !base) throw TypeError('Unstaged scene source required');
    if (/@group\s*\(\s*2\s*\)/.test(base) || /\b(?:SkyFrame|skyFrameMain|skyFrameOutput)\b/.test(base)) {
      throw Error('Sky frame producer binding/name collision');
    }
    if (reliefFrame) {
      const canonical = window.EngineShaderChunks.webgpuRay.createGlobalReliefWGSL();
      if (!canonical || base.split(canonical).length !== 2) {
        throw Error('Relief frame requires canonical global-relief source/header');
      }
      const selector = window.EngineWgslModuleSelector;
      for (const name of ['globalReliefHeaderOk', 'globalReliefIndexOk', 'globalReliefEnabled']) {
        if (selector.functionRange(base, name).text !== selector.functionRange(canonical, name).text) {
          throw Error('Relief frame policy changed: ' + name);
        }
      }
    }
    const { calculation } = skyPolicy();
    const source = base + createSkyFrameStructWGSL() + `
@group(2) @binding(0) var<storage, read_write> skyFrameOutput: SkyFrame;
@compute @workgroup_size(1) fn skyFrameMain() {
  let sunDir = normalize(u.sunDirIntensity.xyz);
  let localUp = normalize(uCamPos() - uBodyCenter());
  let cameraVisibility = sunVisibilityFromCamera(sunDir);
  let sceneVisibility = sunVisibilityFromScene(sunDir);
${calculation}
  skyFrameOutput.visibility = vec4f(cameraVisibility, sceneVisibility, ${reliefFrame ? 'select(0.0, 1.0, globalReliefHeaderOk())' : '0.0'}, 0.0);
  skyFrameOutput.cameraSolarTransmittance = vec4f(sunViewTransmittance, 0.0);
}
`;
    return window.EngineWgslModuleSelector.selectStageModuleSource(source, 'skyFrameMain');
  }

  function createSkyFrameConsumerWGSL() {
    const { source, sky, transmission } = skyPolicy();
    let cached = replaceOnce(sky, 'sunVisibilityFromCamera(sunDir) * sunVisibilityFromScene(sunDir)',
      'skyFrameData.visibility.x * skyFrameData.visibility.y');
    cached = replaceOnce(cached, transmission,
      '  let sunViewTransmittance = skyFrameData.cameraSolarTransmittance.xyz;\n');
    return createSkyFrameStructWGSL() + `
@group(0) @binding(19) var<uniform> skyFrameData: SkyFrame;
` + replaceOnce(source, sky, cached);
  }

  function createReliefFrameConsumerWGSL(source) {
    if (typeof source !== 'string') throw TypeError('Relief frame source required');
    const selector = window.EngineWgslModuleSelector;
    const masked = selector.maskStageComments(source);
    if (!/\bfn\s+globalReliefEnabled\s*\(/.test(masked)) return source;
    const wrapper = selector.functionRange(source, 'globalReliefEnabled');
    if (wrapper.text !== RELIEF_ENABLED) throw Error('Relief frame policy changed: globalReliefEnabled');

    const struct = createSkyFrameStructWGSL();
    const hasFrame = /\b(?:SkyFrame|skyFrameData)\b/.test(masked);
    let remainder = source;
    if (hasFrame) {
      if (source.split(struct).length !== 2 || source.split(SKY_FRAME_UNIFORM).length !== 2) {
        throw Error('Relief frame consumer binding/name collision');
      }
      remainder = source.replace(struct, '').replace(SKY_FRAME_UNIFORM, '');
    }
    const rest = selector.maskStageComments(remainder);
    if (/\b(?:SkyFrame|skyFrameMain|skyFrameOutput)\b/.test(rest)
      || /\b(?:fn|struct|alias|const|override|let|var(?:\s*<[^>]*>)?)\s+skyFrameData\b/.test(rest)
      || /@group\s*\(\s*0\s*\)\s*@binding\s*\(\s*19\s*\)/.test(rest)
      || /@binding\s*\(\s*19\s*\)\s*@group\s*\(\s*0\s*\)/.test(rest)) {
      throw Error('Relief frame consumer binding/name collision');
    }
    const cached = source.slice(0, wrapper.start)
      + 'fn globalReliefEnabled() -> bool {\n  return skyFrameData.visibility.z > 0.5;\n}'
      + source.slice(wrapper.end);
    return (hasFrame ? '' : struct + '\n' + SKY_FRAME_UNIFORM + '\n') + cached;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createSkyFrameStructWGSL, createSkyFrameProducerWGSL, createSkyFrameConsumerWGSL,
    createReliefFrameConsumerWGSL,
  });
})();
