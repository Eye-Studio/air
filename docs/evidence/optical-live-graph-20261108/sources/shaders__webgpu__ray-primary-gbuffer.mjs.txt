/** Exclusive ray primary stores roughness/emission, not late-raster motion, in
 * Hit2.xy. Keep ordinary raster decoding untouched. Post motion needs its own policy. */
export function withRayPrimaryGBuffer(h) {
  const factory = h?.ray?.createRayProGBufferLoadWGSL;
  if (typeof factory !== 'function' || h.rayPrimaryData) throw Error('Canonical Gbuffer load factory required');
  let source = factory();
  for (const [from, to] of [
    ['select(select(h2.r, 1.0, flags.y > 0.5), clamp(-h2.a - 2.0, 0.04, 1.0), rigid)', 'select(h2.r, clamp(-h2.a - 2.0, 0.04, 1.0), rigid)'],
    ['select(select(h2.g, 0.0, flags.y > 0.5), 0.0, rigid)', 'select(h2.g, 0.0, rigid)'],
  ]) {
    if (source.split(from).length !== 2) throw Error('Canonical primary material decode drift');
    source = source.replace(from, to);
  }
  const ray = Object.freeze({ ...h.ray, createRayProGBufferLoadWGSL: () => source });
  return { ...h, ray, window: { ...h.window, EngineShaderChunks: { ...h.window.EngineShaderChunks, webgpuRay: ray } },
    rayPrimaryData: Object.freeze({ roughnessEmission: true, rasterMotion: false, requiresExclusivePrimary: true }) };
}
