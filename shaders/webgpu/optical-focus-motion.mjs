/** Focus metadata consumes explicit optical motion, never ray material Hit2.xy.
 * Separate reactive output must remain paired with the same sample/view. */
export function createOpticalFocusMotion({ h, params } = {}) {
  let source = h.manifest.buildRayPassWGSL(h.ray, 'focusMetadata', params);
  if (/opticalFocus|@group\s*\(\s*2\s*\)/.test(source)) throw Error('Optical focus namespace/group collision');
  const range = h.builder.functionRange, original = range(source, 'proStoreFocus').text;
  if (original !== range(h.ray.createRayFocusMetadataWGSL(), 'proStoreFocus').text) throw Error('Canonical focus metadata drift');
  const from = `  let characterMotion = textureLoad(gbufHit2, pixel).xy;
  let rigid = proRasterRigidFlag(textureLoad(gbufHit2, pixel).b);
  let velocity = surfaceMotionPixels(pixel, motionDepth, characterMotion, hit.isCharacter > 0.5 || rigid, hit.sphereId);`;
  if (original.split(from).length !== 2) throw Error('Canonical focus motion boundary drift');
  const replacement = original.replace(from, `  let opticalFocusMotion = textureLoad(opticalFocusInput, pixel, 0);
  let opticalFocusFinite = all(abs(opticalFocusMotion) <= vec4f(65504.0));
  let opticalFocusValid = opticalFocusFinite && opticalFocusMotion.z > 0.5;
  let velocity = select(vec2f(0.0), opticalFocusMotion.xy, opticalFocusValid);
  let opticalFocusUnsafe = !opticalFocusValid || opticalFocusMotion.w > 0.5;
  textureStore(opticalFocusReactive, pixel, vec4f(select(0.0, 1.0, opticalFocusUnsafe), 0.0, 0.0, 1.0));`);
  source = source.replace(original, replacement);
  const entry = range(source, 'focusMetadataMain').text;
  const bounds = '  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }';
  if (entry.split(bounds).length !== 2) throw Error('Canonical focus bounds drift');
  source = source.replace(entry, entry.replace(bounds, bounds + `
  if (any(textureDimensions(opticalFocusInput) != dims) || any(textureDimensions(opticalFocusReactive) != dims)) { return; }`));
  return h.window.EngineWgslModuleSelector.selectStageModuleSource(`
@group(2) @binding(0) var opticalFocusInput:texture_2d<f32>;
@group(2) @binding(1) var opticalFocusReactive:texture_storage_2d<rgba8unorm,write>;
` + source, 'focusMetadataMain');
}
