(function () {
  const CHARACTER_ANIM_OPTIONS = [
    { value: '', label: 'Авто (игра)' },
    { value: 'idle', label: 'Idle / breathing' },
    { value: 'running', label: 'Running' },
    { value: 'running2', label: 'Running sprint' },
    { value: 'jumping', label: 'Jumping' },
    { value: 'runningJump', label: 'Running jump' },
    { value: 'falling', label: 'Falling' },
  ];

  function shadowMethodValue(value) {
    if (value === 'hard') return 0;
    if (value === 'poisson') return 2;
    return 3;
  }

  function dofModeValue(value) {
    if (value === 'multiply') return 1;
    if (value === 'noise') return 2;
    if (value === 'smoothGpu') return 3;
    return 0;
  }

  function reflectionBlurMethodValue(value) {
    if (value === 'noise') return 1;
    if (value === 'poisson') return 2;
    return 0;
  }

  function ambientMethodValue(value) {
    if (value === 'flat') return 1;
    if (value === 'hemi') return 2;
    return 0;
  }

  /** Engine-owned settings: DOM id → state field + parser */
  const SETTING_BINDINGS = [
    { id: 'fov', field: 'fov', parse: (el) => parseFloat(el.value) },
    { id: 'aperture', field: 'aperture', parse: (el) => (parseFloat(el.value) / 100) * 0.4 },
    { id: 'gravity', field: 'gravityK', parse: (el) => parseFloat(el.value) / 100 },
    { id: 'floorBounce', field: 'floorBounceGlobal', parse: (el) => parseFloat(el.value) / 100 },
    { id: 'objBounce', field: 'objBounceGlobal', parse: (el) => parseFloat(el.value) / 100 },
    { id: 'reflectionMaxDist', field: 'reflectionMaxDist', parse: (el) => parseFloat(el.value) },
    { id: 'enableSun', field: 'enableSun', parse: (el) => el.checked },
    { id: 'sunElevation', field: 'sunElevation', parse: (el) => parseFloat(el.value) },
    { id: 'sunAzimuth', field: 'sunAzimuth', parse: (el) => parseFloat(el.value) },
    { id: 'sunIntensity', field: 'sunIntensity', parse: (el) => parseFloat(el.value) },
    { id: 'enableAtmosphere', field: 'enableAtmosphere', parse: (el) => el.checked },
    { id: 'forestGrass', field: 'enableForestGrass', parse: (el) => el.checked },
    { id: 'adaptiveAtmosphere', field: 'adaptiveAtmosphere', parse: (el) => el.checked },
    { id: 'atmosphereDensity', field: 'atmosphereDensity', parse: (el) => parseFloat(el.value) / 100 },
    { id: 'atmosphereThickness', field: 'atmosphereThickness', parse: (el) => parseFloat(el.value) / 100 },
    { id: 'atmosphereR', field: 'atmosphereColor.r', parse: (el) => parseFloat(el.value) / 100 },
    { id: 'atmosphereG', field: 'atmosphereColor.g', parse: (el) => parseFloat(el.value) / 100 },
    { id: 'atmosphereB', field: 'atmosphereColor.b', parse: (el) => parseFloat(el.value) / 100 },
    { id: 'enableCloudLayer', field: 'enableCloudLayer', parse: (el) => el.checked },
    { id: 'cloudLayerBottom', field: 'cloudLayerBottom', parse: (el) => parseFloat(el.value) },
    { id: 'cloudLayerTop', field: 'cloudLayerTop', parse: (el) => parseFloat(el.value) },
    { id: 'cloudLayerDensity', field: 'cloudLayerDensity', parse: (el) => parseFloat(el.value) / 100 },
    { id: 'lightIntensity', field: 'lightIntensity', parse: (el) => parseFloat(el.value) },
    { id: 'lightR', field: 'lightColor.r', parse: (el) => parseFloat(el.value) / 100 },
    { id: 'lightG', field: 'lightColor.g', parse: (el) => parseFloat(el.value) / 100 },
    { id: 'lightB', field: 'lightColor.b', parse: (el) => parseFloat(el.value) / 100 },
    { id: 'pixelScale', field: 'pixelScale', parse: (el) => Math.round(parseFloat(el.value)) },
    { id: 'temporalBlend', field: 'temporalBlend', parse: (el) => parseFloat(el.value) / 100 },
    { id: 'motionBlur', field: 'motionBlur', parse: (el) => parseFloat(el.value) / 100 },
    { id: 'glowStrength', field: 'glowStrength', parse: (el) => parseFloat(el.value) / 100 },
    { id: 'lensGhosts', field: 'lensGhosts', parse: (el) => el.checked },
    { id: 'lensStreak', field: 'lensStreak', parse: (el) => el.checked },
    { id: 'manualFocusDist', field: 'manualFocusDist', parse: (el) => parseFloat(el.value) },
    { id: 'crosshair', field: 'showCrosshair', parse: (el) => el.checked },
    { id: 'enableShadows', field: 'enableShadows', parse: (el) => el.checked },
    { id: 'shadowMethod', field: 'shadowMethod', parse: (el) => shadowMethodValue(el.value) },
    { id: 'characterShadowBackend', field: 'characterShadowBackend', parse: (el) => (el.value === 'gpu' ? 'gpu' : 'cpu') },
    { id: 'enableReflections', field: 'enableReflections', parse: (el) => el.checked },
    { id: 'enableSmartReflections', field: 'enableSmartReflections', parse: (el) => el.checked },
    { id: 'reflectionBlurMethod', field: 'reflectionBlurMethod', parse: (el) => reflectionBlurMethodValue(el.value) },
    { id: 'enableReflectionShadows', field: 'enableReflectionShadows', parse: (el) => el.checked },
    { id: 'dofMode', field: 'dofMode', parse: (el) => dofModeValue(el.value) },
    { id: 'dofNoiseResample', field: 'dofNoiseResample', parse: (el) => el.checked },
    { id: 'ambientMethod', field: 'ambientMethod', parse: (el) => ambientMethodValue(el.value) },
    { id: 'autoISO', field: 'autoISO', parse: (el) => el.checked },
    { id: 'enableAA', field: 'enableAA', parse: (el) => el.checked },
    { id: 'autoFocus', field: 'autoFocus', parse: (el) => el.checked },
    { id: 'thirdPerson', field: 'thirdPerson', parse: (el) => el.checked },
    { id: 'handheldCam', field: 'enableHandheld', parse: (el) => el.checked },
    { id: 'stereo3d', field: 'enableStereo', parse: (el) => el.checked },
    { id: 'stereoSep', field: 'stereoSeparation', parse: (el) => parseFloat(el.value) / 100 },
    { id: 'computePost', field: 'computePostMode', parse: (el) => (el.value === 'sharpen' ? 1 : 0) },
    { id: 'computeSharpness', field: 'computeSharpness', parse: (el) => parseFloat(el.value) / 100 },
    { id: 'renderSolver', field: 'renderSolverMode', parse: (el) => (el.value === 'path' ? 1 : 0) },
    { id: 'indirectTechnique', field: 'indirectTechnique', parse: (el) => (el.value === 'reconstructed' ? 'reconstructed' : 'exact') },
    { id: 'webgpuUpscaler', field: 'webgpuUpscaler', parse: (el) => el.checked },
    { id: 'proceduralMipFiltering', field: 'proceduralMipFiltering', parse: (el) => el.checked },
    { id: 'webgpuFrameGen', field: 'webgpuFrameGen', parse: (el) => el.checked },
    { id: 'webgpuFrameGenMode', field: 'webgpuFrameGenMode', parse: (el) => (el.value === 'reproject' ? 2 : 1) },
    { id: 'webgpuRenderFps', field: 'webgpuRenderFps', parse: (el) => parseFloat(el.value) },
    { id: 'targetFps', field: 'targetFps', parse: (el) => parseFloat(el.value) },
    { id: 'characterAnimSelect', field: 'characterPreviewAnim', parse: (el) => el.value },
  ];

  function setNestedField(target, path, value) {
    const parts = path.split('.');
    let node = target;
    for (let i = 0; i < parts.length - 1; i++) {
      const key = parts[i];
      if (!node[key] || typeof node[key] !== 'object') node[key] = {};
      node = node[key];
    }
    node[parts[parts.length - 1]] = value;
  }

  function getNestedField(target, path) {
    return path.split('.').reduce((node, key) => node?.[key], target);
  }

  function readInitialState(elements) {
    const state = {
      atmosphereColor: { r: 0.5, g: 0.6, b: 0.85 },
      lightColor: { r: 1, g: 1, b: 1 },
      characterPreviewAnim: '',
    };
    for (const binding of SETTING_BINDINGS) {
      const el = elements[binding.id] || document.getElementById(binding.id);
      if (!el) continue;
      setNestedField(state, binding.field, binding.parse(el));
    }
    return state;
  }

  function bindSettingsToState(state, elements, onChange) {
    for (const binding of SETTING_BINDINGS) {
      const el = elements[binding.id] || document.getElementById(binding.id);
      if (!el) continue;
      const eventName = el.type === 'checkbox' || el.tagName === 'SELECT' ? 'change' : 'input';
      el.addEventListener(eventName, () => {
        const value = binding.parse(el);
        setNestedField(state, binding.field, value);
        onChange?.(binding.field, value, el);
      });
    }
  }

  window.EngineSettingsRegistry = {
    LAYER: 'engine',
    CHARACTER_ANIM_OPTIONS,
    SETTING_BINDINGS,
    readInitialState,
    bindSettingsToState,
    getNestedField,
    setNestedField,
    shadowMethodValue,
    dofModeValue,
  };
})();
