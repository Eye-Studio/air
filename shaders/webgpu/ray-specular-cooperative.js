/** Shared, explicitly admitted compact secondary-sky quadrature. */
(function () {
  function createSpecularCooperativeSkyPassWGSL(baseSource, capabilities) {
    if (typeof baseSource !== 'string') throw TypeError('Specular sky base source required');
    if (capabilities?.worldGeometry !== true || capabilities?.primaryWater !== false
      || capabilities?.cloudTransport !== false || capabilities?.bytesPerPixel !== 384) {
      throw TypeError('Cooperative Specular sky requires explicit clear dry compact capability');
    }
    const root = window.EngineShaderChunks.webgpuRay;
    const selector = window.EngineWgslModuleSelector;
    const abi = window.EngineGlassTransportBuilder;
    const types = { f32: { size: 4, alignment: 4 }, vec2f: { size: 8, alignment: 8 },
      vec3f: { size: 12, alignment: 16 }, vec4f: { size: 16, alignment: 16 } };
    for (const name of ['Hit', 'SpecularStageBase', 'SpecularContinuationLeaf', 'SpecularCompactPixel']) {
      const body = baseSource.match(new RegExp(`struct ${name}\\s*\\{([^}]*)\\}`))?.[1]
        .replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, '');
      const pattern = /(\w+)\s*:\s*(\w+)\s*,/g;
      if (!body || body.replace(pattern, '').trim()) throw Error('Unsupported compact sky record declaration');
      const fields = [...body.matchAll(pattern)].map(([, member, type]) => ({ name: member, type }));
      types[name] = abi.layout(fields, types);
    }
    const field = (type, name) => types[type].members.find(member => member.name === name)?.offset;
    const memberType = (type, name) => types[type].members.find(member => member.name === name)?.type;
    if (types.Hit.stride !== 96 || types.SpecularStageBase.stride !== 192
      || types.SpecularContinuationLeaf.stride !== 176 || types.SpecularCompactPixel.stride !== 384
      || field('SpecularCompactPixel', 'leaf') !== 208 || field('SpecularCompactPixel', 'base') !== 16
      || field('SpecularContinuationLeaf', 'rd') !== 16 || field('SpecularContinuationLeaf', 'hit') !== 32
      || field('SpecularContinuationLeaf', 'color') !== 160
      || memberType('SpecularContinuationLeaf', 'rd') !== 'vec3f'
      || memberType('SpecularContinuationLeaf', 'hit') !== 'Hit'
      || memberType('SpecularContinuationLeaf', 'color') !== 'vec3f') throw Error('Specular compact sky layout changed');
    for (const name of ['specularMain', 'glassTilePixel', 'getSkyColor']) selector.functionRange(baseSource, name);
    if (baseSource.split('var<storage, read_write> specularStageRecords: array<SpecularCompactPixel>;').length !== 2
      || !/struct SpecularCompactPixel\s*\{[^}]*leaf: SpecularContinuationLeaf/.test(baseSource)
      || /fn specularCooperativeSkyMain\b/.test(baseSource)) throw Error('Specular compact sky ABI changed');
    let quadrature = root.createAtmosphereQuadratureWGSL();
    const density = selector.functionRange(quadrature, 'atmosphereDensity');
    quadrature = quadrature.slice(0, density.start) + quadrature.slice(density.end);
    const callbacks = `
fn atmosphereCooperativeQueryCount() -> u32 {
  let width = glassTile.extent.x;
  let height = glassTile.extent.y;
  if (width == 0u || height == 0u || width > 0xffffffffu / height) { return 0u; }
  return min(width * height, arrayLength(&specularStageRecords));
}
fn atmosphereCooperativeGroupWidth() -> u32 {
  return max(1u, glassTile.extent.x / 4u + select(0u, 1u, glassTile.extent.x % 4u != 0u));
}
fn specularSkyEligible(index: u32) -> bool {
  let dims = textureDimensions(gbufHit0);
  if (glassTile.origin.x >= dims.x || glassTile.origin.y >= dims.y) { return false; }
  let pixel = glassTilePixel(vec3u(index % glassTile.extent.x, index / glassTile.extent.x, 0u));
  if (pixel.x < 0 || pixel.y < 0 || pixel.x >= i32(dims.x) || pixel.y >= i32(dims.y)) { return false; }
  if (specularStageRecords[index].isSpecular < 0.5 || specularStageRecords[index].base.applyReflection < 0.5) { return false; }
  return specularStageRecords[index].leaf.hit.t < 0.0;
}
fn atmosphereCooperativeQueryAt(index: u32) -> vec4f {
  if (!specularSkyEligible(index)) { return vec4f(0.0, 0.0, 1.0, -2.0); }
  return vec4f(specularStageRecords[index].leaf.rd, -1.0);
}
fn atmosphereCooperativeStoreResult(index: u32, atmosphereLayer: vec4f) {
  if (!specularSkyEligible(index)) { return; }
  let rd = specularStageRecords[index].leaf.rd;
  let skyQueries = vec2f(atmosphereBodyHits[index % 4u], atmosphereSunDepths[index % 4u]);
  specularStageRecords[index].leaf.color = getSpecularSkyColorResolved(rd, atmosphereLayer, skyQueries);
}
`;
    const entry = root.createAtmosphereCooperativeEntryWGSL({ skyQueries: true })
      .replace('fn atmosphereCooperativeMain(', 'fn specularCooperativeSkyMain(');
    return selector.selectStageModuleSource(baseSource + quadrature + callbacks
      + root.createAtmosphereResolvedSkyWGSL('getSpecularSkyColorResolved') + entry, 'specularCooperativeSkyMain');
  }
  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createSpecularCooperativeSkyPassWGSL,
  });
})();
