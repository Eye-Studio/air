/** Explicit, pure candidate. Hosts own tile storage, immutable inputs and dispatch fences. */
(function () {
  const names = ['prepare', 'expand', 'shadow-query', 'shadow-reduce', 'lighting', 'solar-lighting', 'compose'];
  function getStageCatalog() {
    return names.map(name => ({ id: ('specular-' + name).replace(/-([a-z])/g, (_, c) => c.toUpperCase()),
      file: `specular-${name}.wgsl`, readonly: name === 'compose', workgroupsZ: name === 'shadow-query' ? 5 : 1 }));
  }
  function executionStages(graph) {
    const catalog = getStageCatalog(), ids = graph?.manifest?.executionStageIds;
    if (JSON.stringify(graph?.manifest?.stageCatalog) !== JSON.stringify(catalog) || !Array.isArray(ids)
      || JSON.stringify(ids) !== JSON.stringify(schedule(graph.manifest.shadowQueries?.emitters))) {
      throw Error('Invalid Specular shadow query schedule');
    }
    return ids.map(id => ({ ...catalog.find(stage => stage.id === id) }));
  }
  function schedule(emitters) {
    if (emitters !== 1 && emitters !== 9) throw Error('Invalid Specular emitter bound');
    return ['specularPrepare', 'specularExpand', ...Array.from({ length: emitters }, () =>
      ['specularShadowQuery', 'specularShadowReduce']).flat(), 'specularLighting', 'specularSolarLighting', 'specularCompose'];
  }
  function once(source, before, after) {
    if (!before || source.split(before).length !== 2) throw Error('Specular shadow query source drift');
    return source.replace(before, after);
  }
  function createSpecularShadowQueryTransport(graph, { activeEmitters = true } = {}) {
    if (typeof activeEmitters !== 'boolean') throw TypeError('activeEmitters must be boolean');
    // Dependencies are deliberately resolved here: ray files load lexically before the manifest.
    const selector = window.EngineWgslModuleSelector, builder = window.EngineSpecularTransportBuilder;
    const range = selector.functionRange, ray = window.EngineShaderChunks.webgpuRay;
    const catalog = getStageCatalog(), originals = catalog.filter(s => !s.id.includes('Shadow'));
    if (graph?.manifest?.recordType !== 'SpecularCompactPixel' || graph.manifest.bytesPerPixel !== 384
      || graph.manifest.primaryWater !== false || graph.manifest.tileABI?.bytes !== 16
      || graph.manifest.shadowQueries || graph.manifest.apertureSampleABI
      || graph.manifest.entryPoint !== 'specularMain'
      || graph.manifest.stageOrder?.join() !== 'prepare,expand,lighting,solarLighting,compose'
      || Object.keys(graph.files || {}).join() !== originals.map(s => s.file).join()) {
      throw Error('Expected canonical compact dry Specular graph');
    }
    const source = graph.files['specular-lighting.wgsl'];
    const lineLighting = source.includes('fn lineLightIrradiance('), emitters = lineLighting ? 9 : 1;
    const canonical = ray.createRayShadowLocalWGSL() + ray.createRayLineLightShadingWGSL(lineLighting)
      + ray.createRayShadingWGSL() + ray.createRayHeaderWGSL(32) + ray.createRayCharacterWGSL();
    const normalize = text => text.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, '');
    // This proof must fail closed if canonical character absence ever changes.
    const absencePolicies = [
      'fn characterCapsuleCount() -> i32 { return i32(u.labMaterialParams.z + 0.5); }',
      'fn characterTriCount() -> i32 { return i32(u.characterParams.x + 0.5); }',
      `fn useCharacterShadowFallback() -> bool {
  return characterCapsuleCount() <= 0 && characterTriCount() <= 0 && u.characterShadow.w > 0.0;
}`,
      `fn characterShadowBlocked(ro: vec3f, rd: vec3f, maxDist: f32) -> bool {
  if (u.labMaterialParams.z < -0.5) {
    return characterBvhQuery(ro, rd, maxDist, i32(-u.labMaterialParams.z), i32(u.labMaterialParams.w), true) > 0.0;
  }
  return characterShadowHitDistance(ro, rd, maxDist) > 0.0;
}`,
      `fn characterShadowHitDistance(ro: vec3f, rd: vec3f, maxDist: f32) -> f32 {
  if (u.labMaterialParams.z < -0.5) {
    return characterBvhHit(ro, rd, maxDist, i32(-u.labMaterialParams.z), i32(u.labMaterialParams.w));
  }
  let capsuleCount = characterCapsuleCount();
  if (capsuleCount > 0) {
    var best = -1.0;
    for (var i = 0; i < capsuleCount; i = i + 1) {
      let t = intersectCapsule(ro, rd, charCapsuleA(i), charCapsuleB(i), charCapsuleRadius(i));
      if (t > 0.0 && t < maxDist && (best < 0.0 || t < best)) {
        best = t;
      }
    }
    return best;
  }
  if (!useCharacterShadowFallback()) {
    return -1.0;
  }
  let radius = u.characterShadow.w;
  let up = characterShadowUpDir();
  let halfSegment = radius * 3.0;
  let a = u.characterShadow.xyz - up * halfSegment;
  let b = u.characterShadow.xyz + up * halfSegment;
  let t = intersectCapsule(ro, rd, a, b, radius);
  if (t > 0.0 && t < maxDist) {
    return t;
  }
  return -1.0;
}`];
    if (lineLighting) for (const expected of absencePolicies) {
      const name = expected.match(/^fn (\w+)/)[1];
      if (normalize(range(canonical, name).text) !== normalize(expected)
        || normalize(range(source, name).text) !== normalize(expected)) {
        throw Error(`Specular shadow query source drift: ${name}`);
      }
    }
    const policies = ['headlampShadow', 'headlampShadowBlocked', 'headlampSphereVisibilityAnalytic',
      'headlampBoxVisibilityAnalytic', 'shadowRayOrigin', 'headlampSpotFactor',
      ...(lineLighting ? ['characterBlocksLineLight', 'characterLineLightVisibilityAnalytic',
        'lineLightSampleVisibility', 'lineLightIrradiance', 'shadeLineLights', 'closestPointOnLineSegment',
        'sphereLineLightVisibilityAnalytic', 'boxLineLightVisibilityAnalytic'] : [])];
    for (const name of policies) {
      if (normalize(range(source, name).text) !== normalize(range(canonical, name).text)) {
        throw Error(`Specular shadow query source drift: ${name}`);
      }
    }
    const shade = range(canonical, 'shadeInternal').text;
    const localShade = shade.slice(0, shade.indexOf('  let sunDir = normalize(u.sunDirIntensity.xyz);'))
      .replace('fn shadeInternal(', 'fn shadeLocalInternal(') + '  return outCol;\n}';
    if (normalize(range(source, 'shadeLocalInternal').text) !== normalize(localShade)) {
      throw Error('Specular local arithmetic source drift');
    }
    const leafFn = range(source, 'specularLightLeaf').text;
    const expectedLeaf = `fn specularLightLeaf(leaf: SpecularContinuationLeaf, waterMode: bool) -> vec3f {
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
}`;
    if (normalize(leafFn) !== normalize(expectedLeaf)) throw Error('Specular reflected leaf policy drift');
    const oldStruct = source.match(/struct SpecularCompactPixel\s*\{[^}]*\}/)?.[0];
    const expected = builder.declaration('SpecularCompactPixel', [
      ...['isSpecular', 'usePassThrough', 'atmosphereDist', 'pad'].map(name => ({ name, type: 'f32' })),
      { name: 'base', type: 'SpecularStageBase' }, { name: 'leaf', type: 'SpecularContinuationLeaf' }]);
    if (!oldStruct || normalize(oldStruct) !== normalize(expected)) throw Error('Specular compact layout drift');
    const baseLayout = graph.manifest.layouts.SpecularStageBase, leafLayout = graph.manifest.layouts.SpecularContinuationLeaf;
    if (baseLayout.stride !== 192 || leafLayout.stride !== 176
      || graph.manifest.layouts.SpecularCompactPixel.stride !== 384) throw Error('Specular compact layout drift');
    for (const [name, abi] of [['SpecularStageBase', baseLayout], ['SpecularContinuationLeaf', leafLayout],
      ['Hit', graph.manifest.layouts.Hit]]) {
      const declaration = builder.declaration(name, abi.members);
      for (const code of Object.values(graph.files)) {
        const actual = code.match(new RegExp(`struct ${name}\\s*\\{[^}]*\\}`))?.[0];
        if (!actual || normalize(actual) !== normalize(declaration)) throw Error(`Specular layout source drift: ${name}`);
      }
    }
    const fields = [...graph.manifest.layouts.SpecularCompactPixel.members.map(({ name, type }) => ({ name, type })),
      { name: 'blockedMasks', type: 'array<f32, 9>' }, { name: 'queryLanes', type: 'array<f32, 5>' }];
    const recordLayout = builder.layout(fields, { f32: { size: 4, alignment: 4 },
      SpecularStageBase: baseLayout, SpecularContinuationLeaf: leafLayout,
      'array<f32, 9>': { size: 36, alignment: 4 }, 'array<f32, 5>': { size: 20, alignment: 4 } });
    if (recordLayout.stride !== 448) throw Error('Specular shadow query layout drift');
    const files = Object.fromEntries(Object.entries(graph.files).map(([file, code]) =>
      [file, once(code, oldStruct, builder.declaration('SpecularCompactPixel', fields))]));
    const countHelper = `
${lineLighting ? `fn specularLineQueriesNeeded() -> bool {
  return !(u.flags0.z > 2.5 && !(u.labMaterialParams.z < -0.5)
    && !(characterCapsuleCount() > 0) && !useCharacterShadowFallback());
}
` : ''}
fn specularShadowEmitterCount() -> u32 {
${activeEmitters ? `  if (u.flags0.y < 0.5 || u.flags1.z < 0.5) { return 0u; }
  let count = ${lineLighting ? 'select(0u, u32(lineLightCount()), specularLineQueriesNeeded())' : '0u'};
  if (count == 0u && u.playerLightPosIntensity.w <= 0.001) { return 0u; }
  return 1u + count;` : `  return ${emitters}u;`}
}
`;
    const main = range(files['specular-lighting.wgsl'], 'specularMain').text;
    const boundary = '  if (gid.z >= 1u) { return; }';
    const guard = main.slice(0, main.indexOf(boundary));
    if (!main.includes(boundary) || !guard.includes('arrayLength(&specularStageRecords)')) throw Error('Specular tile guard drift');
    const eligibility = '  if (specularStageRecords[recordIndex].isSpecular < 0.5 || specularStageRecords[recordIndex].base.applyReflection < 0.5) { return; }';
    if (!main.includes(eligibility)) throw Error('Specular eligibility drift');
    const emitterGuard = `  let emitterCount = specularShadowEmitterCount();
  let cursor = specularStageRecords[recordIndex].pad;
  if (!(cursor >= 0.0 && cursor < f32(emitterCount))) { return; }
  let emitter = u32(cursor);
`;
    // Plan canonical sampling with neutral primitives, then evaluate the selected ray once.
    // Returning clear avoids query-result-dependent changes to subsequent sample numbering.
    let query = files['specular-lighting.wgsl'];
    const replaceFn = (code, name, replacement) => once(code, range(code, name).text, replacement);
    for (const name of ['headlampSphereVisibilityAnalytic', 'headlampBoxVisibilityAnalytic',
      ...(lineLighting ? ['sphereLineLightVisibilityAnalytic', 'boxLineLightVisibilityAnalytic'] : [])]) {
      const fn = range(query, name).text;
      query = replaceFn(query, name, fn.slice(0, fn.indexOf('{')) + '{ return 1.0; }');
    }
    query = replaceFn(query, 'headlampShadowBlocked', `fn headlampShadowBlocked(ro:vec3f, lightDir:vec3f, distToLight:f32)->bool {
  return specularQueryRay(ro, lightDir, distToLight, 0u);
}`);
    const headTail = `  if (characterShadowBlocked(ro, lightDir, distToLight - 0.02)) { return 0.0; }
  let tP = intersectGravityBody(ro, lightDir);
  if (tP > 0.015 && tP < distToLight - 0.02) { return 0.0; }`;
    query = once(query, headTail, '  if (specularQueryRay(ro, lightDir, distToLight, 0u)) { return 0.0; }');
    if (lineLighting) {
      const point = range(query, 'lineLightSampleVisibility').text;
      const prefix = point.slice(0, point.indexOf('  for (var i = 0;'));
      query = replaceFn(query, 'lineLightSampleVisibility', prefix
        + '  if (specularQueryRay(ro, dir, distToLight, 1u)) { return 0.0; }\n  return 1.0;\n}');
      query = once(query, 'if (characterShadowBlocked(ro, dir, distToLight - 0.02)) { return 0.0; }',
        'if (specularQueryRay(ro, dir, distToLight, 2u)) { return 0.0; }');
      // Near-light samples still occupy their canonical slot even though no ray is queried.
      for (const name of ['lineLightSampleVisibility', 'characterBlocksLineLight']) {
        const fn = range(query, name).text;
        query = replaceFn(query, name, once(fn,
          'if (distToLight <= 0.04) { return 1.0; }',
          'if (distToLight <= 0.04) { specularQuerySample += 1u; return 1.0; }'));
      }
    }
    const queryHelpers = countHelper + `
var<private> specularQueryLane: u32;
var<private> specularQuerySample: u32;
var<private> specularQueryBlocked: f32;
var<private> specularQueryOrigin: vec3f;
var<private> specularQueryDirection: vec3f;
var<private> specularQueryDistance: f32;
var<private> specularQueryKind: u32;
var<private> specularQueryActive: bool;
fn specularQueryRay(ro:vec3f, dir:vec3f, distance:f32, kind:u32)->bool {
  let sample = specularQuerySample;
  specularQuerySample += 1u;
  if (sample != specularQueryLane) { return false; }
  specularQueryOrigin = ro;
  specularQueryDirection = dir;
  specularQueryDistance = distance;
  specularQueryKind = kind;
  specularQueryActive = true;
  return false;
}
fn specularEvaluateQuery() {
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
}
`;
    const queryMain = guard + `  if (gid.z >= 5u) { return; }
  specularQueryActive = false;
  specularStageRecords[recordIndex].queryLanes[gid.z] = 0.0;
${emitterGuard}
${eligibility}
  let leaf = specularStageRecords[recordIndex].leaf;
  if (leaf.hit.t < 0.0 || !(leaf.useShaded > 0.5) || leaf.hit.emission > 0.001 || u.flags0.y < 0.5) { return; }
  let pos = leaf.ro + leaf.rd * leaf.hit.t;
  specularQueryLane = gid.z;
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
  }${lineLighting ? ` else {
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
    files['specular-shadow-query.wgsl'] = selector.selectStageModuleSource(once(query, main, queryMain) + queryHelpers, 'specularMain');
    const reduceMain = guard + `  if (gid.z != 0u) { return; }
${emitterGuard}  var mask = 0u;
  for (var lane = 0u; lane < 5u; lane++) {
    if (specularStageRecords[recordIndex].queryLanes[lane] > 0.5) { mask |= 1u << lane; }
  }
  specularStageRecords[recordIndex].blockedMasks[emitter] = f32(mask);
  specularStageRecords[recordIndex].pad = f32(emitter + 1u);
}`;
    files['specular-shadow-reduce.wgsl'] = selector.selectStageModuleSource(once(files['specular-lighting.wgsl'], main, reduceMain) + countHelper, 'specularMain');
    let lighting = files['specular-lighting.wgsl'];
    const blocked = range(lighting, 'headlampShadowBlocked').text;
    const tailStart = blocked.indexOf('  if (characterShadowBlocked(');
    lighting = replaceFn(lighting, 'headlampShadowBlocked', blocked.slice(0, blocked.indexOf('{') + 1)
      + '\n  let sample = specularCachedSample;\n  specularCachedSample += 1u;'
      + blocked.slice(blocked.indexOf('{') + 1, tailStart) + '  return specularCachedBlocked(sample);\n}');
    lighting = once(lighting, headTail, '  if (specularCachedBlocked(0u)) { return 0.0; }');
    if (lineLighting) {
      const point = range(lighting, 'lineLightSampleVisibility').text;
      const bodyStart = point.indexOf('{') + 1;
      const terrain = point.indexOf('  let tP = intersectGravityBody(');
      lighting = replaceFn(lighting, 'lineLightSampleVisibility', point.slice(0, bodyStart)
        + '\n  let sample = specularCachedSample;\n  specularCachedSample += 1u;'
        + point.slice(bodyStart, terrain) + '  return select(1.0, 0.0, specularCachedBlocked(sample));\n}');
      const char = range(lighting, 'characterBlocksLineLight').text;
      lighting = replaceFn(lighting, 'characterBlocksLineLight', char.slice(0, char.indexOf('{') + 1)
        + '\n  let sample = specularCachedSample;\n  specularCachedSample += 1u;'
        + char.slice(char.indexOf('{') + 1).replace('characterShadowBlocked(ro, dir, distToLight - 0.02)', 'specularCachedBlocked(sample)'));
      const call = '    let irr = lineLightIrradiance(pos, normal, a, b, lampCol, physicalRadius, allowShadows);';
      lighting = once(lighting, call, '    specularCachedEmitter = u32(i) + 1u;\n    specularCachedSample = 0u;\n' + call);
    }
    lighting = once(lighting, main, once(main, '  let leaf = specularStageRecords[recordIndex].leaf;',
      `  if (specularStageRecords[recordIndex].pad != f32(specularShadowEmitterCount())) { return; }
  specularCachedRecord = recordIndex;
  specularCachedEmitter = 0u;
  specularCachedSample = 0u;
  let leaf = specularStageRecords[recordIndex].leaf;`));
    lighting += countHelper + `
var<private> specularCachedRecord:u32;
var<private> specularCachedEmitter:u32;
var<private> specularCachedSample:u32;
fn specularCachedBlocked(sample:u32)->bool {
${lineLighting ? '  if (specularCachedEmitter > 0u && !specularLineQueriesNeeded()) { return false; }\n' : ''}  let mask = u32(specularStageRecords[specularCachedRecord].blockedMasks[specularCachedEmitter]);
  return (mask & (1u << sample)) != 0u;
}
`;
    files['specular-lighting.wgsl'] = selector.selectStageModuleSource(lighting, 'specularMain');
    files['specular-prepare.wgsl'] = once(files['specular-prepare.wgsl'],
      '  specularStageRecords[recordIndex].pad = continuation.pad;', '  specularStageRecords[recordIndex].pad = 0.0;');
    const orderedFiles = Object.fromEntries(catalog.map(stage => [stage.file, files[stage.file]]));
    return { ...graph, files: orderedFiles, manifest: { ...graph.manifest, diagnosticOnly: true,
      bytesPerPixel: 448, stageCatalog: catalog, stages: catalog.map(s => s.file),
      stageOrder: ['prepare', 'expand', 'shadowQuery', 'shadowReduce', 'lighting', 'solarLighting', 'compose'],
      binding: { ...graph.manifest.binding, shadowQuery: 'read_write', shadowReduce: 'read_write' },
      execution: 'prepare -> expand -> repeated shadowQuery(z5)/shadowReduce(z1) -> lighting -> solarLighting -> compose; immutable tile inputs; host masks inactive emitter pairs',
      executionStageIds: schedule(emitters), shadowQueries: { emitters, activeEmitters, samples: 5,
        emitterCountFunction: 'specularShadowEmitterCount',
        maskEncoding: 'numeric f32 integer 0..31', counter: 'pad', defaultEnabled: false,
        ownership: 'query writes all five lane results; reduce owns mask and pad; lighting owns leaf.color',
        execution: 'prepare, expand, repeated query(z5)/reduce(z1), lighting, solarLighting, compose; host masks repetitions beyond emitter count; identical immutable tile inputs' },
      layouts: { ...graph.manifest.layouts, SpecularCompactPixel: recordLayout },
      memoryExamples: graph.manifest.memoryExamples.map(({ width, height }) => ({ width, height,
        bytes: width * height * 448, MiB: width * height * 448 / 1048576 })) } };
  }
  window.EngineSpecularShadowQueryBuilder = Object.freeze({ createSpecularShadowQueryTransport, getStageCatalog, executionStages });
})();
