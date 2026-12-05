/**
 * Browser environment app (Layer 1).
 * Wires input/settings/RHI presentation to Game + Physics + Render + Audio engines.
 */
(function () {
function shouldUseLocalEmitterDemand({precisionQA,hostname,search}) {
  const params=new URLSearchParams(search);
  return precisionQA===true&&['localhost','127.0.0.1','[::1]'].includes(hostname)
    &&params.getAll('localEmitterDemand').length===1&&params.get('localEmitterDemand')==='1'
    &&params.getAll('framePerf').length===1&&params.get('framePerf')==='1';
}
function shouldOmitLineLightGeometry({hostname,search,rocketMission}) {
  const params=new URLSearchParams(search);
  return rocketMission===true&&['localhost','127.0.0.1','[::1]'].includes(hostname)
    &&params.getAll('framePerf').length===1&&params.get('framePerf')==='1'
    &&params.getAll('omitLineLightGeometry').length===1&&params.get('omitLineLightGeometry')==='1';
}
function shouldUseProgressiveCore({ scene, rocketMission, precisionQA, hostname, search }) {
  const params = new URLSearchParams(search);
  if (precisionQA) return shouldUseLocalEmitterDemand({precisionQA,hostname,search})
    && params.getAll('progressiveCore').length === 1 && params.get('progressiveCore') === '1';
  if (params.get('progressiveCore') === '0') return false;
  if (scene === 'earth') return true;
  return params.get('framePerf') === '1'
    && ['localhost', '127.0.0.1', '[::1]'].includes(hostname)
    && params.get('progressiveCore') === '1';
}

function shouldUseLazyPrimaryTransmission({ scene, rocketMission, precisionQA, hostname, search,
  capable, water, stereo, compare }) {
  const params = new URLSearchParams(search);
  if (!capable || precisionQA || params.getAll('lazyPrimaryTransmission').includes('0')) return false;
  if (scene === 'earth' && !water && !stereo && !compare) return true;
  return params.get('framePerf') === '1'
    && ['localhost', '127.0.0.1', '[::1]'].includes(hostname)
    && params.getAll('lazyPrimaryTransmission').length === 1
    && params.get('lazyPrimaryTransmission') === '1';
}

function createSceneScope() {
const precisionQAView = new URLSearchParams(location.search).get('qa');
const opticalGameQA = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
  && new URLSearchParams(location.search).get('opticalDof') === '1';
let opticalGame = null, opticalWasActive = false;
const precisionQA = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
  && ['planet-shadows', 'planet-space', 'orbit-near', 'orbit-far', 'orbit-inside', 'lab-front', 'lab-back', 'lab-turn', 'lab-albedo', 'lab-visor-mask', 'lab-normal-view', 'lab-light-radiometry', 'lake-surface', 'lake-underwater'].includes(precisionQAView);
const forcePrimaryTransmission = precisionQA
  && new URLSearchParams(location.search).get('primaryTransmission') === 'full';
const forceWorldGeometry = precisionQA
  && new URLSearchParams(location.search).get('worldGeometry') === 'full';
const forceGlossyPass = precisionQA
  && new URLSearchParams(location.search).get('glossyPass') === 'full';
const forceIndirectPass = precisionQA
  && new URLSearchParams(location.search).get('indirectPass') === 'full';
const deferInitialPoint = precisionQA
  && new URLSearchParams(location.search).get('pointBootstrap') === 'defer';
const precisionQAFrameTimes = [];
let precisionQATurnTarget = 1;
let precisionQATurnAge = 0;
let precisionQAMaterialDebug;
let waterDiagnosticMode = 0;
const framePerfEnabled = new URLSearchParams(location.search).get('framePerf') === '1';
const followCameraQAParams = new URLSearchParams(location.search);
const followCameraQA = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
  && followCameraQAParams.getAll('framePerf').length === 1 && framePerfEnabled
  && followCameraQAParams.getAll('followCameraQA').length === 1 && followCameraQAParams.get('followCameraQA') === '1';
let followCameraQASample = null, followCameraQAFrames = 0;
let updateCorePreparation = null;
let updateTransmissionPreparation = null;
const gpuBurstQA = precisionQA && framePerfEnabled && new URLSearchParams(location.search).get('gpuBurst') === '1';
const gpuBurstManualQA = gpuBurstQA && new URLSearchParams(location.search).get('gpuBurstStart') === 'manual';
let gpuBurstFrames = 0, gpuBurstStopped = gpuBurstManualQA;
let gpuBurstFencePending = false;
const GPU_BURST_FRAME_LIMIT = 240;
// Loopback-only Forest LOD QA (default off). Variants: forestLod=default | forestLod=tierCap.
const forestLodQa = (typeof window.EngineForest?.resolveLodQa === 'function'
  ? window.EngineForest.resolveLodQa({ hostname: location.hostname, search: location.search })
  : { enabled: false, includeLodRepresentations: false, forestLod: null });
const forestTileLodQa = window.EngineForest?.resolveTileLodQa?.({
  hostname: location.hostname, search: location.search,
});
const forestFarPoseQa = window.EngineForestLodQa?.resolveFarPose?.({
  hostname: location.hostname, search: location.search,
}) ?? { enabled: false };
const primaryHitDiagnostics = framePerfEnabled
  && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
  && new URLSearchParams(location.search).get('primaryHitProbe') === '1';
const rawSelectedScene = precisionQA ? (precisionQAView.startsWith('lab-') ? 'lab-room' : precisionQAView.startsWith('lake-') ? 'lake' : precisionQAView.startsWith('orbit') ? 'orbit' : 'earth') : sessionStorage.getItem('glActiveScene');
const rocketMission = rawSelectedScene === 'rocket';
const selectedScene = rawSelectedScene === 'planet' || rocketMission ? 'earth' : rawSelectedScene;
if (selectedScene === 'glass-liquid') {
  window.__glBrowserAppBoot = function glassLiquidBoot() {};
  return { mode: 'glass-liquid', closed: true };
}
const VALID_SCENES = new Set(['earth', 'orbit', 'lab-room', 'lake', 'forest']);

if (rawSelectedScene === 'planet') {
  sessionStorage.setItem('glActiveScene', selectedScene);
}

if (!selectedScene || !VALID_SCENES.has(selectedScene)) {
  window.__glBrowserAppBoot = function sceneMenuBoot() {};
  const revealMenu = () => {
    document.body.classList.add('menu-mode');
    window.EngineSceneMenu?.show();
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', revealMenu, { once: true });
  } else revealMenu();
  return { mode: 'menu', closed: true };
}

const ACTIVE_SCENE = selectedScene;
const scope = { mode: ACTIVE_SCENE, closed: false, ready: null };
const framePerf = framePerfEnabled && window.EngineFramePerf?.createFramePerfSession
  ? window.EngineFramePerf.createFramePerfSession()
  : null;

const {
  constants: WORLD_CONSTANTS,
  intersectSphereJS,
  intersectPlaneJS,
  dot3,
  normalize3,
  projectOnTangent,
  cross3,
  clamp01,
  smoothstepJS,
  inverseSmoothstepJS,
  expApproach,
  cameraFocalMmFromFov,
  formatSpeed,
  formatDistance,
  heightAboveSurface,
} = window.EngineWorld;
const {
  MAX_SPHERES,
  MAX_BOXES,
  MAX_LINE_LIGHTS,
  PLAYER_INDEX,
  USE_WASM_BODY_PHYSICS,
} = WORLD_CONSTANTS;

let authoredSceneLocation = null;
let authoredSceneLocationError = null;
let planetReliefPolicy = { global: false, fine: false };
try {
  planetReliefPolicy = window.EngineSceneLocation.reliefPolicy(location.search, {
    scene: ACTIVE_SCENE, rocketMission,
  });
  authoredSceneLocation = window.EngineSceneLocation.parse(location.search, {
    scene: ACTIVE_SCENE, rocketMission,
  });
} catch (error) { authoredSceneLocationError = error; }
const worldConfig = ACTIVE_SCENE === 'lab-room'
  ? window.EngineBodies.createLabRoomWorld()
  : window.EngineBodies.createDefaultWorld({ spawn: authoredSceneLocation });
const gravityBody = worldConfig.primaryContext;
const getBodyUp = (pos) => gravityBody.getUp(pos);

let canvas = document.getElementById('glcanvas');
if (!canvas) throw new Error('Canvas #glcanvas not found');
let rhi = null;
let solarHistorySession = null;
const solarRendererSessions = new WeakMap();
let rocketWorld = null;
let forestWorld = null, forestSpec = null;
let terrainPrimaryQa = null;
let sceneSettingOverrides = null;
let rhiCreationPromise = null;
let sceneClosed = false;
let bootPromise = null;
const sceneLifetime = new AbortController();
let exposureDecisionSource = 'uninitialized', exposureDecisionLuma = null;
let exposureDecisionMeter = null, exposureDecisionTarget = null, exposureDecisionFrameTime = null;
function captureSceneDiagnostics() {
  const origin = new URL(document.baseURI).origin;
  return {
    scene: rocketMission ? 'rocket' : ACTIVE_SCENE,
    rendererPending: !!rhiCreationPromise,
    encodedView: rhi?.getEncodedViewUniforms?.() ?? null,
    exposure: {
      scope: 'Latest CPU camera decision; not necessarily the last presented GPU frame',
      source: exposureDecisionSource,
      frameTime: exposureDecisionFrameTime,
      inputLuminance: exposureDecisionLuma,
      targetExposure: exposureDecisionTarget,
      currentExposure,
      filteredLuminance: exposureSceneLuma,
      fStop: virtualFStop,
      iso: virtualISO,
      meterEnabled: autoISO && gpuExposureEnabled,
      selectedMeter: exposureDecisionMeter,
    },
    renderer: {
      deviceSession: window.EngineWebGPUDeviceSession?.snapshot?.() ?? null,
      core: rhi?.getCoreCompilationStatus?.() ?? null,
      preparation: rhi?.getPipelinePreparationStatus?.() ?? null,
      reflections: rhi?.getReflectionCompilationStatus?.() ?? null,
      reliefSource: rhi?.getReliefSourceStatus?.() ?? null,
      gpuTiming: rhi?.getFrameGpuTimingStatus?.() ?? null,
    },
    uiControls: window.EngineSettingsRegistry.readInitialState({}),
    worldClock: { mode: diagnosticClock ? 'fixed-qa' : precisionQA ? 'precision-qa' : 'advancing',
      utcISO: simulationDate.toISOString(), rate: timeScale },
    framePerformance: window.EngineFramePerf?.snapshotActive(document) ?? null,
    visibility: document.visibilityState,
    focused: document.hasFocus(),
    assets: Array.from(document.scripts).map(script => {
      const url = new URL(script.src || document.baseURI, document.baseURI);
      return url.origin === origin && /\/(?:app\.[a-f0-9]+|character\.[a-f0-9]+)\.js$/.test(url.pathname) ? url.pathname : null;
    }).filter(Boolean),
  };
}
const diagnosticsButton = document.getElementById('downloadSceneDiagnostics');
if (diagnosticsButton && window.EngineSceneDiagnostics?.bind) {
  window.EngineSceneDiagnostics.bind({
    button: diagnosticsButton,
    status: document.getElementById('sceneDiagnosticsStatus'),
    signal: sceneLifetime.signal,
    capture: captureSceneDiagnostics,
  });
}
function listenScene(target, type, listener, options) {
  if (sceneClosed) return;
  const flags = typeof options === 'boolean' ? { capture: options } : options;
  target?.addEventListener(type, listener, { ...flags, signal: sceneLifetime.signal });
}
function listenRenderSetting(target, type, listener, options) {
  listenScene(target, type, function (event) {
    forceResetAccumulation = true;
    lastRayCamState = null;
    return listener.call(this, event);
  }, options);
}
let sceneFrameRequest = null;
let sceneRenderTimer = null;
function scheduleSceneFrame() {
  if (sceneClosed || sceneFrameRequest !== null) return;
  sceneFrameRequest = requestAnimationFrame(time => {
    sceneFrameRequest = null;
    if (!sceneClosed) render(time);
  });
}
function scheduleSceneRenderTimer() {
  if (sceneClosed || sceneRenderTimer !== null) return;
  sceneRenderTimer = setTimeout(() => {
    sceneRenderTimer = null;
    if (!sceneClosed) render(performance.now());
  }, 0);
}
let sceneBurstContinuationPending = false;
function scheduleSceneFencedBurst() {
  if (sceneClosed || gpuBurstStopped || sceneBurstContinuationPending) return;
  sceneBurstContinuationPending = true;
  // Diagnostic only: the preceding submitted frame has already retired.
  queueMicrotask(() => {
    sceneBurstContinuationPending = false;
    if (!sceneClosed && !gpuBurstStopped) render(performance.now());
  });
}
const rendererClosures = new WeakMap();
function disposeSceneRhi(renderer) {
  if (!renderer) return Promise.resolve();
  if (rendererClosures.has(renderer)) return rendererClosures.get(renderer);
  // Yield before device destruction so the menu can repaint first.
  const cleanup = new Promise(resolve => setTimeout(resolve, 0)).then(async () => {
    await solarRendererSessions.get(renderer)?.close();
    await renderer.dispose();
  });
  rendererClosures.set(renderer, cleanup);
  cleanup.catch(error => console.error('Scene teardown failed:', error));
  return cleanup;
}
listenScene(window, 'air:return-to-menu', () => {
  if (sceneClosed) return;
  sceneClosed = true;
  scope.closed = true;
  opticalGame?.dispose();
  if (window.__airOpticalGameQA?.scope === scope) delete window.__airOpticalGameQA;
  if (window.__airSolarHistoryTrialQA?.scope === scope) delete window.__airSolarHistoryTrialQA;
  sceneLifetime.abort();
  sceneSettingOverrides?.restore();sceneSettingOverrides=null;
  if (bootPromise) window.EngineSceneMenu?.trackTeardown(bootPromise);
  if (sceneFrameRequest !== null) cancelAnimationFrame(sceneFrameRequest);
  if (sceneRenderTimer !== null) clearTimeout(sceneRenderTimer);
  sceneFrameRequest = null;
  sceneRenderTimer = null;
  const previousPhysics = physicsEngine;
  physicsEngine = null;
  if (previousPhysics) {
    const cleanup = Promise.resolve().then(() => previousPhysics.dispose());
    cleanup.catch(error => console.error('Physics teardown failed:', error));
    window.EngineSceneMenu?.trackTeardown(cleanup);
  }
  if (planetReliefStream) planetReliefStream.dispose();
  else terrainStream?.dispose();
  planetCameraRelief?.dispose();
  initialReliefPublication?.dispose();
  if (initialReliefPublication) window.EngineSceneMenu?.trackTeardown(initialReliefPublication.whenIdle());
  planetImagery?.dispose();
  document.getElementById('planetImageryStatus')?.remove();
  document.getElementById('globalReliefStatus')?.remove();
  try{rocketWorld?.dispose();}catch(error){console.error('Rocket scene teardown failed:',error);}
  rocketWorld=null;
  forestWorld?.dispose();forestWorld=null;
  terrainPrimaryQa?.dispose();terrainPrimaryQa=null;
  document.exitPointerLock?.();
  document.getElementById('renderStartupStatus')?.remove();
  document.getElementById('characterGpuRefitAB')?.closest('label')?.remove();
  document.getElementById('uploadAdmissionLabel')?.remove();
  setBootLoaderVisible(false);
  audioLayer.dispose();
  framePerf?.dispose?.();
  updateRHIStatus('Inactive: scene closed');
  const previousRhi = rhi;
  rhi = null;
  updateCharacterShadowBackendStatus();
  window.EngineSceneMenu?.trackTeardown(disposeSceneRhi(previousRhi));
  if (rhiCreationPromise) {
    window.EngineSceneMenu?.trackTeardown(rhiCreationPromise.then(disposeSceneRhi, error => {
      if (error?.name !== 'AbortError') throw error;
    }));
  }
});
let renderWidth = 1;
let renderHeight = 1;
const groundTextureURL = ACTIVE_SCENE === 'forest' ? 'assets/forest/ground.svg' : ACTIVE_SCENE === 'lab-room'
  ? null
  : (gravityBody.textures?.day || 'assets/earth_bmng_august_16384.jpg');
const nightTextureURL = ACTIVE_SCENE === 'lab-room' || ACTIVE_SCENE === 'forest'
  ? null
  : (gravityBody.textures?.night || 'assets/earth_black_marble_8192.jpg');
const labTextureURLs = ACTIVE_SCENE === 'lab-room'
  ? {
      floor: 'assets/lab/floor_smoked_oak.png',
      wall: 'assets/lab/wall_plaster.jpg',
    }
  : {};

const SUN_ANGULAR_RADIUS = worldConfig.sun.angularRadius;

const audioLayer = window.EngineAudio.createAudioLayer();

const settingsUI = window.EngineSettingsUI.createSettingsUI();
const { elements: ui, webgpuOnlyControls } = settingsUI;
const graphicsCompare = window.EngineGraphicsCompare.createGraphicsCompare({
  onChange() {
    forceResetAccumulation = true;
    lastRayCamState = null;
    postPrevCamera = null;
    presentedSphereWorld = null;
    sphereMotionValid = false;
    motionHistory?.resetAll();
  },
});
graphicsCompare.bind();
const {
  cameraModeToggle,
  cameraHud,
  fpsHud,
  clockHud,
  rhiBackendStatus,
  physicsBackendSelect,
  physicsBackendStatus,
  computePostSelect,
  computeSharpnessSlider,
  webgpuUpscalerCheckbox,
  proceduralMipFilteringCheckbox,
  webgpuFrameGenCheckbox,
  webgpuFrameGenModeSelect,
  webgpuRenderFpsSelect,
  fovMinusBtn,
  fovPlusBtn,
  fovSlider,
  apertureSlider,
  gravitySlider,
  floorBounceSlider,
  objBounceSlider,
  reflectionMaxDistSlider,
  enableSunCheckbox,
  sunElevationSlider,
  sunAzimuthSlider,
  sunIntensitySlider,
  enableAtmosphereCheckbox,
  forestGrassCheckbox,
  adaptiveAtmosphereCheckbox,
  atmosphereDensitySlider,
  atmosphereThicknessSlider,
  atmosphereRSlider,
  atmosphereGSlider,
  atmosphereBSlider,
  enableCloudLayerCheckbox,
  cloudLayerBottomSlider,
  cloudLayerTopSlider,
  cloudLayerDensitySlider,
  enableGoogleTerrainProviderCheckbox,
  googleMapsApiKeyInput,
  googleMapZoomSlider,
  terrainProviderStatus,
  terrainProviderPreview,
  renderSolverSelect,
  indirectTechniqueSelect,
  indirectTechniqueStatus,
  lightIntensitySlider,
  lightRSlider,
  lightGSlider,
  lightBSlider,
  pixelScaleSlider,
  temporalBlendSlider,
  motionBlurSlider,
  glowStrengthSlider,
  lensGhostsCheckbox,
  lensStreakCheckbox,
  manualFocusDistSlider,
  crosshairCheckbox,
  enableShadowsCheckbox,
  shadowMethodSelect,
  characterShadowBackendSelect,
  characterShadowBackendStatus,
  enableReflectionsCheckbox,
  enableSmartReflectionsCheckbox,
  reflectionBlurMethodSelect,
  enableReflectionShadowsCheckbox,
  dofModeSelect,
  dofNoiseResampleCheckbox,
  ambientMethodSelect,
  autoISOCheckbox,
  enableAACheckbox,
  autoFocusCheckbox,
  thirdPersonCheckbox,
  handheldCheckbox,
  stereoCheckbox,
  stereoSepSlider,
  characterAnimWrap,
  characterAnimSelect,
} = ui;

let cameraMode = 'ball';
function updateCameraModeToggle() {
  cameraModeToggle.textContent = cameraMode === 'free'
    ? (rocketWorld?.isFollowing() ? 'За ракетой' : 'Free view') : 'Шар';
  cameraModeToggle.classList.toggle('active', cameraMode === 'free');
}
listenScene(cameraModeToggle, 'click', () => {
  if (rocketWorld && cameraMode === 'free' && !rocketWorld.isFollowing()) {
    rocketWorld.setFollowing(true);
    return;
  }
  if (rocketWorld?.isFollowing()) rocketWorld.setFollowing(false);
  if (cameraMode === 'ball') {
    cameraMode = 'free';
    freeCamPos.x = viewCamPos.x;
    freeCamPos.y = viewCamPos.y;
    freeCamPos.z = viewCamPos.z;
    setFreeCameraBasisFromAngles(camYaw, camPitch, 0);
    freeCamVel.x = 0;
    freeCamVel.y = 0;
    freeCamVel.z = 0;
    yawVel = 0;
    pitchVel = 0;
    rollVel = 0;
  } else {
    cameraMode = 'ball';
    freeCamVel.x = 0;
    freeCamVel.y = 0;
    freeCamVel.z = 0;
    yawVel = 0;
    pitchVel = 0;
    rollVel = 0;
  }
  lastRayCamState = null;
  forceResetAccumulation = true;
  updateCameraModeToggle();
});
updateCameraModeToggle();

let fovMinusHold = false;
let fovPlusHold = false;
function bindHold(btn, setter) {
  listenScene(btn, 'mousedown', () => setter(true));
  listenScene(btn, 'mouseup', () => setter(false));
  listenScene(btn, 'mouseleave', () => setter(false));
  listenScene(btn, 'touchstart', (e) => { e.preventDefault(); setter(true); }, { passive: false });
  listenScene(btn, 'touchend', () => setter(false));
  listenScene(btn, 'touchcancel', () => setter(false));
}
bindHold(fovMinusBtn, (v) => { fovMinusHold = v; });
bindHold(fovPlusBtn, (v) => { fovPlusHold = v; });
listenScene(window, 'mouseup', () => { fovMinusHold = false; fovPlusHold = false; });
listenScene(window, 'touchend', () => { fovMinusHold = false; fovPlusHold = false; });

let computePostMode = computePostSelect.value === 'sharpen' ? 1 : 0;
let computeSharpness = parseFloat(computeSharpnessSlider.value) / 100;
let renderSolverMode = renderSolverSelect.value === 'path' ? 1 : 0;
let physicsBackendMode = localStorage.getItem('physicsBackendMode') || 'jolt';
physicsBackendSelect.value = ['js', 'wasm', 'jolt'].includes(physicsBackendMode) ? physicsBackendMode : 'jolt';
physicsBackendMode = physicsBackendSelect.value;
let webgpuUpscaler = webgpuUpscalerCheckbox.checked;
let proceduralMipFiltering = proceduralMipFilteringCheckbox.checked;
let webgpuFrameGen = webgpuFrameGenCheckbox.checked;
let webgpuFrameGenMode = webgpuFrameGenModeSelect.value === 'reproject' ? 2 : 1;
let webgpuRenderFps = parseFloat(webgpuRenderFpsSelect.value);
const targetFpsSelect = ui.targetFpsSelect;
let targetFps = targetFpsSelect ? parseFloat(targetFpsSelect.value) : 60;
if (Number.isFinite(Number(localStorage.getItem('targetFps')))) {
  targetFps = parseFloat(localStorage.getItem('targetFps'));
}
if (targetFpsSelect) {
  targetFpsSelect.value = String(targetFps);
  targetFps = parseFloat(targetFpsSelect.value);
}

let fov = parseFloat(fovSlider.value);
let speedFovOffset = 0;
let aperture = (parseFloat(apertureSlider.value) / 100) * 0.4;
let gravityK = parseFloat(gravitySlider.value) / 100;      // 0..2
let floorBounceGlobal = parseFloat(floorBounceSlider.value) / 100; // 0..1
let objBounceGlobal = parseFloat(objBounceSlider.value) / 100;     // 0..1
let reflectionMaxDist = parseFloat(reflectionMaxDistSlider.value);
let enableSun = enableSunCheckbox.checked;
let sunElevation = parseFloat(sunElevationSlider.value);
let sunAzimuth = parseFloat(sunAzimuthSlider.value);
let sunIntensity = parseFloat(sunIntensitySlider.value);
let enableAtmosphere = ACTIVE_SCENE === 'lab-room' ? false : enableAtmosphereCheckbox.checked;
let enableForestGrass = forestGrassCheckbox.checked;
forestGrassCheckbox.disabled = ACTIVE_SCENE !== 'forest';
let atmosphereDensity = parseFloat(atmosphereDensitySlider.value) / 100;
let atmosphereThickness = parseFloat(atmosphereThicknessSlider.value) / 100;
let atmosphereColor = {
  r: parseFloat(atmosphereRSlider.value) / 100,
  g: parseFloat(atmosphereGSlider.value) / 100,
  b: parseFloat(atmosphereBSlider.value) / 100,
};
googleMapsApiKeyInput.value = localStorage.getItem('googleMapsApiKey') || '';
enableGoogleTerrainProviderCheckbox.checked = false;
enableCloudLayerCheckbox.checked = false;
const environmentLayers = window.EngineBodies.createEnvironmentLayers({
  body: worldConfig.primary,
  atmosphere: {
    enabled: () => enableAtmosphere,
    density: () => atmosphereDensity,
    thickness: () => atmosphereThickness,
    color: () => atmosphereColor,
  },
  cloudLayer: {
    enabled: enableCloudLayerCheckbox.checked,
    bottom: parseFloat(cloudLayerBottomSlider.value),
    top: parseFloat(cloudLayerTopSlider.value),
    density: parseFloat(cloudLayerDensitySlider.value) / 100,
  },
  terrainProvider: {
    enabled: enableGoogleTerrainProviderCheckbox.checked,
    apiKey: googleMapsApiKeyInput.value.trim(),
    zoom: parseInt(googleMapZoomSlider.value, 10),
  },
});
const cloudLayer = environmentLayers.find((layer) => layer.type === 'cloudLayer');
const terrainProviderLayer = environmentLayers.find((layer) => layer.type === 'terrainProvider');
terrainProviderLayer.enabled = false;
terrainProviderLayer.status = 'off';
const googleTerrainProvider = new window.EngineProviders.NextzenTerrainProviderLayer(terrainProviderLayer);
let lightIntensity = parseFloat(lightIntensitySlider.value);
let lightColor = {
  r: parseFloat(lightRSlider.value) / 100,
  g: parseFloat(lightGSlider.value) / 100,
  b: parseFloat(lightBSlider.value) / 100,
};
let pixelScale = Math.round(parseFloat(pixelScaleSlider.value));
let temporalBlend = parseFloat(temporalBlendSlider.value) / 100;
let motionBlur = parseFloat(motionBlurSlider.value) / 100;
let glowStrength = parseFloat(glowStrengthSlider.value) / 100;
let lensGhosts = lensGhostsCheckbox.checked;
let lensStreak = lensStreakCheckbox.checked;
let manualFocusDist = parseFloat(manualFocusDistSlider.value);

let showCrosshair = crosshairCheckbox.checked;
let enableHandheld = handheldCheckbox.checked;
let enableShadows = enableShadowsCheckbox.checked;
function shadowMethodValue(value) {
  if (value === 'hard') return 0;
  if (value === 'poisson') return 2;
  return 3;
}
let shadowMethod = shadowMethodValue(shadowMethodSelect.value);
let enableReflections = enableReflectionsCheckbox.checked;
let enableSmartReflections = enableSmartReflectionsCheckbox.checked;
let reflectionBlurMethod = reflectionBlurMethodSelect.value === 'noise' ? 1 : (reflectionBlurMethodSelect.value === 'poisson' ? 2 : 0);
let enableReflectionShadows = enableReflectionShadowsCheckbox.checked;
let ambientMethod = ambientMethodSelect.value === 'flat' ? 1 : (ambientMethodSelect.value === 'hemi' ? 2 : 0);
if (ACTIVE_SCENE === 'lab-room') {
  sceneSettingOverrides = window.EngineSceneSettingOverrides.create([
    {element:ambientMethodSelect,value:'flat'}, {element:enableSunCheckbox,value:false},
    {element:enableAtmosphereCheckbox,value:false}, {element:enableShadowsCheckbox,value:true},
    {element:webgpuFrameGenCheckbox,value:false}, {element:renderSolverSelect,value:'ray'},
  ]);
  ambientMethod = 1;
  enableSun = false;
  enableAtmosphere = false;
  enableShadows = true;
  webgpuFrameGen = false;
  renderSolverMode = 0;
}
let autoISO = autoISOCheckbox.checked;
const gpuExposureEnabled = new URLSearchParams(location.search).get('gpuExposure') !== '0';
let enableAA = enableAACheckbox.checked;
let autoFocus = autoFocusCheckbox.checked;
function dofModeValue(value) {
  if (value === 'multiply') return 1;
  if (value === 'noise') return 2;
  if (value === 'smoothGpu') return 3;
  return 0;
}
let dofMode = dofModeValue(dofModeSelect.value);
let dofNoiseResample = dofNoiseResampleCheckbox.checked;
let thirdPerson = thirdPersonCheckbox.checked;

let enableStereo = stereoCheckbox.checked;
let stereoSeparation = parseFloat(stereoSepSlider.value) / 100;
manualFocusDistSlider.disabled = autoFocus;

listenScene(fovSlider, 'input', () => {
  fov = parseFloat(fovSlider.value);
});
listenScene(apertureSlider, 'input', () => {
  aperture = (parseFloat(apertureSlider.value) / 100) * 0.4;
  forceResetAccumulation = true;
  lastRayCamState = null;
});
listenScene(gravitySlider, 'input', () => {
  gravityK = parseFloat(gravitySlider.value) / 100;
});
listenScene(floorBounceSlider, 'input', () => {
  floorBounceGlobal = parseFloat(floorBounceSlider.value) / 100;
});
listenScene(objBounceSlider, 'input', () => {
  objBounceGlobal = parseFloat(objBounceSlider.value) / 100;
});
listenRenderSetting(reflectionMaxDistSlider, 'input', () => {
  reflectionMaxDist = parseFloat(reflectionMaxDistSlider.value);
});
listenRenderSetting(enableSunCheckbox, 'change', () => {
  enableSun = enableSunCheckbox.checked;
});
listenRenderSetting(sunElevationSlider, 'input', () => {
  sunElevation = parseFloat(sunElevationSlider.value);
});
listenRenderSetting(sunAzimuthSlider, 'input', () => {
  sunAzimuth = parseFloat(sunAzimuthSlider.value);
});
listenRenderSetting(sunIntensitySlider, 'input', () => {
  sunIntensity = parseFloat(sunIntensitySlider.value);
});
listenRenderSetting(enableAtmosphereCheckbox, 'change', () => {
  enableAtmosphere = enableAtmosphereCheckbox.checked;
});
listenRenderSetting(forestGrassCheckbox, 'change', () => {
  enableForestGrass = forestGrassCheckbox.checked;
});
listenScene(adaptiveAtmosphereCheckbox, 'change', () => {
  const enabled = ACTIVE_SCENE === 'earth' && !rocketMission && adaptiveAtmosphereCheckbox.checked;
  const failed = rhi?.getAerialFieldStatus?.().automatic.state === 'error';
  rhi?.setAdaptiveAerialFieldEnabled(enabled);
  if (enabled && failed) rhi.retryAdaptiveAerialField().catch(error => console.warn('Adaptive atmosphere retry failed:', error));
  forceResetAccumulation = true;
});
function updateAdaptiveAtmosphereStatus() {
  const element = document.getElementById('adaptiveAtmosphereStatus');
  if (!element) return;
  const status = rhi?.getAerialFieldStatus?.();
  const automatic = status?.automatic;
  // A published bank is not proof that this view actually dispatches it.
  const key = ACTIVE_SCENE !== 'earth' || rocketMission
    ? 'Atmosphere optimization: available in the Earth scene.'
    : automatic?.state === 'error'
      ? 'Atmosphere optimization failed. Turn it off and on to retry.'
    : automatic?.requested === false
      ? 'Atmosphere optimization: off.'
    : automatic?.state === 'preparing'
      ? 'Atmosphere optimization: preparing shaders; standard rendering continues.'
    : automatic?.active && status?.selection?.active
      ? 'Atmosphere optimization: active for this view.'
    : automatic?.prepared
      ? 'Atmosphere optimization: ready; standard rendering for this view.'
      : 'Atmosphere optimization: waiting for a suitable view.';
  const locale = window.EngineSettingsLocale;
  const text = locale.translate(key, locale.getLanguage());
  if (element.textContent !== text) element.textContent = text;
  const title = automatic?.error ?? '';
  if (element.title !== title) element.title = title;
}
function updateIndirectTechniqueStatus() {
  if (!indirectTechniqueStatus) return;
  const status = rhi?.getIndirectTechniqueStatus?.();
  const requested = indirectTechniqueSelect.value === 'reconstructed';
  const key = status?.state === 'error' && status?.active ? 'Indirect lighting: experimental active; error.'
    : status?.active ? 'Indirect lighting: experimental active.'
    : !requested ? 'Indirect lighting: standard.'
    : status?.state === 'error' ? 'Indirect lighting: preparation failed; using standard.'
    : renderSolverMode < 1 ? 'Indirect lighting: waiting for path tracing.'
    : status?.state === 'preparing' ? 'Indirect lighting: preparing shaders.'
    : status?.prepared && status?.eligible ? 'Indirect lighting: prepared; waiting for a real frame.'
    : 'Indirect lighting: unsupported view; using standard.';
  const locale = window.EngineSettingsLocale;
  const text = locale.translate(key, locale.getLanguage());
  if (indirectTechniqueStatus.textContent !== text) indirectTechniqueStatus.textContent = text;
  const title = status?.error ?? '';
  if (indirectTechniqueStatus.title !== title) indirectTechniqueStatus.title = title;
}
listenRenderSetting(atmosphereDensitySlider, 'input', () => {
  atmosphereDensity = parseFloat(atmosphereDensitySlider.value) / 100;
});
listenRenderSetting(atmosphereThicknessSlider, 'input', () => {
  atmosphereThickness = parseFloat(atmosphereThicknessSlider.value) / 100;
});
listenRenderSetting(atmosphereRSlider, 'input', () => {
  atmosphereColor.r = parseFloat(atmosphereRSlider.value) / 100;
});
listenRenderSetting(atmosphereGSlider, 'input', () => {
  atmosphereColor.g = parseFloat(atmosphereGSlider.value) / 100;
});
listenRenderSetting(atmosphereBSlider, 'input', () => {
  atmosphereColor.b = parseFloat(atmosphereBSlider.value) / 100;
});
listenScene(enableCloudLayerCheckbox, 'change', () => {
  cloudLayer.enabled = enableCloudLayerCheckbox.checked;
  updateCloudTransportStatus();
  forceResetAccumulation = true;
  lastRayCamState = null;
});
let observedCloudCapability = false;
function updateCloudTransportStatus() {
  const element = document.getElementById('cloudTransportStatus');
  if (!element) return;
  const status = rhi?.getReflectionCompilationStatus?.().clouds;
  const capable = status?.capable === true;
  if (capable !== observedCloudCapability) {
    observedCloudCapability = capable;
    forceResetAccumulation = true;
    lastRayCamState = null;
  }
  const key = !cloudLayer.enabled ? status?.state === 'compiling'
    ? 'Clouds: off; finishing the current shader.' : 'Clouds: off.'
    : status?.state === 'error' ? 'Cloud shaders failed. Turn clouds off and on to retry.'
    : status?.capable ? 'Clouds: active.'
    : 'Clouds requested: preparing shaders. The scene continues without clouds.';
  const locale = window.EngineSettingsLocale;
  const text = locale.translate(key, locale.getLanguage());
  if (element.textContent !== text) element.textContent = text;
  element.title = status?.error ?? '';
}
listenScene(cloudLayerBottomSlider, 'input', () => {
  cloudLayer.bottom = parseFloat(cloudLayerBottomSlider.value);
  if (cloudLayer.top <= cloudLayer.bottom + 250) {
    cloudLayer.top = cloudLayer.bottom + 250;
    cloudLayerTopSlider.value = String(cloudLayer.top);
  }
  forceResetAccumulation = true;
  lastRayCamState = null;
});
listenScene(cloudLayerTopSlider, 'input', () => {
  cloudLayer.top = Math.max(parseFloat(cloudLayerTopSlider.value), cloudLayer.bottom + 250);
  cloudLayerTopSlider.value = String(cloudLayer.top);
  forceResetAccumulation = true;
  lastRayCamState = null;
});
listenScene(cloudLayerDensitySlider, 'input', () => {
  cloudLayer.density = parseFloat(cloudLayerDensitySlider.value) / 100;
  forceResetAccumulation = true;
  lastRayCamState = null;
});
listenScene(enableGoogleTerrainProviderCheckbox, 'change', () => {
  terrainProviderLayer.enabled = enableGoogleTerrainProviderCheckbox.checked;
  terrainProviderLayer.status = terrainProviderLayer.enabled ? 'Nextzen ready' : 'off';
  if (terrainProviderStatus) terrainProviderStatus.textContent = terrainProviderLayer.status;
  if (!terrainProviderLayer.enabled && terrainProviderPreview) {
    terrainProviderPreview.classList.add('hidden');
    terrainProviderPreview.removeAttribute('src');
  }
});
listenScene(googleMapsApiKeyInput, 'input', () => {
  terrainProviderLayer.apiKey = googleMapsApiKeyInput.value.trim();
  localStorage.setItem('googleMapsApiKey', terrainProviderLayer.apiKey);
  googleTerrainProvider.resetSession();
  if (terrainProviderPreview) {
    terrainProviderPreview.classList.add('hidden');
    terrainProviderPreview.removeAttribute('src');
  }
});
listenScene(googleMapZoomSlider, 'input', () => {
  terrainProviderLayer.zoom = parseInt(googleMapZoomSlider.value, 10);
});
listenRenderSetting(lightIntensitySlider, 'input', () => {
  lightIntensity = parseFloat(lightIntensitySlider.value);
});
listenRenderSetting(lightRSlider, 'input', () => {
  lightColor.r = parseFloat(lightRSlider.value) / 100;
});
listenRenderSetting(lightGSlider, 'input', () => {
  lightColor.g = parseFloat(lightGSlider.value) / 100;
});
listenRenderSetting(lightBSlider, 'input', () => {
  lightColor.b = parseFloat(lightBSlider.value) / 100;
});
listenScene(pixelScaleSlider, 'input', () => {
  pixelScale = Math.max(1, Math.min(4, Math.round(parseFloat(pixelScaleSlider.value))));
  pixelScaleSlider.value = String(pixelScale);
  resize();
});
listenScene(temporalBlendSlider, 'input', () => {
  temporalBlend = parseFloat(temporalBlendSlider.value) / 100;
  forceResetAccumulation = true;
  lastRayCamState = null;
  postPrevCamera = null;
  presentedSphereWorld = null;
  sphereMotionValid = false;
  motionHistory?.resetAll();
});
listenRenderSetting(motionBlurSlider, 'input', () => {
  motionBlur = parseFloat(motionBlurSlider.value) / 100;
});
listenRenderSetting(glowStrengthSlider, 'input', () => {
  glowStrength = parseFloat(glowStrengthSlider.value) / 100;
});
listenRenderSetting(lensGhostsCheckbox, 'change', () => {
  lensGhosts = lensGhostsCheckbox.checked;
});
listenRenderSetting(lensStreakCheckbox, 'change', () => {
  lensStreak = lensStreakCheckbox.checked;
});
listenRenderSetting(manualFocusDistSlider, 'input', () => {
  manualFocusDist = parseFloat(manualFocusDistSlider.value);
});
listenScene(crosshairCheckbox, 'change', () => {
  showCrosshair = crosshairCheckbox.checked;
});
listenScene(enableShadowsCheckbox, 'change', () => {
  enableShadows = enableShadowsCheckbox.checked;
  forceResetAccumulation = true;
  lastRayCamState = null;
});
listenScene(shadowMethodSelect, 'change', () => {
  shadowMethod = shadowMethodValue(shadowMethodSelect.value);
  forceResetAccumulation = true;
  lastRayCamState = null;
});
listenRenderSetting(enableReflectionsCheckbox, 'change', () => {
  enableReflections = enableReflectionsCheckbox.checked;
});
listenRenderSetting(enableSmartReflectionsCheckbox, 'change', () => {
  enableSmartReflections = enableSmartReflectionsCheckbox.checked;
});
listenRenderSetting(reflectionBlurMethodSelect, 'change', () => {
  reflectionBlurMethod = reflectionBlurMethodSelect.value === 'noise' ? 1 : (reflectionBlurMethodSelect.value === 'poisson' ? 2 : 0);
});
listenRenderSetting(enableReflectionShadowsCheckbox, 'change', () => {
  enableReflectionShadows = enableReflectionShadowsCheckbox.checked;
});
listenScene(dofModeSelect, 'change', async () => {
  dofMode = dofModeValue(dofModeSelect.value);
  forceResetAccumulation = true;
  lastRayCamState = null;
  if (dofMode > 0.5 && rhi?.ensureOutputDofPipeline) {
    setBootLoaderVisible(true);
    setBootStage('Compiling DOF pipeline…', 0, 'Screen-space DOF pass');
    try {
      await rhi.ensureOutputDofPipeline();
    } catch (error) {
      console.error('DOF pipeline compile failed:', error);
    } finally {
      setBootLoaderVisible(false);
    }
  }
});
listenScene(dofNoiseResampleCheckbox, 'change', () => {
  dofNoiseResample = dofNoiseResampleCheckbox.checked;
  forceResetAccumulation = true;
  lastRayCamState = null;
});
listenRenderSetting(ambientMethodSelect, 'change', () => {
  ambientMethod = ambientMethodSelect.value === 'flat' ? 1 : (ambientMethodSelect.value === 'hemi' ? 2 : 0);
});
listenScene(autoISOCheckbox, 'change', () => {
  autoISO = autoISOCheckbox.checked;
});
listenRenderSetting(enableAACheckbox, 'change', () => {
  enableAA = enableAACheckbox.checked;
});
listenScene(autoFocusCheckbox, 'change', () => {
  autoFocus = autoFocusCheckbox.checked;
  manualFocusDistSlider.disabled = autoFocus;
});
listenScene(thirdPersonCheckbox, 'change', () => {
  thirdPerson = thirdPersonCheckbox.checked;
  forceResetAccumulation = true;
  characterAnimUI?.syncVisibility?.();
});
listenScene(handheldCheckbox, 'change', () => {
  enableHandheld = handheldCheckbox.checked;
});

// НОВОЕ: 3D UI
listenScene(stereoCheckbox, 'change', () => {
  enableStereo = stereoCheckbox.checked;
  forceResetAccumulation = true;
});
listenScene(stereoSepSlider, 'input', () => {
  stereoSeparation = parseFloat(stereoSepSlider.value) / 100;
  forceResetAccumulation = true;
});
listenScene(physicsBackendSelect, 'change', () => {
  if (!physicsEngine) return;
  if (terrainPatch) {
    physicsBackendMode = 'jolt';
    physicsBackendSelect.value = 'jolt';
    physicsEngine.setBackendMode('jolt');
    updatePhysicsBackendStatus('DEM requires Jolt', true);
    return;
  }
  physicsBackendMode = physicsBackendSelect.value;
  localStorage.setItem('physicsBackendMode', physicsBackendMode);
  physicsEngine.setBackendMode(physicsBackendMode);
  physicsEngine.loadJolt().then(() => updatePhysicsBackendStatus());
  updatePhysicsBackendStatus();
});
listenScene(renderSolverSelect, 'change', () => {
  renderSolverMode = renderSolverSelect.value === 'path' ? 1 : 0;
  forceResetAccumulation = true;
  lastRayFrameTimeMs = 0;
  lastRayCamState = null;
});
listenScene(indirectTechniqueSelect, 'change', () => {
  forceResetAccumulation = true;
  lastRayFrameTimeMs = 0;
  lastRayCamState = null;
});
listenRenderSetting(computePostSelect, 'change', () => {
  computePostMode = computePostSelect.value === 'sharpen' ? 1 : 0;
});
listenRenderSetting(computeSharpnessSlider, 'input', () => {
  computeSharpness = parseFloat(computeSharpnessSlider.value) / 100;
});
listenScene(webgpuUpscalerCheckbox, 'change', () => {
  webgpuUpscaler = webgpuUpscalerCheckbox.checked;
  resize();
});
listenRenderSetting(proceduralMipFilteringCheckbox, 'change', () => {
  proceduralMipFiltering = proceduralMipFilteringCheckbox.checked;
});
listenScene(webgpuFrameGenCheckbox, 'change', () => {
  webgpuFrameGen = webgpuFrameGenCheckbox.checked;
  lastRayFrameTimeMs = 0;
  lastRayCamState = null;
});
listenScene(webgpuFrameGenModeSelect, 'change', () => {
  webgpuFrameGenMode = webgpuFrameGenModeSelect.value === 'reproject' ? 2 : 1;
  lastRayCamState = null;
});
listenScene(webgpuRenderFpsSelect, 'change', () => {
  webgpuRenderFps = parseFloat(webgpuRenderFpsSelect.value);
  lastRayFrameTimeMs = 0;
  lastRayCamState = null;
});
if (targetFpsSelect) {
  listenScene(targetFpsSelect, 'change', () => {
    targetFps = parseFloat(targetFpsSelect.value);
    localStorage.setItem('targetFps', String(targetFps));
    lastPresentTimeMs = 0;
  });
}
updateWebGPUSettingsVisibility();

    // ==== Управление (камера: только углы, позиция = шар) ====
    const keys = {};
    listenScene(window, 'keydown', (e) => {
      if(rocketWorld?.capturesInput(e)){keys[e.code]=false;return;}
      const key = (e.key || '').toLowerCase();
      if (!e.repeat && (e.code === 'KeyL' || key === 'l' || key === 'д')) {
        playerLightEnabled = !playerLightEnabled;
        e.preventDefault();
      }
      if (e.code === 'Equal' || e.code === 'NumpadAdd' || e.key === '+' || e.key === '=') {
        if (!e.repeat) targetTimeScale = Math.min(4096, targetTimeScale * 2);
        e.preventDefault();
      }
      if (e.code === 'Minus' || e.code === 'NumpadSubtract' || e.key === '-' || e.key === '_') {
        if (!e.repeat) targetTimeScale = Math.max(1 / 4096, targetTimeScale / 2);
        e.preventDefault();
      }
      keys[e.code] = true;
    });
    listenScene(window, 'keyup', (e) => {
      if(rocketWorld?.capturesInput(e)){keys[e.code]=false;return;}
      keys[e.code] = false;
      if (e.code === 'Space' && cameraMode === 'ball') {
        playerCtrl.tryJump(gravityK);
      }
    });

let camYaw = 180;
let camPitch = -5;
let viewCamPos = { x: 0, y: 0, z: 0 };
let yawVel = 0;
let pitchVel = 0;
let rollVel = 0;
let fovVel = 0;
let freeCamYaw = 180;
let freeCamPitch = -5;
let freeCamRoll = 0;
let freeCamPos = { x: 0, y: 2, z: 6 };
let freeCamVel = { x: 0, y: 0, z: 0 };
let freeCamForward = { x: 0, y: 0, z: -1 };
let freeCamRight = { x: 1, y: 0, z: 0 };
let freeCamUp = { x: 0, y: 1, z: 0 };

const cameraTools = window.EngineCamera.createCameraTools({
  math: { normalize3, cross3, dot3 },
  world: { getBodyUp, gravityBody },
});
const { getBallCameraBasis, keepAboveBodySurface } = cameraTools;
const { skyRotationFromDate, renderCameraHud, renderClockHud, renderFpsHud } = window.EngineHud;
const freeCameraState = {
  get forward() { return freeCamForward; },
  set forward(value) { freeCamForward = value; },
  get right() { return freeCamRight; },
  set right(value) { freeCamRight = value; },
  get up() { return freeCamUp; },
  set up(value) { freeCamUp = value; },
  get yaw() { return freeCamYaw; },
  set yaw(value) { freeCamYaw = value; },
  get pitch() { return freeCamPitch; },
  set pitch(value) { freeCamPitch = value; },
  get roll() { return freeCamRoll; },
  set roll(value) { freeCamRoll = value; },
};

let handheldYawOffset = 0;
let handheldPitchOffset = 0;

let lastTimeMs = 0;
let lastPresentTimeMs = 0;
let displayedFps = 0;
let smoothedRayFps = 0;
let lastRayFramePresentMs = 0;
let lastRayFrameTimeMs = 0;
let lastRayCamState = null;
let postPrevCamera = null;
let presentedSphereWorld = null;
let sphereMotionValid = false;
const motionHistory = window.EngineMotionHistory
  ? window.EngineMotionHistory.createMotionHistory()
  : null;
let lastFrameMotionPixels = { x: 0, y: 0 };
let lastFrameRadialMotionPixels = 0;
let pathSampleCount = 0;
let currentFocusDist = 6;
let focusInitialized = false;
let currentExposure = 1.0;
let exposureSceneLuma = 0.18;
let virtualFStop = 5.6;
let virtualISO = 100;
let virtualApertureMm = 6.25;
let virtualFocalMm = 35;
const collisionAudioEvents = [];
const diagnosticClock = precisionQA ? null : window.EngineDiagnosticClock?.read({
  hostname: location.hostname, search: location.search,
});
let simulationDate = diagnosticClock ? new Date(diagnosticClock.timestampMs) : new Date();
let timeScale = diagnosticClock ? 0 : 1;
let targetTimeScale = diagnosticClock ? 0 : 1;
let playerLightEnabled = false;
let wasTemporalAccumActive = false;
let forceResetAccumulation = false;

// Мышь
let mouseDown = false;
let lastMouseX = 0;
let lastMouseY = 0;
function bindCanvasInput(targetCanvas) {
  listenScene(targetCanvas, 'mousedown', (e) => {
    mouseDown = true;
    lastMouseX = e.clientX;
    lastMouseY = e.clientY;
  });
}
bindCanvasInput(canvas);
listenScene(window, 'mouseup', () => {
  mouseDown = false;
});
listenScene(window, 'mousemove', (e) => {
  if (!mouseDown) return;
  const dx = e.clientX - lastMouseX;
  const dy = e.clientY - lastMouseY;
  lastMouseX = e.clientX;
  lastMouseY = e.clientY;
  const sens = 0.15;
  if (cameraMode === 'free') {
    rotateFreeCamera(dx * sens * Math.PI / 180, dy * sens * Math.PI / 180, 0);
    syncFreeCameraAngles();
  } else {
    camYaw += dx * sens;
    camPitch -= dy * sens;
    if (camPitch > 89) camPitch = 89;
    if (camPitch < -89) camPitch = -89; // не даём "перевернуть" камеру
  }
});

const DEFAULT_EARTH_TERRAIN_MANIFEST = window.EngineTerrainAssetLoader?.DEFAULT_MANIFEST_URL
  || '/assets/world/terrain/patches/earth-spawn-z14.json';

let spheres;
let sceneObjects;
let playerSphere;
let startFrame;
let localSurfacePoint;
let orbitalRing = null;
let sceneMode = ACTIVE_SCENE;
let terrainPatch = null;
let planetImagery = null;
let terrainStream = null;
let terrainPhysicsInterest;
let globalReliefPayload = null;
let initialReliefPublication = null;
let planetReliefStream = null;
let planetCameraRelief = null;
let planetViewSurface = null;
let planetViewRayQuery;
const planetViewInterestSampler = window.EngineGlobalRelief.createViewInterestSampler({
  sample: (...args) => window.EngineWorld.surfaceViewInterest(...args),
});
const planetImageryViewSampler = window.EngineWorld.createSurfaceViewDetailSampler();
let terrainHudNextTime = 0;
let waterBodies = [];
let authoredWaterBodies = [];
const waterWeatherApi = window.EngineWaterWeatherControls;
function readWaterWeatherControls() {
  return waterWeatherApi.createState(Object.fromEntries(waterWeatherApi.CONTROLS.map(control =>
    [control.field, Number(document.getElementById(control.id).value)])));
}
let waterWeather = readWaterWeatherControls();
for (const control of waterWeatherApi.CONTROLS) {
  const input = document.getElementById(control.id);
  input.disabled = ACTIVE_SCENE !== 'lake';
  listenScene(input, 'input', () => {
    const next = readWaterWeatherControls();
    if (waterWeatherApi.CONTROLS.every(item => next[item.field] === waterWeather[item.field])) return;
    waterWeather = next;
    waterBodies = authoredWaterBodies.map(body => waterWeatherApi.applyToBody(body, waterWeather));
    forceResetAccumulation = true;
    motionHistory?.resetAll();
  });
}
let terrainActivation = {
  active: false,
  status: 'idle',
  path: DEFAULT_EARTH_TERRAIN_MANIFEST,
  error: null,
  colliderOwnership: 'none',
  halfExtent: null,
  coverageNote: 'resident local patch only (≤512 m cells budget); not planet LOD',
};
let playerCtrl = null;
let characterAnimUI = null;
let physicsEngine = null;
let sunVisibilityFromCameraJS = null;
let sunVisibilityFromSceneJS = null;
let sourceVisibilityFromSceneJS = null;

const {
  FLOATS_PER_SPHERE,
  snapAllSpheresToBody,
} = window.EngineBodyPhysics;

const groundY = -1.0;
const {
  intersectBoxJS,
  collideSphereWithBox,
  sweepSphereAgainstBox,
  resolveSphereBoxCollisions,
} = window.EngineCollisions;

function placeAboveSurfaceForGameplay(nearPoint, heightAboveSurface, center, radius) {
  if (!terrainPatch) {
    return window.EngineWorld.placeAboveSurface(nearPoint, heightAboveSurface, center, radius);
  }
  const sample = terrainPatch.queryWorld(nearPoint);
  if (!sample || !Number.isFinite(sample.height)) {
    throw new Error('DEM placeAboveSurface: sample missing/outside resident patch');
  }
  const up = terrainPatch.frame.up;
  return {
    x: sample.point.x + up.x * heightAboveSurface,
    y: sample.point.y + up.y * heightAboveSurface,
    z: sample.point.z + up.z * heightAboveSurface,
  };
}

function ensurePlanetReliefStreams() {
  if (sceneClosed || !globalReliefPayload?.overview || !planetReliefPolicy.fine) return;
  // Remote view detail does not depend on the local actor/Jolt chunk stream.
  if (!planetCameraRelief) planetCameraRelief = window.EngineGlobalRelief.createCameraStream({
    initial: globalReliefPayload, radius: gravityBody.radius,
    pointDetail: planetReliefPolicy.point, protectPrimary: sceneMode !== 'orbit',
    fetch: window.fetch.bind(window), crypto: window.crypto });
  // Rocket's launch/contact frame is immutable for the mission lifetime.
  if (ACTIVE_SCENE === 'earth' && terrainStream && !rocketMission && !planetReliefStream) {
    planetReliefStream = window.EngineGlobalRelief.createStream({ apis: window,
      body: { center: gravityBody.center, radius: gravityBody.radius },
      initial: { payload: globalReliefPayload, patch: terrainPatch, stream: terrainStream },
      pointDetail: planetReliefPolicy.point,
      fetch: window.fetch.bind(window), crypto: window.crypto });
  }
}

let terrainRetryInProgress = false;
function updateTerrainRetryButton() {
  const button = document.getElementById('terrainRetryBtn');
  if (!button) return;
  const imagery = planetImagery?.stats();
  const failed = terrainStream?.stats().error || planetReliefStream?.stats().error
    || planetCameraRelief?.stats().error || terrainActivation.error
    || imagery?.failedWindows || imagery?.sourceUnavailable;
  button.classList.toggle('hidden', ACTIVE_SCENE === 'lab-room' || !failed);
  button.disabled = terrainRetryInProgress || !!imagery?.pending;
  const locale = window.EngineSettingsLocale;
  button.textContent = locale.translate('Retry geographic data', locale.getLanguage());
}

function updateTerrainDebugHud() {
  const imageryPhase = framePerfEnabled ? planetImagery?.stats()?.phase : null;
  window.__glDebug = {
    ...(window.__glDebug || {}),
    playerSphere,
    playerCtrl,
    sceneMode,
    terrainPatch: terrainPatch ? {
      active: true,
      halfExtent: (terrainPatch.grid || terrainPatch.patches?.[0]?.grid)?.halfExtent ?? null,
      spacing: (terrainPatch.grid || terrainPatch.patches?.[0]?.grid)?.spacing ?? null,
      cells: (terrainPatch.grid || terrainPatch.patches?.[0]?.grid)?.cells ?? null,
      patchCount: terrainPatch.patches?.length || 1,
      anchor: terrainPatch.anchor,
      bodyRadius: terrainPatch.body?.radius ?? null,
    } : null,
    terrainActivation,
    imageryPhase,
    terrainStream: terrainStream?.stats() || null,
    planetReliefStream: planetReliefStream?.stats() || null,
    planetCameraRelief: planetCameraRelief?.stats() || null,
    terrainPhysicsInterest: terrainPhysicsInterest ? {
      activeSpheres: terrainPhysicsInterest.sphereIndices.length,
      totalSpheres: spheres.length,
      activeObjects: terrainPhysicsInterest.objectIndices.length,
      totalObjects: sceneObjects.length,
    } : null,
  };
  const el = document.getElementById('terrainDebugHud');
  updateTerrainRetryButton();
  if (el) {
    el.hidden = ACTIVE_SCENE !== 'earth' && ACTIVE_SCENE !== 'lake';
    const own = terrainActivation.colliderOwnership;
    const streamStatus = terrainStream?.stats();
    el.textContent = terrainActivation.active
      ? `Terrain DEM: active · collider=${own} · ${terrainActivation.halfExtent ?? '?'}m half-extent${streamStatus ? ` · chunks=${streamStatus.residentCount}/${streamStatus.desiredCount} · waits=${streamStatus.boundaryWaits} · ${streamStatus.error || streamStatus.loadingKey || 'resident'}` : ` · waits=${terrainActivation.boundaryWaits || 0}`}${terrainActivation.error ? ` · ${terrainActivation.error}` : ''}`
      : `Terrain DEM: ${terrainActivation.status}${terrainActivation.error ? ` · ${terrainActivation.error}` : ''}`;
    if (authoredSceneLocation && terrainPatch?.anchor) {
      el.textContent += ` · lat/lon=${terrainPatch.anchor.lat.toFixed(5)}/${terrainPatch.anchor.lon.toFixed(5)} · EGM2008=${terrainPatch.anchor.height.toFixed(1)}m`;
    }
    const transport = rhi?.getReflectionCompilationStatus?.();
    if (transport) el.textContent += ` · atmosphere=${transport.atmosphereReady ? 'ready' : 'loading'} · reflections=${transport.base}/${transport.glossy}/${transport.indirect}`;
    const reliefStatus = planetReliefStream?.stats();
    if (reliefStatus) el.textContent += ` · relief=${reliefStatus.currentKey}${reliefStatus.loadingKey ? ` -> ${reliefStatus.loadingKey}` : ''}${reliefStatus.error ? ` · ${reliefStatus.error}` : ''}`;
    const cameraRelief = planetCameraRelief?.stats();
    if (cameraRelief) el.textContent += ` · camera-relief=${cameraRelief.residentKey ?? 'actor'}${cameraRelief.loadingKey ? ` -> ${cameraRelief.loadingKey}` : ''} · camera-point=${cameraRelief.cameraPointActive ? 'active' : 'none'}${cameraRelief.error ? ` · ${cameraRelief.error}` : ''}`;
    if (imageryPhase) el.textContent += ` · photos=${imageryPhase.kind}/${(imageryPhase.ageMs / 1000).toFixed(1)}s${imageryPhase.key ? `/${imageryPhase.key}` : ''}${imageryPhase.totalBytes ? ` ${imageryPhase.loadedBytes}/${imageryPhase.totalBytes}B` : ''}`;
  }
}

listenScene(document.getElementById('terrainRetryBtn'), 'click', async event => {
  const button = event.currentTarget;
  terrainRetryInProgress = true;
  button.disabled = true;
  try {
    planetImagery?.retry();
    planetReliefStream?.retry();
    planetCameraRelief?.retry();
    ensurePlanetReliefStreams();
    if (terrainStream) terrainStream.retryFailed();
    else if (ACTIVE_SCENE === 'earth' && terrainPatch) {
      terrainStream = await window.EngineBrowserTerrainStream.create({
        apis: window, initialPatch: terrainPatch,
        body: { center: gravityBody.center, radius: gravityBody.radius },
        fetch: window.fetch.bind(window), crypto: window.crypto,
        globalRelief: globalReliefPayload?.relief,
      });
    }
    ensurePlanetReliefStreams();
    terrainActivation.error = null;
  } catch (error) {
    terrainActivation.error = `Regional streaming unavailable: ${error?.message || error}`;
  } finally { terrainRetryInProgress = false; button.disabled = false; updateTerrainDebugHud(); }
});

function updatePhysicsBackendStatus(text = null, active = null) {
  if (sceneClosed) return;
  if (!physicsBackendStatus) return;
  if (text === null) {
    if (!physicsEngine) {
      text = 'starting...';
      active = false;
    } else {
      const status = physicsEngine.getStatus();
      text = status.text;
      active = status.active;
    }
  }
  physicsBackendStatus.textContent = text;
  physicsBackendStatus.classList.toggle('active', !!active);
}

async function prepareGameplayScene() {
  if (sceneClosed) return;
  let loadedPatch = null;
  if (ACTIVE_SCENE === 'earth') {
    terrainActivation = {
      ...terrainActivation,
      status: 'loading',
      path: DEFAULT_EARTH_TERRAIN_MANIFEST,
      error: null,
      active: false,
      colliderOwnership: 'none',
    };
    updateTerrainDebugHud();
    const loader = window.EngineTerrainAssetLoader;
    if (!loader?.loadDefaultEarthSpawn) {
      terrainActivation.status = 'error';
      terrainActivation.error = 'EngineTerrainAssetLoader missing';
      console.error('[terrain] asset loader missing; using base Earth sphere floor');
    } else {
      try {
        if (planetReliefPolicy.global) {
          const payload = await window.EngineGlobalRelief.load({
            radius: gravityBody.radius, signal: sceneLifetime.signal,
              detail: planetReliefPolicy.fine
                ? { lat: gravityBody.spawn?.latDeg ?? 23, lon: gravityBody.spawn?.lonDeg ?? 0,
                  point: planetReliefPolicy.point && !deferInitialPoint } : undefined,
          });
          if (sceneClosed) return;
          globalReliefPayload = payload;
          const initialRelief = globalReliefPayload.relief;
          const body = { center: gravityBody.center, radius: gravityBody.radius };
          loadedPatch = await window.EngineGlobalRelief.createTerrainPatch({
            apis: window, body, relief: initialRelief,
            lat: gravityBody.spawn?.latDeg ?? 23, lon: gravityBody.spawn?.lonDeg ?? 0,
            halfExtent: 512, spacing: initialRelief.pointField ? 4 : 16,
            signal: sceneLifetime.signal,
          });
          if (sceneClosed) return;
        } else loadedPatch = await loader.loadDefaultEarthSpawn({
          manifestUrl: DEFAULT_EARTH_TERRAIN_MANIFEST,
          fetch: typeof fetch === 'function' ? fetch.bind(globalThis) : undefined,
          crypto: globalThis.crypto,
        });
        if (sceneClosed) return;
        terrainActivation.status = 'ready';
        terrainActivation.halfExtent = loadedPatch.grid?.halfExtent ?? null;
      } catch (error) {
        if (sceneClosed) return;
        loadedPatch = null;
        terrainActivation.status = 'error';
        terrainActivation.error = String(error?.message || error);
        if (planetReliefPolicy.global) throw error;
        console.error('[terrain] DEM asset load failed; using existing base Earth (no misplaced DEM props)', error);
      }
    }
  } else {
    terrainActivation = {
      ...terrainActivation,
      status: 'skipped',
      active: false,
      error: null,
      colliderOwnership: 'n/a',
      path: null,
    };
  }

  if (sceneClosed) return;
  terrainPatch = loadedPatch;

  const built = ACTIVE_SCENE === 'lab-room'
    ? window.EngineSceneLabRoom.createLabRoomScene({
        maxSpheres: MAX_SPHERES,
        playerIndex: PLAYER_INDEX,
        playerCollisionRadius: window.EnginePlayer.COLLISION_RADIUS,
        sceneSeed: precisionQA ? 0x414952 : undefined,
      })
    : ACTIVE_SCENE === 'forest'
      ? window.EngineForest.createScene({apis:window,maxSpheres:MAX_SPHERES,playerIndex:PLAYER_INDEX,
          bodyCenter:gravityBody.center,bodyRadius:gravityBody.radius,normalize3,
          playerCollisionRadius:window.EnginePlayer.COLLISION_RADIUS,playerGroundOffset:window.EnginePlayer.GROUND_OFFSET,
          includeLodRepresentations: forestLodQa.includeLodRepresentations === true
            || forestTileLodQa?.includeLodRepresentations === true})
    : ACTIVE_SCENE === 'lake'
      ? window.EngineLakeScene.createLakeScene({
          body: { center: gravityBody.center, radius: gravityBody.radius },
          anchor: { lat: gravityBody.spawn?.latDeg ?? 23, lon: gravityBody.spawn?.lonDeg ?? 0, height: 0 },
          maxSpheres: MAX_SPHERES,
          playerIndex: PLAYER_INDEX,
          sceneSeed: precisionQA ? 0x414952 : undefined,
        })
      : window.EngineScene.createDefaultScene({
        sceneMode: ACTIVE_SCENE,
        spawnMode: ACTIVE_SCENE === 'orbit' ? 'ring' : 'surface',
        maxSpheres: MAX_SPHERES,
        playerIndex: PLAYER_INDEX,
        bodyCenter: gravityBody.center,
        bodyRadius: gravityBody.radius,
        normalize3,
        spawnLatDeg: gravityBody.spawn?.latDeg,
        spawnLonDeg: gravityBody.spawn?.lonDeg,
        playerCollisionRadius: window.EnginePlayer.COLLISION_RADIUS,
        playerGroundOffset: window.EnginePlayer.GROUND_OFFSET,
        terrainPatch,
      });

  spheres = built.spheres;
  sceneObjects = built.sceneObjects;
  playerSphere = built.playerSphere;
  if (built.initialView) {
    camYaw = built.initialView.yawDeg;
    camPitch = built.initialView.pitchDeg;
    freeCamRoll = built.initialView.rollDeg;
  }
  startFrame = built.startFrame;
  localSurfacePoint = built.localSurfacePoint;
  sceneMode = built.sceneMode;
  forestSpec = built.forest || null;
  terrainPatch = built.terrainPatch || null;
  authoredWaterBodies = built.waterBodies || [];
  // Scene loading is asynchronous; include form values restored during that wait.
  waterWeather = readWaterWeatherControls();
  waterBodies = authoredWaterBodies.map(body => waterWeatherApi.applyToBody(body, waterWeather));
  orbitalRing = sceneMode === 'lab-room' || sceneMode === 'forest'
    ? null
    : (built.orbitalRing || window.EngineRing.createOrbitalRing(gravityBody));
  if (orbitalRing) orbitalRing.rotation = 0;

  playerCtrl = window.EnginePlayer.createPlayerController({
    playerIndex: PLAYER_INDEX,
    playerSphere,
    spheres,
    world: {
      gravityBody,
      getBodyUp,
      surfaceContactGap: window.EngineWorld.surfaceContactGap,
      placeAboveSurface: placeAboveSurfaceForGameplay,
    },
    math: { dot3, projectOnTangent },
    camera: { getBallCameraBasis },
  });

  characterAnimUI = window.EngineBrowserHost.bindCharacterAnimUI({
    elements: ui,
    playerCtrl,
    getThirdPerson: () => thirdPerson,
    signal: sceneLifetime.signal,
  });

  // Factory already placed spheres/props on DEM — do not snap back to base sphere.
  if (!terrainPatch) {
    snapAllSpheresToBody({
      spheres,
      playerIndex: PLAYER_INDEX,
      bodyCenter: gravityBody.center,
      bodyRadius: gravityBody.radius,
      getBodyUp,
      getPlayerFeetOffset: () => playerCtrl.getFeetOffset(),
      skip: sceneMode === 'lab-room' || sceneMode === 'orbit',
    });
  }

  physicsEngine = window.EnginePhysics.createPhysicsEngine({
    maxSpheres: MAX_SPHERES,
    floatsPerSphere: FLOATS_PER_SPHERE,
    useWasmBodyPhysics: USE_WASM_BODY_PHYSICS,
    surfaceFrameAnchor: {
      origin: { x: playerSphere.pos.x, y: playerSphere.pos.y, z: playerSphere.pos.z },
      up: getBodyUp(playerSphere.pos),
    },
  });

  if (terrainPatch) {
    physicsBackendMode = 'jolt';
    if (physicsBackendSelect) physicsBackendSelect.value = 'jolt';
    physicsEngine.setBackendMode('jolt');
    const joltOk = await physicsEngine.loadJolt();
    if (sceneClosed) return;
    const status = physicsEngine.getStatus();
    if (!joltOk || status.backend !== 'jolt') {
      const detail = status.text || String(physicsEngine.getStatus?.() || 'Jolt unavailable');
      terrainActivation.status = 'error';
      terrainActivation.error = `DEM requires ready Jolt (${detail})`;
      terrainActivation.active = false;
      terrainActivation.colliderOwnership = 'failed-jolt';
      updateTerrainDebugHud();
      updatePhysicsBackendStatus(terrainActivation.error, false);
      throw new Error(`Earth DEM requires ready Jolt physics; refusing JS/WASM floor fallback (${detail})`);
    }
    terrainActivation.active = true;
      terrainActivation.colliderOwnership = 'awaiting-first-jolt-step';
    terrainActivation.halfExtent = terrainPatch.grid?.halfExtent ?? terrainActivation.halfExtent;
    updatePhysicsBackendStatus('Jolt terrain mesh', true);
    if (ACTIVE_SCENE === 'earth') {
      try {
        ensurePlanetReliefStreams();
        const createdTerrainStream = await window.EngineBrowserTerrainStream.create({
          apis: window, initialPatch: terrainPatch,
          body: { center: gravityBody.center, radius: gravityBody.radius },
          fetch: window.fetch.bind(window), crypto: window.crypto,
          globalRelief: globalReliefPayload?.relief,
        });
        if (sceneClosed) { createdTerrainStream.dispose(); return; }
        terrainStream = createdTerrainStream;
        ensurePlanetReliefStreams();
      } catch (error) {
        if (sceneClosed) return;
        terrainActivation.error = `Regional streaming unavailable: ${error?.message || error}`;
        console.error('[terrain] retaining resident DEM; regional streaming unavailable', error);
      }
      updateTerrainDebugHud();
    }
  } else {
    physicsEngine.setBackendMode(physicsBackendMode);
    physicsEngine.bootWasm().then(() => updatePhysicsBackendStatus());
    physicsEngine.loadJolt().then(() => updatePhysicsBackendStatus());
    updatePhysicsBackendStatus();
    terrainActivation.colliderOwnership = sceneMode === 'earth'
      ? 'base-sphere-or-tangent (no DEM)'
      : (sceneMode === 'orbit' ? 'orbital-ring' : 'lab-room');
  }

  ({
    sunVisibilityFromCameraJS,
    sunVisibilityFromSceneJS,
    sourceVisibilityFromSceneJS,
  } = window.EngineVisibility.createVisibility({
    world: {
      gravityBody,
      SUN_ANGULAR_RADIUS,
      MAX_SPHERES,
    },
    scene: { spheres, sceneObjects },
    math: { dot3, clamp01, smoothstepJS },
    intersectBoxJS,
    intersectSphereJS,
  }));

  updateTerrainDebugHud();
  console.info('[terrain] activation', { ...terrainActivation, sceneMode });
}

function queueCollisionAudio(position, impact) {
  if (impact <= 0.01) return;
  collisionAudioEvents.push({
    position: { x: position.x, y: position.y, z: position.z },
    intensity: Math.max(0, Math.min(1, impact)),
  });
}

function tangentComponent(v, up) {
  return window.EngineCollisions.tangentComponent(v, up, dot3);
}

function sampleCharacterSunShadow(localPos, normal, sunDir, renderOrigin) {
  if (!enableSun || sunIntensity <= 0.001) return 0;
  const worldPos = {
    x: localPos.x + renderOrigin.x,
    y: localPos.y + renderOrigin.y,
    z: localPos.z + renderOrigin.z,
  };
  const ro = {
    x: worldPos.x + normal.x * 0.04 + sunDir.x * 0.002,
    y: worldPos.y + normal.y * 0.04 + sunDir.y * 0.002,
    z: worldPos.z + normal.z * 0.04 + sunDir.z * 0.002,
  };
  const hitT = raySceneOcclusionDistance(ro, sunDir, 5000, {
    ignoreSphereIndex: PLAYER_INDEX,
    minT: 0.02,
  });
  return hitT >= 4999 ? 1 : 0;
}

function raySceneOcclusionDistance(ro, rd, maxDist, options = {}) {
  const ignoreSphereIndex = options.ignoreSphereIndex ?? -1;
  const sphereInflate = options.sphereInflate ?? 0;
  const boxInflate = options.boxInflate ?? 0;
  const minT = options.minT ?? 0.03;
  const sphereMinT = options.sphereMinT ?? minT;
  const checkBoxes = options.checkBoxes ?? true;
  const checkSpheres = options.checkSpheres ?? true;
  const boxFilter = options.boxFilter ?? null;
  let hitT = maxDist;
  if (checkBoxes) {
    for (const obj of sceneObjects) {
      if (obj.type !== 'box') continue;
      if (boxFilter && !boxFilter(obj)) continue;
      const t = intersectBoxJS(ro, rd, obj, boxInflate);
      if (t > minT && t < hitT) hitT = t;
    }
  }
  if (checkSpheres) {
    const maxCount = Math.min(spheres.length, MAX_SPHERES);
    for (let i = 0; i < maxCount; i++) {
      if (i === ignoreSphereIndex) continue;
      const s = spheres[i];
      if (options.skipContainingSpheres) {
        const radius = s.radius + sphereInflate;
        const dx = ro.x - s.pos.x, dy = ro.y - s.pos.y, dz = ro.z - s.pos.z;
        if (dx * dx + dy * dy + dz * dz < radius * radius) continue;
      }
      const t = intersectSphereJS(ro, rd, s.pos, s.radius + sphereInflate);
      if (t > sphereMinT && t < hitT) hitT = t;
    }
  }
  const tBody = intersectSphereJS(ro, rd, gravityBody.center, gravityBody.radius);
  if (tBody > minT && tBody < hitT) hitT = tBody;
  return hitT;
}

function enforceMinDistanceFromPoint(pos, anchor, minDist) {
  const dx = pos.x - anchor.x;
  const dy = pos.y - anchor.y;
  const dz = pos.z - anchor.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist >= minDist || dist <= 1e-6) return;
  const scale = minDist / dist;
  pos.x = anchor.x + dx * scale;
  pos.y = anchor.y + dy * scale;
  pos.z = anchor.z + dz * scale;
}

function isFollowCameraBlocker(obj) {
  if (obj?.type !== 'box') return false;
  if ((obj.materialType || 0) >= 1) return true;
  return Math.max(obj.half.x, obj.half.y, obj.half.z) >= 2.5
    && (obj.half.y >= 1.0 || Math.min(obj.half.x, obj.half.z) >= 1.0);
}

function pushCameraOutOfBlockers(pos, radius) {
  const inflated = radius + 0.02;
  for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    for (const obj of sceneObjects) {
      if (!isFollowCameraBlocker(obj)) continue;
      const dx = pos.x - obj.center.x;
      const dy = pos.y - obj.center.y;
      const dz = pos.z - obj.center.z;
      const lx = dx * obj.axisX.x + dy * obj.axisX.y + dz * obj.axisX.z;
      const ly = dx * obj.axisY.x + dy * obj.axisY.y + dz * obj.axisY.z;
      const lz = dx * obj.axisZ.x + dy * obj.axisZ.y + dz * obj.axisZ.z;
      const hx = obj.half.x + inflated;
      const hy = obj.half.y + inflated;
      const hz = obj.half.z + inflated;
      if (Math.abs(lx) > hx || Math.abs(ly) > hy || Math.abs(lz) > hz) continue;
      const px = hx - Math.abs(lx);
      const py = hy - Math.abs(ly);
      const pz = hz - Math.abs(lz);
      if (px <= py && px <= pz) {
        const sign = lx >= 0 ? 1 : -1;
        const target = sign * hx;
        const delta = target - lx;
        pos.x += obj.axisX.x * delta;
        pos.y += obj.axisX.y * delta;
        pos.z += obj.axisX.z * delta;
      } else if (py <= pz) {
        const sign = ly >= 0 ? 1 : -1;
        const target = sign * hy;
        const delta = target - ly;
        pos.x += obj.axisY.x * delta;
        pos.y += obj.axisY.y * delta;
        pos.z += obj.axisY.z * delta;
      } else {
        const sign = lz >= 0 ? 1 : -1;
        const target = sign * hz;
        const delta = target - lz;
        pos.x += obj.axisZ.x * delta;
        pos.y += obj.axisZ.y * delta;
        pos.z += obj.axisZ.z * delta;
      }
      moved = true;
    }
    if (!moved) break;
  }
  return pos;
}

function resolveFollowCameraPosition(anchor, desired, ignoreSphereIndex = PLAYER_INDEX, minDistance = 0.12, onResolved = null) {
  const dx = desired.x - anchor.x;
  const dy = desired.y - anchor.y;
  const dz = desired.z - anchor.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist <= 1e-5) return { x: desired.x, y: desired.y, z: desired.z };
  const dir = { x: dx / dist, y: dy / dist, z: dz / dist };
  const cameraRadius = 0.18;
  let hitT = raySceneOcclusionDistance(anchor, dir, dist, {
    ignoreSphereIndex,
    sphereInflate: cameraRadius,
    boxInflate: cameraRadius,
    minT: 0.05,
    checkSpheres: true,
    skipContainingSpheres: true,
    sphereMinT: 0,
    boxFilter: isFollowCameraBlocker,
  });
  if (terrainPatch) {
    const terrainHit = terrainPatch.intersectRay(anchor, dir, 0.05, dist);
    if (terrainHit) hitT = Math.min(hitT, terrainHit.distance);
  }
  const blocked = hitT < dist - 1e-4;
  const safeT = blocked
    ? Math.max(0.02, Math.min(dist, hitT - cameraRadius * 1.35))
    : dist;
  const resolved = {
    x: anchor.x + dir.x * safeT,
    y: anchor.y + dir.y * safeT,
    z: anchor.z + dir.z * safeT,
  };
  keepCameraAboveTerrain(resolved, cameraRadius);
  pushCameraOutOfBlockers(resolved, cameraRadius);
  keepCameraAboveTerrain(resolved, cameraRadius);
  if (onResolved) onResolved({
    anchor: { ...anchor }, desired: { ...desired }, resolved: { ...resolved },
    wantedDistance: dist, resolvedDistance: Math.hypot(resolved.x - anchor.x, resolved.y - anchor.y, resolved.z - anchor.z),
    hitT, minDistance, cameraRadius,
  });
  return resolved;
}

