(function () {
  function replaceOne(source, before, after) {
    if (source.split(before).length !== 2) throw new Error(`Lighting split policy changed: ${before}`);
    return source.replace(before, after);
  }

  function splitLightingStage(graph, kind) {
    if (!['direct', 'glass', 'specular'].includes(kind)) throw new TypeError('Unknown lighting family');
    const file = `${kind}-lighting.wgsl`, source = graph?.files?.[file];
    if (typeof source !== 'string' || graph.manifest?.entryPoint !== `${kind}Main` || !graph.manifest?.layouts) {
      throw new TypeError('Lighting stage source and ABI required');
    }
    const range = window.EngineGlassTransportBuilder.functionRange;
    if (/\bfn (?:shadeLocalInternal|shadeSolarInternal|glassSolarShade|continuationSolarLight|specularSolarLight|directSolarLight)\b/.test(source)) {
      throw new Error('Lighting split helper collision');
    }
    const shade = range(source, 'shadeInternal').text;
    const open = shade.indexOf('{'), body = shade.slice(open + 1, -1);
    const marker = '  let sunDir = normalize(u.sunDirIntensity.xyz);';
    if (body.split(marker).length !== 2 || !body.endsWith('  return outCol;\n')) {
      throw new Error('Unsupported shadeInternal split boundary');
    }
    const at = body.indexOf(marker);
    const localShade = shade.slice(0, open + 1).replace('shadeInternal(', 'shadeLocalInternal(')
      + body.slice(0, at) + '  return outCol;\n}';
    const solarShade = `fn shadeSolarInternal(ro: vec3f, rd: vec3f, hit: Hit, allowMainShadows: f32, allowPlayerShadows: f32, prior: vec3f) -> vec3f {
  if (hit.emission > 0.001) { return prior; }
  let pos = ro + rd * hit.t;
  var outCol = prior;
${body.slice(at)}}`;
    const leafName = kind === 'glass' ? 'continuationLight' : `${kind}LightLeaf`;
    const solarName = kind === 'glass' ? 'continuationSolarLight' : `${kind}SolarLight`;
    const leaf = range(source, leafName).text;
    const attenuation = '  if (waterMode) { color *= waterAttenuation(leaf.waterPath); }\n';
    let localLeaf = replaceOne(leaf, attenuation, '');
    // Miss radiance belongs to the solar/sky stage. Avoid pulling its entire
    // atmosphere/cloud dependency closure back into local-light compilation.
    localLeaf = replaceOne(localLeaf, 'return getSkyColor(leaf.rd) * waterAttenuation(leaf.waterPath);', 'return vec3f(0.0);');
    let solarLeaf = leaf.replace(`fn ${leafName}(`, `fn ${solarName}(`);
    let local = source, solar = source;
    if (kind === 'glass') {
      const opaque = range(source, 'glassOpaqueShade').text;
      const localOpaque = replaceOne(replaceOne(opaque,
        'return shadeInternal(ro, rd, hit, mainShadows, playerShadows);',
        'return shadeLocalInternal(ro, rd, hit, mainShadows, playerShadows);'),
        'return getSkyColor(rd);', 'return vec3f(0.0);');
      const solarOpaque = replaceOne(replaceOne(opaque,
        'fn glassOpaqueShade(', 'fn glassSolarShade('),
        'useShaded: f32)', 'useShaded: f32, prior: vec3f)');
      const solarWrapper = replaceOne(solarOpaque,
        'return shadeInternal(ro, rd, hit, mainShadows, playerShadows);',
        'return shadeSolarInternal(ro, rd, hit, mainShadows, playerShadows, prior);');
      solarLeaf = replaceOne(solarLeaf,
        'glassOpaqueShade(leaf.ro, leaf.rd, leaf.hit, leaf.fullShade, leaf.useShaded)',
        'glassSolarShade(leaf.ro, leaf.rd, leaf.hit, leaf.fullShade, leaf.useShaded, leaf.color)');
      local = replaceOne(local, opaque, localOpaque);
      solar += '\n' + solarWrapper;
    } else {
      localLeaf = replaceOne(localLeaf, 'return getSkyColor(leaf.rd);', 'return vec3f(0.0);');
      const flags = kind === 'direct' ? '1.0, 1.0' : 'mainShadows, reflectionShadows';
      localLeaf = replaceOne(localLeaf, `shadeInternal(leaf.ro, leaf.rd, leaf.hit, ${flags})`,
        `shadeLocalInternal(leaf.ro, leaf.rd, leaf.hit, ${flags})`);
      solarLeaf = replaceOne(solarLeaf, `shadeInternal(leaf.ro, leaf.rd, leaf.hit, ${flags})`,
        `shadeSolarInternal(leaf.ro, leaf.rd, leaf.hit, ${flags}, leaf.color)`);
      if (kind === 'specular') {
        // One static sky closure serves the mutually exclusive wet/dry misses.
        solarLeaf = replaceOne(solarLeaf, '  var mainShadows = 1.0;\n  var reflectionShadows = 1.0;\n',
          `  var mainShadows = 1.0;
  var reflectionShadows = 1.0;
  var sky = false;
  if (waterMode) {
    sky = leaf.status == f32(WATER_SEC_SKY);
  } else {
    sky = leaf.hit.t < 0.0;
  }
  if (sky) {
    let skyColor = getSkyColor(leaf.rd);
    if (waterMode) { return skyColor * waterAttenuation(leaf.waterPath); }
    return skyColor;
  }
`);
        solarLeaf = replaceOne(solarLeaf, `    if (leaf.status == f32(WATER_SEC_SKY)) {
      return getSkyColor(leaf.rd) * waterAttenuation(leaf.waterPath);
    }
`, '');
        solarLeaf = replaceOne(solarLeaf,
          '    if (leaf.hit.t < 0.0) { return getSkyColor(leaf.rd); }\n', '');
      }
    }
    local = replaceOne(local, leaf, localLeaf) + '\n' + localShade;
    const main = range(solar, `${kind}Main`).text;
    solar = replaceOne(solar, main, replaceOne(main, `${leafName}(leaf, waterMode)`, `${solarName}(leaf, waterMode)`))
      + '\n' + solarShade + '\n' + solarLeaf;
    const files = {};
    for (const [name, code] of Object.entries(graph.files)) {
      files[name] = name === file ? local : code;
      if (name === file) files[`${kind}-solar-lighting.wgsl`] = solar;
    }
    const phases = ['prepare', ...(kind === 'direct' ? [] : ['expand']), 'lighting', 'solarLighting', 'compose'];
    return { ...graph, files, manifest: { ...graph.manifest,
      binding: { ...graph.manifest.binding, solarLighting: 'read_write' },
      stages: Object.keys(files), stageOrder: phases,
      execution: `For each tile: ${phases.join(' -> ')}; one immutable scene snapshot and bounded scratch. Solar consumes local leaf.color before Beer attenuation.` } };
  }

  function splitSolarVisibility(graph, kind) {
    if (kind !== 'direct') throw new TypeError('Solar visibility split currently requires direct');
    const file = 'direct-solar-lighting.wgsl', source = graph?.files?.[file];
    if (typeof source !== 'string' || graph.manifest?.entryPoint !== 'directMain') {
      throw new TypeError('Direct solar stage required');
    }
    const layout = graph.manifest.layouts?.DirectContinuationLeaf;
    if (layout?.stride !== 160 || layout.members.find(field => field.name === 'solarVisibility')?.offset !== 140) {
      throw new Error('Direct visibility scratch ABI changed');
    }
    if (/\bfn (?:shadeSolarVisibility|directSolarVisibilityLight)\b/.test(source)) throw new Error('Solar visibility helper collision');
    const range = window.EngineGlassTransportBuilder.functionRange;
    const solar = range(source, 'shadeSolarInternal').text;
    const begin = '  let sunDir = normalize(u.sunDirIntensity.xyz);';
    const cloud = '      if (u.atmosphereParams.z > 0.5 && hit.isGravityBody > 0.5 && hit.t > 500.0) {';
    if (solar.split(begin).length !== 2 || solar.split(cloud).length !== 2 || solar.indexOf(cloud) <= solar.indexOf(begin)) {
      throw new Error('Solar visibility boundary changed');
    }
    const visibility = `fn shadeSolarVisibility(ro: vec3f, rd: vec3f, hit: Hit, allowMainShadows: f32) -> f32 {
  if (hit.emission > 0.001) { return 1.0; }
  let pos = ro + rd * hit.t;
${solar.slice(solar.indexOf(begin), solar.indexOf(cloud))}      return sunShadow;
    }
  }
  return 1.0;
}`;
    const color = replaceOne(replaceOne(solar, 'prior: vec3f) -> vec3f', 'prior: vec3f, visibility: f32) -> vec3f'),
      'sunShadow = directionalShadow(pos, hit.normal, sunDir, hit.isGravityBody);', 'sunShadow = visibility;');
    const leaf = range(source, 'directSolarLight').text;
    const call = 'shadeSolarInternal(leaf.ro, leaf.rd, leaf.hit, 1.0, 1.0, leaf.color)';
    const colorLeaf = replaceOne(leaf, call, 'shadeSolarInternal(leaf.ro, leaf.rd, leaf.hit, 1.0, 1.0, leaf.color, leaf.solarVisibility)');
    let visibilityLeaf = replaceOne(leaf, 'fn directSolarLight(', 'fn directSolarVisibilityLight(');
    visibilityLeaf = replaceOne(visibilityLeaf, ') -> vec3f {', ') -> f32 {');
    visibilityLeaf = replaceOne(visibilityLeaf, 'return getSkyColor(leaf.rd) * waterAttenuation(leaf.waterPath);', 'return 1.0;');
    visibilityLeaf = replaceOne(visibilityLeaf, 'return vec3f(0.0);', 'return 1.0;');
    visibilityLeaf = replaceOne(visibilityLeaf, 'return getSkyColor(leaf.rd);', 'return 1.0;');
    visibilityLeaf = replaceOne(visibilityLeaf, `  var color = ${call};
  if (waterMode) { color *= waterAttenuation(leaf.waterPath); }
  return color;`, '  return shadeSolarVisibility(leaf.ro, leaf.rd, leaf.hit, 1.0);');
    const main = range(source, 'directMain').text;
    const visibilityMain = replaceOne(main, '.color = directSolarLight(leaf, waterMode)',
      '.solarVisibility = directSolarVisibilityLight(leaf, waterMode)');
    const visibilitySource = replaceOne(source, main, visibilityMain) + '\n' + visibility + '\n' + visibilityLeaf;
    const colorSource = replaceOne(replaceOne(source, solar, color), leaf, colorLeaf);
    const files = {};
    for (const [name, code] of Object.entries(graph.files)) {
      if (name === file) files['direct-solar-visibility.wgsl'] = visibilitySource;
      files[name] = name === file ? colorSource : code;
    }
    const stageOrder = ['prepare', 'lighting', 'solarVisibility', 'solarLighting', 'compose'];
    return { ...graph, files, manifest: { ...graph.manifest, stages: Object.keys(files), stageOrder,
      binding: { ...graph.manifest.binding, solarVisibility: 'read_write' },
      execution: `For each tile: ${stageOrder.join(' -> ')}; solar visibility uses the reserved leaf scalar, color consumes it before Beer attenuation.` } };
  }

  // Candidate transform: callers must explicitly install/validate the sixth stage.
  function splitGlassSkyStage(graph) {
    const names = ['glass-prepare.wgsl', 'glass-expand.wgsl', 'glass-lighting.wgsl',
      'glass-solar-lighting.wgsl', 'glass-compose.wgsl'];
    if (!graph?.files || Object.keys(graph.files).join() !== names.join()
      || graph.manifest?.entryPoint !== 'glassMain'
      || ![1104,3024].includes(graph.manifest?.bytesPerPixel)
      || graph.manifest?.layouts?.GlassContinuationLeaf?.stride !== 176
      || graph.manifest?.layouts?.GlassStagePixel?.stride !== 528
      || graph.manifest?.stageOrder?.join() !== 'prepare,expand,lighting,solarLighting,compose') {
      throw new TypeError('Expected five-stage Glass graph');
    }
    const range = window.EngineGlassTransportBuilder.functionRange;
    const source = graph.files['glass-solar-lighting.wgsl'];
    const recordType = graph.manifest.bytesPerPixel === 1104 ? 'GlassCompactPixel' : 'GlassContinuationPixel';
    if (graph.manifest.layouts[recordType]?.stride !== graph.manifest.bytesPerPixel
      || source.split(`var<storage, read_write> glassStageRecords: array<${recordType}>;`).length !== 2) {
      throw new TypeError('Expected matching Glass storage ABI');
    }
    if (/\bfn continuationSkyLight\b/.test(source)) throw new Error('Sky helper collision');
    const leaf = range(source, 'continuationSolarLight').text;
    const opaque = range(source, 'glassSolarShade').text;
    const statusPrefix = `  if (waterMode) {
    if (leaf.status == f32(WATER_SEC_SKY)) {
      return getSkyColor(leaf.rd) * waterAttenuation(leaf.waterPath);
    }
    if (!(leaf.status == f32(WATER_SEC_OPAQUE))) { return vec3f(0.0); }
  }`;
    replaceOne(leaf, statusPrefix, statusPrefix);
    const nextLeaf = replaceOne(leaf,
      'return getSkyColor(leaf.rd) * waterAttenuation(leaf.waterPath);',
      'return leaf.color * waterAttenuation(leaf.waterPath);');
    const nextOpaque = replaceOne(opaque, 'return getSkyColor(rd);', 'return prior;');
    // Match the canonical miss predicate exactly; water status owns its own branch.
    if (!opaque.includes('  if (hit.t < 0.0) {\n    return getSkyColor(rd);\n  }')) {
      throw new Error('Sky miss policy changed');
    }
    const helper = `fn continuationSkyLight(leaf: GlassContinuationLeaf, waterMode: bool) -> vec3f {
  if (waterMode) {
    if (leaf.status == f32(WATER_SEC_SKY)) { return getSkyColor(leaf.rd); }
    if (!(leaf.status == f32(WATER_SEC_OPAQUE))) { return leaf.color; }
  }
  if (leaf.hit.t < 0.0) { return getSkyColor(leaf.rd); }
  return leaf.color;
}`;
    const main = range(source, 'glassMain').text;
    const waterMode = graph.manifest.bytesPerPixel === 1104 ? 'false' : 'waterMode';
    const call = `continuationSolarLight(leaf, ${waterMode})`;
    const skyMain = replaceOne(main, call, `continuationSkyLight(leaf, ${waterMode})`);
    const solar = replaceOne(replaceOne(source, leaf, nextLeaf), opaque, nextOpaque);
    const sky = replaceOne(source, main, skyMain) + '\n' + helper;
    const files = {};
    for (const [name, code] of Object.entries(graph.files)) {
      if (name === 'glass-solar-lighting.wgsl') files['glass-sky-lighting.wgsl'] = sky;
      files[name] = name === 'glass-solar-lighting.wgsl' ? solar : code;
    }
    const stageOrder = ['prepare','expand','lighting','skyLighting','solarLighting','compose'];
    return { ...graph, files, manifest: { ...graph.manifest, stages: Object.keys(files), stageOrder,
      binding: { ...graph.manifest.binding, skyLighting: 'read_write' },
      execution: `For each tile: ${stageOrder.join(' -> ')}; sky writes only miss radiance before solar/Beer; immutable scene snapshot.` } };
  }

  /** Native compile-time QA may rewrite `directionalShadow` only in these solar stages. */
  const DIRECTIONAL_SHADOW_QA_SOLAR_FILES = Object.freeze([
    'glass-solar-lighting.wgsl',
    'specular-solar-lighting.wgsl',
  ]);

  window.EngineLightingStageBuilder = Object.freeze({
    splitLightingStage,
    splitSolarVisibility,
    splitGlassSkyStage,
    DIRECTIONAL_SHADOW_QA_SOLAR_FILES,
  });
})();
