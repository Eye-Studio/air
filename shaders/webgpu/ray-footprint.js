/**
 * Shared ray-footprint / ray-cone foundation (browser + native).
 *
 * Units (full-width convention):
 *   width  — world meters across one projected pixel footprint (full diameter)
 *   spread — dimensionless d(width)/d(distance) = 2*tan(fovY/2)/resY
 *
 * Primary: width=0 at the ray origin; advance width += distance * spread.
 * Planar perfect reflection preserves width and spread (no camera-distance reset).
 * This is a conservative isotropic ray cone, not Igehy-style optical differentials.
 * Curved surfaces / refraction magnification are intentionally unsupported here.
 */
(function () {
  const EPS = 1e-8;
  const GRAZE_MIN = 0.08;

  function finiteOr(value, fallback) {
    return Number.isFinite(value) && Math.abs(value) < 1e30 ? value : fallback;
  }

  function clampNonNeg(value) {
    const v = finiteOr(value, 0);
    return v > 0 ? v : 0;
  }

  /** Full-width angular spread (dimensionless). fovYRadians must be radians. */
  function rayPrimaryAngularSpread(fovYRadians, resolutionY) {
    const resY = Math.max(finiteOr(resolutionY, 0), 1);
    const half = 0.5 * finiteOr(fovYRadians, 0);
    if (!(half > 0 && half < Math.PI / 2)) return 0;
    return (2 * Math.tan(half)) / resY;
  }

  function rayPrimaryCone(spread) {
    return { width: 0, spread: clampNonNeg(spread) };
  }

  function rayAdvanceCone(cone, distance) {
    const width = clampNonNeg(cone?.width);
    const spread = clampNonNeg(cone?.spread);
    const d = clampNonNeg(distance);
    return { width: clampNonNeg(width + d * spread), spread };
  }

  /** Planar perfect reflection: preserve width and spread. */
  function rayPlanarReflectCone(cone) {
    return {
      width: clampNonNeg(cone?.width),
      spread: clampNonNeg(cone?.spread),
    };
  }

  function rayGrazeFactor(ndotv) {
    const a = Math.abs(finiteOr(ndotv, 0));
    return 1 / Math.max(a, GRAZE_MIN);
  }

  /** Project full-width cone onto a surface; graze enlarges the footprint. */
  function rayProjectedFootprint(width, ndotv) {
    return clampNonNeg(width) * rayGrazeFactor(ndotv);
  }

  function rayFootprintUv(footprintWorld, uvPerMeterU, uvPerMeterV) {
    const w = clampNonNeg(footprintWorld);
    return {
      u: Math.abs(finiteOr(uvPerMeterU, 0)) * w,
      v: Math.abs(finiteOr(uvPerMeterV, 0)) * w,
    };
  }

  function rayFootprintTexels(footprintUv, texWidth, texHeight) {
    const tw = Math.max(finiteOr(texWidth, 0), 1);
    const th = Math.max(finiteOr(texHeight, 0), 1);
    return {
      u: Math.abs(finiteOr(footprintUv?.u, 0)) * tw,
      v: Math.abs(finiteOr(footprintUv?.v, 0)) * th,
    };
  }

  /** Conservative isotropic LOD from anisotropic texel spans (max axis). */
  function rayLodFromTexels(texelsU, texelsV) {
    const du = Math.abs(finiteOr(texelsU, 0));
    const dv = Math.abs(finiteOr(texelsV, 0));
    return Math.max(0, Math.log2(Math.max(du, dv, EPS)));
  }

  function raySurfaceLodFromCone(cone, ndotv, uvPerMeterU, uvPerMeterV, texWidth, texHeight) {
    const footprint = rayProjectedFootprint(cone?.width, ndotv);
    const uv = rayFootprintUv(footprint, uvPerMeterU, uvPerMeterV);
    const texels = rayFootprintTexels(uv, texWidth, texHeight);
    return {
      footprint,
      uv,
      texels,
      lod: rayLodFromTexels(texels.u, texels.v),
    };
  }

  /**
   * Numerical golden cases shared with the Vulkan probe.
   * Index layout matches probeResult vec4 slots (see docs/ray-footprint-contract.md).
   */
  function rayFootprintGoldenCases() {
    const fovY = (90 * Math.PI) / 180;
    const resY = 1080;
    const spread = rayPrimaryAngularSpread(fovY, resY);
    const primary = rayPrimaryCone(spread);

    const d1 = 4;
    const d2 = 6;
    const total = d1 + d2;
    const straight = rayAdvanceCone(primary, total);
    const afterFirst = rayAdvanceCone(primary, d1);
    const reflected = rayPlanarReflectCone(afterFirst);
    const afterSecond = rayAdvanceCone(reflected, d2);

    const near = raySurfaceLodFromCone(rayAdvanceCone(primary, 1), 1, 1, 1, 1024, 1024);
    const far = raySurfaceLodFromCone(rayAdvanceCone(primary, 64), 1, 1, 1, 1024, 1024);
    const graze = raySurfaceLodFromCone(rayAdvanceCone(primary, 64), 0.05, 1, 1, 1024, 1024);
    const aniso = raySurfaceLodFromCone(
      rayAdvanceCone(primary, 8),
      1,
      2,
      0.25,
      2048,
      512
    );
    const narrow = raySurfaceLodFromCone(
      rayAdvanceCone(primary, 8),
      1,
      0.05,
      1,
      64,
      4096
    );
    const origin = raySurfaceLodFromCone(primary, 1, 1, 1, 1024, 1024);

    return {
      fovYRadians: fovY,
      resolutionY: resY,
      spread,
      cases: [
        {
          id: 0,
          name: 'origin-zero-width-nonzero-spread',
          expected: [primary.width, primary.spread, origin.lod, origin.footprint],
        },
        {
          id: 1,
          name: 'primary-straight-total',
          expected: [straight.width, straight.spread, total * spread, 0],
        },
        {
          id: 2,
          name: 'segmented-planar-reflection',
          expected: [afterSecond.width, afterSecond.spread, straight.width, afterFirst.width],
        },
        {
          id: 3,
          name: 'near-far-graze-lod',
          expected: [near.lod, far.lod, graze.lod, far.footprint],
        },
        {
          id: 4,
          name: 'anisotropic-face-texels',
          expected: [aniso.texels.u, aniso.texels.v, aniso.lod, aniso.uv.u],
        },
        {
          id: 5,
          name: 'narrow-dimension-lod',
          expected: [narrow.texels.u, narrow.texels.v, narrow.lod, narrow.uv.v],
        },
      ],
    };
  }

  function createRayFootprintWGSL() {
    return `
// Ray footprint / cone foundation. Explicit args only; no camera uniform reads.
// Full-width convention: width in world meters; spread = 2*tan(fovY/2)/resY.
// Conservative isotropic cone only. Curved/refraction Jacobians are unsupported.

struct RayCone {
  width: f32,
  spread: f32,
}

const RAY_FOOTPRINT_EPS: f32 = 1.0e-8;
const RAY_FOOTPRINT_GRAZE_MIN: f32 = 0.08;

fn rayFootprintFiniteOr(value: f32, fallback: f32) -> f32 {
  // WGSL has no isfinite; reject NaN and huge non-finite magnitudes.
  return select(fallback, value, (value == value) && (abs(value) < 1.0e30));
}

fn rayFootprintNonNeg(value: f32) -> f32 {
  let v = rayFootprintFiniteOr(value, 0.0);
  return max(v, 0.0);
}

fn rayPrimaryAngularSpread(fovYRadians: f32, resolutionY: f32) -> f32 {
  let resY = max(rayFootprintFiniteOr(resolutionY, 0.0), 1.0);
  let half = 0.5 * rayFootprintFiniteOr(fovYRadians, 0.0);
  if (half <= 0.0 || half >= 1.5707963267948966) {
    return 0.0;
  }
  return 2.0 * tan(half) / resY;
}

fn rayPrimaryCone(spread: f32) -> RayCone {
  return RayCone(0.0, rayFootprintNonNeg(spread));
}

fn rayAdvanceCone(cone: RayCone, distance: f32) -> RayCone {
  let width = rayFootprintNonNeg(cone.width);
  let spread = rayFootprintNonNeg(cone.spread);
  let d = rayFootprintNonNeg(distance);
  return RayCone(rayFootprintNonNeg(width + d * spread), spread);
}

fn rayPlanarReflectCone(cone: RayCone) -> RayCone {
  return RayCone(rayFootprintNonNeg(cone.width), rayFootprintNonNeg(cone.spread));
}

fn rayGrazeFactor(ndotv: f32) -> f32 {
  return 1.0 / max(abs(rayFootprintFiniteOr(ndotv, 0.0)), RAY_FOOTPRINT_GRAZE_MIN);
}

fn rayProjectedFootprint(width: f32, ndotv: f32) -> f32 {
  return rayFootprintNonNeg(width) * rayGrazeFactor(ndotv);
}

fn rayFootprintUv(footprintWorld: f32, uvPerMeter: vec2f) -> vec2f {
  let w = rayFootprintNonNeg(footprintWorld);
  let uv = vec2f(rayFootprintFiniteOr(uvPerMeter.x, 0.0), rayFootprintFiniteOr(uvPerMeter.y, 0.0));
  return abs(uv) * w;
}

fn rayFootprintTexels(footprintUv: vec2f, texSize: vec2f) -> vec2f {
  let uv = vec2f(rayFootprintFiniteOr(footprintUv.x, 0.0), rayFootprintFiniteOr(footprintUv.y, 0.0));
  let size = vec2f(rayFootprintFiniteOr(texSize.x, 0.0), rayFootprintFiniteOr(texSize.y, 0.0));
  return abs(uv) * max(size, vec2f(1.0));
}

fn rayLodFromTexels(texels: vec2f) -> f32 {
  let safe = vec2f(rayFootprintFiniteOr(texels.x, 0.0), rayFootprintFiniteOr(texels.y, 0.0));
  return max(0.0, log2(max(max(abs(safe.x), abs(safe.y)), RAY_FOOTPRINT_EPS)));
}

fn raySurfaceLodFromCone(cone: RayCone, ndotv: f32, uvPerMeter: vec2f, texSize: vec2f) -> f32 {
  let footprint = rayProjectedFootprint(cone.width, ndotv);
  let uv = rayFootprintUv(footprint, uvPerMeter);
  return rayLodFromTexels(rayFootprintTexels(uv, texSize));
}

// Curved / refraction optical magnification requires a validated Jacobian.
// Do not invent a sphere or dielectric scale here; leave integration open.
fn rayCurvedRefractionUnsupported() -> bool {
  return true;
}
`;
  }

  const api = {
    rayPrimaryAngularSpread,
    rayPrimaryCone,
    rayAdvanceCone,
    rayPlanarReflectCone,
    rayGrazeFactor,
    rayProjectedFootprint,
    rayFootprintUv,
    rayFootprintTexels,
    rayLodFromTexels,
    raySurfaceLodFromCone,
    rayFootprintGoldenCases,
    createRayFootprintWGSL,
    FULL_WIDTH_CONVENTION: true,
    HALF_WIDTH_SPREAD_SCALE: 0.5,
    CURVED_REFRACTION: 'unsupported',
  };

  if (typeof window !== 'undefined') {
    window.EngineRayFootprint = api;
    window.EngineShaderChunks = window.EngineShaderChunks || {};
    window.EngineShaderChunks.webgpuRay = Object.assign(
      window.EngineShaderChunks.webgpuRay || {},
      { createRayFootprintWGSL }
    );
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