function keepCameraAboveTerrain(pos, radius) {
  const sample = terrainPatch?.queryWorld(pos);
  if (!sample) return keepAboveBodySurface(pos, radius);
  const local = terrainPatch.worldToLocal(pos);
  // Cover adjacent triangle planes too: world/local roundoff can switch the
  // selected face at grid edges, and a finite camera crosses those edges.
  let targetY = -Infinity;
  for (const dx of [-radius, 0, radius]) {
    for (const dz of [-radius, 0, radius]) {
      const q = terrainPatch.queryLocal(local.x + dx, local.z + dz);
      if (!q) continue;
      const n = q.normal;
      targetY = Math.max(targetY, q.height + (radius + n.x * dx + n.z * dz) / Math.max(0.01, n.y));
    }
  }
  if (local.y >= targetY) return;
  const lift = targetY - local.y;
  pos.x += terrainPatch.frame.up.x * lift;
  pos.y += terrainPatch.frame.up.y * lift;
  pos.z += terrainPatch.frame.up.z * lift;
}

let playerAccelBlockedUntil = 0;
let lastPlayerCollisionTime = 0;

function resize() {
  const scale = Math.max(1, Math.min(4, pixelScale));
  renderWidth = Math.max(1, Math.floor(window.innerWidth / scale));
  renderHeight = Math.max(1, Math.floor(window.innerHeight / scale));
  const useWebGPUUpscaler = rhi && rhi.backend === 'webgpu' && webgpuUpscaler && scale > 1;
  canvas.width = useWebGPUUpscaler ? Math.max(1, Math.floor(window.innerWidth)) : renderWidth;
  canvas.height = useWebGPUUpscaler ? Math.max(1, Math.floor(window.innerHeight)) : renderHeight;
  canvas.style.width = '100vw';
  canvas.style.height = '100vh';
  if (rhi) {
    rhi.resize(canvas.width, canvas.height, renderWidth, renderHeight);
    // Reallocated histories have no correspondence with the previous target.
    forceResetAccumulation = true;
  }
}
listenScene(window, 'resize', resize);

