(function () {
  const GBUF_FORMAT = 'rgba16float';

  function createRayProGBufferCommonWGSL() {
    return `
fn packHitFlags(hit: Hit) -> f32 {
  return hit.isGravityBody + hit.isCharacter * 2.0 + hit.isRing * 4.0;
}

fn unpackHitFlags(flags: f32) -> vec3f {
  let f = flags + 0.01;
  return vec3f(
    select(0.0, 1.0, f32(i32(f) % 2) == 1),
    select(0.0, 1.0, f32(i32(f) / 2) % 2 == 1),
    select(0.0, 1.0, f32(i32(f) / 4) % 2 == 1)
  );
}

fn proPixelCoord(gid: vec3u) -> vec2i {
  return vec2i(i32(gid.x), i32(gid.y));
}

fn proScreenUv(pixel: vec2i, dims: vec2u) -> vec2f {
  var frag = vec2f(f32(pixel.x) + 0.5, f32(pixel.y) + 0.5);
  frag.x = frag.x - uEyeOffsetX();
  var baseUv = (frag - 0.5 * uResolution()) / uResolution().y;
  baseUv.y = -baseUv.y;
  return baseUv;
}

fn proCameraRay(baseUv: vec2f, lensDisk: vec2f, dofOn: f32) -> vec3f {
  let forward = uCamForward();
  let right = uCamRight();
  let up = uCamUp();
  let fovScale = tan(radians(uFov()) * 0.5);
  let rdIdeal = normalize(forward + baseUv.x * fovScale * right + baseUv.y * fovScale * up);
  var camPos = uCamPos();
  var rd = rdIdeal;
  if (dofOn > 0.5 && uAperture() > 0.0001) {
    let lensRadius = uAperture() * 0.5;
    let lensOffset = (right * lensDisk.x + up * lensDisk.y) * lensRadius;
    camPos = uCamPos() + lensOffset;
    let focusPoint = uCamPos() + rdIdeal * uFocusDist();
    rd = normalize(focusPoint - camPos);
  }
  return rd;
}

fn proCameraPos(baseUv: vec2f, lensDisk: vec2f, dofOn: f32) -> vec3f {
  let right = uCamRight();
  let up = uCamUp();
  var camPos = uCamPos();
  if (dofOn > 0.5 && uAperture() > 0.0001) {
    let lensRadius = uAperture() * 0.5;
    let lensOffset = (right * lensDisk.x + up * lensDisk.y) * lensRadius;
    camPos = uCamPos() + lensOffset;
  }
  return camPos;
}
`;
  }

  function createRayProGBufferStoreWGSL() {
    return `
fn storePrimaryHit(pixel: vec2i, hit: Hit) {
  textureStore(gbufHit0, pixel, vec4f(hit.normal, hit.t));
  textureStore(gbufHit1, pixel, vec4f(hit.color, hit.reflectivity));
  textureStore(gbufHit2, pixel, vec4f(hit.roughness, hit.emission, packHitFlags(hit), 0.0));
  textureStore(gbufHit3, pixel, vec4f(hit.uv, 0.0, 0.0));
}
`;
  }

  function createRayProGBufferLoadWGSL() {
    return `
fn loadPrimaryHit(pixel: vec2i) -> Hit {
  let h0 = textureLoad(gbufHit0, pixel);
  let h1 = textureLoad(gbufHit1, pixel);
  let h2 = textureLoad(gbufHit2, pixel);
  let h3 = textureLoad(gbufHit3, pixel);
  let flags = unpackHitFlags(h2.b);
  return Hit(
    h0.w,
    h0.xyz,
    h1.xyz,
    h1.w,
    h2.r,
    h2.g,
    flags.x,
    flags.y,
    flags.z,
    h3.xy
  );
}
`;
  }

  function createRayProGBufferPrimaryWGSL() {
    return `
@group(1) @binding(0) var gbufHit0: texture_storage_2d<${GBUF_FORMAT}, write>;
@group(1) @binding(1) var gbufHit1: texture_storage_2d<${GBUF_FORMAT}, write>;
@group(1) @binding(2) var gbufHit2: texture_storage_2d<${GBUF_FORMAT}, write>;
@group(1) @binding(3) var gbufHit3: texture_storage_2d<${GBUF_FORMAT}, write>;
`;
  }

  function createRayProGBufferShadeWGSL() {
    return `
@group(1) @binding(0) var gbufHit0: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(1) var gbufHit1: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(2) var gbufHit2: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(3) var gbufHit3: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(4) var litColor: texture_storage_2d<${GBUF_FORMAT}, write>;
`;
  }

  function createRayProGBufferEffectsWGSL() {
    return `
@group(1) @binding(0) var gbufHit0: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(1) var gbufHit1: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(2) var gbufHit2: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(3) var gbufHit3: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(4) var litColor: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(5) var fxColor: texture_storage_2d<${GBUF_FORMAT}, write>;
`;
  }

  function createRayProGBufferEffectsReflectWGSL() {
    return `
@group(1) @binding(0) var gbufHit0: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(1) var gbufHit1: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(2) var gbufHit2: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(3) var gbufHit3: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(4) var litColor: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(8) var fxScratch: texture_storage_2d<${GBUF_FORMAT}, write>;
`;
  }

  function createRayProGBufferEffectsAtmosWGSL() {
    return `
@group(1) @binding(0) var gbufHit0: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(1) var gbufHit1: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(2) var gbufHit2: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(3) var gbufHit3: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(5) var fxColor: texture_storage_2d<${GBUF_FORMAT}, write>;
@group(1) @binding(9) var fxTemp: texture_storage_2d<${GBUF_FORMAT}, read>;
`;
  }

  function createRayProGBufferGlassWGSL() {
    return `
@group(1) @binding(0) var gbufHit0: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(1) var gbufHit1: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(2) var gbufHit2: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(3) var gbufHit3: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(4) var litColor: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(8) var fxScratch: texture_storage_2d<${GBUF_FORMAT}, write>;
`;
  }

  function createRayProGBufferSpecularWGSL() {
    return `
@group(1) @binding(0) var gbufHit0: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(1) var gbufHit1: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(2) var gbufHit2: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(3) var gbufHit3: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(4) var litColor: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(8) var fxScratch: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(9) var fxTemp: texture_storage_2d<${GBUF_FORMAT}, write>;
`;
  }

  function createRayProGBufferGlossyWGSL() {
    return `
@group(1) @binding(0) var gbufHit0: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(1) var gbufHit1: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(2) var gbufHit2: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(3) var gbufHit3: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(8) var fxScratch: texture_storage_2d<${GBUF_FORMAT}, write>;
@group(1) @binding(9) var fxTemp: texture_storage_2d<${GBUF_FORMAT}, read>;
`;
  }

  function createRayProGBufferIndirectWGSL() {
    return `
@group(1) @binding(0) var gbufHit0: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(1) var gbufHit1: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(2) var gbufHit2: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(3) var gbufHit3: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(8) var fxScratch: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(9) var fxTemp: texture_storage_2d<${GBUF_FORMAT}, write>;
`;
  }

  function createRayProGBufferFinishWGSL() {
    return `
@group(1) @binding(0) var gbufHit0: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(1) var gbufHit1: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(2) var gbufHit2: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(3) var gbufHit3: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(5) var fxColor: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(6) var sceneOut: texture_storage_2d<rgba8unorm, write>;
@group(1) @binding(7) var focusOut: texture_storage_2d<rgba16float, write>;
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createRayProGBufferCommonWGSL,
    createRayProGBufferStoreWGSL,
    createRayProGBufferLoadWGSL,
    createRayProGBufferPrimaryWGSL,
    createRayProGBufferShadeWGSL,
    createRayProGBufferEffectsWGSL,
    createRayProGBufferEffectsReflectWGSL,
    createRayProGBufferGlassWGSL,
    createRayProGBufferSpecularWGSL,
    createRayProGBufferGlossyWGSL,
    createRayProGBufferIndirectWGSL,
    createRayProGBufferEffectsAtmosWGSL,
    createRayProGBufferFinishWGSL,
  });
})();
