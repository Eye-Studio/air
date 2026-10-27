/** Rejected compiler-shape experiments. Never imported by ordinary engine hosts. */
function replaceOne(source, before, after) {
  if (source.split(before).length !== 2) throw new Error('Specular candidate policy changed: ' + before);
  return source.replace(before, after);
}
export function splitSpecularSolarVisibility(graph, functionRange) {
  const file = 'specular-solar-lighting.wgsl', source = graph?.files?.[file];
  const layout = graph?.manifest?.layouts?.SpecularContinuationLeaf;
  const offset = name => layout?.members.find(field => field.name === name)?.offset;
  if (typeof source !== 'string' || graph.manifest?.entryPoint !== 'specularMain'
    || !graph.manifest.tileABI || ![384, 1024].includes(graph.manifest.bytesPerPixel)
    || graph.manifest.stageOrder?.join() !== 'prepare,expand,lighting,solarLighting,compose'
    || layout?.stride !== 176 || offset('status') !== 144 || offset('color') !== 160
    || offset('weight') !== 172 || offset('solarVisibility') !== undefined
    || layout.members.map(field => field.name).join() !== 'ro,rd,hit,useShaded,useApprox,inWater,waterPath,status,color,weight') {
    throw new TypeError('Expected five-stage Specular graph with reserved leaf padding');
  }
  const range = functionRange;
  const solar = range(source, 'shadeSolarInternal').text;
  const begin = '  let sunDir = normalize(u.sunDirIntensity.xyz);';
  const cloud = '      if (u.atmosphereParams.z > 0.5 && hit.isGravityBody > 0.5 && hit.t > 500.0) {';
  if (solar.split(begin).length !== 2 || solar.split(cloud).length !== 2
    || solar.indexOf(cloud) <= solar.indexOf(begin)) throw new Error('Specular solar visibility boundary changed');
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
  const leaf = range(source, 'specularSolarLight').text;
  const call = 'shadeSolarInternal(leaf.ro, leaf.rd, leaf.hit, mainShadows, reflectionShadows, leaf.color)';
  const colorLeaf = replaceOne(leaf, call, call.slice(0, -1) + ', leaf.solarVisibility)');
  let visibilityLeaf = replaceOne(leaf, 'fn specularSolarLight(', 'fn specularSolarVisibilityLight(');
  visibilityLeaf = replaceOne(visibilityLeaf, ') -> vec3f {', ') -> f32 {');
  for (const value of ['getSkyColor(leaf.rd) * waterAttenuation(leaf.waterPath)', 'vec3f(0.0)', 'getSkyColor(leaf.rd)', 'leaf.hit.color']) {
    visibilityLeaf = replaceOne(visibilityLeaf, `return ${value};`, 'return 1.0;');
  }
  visibilityLeaf = replaceOne(visibilityLeaf, `  var color = ${call};
  if (waterMode) { color *= waterAttenuation(leaf.waterPath); }
  return color;`, '  return shadeSolarVisibility(leaf.ro, leaf.rd, leaf.hit, mainShadows);');
  const waterMode = graph.manifest.primaryWater === false ? 'false' : 'waterMode';
  const main = range(source, 'specularMain').text;
  const visibilityMain = replaceOne(main, `.color = specularSolarLight(leaf, ${waterMode})`,
    `.solarVisibility = specularSolarVisibilityLight(leaf, ${waterMode})`);
  const declaration = source.match(/struct SpecularContinuationLeaf\s*\{[^}]*\}/)?.[0];
  if (!declaration) throw new Error('Specular leaf declaration missing');
  const nextDeclaration = replaceOne(declaration, '  status: f32,', '  status: f32,\n  solarVisibility: f32,');
  const files = {};
  for (const [name, code] of Object.entries(graph.files)) {
    const updated = replaceOne(code, declaration, nextDeclaration);
    if (name === file) {
      files['specular-solar-visibility.wgsl'] = replaceOne(updated, main, visibilityMain)
        + '\n' + visibility + '\n' + visibilityLeaf;
      files[name] = replaceOne(replaceOne(updated, solar, color), leaf, colorLeaf);
    } else files[name] = updated;
  }
  const members = layout.members.flatMap(field => field.name === 'status' ? [field,
    { name: 'solarVisibility', type: 'f32', offset: 148, size: 4, alignment: 4 }] : [field]);
  const stageOrder = ['prepare', 'expand', 'lighting', 'solarVisibility', 'solarLighting', 'compose'];
  return { ...graph, files, manifest: { ...graph.manifest, stages: Object.keys(files), stageOrder,
    layouts: { ...graph.manifest.layouts, SpecularContinuationLeaf: { ...layout, members } },
    binding: { ...graph.manifest.binding, solarVisibility: 'read_write' },
    dispatchWorkgroupsZ: { ...graph.manifest.dispatchWorkgroupsZ,
      solarVisibility: graph.manifest.dispatchWorkgroupsZ?.solarLighting
        ?? (graph.manifest.primaryWater === false ? 1 : 4) },
    execution: `For each tile: ${stageOrder.join(' -> ')}; visibility occupies existing leaf padding at148, all record strides unchanged.` } };
}