function replaceRenderCanvas() {
  const nextCanvas = document.createElement('canvas');
  nextCanvas.id = 'glcanvas';
  nextCanvas.width = canvas.width;
  nextCanvas.height = canvas.height;
  nextCanvas.style.width = canvas.style.width || '100vw';
  nextCanvas.style.height = canvas.style.height || '100vh';
  canvas.replaceWith(nextCanvas);
  canvas = nextCanvas;
  bindCanvasInput(canvas);
}

function updateRHIStatus(text) {
  rhiBackendStatus.textContent = text;
}

function updateWebGPUSettingsVisibility() {
  for (const node of webgpuOnlyControls) {
    node.classList.remove('webgpuHidden');
  }
}

function nextPaint() {
  return window.EngineBootProgress?.yieldTask?.()
    ?? new Promise((resolve) => setTimeout(resolve, 0));
}

const bootRunStep = window.EngineBootProgress?.createBootReporter(nextPaint)
  ?? (async (label, work) => {
    console.warn('Boot reporter missing, running:', label);
    return typeof work === 'function' ? work() : undefined;
  });
if (bootRunStep.setPlan) bootRunStep.setPlan(window.EngineBootProgress?.BOOT_PLAN_WEBGPU ?? 13);

function setBootStage(stageLine, percent, processLine) {
  window.EngineBootProgress?.setBootProgress(
    typeof percent === 'number' ? percent : Math.round((bootRunStep.getStep?.() ?? 0) / Math.max(1, bootRunStep.getTotal?.() ?? 1) * 100),
    stageLine,
    processLine ?? '',
  );
}

