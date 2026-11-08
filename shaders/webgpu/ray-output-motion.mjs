import { withRayPrimaryGBuffer } from './ray-primary-gbuffer.mjs';

/** Ray primaries store roughness/emission in Hit2.xy, not raster velocity.
 * Borrow actual central surface correspondence without changing radiance or
 * the ordinary reactive/history policy. No runtime route is enabled here. */
export function createRayOutputMotionWGSL({ h, params, pass } = {}) {
  const entries = { focusMetadata: 'focusMetadataMain', outputResolved: 'outputMain', outputResolvedReactive: 'outputMain' };
  const entry = Object.hasOwn(entries, pass) ? entries[pass] : undefined;
  if (!entry || params?.worldGeometry !== false || params?.primaryWater !== false
      || params?.cloudTransport !== false || params?.primarySkyDeferred !== false
      || typeof params?.lineLighting !== 'boolean') throw Error('Explicit dry ray output/motion profile required');
  if (!h.rayPrimaryData) h = withRayPrimaryGBuffer(h);
  let source = h.manifest.buildRayPassWGSL(h.ray, pass, params);
  if (/rayOutputMotion|@group\s*\(\s*2\s*\)/.test(source)) throw Error('Ray output motion binding collision');
  const range = h.builder.functionRange(source, 'proStoreFocus').text;
  const before = '  let characterMotion = textureLoad(gbufHit2, pixel).xy;';
  if (range.split(before).length !== 2) throw Error('Canonical focus motion load changed');
  source = source.replace(range, range.replace(before,
    '  let characterMotion = textureLoad(rayOutputMotion, pixel, 0).xy;'));
  return h.window.EngineWgslModuleSelector.selectStageModuleSource(
    '@group(2) @binding(0) var rayOutputMotion: texture_2d<f32>;\n' + source, entry);
}
