(function () {
  const GBUF_FORMAT = 'rgba16float';
  const HIT_FORMAT = 'rgba32float'; // Normal and metric distance must survive reconstruction.

  function createRayProGBufferCommonWGSL() {
    return `
fn packHitFlags(hit: Hit) -> f32 {
  return hit.isGravityBody + hit.isCharacter * 2.0 + hit.isRing * 4.0 + hit.isWater * 8.0;
}

// Effects alpha is half precision: store log-distance, never raw orbital meters.
// Legacy path metadata only: atmospheric integration must read full-precision hit0.
fn packAtmosphereDistance(distance: f32) -> f32 {
  return select(log2(1.0 + max(distance, 0.0)), -1.0, distance < 0.0);
}

fn unpackAtmosphereDistance(encoded: f32) -> f32 {
  return select(exp2(max(encoded, 0.0)) - 1.0, -1.0, encoded < 0.0);
}

fn unpackHitFlags(flags: f32) -> vec4f {
  let f = flags + 0.01;
  return vec4f(
    select(0.0, 1.0, f32(i32(f) % 2) == 1),
    select(0.0, 1.0, f32(i32(f) / 2) % 2 == 1),
    select(0.0, 1.0, f32(i32(f) / 4) % 2 == 1),
    select(0.0, 1.0, f32(i32(f) / 8) % 2 == 1)
  );
}

fn proPixelCoord(gid: vec3u) -> vec2i {
  // gid is local to the active view rectangle (dispatch sized to view W/H).
  // Reject partial-workgroup threads; u32(-1) fails existing dims early-outs.
  let local = vec2i(i32(gid.x), i32(gid.y));
  if (u32(local.x) >= u32(uResolution().x) || u32(local.y) >= u32(uResolution().y)) {
    return vec2i(-1, -1);
  }
  // Shared-target pixel. Native mono keeps uEyeOffsetX()==0.
  return local + vec2i(i32(uEyeOffsetX()), 0);
}

fn proScreenUv(pixel: vec2i, dims: vec2u) -> vec2f {
  var frag = vec2f(f32(pixel.x) + 0.5, f32(pixel.y) + 0.5);
  frag.x = frag.x - uEyeOffsetX();
  var baseUv = (frag - 0.5 * uResolution()) / uResolution().y;
  baseUv.y = -baseUv.y;
  let coverage = coverageSampleFramebufferOffset(u.orbitalDetail.w);
  if (u.orbitalDetail.w != 0.0) {
    let resY = uResolution().y;
    baseUv.x = baseUv.x + coverage.x / resY;
    // Native strips the canvas Y flip above; this is framebuffer sample dy.
    baseUv.y = baseUv.y + coverage.y * u.prevCamRight.w / resY;
  }
  return baseUv;
}

fn proPrimaryRayDirection(baseUv: vec2f) -> vec3f {
  let tangents = uEyeProjectionTangents();
  let legacy = max(abs(tangents.x), max(abs(tangents.y), max(abs(tangents.z), abs(tangents.w)))) < 1.0e-8;
  if (legacy) {
    let fovScale = tan(radians(uFov()) * 0.5);
    return normalize(uCamForward() + baseUv.x * fovScale * uCamRight() + baseUv.y * fovScale * uCamUp());
  }
  let res = uResolution();
  let u = baseUv.x * (res.y / res.x) + 0.5;
  let v = 0.5 - baseUv.y;
  let x = tangents.x + u * (tangents.y - tangents.x);
  let y = tangents.w - v * (tangents.w - tangents.z);
  return normalize(uCamForward() + x * uCamRight() + y * uCamUp());
}

fn proOpticsSampleUv(baseUv: vec2f, sampleIndex: i32, sampleCount: i32) -> vec2f {
  // A single sample owns the pixel center, not the first corner of the AA set.
  if (sampleCount == 1) { return baseUv; }
  let offsets = array<vec2f, 4>(
    vec2f(-0.25, -0.25), vec2f(0.25, -0.25), vec2f(-0.25, 0.25), vec2f(0.25, 0.25)
  );
  return baseUv + offsets[sampleIndex] / uResolution().y;
}

fn proCameraRay(baseUv: vec2f, lensDisk: vec2f, dofOn: f32) -> vec3f {
  let forward = uCamForward();
  let right = uCamRight();
  let up = uCamUp();
  let rdIdeal = proPrimaryRayDirection(baseUv);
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
  // gbufHit2.a carries authoritative sphereId (-1 non-sphere).
  textureStore(gbufHit2, pixel, vec4f(hit.roughness, hit.emission, packHitFlags(hit), hit.sphereId));
  textureStore(gbufHit3, pixel, vec4f(hit.uv, 0.0, 0.0));
}
`;
  }

  function createRayProGBufferLoadWGSL() {
    return `
fn proRasterRigidFlag(flags: f32) -> bool {
  return (i32(flags + 0.01) & 64) != 0;
}
fn loadPrimaryHit(pixel: vec2i) -> Hit {
  let h0 = textureLoad(gbufHit0, pixel);
  let h1 = textureLoad(gbufHit1, pixel);
  let h2 = textureLoad(gbufHit2, pixel);
  let h3 = textureLoad(gbufHit3, pixel);
  let flags = unpackHitFlags(h2.b);
  let rigid = proRasterRigidFlag(h2.b);
  return Hit(
    h0.w,
    h0.xyz,
    select(h1.xyz, vec3f(1.0), rigid),
    select(h1.w, 0.04, rigid),
    select(select(h2.r, 1.0, flags.y > 0.5), clamp(-h2.a - 2.0, 0.04, 1.0), rigid),
    select(select(h2.g, 0.0, flags.y > 0.5), 0.0, rigid),
    flags.x,
    flags.y,
    flags.z,
    flags.w,
    select(h3.xy, vec2f(0.0), rigid),
    select(h2.a, -1.0, rigid)
  );
}
`;
  }

  function createRayProGBufferPrimaryWGSL() {
    return `
@group(1) @binding(0) var gbufHit0: texture_storage_2d<${HIT_FORMAT}, write>;
@group(1) @binding(1) var gbufHit1: texture_storage_2d<${GBUF_FORMAT}, write>;
@group(1) @binding(2) var gbufHit2: texture_storage_2d<${GBUF_FORMAT}, write>;
@group(1) @binding(3) var gbufHit3: texture_storage_2d<${GBUF_FORMAT}, write>;
`;
  }

  function createRayProGBufferShadeWGSL() {
    return `
@group(1) @binding(0) var gbufHit0: texture_storage_2d<${HIT_FORMAT}, read>;
@group(1) @binding(1) var gbufHit1: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(2) var gbufHit2: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(3) var gbufHit3: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(4) var litColor: texture_storage_2d<${GBUF_FORMAT}, write>;
`;
  }

  function createRayProGBufferEffectsWGSL() {
    return `
@group(1) @binding(0) var gbufHit0: texture_storage_2d<${HIT_FORMAT}, read>;
@group(1) @binding(1) var gbufHit1: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(2) var gbufHit2: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(3) var gbufHit3: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(4) var litColor: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(5) var fxColor: texture_storage_2d<${GBUF_FORMAT}, write>;
`;
  }

  function createRayProGBufferEffectsReflectWGSL() {
    return `
@group(1) @binding(0) var gbufHit0: texture_storage_2d<${HIT_FORMAT}, read>;
@group(1) @binding(1) var gbufHit1: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(2) var gbufHit2: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(3) var gbufHit3: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(4) var litColor: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(8) var fxScratch: texture_storage_2d<${GBUF_FORMAT}, write>;
`;
  }

  function createRayProGBufferEffectsAtmosWGSL() {
    return `
@group(1) @binding(0) var gbufHit0: texture_storage_2d<${HIT_FORMAT}, read>;
@group(1) @binding(1) var gbufHit1: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(2) var gbufHit2: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(3) var gbufHit3: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(5) var fxColor: texture_storage_2d<${GBUF_FORMAT}, write>;
@group(1) @binding(9) var fxTemp: texture_storage_2d<${GBUF_FORMAT}, read>;
`;
  }

  function createRayProGBufferGlassWGSL() {
    return `
@group(1) @binding(0) var gbufHit0: texture_storage_2d<${HIT_FORMAT}, read>;
@group(1) @binding(1) var gbufHit1: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(2) var gbufHit2: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(3) var gbufHit3: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(4) var litColor: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(8) var fxScratch: texture_storage_2d<${GBUF_FORMAT}, write>;
`;
  }

  function createRayProGBufferSpecularWGSL() {
    return `
@group(1) @binding(0) var gbufHit0: texture_storage_2d<${HIT_FORMAT}, read>;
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
@group(1) @binding(0) var gbufHit0: texture_storage_2d<${HIT_FORMAT}, read>;
@group(1) @binding(1) var gbufHit1: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(2) var gbufHit2: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(3) var gbufHit3: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(8) var fxScratch: texture_storage_2d<${GBUF_FORMAT}, write>;
@group(1) @binding(9) var fxTemp: texture_storage_2d<${GBUF_FORMAT}, read>;
`;
  }

  function createRayProGBufferIndirectWGSL() {
    return `
@group(1) @binding(0) var gbufHit0: texture_storage_2d<${HIT_FORMAT}, read>;
@group(1) @binding(1) var gbufHit1: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(2) var gbufHit2: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(3) var gbufHit3: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(8) var fxScratch: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(9) var fxTemp: texture_storage_2d<${GBUF_FORMAT}, write>;
`;
  }

  function createRayProGBufferFinishWGSL() {
    return `
@group(1) @binding(0) var gbufHit0: texture_storage_2d<${HIT_FORMAT}, read>;
@group(1) @binding(1) var gbufHit1: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(2) var gbufHit2: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(3) var gbufHit3: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(5) var fxColor: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(6) var sceneOut: texture_storage_2d<rgba16float, write>;
@group(1) @binding(7) var focusOut: texture_storage_2d<rgba16float, write>;
`;
  }

  function createRayProGBufferFocusWGSL() {
    return `
@group(1) @binding(0) var gbufHit0: texture_storage_2d<${HIT_FORMAT}, read>;
@group(1) @binding(1) var gbufHit1: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(2) var gbufHit2: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(3) var gbufHit3: texture_storage_2d<${GBUF_FORMAT}, read>;
@group(1) @binding(7) var focusOut: texture_storage_2d<${GBUF_FORMAT}, write>;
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
    createRayProGBufferFocusWGSL,
  });
})();