async function setBootStageAsync(text, percent) {
  setBootStage(text, percent);
  await nextPaint();
}

function setBootLoaderVisible(visible) {
  document.getElementById('bootLoader')?.classList.toggle('hidden', !visible);
}

async function initRHI() {
  if (sceneClosed) return;
  const solarHistoryRequested=window.EngineSolarHistorySession?.requested({hostname:location.hostname,search:location.search,
    rocketMission:!!rocketMission,water:waterBodies.length>0,orbital:!!orbitalRing,transmission:!!forcePrimaryTransmission})===true;
  const localEmitterDemand=shouldUseLocalEmitterDemand({precisionQA,hostname:location.hostname,search:location.search});
  const lineLightGeometry=!shouldOmitLineLightGeometry({hostname:location.hostname,search:location.search,rocketMission:!!rocketMission});
  const progressiveCore = shouldUseProgressiveCore({ scene: ACTIVE_SCENE, rocketMission,
    precisionQA, hostname: location.hostname, search: location.search });
  const lazyPrimaryTransmission = shouldUseLazyPrimaryTransmission({ scene: ACTIVE_SCENE, rocketMission,
    precisionQA, hostname: location.hostname, search: location.search,
    capable: Boolean(orbitalRing) || waterBodies.length > 0 || forcePrimaryTransmission,
    water: waterBodies.length > 0, stereo: enableStereo, compare: graphicsCompare.state.enabled });
  const initialReliefSourcePolicy = window.EngineReliefSourcePolicy.choose({
    precisionQA, globalRelief: planetReliefPolicy.global,
    packet: globalReliefPayload?.packet, location,
    ordinaryAdaptive: ACTIVE_SCENE === 'earth' && waterBodies.length === 0,
  });
  updateRHIStatus('starting...');
  rhiCreationPromise = window.createRHI(canvas, {
    progressiveCore,
    localEmitterDemand,
    primarySkyViewState:window.EnginePrimarySkyViewPolicy.requested({hostname:location.hostname,search:location.search,
      world:sceneMode!=='lab-room'||forceWorldGeometry,water:waterBodies.length>0||forcePrimaryTransmission,
      clouds:cloudLayer.enabled===true}),
    lineLightGeometry,
    atmosphereQueryBudget: ACTIVE_SCENE === 'earth' && planetReliefPolicy.global
      && waterBodies.length === 0 && !forcePrimaryTransmission && !precisionQA
      && new URLSearchParams(location.search).get('atmosphereQueryBudget') !== '0'
      ? window.EngineAtmosphereQueryBudget.DEFAULT_ERROR : 0,
    adaptiveAerialField: ACTIVE_SCENE === 'earth' && !rocketMission && !precisionQA
      && (adaptiveAtmosphereCheckbox.checked || framePerfEnabled
        && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
        && new URLSearchParams(location.search).get('aerialAuto') === '1'),
    lazyPrimaryTransmission,
    reliefSourcePolicy: initialReliefSourcePolicy.mode,
    reliefSourceCapability: initialReliefSourcePolicy.capability,
    proPrimarySkyMiss: precisionQA && framePerfEnabled
      && ['0', '1'].includes(new URLSearchParams(location.search).get('proPrimarySkyMiss'))
      ? new URLSearchParams(location.search).get('proPrimarySkyMiss') === '1' : undefined,
    primaryGlassDemand: precisionQA && framePerfEnabled && new URLSearchParams(location.search).get('primaryGlassDemand') === '1',
    primaryHitDiagnostics,
    maxSpheres: MAX_SPHERES,
    maxBoxes: MAX_BOXES,
    maxLineLights: MAX_LINE_LIGHTS,
    groundTextureURL,
    nightTextureURL,
    labTextureURLs,
    primaryTransmission: Boolean(orbitalRing) || waterBodies.length > 0 || forcePrimaryTransmission,
    orbitalGeometry: Boolean(orbitalRing),
    staticSunShadows: ACTIVE_SCENE === 'forest',
    cascadedSunShadows: ACTIVE_SCENE === 'forest',
    primaryWater: waterBodies.length > 0 || forcePrimaryTransmission,
    dryWaterSource: solarHistoryRequested,
    characterMappedUploads: new URLSearchParams(location.search).get('framePerf') === '1'
      && new URLSearchParams(location.search).get('characterMappedUploads') === '1',
    characterUploadAdmission: new URLSearchParams(location.search).get('framePerf') === '1'
      && new URLSearchParams(location.search).get('characterMappedUploads') === '1'
      && new URLSearchParams(location.search).get('characterUploadAdmission') === '1',
    glassSkyStage: new URLSearchParams(location.search).get('framePerf') === '1'
      && new URLSearchParams(location.search).get('glassSkyStage') === '1'
      && waterBodies.length === 0 && !forcePrimaryTransmission,
    worldGeometry: sceneMode !== 'lab-room' || forceWorldGeometry,
    globalRelief: planetReliefPolicy.global,
    cloudTransport: cloudLayer.enabled === true,
    lazyCloudTransport: true,
    cooperativeAtmosphere: new URLSearchParams(location.search).get('framePerf') === '1'
      && new URLSearchParams(location.search).get('cooperativeAtmosphere') === '1'
      && (sceneMode !== 'lab-room' || forceWorldGeometry)
      && waterBodies.length === 0 && !forcePrimaryTransmission,
    lineLighting: rocketMission || sceneObjects.some(object => object.type === 'lineLight'),
    characterGpuRefit: window.EngineCharacterShadowBackend.resolve({
      requested: characterShadowBackendSelect.value,
      hasCharacter: !rocketMission,
      override: new URLSearchParams(location.search).get('characterGpuRefit') === '1' ? true
        : new URLSearchParams(location.search).get('characterGpuRefit') === '0' ? false : null,
    }),
    onCharacterShadowFallback() {
      forceResetAccumulation = true;
      updateCharacterShadowBackendStatus();
    },
    initialSpecular: forceGlossyPass || forceIndirectPass || !(Math.fround(enableReflections) < 0.5),
    initialGlossy: forceGlossyPass || (enableReflections && reflectionBlurMethod >= 0.5),
    forceGlossy: forceGlossyPass,
    // GI eligibility also depends on the actual per-frame packed light list.
    initialIndirect: forceIndirectPass,
    forceIndirect: forceIndirectPass,
    onStage: bootRunStep,
    signal: sceneLifetime.signal,
  });
  const createdRhi = await rhiCreationPromise;
  rhiCreationPromise = null;
  if (sceneClosed) {
    await disposeSceneRhi(createdRhi);
    return;
  }
  rhi = createdRhi;
  solarHistorySession=null;
  if(solarHistoryRequested){
    solarHistorySession=window.EngineSolarHistorySession.create({rhi,onError:error=>console.warn('Solar history trial unavailable; using canonical:',error)});
    solarRendererSessions.set(rhi,solarHistorySession);
    const renderer=rhi,session=solarHistorySession;
    window.__airSolarHistoryTrialQA={scope,getStatus:()=>({session:session.status(),
      submission:renderer.getAtmosphereSolarHistorySubmissionStatus(),counters:renderer.getAtmosphereSolarHistoryCounters()})};
  }
  if (progressiveCore) updateCorePreparation = window.EngineProgressiveCoreStatus.attach({ rhi, signal: sceneLifetime.signal,
    compact: !framePerfEnabled, language: document.documentElement.lang || 'en' });
  if (lazyPrimaryTransmission) updateTransmissionPreparation = window.EngineTransmissionStatus.attach({ rhi, signal: sceneLifetime.signal,
    language: document.documentElement.lang || 'en' });
  if (primaryHitDiagnostics) window.EnginePrimaryHitProbe.mount({ renderer: rhi,
    signal: sceneLifetime.signal, getContext: () => {
      const local = terrainPatch?.worldToLocal(viewCamPos);
      const sample = local ? terrainPatch.queryLocal(local.x, local.z) : null;
      return { scene: ACTIVE_SCENE, sceneMode, cameraMode,
        terrainStatus: terrainActivation.status, globalReliefReady: !!globalReliefPayload,
        hostSnapshotScope: 'CPU context at request; submitted GPU frame may precede it',
        cameraWorld: { ...viewCamPos }, bodyCenter: { ...gravityBody.center }, bodyRadius: gravityBody.radius,
        datumAltitude: Math.hypot(viewCamPos.x - gravityBody.center.x, viewCamPos.y - gravityBody.center.y,
          viewCamPos.z - gravityBody.center.z) - gravityBody.radius,
        terrainLocal: local ?? null, terrainHeight: sample?.height ?? null,
        terrainClearance: sample ? local.y - sample.height : null,
        terrainNormal: sample?.normal ?? null, spawn: { ...gravityBody.spawn } };
    } });
  updateCharacterShadowBackendStatus();
  window.__rhiBackend = rhi.backend;
  updateRHIStatus('WEBGPU');
  if (framePerf && rhi.characterGpuRefit) {
    const label = document.createElement('label');
    label.style.cssText = 'position:fixed;right:12px;top:128px;z-index:40;background:#17232a;color:#eee;padding:8px;font:12px monospace';
    const toggle = document.createElement('input');
    toggle.type = 'checkbox'; toggle.id = 'characterGpuRefitAB'; toggle.checked = true;
    listenScene(toggle, 'change', () => {
      rhi.setCharacterGpuRefitEnabled(toggle.checked);
      updateCharacterShadowBackendStatus();
      framePerf.resetCharacterPhases();
      forceResetAccumulation = true;
    });
    label.append(toggle, document.createTextNode(' Character shadow GPU refit (A/B)'));
    document.body.append(label);
  }
  if (framePerf && precisionQA && new URLSearchParams(location.search).get('characterMappedUploads') === '1'
    && new URLSearchParams(location.search).has('characterUploadAdmission')) {
    const old = document.getElementById('uploadAdmissionLabel'); old?.remove();
    const label = document.createElement('label'); label.id = 'uploadAdmissionLabel';
    label.style.cssText = 'position:fixed;right:12px;top:170px;z-index:40;background:#17232a;color:#eee;padding:8px;font:12px monospace';
    const toggle = document.createElement('input'); toggle.type = 'checkbox'; toggle.id = 'uploadAdmissionAB';
    toggle.checked = rhi.characterUploadAdmissionEnabled;
    listenScene(toggle, 'change',()=>{
      rhi.setCharacterUploadAdmissionEnabled(toggle.checked);
      framePerf.resetPresentationSamples();
    });
    label.append(toggle,document.createTextNode(' Staging frame admission (A/B)'));document.body.append(label);
  }
  resize();
  await syncCharacterMeshToRHI();
}

function updateCharacterShadowBackendStatus() {
  const diagnosticToggle = document.getElementById('characterGpuRefitAB');
  if (diagnosticToggle) {
    diagnosticToggle.checked = !!rhi?.characterGpuRefit;
    diagnosticToggle.disabled = rhi?.characterGpuRefitFailure != null;
  }
  if (!characterShadowBackendStatus) return;
  const key = rocketMission ? 'No character in this scene. No character GPU work is loaded.'
    : !rhi ? 'Character shadows start with the scene. Selection applies on scene entry.'
    : rhi.characterGpuRefitFailure != null ? 'GPU character shadows unavailable. Using the full mesh on CPU.'
    : rhi.characterGpuRefit ? 'Character shadows: GPU. Selection applies on next scene entry.'
    : 'Character shadows: CPU. Selection applies on next scene entry.';
  const locale = window.EngineSettingsLocale;
  characterShadowBackendStatus.textContent = locale.translate(key, locale.getLanguage());
  characterShadowBackendStatus.title = rhi?.characterGpuRefitFailure ?? '';
}
listenScene(characterShadowBackendSelect, 'change', () => {
  const url = new URL(location.href);
  if (url.searchParams.has('characterGpuRefit')) {
    url.searchParams.delete('characterGpuRefit');
    history.replaceState(null, '', url.href);
  }
  updateCharacterShadowBackendStatus();
});
listenScene(document.getElementById('controls'), 'air:settings-language', updateCharacterShadowBackendStatus);
listenScene(document.getElementById('controls'), 'air:settings-language', updateCloudTransportStatus);
listenScene(document.getElementById('controls'), 'air:settings-language', updateAdaptiveAtmosphereStatus);
listenScene(document.getElementById('controls'), 'air:settings-language', updateIndirectTechniqueStatus);

async function syncCharacterMeshToRHI() {
  const layer = playerCtrl.characterLayer;
  if (!layer?.meshUpload || !rhi?.uploadCharacterMesh) return;
  try {
    await rhi.uploadCharacterMesh(layer.meshUpload);
  } catch (error) {
    console.error('Character mesh upload failed:', error);
  }
}
function estimateViewPeakLuminance(camPos, forward, sunDir, fovDeg) {
  const localUp = getBodyUp(camPos);
  const sunHeightHere = dot3(sunDir, localUp);
  const dayAmount = smoothstepJS(-0.18, 0.24, sunHeightHere);
  const sunAngle = Math.acos(Math.max(-1, Math.min(1, dot3(forward, sunDir))));
  const fovRad = fovDeg * Math.PI / 180;
  const sunInView = inverseSmoothstepJS(fovRad * 0.18, fovRad * 0.62, sunAngle);
  const sunVisible = enableSun ? sunVisibilityFromCameraJS(camPos, sunDir) * sunVisibilityFromSceneJS(camPos, sunDir) : 0;
  const bodyT = intersectSphereJS(camPos, forward, gravityBody.center, gravityBody.radius);
  const sunScale = enableSun ? Math.max(0, sunIntensity / 36.0) : 0;
  let baseLuma;
  if (bodyT > 0) {
    const hitPos = {
      x: camPos.x + forward.x * bodyT,
      y: camPos.y + forward.y * bodyT,
      z: camPos.z + forward.z * bodyT,
    };
    const n = getBodyUp(hitPos);
    const direct = Math.max(0, dot3(n, sunDir));
    const terminator = smoothstepJS(-0.12, 0.18, dot3(n, sunDir));
    baseLuma = 0.018 + direct * 1.15 * sunScale + dayAmount * terminator * 0.12;
  } else {
    const viewUp = dot3(forward, localUp);
    const horizon = Math.pow(1 - clamp01(Math.abs(viewUp)), 2);
    const skyDay = dayAmount * (0.10 + horizon * 0.16);
    const nightSky = 0.012 + horizon * 0.018;
    baseLuma = nightSky + skyDay;
  }
  let peakLuma = baseLuma + sunInView * sunVisible * 42.0 * sunScale;
  for (const s of spheres) {
    if ((s.emission || 0) <= 0.001) continue;
    const toSphere = {
      x: s.pos.x - camPos.x,
      y: s.pos.y - camPos.y,
      z: s.pos.z - camPos.z,
    };
    const dist = Math.max(1e-6, Math.hypot(toSphere.x, toSphere.y, toSphere.z));
    const dir = { x: toSphere.x / dist, y: toSphere.y / dist, z: toSphere.z / dist };
    const angle = Math.acos(Math.max(-1, Math.min(1, dot3(forward, dir))));
    const inView = inverseSmoothstepJS(fovRad * 0.12, fovRad * 0.55, angle);
    peakLuma = Math.max(peakLuma, inView * s.emission * 3.0 / Math.max(1, dist * dist * 0.08));
  }
  return Math.max(0.006, peakLuma);
}

function estimateLocalSkyOpenness(camPos, forward, sunDir) {
  const localUp = getBodyUp(camPos);
  let right = cross3(forward, localUp);
  if (Math.hypot(right.x, right.y, right.z) < 1e-5) {
    right = cross3({ x: 0, y: 1, z: 0 }, localUp);
  }
  right = normalize3(right);
  const back = { x: -forward.x, y: -forward.y, z: -forward.z };
  const dirs = [
    { dir: localUp, weight: 0.30 },
    { dir: sunDir, weight: 0.22 },
    { dir: forward, weight: 0.18 },
    { dir: back, weight: 0.10 },
    { dir: right, weight: 0.10 },
    { dir: { x: -right.x, y: -right.y, z: -right.z }, weight: 0.10 },
  ];
  let open = 0;
  let total = 0;
  for (const sample of dirs) {
    const dir = normalize3(sample.dir);
    const t = raySceneOcclusionDistance(camPos, dir, 80.0, {
      ignoreSphereIndex: cameraMode === 'ball' ? PLAYER_INDEX : -1,
      minT: 0.08,
    });
    const visibility = t >= 80.0 ? 1.0 : smoothstepJS(0.6, 9.0, t);
    open += visibility * sample.weight;
    total += sample.weight;
  }
  return total > 0 ? clamp01(open / total) : 1;
}

function estimateCameraSceneLuminance(camPos, forward, sunDir, headlamp) {
  const localUp = getBodyUp(camPos);
  const sunHeightHere = dot3(sunDir, localUp);
  const cameraHeight = Math.max(0, Math.hypot(
    camPos.x - gravityBody.center.x,
    camPos.y - gravityBody.center.y,
    camPos.z - gravityBody.center.z
  ) - gravityBody.radius);
  const sunVisible = enableSun ? sunVisibilityFromCameraJS(camPos, sunDir) : 0;
  const sunScale = enableSun ? Math.max(0, sunIntensity / 36.0) : 0;
  const daylight = smoothstepJS(-0.20, 0.34, sunHeightHere) * sunVisible;
  const twilight = (1.0 - daylight) * smoothstepJS(-0.42, 0.06, sunHeightHere) * sunVisible;
  const spaceFade = smoothstepJS(120000.0, 900000.0, cameraHeight);
  const atmosphereSky = enableAtmosphere ? (1.0 - spaceFade) : 0.0;
  const localSkyOpen = estimateLocalSkyOpenness(camPos, forward, sunDir);
  const enclosure = 0.16 + localSkyOpen * 0.84;
  let luma = 0.004;
  luma += atmosphereSky * (0.022 + daylight * 0.62 + twilight * 0.16) * Math.max(0.35, atmosphereDensity) * enclosure;
  luma += daylight * sunScale * (0.18 + 0.72 * Math.max(0, sunHeightHere)) * enclosure;
  luma += twilight * sunScale * 0.08 * Math.max(0.35, enclosure);
  if (cameraHeight > 90000.0) {
    luma += daylight * sunScale * 0.08;
  }
  if (headlamp?.enabled) {
    const toLamp = {
      x: headlamp.pos.x - camPos.x,
      y: headlamp.pos.y - camPos.y,
      z: headlamp.pos.z - camPos.z,
    };
    const axial = dot3(toLamp, headlamp.dir);
    if (axial > 0.05) {
      const d2 = Math.max(0.25, dot3(toLamp, toLamp));
      luma += 0.18 / d2;
    }
  }
  if (sceneMode === 'lab-room') {
    const lampY = window.EngineSceneLabRoom.ROOM_HEIGHT - 0.18;
    const dy = Math.max(0.5, lampY - camPos.y);
    luma += 0.42 / (1.0 + dy * 0.035);
  }
  return Math.max(0.002, luma);
}

function setFreeCameraBasisFromAngles(yawDeg, pitchDeg, rollDeg = 0) {
  cameraTools.setFreeCameraBasisFromAngles(freeCameraState, yawDeg, pitchDeg, rollDeg);
}

function rotateFreeCamera(yawRad, pitchRad, rollRad) {
  cameraTools.rotateFreeCamera(freeCameraState, yawRad, pitchRad, rollRad);
}

function syncFreeCameraAngles() {
  return cameraTools.syncFreeCameraAngles(freeCameraState);
}

