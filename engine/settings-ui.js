(function () {
  let instance;
  function byId(id) {
    return document.getElementById(id);
  }

  function createSettingsUI() {
    if (instance) return instance;
    const weatherApi = window.EngineWaterWeatherControls;
    const weatherContainer = byId('waterWeatherControls');
    if (!weatherApi || !weatherContainer) throw new Error('Water weather controls contract/container required');
    for (const control of weatherApi.CONTROLS) {
      const label = document.createElement('label');
      label.textContent = control.label;
      const input = document.createElement('input');
      input.type = 'range';
      input.id = control.id;
      input.min = String(control.min);
      input.max = String(control.max);
      input.step = String(control.step);
      input.value = String(control.default);
      label.appendChild(input);
      weatherContainer.appendChild(label);
    }
    const elements = {
      settingsBtn: byId('settingsBtn'),
      cameraModeToggle: byId('cameraModeToggle'),
      cameraHud: byId('cameraHud'),
      fpsHud: byId('fpsHud'),
      clockHud: byId('clockHud'),
      controlsPanel: byId('controls'),
      settingsOverlay: byId('settingsOverlay'),
      closeSettingsBtn: byId('closeSettingsBtn'),
      rhiBackendStatus: byId('rhiBackendStatus'),
      physicsBackendSelect: byId('physicsBackend'),
      physicsBackendStatus: byId('physicsBackendStatus'),
      computePostSelect: byId('computePost'),
      computeSharpnessSlider: byId('computeSharpness'),
      webgpuUpscalerCheckbox: byId('webgpuUpscaler'),
      proceduralMipFilteringCheckbox: byId('proceduralMipFiltering'),
      webgpuFrameGenCheckbox: byId('webgpuFrameGen'),
      webgpuFrameGenModeSelect: byId('webgpuFrameGenMode'),
      webgpuRenderFpsSelect: byId('webgpuRenderFps'),
      targetFpsSelect: byId('targetFps'),
      fovSlider: byId('fov'),
      apertureSlider: byId('aperture'),
      gravitySlider: byId('gravity'),
      floorBounceSlider: byId('floorBounce'),
      objBounceSlider: byId('objBounce'),
      reflectionMaxDistSlider: byId('reflectionMaxDist'),
      enableSunCheckbox: byId('enableSun'),
      sunElevationSlider: byId('sunElevation'),
      sunAzimuthSlider: byId('sunAzimuth'),
      sunIntensitySlider: byId('sunIntensity'),
      enableAtmosphereCheckbox: byId('enableAtmosphere'),
      forestGrassCheckbox: byId('forestGrass'),
      adaptiveAtmosphereCheckbox: byId('adaptiveAtmosphere'),
      atmosphereDensitySlider: byId('atmosphereDensity'),
      atmosphereThicknessSlider: byId('atmosphereThickness'),
      atmosphereRSlider: byId('atmosphereR'),
      atmosphereGSlider: byId('atmosphereG'),
      atmosphereBSlider: byId('atmosphereB'),
      enableCloudLayerCheckbox: byId('enableCloudLayer'),
      cloudLayerBottomSlider: byId('cloudLayerBottom'),
      cloudLayerTopSlider: byId('cloudLayerTop'),
      cloudLayerDensitySlider: byId('cloudLayerDensity'),
      enableGoogleTerrainProviderCheckbox: byId('enableGoogleTerrainProvider'),
      googleMapsApiKeyInput: byId('googleMapsApiKey'),
      googleMapZoomSlider: byId('googleMapZoom'),
      terrainProviderStatus: byId('terrainProviderStatus'),
      terrainProviderPreview: byId('terrainProviderPreview'),
      renderSolverSelect: byId('renderSolver'),
      indirectTechniqueSelect: byId('indirectTechnique'),
      indirectTechniqueStatus: byId('indirectTechniqueStatus'),
      lightIntensitySlider: byId('lightIntensity'),
      lightRSlider: byId('lightR'),
      lightGSlider: byId('lightG'),
      lightBSlider: byId('lightB'),
      pixelScaleSlider: byId('pixelScale'),
      temporalBlendSlider: byId('temporalBlend'),
      motionBlurSlider: byId('motionBlur'),
      glowStrengthSlider: byId('glowStrength'),
      lensGhostsCheckbox: byId('lensGhosts'),
      lensStreakCheckbox: byId('lensStreak'),
      manualFocusDistSlider: byId('manualFocusDist'),
      crosshairCheckbox: byId('crosshair'),
      enableShadowsCheckbox: byId('enableShadows'),
      shadowMethodSelect: byId('shadowMethod'),
      characterShadowBackendSelect: byId('characterShadowBackend'),
      characterShadowBackendStatus: byId('characterShadowBackendStatus'),
      enableReflectionsCheckbox: byId('enableReflections'),
      enableSmartReflectionsCheckbox: byId('enableSmartReflections'),
      reflectionBlurMethodSelect: byId('reflectionBlurMethod'),
      enableReflectionShadowsCheckbox: byId('enableReflectionShadows'),
      dofModeSelect: byId('dofMode'),
      dofNoiseResampleCheckbox: byId('dofNoiseResample'),
      ambientMethodSelect: byId('ambientMethod'),
      autoISOCheckbox: byId('autoISO'),
      enableAACheckbox: byId('enableAA'),
      autoFocusCheckbox: byId('autoFocus'),
      thirdPersonCheckbox: byId('thirdPerson'),
      handheldCheckbox: byId('handheldCam'),
      stereoCheckbox: byId('stereo3d'),
      stereoSepSlider: byId('stereoSep'),
      fovMinusBtn: byId('fovMinusBtn'),
      fovPlusBtn: byId('fovPlusBtn'),
      characterAnimWrap: byId('characterAnimWrap'),
      characterAnimSelect: byId('characterAnimSelect'),
    };

    const webgpuOnlyControls = Array.from(document.querySelectorAll('.webgpuOnly'));
    const settingsTabButtons = Array.from(document.querySelectorAll('[data-settings-tab]'));
    const settingsFieldsets = Array.from(document.querySelectorAll('#controls fieldset[data-tab]'));

    const rangeUnits = {
      ...Object.fromEntries(weatherApi.CONTROLS.map(control => [control.id, control.unit])),
      computeSharpness: '%',
      fov: 'deg',
      aperture: '%',
      manualFocusDist: 'm',
      gravity: '%',
      floorBounce: '%',
      objBounce: '%',
      googleMapZoom: 'z',
      sunElevation: 'deg',
      sunAzimuth: 'deg',
      sunIntensity: 'x',
      atmosphereDensity: '%',
      atmosphereThickness: '%',
      atmosphereR: '%',
      atmosphereG: '%',
      atmosphereB: '%',
      cloudLayerBottom: 'm',
      cloudLayerTop: 'm',
      cloudLayerDensity: '%',
      lightIntensity: 'x',
      lightR: '%',
      lightG: '%',
      lightB: '%',
      reflectionMaxDist: 'm',
      pixelScale: 'px',
      temporalBlend: '%',
      motionBlur: '%',
      glowStrength: '%',
      stereoSep: '%',
    };

    function formatRangeValue(input) {
      const language = window.EngineSettingsLocale.getLanguage();
      const rawUnit = rangeUnits[input.id] || '';
      const unit = ({ deg: '°', m: language === 'ru' ? 'м' : 'm', 'm/s': language === 'ru' ? 'м/с' : 'm/s', px: '×', x: '×' })[rawUnit] ?? rawUnit;
      const value = new Intl.NumberFormat(language, { maximumFractionDigits: 2 }).format(Number(input.value));
      return `${value}${unit ? ` ${unit}` : ''}`;
    }

    for (const input of Array.from(document.querySelectorAll('#controls input[type="range"]'))) {
      const value = document.createElement('span');
      value.className = 'rangeReadout';
      value.textContent = formatRangeValue(input);
      input.insertAdjacentElement('afterend', value);
      input.addEventListener('input', () => {
        value.textContent = formatRangeValue(input);
      });
      elements.controlsPanel.addEventListener('air:settings-language', () => {
        value.textContent = formatRangeValue(input);
      });
    }

    elements.settingsBtn.addEventListener('click', () => {
      elements.controlsPanel.classList.remove('hidden');
      elements.settingsOverlay.classList.remove('hidden');
    });
    const closeSettings = () => {
      elements.controlsPanel.classList.add('hidden');
      elements.settingsOverlay.classList.add('hidden');
    };
    elements.closeSettingsBtn.addEventListener('click', closeSettings);
    elements.settingsOverlay.addEventListener('click', closeSettings);
    elements.controlsPanel.addEventListener('click', (e) => e.stopPropagation());

    function setSettingsTab(tab) {
      for (const button of settingsTabButtons) {
        button.classList.toggle('active', button.dataset.settingsTab === tab);
      }
      for (const fieldset of settingsFieldsets) {
        fieldset.classList.toggle('tabHidden', fieldset.dataset.tab !== tab);
      }
      localStorage.setItem('settingsTab', tab);
    }

    for (const button of settingsTabButtons) {
      button.addEventListener('click', () => setSettingsTab(button.dataset.settingsTab));
    }
    const savedSettingsTab = localStorage.getItem('settingsTab') || 'system';
    setSettingsTab(settingsTabButtons.some((button) => button.dataset.settingsTab === savedSettingsTab) ? savedSettingsTab : 'system');

    window.EngineSettingsLocale.attach(elements.controlsPanel);
    instance = { elements, webgpuOnlyControls };
    return instance;
  }

  window.EngineSettingsUI = { createSettingsUI };
})();
