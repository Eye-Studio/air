import { extractUniqueFunction } from '../water/wgsl-function-source.mjs';
import { maskWgslComments } from './wgsl-reachable-functions.mjs';

const CLOUDS = `  if (allowClouds > 0.5) {
    let clouds = integrateClouds(rd, -1.0);
    sky = sky * (1.0 - clouds.a) + clouds.rgb;
  }
`;
const MARCH = '  let atmosphere = integrateAtmosphere(rd, -1.0);';
const CACHED_MARCH = `  var atmosphere: vec4f;
  if (primaryView) { atmosphere = primaryAtmosphereScattering(rd); }
  else { atmosphere = integrateAtmosphere(rd, -1.0); }`;

function replaceExact(source, seam, replacement, count = 1) {
  if (source.split(seam).length - 1 !== count) {
    throw Error(`world background: changed canonical seam ${seam}`);
  }
  return source.split(seam).join(replacement);
}

// Whole-function drift guards complement the exact replacement seams. These
// fingerprints are not an asset/security hash; changes require a source review.
function canonical(source, name, length, fingerprint) {
  const text = extractUniqueFunction(source, name);
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619) >>> 0;
  if (text.length !== length || hash !== fingerprint) {
    throw Error(`world background: changed canonical ${name}`);
  }
  return text;
}

function originVariant(source, name, nextName, args, count, length, fingerprint) {
  let text = canonical(source, name, length, fingerprint);
  text = replaceExact(text, `fn ${name}(`, `fn ${nextName}(origin: vec3f, `);
  text = replaceExact(text, 'uCamPos()', 'origin', count);
  if (!text.startsWith(`fn ${nextName}(origin: vec3f, ${args})`)) {
    throw Error(`world background: changed ${name} arguments`);
  }
  return text;
}

/**
 * Function additions ONLY: append to the supplied water-disabled canonical base,
 * then select the consumer entrypoint. An optional selector validates dependencies
 * but its selected module is never returned (it would duplicate base declarations).
 * origin uses canonical renderer coordinates/distance units; rd is normalized.
 * Returns canonical linear HDR RGB, with clouds OFF just like getSkyColor(rd).
 * Call only after a true scene MISS, not a finite-range miss or water clearance.
 * No resources/ABI are added; canonical dependencies retain their scene bindings.
 * Canonical shell/height helpers still use the camera's compensated altitude as a
 * precision reference, NOT as the ray origin. Do not replace that reference math
 * with length(origin - bodyCenter) - radius: it loses near-ground precision.
 */
export function createWorldBackgroundSource(base, select) {
  if (typeof base !== 'string' || !base.trim() || (select !== undefined && typeof select !== 'function')) {
    throw TypeError('world background: canonical source and selector required');
  }
  if (!maskWgslComments(base).includes('fn waterEnabled() -> bool { return false; }')) {
    throw Error('world background: requires surfaceWater:false canonical source');
  }
  const atmosphere = originVariant(base, 'integrateAtmosphere', 'integrateAtmosphereFrom',
    'rd: vec3f, maxDist: f32', 4, 2028, 0x35eebd2e);
  const bodySun = originVariant(base, 'sunVisibilityFromCamera', 'sunVisibilityFromOrigin',
    'sunDir: vec3f', 1, 601, 0x79cc050d);
  const sceneSun = originVariant(base, 'sunVisibilityFromScene', 'sunVisibilityFromSceneOrigin',
    'sunDir: vec3f', 2, 913, 0x4f335274);

  let sky = extractUniqueFunction(base, 'getSkyColorInternal');
  if (sky.includes('primaryView: bool')) {
    sky = replaceExact(sky, ', primaryView: bool)', ')');
    sky = replaceExact(sky, CACHED_MARCH, MARCH);
  }
  // Both canonical clouds-capability variants have the same secondary policy.
  if (!sky.includes(CLOUDS)) {
    sky = replaceExact(sky, '  sky = sky + orbitalRingSkyGlow', CLOUDS + '  sky = sky + orbitalRingSkyGlow');
  }
  sky = canonical(sky, 'getSkyColorInternal', 3627, 0xe32624c4);
  sky = replaceExact(sky, 'fn getSkyColorInternal(rd: vec3f, allowClouds: f32)',
    'fn worldBackgroundRadiance(origin: vec3f, rd: vec3f)');
  sky = replaceExact(sky, CLOUDS, '');
  // Remove only image-formation glare and dead camera-height bookkeeping.
  const removeBetween = (start, end) => {
    const a = sky.indexOf(start), b = sky.indexOf(end, a);
    if (a < 0 || b <= a) throw Error('world background: changed optics seam');
    sky = replaceExact(sky, sky.slice(a, b), '');
  };
  removeBetween('  let camHeight =', '  let atmosphereRadiusForSun =');
  removeBetween('  let sunAngle =', '  var sunViewTransmittance =');
  sky = replaceExact(sky, `  // No threshold: retain arbitrarily small nonzero disk/glare contributions.
  if (u.atmosphereParams.z > 0.5
    && (disk != 0.0 || (!(u.prevCamUp.w > 0.5) && sunGlareBase != 0.0))) {`,
  '  if (u.atmosphereParams.z > 0.5 && disk != 0.0) {');
  removeBetween('  let sunViewLuma =', '  let rawSunDisk =');
  sky = replaceExact(sky, '(disk * 12.0 + sunGlare)', '(disk * 12.0)', 2);
  sky = replaceExact(sky, 'sunVisibilityFromCamera(sunDir)', 'sunVisibilityFromOrigin(origin, sunDir)');
  sky = replaceExact(sky, 'sunVisibilityFromScene(sunDir)', 'sunVisibilityFromSceneOrigin(origin, sunDir)');
  sky = replaceExact(sky, 'integrateAtmosphere(rd, -1.0)', 'integrateAtmosphereFrom(origin, rd, -1.0)');
  sky = replaceExact(sky, 'uCamPos()', 'origin', 5);
  sky = replaceExact(sky, 'cameraSunFade', 'solarStarFade', 2);

  const addition = [atmosphere, bodySun, sceneSun, sky].join('\n');
  if (select) {
    const selected = select(base + '\n' + addition,
      'worldBackgroundRadiance', { pruneUnusedPrivateGlobals: true });
    if (typeof selected !== 'string' || !selected.includes('fn worldBackgroundRadiance(')) {
      throw Error('world background: selector must retain callable function');
    }
    if (/@(compute|vertex|fragment)\b|\bu(?:Fov|Aperture|GlowStrength)\s*\(|\b(?:sunInCameraFrame|primaryAtmosphereScattering|integrateClouds)\s*\(/.test(maskWgslComments(selected))) {
      throw Error('world background: selector retained primary optics dependencies');
    }
  }
  return addition;
}