function render(timeMs) {
  if (sceneClosed) return;
  if (gpuBurstQA && !gpuBurstStopped && gpuBurstFencePending) return;
  updateCloudTransportStatus();
  updateAdaptiveAtmosphereStatus();
  updateIndirectTechniqueStatus();
  initialReliefPublication?.publish();
  updateCorePreparation?.();
  updateTransmissionPreparation?.();
  let gpuBurstSubmitted = false;
  if (gpuBurstQA && !gpuBurstStopped
    && rhi?.getCoreCompilationStatus?.()?.state === 'ready'
    && rhi?.getReflectionCompilationStatus?.()?.base === 'ready') {
    gpuBurstFencePending = true;
    // Run only one submitted frame at a time. The microtask waits until this
    // synchronous render has submitted, not merely until the preceding frame.
    Promise.resolve().then(() => rhi?.waitForGpu?.()).then(() => {
      gpuBurstFencePending = false;
      if (sceneClosed) return;
      if (!gpuBurstSubmitted) { scheduleSceneRenderTimer(); return; }
      gpuBurstFrames++;
      const status = document.getElementById('gpuBurstStatus');
      if (status) status.textContent = `GPU burst ${gpuBurstFrames}/${GPU_BURST_FRAME_LIMIT}; diagnostic, not browser FPS`;
      if (gpuBurstFrames >= GPU_BURST_FRAME_LIMIT) {
        gpuBurstStopped = true;
        if (status) status.textContent = 'GPU burst COMPLETE: 240 bounded GPU frames; not foreground/browser FPS';
        if (framePerf) {
          const report = document.createElement('pre'); report.id = 'gpuBurstReport';
          report.style.cssText = 'position:fixed;top:135px;left:230px;max-height:160px;max-width:700px;overflow:auto;background:#111d;color:#ddd;font:10px monospace;z-index:50';
          report.textContent = JSON.stringify({ scope: 'bounded submitted GPU frames, not foreground FPS', frames: gpuBurstFrames, snapshot: framePerf.snapshot(document) });
          document.body.append(report);
        }
        const run = document.getElementById('gpuBurstRun');
        if (run) run.disabled = false;
        scheduleSceneFrame();
      } else scheduleSceneFencedBurst();
    }).catch(error => {
      gpuBurstFencePending = false;
      if (sceneClosed) return;
      gpuBurstStopped = true;
      const status = document.getElementById('gpuBurstStatus');
      if (status) status.textContent = `GPU burst FAILED: ${error.message}`;
      if (!sceneClosed) console.error(error);
    });
  } else scheduleSceneFrame();
  const rafNow = framePerf ? performance.now() : 0;
  if (framePerf) framePerf.noteRaf(rafNow, document);
  if (!rhi) {
    return;
  }

  if (targetFps > 0) {
    const minInterval = 1000 / targetFps;
    if (lastPresentTimeMs > 0 && (timeMs - lastPresentTimeMs) < minInterval - 0.5) {
      if (framePerf) framePerf.noteThrottled(rafNow, document);
      return;
    }
  }

  const cpuT0 = framePerf ? performance.now() : 0;
  const cpuWorldPhases = framePerf ? {} : null;
  const g = gravityBody.g * gravityK;
  const player = playerSphere;

  const time = precisionQA ? 12.5 : timeMs * 0.001;
  const cpuRocketStart = framePerf && rocketWorld ? performance.now() : 0;
  rocketWorld?.advance(timeMs);
  if (cpuWorldPhases && rocketWorld) cpuWorldPhases.rocket = performance.now() - cpuRocketStart;
  let dt = 0;
  if (lastTimeMs) dt = (timeMs - lastTimeMs) * 0.001;
  lastTimeMs = timeMs;
  if (precisionQA && dt > 0 && precisionQAFrameTimes.length < 360) {
    precisionQAFrameTimes.push(dt * 1000);
    if (precisionQAFrameTimes.length === 360) {
      const sample = precisionQAFrameTimes.slice(60).sort((a, b) => a - b);
      const mean = sample.reduce((a, b) => a + b, 0) / sample.length;
      document.getElementById('precisionQaMetrics').textContent =
        `300 render-frame intervals: median ${sample[150].toFixed(2)} ms, p95 ${sample[285].toFixed(2)} ms, mean ${(1000 / mean).toFixed(1)} FPS (not GPU timestamps)`;
    }
  }
  if (dt > 0.05) dt = 0.05;
  const characterDt = precisionQA && precisionQAView !== 'lab-turn' ? 0 : dt;
  if (precisionQA) dt = 0;
  if (dt > 0 && !diagnosticClock) {
    timeScale = expApproach(timeScale, targetTimeScale, 3.0, dt);
    simulationDate = new Date(simulationDate.getTime() + dt * timeScale * 1000);
  }

  // ==== дрожание камеры (handheld) ====
  if (enableHandheld) {
    const playerSpeed2D = Math.hypot(player.vel.x, player.vel.z);
    const moveFactor = Math.min(1, playerSpeed2D / 80.0);

    const baseYawAmp   = 1.5;
    const basePitchAmp = 0.8;

    const moveYawAmp   = 1.5 * moveFactor;
    const movePitchAmp = 1.0 * moveFactor;

    const yawAmp   = baseYawAmp   + moveYawAmp;
    const pitchAmp = basePitchAmp + movePitchAmp;

    handheldYawOffset =
      yawAmp * (
        Math.sin(time * 0.8) * 0.7 +
        Math.sin(time * 1.7 + 1.3) * 0.3
      );

    handheldPitchOffset =
      pitchAmp * (
        Math.sin(time * 1.1 + 0.4) * 0.6 +
        Math.sin(time * 0.6 + 2.0) * 0.4
      );
  } else {
    const decay = Math.max(0, 1 - 5 * dt);
    handheldYawOffset   *= decay;
    handheldPitchOffset *= decay;
  }

  let yawView = camYaw + (enableHandheld && cameraMode === 'ball' ? handheldYawOffset : 0);
  let pitchView = camPitch + (enableHandheld && cameraMode === 'ball' ? handheldPitchOffset : 0);
  let rollView = 0;

  if (cameraMode === 'free' && dt > 0) {
    const freeBasis = { forward: freeCamForward, right: freeCamRight, up: freeCamUp };
    const freeInputs = [
      { pressed: keys['KeyW'], dir: freeBasis.forward },
      { pressed: keys['KeyS'], dir: { x: -freeBasis.forward.x, y: -freeBasis.forward.y, z: -freeBasis.forward.z } },
      { pressed: keys['KeyA'], dir: { x: -freeBasis.right.x, y: -freeBasis.right.y, z: -freeBasis.right.z } },
      { pressed: keys['KeyD'], dir: freeBasis.right },
    ];
    let anyFreeMove = false;
    const minFreeAccel = 0.65;
    const growthPerSecond = 1.85;
    for (const input of freeInputs) {
      if (!input.pressed || rocketWorld?.isFollowing()) continue;
      anyFreeMove = true;
      const axisSpeed = dot3(freeCamVel, input.dir);
      const axisAccel = Math.max(minFreeAccel, Math.abs(axisSpeed) * growthPerSecond);
      freeCamVel.x += input.dir.x * axisAccel * dt;
      freeCamVel.y += input.dir.y * axisAccel * dt;
      freeCamVel.z += input.dir.z * axisAccel * dt;
    }
    if (!anyFreeMove) {
      const freeDamp = Math.exp(-2.8 * dt);
      freeCamVel.x *= freeDamp;
      freeCamVel.y *= freeDamp;
      freeCamVel.z *= freeDamp;
    } else {
      const crossAxisDamp = Math.exp(-0.08 * dt);
      freeCamVel.x *= crossAxisDamp;
      freeCamVel.y *= crossAxisDamp;
      freeCamVel.z *= crossAxisDamp;
    }
    freeCamPos.x += freeCamVel.x * dt;
    freeCamPos.y += freeCamVel.y * dt;
    freeCamPos.z += freeCamVel.z * dt;

    let freePitchInput = 0;
    if (keys['ArrowUp']) freePitchInput -= 1;
    if (keys['ArrowDown']) freePitchInput += 1;
    const freeRollModifier = !!(keys['ShiftLeft'] || keys['ShiftRight']);
    let freeYawInput = 0;
    let freeRollInput = 0;
    if (freeRollModifier) {
      if (keys['ArrowLeft']) freeRollInput -= 1;
      if (keys['ArrowRight']) freeRollInput += 1;
    } else {
      if (keys['ArrowLeft']) freeYawInput -= 1;
      if (keys['ArrowRight']) freeYawInput += 1;
    }
    const freeRotAccel = 320.0;
    const freeRotDamp = 5.0;
    yawVel += freeYawInput * freeRotAccel * dt;
    pitchVel += freePitchInput * freeRotAccel * dt;
    rollVel += freeRollInput * freeRotAccel * dt;
    if (freeYawInput === 0) yawVel *= Math.max(0, 1 - freeRotDamp * dt);
    if (freePitchInput === 0) pitchVel *= Math.max(0, 1 - freeRotDamp * dt);
    if (freeRollInput === 0) rollVel *= Math.max(0, 1 - freeRotDamp * dt);
    yawVel = Math.max(-180, Math.min(180, yawVel));
    pitchVel = Math.max(-130, Math.min(130, pitchVel));
    rollVel = Math.max(-180, Math.min(180, rollVel));
    rotateFreeCamera(yawVel * dt * Math.PI / 180, pitchVel * dt * Math.PI / 180, rollVel * dt * Math.PI / 180);
    if (Math.abs(yawVel) < 0.001) yawVel = 0;
    if (Math.abs(pitchVel) < 0.001) pitchVel = 0;
    if (Math.abs(rollVel) < 0.001) rollVel = 0;
    const freeAngles = syncFreeCameraAngles();
    yawView = freeAngles.yaw;
    pitchView = freeAngles.pitch;
    rollView = freeAngles.roll;
  }

  const moveInput = playerCtrl.collectMoveInput({
    keys,
    cameraMode,
    camYaw,
    playerPos: player.pos,
  });
  const {
    playerUp,
    moveForward,
    dirX,
    dirY,
    dirZ,
    dirLen,
    hasMoveInput: playerHasMoveInput,
    isSprinting: playerIsSprinting,
  } = moveInput;
  const damping = 8.0;
  if (orbitalRing) orbitalRing.rotation = 0;
  const physicsArgs = {
    dt,
    g,
    time,
    player,
    playerUp,
    playerCtrl,
    dirX,
    dirY,
    dirZ,
    dirLen,
    playerHasMoveInput,
    playerIsSprinting,
    bodyCenter: gravityBody.center,
    bodyRadius: gravityBody.radius,
    floorBounceGlobal,
    objBounceGlobal,
    damping,
    getBodyUp,
    dot3,
    resolveSphereBoxCollisions,
    sceneObjects,
    playerIndex: PLAYER_INDEX,
    spheres,
    queueCollisionAudio,
    orbitalRing,
    flatGravity: !!gravityBody.flatGravity,
    terrainPatch,
    terrainExteriorPlanetGround: ACTIVE_SCENE === 'forest',
  };
  const cpuTerrainStart = framePerf ? performance.now() : 0;
  if(ACTIVE_SCENE === 'forest'){
    // Authored trees/ground are immutable for this scene lifetime. Avoid hashing
    // thousands of unchanged box matrices and instantiate only nearby statics.
    physicsArgs.sceneRevision=1;
    terrainPhysicsInterest=window.EnginePhysicsInterest.select({focus:player.pos,bodyCenter:gravityBody.center,
      spheres,sceneObjects,playerIndex:PLAYER_INDEX,enterRadius:24,exitRadius:30,previous:terrainPhysicsInterest});
    physicsArgs.physicsInterest=terrainPhysicsInterest;
  }
  if (ACTIVE_SCENE === 'earth' && terrainPatch) {
    terrainPhysicsInterest = window.EnginePhysicsInterest.select({
      focus: player.pos, bodyCenter: gravityBody.center,
      spheres, sceneObjects, playerIndex: PLAYER_INDEX,
      enterRadius: 160, exitRadius: 192, previous: terrainPhysicsInterest,
    });
    physicsArgs.physicsInterest = terrainPhysicsInterest;
  }
  if (terrainStream) {
    const requiredPoints = window.EngineBrowserTerrainStream.requiredPoints(physicsArgs);
    if (planetReliefStream) {
      const geo = window.EngineWorld.worldToGeodetic(player.pos, gravityBody);
      planetReliefStream.request({ lat: geo.lat, lon: geo.lon });
      if (terrainActivation.colliderOwnership === 'jolt-geographic-terrain-mesh'
        && planetReliefStream.publish({ physicsArgs, requiredPoints, renderOrigin: viewCamPos,
          adapter: physicsEngine.jolt.body,
          prepareActivation: (candidate, previous) => window.EngineGlobalRelief.prepareMigration({
            body: gravityBody, previous: previous.payload.relief, next: candidate.payload.relief,
            physicsArgs: { ...physicsArgs, terrainPatch: candidate.patch },
            prepareWorld: nextArgs => {
              const points = window.EngineBrowserTerrainStream.requiredPoints(nextArgs);
              if (points.some(point => !candidate.patch.queryWorld(point))) throw Error('Migrated actors outside relief mesh');
              return physicsEngine.prepareWorldGeneration(nextArgs);
            },
          }),
          prepareGpu: (packet, options) => rhi.prepareGlobalRelief(packet, options),
          validatePatch: (patch, origin) => window.EngineTerrainGpuPacket.packCollection([patch], origin),
          onPublish(snapshot) {
            globalReliefPayload = snapshot.payload; terrainStream = snapshot.stream;
            terrainPatch = snapshot.patch; physicsArgs.terrainPatch = snapshot.patch;
          } })) {
        forceResetAccumulation = true; terrainHudNextTime = 0;
        motionHistory?.resetAll();
        const status = document.getElementById('globalReliefStatus');
        if (status) status.textContent = `Planet relief GPU active / ${globalReliefPayload.source} / shared collision source${globalReliefPayload.sourceNotice ? ' / ' + globalReliefPayload.sourceNotice : ''}`;
      }
    }
    terrainStream.request({ focus: player.pos, requiredPoints, occupants: physicsArgs });
    if (terrainActivation.colliderOwnership === 'jolt-geographic-terrain-mesh') {
      const replaced = terrainStream.publish({
        physicsArgs, requiredPoints, renderOrigin: viewCamPos,
        adapter: physicsEngine.jolt.body,
        onPublish(patch) { terrainPatch = patch; physicsArgs.terrainPatch = patch; },
      });
      if (replaced) {
        terrainActivation.halfExtent = terrainPatch.grid?.halfExtent ?? terrainPatch.patches?.[0]?.grid.halfExtent;
        forceResetAccumulation = true;
        terrainHudNextTime = 0;
      }
    }
    if (timeMs >= terrainHudNextTime) {
      updateTerrainDebugHud();
      terrainHudNextTime = timeMs + 250;
    }
  }
  if (cpuWorldPhases && (terrainStream || terrainPatch || ACTIVE_SCENE === 'forest')) cpuWorldPhases.terrain = performance.now() - cpuTerrainStart;
  const cpuPhysicsStart = framePerf ? performance.now() : 0;
  const terrainMotion = ACTIVE_SCENE === 'earth' && terrainPatch
    ? spheres.map(sphere => ({ ...sphere.pos })) : null;
  const physicsResult = physicsEngine.stepPlayer(physicsArgs);
  if (terrainMotion) {
    if (terrainStream) terrainStream.constrainMotion(spheres, terrainMotion, terrainPatch, terrainPhysicsInterest);
    else {
      const blocked = window.EngineBrowserTerrainStream.constrainMotion(window, spheres, terrainMotion, terrainPatch, terrainPhysicsInterest);
      terrainActivation.boundaryWaits = (terrainActivation.boundaryWaits || 0) + blocked;
    }
  }
  if (cpuWorldPhases) cpuWorldPhases.physics = performance.now() - cpuPhysicsStart;
  if (terrainPatch && terrainActivation.colliderOwnership !== 'jolt-geographic-terrain-mesh') {
    if (physicsResult.terrainCollisionOwner !== 'jolt') {
      throw new Error('DEM collider ownership missing after physics step');
    }
    terrainActivation.colliderOwnership = 'jolt-geographic-terrain-mesh';
    updateTerrainDebugHud();
  }
  if (physicsResult.contacts.some((c) => c.playerHit)) {
    lastPlayerCollisionTime = time;
  }

  // Integrate the angle before both boom placement and view-basis construction.
  const rotAccel = 480.0;
  const rotDamp  = 6.0;
  const maxRotSpeed = 140.0;

  let yawInput = 0;
  if (cameraMode === 'ball' && keys['ArrowLeft'])  yawInput += 1;
  if (cameraMode === 'ball' && keys['ArrowRight']) yawInput -= 1;

  let pitchInput = 0;
  if (cameraMode === 'ball' && keys['ArrowUp'])    pitchInput += 1;
  if (cameraMode === 'ball' && keys['ArrowDown'])  pitchInput -= 1;

  if (dt > 0) {
    yawVel   += yawInput   * rotAccel * dt;
    pitchVel += pitchInput * rotAccel * dt;

    if (yawInput === 0)   yawVel   *= Math.max(0, 1 - rotDamp * dt);
    if (pitchInput === 0) pitchVel *= Math.max(0, 1 - rotDamp * dt);

    const yawSpeedMag = Math.abs(yawVel);
    if (yawSpeedMag > maxRotSpeed) yawVel *= maxRotSpeed / yawSpeedMag;
    const pitchSpeedMag = Math.abs(pitchVel);
    if (pitchSpeedMag > maxRotSpeed) pitchVel *= maxRotSpeed / pitchSpeedMag;

    const eps = 0.001;
    if (Math.abs(yawVel) < eps) yawVel = 0;
    if (Math.abs(pitchVel) < eps) pitchVel = 0;

    if (cameraMode === 'ball') {
      camYaw += yawVel * dt;
      camPitch += pitchVel * dt;
    }
  }
  if (camPitch > 89) camPitch = 89;
  if (camPitch < -89) camPitch = -89;
  if (cameraMode === 'ball') {
    yawView = camYaw + (enableHandheld ? handheldYawOffset : 0);
    pitchView = camPitch + (enableHandheld ? handheldPitchOffset : 0);
    rollView = 0;
  }

  // ==== камера ====
  let renderBasis = cameraMode === 'free'
    ? { forward: freeCamForward, right: freeCamRight, up: freeCamUp }
    : getBallCameraBasis(player.pos, yawView, pitchView, rollView);
  if (cameraMode === 'free') {
    viewCamPos.x = freeCamPos.x;
    viewCamPos.y = freeCamPos.y;
    viewCamPos.z = freeCamPos.z;
  } else if (!thirdPerson) {
    viewCamPos.x = player.pos.x;
    viewCamPos.y = player.pos.y;
    viewCamPos.z = player.pos.z;
  } else {
    const thirdPersonRig = playerCtrl.getThirdPersonRig(player.pos, playerUp);
    const desiredCamPos = {
      x: player.pos.x - renderBasis.forward.x * thirdPersonRig.distBack + playerUp.x * thirdPersonRig.heightOffset,
      y: player.pos.y - renderBasis.forward.y * thirdPersonRig.distBack + playerUp.y * thirdPersonRig.heightOffset,
      z: player.pos.z - renderBasis.forward.z * thirdPersonRig.distBack + playerUp.z * thirdPersonRig.heightOffset,
    };
    let safeCamPos = resolveFollowCameraPosition(
      thirdPersonRig.cameraAnchor,
      desiredCamPos,
      PLAYER_INDEX,
      thirdPersonRig.minCamDist * 0.55,
      followCameraQA ? sample => { followCameraQASample = sample; } : null,
    );
    if (orbitalRing?.collisionMode === 'interior') {
      safeCamPos = window.EngineRing.constrainInteriorCamera(
        orbitalRing, thirdPersonRig.cameraAnchor, safeCamPos);
    }
    viewCamPos.x = safeCamPos.x;
    viewCamPos.y = safeCamPos.y;
    viewCamPos.z = safeCamPos.z;
  }
  const rocketFollowView = cameraMode === 'free' ? rocketWorld?.followView(renderBasis) : null;
  if (rocketFollowView) {
    Object.assign(viewCamPos, rocketFollowView.position);
    Object.assign(freeCamPos, rocketFollowView.position);
  }
  const headlamp = playerCtrl.getHeadlampState(player.pos, playerUp, renderBasis, playerLightEnabled);
  const cpuCameraReliefStart = framePerf ? performance.now() : 0;
  const viewSurface = planetCameraRelief?.viewSurface() ?? globalReliefPayload;
  if (viewSurface !== planetViewSurface) {
    planetViewSurface = viewSurface;
    planetViewRayQuery = viewSurface && gravityBody.geodeticModel !== 'wgs84'
      ? window.EngineGlobalRelief.createViewRayQuery({ radius: gravityBody.radius, ...viewSurface }) : undefined;
  }
  const planetViewInterest = planetCameraRelief || planetImagery
    ? planetViewInterestSampler.sample({ position: viewCamPos, forward: renderBasis.forward,
      body: gravityBody, surfaceRayQuery: planetViewRayQuery, timeMs }) : null;
  // Production rays use half-NDC; a pixel spans tan(fov/2)/height, not twice that.
  const planetViewMetresPerPixel = planetViewInterest
    ? Math.max(planetViewInterest.distance, .01) * Math.tan(fov * Math.PI / 360) / Math.max(1, renderHeight) : null;
  if (planetCameraRelief) {
    planetCameraRelief.request({ primary: globalReliefPayload,
      lat: planetViewInterest.lat, lon: planetViewInterest.lon, distance: planetViewInterest.distance,
      metresPerPixel: planetViewMetresPerPixel });
    if (planetCameraRelief.publish((packet, options) => rhi.prepareGlobalRelief(packet, options))) {
      forceResetAccumulation = true;
    }
  }

  if (cpuWorldPhases && (planetCameraRelief || planetImagery)) cpuWorldPhases['camera-relief'] = performance.now() - cpuCameraReliefStart;
  const framePacket = window.EngineFramePacket.createFramePacket();
  window.EngineFramePacket.applyAudioFromPhysics(framePacket, physicsResult);
  for (const event of collisionAudioEvents.splice(0)) {
    framePacket.audio.collisionEvents.push(event);
  }
  framePacket.audio.listener = {
    position: viewCamPos,
    forward: renderBasis.forward,
    up: renderBasis.up,
  };
  const acousticPlayerVelocity = tangentComponent(player.vel, playerUp);
  framePacket.audio.state = {
    listener: framePacket.audio.listener,
    dt,
    pressurePa: window.EngineBodies.getAcousticPressureAt(gravityBody, viewCamPos),
    grounded: cameraMode === 'ball' && physicsResult.playerGrounded === true,
    speedMps: cameraMode === 'ball'
      ? Math.hypot(acousticPlayerVelocity.x, acousticPlayerVelocity.y, acousticPlayerVelocity.z) : 0,
    footPosition: playerCtrl.getFeetPosition(player.pos, playerUp),
    inSuit: cameraMode === 'ball',
  };
  window.EngineFramePacket.flushAudio(framePacket, audioLayer);

  // ==== автофокус из viewCamPos ====
  const fwd = normalize3(renderBasis.forward);

  const maxCount = Math.min(spheres.length, MAX_SPHERES);
  const { showCharacterLayer, hidePlayerSphere } = playerCtrl.getVisibilityFlags({
    cameraMode: precisionQA ? 'ball' : cameraMode,
    thirdPerson,
    enableStereo,
  });
  const characterLayer = playerCtrl.characterLayer;
  if (characterAnimUI) characterAnimUI.syncVisibility?.();

  if (autoFocus) {
    const ro = { x: viewCamPos.x, y: viewCamPos.y, z: viewCamPos.z };
    let tMin = Infinity;
    for (let i = 0; i < maxCount; i++) {
      if (hidePlayerSphere && i === PLAYER_INDEX) continue;

      const s = spheres[i];
      const tS = intersectSphereJS(ro, fwd, s.pos, s.radius);
      if (tS > 0 && tS < tMin) tMin = tS;
    }
    for (const obj of sceneObjects) {
      if (obj.type !== 'box') continue;
      const tB = intersectBoxJS(ro, fwd, obj);
      if (tB > 0 && tB < tMin) tMin = tB;
    }

    const tP = intersectSphereJS(ro, fwd, gravityBody.center, gravityBody.radius);
    if (tP > 0 && tP < tMin) tMin = tP;

    let focusDistAuto = isFinite(tMin) ? tMin : 10.0;
    if (focusDistAuto < 0.5) focusDistAuto = 0.5;

    if (!focusInitialized) {
      currentFocusDist = focusDistAuto;
      focusInitialized = true;
    } else if (dt > 0) {
      const tau = 0.25;
      const alpha = 1 - Math.exp(-dt / tau);
      currentFocusDist += (focusDistAuto - currentFocusDist) * alpha;
    }
  } else {
    currentFocusDist = Math.max(0.5, manualFocusDist);
    focusInitialized = true;
  }

  if (dt > 0) {
    const fovInput = (fovPlusHold ? 1 : 0) - (fovMinusHold ? 1 : 0);
    const fovAccel = 220.0;
    const fovDamp = 7.0;
    const maxFovSpeed = 140.0;
    fovVel += fovInput * fovAccel * dt;
    if (fovInput === 0) fovVel *= Math.max(0, 1 - fovDamp * dt);
    if (Math.abs(fovVel) > maxFovSpeed) fovVel *= maxFovSpeed / Math.abs(fovVel);
    if (Math.abs(fovVel) < 0.001) fovVel = 0;
    fov += fovVel * dt;
    fov = Math.max(25, Math.min(150, fov));
    fovSlider.value = String(fov);
  }

  const tangentPlayerVel = tangentComponent(player.vel, playerUp);
  const ballSpeedForFov = Math.hypot(tangentPlayerVel.x, tangentPlayerVel.y, tangentPlayerVel.z);
  const targetSpeedFovOffset = cameraMode === 'ball'
    ? smoothstepJS(0.5, 30.0, ballSpeedForFov) * 12.0
    : 0.0;
  if (dt > 0) {
    speedFovOffset = expApproach(speedFovOffset, targetSpeedFovOffset, 2.8, dt);
  } else {
    speedFovOffset = targetSpeedFovOffset;
  }
  const effectiveFov = Math.max(25, Math.min(125, fov + speedFovOffset));

  const skyRotation = skyRotationFromDate(simulationDate);
  const sunElevationRad = sunElevation * Math.PI / 180;
  const sunAzimuthRad = sunAzimuth * Math.PI / 180 - skyRotation;
  const sunDir = {
    x: Math.cos(sunElevationRad) * Math.sin(sunAzimuthRad),
    y: Math.sin(sunElevationRad),
    z: Math.cos(sunElevationRad) * Math.cos(sunAzimuthRad),
  };

  const renderOrigin = { x: viewCamPos.x, y: viewCamPos.y, z: viewCamPos.z };
  if (opticalGameQA && !opticalGame) {
    opticalGame = window.EngineOpticalGame.create();
    window.__airOpticalGameQA = { scope, getStatus: () => opticalGame.getStatus() };
  }
  const opticalActive = opticalGame?.beforeUpdate({ rhi, character: characterLayer, sceneMode,
    visible: showCharacterLayer, width: renderWidth, height: renderHeight,
    stereo: enableStereo, compare: graphicsCompare.state.enabled, frameGeneration: webgpuFrameGen,
    solverMode: renderSolverMode, dofMode, aperture, reflections: enableReflections,
    glossy: enableReflections && reflectionBlurMethod >= .5,
    forced: forcePrimaryTransmission || forceWorldGeometry || forceGlossyPass || forceIndirectPass,
    clouds: cloudLayer.enabled === true, water: waterBodies.length > 0, rigid: !!rocketWorld }) ?? false;
  if (opticalActive !== opticalWasActive) { forceResetAccumulation = true; opticalWasActive = opticalActive; }
  const cpuBeforeCharacter = framePerf ? performance.now() : 0;
  if (showCharacterLayer && characterLayer) {
    const qaTurn = precisionQA && precisionQAView === 'lab-turn';
    const turnIntent = qaTurn ? {
      hasMoveInput: true,
      dirX: startFrame.north.x * precisionQATurnTarget,
      dirY: startFrame.north.y * precisionQATurnTarget,
      dirZ: startFrame.north.z * precisionQATurnTarget, dirLen: 1,
    } : {};
    playerCtrl.updateFacing({
      playerVel: player.vel, playerUp, hasMoveInput: playerHasMoveInput,
      dirX, dirY, dirZ, dirLen, moveForward, ...turnIntent,
    });
    characterLayer.update(characterDt, playerCtrl.buildCharacterUpdateState({
      dt: characterDt, playerPos: player.pos, playerVel: player.vel, playerUp, renderOrigin,
      hasMoveInput: playerHasMoveInput, isSprinting: playerIsSprinting, gravityBody,
      // The turn fixture freezes contact solving; supply its known floor support
      // so it tests an idle turn, not the falling clip caused by an unsolved frame.
      playerGrounded: qaTurn ? true : physicsResult.playerGrounded, hitboxRadius: player.radius,
    }));
    if (qaTurn) {
      precisionQATurnAge += characterDt;
      const facing = characterLayer.getFacingDirection();
      const intentDot = Math.max(-1, Math.min(1,
        (facing.x * startFrame.north.x + facing.y * startFrame.north.y
          + facing.z * startFrame.north.z) * precisionQATurnTarget));
      document.getElementById('precisionQaTurn').textContent =
        `Turn target ${precisionQATurnTarget}: model error ${(Math.acos(intentDot) * 180 / Math.PI).toFixed(2)} deg, elapsed ${precisionQATurnAge.toFixed(3)} s`;
    }
    const mount = characterLayer.getHeadlampPosition?.();
    if (mount) headlamp.pos = {
      x: mount.x + renderOrigin.x,
      y: mount.y + renderOrigin.y,
      z: mount.z + renderOrigin.z,
    };
  }
  const cpuAfterSim = framePerf ? performance.now() : 0;

  const measuredExposure = autoISO && gpuExposureEnabled ? rhi?.getSceneLuminance?.() : null;
  const exposureAge = measuredExposure
    ? performance.now() - (measuredExposure.sampledAt ?? measuredExposure.measuredAt) : Infinity;
  const freshExposure = measuredExposure && exposureAge >= 0 && exposureAge < 3000;
  exposureDecisionFrameTime = timeMs;
  exposureDecisionSource = !autoISO ? 'manual' : freshExposure ? 'gpu-meter' : 'fallback';
  exposureDecisionMeter = measuredExposure;
  exposureDecisionLuma = null;
  exposureDecisionTarget = null;
  if (!autoISO) {
    virtualFocalMm = cameraFocalMmFromFov(effectiveFov);
    const aperture01 = parseFloat(apertureSlider.value) / 100;
    const manualFStop = 22.0 - aperture01 * (22.0 - 1.0);
    virtualFStop = expApproach(virtualFStop, manualFStop, 8.0, dt);
    virtualApertureMm = virtualFocalMm / Math.max(0.7, virtualFStop);
    const apertureArea = Math.pow(5.6 / Math.max(0.7, virtualFStop), 2.0);
    // Manual aperture must not also drive ISO and square its exposure gain.
    virtualISO = expApproach(virtualISO, 100.0, 5.0, dt);
    currentExposure = Math.max(0.02, Math.min(96.0, apertureArea * (virtualISO / 100.0)));
  } else {
    const baseFStop = 5.6;
    const sceneLuma = freshExposure ? measuredExposure.luminance
      : estimateCameraSceneLuminance(viewCamPos, fwd, sunDir, headlamp);
    exposureDecisionLuma = sceneLuma;
    const lumaSpeed = sceneLuma > exposureSceneLuma ? 1.4 : 0.65;
    exposureSceneLuma = expApproach(exposureSceneLuma, sceneLuma, lumaSpeed, dt);
    const targetExposure = Math.max(0.02, Math.min(160.0, 0.24 / exposureSceneLuma));
    exposureDecisionTarget = targetExposure;
    const targetFStop = Math.max(1.0, Math.min(22.0, baseFStop / Math.sqrt(targetExposure)));
    const irisSpeed = targetFStop > virtualFStop ? 1.1 : 0.75;
    virtualFStop = expApproach(virtualFStop, targetFStop, irisSpeed, dt);
    virtualFocalMm = cameraFocalMmFromFov(effectiveFov);
    virtualApertureMm = virtualFocalMm / Math.max(0.7, virtualFStop);
    const apertureArea = Math.pow(baseFStop / Math.max(0.7, virtualFStop), 2.0);
    const targetISO = Math.max(25, Math.min(51200, 100 * targetExposure / Math.max(0.02, apertureArea)));
    virtualISO = expApproach(virtualISO, targetISO, targetISO > virtualISO ? 0.8 : 1.4, dt);
    currentExposure = Math.max(0.02, Math.min(160.0, apertureArea * (virtualISO / 100.0)));
  }

  renderCameraHud(cameraHud, {
    virtualFStop,
    virtualApertureMm,
    virtualISO,
    virtualFocalMm,
    meteredLuminance: freshExposure ? measuredExposure.luminance : null,
    viewCamPos,
    bodyCenter: gravityBody.center,
    bodyRadius: gravityBody.radius,
    playerVelocity: player.vel,
    freeVelocity: freeCamVel,
    formatDistance,
  });
  renderClockHud(clockHud, simulationDate, timeScale);

  // Background windows do not need full-rate rendering. Keep simulation/audio
  // live above, and leave all presented-pose/camera history untouched below.
  if (!window.EngineFrameDemand.shouldPresent({now: timeMs, lastPresented: lastPresentTimeMs,
    visible: document.visibilityState !== 'hidden', focused: document.hasFocus(),
    immersive: enableStereo, qa: precisionQA})) {
    framePerf?.noteBackgroundSkip(performance.now(), document);
    return;
  }

  if (opticalActive && !opticalGame.canPresent()) {
    const now = performance.now(); framePerf?.noteUploadBusy(now, document, now - cpuT0); return;
  }
  if (!opticalActive && showCharacterLayer && characterLayer && !enableStereo && !graphicsCompare.state.enabled && !webgpuFrameGen
    && rhi.canStageCharacterFrame?.() === false) {
    const now = performance.now();
    framePerf?.noteUploadBusy(now, document, now - cpuT0);
    return;
  }

  // ==== подготовка данных для шейдера ====
  if (opticalActive) opticalGame.snapshotAfterUpdate();
  const playerLightIntensity = headlamp.enabled ? headlamp.intensity : 0.0;
  const playerLensIntensity = playerLightIntensity > 0.001 && (thirdPerson || cameraMode === 'free')
    ? playerLightIntensity * sourceVisibilityFromSceneJS(viewCamPos, headlamp.pos, window.EnginePlayer.HEADLAMP_RADIUS, PLAYER_INDEX)
    : 0.0;
  const localBodyCenter = {
    x: gravityBody.center.x - renderOrigin.x,
    y: gravityBody.center.y - renderOrigin.y,
    z: gravityBody.center.z - renderOrigin.z,
  };
  const cameraHeight = sceneMode === 'lab-room'
    ? Math.max(0, viewCamPos.y)
    : Math.hypot(
      viewCamPos.x - gravityBody.center.x,
      viewCamPos.y - gravityBody.center.y,
      viewCamPos.z - gravityBody.center.z,
    ) - gravityBody.radius;
  if (terrainProviderLayer.enabled) {
    googleTerrainProvider.probe(viewCamPos, timeMs, gravityBody);
    if (terrainProviderStatus) terrainProviderStatus.textContent = terrainProviderLayer.status;
  }
  if (planetImagery) {
    const cpuImageryStart = framePerf ? performance.now() : 0;
    const detailView = planetImageryViewSampler.sample(viewCamPos, renderBasis, gravityBody,
      { fovDegrees: fov, aspect: canvas.width / Math.max(1, canvas.height),
        surfaceRayQuery: planetViewRayQuery, timeMs });
    const imageryInterest = detailView?.interest ?? planetViewInterest;
    const footprintBounds = detailView?.bounds ?? null;
    planetImagery.update({ latitude: imageryInterest.lat, longitude: imageryInterest.lon,
      height: imageryInterest.distance, footprintBounds, allowDetail: footprintBounds !== null,
      metresPerPixel: Math.max(imageryInterest.distance, .01) * Math.tan(fov * Math.PI / 360) / Math.max(1, renderHeight) });
    if (cpuWorldPhases) cpuWorldPhases.imagery = performance.now() - cpuImageryStart;
  }
  updateTerrainRetryButton();
  const terrainSample = terrainProviderLayer.lastSample;
  if (terrainProviderPreview && terrainSample?.objectUrl) {
    if (terrainProviderPreview.src !== terrainSample.objectUrl) {
      terrainProviderPreview.src = terrainSample.objectUrl;
    }
    terrainProviderPreview.classList.remove('hidden');
  }
  const localPlayerLightPos = {
    x: headlamp.pos.x - renderOrigin.x,
    y: headlamp.pos.y - renderOrigin.y,
    z: headlamp.pos.z - renderOrigin.z,
  };
  const localPlayerLightDir = {
    x: headlamp.dir.x,
    y: headlamp.dir.y,
    z: headlamp.dir.z,
  };

  const localPropMaxDist = sceneMode === 'lab-room'
    ? window.EngineSceneLabRoom.RENDER_DIST
    : window.EngineRing.LOCAL_PROP_RENDER_DIST;
  const lineLightP0 = new Float32Array(MAX_LINE_LIGHTS * 3);
  const lineLightP1 = new Float32Array(MAX_LINE_LIGHTS * 3);
  const lineLightMeta = new Float32Array(MAX_LINE_LIGHTS * 2);
  const lineLightColors = new Float32Array(MAX_LINE_LIGHTS * 3);
  const opticalMembership = opticalActive ? { lines: [], spheres: [], boxes: [], hitbox: false } : null;
  let lineLightOutIndex = 0;
  const rocketRenderFrame = rocketWorld?.captureFrame() ?? null;
  for (const light of rocketRenderFrame?.lightsForOrigin(renderOrigin) ?? []) {
    if (lineLightOutIndex >= MAX_LINE_LIGHTS) throw Error('Rocket exhaust exceeds scene light capacity');
    lineLightP0.set(light.p0, lineLightOutIndex * 3);
    lineLightP1.set(light.p1, lineLightOutIndex * 3);
    lineLightMeta.set([light.radius, light.emission], lineLightOutIndex * 2);
    lineLightColors.set(light.color, lineLightOutIndex * 3);
    lineLightOutIndex++;
  }
  for (const [objectIndex, obj] of sceneObjects.entries()) {
    if (obj.type !== 'lineLight' || lineLightOutIndex >= MAX_LINE_LIGHTS) continue;
    const objDist = Math.hypot(
      0.5 * (obj.p0.x + obj.p1.x) - renderOrigin.x,
      0.5 * (obj.p0.y + obj.p1.y) - renderOrigin.y,
      0.5 * (obj.p0.z + obj.p1.z) - renderOrigin.z
    );
    if (objDist > localPropMaxDist) continue;
    opticalMembership?.lines.push(objectIndex);
    lineLightP0[lineLightOutIndex * 3 + 0] = obj.p0.x - renderOrigin.x;
    lineLightP0[lineLightOutIndex * 3 + 1] = obj.p0.y - renderOrigin.y;
    lineLightP0[lineLightOutIndex * 3 + 2] = obj.p0.z - renderOrigin.z;
    lineLightP1[lineLightOutIndex * 3 + 0] = obj.p1.x - renderOrigin.x;
    lineLightP1[lineLightOutIndex * 3 + 1] = obj.p1.y - renderOrigin.y;
    lineLightP1[lineLightOutIndex * 3 + 2] = obj.p1.z - renderOrigin.z;
    lineLightMeta[lineLightOutIndex * 2 + 0] = obj.radius;
    lineLightMeta[lineLightOutIndex * 2 + 1] = obj.emission;
    lineLightColors[lineLightOutIndex * 3 + 0] = obj.color.r;
    lineLightColors[lineLightOutIndex * 3 + 1] = obj.color.g;
    lineLightColors[lineLightOutIndex * 3 + 2] = obj.color.b;
    lineLightOutIndex++;
  }

  let characterInRayScene = opticalActive;
  let characterDraw = null;
  let characterShadow = null;
  let characterShadowCapsules = null;
  let characterTris = null;
  let characterShadowBvh = null;
  let characterShadowGpu = null;
  let cpuShadowBvhMs;
  let cpuShadowGpuInputMs;
  let cpuRayMeshMs = 0;
  if (showCharacterLayer && characterLayer) {
    const cpuBeforeShadowBvh = framePerf ? performance.now() : 0;
    // Use the same packed light count as the shader, including range/cap limits.
    const shadowNeeded = !window.EngineReflectionDemand?.needsCharacterShadow
      || window.EngineReflectionDemand.needsCharacterShadow({
        enableShadows: enableShadows ? 1 : 0,
        renderSolverMode: rhi?.backend === 'webgpu' && renderSolverMode > 0 ? 1 : 0,
        lineLightCount: lineLightOutIndex,
      });
    if (shadowNeeded || opticalActive) {
      if (rhi?.characterGpuRefit) {
        characterShadowGpu = characterLayer.getShadowGpuInput();
        if (framePerf) cpuShadowGpuInputMs = performance.now() - cpuBeforeShadowBvh;
      } else {
        characterShadowBvh = characterLayer.buildShadowBvh();
        if (framePerf) cpuShadowBvhMs = performance.now() - cpuBeforeShadowBvh;
      }
    } else if (framePerf) {
      cpuShadowBvhMs = 0;
      cpuShadowGpuInputMs = 0;
    }
    characterShadow = characterLayer.getShadowSphere?.() || null;
    characterShadowCapsules = characterLayer.getShadowCapsules?.() || null;
  }
  // Raster owns the ordinary actor; full BVH above still owns its real shadows.
  // Build the legacy ray subset only when a ray-visible actor actually consumes it.
  if (showCharacterLayer && characterLayer && characterInRayScene && !opticalActive) {
    const shadowProfile = characterLayer.getPhysicsProfile?.() || null;
    const charHeightM = Math.max(
      shadowProfile?.height ?? 0,
      player.radius * 2.0,
      0.5,
    );
    const charDx = player.pos.x - renderOrigin.x;
    const charDy = player.pos.y - renderOrigin.y;
    const charDz = player.pos.z - renderOrigin.z;
    const charDistM = Math.hypot(charDx, charDy, charDz);
    const shadowScreenPx = window.EngineCharacterRayLod?.estimateScreenPixels
      ? window.EngineCharacterRayLod.estimateScreenPixels({
          heightM: charHeightM,
          distM: charDistM,
          fovDeg: effectiveFov,
          renderHeight,
        })
      : 280;
    const facingForward = playerCtrl.facingForward || moveForward || renderBasis.forward;
    let shadowForward = normalize3({
      x: facingForward.x,
      y: facingForward.y,
      z: facingForward.z,
    });
    const upDot = dot3(shadowForward, playerUp);
    shadowForward = normalize3({
      x: shadowForward.x - playerUp.x * upDot,
      y: shadowForward.y - playerUp.y * upDot,
      z: shadowForward.z - playerUp.z * upDot,
    });
    if (!Number.isFinite(shadowForward.x) || !Number.isFinite(shadowForward.y) || !Number.isFinite(shadowForward.z)) {
      shadowForward = normalize3({
        x: renderBasis.forward.x,
        y: renderBasis.forward.y,
        z: renderBasis.forward.z,
      });
    }
    let shadowRight = normalize3(cross3(playerUp, shadowForward));
    if (!Number.isFinite(shadowRight.x) || !Number.isFinite(shadowRight.y) || !Number.isFinite(shadowRight.z)) {
      shadowRight = normalize3({
        x: renderBasis.right.x,
        y: renderBasis.right.y,
        z: renderBasis.right.z,
      });
    }
    shadowForward = normalize3(cross3(shadowRight, playerUp));
    const rayShadowScreenPx = Math.min(Math.max(160, shadowScreenPx), 240);
    const rayShadowMinTris = shadowScreenPx >= 190 ? 1024 : 512;
    const cpuBeforeRayMesh = framePerf ? performance.now() : 0;
    characterTris = characterLayer.buildRayMesh?.({
      screenPx: rayShadowScreenPx,
      renderOrigin,
      up: playerUp,
      right: shadowRight,
      forward: shadowForward,
      minTris: rayShadowMinTris,
    }) || null;
    if (framePerf) cpuRayMeshMs = performance.now() - cpuBeforeRayMesh;
  }

  const centers = new Float32Array(MAX_SPHERES * 3);
  const prevCenters = new Float32Array(MAX_SPHERES * 3);
  const radii   = new Float32Array(MAX_SPHERES);
  const colors  = new Float32Array(MAX_SPHERES * 3);
  const refls   = new Float32Array(MAX_SPHERES);
  const roughs  = new Float32Array(MAX_SPHERES);
  const emissions = new Float32Array(MAX_SPHERES);
  const boxCenters = new Float32Array(MAX_BOXES * 3);
  const boxAxes = new Float32Array(MAX_BOXES * 9);
  const boxHalves = new Float32Array(MAX_BOXES * 3);
  const boxColors = new Float32Array(MAX_BOXES * 3);
  const boxMaterials = new Float32Array(MAX_BOXES * 3);
  let outIndex = 0;
  for (let i = 0; i < spheres.length; i++) {
    if (hidePlayerSphere && i === PLAYER_INDEX) continue;

    const s = spheres[i];
    if (i !== PLAYER_INDEX) {
      const propDist = Math.hypot(
        s.pos.x - renderOrigin.x,
        s.pos.y - renderOrigin.y,
        s.pos.z - renderOrigin.z
      );
      if (propDist > localPropMaxDist) continue;
    }
    opticalMembership?.spheres.push(i);
    centers[outIndex*3 + 0] = s.pos.x - renderOrigin.x;
    centers[outIndex*3 + 1] = s.pos.y - renderOrigin.y;
    centers[outIndex*3 + 2] = s.pos.z - renderOrigin.z;
    if (sphereMotionValid && presentedSphereWorld && presentedSphereWorld.length >= (i + 1) * 3) {
      prevCenters[outIndex * 3 + 0] = presentedSphereWorld[i * 3 + 0] - renderOrigin.x;
      prevCenters[outIndex * 3 + 1] = presentedSphereWorld[i * 3 + 1] - renderOrigin.y;
      prevCenters[outIndex * 3 + 2] = presentedSphereWorld[i * 3 + 2] - renderOrigin.z;
    } else {
      prevCenters[outIndex * 3 + 0] = centers[outIndex * 3 + 0];
      prevCenters[outIndex * 3 + 1] = centers[outIndex * 3 + 1];
      prevCenters[outIndex * 3 + 2] = centers[outIndex * 3 + 2];
    }
    radii[outIndex] = s.radius;
    colors[outIndex*3 + 0] = s.color.r;
    colors[outIndex*3 + 1] = s.color.g;
    colors[outIndex*3 + 2] = s.color.b;
    refls[outIndex]  = enableReflections ? s.reflectivity : 0.0;
    roughs[outIndex] = s.roughness;
    emissions[outIndex] = 0.0;
    outIndex++;
  }
  const hitboxDebug = showCharacterLayer ? playerCtrl.getHitboxDebugState?.() : null;
  if (hitboxDebug && outIndex < MAX_SPHERES) {
    if (opticalMembership) opticalMembership.hitbox = [hitboxDebug.center, hitboxDebug.radius];
    centers[outIndex * 3 + 0] = hitboxDebug.center.x - renderOrigin.x;
    centers[outIndex * 3 + 1] = hitboxDebug.center.y - renderOrigin.y;
    centers[outIndex * 3 + 2] = hitboxDebug.center.z - renderOrigin.z;
    prevCenters[outIndex * 3 + 0] = centers[outIndex * 3 + 0];
    prevCenters[outIndex * 3 + 1] = centers[outIndex * 3 + 1];
    prevCenters[outIndex * 3 + 2] = centers[outIndex * 3 + 2];
    radii[outIndex] = hitboxDebug.radius;
    colors[outIndex * 3 + 0] = 0.15;
    colors[outIndex * 3 + 1] = 0.95;
    colors[outIndex * 3 + 2] = 0.55;
    refls[outIndex] = 0.05;
    roughs[outIndex] = 0.85;
    emissions[outIndex] = 0.55;
    outIndex++;
  }
  let boxOutIndex = 0;
  for (const [objectIndex, obj] of sceneObjects.entries()) {
    if (obj.type !== 'box' || obj.renderable === false || boxOutIndex >= MAX_BOXES) continue;
    const boxDist = Math.hypot(
      obj.center.x - renderOrigin.x,
      obj.center.y - renderOrigin.y,
      obj.center.z - renderOrigin.z
    );
    if (boxDist > localPropMaxDist) continue;
    opticalMembership?.boxes.push(objectIndex);
    boxCenters[boxOutIndex * 3 + 0] = obj.center.x - renderOrigin.x;
    boxCenters[boxOutIndex * 3 + 1] = obj.center.y - renderOrigin.y;
    boxCenters[boxOutIndex * 3 + 2] = obj.center.z - renderOrigin.z;
    boxAxes[boxOutIndex * 9 + 0] = obj.axisX.x;
    boxAxes[boxOutIndex * 9 + 1] = obj.axisX.y;
    boxAxes[boxOutIndex * 9 + 2] = obj.axisX.z;
    boxAxes[boxOutIndex * 9 + 3] = obj.axisY.x;
    boxAxes[boxOutIndex * 9 + 4] = obj.axisY.y;
    boxAxes[boxOutIndex * 9 + 5] = obj.axisY.z;
    boxAxes[boxOutIndex * 9 + 6] = obj.axisZ.x;
    boxAxes[boxOutIndex * 9 + 7] = obj.axisZ.y;
    boxAxes[boxOutIndex * 9 + 8] = obj.axisZ.z;
    boxHalves[boxOutIndex * 3 + 0] = obj.half.x;
    boxHalves[boxOutIndex * 3 + 1] = obj.half.y;
    boxHalves[boxOutIndex * 3 + 2] = obj.half.z;
    boxColors[boxOutIndex * 3 + 0] = obj.color.r;
    boxColors[boxOutIndex * 3 + 1] = obj.color.g;
    boxColors[boxOutIndex * 3 + 2] = obj.color.b;
    boxMaterials[boxOutIndex * 3 + 0] = (obj.emission || 0) > 0
      ? -obj.emission
      : (enableReflections ? obj.reflectivity : 0.0);
    boxMaterials[boxOutIndex * 3 + 1] = obj.roughness;
    boxMaterials[boxOutIndex * 3 + 2] = obj.materialType || 0;
    boxOutIndex++;
  }
  if (showCharacterLayer && characterLayer && !opticalActive) {
    const isLab = sceneMode === 'lab-room';
    const charW = renderWidth;
    const charH = renderHeight;
    let lighting;
    let shadow = null;
    if (isLab) {
      const lightingAnchor = characterLayer.getLightingAnchor();
      const shadowPlanePoint = characterLayer.getShadowPlanePoint?.() || {
        x: player.pos.x - renderOrigin.x,
        y: player.pos.y - renderOrigin.y,
        z: player.pos.z - renderOrigin.z,
      };
      const labSunWorld = { x: 0, y: -1, z: 0 };
      const localLights = [];
      for (const obj of sceneObjects) {
        if (obj.type !== 'lineLight') continue;
        const ax = obj.p0.x - renderOrigin.x;
        const ay = obj.p0.y - renderOrigin.y;
        const az = obj.p0.z - renderOrigin.z;
        const bx = obj.p1.x - renderOrigin.x;
        const by = obj.p1.y - renderOrigin.y;
        const bz = obj.p1.z - renderOrigin.z;
        const abx = bx - ax;
        const aby = by - ay;
        const abz = bz - az;
        const apx = lightingAnchor.x - ax;
        const apy = lightingAnchor.y - ay;
        const apz = lightingAnchor.z - az;
        const denom = abx * abx + aby * aby + abz * abz;
        const t = denom > 1e-6
          ? Math.max(0, Math.min(1, (apx * abx + apy * aby + apz * abz) / denom))
          : 0;
        const px = ax + abx * t;
        const py = ay + aby * t;
        const pz = az + abz * t;
        const dx = px - lightingAnchor.x;
        const dy = py - lightingAnchor.y;
        const dz = pz - lightingAnchor.z;
        const dist2 = dx * dx + dy * dy + dz * dz;
        localLights.push({
          dist2,
          pos: { x: px, y: py, z: pz },
          color: obj.color,
          // This raster proxy consumes line strength, not surface radiance.
          intensity: obj.emission * (2.0 * obj.radius / Math.PI) * (12.0 / 1.15),
        });
      }
      localLights.sort((a, b) => a.dist2 - b.dist2);
      lighting = {
        sunDir: labSunWorld,
        sunIntensity: 0.45,
        sunShadow: 1,
        ambient: 0.72,
        exposure: 1.12,
        localLights: localLights.slice(0, 3),
      };
      const downDir = { x: -playerUp.x, y: -playerUp.y, z: -playerUp.z };
      const shadowLights = localLights.length ? localLights : [{
        dist2: 0,
        pos: {
          x: lightingAnchor.x + downDir.x,
          y: lightingAnchor.y + downDir.y,
          z: lightingAnchor.z + downDir.z,
        },
        intensity: 1,
      }];
      const shadowWeights = shadowLights.map((light) => {
        const distFactor = 1 / (1 + light.dist2 * 0.085);
        const intensityFactor = Math.max(0.18, light.intensity ?? 1);
        return distFactor * intensityFactor;
      });
      const shadowWeightSum = shadowWeights.reduce((sum, w) => sum + w, 0) || 1;
      shadow = shadowLights.map((light, index) => {
        const lightVec = normalize3({
          x: lightingAnchor.x - light.pos.x,
          y: lightingAnchor.y - light.pos.y,
          z: lightingAnchor.z - light.pos.z,
        });
        const upDot = dot3(lightVec, playerUp);
        const lateralX = lightVec.x - playerUp.x * upDot;
        const lateralY = lightVec.y - playerUp.y * upDot;
        const lateralZ = lightVec.z - playerUp.z * upDot;
        const lateralLen = Math.hypot(lateralX, lateralY, lateralZ);
        const lateralDir = lateralLen > 1e-5
          ? { x: lateralX / lateralLen, y: lateralY / lateralLen, z: lateralZ / lateralLen }
          : { x: 0, y: 0, z: 0 };
        const shadowDir = normalize3({
          x: downDir.x * 0.82 + lateralDir.x * 0.58,
          y: downDir.y * 0.82 + lateralDir.y * 0.58,
          z: downDir.z * 0.82 + lateralDir.z * 0.58,
        });
        const opacity = 0.52 * (shadowWeights[index] / shadowWeightSum);
        return {
          planePoint: shadowPlanePoint,
          planeNormal: { x: playerUp.x, y: playerUp.y, z: playerUp.z },
          dir: shadowDir,
          opacity,
        };
      }).filter((entry) => entry.opacity > 0.012);
    } else {
      const lightingAnchor = characterLayer.getLightingAnchor();
      const lightingAnchorWorld = {
        x: lightingAnchor.x + renderOrigin.x,
        y: lightingAnchor.y + renderOrigin.y,
        z: lightingAnchor.z + renderOrigin.z,
      };
      const shadowPlanePoint = characterLayer.getShadowPlanePoint?.() || {
        x: player.pos.x - renderOrigin.x,
        y: player.pos.y - renderOrigin.y,
        z: player.pos.z - renderOrigin.z,
      };
      const forestRasterLighting = !characterInRayScene && rhi.hasForestCharacterLighting?.() === true;
      const sunShadow = forestRasterLighting ? 1 : sampleCharacterSunShadow(lightingAnchor, playerUp, sunDir, renderOrigin);
      const planetSunVisible = enableSun ? sunVisibilityFromCameraJS(lightingAnchorWorld, sunDir) : 0;
      const sunVisibleAtCharacter = planetSunVisible * (forestRasterLighting ? 1
        : enableSun ? sunVisibilityFromSceneJS(lightingAnchorWorld, sunDir) : 0);
      const sunUp = dot3(sunDir, playerUp);
      // Model normals remain world-oriented after camera-relative translation.
      const charSunLen = Math.hypot(sunDir.x, sunDir.y, sunDir.z) || 1;
      const charSunDirNorm = {
        x: sunDir.x / charSunLen,
        y: sunDir.y / charSunLen,
        z: sunDir.z / charSunLen,
      };
      const skyBoundary=window.EngineAtmosphereSkyBoundary.estimate({sunDirection:sunDir,up:playerUp,
        sunIntensity,enableSun:!!enableSun,enableAtmosphere:!!enableAtmosphere,density:atmosphereDensity,
        height:Math.max(0,Math.hypot((renderOrigin.x-gravityBody.center.x)+lightingAnchor.x,
          (renderOrigin.y-gravityBody.center.y)+lightingAnchor.y,(renderOrigin.z-gravityBody.center.z)+lightingAnchor.z)-gravityBody.radius)});
      const worldAmbient=window.EngineAtmosphereSkyBoundary.luminance(skyBoundary);
      const sunLit = enableSun ? sunIntensity * sunVisibleAtCharacter * sunShadow : 0;
      lighting = {
        sunDir: charSunDirNorm,
        sunIntensity: sunLit,
        // Receiver-ready route excludes BOTH CPU box/anchor shadow factors.
        rawDirectSun: enableSun ? sunIntensity * planetSunVisible : 0,
        // sunLit already contains local shadow visibility.
        sunShadow: 1,
        ambient: worldAmbient,
        localLights: [],
      };
      const downDir = { x: -playerUp.x, y: -playerUp.y, z: -playerUp.z };
      const sunProjDot = dot3(downDir, { x: -sunDir.x, y: -sunDir.y, z: -sunDir.z });
      const shadowDir = sunProjDot > 0.8
        ? normalize3({ x: -sunDir.x, y: -sunDir.y, z: -sunDir.z })
        : normalize3({
            x: downDir.x * 0.94 - sunDir.x * 0.20,
            y: downDir.y * 0.94 - sunDir.y * 0.20,
            z: downDir.z * 0.94 - sunDir.z * 0.20,
          });
      shadow = {
        planePoint: shadowPlanePoint,
        planeNormal: { x: playerUp.x, y: playerUp.y, z: playerUp.z },
        dir: shadowDir,
        opacity: enableSun ? 0.28 : 0.0,
      };
    }
    shadow = null;
    // Character and ray scene share one display target and exposure transfer.
    lighting.sceneExposure = sceneMode === 'lab-room' ? Math.min(currentExposure, 0.92) : currentExposure;
    lighting.exposure = lighting.sceneExposure;
    lighting.aperture = aperture;
    lighting.focusDist = currentFocusDist;
    lighting.materialDebug = precisionQA && precisionQAView === 'lab-albedo';
    if (precisionQA && precisionQAView === 'lab-visor-mask') lighting.materialDebug = 'visor-mask';
    if (precisionQA && precisionQAView === 'lab-normal-view') lighting.materialDebug = 'normal-view';
    if (precisionQA && precisionQAMaterialDebug !== undefined) lighting.materialDebug = precisionQAMaterialDebug;
    characterDraw = {
      state: characterLayer.buildDrawState({
        fov: effectiveFov,
        width: charW,
        height: charH,
        renderBasis,
      }),
      viewport: { x: 0, y: 0, width: charW, height: charH },
      lighting,
      shadow,
      createForView(view, frame) {
        const state = characterLayer.createViewDrawState({
          ...view,
          fov: frame.fov ?? effectiveFov,
          width: view.width ?? view.resolutionWidth ?? charW,
          height: view.height ?? view.resolutionHeight ?? charH,
          renderBasis: {
            right: view.camRight || renderBasis.right,
            up: view.camUp || renderBasis.up,
            forward: view.camForward || renderBasis.forward,
          },
        });
        return {
          state, viewport: state.viewport, shadow,
          lighting: window.EngineCharacterMath.characterLightingForView(lighting, view.camPos),
        };
      },
      notePresentedView: state => characterLayer.notePresentedView(state),
      noteCulledView: state => characterLayer.noteCulledView(state),
    };
  }

  if (followCameraQA && characterDraw && followCameraQASample && ++followCameraQAFrames <= 4) {
    const state = characterDraw.state;
    const bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
    for (let i = 0; i < state.positions.length; i++) {
      bounds.min[i % 3] = Math.min(bounds.min[i % 3], state.positions[i]);
      bounds.max[i % 3] = Math.max(bounds.max[i % 3], state.positions[i]);
    }
    console.info('[follow-camera] ' + JSON.stringify({ frame: followCameraQAFrames, cameraMode,
      player: { ...player.pos }, eye: { ...viewCamPos }, forward: { ...renderBasis.forward },
      profile: characterLayer.getPhysicsProfile(), model: Array.from(state.modelMatrix), bounds,
      follow: followCameraQASample }));
  }

  // ==== рендер ====
  const pathTracingActive = rhi.backend === 'webgpu' && renderSolverMode > 0;
  const pathTemporalMotionActive = pathTracingActive && temporalBlend > 0.0001;
  // A transport accumulation reset during ordinary movement is not a camera cut.
  const motionCutRequested = forceResetAccumulation;
  if (pathTracingActive && lastRayCamState) {
    const translationMove = Math.hypot(
      viewCamPos.x - lastRayCamState.x,
      viewCamPos.y - lastRayCamState.y,
      viewCamPos.z - lastRayCamState.z
    );
    const basisMove = Math.hypot(
      renderBasis.forward.x - lastRayCamState.fx,
      renderBasis.forward.y - lastRayCamState.fy,
      renderBasis.forward.z - lastRayCamState.fz,
      renderBasis.right.x - lastRayCamState.rx,
      renderBasis.right.y - lastRayCamState.ry,
      renderBasis.right.z - lastRayCamState.rz,
      renderBasis.up.x - lastRayCamState.ux,
      renderBasis.up.y - lastRayCamState.uy,
      renderBasis.up.z - lastRayCamState.uz
    );
    const movedCamera = pathTemporalMotionActive
      ? (translationMove > 0.035 || basisMove > 0.018)
      : (translationMove + basisMove * 25.0 > 0.002);
    if (movedCamera) {
      forceResetAccumulation = true;
    }
  }
  const corePreparationState = rhi.getCoreCompilationStatus?.().state;
  if (corePreparationState && corePreparationState !== 'ready') forceResetAccumulation = true;
  if (rhi.needsTransmissionRealFrame?.()) forceResetAccumulation = true;
  if (rhi.needsReliefRealFrame?.()) forceResetAccumulation = true;
  if (rhi.needsAerialRealFrame?.()) forceResetAccumulation = true;
  if (rhi.needsIndirectRealFrame?.()) forceResetAccumulation = true;
  const resetAccumulation = forceResetAccumulation;
  if (!pathTracingActive || resetAccumulation) {
    pathSampleCount = 0;
  }
  const temporalDofActive =
    !pathTracingActive &&
    rhi.backend === 'webgpu' &&
    dofNoiseResample &&
    dofMode > 1.5 &&
    temporalBlend > 0.0001;
  const frameAlpha = pathTracingActive
    ? (pathTemporalMotionActive
      ? Math.min(Math.max(0.035, 1.0 - temporalBlend), 0.22)
      : (1.0 / Math.min(pathSampleCount + 1, 96)))
    : (temporalBlend > 0.0001
      ? Math.min(Math.max(0.05, 1.0 - temporalBlend), temporalDofActive ? 0.18 : 1.0)
      : 1.0);
  const temporalAccumActive = temporalBlend > 0.0001;
  const velocityMotionBlurActive = rhi.backend === 'webgpu' && motionBlur > 0.0001;
  const motionBlurActive = temporalAccumActive;
  const resetMotionBlur = motionCutRequested || (temporalAccumActive && !wasTemporalAccumActive);
  if (resetMotionBlur) {
    characterLayer?.resetMotionCorrespondence?.();
    if (characterDraw) characterDraw.state.motionValid = false;
    motionHistory?.resetAll();
  }
  forceResetAccumulation = false;
  wasTemporalAccumActive = temporalAccumActive;
  const compareActive = graphicsCompare.state.enabled && !enableStereo;
  const frameGenActive = rhi.backend === 'webgpu' && webgpuFrameGen && !enableStereo && !compareActive && !pathTracingActive;
  const rayFrameIntervalMs = 1000 / Math.max(1, webgpuRenderFps);
  // History invalidation must reach a real scene render, not a generated frame.
  const shouldRenderRayFrame = resetAccumulation || resetMotionBlur || !frameGenActive ||
    lastRayFrameTimeMs === 0 ||
    (timeMs - lastRayFrameTimeMs) >= rayFrameIntervalMs;
  const skipSceneRender = frameGenActive && !shouldRenderRayFrame;
  if (shouldRenderRayFrame) {
    lastRayFrameTimeMs = timeMs;
    const prev = lastRayCamState;
    if (prev) {
      const focusDepth = Math.max(1.0, currentFocusDist);
      const prevForward = { x: prev.fx, y: prev.fy, z: prev.fz };
      const prevCenterPoint = {
        x: prev.x + prevForward.x * focusDepth,
        y: prev.y + prevForward.y * focusDepth,
        z: prev.z + prevForward.z * focusDepth,
      };
      const rel = {
        x: prevCenterPoint.x - viewCamPos.x,
        y: prevCenterPoint.y - viewCamPos.y,
        z: prevCenterPoint.z - viewCamPos.z,
      };
      const viewZ = Math.max(0.05, dot3(rel, renderBasis.forward));
      const fovScale = Math.tan(effectiveFov * Math.PI / 360);
      const screenX = dot3(rel, renderBasis.right) / Math.max(viewZ * fovScale, 0.001);
      const screenY = dot3(rel, renderBasis.up) / Math.max(viewZ * fovScale, 0.001);
      const posDelta = {
        x: viewCamPos.x - prev.x,
        y: viewCamPos.y - prev.y,
        z: viewCamPos.z - prev.z,
      };
      const motionDepth = Math.max(1.5, Math.min(focusDepth, cameraMode === 'free' ? 10.0 : 6.0));
      const focusDenom = Math.max(focusDepth * fovScale, 0.001);
      const motionDenom = Math.max(motionDepth * fovScale, 0.001);
      const deltaRight = dot3(posDelta, renderBasis.right);
      const deltaUp = dot3(posDelta, renderBasis.up);
      const focusTranslateX = -deltaRight / focusDenom * renderHeight;
      const focusTranslateY = -deltaUp / focusDenom * renderHeight;
      const nearTranslateX = -deltaRight / motionDenom * renderHeight;
      const nearTranslateY = -deltaUp / motionDenom * renderHeight;
      const translationBoostX = nearTranslateX - focusTranslateX;
      const translationBoostY = nearTranslateY - focusTranslateY;
      lastFrameMotionPixels.x = Math.max(-72, Math.min(72, screenX * renderHeight + translationBoostX));
      lastFrameMotionPixels.y = Math.max(-72, Math.min(72, screenY * renderHeight + translationBoostY));
      const forwardMove = dot3(posDelta, renderBasis.forward);
      lastFrameRadialMotionPixels = Math.max(-42, Math.min(42, forwardMove / motionDepth * renderHeight * 0.75));
    } else {
      lastFrameMotionPixels.x = 0;
      lastFrameMotionPixels.y = 0;
      lastFrameRadialMotionPixels = 0;
    }
    lastRayCamState = {
      x: viewCamPos.x,
      y: viewCamPos.y,
      z: viewCamPos.z,
      fx: renderBasis.forward.x,
      fy: renderBasis.forward.y,
      fz: renderBasis.forward.z,
      rx: renderBasis.right.x,
      ry: renderBasis.right.y,
      rz: renderBasis.right.z,
      ux: renderBasis.up.x,
      uy: renderBasis.up.y,
      uz: renderBasis.up.z,
    };
  }

  const postCamera = {
    previousFov: postPrevCamera?.fov ?? effectiveFov,
    camPos: viewCamPos,
    camForward: renderBasis.forward,
    camRight: renderBasis.right,
    camUp: renderBasis.up,
    prevCamPos: postPrevCamera
      ? { x: postPrevCamera.x, y: postPrevCamera.y, z: postPrevCamera.z }
      : viewCamPos,
    prevForward: postPrevCamera
      ? { x: postPrevCamera.fx, y: postPrevCamera.fy, z: postPrevCamera.fz }
      : renderBasis.forward,
    prevRight: postPrevCamera
      ? { x: postPrevCamera.rx, y: postPrevCamera.ry, z: postPrevCamera.rz }
      : renderBasis.right,
    prevUp: postPrevCamera
      ? { x: postPrevCamera.ux, y: postPrevCamera.uy, z: postPrevCamera.uz }
      : renderBasis.up,
  };
  const motionCorrespondenceValid = !!(postPrevCamera && sphereMotionValid && !resetMotionBlur);
  const prevMotion = {
    camPos: {
      x: postCamera.prevCamPos.x - viewCamPos.x,
      y: postCamera.prevCamPos.y - viewCamPos.y,
      z: postCamera.prevCamPos.z - viewCamPos.z,
    },
    fov: postCamera.previousFov,
    forward: postCamera.prevForward,
    right: postCamera.prevRight,
    up: postCamera.prevUp,
    valid: motionCorrespondenceValid ? 1 : 0,
    rayYSign: -1,
  };

  const baseFrame = {
    time,
    fov: effectiveFov,
    aperture,
    focusDist: currentFocusDist,
    showCrosshair: (showCrosshair && cameraMode === 'free') ? 1.0 : 0.0,
    enableShadows: enableShadows ? 1.0 : 0.0,
    shadowMethod,
    enableReflections: enableReflections ? 1.0 : 0.0,
    enableSmartReflections: enableSmartReflections ? 1.0 : 0.0,
    reflectionBlurMethod,
    enableReflectionShadows: enableReflectionShadows ? 1.0 : 0.0,
    dofMode,
    dofNoiseResample: dofNoiseResample ? 1.0 : 0.0,
    ambientMethod,
    renderSolverMode: pathTracingActive ? 1.0 : 0.0,
    indirectTechnique: indirectTechniqueSelect.value === 'reconstructed' ? 'reconstructed' : 'exact',
    indirectSceneEligible: ACTIVE_SCENE === 'earth' && !rocketMission,
    exposure: sceneMode === 'lab-room' ? Math.min(currentExposure, 0.92) : currentExposure,
    autoExposure: autoISO && gpuExposureEnabled,
    enableAA: enableAA ? 1.0 : 0.0,
    frameAlpha,
    reflectionMaxDist,
    proceduralMipFiltering: proceduralMipFiltering ? 1.0 : 0.0,
    lightColor,
    lightIntensity,
    glowStrength,
    enableLensGhosts: lensGhosts ? 1.0 : 0.0,
    enableLensStreak: lensStreak ? 1.0 : 0.0,
    enableSun: enableSun ? 1.0 : 0.0,
    sunDir,
    sunIntensity,
    sunAngularRadius: SUN_ANGULAR_RADIUS,
    enableAtmosphere: enableAtmosphere ? 1.0 : 0.0,
    enableForestGrass: enableForestGrass ? 1.0 : 0.0,
    atmosphereDensity,
    atmosphereThickness,
    atmosphereColor,
    cloudLayer,
    skyRotation,
    playerLightPos: localPlayerLightPos,
    playerLightDir: localPlayerLightDir,
    playerLightCosOuter: headlamp.cosOuter,
    playerLightSpot: { cosOuter: headlamp.cosOuter, lampRadius: headlamp.lampRadius },
    playerLightColor: { r: 1.0, g: 0.96, b: 0.88 },
    playerLightIntensity,
    playerLensIntensity,
    computePostMode,
    computeSharpness,
    frameGenerationMode: frameGenActive ? webgpuFrameGenMode : 0,
    frameGenerationMotionX: lastFrameMotionPixels.x,
    frameGenerationMotionY: lastFrameMotionPixels.y,
    frameGenerationRadialMotion: lastFrameRadialMotionPixels,
    motionBlurAmount: velocityMotionBlurActive ? motionBlur : 0,
    postCamera,
    prevMotion,
    pathDenoise: 0.0,
    renderWidth,
    renderHeight,
    skipSceneRender,
    motionBlurActive,
    resetMotionBlur,
    characterDraw,
    characterInRayScene,
    characterTriCount: 0,
    gravityBodyRadius: sceneMode === 'lab-room' ? 0 : gravityBody.radius,
    orbitalGeometry: Boolean(orbitalRing),
    useLabMaterials: sceneMode === 'lab-room',
    lineLightDrawGeometry: false,
  };
  framePacket.render.baseFrame = baseFrame;
  framePacket.render.characterInRayScene = characterInRayScene;
  framePacket.render.scene = {
    sphereCount: outIndex,
    centers,
    prevCenters,
    motionValid: motionCorrespondenceValid,
    radii,
    colors,
    refls,
    roughs,
    emissions,
    boxCount: boxOutIndex,
    boxCenters,
    boxAxes,
    boxHalves,
    boxColors,
    boxMaterials,
    lineLightCount: lineLightOutIndex,
    lineLightP0,
    lineLightP1,
    lineLightMeta,
    lineLightColors,
    characterShadow,
    characterShadowCapsules,
    characterShadowBvh,
    characterShadowGpu,
    characterTris,
    terrainPatch: terrainPatch?.patches?.[0] || terrainPatch,
    terrainPatches: terrainPatch?.patches,
    globalReliefPointFrame: planetCameraRelief ? planetCameraRelief.pointFrames({
      bodyCenter: [gravityBody.center.x, gravityBody.center.y, gravityBody.center.z],
      renderOrigin: [renderOrigin.x, renderOrigin.y, renderOrigin.z] }) : globalReliefPayload?.relief?.pointFrames?.({
      bodyCenter: [gravityBody.center.x, gravityBody.center.y, gravityBody.center.z],
      renderOrigin: [renderOrigin.x, renderOrigin.y, renderOrigin.z] }),
    waterBodies: waterDiagnosticMode === 0 ? waterBodies
      : waterBodies.map(body => ({ ...body, diagnosticMode: waterDiagnosticMode })),
    renderOrigin,
  };
  framePacket.render.characterDraw = characterDraw;
  if (skipSceneRender) rocketRenderFrame?.discard();
  framePacket.render.rigidDraw = !skipSceneRender ? rocketRenderFrame ?? forestWorld?.captureFrame() ?? null : null;
  framePacket.render.primaryDraw = !skipSceneRender ? terrainPrimaryQa?.captureFrame(terrainPatch) ?? null : null;
  framePacket.render.localFog = enableAtmosphere ? forestSpec?.fog ?? null : null;
  framePacket.render.skipSceneRender = skipSceneRender;

  if (!skipSceneRender) {
    const baseView = {
      camPos: { x: 0, y: 0, z: 0 },
      renderOrigin,
      bodyCenter: localBodyCenter,
      cameraHeight,
      camYaw: yawView,
      camPitch: pitchView,
      camRoll: rollView,
      camForward: renderBasis.forward,
      camRight: renderBasis.right,
      camUp: renderBasis.up,
    };
    if (!enableStereo) {
      framePacket.render.views = [baseView];
    } else {
      const halfW = Math.floor(renderWidth / 2);
      const rightW = renderWidth - halfW;
      const rightDir = renderBasis.right;
      const eyeHalfSep = stereoSeparation * 0.5;
      const leftCam = {
        x: -rightDir.x * eyeHalfSep,
        y: -rightDir.y * eyeHalfSep,
        z: -rightDir.z * eyeHalfSep,
      };
      const rightCam = {
        x: rightDir.x * eyeHalfSep,
        y: rightDir.y * eyeHalfSep,
        z: rightDir.z * eyeHalfSep,
      };
      framePacket.render.views = [
        {
          x: 0,
          y: 0,
          width: halfW,
          height: renderHeight,
          resolutionWidth: halfW,
          resolutionHeight: renderHeight,
          eyeOffsetX: 0,
          camPos: leftCam,
          renderOrigin,
          bodyCenter: localBodyCenter,
          cameraHeight,
          camYaw: yawView,
          camPitch: pitchView,
          camRoll: rollView,
          camForward: renderBasis.forward,
          camRight: renderBasis.right,
          camUp: renderBasis.up,
        },
        {
          x: halfW,
          y: 0,
          width: rightW,
          height: renderHeight,
          resolutionWidth: rightW,
          resolutionHeight: renderHeight,
          eyeOffsetX: halfW,
          camPos: rightCam,
          renderOrigin,
          bodyCenter: localBodyCenter,
          cameraHeight,
          camYaw: yawView,
          camPitch: pitchView,
          camRoll: rollView,
          camForward: renderBasis.forward,
          camRight: renderBasis.right,
          camUp: renderBasis.up,
        },
      ];
    }
  } else {
    framePacket.render.views = [];
  }

  if (pathTracingActive && !skipSceneRender) {
    pathSampleCount = Math.min(pathSampleCount + 1, 4096);
  }

  if (!skipSceneRender && framePacket.render.views.length > 0) {
    if (lastRayFramePresentMs > 0) {
      const rayDt = timeMs - lastRayFramePresentMs;
      if (rayDt > 0) {
        const instant = 1000 / rayDt;
        smoothedRayFps = smoothedRayFps > 0 ? smoothedRayFps * 0.82 + instant * 0.18 : instant;
      }
    }
    lastRayFramePresentMs = timeMs;
  }

  if (lastPresentTimeMs > 0) {
    const frameMs = timeMs - lastPresentTimeMs;
    if (frameMs > 0) {
      displayedFps = displayedFps > 0
        ? displayedFps * 0.88 + (1000 / frameMs) * 0.12
        : 1000 / frameMs;
    }
  }
  const hudRayFps = smoothedRayFps > 0 ? smoothedRayFps : (rhi.backend === 'webgpu' ? webgpuRenderFps : 0);
  const hudFps = rhi.backend === 'webgpu' && webgpuFrameGen && smoothedRayFps > 0
    ? smoothedRayFps
    : displayedFps;
  renderFpsHud(fpsHud, {
    fps: hudFps,
    targetFps,
    rayFps: hudRayFps,
    presentFps: displayedFps,
    raySkipped: skipSceneRender,
    backend: rhi.backend,
  });

  const presentedViews = framePacket.render.views || [];
  for (let vi = 0; vi < presentedViews.length; vi++) {
    const view = presentedViews[vi];
    const key = presentedViews.length > 1 ? `stereo:${vi}` : 'mono';
    const previous = motionHistory?.getCamera(key);
    const origin = view.renderOrigin || renderOrigin;
    view.prevMotion = {
      camPos: previous
        ? { x: previous.x - origin.x, y: previous.y - origin.y, z: previous.z - origin.z }
        : view.camPos,
      fov: previous?.fov ?? effectiveFov,
      forward: previous ? { x: previous.fx, y: previous.fy, z: previous.fz } : view.camForward,
      right: previous ? { x: previous.rx, y: previous.ry, z: previous.rz } : view.camRight,
      up: previous ? { x: previous.ux, y: previous.uy, z: previous.uz } : view.camUp,
      valid: previous && sphereMotionValid && !resetMotionBlur ? 1 : 0,
      rayYSign: -1,
    };
  }

  const cpuAfterPacket = framePerf ? performance.now() : 0;
  if (opticalActive) {
    const physicalTransportKey = JSON.stringify([opticalMembership, sceneObjects,
      spheres.map(sphere => [sphere.radius, sphere.color, sphere.reflectivity, sphere.roughness, sphere.emission,
        sphere.emission > .001 ? sphere.pos : null]),
      [enableShadows, shadowMethod, enableReflections, enableSmartReflections, reflectionBlurMethod,
        enableReflectionShadows, ambientMethod, reflectionMaxDist, lightIntensity, lightColor],
      enableSun ? [Math.fround(sunDir.x), Math.fround(sunDir.y), Math.fround(sunDir.z), sunIntensity] : null,
      headlamp.enabled ? [headlamp.pos, headlamp.dir, playerLightIntensity, headlamp.lampRadius, headlamp.cosOuter] : null]);
    try { opticalGame.buildPacket(framePacket, { transportKey: physicalTransportKey }); }
    catch (error) { characterLayer.discardOpticalGeometrySnapshot(); opticalGame.discard(); throw error; }
  }
  let presentTiming;
  try{presentTiming = window.EnginePresenter.presentFrame(rhi, framePacket, {
    solarHistory:solarHistorySession,
    graphicsCompare,
    enableStereo,
    renderWidth,
    renderHeight,
    measureCpu: !!framePerf,
  });lastPresentTimeMs = timeMs;gpuBurstSubmitted = !skipSceneRender;framePacket.render.rigidDraw?.commit();framePacket.render.primaryDraw?.commit();}
  catch(error){
    framePacket.render.rigidDraw?.discard();
    framePacket.render.primaryDraw?.discard();
    characterLayer?.discardOpticalGeometrySnapshot?.();
    opticalGame?.discard();
    if (error?.code === 'AIR_CHARACTER_REFIT_RETRY_CPU' || error?.code === 'AIR_LOCAL_EMITTER_PENDING') {
      forceResetAccumulation = true;
      if(error.code!=='AIR_LOCAL_EMITTER_PENDING'){
        updateCharacterShadowBackendStatus();
        console.warn(error.message, error.cause);
      }
      return;
    }
    throw error;
  }

  if (!skipSceneRender && (characterDraw || characterLayer?.hasPendingOpticalPose?.()) && characterLayer?.commitPresentedPose) {
    characterLayer.commitPresentedPose();
  }
  if (opticalActive && !skipSceneRender) opticalGame.commit();

  // Commit presented motion state only after an actual scene render submission.
  // Frame-gen skips must not advance camera/sphere/pose correspondence.
  if (!skipSceneRender) {
    const camSnap = {
      fov: effectiveFov,
      x: viewCamPos.x,
      y: viewCamPos.y,
      z: viewCamPos.z,
      fx: renderBasis.forward.x,
      fy: renderBasis.forward.y,
      fz: renderBasis.forward.z,
      rx: renderBasis.right.x,
      ry: renderBasis.right.y,
      rz: renderBasis.right.z,
      ux: renderBasis.up.x,
      uy: renderBasis.up.y,
      uz: renderBasis.up.z,
    };
    postPrevCamera = camSnap;
    if (!presentedSphereWorld || presentedSphereWorld.length !== spheres.length * 3) {
      presentedSphereWorld = new Float64Array(spheres.length * 3);
    }
    for (let i = 0; i < spheres.length; i++) {
      presentedSphereWorld[i * 3 + 0] = spheres[i].pos.x;
      presentedSphereWorld[i * 3 + 1] = spheres[i].pos.y;
      presentedSphereWorld[i * 3 + 2] = spheres[i].pos.z;
    }
    sphereMotionValid = true;
    // Preserve each eye's actual world position, not the central camera twice.
    for (let vi = 0; vi < presentedViews.length; vi++) {
      const view = presentedViews[vi];
      const origin = view.renderOrigin || renderOrigin;
      const key = presentedViews.length > 1 ? `stereo:${vi}` : 'mono';
      motionHistory?.commit(key, {
        ...camSnap,
        x: origin.x + view.camPos.x,
        y: origin.y + view.camPos.y,
        z: origin.z + view.camPos.z,
      }, presentedSphereWorld);
    }
  }
  if (framePerf) {
    const cpuEnd = performance.now();
    const reliefStatus = rhi.getReliefSourceStatus?.();
    framePerf.noteCpuFrame({
      context: {
        scene: rocketMission ? 'rocket' : ACTIVE_SCENE, backend: rhi.backend,
        solver: pathTracingActive ? 'path' : 'ray', cameraMode,
        renderWidth, renderHeight, displayWidth: canvas.width, displayHeight: canvas.height,
        pixelScale: Math.max(1, Math.min(4, pixelScale)), stereo: presentedViews.length > 1, fov: effectiveFov, cameraHeight,
        reliefCurrent: reliefStatus?.current, reliefRequested: reliefStatus?.requested, reliefState: reliefStatus?.state,
        viewReliefSchema: (planetCameraRelief?.viewSurface() ?? globalReliefPayload)?.packet?.[0],
        // Loopback forestTiles QA only: zip same-commit accepted draw-range witness onto coverage.
        forestTileCoverage: !skipSceneRender && forestTileLodQa?.enabled
          ? (() => {
            const coverage = forestWorld?.forestTileSubmittedCoverage?.() ?? null;
            if (!coverage) return coverage;
            const commands = forestWorld?.forestTileSubmittedCommands?.() ?? null;
            if (!commands) return coverage;
            return coverage.map((row, index) => {
              const witness = commands[index] ?? null;
              if (witness == null) return row;
              return Object.freeze({...row, commands: witness});
            });
          })() : undefined,
      },
      worldPhases: cpuWorldPhases,
      totalMs: cpuEnd - cpuT0,
      simMs: cpuAfterSim - cpuT0,
      characterMs: cpuAfterSim - cpuBeforeCharacter,
      packetMs: cpuAfterPacket - cpuAfterSim,
      shadowBvhMs: cpuShadowBvhMs,
      shadowGpuInputMs: cpuShadowGpuInputMs,
      rayMeshMs: cpuRayMeshMs,
      presentMs: presentTiming?.encodeSubmitMs,
      presentPhases: presentTiming?.phases,
      characterPresent: presentTiming?.character,
      skipSceneRender: !!skipSceneRender,
    }, cpuEnd, document);
  }
}

