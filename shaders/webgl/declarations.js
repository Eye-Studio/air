(function () {
  function createDeclarationsGLSL(maxSpheres, maxBoxes, maxLineLights = 8) {
    return `
  precision highp float;

  #define MAX_SPHERES ${maxSpheres}
  #define MAX_BOXES ${maxBoxes}
  #define MAX_LINE_LIGHTS ${maxLineLights}
  const float BODY_ATMOSPHERE_THICKNESS = 100000.0;
  const float BODY_ATMOSPHERE_SCALE_HEIGHT = 8500.0;
  const float CLOUD_LAYER_BOTTOM = 1800.0;
  const float CLOUD_LAYER_TOP = 12000.0;
  const float SURFACE_RAY_BIAS = 2.0;

  uniform vec2 uResolution;
  uniform float uTime;
  uniform float uFov;
  uniform float uAperture;
  uniform float uFocusDist;
  uniform float uShowCrosshair;

  uniform float uEnableShadows;
  uniform float uShadowMethod;
  uniform float uEnableReflections;
  uniform float uEnableSmartReflections;
  uniform float uReflectionBlurMethod;
  uniform float uEnableReflectionShadows;
  uniform float uDofMode;
  uniform float uAmbientMethod;
  uniform float uRenderSolverMode;
  uniform float uExposure;
  uniform float uEnableAA;
  uniform float uFrameAlpha;
  uniform float uReflectionMaxDist;
  uniform float uProceduralMipFiltering;
  uniform vec3  uLightColor;
  uniform float uLightIntensity;
  uniform float uGlowStrength;
  uniform float uEnableLensGhosts;
  uniform float uEnableLensStreak;
  uniform float uEnableSun;
  uniform vec3  uSunDir;
  uniform float uSunIntensity;
  uniform float uSunAngularRadius;
  uniform float uEnableAtmosphere;
  uniform float uAtmosphereDensity;
  uniform float uAtmosphereThickness;
  uniform vec3  uAtmosphereColor;
  uniform vec4  uCloudLayer;
  uniform vec3  uRenderOrigin;
  uniform vec3  uPlayerLightPos;
  uniform vec3  uPlayerLightDir;
  uniform vec2  uPlayerLightSpot;
  uniform vec3  uPlayerLightColor;
  uniform float uPlayerLightIntensity;
  uniform float uPlayerLensIntensity;

  uniform vec3 uCamPos;
  uniform vec3 uBodyCenter;
  uniform float uCameraHeight;
  uniform float uGravityBodyRadius;
  uniform float uCamYaw;
  uniform float uCamPitch;
  uniform float uCamRoll;
  uniform vec3 uCamForward;
  uniform vec3 uCamRight;
  uniform vec3 uCamUp;

  uniform int   uSphereCount;
  uniform vec3  uSphereCenter[MAX_SPHERES];
  uniform float uSphereRadius[MAX_SPHERES];
  uniform vec3  uSphereColor[MAX_SPHERES];
  uniform float uSphereReflectivity[MAX_SPHERES];
  uniform float uSphereRoughness[MAX_SPHERES];
  uniform float uSphereEmission[MAX_SPHERES];
  uniform int   uBoxCount;
  uniform vec3  uBoxCenter[MAX_BOXES];
  uniform vec3  uBoxAxisX[MAX_BOXES];
  uniform vec3  uBoxAxisY[MAX_BOXES];
  uniform vec3  uBoxAxisZ[MAX_BOXES];
  uniform vec3  uBoxHalfSize[MAX_BOXES];
  uniform vec3  uBoxColor[MAX_BOXES];
  uniform vec4  uBoxMaterial[MAX_BOXES];

  uniform float uUseLabMaterials;
  uniform float uLineLightDrawGeometry;
  uniform sampler2D uLabFloorTexture;
  uniform sampler2D uLabWallTexture;
  uniform sampler2D uLabCeilingTexture;

  uniform int   uLineLightCount;
  uniform vec3  uLineLightP0[MAX_LINE_LIGHTS];
  uniform vec3  uLineLightP1[MAX_LINE_LIGHTS];
  uniform vec4  uLineLightMeta[MAX_LINE_LIGHTS];
  uniform vec3  uLineLightColor[MAX_LINE_LIGHTS];

  uniform float uEyeOffsetX;  // НОВОЕ: сдвиг по X для стерео
  uniform sampler2D uGroundTexture;
  uniform sampler2D uNightTexture;
  uniform sampler2D uTerrainTexture;
  uniform vec4 uTerrainTile;
  uniform float uUseGroundTexture;
  uniform float uSkyRotation;
  uniform vec3 uCharacterShadowCenter;
  uniform float uCharacterShadowRadius;
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgl = Object.assign(window.EngineShaderChunks.webgl || {}, { createDeclarationsGLSL });
})();