export function splitSpecularSkyStage(graph, functionRange) {
  const file = 'specular-solar-lighting.wgsl', source = graph?.files?.[file];
  if (typeof source !== 'string' || graph.manifest?.entryPoint !== 'specularMain'
    || graph.manifest.stageOrder?.join() !== 'prepare,expand,lighting,solarVisibility,solarLighting,compose'
    || !graph.manifest.tileABI || ![384, 1024].includes(graph.manifest.bytesPerPixel)) {
    throw new TypeError('Expected six-stage Specular visibility graph');
  }
  const range = functionRange;
  const leaf = range(source, 'specularSolarLight').text;
  const nextLeaf = replaceOne(replaceOne(leaf,
    'return getSkyColor(leaf.rd) * waterAttenuation(leaf.waterPath);',
    'return leaf.color * waterAttenuation(leaf.waterPath);'),
    'return getSkyColor(leaf.rd);', 'return leaf.color;');
  const helper = `fn specularSkyLight(leaf: SpecularContinuationLeaf, waterMode: bool) -> vec3f {
  if (waterMode) {
    if (leaf.status == f32(WATER_SEC_SKY)) { return getSkyColor(leaf.rd); }
    if (!(leaf.status == f32(WATER_SEC_OPAQUE))) { return leaf.color; }
  } else if (leaf.hit.t < 0.0) { return getSkyColor(leaf.rd); }
  return leaf.color;
}`;
  const main = range(source, 'specularMain').text;
  const waterMode = graph.manifest.primaryWater === false ? 'false' : 'waterMode';
  const skyMain = replaceOne(main, `specularSolarLight(leaf, ${waterMode})`, `specularSkyLight(leaf, ${waterMode})`);
  const files = {};
  for (const [name, code] of Object.entries(graph.files)) {
    if (name === 'specular-solar-visibility.wgsl') {
      files['specular-sky-lighting.wgsl'] = replaceOne(source, main, skyMain) + '\n' + helper;
    }
    files[name] = name === file ? replaceOne(code, leaf, nextLeaf) : code;
  }
  return { ...graph, files, manifest: { ...graph.manifest, stages: Object.keys(files),
    stageOrder: ['prepare', 'expand', 'lighting', 'skyLighting', 'solarVisibility', 'solarLighting', 'compose'],
    binding: { ...graph.manifest.binding, skyLighting: 'read_write' },
    dispatchWorkgroupsZ: { ...graph.manifest.dispatchWorkgroupsZ,
      skyLighting: graph.manifest.primaryWater === false ? 1 : 4 },
    execution: 'Candidate sky then visibility then solar color; water Beer attenuation remains owned exactly once by solar color.' } };
}