function setupPrecisionQA() {
  if (framePerfEnabled && new URLSearchParams(location.search).get('primaryGlassDemand') === '1') {
    window.EnginePrimaryGlassDemandQA.attach({ rhi, signal: sceneLifetime.signal });
  }
  // A local-only, fixed exterior view. Do not persist these settings to storage.
  simulationDate = new Date('2026-09-24T09:00:00Z');
  cameraMode = 'free';
  freeCamPos = localSurfacePoint(13, 7, 15);
  const target = localSurfacePoint(2, 1, -4);
  freeCamForward = normalize3({ x: target.x - freeCamPos.x, y: target.y - freeCamPos.y, z: target.z - freeCamPos.z });
  freeCamRight = normalize3(cross3(startFrame.up, freeCamForward));
  freeCamUp = normalize3(cross3(freeCamForward, freeCamRight));
  freeCamVel = { x: 0, y: 0, z: 0 };
  syncFreeCameraAngles();
  updateCameraModeToggle();
  if (!precisionQAView.startsWith('lake-')) playerSphere.pos = localSurfacePoint(6, playerCtrl.getFeetOffset(), 0);
  for (let i = 1; !precisionQAView.startsWith('lab-') && !precisionQAView.startsWith('lake-') && i < spheres.length; i++) {
    const sphere = spheres[i];
    sphere.radius = 0.45 + (i % 4) * 0.25;
    sphere.pos = localSurfacePoint(-8 + (i % 6) * 2, sphere.radius, -4 - Math.floor(i / 6) * 3);
    sphere.vel = { x: 0, y: 0, z: 0 };
    sphere.color = { r: 0.35 + (i % 3) * 0.15, g: 0.4, b: 0.6 };
    sphere.reflectivity = 0.4;
    sphere.roughness = 0.05;
  }
  const light = normalize3({
    x: startFrame.up.x * 0.7 - startFrame.east.x * 0.55 + startFrame.north.x * 0.45,
    y: startFrame.up.y * 0.7 - startFrame.east.y * 0.55 + startFrame.north.y * 0.45,
    z: startFrame.up.z * 0.7 - startFrame.east.z * 0.55 + startFrame.north.z * 0.45,
  });
  sunElevation = Math.asin(light.y) * 180 / Math.PI;
  sunAzimuth = (Math.atan2(light.x, light.z) + skyRotationFromDate(simulationDate)) * 180 / Math.PI;
  enableHandheld = false;
  temporalBlend = 0;
  webgpuFrameGen = false;
  enableStereo = false;
  dofMode = 0;
  autoISO = false;
  fov = 70;
  if (precisionQAView.startsWith('lab-')) {
    playerSphere.pos = localSurfacePoint(0, playerCtrl.getFeetOffset(), 0);
    playerSphere.vel = { x: 0, y: 0, z: 0 };
    // Fix actor intent before placing the camera; otherwise the first update
    // can derive actor facing from that same camera and invalidate front/back QA.
    const facing = playerCtrl.updateFacing({
      playerVel: playerSphere.vel, playerUp: startFrame.up,
      hasMoveInput: true, dirX: startFrame.north.x,
      dirY: startFrame.north.y, dirZ: startFrame.north.z,
      dirLen: 1, moveForward: startFrame.north,
    });
    const aim = localSurfacePoint(0, 0.95, 0);
    // Material diagnostics must show the authored visor, not the rear helmet.
    const viewSide = ['lab-back', 'lab-albedo', 'lab-visor-mask', 'lab-normal-view'].includes(precisionQAView) ? 1 : -1;
    freeCamPos = { x: aim.x + facing.x * 6 * viewSide, y: 1.35, z: aim.z + facing.z * 6 * viewSide };
    freeCamForward = normalize3({ x: aim.x - freeCamPos.x, y: aim.y - freeCamPos.y, z: aim.z - freeCamPos.z });
    freeCamRight = normalize3(cross3(startFrame.up, freeCamForward));
    freeCamUp = normalize3(cross3(freeCamForward, freeCamRight));
    syncFreeCameraAngles();
    fov = 55;
    if (precisionQAView === 'lab-light-radiometry') {
      // Both the closest ceiling emitter and its floor reflection fit in view.
      freeCamPos = { x: 4, y: 3, z: -32 };
      const lightAim = { x: 0, y: 1, z: -16 };
      freeCamForward = normalize3({ x: lightAim.x - freeCamPos.x, y: lightAim.y - freeCamPos.y, z: lightAim.z - freeCamPos.z });
      freeCamRight = normalize3(cross3(startFrame.up, freeCamForward));
      freeCamUp = normalize3(cross3(freeCamForward, freeCamRight));
      syncFreeCameraAngles();
      fov = 125;
    }
  } else if (precisionQAView.startsWith('lake-')) {
    const pose = window.EngineLakeQA.createLakeQaCamera(waterBodies[0], precisionQAView === 'lake-underwater');
    // Frozen local-only objects expose actual refraction and interface occlusion.
    const witnesses = window.EngineLakeQA.createLakeQaWitnesses(waterBodies[0]);
    for (let i = 0; i < witnesses.length && i + 1 < spheres.length; i++) {
      Object.assign(spheres[i + 1], witnesses[i], {
        vel: { x: 0, y: 0, z: 0 }, reflectivity: 0, roughness: 0.8,
      });
    }
    freeCamPos = pose.eye;
    freeCamForward = normalize3({ x: pose.aim.x - pose.eye.x, y: pose.aim.y - pose.eye.y, z: pose.aim.z - pose.eye.z });
    freeCamRight = normalize3(cross3(pose.up, freeCamForward));
    freeCamUp = normalize3(cross3(freeCamForward, freeCamRight));
    syncFreeCameraAngles();
  } else if (precisionQAView !== 'planet-shadows') {
    const R = gravityBody.radius + 200000;
    const poses = {
      'planet-space': [[12000000, 3000000, 0], [0, 0, 0]],
      'orbit-near': [[R + 65, 38, 50], [R - 4, 0, 2200]],
      'orbit-far': [[R + 4000, 2600, 50], [R - 400, 0, 12000]],
      'orbit-inside': [[R - 20, 0, 50], [R - 20, 0, 1050]],
    };
    const [eye, aim] = poses[precisionQAView];
    freeCamPos = { x: gravityBody.center.x + eye[0], y: gravityBody.center.y + eye[1], z: gravityBody.center.z + eye[2] };
    freeCamForward = normalize3({ x: aim[0] - eye[0], y: aim[1] - eye[1], z: aim[2] - eye[2] });
    freeCamRight = normalize3(cross3({ x: 0, y: 1, z: 0 }, freeCamForward));
    freeCamUp = normalize3(cross3(freeCamForward, freeCamRight));
    syncFreeCameraAngles();
    sunElevation = 25;
    sunAzimuth = 90 + skyRotationFromDate(simulationDate) * 180 / Math.PI;
  }
  fovSlider.value = String(fov);
  const label = document.createElement('a');
  label.href = '/';
  label.textContent = 'Precision QA: fixed daylight / camera / objects. Return to game';
  if (precisionQAView.startsWith('lab-')) {
    label.textContent += '; scene seed 0x414952';
    label.textContent += forcePrimaryTransmission ? '; primary glass: full control' : '; primary glass: scene demand';
  }
  if (precisionQAView.startsWith('lake-')) {
    label.textContent += `; camera ${precisionQAView === 'lake-underwater' ? -2 : 2}m from mean water plane; waves at 12.5s`;
  }
  label.style.cssText = 'position:fixed;top:12px;left:230px;color:white;background:#222;padding:8px;z-index:9999';
  document.body.append(label);
  const metrics = document.createElement('div');
  metrics.id = 'precisionQaMetrics';
  metrics.textContent = 'Warming up frame-time sample...';
  metrics.style.cssText = 'position:fixed;top:50px;left:230px;color:white;background:#222;padding:8px;z-index:9999';
  document.body.append(metrics);
  if (precisionQAView === 'lab-turn') {
    const reverse = document.createElement('button');
    reverse.textContent = 'QA reverse facing';
    reverse.style.cssText = 'position:fixed;top:90px;left:230px;z-index:9999';
    reverse.onclick = () => { precisionQATurnTarget *= -1; precisionQATurnAge = 0; };
    const status = document.createElement('div');
    status.id = 'precisionQaTurn';
    status.style.cssText = 'position:fixed;top:125px;left:230px;color:white;background:#222;padding:8px;z-index:9999';
    status.textContent = 'Waiting for character pose...';
    document.body.append(reverse, status);
  }
  setupWaterTransportDiagnostics();
  setupPrecisionQAMaterialDebugSwitcher();
}
function setupWaterTransportDiagnostics() {
  if (!precisionQA || !precisionQAView.startsWith('lake-')) return;
  const panel = document.createElement('div');
  panel.id = 'waterTransportDiagnostics';
  panel.setAttribute('role', 'group');
  panel.setAttribute('aria-label', 'Water transport diagnostics');
  panel.style.cssText = 'position:fixed;top:140px;left:230px;color:white;background:#222;padding:8px;z-index:9999;display:flex;gap:6px;flex-wrap:wrap';
  const modes = [['Water shaded', 0], ['Water terminal status', 1], ['Water launch medium', 2]];
  const buttons = [];
  const status = document.createElement('span');
  status.id = 'waterTransportDiagnosticsStatus';
  const sync = () => {
    for (const [button, mode] of buttons) button.setAttribute('aria-pressed', String(mode === waterDiagnosticMode));
    status.textContent = modes.find(([, mode]) => mode === waterDiagnosticMode)[0];
  };
  for (const [label, mode] of modes) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.onclick = () => { waterDiagnosticMode = mode; sync(); };
    buttons.push([button, mode]);
    panel.append(button);
  }
  panel.append(status);
  // Reuse warmed pipelines for matched above/below-interface checks.
  let cameraView = precisionQAView === 'lake-underwater' ? 'underwater' : 'surface';
  const cameraButtons = [];
  for (const [label, view] of [['Water camera surface', 'surface'], ['Water camera bottom', 'bottom'], ['Water camera underwater', 'underwater']]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.setAttribute('aria-pressed', String(view === cameraView));
    button.onclick = () => {
      const pose = window.EngineLakeQA.createLakeQaCamera(waterBodies[0], view === 'underwater', view === 'bottom');
      freeCamPos = pose.eye;
      freeCamForward = normalize3({ x: pose.aim.x - pose.eye.x, y: pose.aim.y - pose.eye.y, z: pose.aim.z - pose.eye.z });
      freeCamRight = normalize3(cross3(pose.up, freeCamForward));
      freeCamUp = normalize3(cross3(freeCamForward, freeCamRight));
      syncFreeCameraAngles();
      cameraView = view;
      for (const [other, otherView] of cameraButtons) other.setAttribute('aria-pressed', String(otherView === cameraView));
    };
    cameraButtons.push([button, view]);
    panel.append(button);
  }
  document.body.append(panel);
  sync();
}
function resolvePrecisionQAMaterialDebug(view) {
  if (view === 'lab-albedo') return true;
  if (view === 'lab-visor-mask') return 'visor-mask';
  if (view === 'lab-normal-view') return 'normal-view';
  return false;
}

