/** Optional specialization of the already-audited aperture transport.
 * Every invocation publishes its lens point before any camera helper is used.
 * Private WGSL state is invocation-local, never a cross-pixel/sample cache. */
export function specializeAperturePixelSource({ source, entryPoint, group, localPixel, h }) {
  const declaration = `@group(${group}) @binding(0) var<uniform> apertureSample: vec4f;`;
  if (source.split(declaration).length !== 2 || /apertureSequence|aperturePixelLensAt/.test(source))
    throw Error('Unexpected uniform aperture source contract');
  const sampling = h.ray.createRayAperturePixelSamplingWGSL;
  if (typeof sampling !== 'function') throw Error('Per-pixel aperture sampling factory missing');
  const entry = h.window.EngineDirectTransportBuilder.functionRange(source, entryPoint).text;
  const open = entry.indexOf('{') + 1;
  const initialized = entry.slice(0, open) + `
  if (!aperturePixelSequenceValid(apertureSequence)) { return; }
  apertureSample = vec4f(aperturePixelLensAt(${localPixel}, apertureSequence), 1.0, 0.0);
` + entry.slice(open);
  const code = sampling() + '\n' + source.replace(declaration,
    `@group(${group}) @binding(0) var<uniform> apertureSequence: vec4u;
var<private> apertureSample: vec4f;`).replace(entry, initialized);
  return h.window.EngineWgslModuleSelector.selectStageModuleSource(code, entryPoint);
}

export function createPixelApertureVisibility({ h, params }) {
  return specializeAperturePixelSource({ source: h.manifest.buildRayPassWGSL(h.ray, 'apertureVisibility', params),
    entryPoint: 'apertureVisibilityMain', group: 2, localPixel: 'gid.xy', h });
}

export function createPixelApertureDirect({ h, graph }) {
  const sampled = h.window.EngineDirectTransportBuilder.createApertureDirectTransport(graph);
  const files = Object.fromEntries(Object.entries(sampled.files).map(([name, source]) => [name,
    specializeAperturePixelSource({ source, entryPoint: 'directMain', group: 3,
      localPixel: 'glassTile.origin + gid.xy', h })]));
  return { ...sampled, files, manifest: { ...sampled.manifest,
    apertureSampleABI: { group: 3, binding: 0, bytes: 16, fields: ['sampleIndex', 'count', 'seed', 'enabled'], type: 'vec4u' },
    limitations: [...sampled.manifest.limitations, 'Pixel-stratified estimator only; no denoising/history/ordinary quality or cost acceptance.'] } };
}
