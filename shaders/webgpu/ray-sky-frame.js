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

  function createSkyFrameProducerWGSL(base) {
    if (typeof base !== 'string' || !base) throw TypeError('Unstaged scene source required');
    if (/@group\s*\(\s*2\s*\)/.test(base) || /\b(?:SkyFrame|skyFrameMain|skyFrameOutput)\b/.test(base)) {
      throw Error('Sky frame producer binding/name collision');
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
  skyFrameOutput.visibility = vec4f(cameraVisibility, sceneVisibility, 0.0, 0.0);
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

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createSkyFrameStructWGSL, createSkyFrameProducerWGSL, createSkyFrameConsumerWGSL,
  });
})();