function setupPrecisionQAMaterialDebugSwitcher() {
  const materialViews = ['lab-back', 'lab-albedo', 'lab-visor-mask', 'lab-normal-view'];
  if (!precisionQA || !materialViews.includes(precisionQAView)) return null;
  precisionQAMaterialDebug = resolvePrecisionQAMaterialDebug(precisionQAView);
  const panel = document.createElement('div');
  panel.id = 'precisionQaMaterialDebug';
  panel.setAttribute('role', 'group');
  panel.setAttribute('aria-label', 'Character material diagnostics');
  panel.style.cssText = 'position:fixed;top:90px;left:230px;color:white;background:#222;padding:8px;z-index:9999;display:flex;gap:6px;flex-wrap:wrap;align-items:center';
  const modes = [
    ['Shaded', false],
    ['Albedo', true],
    ['Visor mask', 'visor-mask'],
    ['Normals', 'normal-view'],
  ];
  const buttons = [];
  const status = document.createElement('span');
  status.id = 'precisionQaMaterialDebugStatus';
  const sync = () => {
    for (const [button, value] of buttons) {
      button.setAttribute('aria-pressed', value === precisionQAMaterialDebug ? 'true' : 'false');
    }
    status.textContent = modes.find(([, value]) => value === precisionQAMaterialDebug)[0];
  };
  for (const [label, value] of modes) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.onclick = () => {
      precisionQAMaterialDebug = value;
      sync();
    };
    buttons.push([button, value]);
    panel.append(button);
  }
  panel.append(status);
  document.body.append(panel);
  sync();
  return panel;
}

