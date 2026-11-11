/** Default-off V3 batching candidate. Hosts own immutable tiles and query -> lighting ordering. */
(function () {
  const names = ['prepare', 'expand', 'shadow-query', 'lighting', 'solar-lighting', 'compose'];
  const ids = names.map(name => ('specular-' + name).replace(/-([a-z])/g, (_, c) => c.toUpperCase()));
  const execution = 'prepare -> expand -> shadowQuery(z=1, receiver-loop) -> lighting -> solarLighting -> compose; immutable tile inputs';
  const queryExecution = 'one query dispatch with Z1 before lighting; each receiver loops active emitters and canonical samples; disabled headlamp and unused lanes untouched; identical immutable tile inputs';
  const resourceContract = Object.freeze({ storage: 'external-f32', recordStride: 384,
    flagLanesPerRecord: 45, flagStride: 180, group: 2, binding: 2,
    excludedSceneBindings: Object.freeze([17]), queryScheduling: 'receiver-loop',
    stages: Object.freeze(['specularShadowQuery', 'specularLighting']), defaultEnabled: false });
  function getResourceContract() { return resourceContract; }
  function getStageCatalog(emitters = 9) {
    if (emitters !== 1 && emitters !== 9) throw Error('Invalid Specular batch emitter bound');
    return names.map((name, i) => ({ id: ids[i], file: `specular-${name}.wgsl`,
      readonly: name === 'compose', workgroupsZ: 1 }));
  }
  const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const normalize = code => code.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, '');
  function executionStages(graph) {
    const emitters = graph?.manifest?.shadowQueries?.emitters;
    if (emitters !== 1 && emitters !== 9) throw Error('Invalid Specular batch emitter bound');
    const catalog = getStageCatalog(emitters);
    if (!equal(graph?.manifest?.stageCatalog, catalog) || !equal(graph?.manifest?.executionStageIds, ids)
      || graph.manifest.bytesPerPixel !== 384 || graph.manifest.shadowQueries.storage !== 'external-f32'
      || graph.manifest.storageMarker !== 'external-f32-v3/384+180/receiver-loop'
      || !equal(graph.manifest.resourceContract, resourceContract) || graph.manifest.shadowQueries.activeEmitters !== true
      || graph.manifest.execution !== execution || graph.manifest.shadowQueries.execution !== queryExecution
      || graph.manifest.shadowQueries.defaultEnabled !== false) throw Error('Invalid Specular batch schedule');
    return catalog;
  }
  function once(source, before, after) {
    if (!before || source.split(before).length !== 2) throw Error('Specular batch source drift');
    return source.replace(before, after);
  }
  function createSpecularShadowBatchTransport(graph, options = {}) {
    if (!options || typeof options !== 'object' || Array.isArray(options) || Object.keys(options).length) {
      throw TypeError('Specular batch options are not supported');
    }
    // Resolve inside the call: the lexical ray loader loads this file before its dependencies.
    const builder = window.EngineSpecularTransportBuilder, queryBuilder = window.EngineSpecularShadowQueryBuilder;
    const range = window.EngineWgslModuleSelector.functionRange;
    const m = graph?.manifest, emitters = m?.shadowQueries?.emitters;
    if (!m || m.recordType !== 'SpecularCompactPixel' || m.bytesPerPixel !== 448
      || m.primaryWater !== false || m.tileABI?.bytes !== 16 || m.apertureSampleABI
      || m.entryPoint !== 'specularMain' || m.diagnosticOnly !== true
      || ![1, 9].includes(emitters) || m.shadowQueries.activeEmitters !== true) {
      throw Error('Expected active-emitter V3 dry Specular query graph');
    }
    queryBuilder.executionStages(graph);
    const oldCatalog = queryBuilder.getStageCatalog();
    const oldPolicy = { emitters, activeEmitters: true, samples: 5,
      emitterCountFunction: 'specularShadowEmitterCount', maskEncoding: 'numeric f32 integer 0..31',
      counter: 'pad', defaultEnabled: false,
      ownership: 'query writes all five lane results; reduce owns mask and pad; lighting owns leaf.color',
      execution: 'prepare, expand, repeated query(z5)/reduce(z1), lighting, solarLighting, compose; host masks repetitions beyond emitter count; identical immutable tile inputs' };
    if (!equal(m.shadowQueries, oldPolicy) || !equal(Object.keys(graph.files || {}), oldCatalog.map(s => s.file))
      || !equal(m.stages, oldCatalog.map(s => s.file))
      || !equal(m.stageOrder, ['prepare', 'expand', 'shadowQuery', 'shadowReduce', 'lighting', 'solarLighting', 'compose'])
      || !equal(m.workgroupSize, [8, 8, 1])
      || !equal(m.binding, { group: 2, binding: 0, prepare: 'read_write', expand: 'read_write',
        lighting: 'read_write', compose: 'read', solarLighting: 'read_write', shadowQuery: 'read_write', shadowReduce: 'read_write' })) {
      throw Error('Specular batch V3 schema drift');
    }
    const first = [
      ...['isSpecular', 'usePassThrough', 'atmosphereDist', 'pad'].map(name => ({ name, type: 'f32' })),
      { name: 'base', type: 'SpecularStageBase' }, { name: 'leaf', type: 'SpecularContinuationLeaf' }];
    const scalarTypes = { f32: { size: 4, alignment: 4 }, vec2f: { size: 8, alignment: 8 },
      vec3f: { size: 12, alignment: 16 } };
    const schemas = {
      Hit: 't:f32 normal:vec3f color:vec3f reflectivity:f32 roughness:f32 emission:f32 isGravityBody:f32 isCharacter:f32 isRing:f32 isWater:f32 uv:vec2f sphereId:f32',
      SpecularStageBase: 'applyReflection:f32 reflectionFade:f32 mixFactor:f32 useShaded:f32 camPos:vec3f rd:vec3f reflOrigin:vec3f reflDir:vec3f primaryHit:Hit baseColor:vec3f',
      SpecularContinuationLeaf: 'ro:vec3f rd:vec3f hit:Hit useShaded:f32 useApprox:f32 inWater:f32 waterPath:f32 status:f32 color:vec3f weight:f32',
    };
    for (const [name, schema] of Object.entries(schemas)) {
      const members = schema.split(' ').map(field => {
        const [name, type] = field.split(':'); return { name, type };
      });
      const expected = builder.layout(members, scalarTypes);
      if (!equal(m.layouts?.[name], expected)) throw Error(`Specular batch ABI drift: ${name}`);
      scalarTypes[name] = expected;
    }
    const types = { f32: { size: 4, alignment: 4 }, SpecularStageBase: m.layouts.SpecularStageBase,
      SpecularContinuationLeaf: m.layouts.SpecularContinuationLeaf,
      'array<f32, 9>': { size: 36, alignment: 4 }, 'array<f32, 5>': { size: 20, alignment: 4 } };
    const oldFields = [...first, { name: 'blockedMasks', type: 'array<f32, 9>' }, { name: 'queryLanes', type: 'array<f32, 5>' }];
    if (types.SpecularStageBase.stride !== 192 || types.SpecularContinuationLeaf.stride !== 176
      || !equal(m.layouts.SpecularCompactPixel, builder.layout(oldFields, types))) throw Error('Specular batch layout drift');
    const fields = first;
    const layout = builder.layout(fields, types);
    if (layout.stride !== 384) throw Error('Specular batch layout drift');
    const oldDeclaration = builder.declaration('SpecularCompactPixel', oldFields);
    const newDeclaration = builder.declaration('SpecularCompactPixel', fields);
    const files = {};
    for (const stage of oldCatalog) {
      let code = graph.files[stage.file];
      for (const name of ['Hit', 'SpecularStageBase', 'SpecularContinuationLeaf']) {
        const expected = builder.declaration(name, m.layouts[name].members);
        const actual = code.match(new RegExp(`struct ${name}\\s*\\{[^}]*\\}`))?.[0];
        if (!actual || normalize(actual) !== normalize(expected)) throw Error(`Specular batch layout source drift: ${name}`);
      }
      code = once(code, oldDeclaration, newDeclaration);
      // V3 inserted a declaration trailing newline before the canonical separator.
      if (['specularPrepare', 'specularExpand', 'specularSolarLighting', 'specularCompose'].includes(stage.id)) {
        code = once(code, newDeclaration + '\n@group(2) @binding(0)',
          newDeclaration + '@group(2) @binding(0)');
      }
      if (stage.id !== 'specularShadowReduce') files[stage.file] = code;
    }
    files['specular-prepare.wgsl'] = once(files['specular-prepare.wgsl'],
      '  specularStageRecords[recordIndex].pad = 0.0;',
      '  specularStageRecords[recordIndex].pad = continuation.pad;');
    const localFile = 'specular-lighting.wgsl', queryFile = 'specular-shadow-query.wgsl';
    for (const file of [queryFile, localFile]) {
      // Dry query/local stages may exclude water only while its exact declaration is unused.
      files[file] = once(files[file], '@group(0) @binding(17) var<storage, read> waterSurface: array<f32>;', '');
      if (/\bwaterSurface\b/.test(files[file])) throw Error('Specular batch waterSurface use drift');
    }
    const localMain = range(files[localFile], 'specularMain').text;
    const boundary = '  if (gid.z >= 1u) { return; }';
    const guard = localMain.slice(0, localMain.indexOf(boundary));
    if (!localMain.includes(boundary) || !guard.includes('arrayLength(&specularStageRecords)')) throw Error('Specular batch tile guard drift');
    const eligibility = '  if (specularStageRecords[recordIndex].isSpecular < 0.5 || specularStageRecords[recordIndex].base.applyReflection < 0.5) { return; }';
    const completion = '  if (specularStageRecords[recordIndex].pad != f32(specularShadowEmitterCount())) { return; }\n';
    const expectedLocalMain = guard + boundary + '\n' + eligibility + '\n' + completion + `  specularCachedRecord = recordIndex;
  specularCachedEmitter = 0u;
  specularCachedSample = 0u;
  let leaf = specularStageRecords[recordIndex].leaf;
  specularStageRecords[recordIndex].leaf.color = specularLightLeaf(leaf, false);
}`;
    if (localMain !== expectedLocalMain) throw Error('Specular batch lighting main drift');
    const cursor = `  let emitterCount = specularShadowEmitterCount();
  let cursor = specularStageRecords[recordIndex].pad;
  if (!(cursor >= 0.0 && cursor < f32(emitterCount))) { return; }
  let emitter = u32(cursor);
`;
    const leafGuard = '  if (leaf.hit.t < 0.0 || !(leaf.useShaded > 0.5) || leaf.hit.emission > 0.001 || u.flags0.y < 0.5) { return; }';
    const oldPrefix = guard + `  if (gid.z >= 5u) { return; }
  specularQueryActive = false;
  specularStageRecords[recordIndex].queryLanes[gid.z] = 0.0;
${cursor}
${eligibility}
  let leaf = specularStageRecords[recordIndex].leaf;
${leafGuard}
  let pos = leaf.ro + leaf.rd * leaf.hit.t;
  specularQueryLane = gid.z;`;
    const querySuffix = `
  specularQuerySample = 0u;
  specularQueryBlocked = 0.0;
  if (emitter == 0u) {
    if (u.flags1.z > 0.5 && u.playerLightPosIntensity.w > 0.001) {
      let pL = u.playerLightPosIntensity.xyz - pos;
      let pDir = pL / max(length(pL), 0.05);
      let pDiff = max(dot(leaf.hit.normal, pDir), 0.0);
      let spot = headlampSpotFactor(pos);
      if (pDiff > 0.0001 && spot > 0.0) { let ignored = headlampShadow(pos, leaf.hit.normal); }
    }
  }${emitters === 9 ? ` else {
    let mainShadows = select(u.flags1.z, 0.0, leaf.hit.isGravityBody > 0.5 || leaf.useApprox > 0.5);
    if (mainShadows > 0.5 && emitter <= u32(lineLightCount())) {
      let light = lineLights[emitter - 1u];
      let ignored = lineLightIrradiance(pos, leaf.hit.normal, light.p0Radius.xyz, light.p1Emission.xyz,
        light.colorPad.xyz, light.p0Radius.w, mainShadows);
    }
  }` : ''}
  specularEvaluateQuery();
  specularStageRecords[recordIndex].queryLanes[gid.z] = specularQueryBlocked;
}`;
    if (range(files[queryFile], 'specularMain').text !== oldPrefix + querySuffix) throw Error('Specular batch query main drift');
    const reduce = guard + `  if (gid.z != 0u) { return; }
${cursor}  var mask = 0u;
  for (var lane = 0u; lane < 5u; lane++) {
    if (specularStageRecords[recordIndex].queryLanes[lane] > 0.5) { mask |= 1u << lane; }
  }
  specularStageRecords[recordIndex].blockedMasks[emitter] = f32(mask);
  specularStageRecords[recordIndex].pad = f32(emitter + 1u);
}`;
    if (range(graph.files['specular-shadow-reduce.wgsl'], 'specularMain').text !== reduce) throw Error('Specular batch reduce drift');
    const expectedCount = `fn specularShadowEmitterCount() -> u32 {
  if (u.flags0.y < 0.5 || u.flags1.z < 0.5) { return 0u; }
  let count = ${emitters === 9 ? 'select(0u, u32(lineLightCount()), specularLineQueriesNeeded())' : '0u'};
  if (count == 0u && u.playerLightPosIntensity.w <= 0.001) { return 0u; }
  return 1u + count;
}`;
    for (const file of [localFile, queryFile, 'specular-shadow-reduce.wgsl']) {
      if (range(graph.files[file], 'specularShadowEmitterCount').text !== expectedCount) throw Error('Specular batch emitter policy drift');
      if (emitters === 9 && range(graph.files[file], 'specularLineQueriesNeeded').text !== `fn specularLineQueriesNeeded() -> bool {
  return !(u.flags0.z > 2.5 && !(u.labMaterialParams.z < -0.5)
    && !(characterCapsuleCount() > 0) && !useCharacterShadowFallback());
}`) throw Error('Specular batch absence policy drift');
    }
    const expectedPlanner = `fn specularQueryRay(ro:vec3f, dir:vec3f, distance:f32, kind:u32)->bool {
  let sample = specularQuerySample;
  specularQuerySample += 1u;
  if (sample != specularQueryLane) { return false; }
  specularQueryOrigin = ro;
  specularQueryDirection = dir;
  specularQueryDistance = distance;
  specularQueryKind = kind;
  specularQueryActive = true;
  return false;
}`;
    const expectedTail = `fn specularEvaluateQuery() {
  if (!specularQueryActive) { return; }
  let ro = specularQueryOrigin;
  let dir = specularQueryDirection;
  let distance = specularQueryDistance;
  let kind = specularQueryKind;
  var blocked = false;
  let characterPhase = select(1u, 0u, kind == 0u);
  for (var phase = 0u; phase < 2u; phase++) {
    if (phase == characterPhase) {
      blocked = characterShadowBlocked(ro, dir, distance - 0.02);
    } else if (kind != 2u) {
      let tP = intersectGravityBody(ro, dir);
      blocked = tP > 0.015 && tP < distance - 0.02;
    }
    if (blocked) { break; }
  }
  specularQueryBlocked = select(0.0, 1.0, blocked);
}`;
    for (const [name, expected] of [['specularQueryRay', expectedPlanner], ['specularEvaluateQuery', expectedTail]]) {
      if (range(files[queryFile], name).text !== expected) throw Error('Specular batch lane source drift');
    }
    const ray = window.EngineShaderChunks.webgpuRay;
    const canonical = ray.createRayShadingWGSL() + ray.createRayShadowLocalWGSL()
      + ray.createRayLineLightShadingWGSL(emitters === 9) + ray.createRayHeaderWGSL(32) + ray.createRayCharacterWGSL();
    const shade = range(canonical, 'shadeInternal').text;
    const localShade = shade.slice(0, shade.indexOf('  let sunDir = normalize(u.sunDirIntensity.xyz);'))
      .replace('fn shadeInternal(', 'fn shadeLocalInternal(') + '  return outCol;\n}';
    if (normalize(range(files[localFile], 'shadeLocalInternal').text) !== normalize(localShade)) throw Error('Specular batch local arithmetic drift');
    for (const name of ['shadowRayOrigin', 'headlampSpotFactor', 'headlampSphereVisibilityAnalytic',
      'headlampBoxVisibilityAnalytic', ...(emitters === 9 ? ['lineLightIrradiance',
        'sphereLineLightVisibilityAnalytic', 'boxLineLightVisibilityAnalytic'] : [])]) {
      if (normalize(range(files[localFile], name).text) !== normalize(range(canonical, name).text)) throw Error(`Specular batch canonical policy drift: ${name}`);
    }
    const headTail = `  if (characterShadowBlocked(ro, lightDir, distToLight - 0.02)) { return 0.0; }
  let tP = intersectGravityBody(ro, lightDir);
  if (tP > 0.015 && tP < distToLight - 0.02) { return 0.0; }`;
    const expectedFunctions = {
      headlampShadow: once(range(canonical, 'headlampShadow').text, headTail,
        '  if (specularCachedBlocked(0u)) { return 0.0; }'),
      specularLightLeaf: `fn specularLightLeaf(leaf: SpecularContinuationLeaf, waterMode: bool) -> vec3f {
  var mainShadows = 1.0;
  var reflectionShadows = 1.0;
  if (waterMode) {
    if (leaf.status == f32(WATER_SEC_SKY)) { return vec3f(0.0); }
    if (!(leaf.status == f32(WATER_SEC_OPAQUE))) { return vec3f(0.0); }
  } else {
    if (leaf.hit.t < 0.0) { return vec3f(0.0); }
    if (!(leaf.useShaded > 0.5)) { return leaf.hit.color; }
    mainShadows = select(u.flags1.z, 0.0, leaf.hit.isGravityBody > 0.5 || leaf.useApprox > 0.5);
    reflectionShadows = u.flags1.z;
  }
  var color = shadeLocalInternal(leaf.ro, leaf.rd, leaf.hit, mainShadows, reflectionShadows);
  return color;
}` };
    const blocked = range(canonical, 'headlampShadowBlocked').text;
    expectedFunctions.headlampShadowBlocked = blocked.slice(0, blocked.indexOf('{') + 1)
      + '\n  let sample = specularCachedSample;\n  specularCachedSample += 1u;'
      + blocked.slice(blocked.indexOf('{') + 1, blocked.indexOf('  if (characterShadowBlocked('))
      + '  return specularCachedBlocked(sample);\n}';
    if (emitters === 9) {
      const point = range(canonical, 'lineLightSampleVisibility').text, start = point.indexOf('{') + 1;
      expectedFunctions.lineLightSampleVisibility = point.slice(0, start)
        + '\n  let sample = specularCachedSample;\n  specularCachedSample += 1u;'
        + point.slice(start, point.indexOf('  let tP = intersectGravityBody('))
        + '  return select(1.0, 0.0, specularCachedBlocked(sample));\n}';
      const char = range(canonical, 'characterBlocksLineLight').text, body = char.indexOf('{') + 1;
      expectedFunctions.characterBlocksLineLight = char.slice(0, body)
        + '\n  let sample = specularCachedSample;\n  specularCachedSample += 1u;'
        + char.slice(body).replace('characterShadowBlocked(ro, dir, distToLight - 0.02)', 'specularCachedBlocked(sample)');
      const call = '    let irr = lineLightIrradiance(pos, normal, a, b, lampCol, physicalRadius, allowShadows);';
      expectedFunctions.shadeLineLights = once(range(canonical, 'shadeLineLights').text, call,
        '    specularCachedEmitter = u32(i) + 1u;\n    specularCachedSample = 0u;\n' + call);
      for (const name of ['characterCapsuleCount', 'characterTriCount', 'useCharacterShadowFallback']) {
        for (const file of [localFile, queryFile]) {
          if (normalize(range(files[file], name).text) !== normalize(range(canonical, name).text)) throw Error('Specular batch character absence drift');
        }
      }
    }
    for (const [name, expected] of Object.entries(expectedFunctions)) {
      if (normalize(range(files[localFile], name).text) !== normalize(expected)) throw Error(`Specular batch lighting policy drift: ${name}`);
    }
    const queryFunctions = {
      headlampShadow: once(range(canonical, 'headlampShadow').text, headTail,
        '  if (specularQueryRay(ro, lightDir, distToLight, 0u)) { return 0.0; }'),
      headlampShadowBlocked: `fn headlampShadowBlocked(ro:vec3f, lightDir:vec3f, distToLight:f32)->bool {
  return specularQueryRay(ro, lightDir, distToLight, 0u);
}`,
      shadowRayOrigin: range(canonical, 'shadowRayOrigin').text,
      headlampSpotFactor: range(canonical, 'headlampSpotFactor').text,
    };
    if (emitters === 9) {
      queryFunctions.lineLightIrradiance = range(canonical, 'lineLightIrradiance').text;
      const point = range(canonical, 'lineLightSampleVisibility').text;
      queryFunctions.lineLightSampleVisibility = point.slice(0, point.indexOf('  for (var i = 0;'))
        + '  if (specularQueryRay(ro, dir, distToLight, 1u)) { return 0.0; }\n  return 1.0;\n}';
      queryFunctions.characterBlocksLineLight = once(range(canonical, 'characterBlocksLineLight').text,
        'if (characterShadowBlocked(ro, dir, distToLight - 0.02)) { return 0.0; }',
        'if (specularQueryRay(ro, dir, distToLight, 2u)) { return 0.0; }');
      for (const name of ['lineLightSampleVisibility', 'characterBlocksLineLight']) {
        queryFunctions[name] = once(queryFunctions[name], 'if (distToLight <= 0.04) { return 1.0; }',
          'if (distToLight <= 0.04) { specularQuerySample += 1u; return 1.0; }');
      }
    }
    for (const [name, expected] of Object.entries(queryFunctions)) {
      if (normalize(range(files[queryFile], name).text) !== normalize(expected)) throw Error(`Specular batch planner policy drift: ${name}`);
    }
    const plannerBody = querySuffix.slice(querySuffix.indexOf('  if (emitter == 0u)'),
      querySuffix.indexOf('  specularEvaluateQuery();'));
    const receiverMain = guard + `  if (gid.z >= 1u) { return; }
  let emitterCount = specularShadowEmitterCount();
${eligibility}
  let leaf = specularStageRecords[recordIndex].leaf;
${leafGuard}
  let pos = leaf.ro + leaf.rd * leaf.hit.t;
  let mode = u.flags0.z;
  var headlampSamples = 1u;
  if (mode < 0.5) { headlampSamples = 1u; }
  else if (mode < 2.5) { headlampSamples = 4u; }
  else { headlampSamples = 1u; }
  var lineSamples = 1u;
  if (mode > 2.5) { lineSamples = 5u; }
  else if (mode > 1.5) { lineSamples = 3u; }
  else { lineSamples = 1u; }
  for (var emitter = 0u; emitter < emitterCount; emitter++) {
    if (emitter == 0u && u.playerLightPosIntensity.w <= 0.001) { continue; }
    let sampleCount = select(lineSamples, headlampSamples, emitter == 0u);
    for (var sample = 0u; sample < sampleCount; sample++) {
      specularQueryLane = sample;
      specularQueryActive = false;
      specularQuerySample = 0u;
      specularQueryBlocked = 0.0;
${plannerBody}
      specularEvaluateQuery();
      specularShadowFlags[recordIndex * 45u + emitter * 5u + sample] = specularQueryBlocked;
    }
  }
}`;
    files[queryFile] = once(files[queryFile], oldPrefix + querySuffix, receiverMain);
    const oldRead = `  let mask = u32(specularStageRecords[specularCachedRecord].blockedMasks[specularCachedEmitter]);
  return (mask & (1u << sample)) != 0u;`;
    const bypass = emitters === 9 ? '  if (specularCachedEmitter > 0u && !specularLineQueriesNeeded()) { return false; }\n' : '';
    const cached = `fn specularCachedBlocked(sample:u32)->bool {
${bypass}${oldRead}
}`;
    if (range(files[localFile], 'specularCachedBlocked').text !== cached) throw Error('Specular batch cached lane policy drift');
    files[localFile] = once(once(files[localFile], completion, ''), cached, `fn specularCachedBlocked(sample:u32)->bool {
${bypass}  return specularShadowFlags[specularCachedRecord * 45u + specularCachedEmitter * 5u + sample] > 0.5;
}`);
    for (const [file, access] of [[queryFile, 'read_write'], [localFile, 'read']]) {
      files[file] += `\n@group(2) @binding(2) var<storage, ${access}> specularShadowFlags: array<f32>;\n`;
    }
    const catalog = getStageCatalog(emitters), binding = { ...m.binding };
    delete binding.shadowReduce;
    return { ...graph, files, manifest: { ...m, bytesPerPixel: 384, diagnosticOnly: true,
      resourceContract, storageMarker: 'external-f32-v3/384+180/receiver-loop',
      defaultEnabled: false, binding, stageCatalog: catalog, stages: catalog.map(s => s.file),
      stageOrder: ['prepare', 'expand', 'shadowQuery', 'lighting', 'solarLighting', 'compose'],
      executionStageIds: [...ids],
      execution,
      shadowQueries: { emitters, activeEmitters: true, samples: 5, defaultEnabled: false, storage: 'external-f32',
        emitterCountFunction: 'specularShadowEmitterCount', directLanes: true,
        ownership: 'eligible query invocation owns external flags[record*45+emitter*5+sample]; lighting owns leaf.color; no completion counter',
        execution: queryExecution },
      layouts: { ...m.layouts, SpecularCompactPixel: layout },
      memoryExamples: m.memoryExamples.map(({ width, height }) => ({ width, height,
        bytes: width * height * 384, MiB: width * height * 384 / 1048576 })) } };
  }
  window.EngineSpecularShadowBatchBuilder = Object.freeze({ createSpecularShadowBatchTransport, getStageCatalog, executionStages, getResourceContract });
})();
