import { createPixelApertureVisibility } from './aperture-pixel-transport.mjs';

export const APERTURE_PRIMARY_TILE_DECLARATION = '@group(3) @binding(0) var<uniform> qaAperturePrimaryTile: vec4u;\n';
export const APERTURE_PRIMARY_TILE_GUARD = `
  let qaTileOrigin = qaAperturePrimaryTile.xy;
  let qaTileExtent = qaAperturePrimaryTile.zw;
  if (any(qaTileExtent == vec2u(0u)) || any(gid.xy >= qaTileExtent)) { return; }
  let qaTileViewSize = vec2u(uResolution());
  if (any(qaTileOrigin > qaTileViewSize)) { return; }
  if (any(qaTileExtent > qaTileViewSize - qaTileOrigin)) { return; }
  let qaApertureGlobalGid = vec3u(qaTileOrigin + gid.xy, gid.z);
`;

/** Returns optional WGSL only. Primary targets and demand remain full-view;
 * dispatch ceil(tile extent / 8). The host owns exclusive optical primary state,
 * immutable sample/frame uniforms, and ordering before the tiled shade stages.
 * The 16B tile has the glass-tile field order, but lives at primary group3 b0. */
export function createTiledAperturePrimary({ h, params, source } = {}) {
  const canonical = createPixelApertureVisibility({ h, params });
  if (source !== undefined && source !== canonical) throw Error('Tiled optical primary canonical source drift');
  if (h.opticalLensStateABI?.quantizedBeforeTrace !== true
      || !canonical.includes('fn apertureQuantizedStateLens('))
    throw Error('Tiled optical primary requires stored-lens visibility');
  const selector = h.window.EngineWgslModuleSelector;
  if (/\bqaAperture|\bqaTile|@group\s*\(\s*3\s*\)/.test(selector.maskStageComments(canonical)))
    throw Error('Tiled optical primary namespace/group collision');
  const entry = h.window.EngineDirectTransportBuilder.functionRange(canonical, 'apertureVisibilityMain').text;
  const signature = 'fn apertureVisibilityMain(@builtin(global_invocation_id) gid: vec3u) {';
  if (!entry.startsWith(signature) || entry.split(signature).length !== 2)
    throw Error('Optical primary entry signature drift');
  const body = entry.slice(signature.length);
  const updated = signature + APERTURE_PRIMARY_TILE_GUARD + body.replace(/\bgid\b/g, 'qaApertureGlobalGid');
  return APERTURE_PRIMARY_TILE_DECLARATION + canonical.replace(entry, updated);
}