async function createRocketMission(){
  const anchor=localSurfacePoint(...window.EngineRocketWorld.site.vehicle),up=getBodyUp(anchor);
  const right=normalize3(projectOnTangent(startFrame.east,up));
  const created=await window.EngineRocketWorld.create({rhi,body:gravityBody,anchor,right,up,
    math:window.EngineCharacterMath,signal:sceneLifetime.signal,document,Jolt:physicsEngine.jolt.module,
    onCameraChange(following){
      if(following){cameraMode='free';freeCamVel={x:0,y:0,z:0};yawVel=0;pitchVel=0;rollVel=0;}
      forceResetAccumulation=true;lastRayCamState=null;updateCameraModeToggle();
    }});
  if(sceneClosed){created.dispose();return;}
  rocketWorld=created;
  cameraMode='free';freeCamPos=localSurfacePoint(...window.EngineRocketWorld.site.camera);
  freeCamForward=normalize3({x:anchor.x-freeCamPos.x,y:anchor.y-freeCamPos.y,z:anchor.z-freeCamPos.z});
  freeCamRight=normalize3(cross3(up,freeCamForward));freeCamUp=normalize3(cross3(freeCamForward,freeCamRight));
  freeCamVel={x:0,y:0,z:0};fov=created.cameraDefaults.fov;syncFreeCameraAngles();updateCameraModeToggle();
  forceResetAccumulation=true;lastRayCamState=null;
}
function applyGeographicFreeCamera(view) {
  cameraMode = 'free'; freeCamPos = { ...view.eye };
  freeCamForward = { ...view.forward }; freeCamRight = { ...view.right }; freeCamUp = { ...view.up };
  freeCamVel = { x: 0, y: 0, z: 0 }; yawVel = pitchVel = rollVel = 0;
  syncFreeCameraAngles(); updateCameraModeToggle(); forceResetAccumulation = true; lastRayCamState = null;
  if (view.sunDirection) {
    const light = view.sunDirection;
    sunElevation = Math.asin(light.y) * 180 / Math.PI;
    sunAzimuth = ((Math.atan2(light.x, light.z) + skyRotationFromDate(simulationDate)) * 180 / Math.PI + 360) % 360;
    enableSun = true; enableSunCheckbox.checked = true;
    sunElevationSlider.value = String(sunElevation); sunAzimuthSlider.value = String(sunAzimuth);
  }
}

async function boot() {
  window.EngineBootProgress?.resetBootProgress();
  bootRunStep.reset();
  bootRunStep.setPlan(window.EngineBootProgress.BOOT_PLAN_WEBGPU + (precisionQA ? 1 : 0));
  setBootLoaderVisible(true);
  try {
    await window.EngineBrowserModules.wait({ signal: sceneLifetime.signal });
    if (sceneClosed) return;
    if (authoredSceneLocationError) throw authoredSceneLocationError;
    await bootRunStep('Boot · terrain/scene', () => prepareGameplayScene());
    if (sceneClosed) return;
    await bootRunStep('Boot · starting');
    await initRHI();
    if (sceneClosed) return;
    if (planetReliefPolicy.global) {
      const status = document.createElement('div'); status.id = 'globalReliefStatus';
      status.style.cssText = 'position:fixed;right:12px;bottom:115px;max-width:min(700px,calc(100vw - 24px));padding:6px;background:#111b;color:#ddd;font:11px/1.35 monospace;pointer-events:none;z-index:20';
      status.textContent = 'ETOPO global relief: loading verified overview'; document.body.append(status);
      initialReliefPublication = window.EngineInitialReliefPublication.create({
        prepare: packet => rhi.prepareGlobalRelief(packet),
        onPublished(result) {
          forceResetAccumulation = true;
          globalReliefPayload = result;
          ensurePlanetReliefStreams();
          status.textContent = `Planet relief GPU active / ${result.source} / ${sceneMode === 'earth' ? 'shared collision source' : 'collision parity pending'}${result.sourceNotice ? ' / ' + result.sourceNotice : ''}`;
        },
        onError(error) { if (!sceneClosed) status.textContent = `ETOPO global relief unavailable: ${error?.message ?? error}`; },
      });
      (globalReliefPayload ? Promise.resolve(globalReliefPayload)
        : window.EngineGlobalRelief.load({ radius: gravityBody.radius, signal: sceneLifetime.signal })).then(result => {
        if (sceneClosed) return;
        initialReliefPublication.stage(result);
      }).catch(error => { if (!sceneClosed) status.textContent = `ETOPO global relief unavailable: ${error.message}`; });
    }
    if (sceneMode !== 'lab-room' && sceneMode !== 'forest' && window.EnginePlanetImagery) {
      const status = document.createElement('div'); status.id = 'planetImageryStatus';
      status.style.cssText = 'position:fixed;right:12px;bottom:90px;max-width:440px;padding:6px;background:#111b;color:#ddd;font:11px monospace;pointer-events:none;z-index:20';
      document.body.append(status);
      planetImagery = window.EnginePlanetImagery.create({ signal: sceneLifetime.signal,
        indexedPack: window.EnginePlanetImagery.createGlobalPack(),
        detailPack: sceneMode === 'earth' || sceneMode === 'orbit'
          ? window.EnginePlanetImagery.createDetailPack() : null,
        onStatus: text => { status.textContent = text; },
        async onTile(sample) {
          if (sceneClosed || !rhi?.updateSurfaceImagery) return;
          await rhi.updateSurfaceImagery(sample);
          forceResetAccumulation = true;
        },
      });
    }
    if (window.EngineCharacterReady) {
      const characterLayer = await bootRunStep('Boot · loading character', () => window.EngineCharacterReady);
      if (sceneClosed) return;
      playerCtrl.setCharacterLayer(characterLayer);
      if (characterLayer) {
        if (characterLayer.getPhysicsProfile) {
          playerCtrl.applyPhysicsProfile();
          characterAnimUI?.syncVisibility?.();
          characterLayer.setPreviewAnimation?.(characterAnimSelect.value || null);
          console.info('Character physics synced', {
            hitboxRadius: spheres[PLAYER_INDEX].radius,
          });
        }
        await syncCharacterMeshToRHI();
        if (characterLayer.ready) {
          thirdPerson = true;
          if (thirdPersonCheckbox) thirdPersonCheckbox.checked = true;
          characterAnimUI?.syncVisibility?.();
        }
      }
    }
    if (precisionQA) {
      // Progressive compilation starts only after the first submitted preview.
      if (rhi.getCoreCompilationStatus?.()?.state !== 'preview')
        await bootRunStep('Boot · reflection pipeline warmup', () => rhi.ensureReflectionPasses?.());
      setupPrecisionQA();
      if (gpuBurstQA) {
        if (typeof rhi.waitForGpu !== 'function') throw Error('GPU burst requires an explicit submitted-work fence');
        const status = document.createElement('div'); status.id = 'gpuBurstStatus';
        sceneLifetime.signal.addEventListener('abort', () => {
          for (const id of ['gpuBurstStatus', 'gpuBurstRun', 'gpuBurstReport']) document.getElementById(id)?.remove();
        }, { once: true });
        status.style.cssText = 'position:fixed;top:100px;left:230px;background:#111d;color:#fff;padding:6px;font:12px monospace;z-index:50';
        status.textContent = gpuBurstManualQA ? 'GPU burst ready: manual start, not browser FPS' : 'GPU burst pending: diagnostic, not browser FPS'; document.body.append(status);
        if (gpuBurstManualQA) {
          const run = document.createElement('button'); run.id = 'gpuBurstRun'; run.textContent = 'Run 240 GPU frames';
          run.style.cssText = 'position:fixed;top:100px;right:12px;z-index:51';
          listenScene(run, 'click', () => {
            if (!gpuBurstStopped || sceneClosed) return;
            if (rhi.getCoreCompilationStatus?.()?.state !== 'ready'
              || rhi.getReflectionCompilationStatus?.()?.base !== 'ready') {
              status.textContent = 'GPU burst waiting: core and base reflections must be ready';
              return;
            }
            gpuBurstFrames = 0; gpuBurstStopped = false; run.disabled = true;
            document.getElementById('gpuBurstReport')?.remove();
            status.textContent = 'GPU burst armed: diagnostic, not browser FPS';
          });
          document.body.append(run);
        }
      }
    }
    if (precisionQA && framePerfEnabled && new URLSearchParams(location.search).get('aerialField') === '1') {
      window.EngineRenderVariantQA.create({ signal: sceneLifetime.signal, name: 'Aerial field',
        prepare: () => rhi.prepareAerialField(),
        setEnabled(enabled) { rhi.setAerialFieldEnabled(enabled); forceResetAccumulation = true; },
      });
    }
    window.EngineAerialComparisonQA?.attach({ location, signal: sceneLifetime.signal, rhi });
    if(rocketMission)await bootRunStep('Boot · rocket mission',createRocketMission);
    if(precisionQA&&framePerfEnabled&&new URLSearchParams(location.search).get('terrainPrimary')==='1'){
      const created=await bootRunStep('Boot · terrain primary QA',()=>window.EngineTerrainPrimaryQa.create({
        search:location.search,enabled:true,scene:ACTIVE_SCENE,rhi,patch:terrainPatch,world:window.EngineWorld,
        body:gravityBody,math:window.EngineCharacterMath,colorURL:groundTextureURL,signal:sceneLifetime.signal}));
      if(sceneClosed){created?.dispose();return;}terrainPrimaryQa=created;
    }
    if(forestSpec)await bootRunStep('Boot · forest',async()=>{
      const created=await window.EngineForest.createWorld({rhi,forest:forestSpec,math:window.EngineCharacterMath,signal:sceneLifetime.signal,
        forestLod:forestTileLodQa?.enabled ? forestTileLodQa.forestLod : forestLodQa.forestLod,
        forestTileLod:forestTileLodQa?.forestTileLod});
      if(sceneClosed){created.dispose();return;}forestWorld=created;
    });
    if (forestFarPoseQa.enabled && sceneMode === 'forest' && !precisionQA) {
      if (!framePerf) throw new Error('forestFarPoseQa requires an existing framePerf=1 session');
      if (!diagnosticClock) throw new Error('forestFarPoseQa requires fixed worldTime (diagnostic clock)');
      autoISO = false;
      const autoIsoEl = document.getElementById('autoISO');
      if (autoIsoEl) autoIsoEl.checked = false;
      const forestTerrainOriginHeight = terrainPatch?.queryLocal?.(0, 0)?.height;
      const forestFarPoseInstall = window.EngineForestLodQa.installFarPose({
        document, signal: sceneLifetime.signal, preset: forestFarPoseQa,
        localSurfacePoint,
        patchLocalToWorld: (local) => terrainPatch.localToWorld(local),
        terrainOriginHeight: forestTerrainOriginHeight,
        getBodyUp,
        forestTileLodActive: forestTileLodQa?.enabled === true,
        applyPose(pose) {
          if (sceneClosed || !pose) return;
          cameraMode = 'free';
          if (Number.isFinite(pose.yawDeg)) {
            setFreeCameraBasisFromAngles(pose.yawDeg, pose.pitchDeg ?? freeCamPitch, pose.rollDeg ?? 0);
            if (pose.eye && Number.isFinite(pose.eye.x) && Number.isFinite(pose.eye.y) && Number.isFinite(pose.eye.z)) {
              freeCamPos.x = pose.eye.x;
              freeCamPos.y = pose.eye.y;
              freeCamPos.z = pose.eye.z;
            }
          } else {
            freeCamPos.x = pose.eye.x;
            freeCamPos.y = pose.eye.y;
            freeCamPos.z = pose.eye.z;
            freeCamForward = { ...pose.forward };
            freeCamRight = { ...pose.right };
            freeCamUp = { ...pose.up };
            syncFreeCameraAngles();
          }
          freeCamVel.x = freeCamVel.y = freeCamVel.z = 0;
          if (Number.isFinite(pose.fovDeg)) {
            fov = pose.fovDeg;
            fovSlider.value = String(fov);
          }
          updateCameraModeToggle();
          forceResetAccumulation = true;
          motionHistory?.resetAll();
        },
        getRenderedCamera() {
          return window.EngineForestLodQa.readRenderedCameraEvidence({
            eye: freeCamPos,
            forward: freeCamForward,
            right: freeCamRight,
            up: freeCamUp,
            fovDeg: fov,
            cameraMode,
          });
        },
      });
      if (forestFarPoseInstall?.ok === false) {
        console.warn(`[forestFarPoseQa] disabled: ${forestFarPoseInstall.reason}`);
      }
    }
    const geographicView = sceneMode !== 'lab-room'
      ? window.EngineGeographicView.create(location.search, window.EngineWorld, gravityBody) : null;
    if (geographicView) applyGeographicFreeCamera(geographicView);
    if (sceneMode === 'earth') window.EngineGeographicCameraQA?.install({
      location, document, signal: sceneLifetime.signal,
      apply({ lat, lon, height }) {
        if (sceneClosed) return;
        const query = new URLSearchParams({ geoLat: String(lat), geoLon: String(lon), geoHeight: String(height) });
        applyGeographicFreeCamera(window.EngineGeographicView.create('?' + query, window.EngineWorld, gravityBody));
        scheduleSceneFrame();
      },
      getStats() {
        return { camera: planetCameraRelief?.stats() ?? null,
          packetVersion: planetCameraRelief?.viewSurface()?.packet?.[0] ?? null,
          source: rhi?.getReliefSourceStatus?.() ?? null };
      },
    });
    await bootRunStep('Boot · ready');
    if (sceneClosed) return;
    setBootLoaderVisible(false);
    scheduleSceneFrame();
  } catch (error) {
    if (sceneClosed) return;
    window.EngineBootProgress?.setBootProgress(0, 'Boot failed', String(error?.message || error));
    console.error(error);
    terrainActivation.status = terrainActivation.status === 'ready' ? 'error' : terrainActivation.status;
    if (!terrainActivation.error) terrainActivation.error = String(error?.message || error);
    updateTerrainDebugHud();
  }
}

window.__glBrowserAppBoot = () => (bootPromise ??= boot());
const revealScene = () => {
  window.EngineSceneMenu?.hide();
  const backBtn = document.getElementById('backToMenuBtn');
  if (backBtn) backBtn.classList.remove('hidden');
};
if (document.readyState === 'loading') {
  listenScene(document, 'DOMContentLoaded', revealScene, { once: true });
} else revealScene();
scope.ready = window.EngineBrowserHost.createWebHost().bootApp();
return scope;
}
window.EngineBrowserSceneHost = window.EngineBrowserHost.createSceneHost(
  createSceneScope, () => window.EngineSceneMenu?.whenIdle(),
);
window.EngineBrowserSceneHost.start().catch(error => console.error('Scene startup failed:', error));
})();
