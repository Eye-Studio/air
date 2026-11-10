(function () {
  function getStageCatalog() {
    const catalog = window.EngineDirectSkyQueryBuilder.getStageCatalog();
    const at = catalog.findIndex(stage => stage.id === 'directSolarLighting');
    if (at < 0 || catalog.filter(stage => stage.id === 'directSolarLighting').length !== 1)
      throw Error('Direct query composition catalog changed');
    catalog.splice(at, 0,
      {id:'directSolarAirPrepare',file:'direct-solar-air-prepare.wgsl',readonly:false,workgroupsZ:1},
      {id:'directSolarAirBody',file:'direct-solar-air-body.wgsl',readonly:false,workgroupsZ:1});
    return catalog;
  }
  function once(source, before, after) {
    if (!before || source.split(before).length !== 2) throw Error('Direct query composition policy changed');
    return source.replace(before, after);
  }
  function composeSkySolarTransport(base) {
    const sky = window.EngineDirectSkyQueryBuilder.createSkyQueryDirectTransport(base);
    const solar = window.EngineDirectSolarQueryBuilder.createSolarQueryDirectTransport(base);
    const selector = window.EngineWgslModuleSelector, range = selector.functionRange;
    if (sky.manifest.bytesPerPixel !== 464 || solar.manifest.bytesPerPixel !== 48)
      throw Error('Direct query composition ABI changed');
    const solarFile = 'direct-solar-lighting.wgsl', prepareFile = 'direct-solar-air-prepare.wgsl';
    const skyStruct = sky.files[solarFile].match(/struct DirectSkyQuery\s*\{[^}]*\}\s*struct DirectCompactPixel\s*\{[^}]*\}/)?.[0];
    const solarStruct = solar.files[solarFile].match(/struct DirectCompactPixel\s*\{[^}]*\}/)?.[0];
    if (!skyStruct || !solarStruct) throw Error('Direct query composition declarations missing');
    const remap = code => once(code, solarStruct, skyStruct)
      .replaceAll('.solarOrigin', '.skyQueries[0].origin')
      .replaceAll('.solarRoot', '.skyQueries[0].root')
      .replaceAll('.solarState', '.skyViewReady');
    const originalPrepare = range(solar.files[prepareFile], 'directMain').text;
    const guardEnd = originalPrepare.indexOf('  directStageRecords[recordIndex].solarOrigin');
    const loadStart = originalPrepare.indexOf('  let baseUv =');
    const loadEnd = originalPrepare.indexOf('  directPrepareSolarAir(');
    if (guardEnd < 0 || loadStart < guardEnd || loadEnd < loadStart)
      throw Error('Direct query composition gather boundary changed');
    // Sky/ring records are finished already. Only ordinary receivers may reuse
    // slot zero; no second query array or change to the canonical body kernel.
    const prepareMain = originalPrepare.slice(0, guardEnd)
      + originalPrepare.slice(loadStart, loadEnd)
      + `  directStageRecords[recordIndex].skyActive = 0u;
  directStageRecords[recordIndex].skyPhase = 0u;
  directStageRecords[recordIndex].skyExpected = 0u;
  directStageRecords[recordIndex].skyQueries[0] = DirectSkyQuery();
  directStageRecords[recordIndex].skyViewReady = 1u;
  directPrepareSolarAir(camPos, rd, hit, directStageRecords[recordIndex].solarVisibility, recordIndex);
}`;
    let prepare = remap(once(solar.files[prepareFile], originalPrepare, prepareMain));
    prepare = once(prepare, '          directStageRecords[index].skyViewReady = 2u;',
      `          directStageRecords[index].skyViewReady = 2u;
          directStageRecords[index].skyPhase = 1u;
          directStageRecords[index].skyActive = 1u;
          directStageRecords[index].skyExpected = 1u;
          directStageRecords[index].skyQueries[0].state = 1u;`);
    const originalResolve = range(solar.files[solarFile], 'directMain').text;
    let resolveMain = once(originalResolve,
      '  let state = directStageRecords[recordIndex].solarState;',
      `  if (hit.t < 0.0 || hit.isRing > 0.5) { return; }
  let prepared = directStageRecords[recordIndex].solarState;
  let state = select(prepared, 3u, prepared == 2u && directStageRecords[recordIndex].skyQueries[0].state == 2u);`);
    resolveMain = once(resolveMain,
      '  if (hit.t < 0.0 || hit.isRing > 0.5) { return; }\n  directSolarRecord = recordIndex;',
      '  directStageRecords[recordIndex].solarState = state;\n  directSolarRecord = recordIndex;');
    resolveMain = once(resolveMain,
      '    directStageRecords[recordIndex].color = vec3f(0.0); return;',
      `    directStageRecords[recordIndex].skyError = 1u;
    directStageRecords[recordIndex].color = vec3f(0.0); return;`);
    resolveMain = once(resolveMain,
      '    directStageRecords[recordIndex].solarState = 5u;\n    directStageRecords[recordIndex].color = vec3f(0.0);',
      `    directStageRecords[recordIndex].solarState = 5u;
    directStageRecords[recordIndex].skyError = 1u;
    directStageRecords[recordIndex].color = vec3f(0.0);`);
    resolveMain = once(resolveMain, '\n}', `
  if (directSolarConsumed == 1u) {
    directStageRecords[recordIndex].skyQueries[0].state = 3u;
    directStageRecords[recordIndex].skyPhase = 2u;
  }
}`);
    const resolve = remap(once(solar.files[solarFile], originalResolve, resolveMain));
    const files = {};
    for (const [file, code] of Object.entries(sky.files)) {
      if (file === solarFile) {
        files[prepareFile] = selector.selectStageModuleSource(prepare, 'directMain');
        files['direct-solar-air-body.wgsl'] = sky.files['direct-sky-sun-body.wgsl'];
      }
      files[file] = file === solarFile ? selector.selectStageModuleSource(resolve, 'directMain') : code;
    }
    const catalog = getStageCatalog();
    if (Object.keys(files).join() !== catalog.map(stage => stage.file).join())
      throw Error('Direct query composed catalog mismatch');
    return {...sky,files,manifest:{...sky.manifest,stages:Object.keys(files),stageCatalog:catalog,
      executionStageIds:catalog.map(stage=>stage.id),
      stageOrder:catalog.map(stage=>stage.id.slice(6).replace(/^./,c=>c.toLowerCase())),
      solarAirQueries:{version:2,reusedSkySlot:0,originOffset:48,rootOffset:60,stateOffset:76},
      execution:'Tile-major canonical sky queries and resolve; local/solar visibility; surface solar reuses sky slot zero and identical body pipeline; original solar color and compose.',
    }};
  }
  function getLocalStageCatalog() {
    const catalog = getStageCatalog(), at = catalog.findIndex(stage => stage.id === 'directLighting');
    if (at < 0) throw Error('Direct local query catalog changed');
    const local = window.EngineDirectShadowQueryBuilder.getStageCatalog()
      .filter(stage => /^directShadow/.test(stage.id));
    catalog.splice(at, 0, ...local);
    return catalog;
  }
  function composeSkySolarLocalTransport(base) {
    const graph = composeSkySolarTransport(base);
    const shadow = window.EngineDirectShadowQueryBuilder.createShadowQueryDirectTransport(base);
    const selector = window.EngineWgslModuleSelector, range = selector.functionRange;
    const source = shadow.files['direct-shadow-prepare.wgsl'];
    const compact = source.match(/struct DirectCompactPixel\s*\{[^}]*\}/)?.[0];
    const sample = source.match(/struct DirectShadowSample\s*\{[^}]*\}/)?.[0];
    const shared = graph.files['direct-prepare.wgsl']
      .match(/struct DirectSkyQuery\s*\{[^}]*\}\s*struct DirectCompactPixel\s*\{[^}]*\}/)?.[0];
    if (!compact || !sample || !shared || shadow.manifest.bytesPerPixel !== 240)
      throw Error('Direct local query composition ABI changed');
    // Slot roles are disjoint on ordinary rows: rays0..4, maximum distances5..9,
    // nine visibility scalars in position vectors10..12. Sky rows are untouched.
    const helpers = `
fn directLocalLoad(index:u32, lane:u32) -> DirectShadowSample {
  let query = directStageRecords[index].skyQueries[lane];
  return DirectShadowSample(query.origin, query.state, query.position,
    directStageRecords[index].skyQueries[5u + lane].root);
}
fn directLocalStoreSample(index:u32, lane:u32, value:DirectShadowSample) {
  directStageRecords[index].skyQueries[lane] = DirectSkyQuery(value.origin, 0.0, value.direction, value.state);
  directStageRecords[index].skyQueries[5u + lane].root = value.distance;
}
fn directLocalVisibility(index:u32, emitter:u32) -> f32 {
  return directStageRecords[index].skyQueries[10u + emitter / 3u].position[emitter % 3u];
}
fn directLocalStoreVisibility(index:u32, emitter:u32, value:f32) {
  directStageRecords[index].skyQueries[10u + emitter / 3u].position[emitter % 3u] = value;
}
`;
    const remap = text => {
      let code = text.replaceAll('.emitter', '.skyViewReady').replaceAll('.factor', '.skyViewRoot')
        .replaceAll('.sampleCount', '.skyExpected').replaceAll('.queryError', '.skyError')
        .replaceAll('.preparedEmitter', '.skyPhase');
      code = code.replaceAll('directStageRecords[index].samples[lane] = DirectShadowSample(origin, state, direction, distance);',
        'directLocalStoreSample(index, lane, DirectShadowSample(origin, state, direction, distance));')
        .replaceAll('directStageRecords[recordIndex].samples[i] = DirectShadowSample();',
          'directLocalStoreSample(recordIndex, i, DirectShadowSample());')
        .replaceAll('let sample = directStageRecords[recordIndex].samples[lane];',
          'let sample = directLocalLoad(recordIndex, lane);')
        .replace(/\.samples\[(lane|i)\]\.state/g, '.skyQueries[$1].state')
        .replaceAll('directStageRecords[recordIndex].visibility[emitter] = 0.0;',
          'directLocalStoreVisibility(recordIndex, emitter, 0.0);')
        .replaceAll('directStageRecords[recordIndex].visibility[emitter] = clamp(visibility, 0.0, 1.0);',
          'directLocalStoreVisibility(recordIndex, emitter, clamp(visibility, 0.0, 1.0));')
        .replaceAll('directStageRecords[directShadowRecord].visibility[0]',
          'directLocalVisibility(directShadowRecord, 0u)')
        .replaceAll('directStageRecords[directShadowRecord].visibility[directShadowLight + 1u]',
          'directLocalVisibility(directShadowRecord, directShadowLight + 1u)');
      if (/\.samples\[|\.visibility\[/.test(code)) throw Error('Unmapped Direct local query field');
      return code;
    };
    const localStage = (file, edit) => {
      let code = shadow.files[file];
      if (edit) code = edit(code);
      code = once(code, compact, shared);
      return selector.selectStageModuleSource(remap(code) + helpers, 'directMain');
    };
    const prepareFile = 'direct-shadow-prepare.wgsl';
    const prepare = localStage(prepareFile, code => {
      const main = range(code, 'directMain').text;
      const guardEnd = main.indexOf('  let emitter =');
      const loadStart = main.indexOf('  let baseUv =');
      const loadEnd = main.indexOf('  if (hit.t < 0.0');
      if (guardEnd < 0 || loadStart < guardEnd || loadEnd < loadStart)
        throw Error('Direct local gather policy changed');
      const replacement = main.slice(0, guardEnd) + main.slice(loadStart, loadEnd)
        + `  if (hit.t < 0.0 || hit.isRing > 0.5) { return; }
  if (directStageRecords[recordIndex].skyActive != 2u) {
    directStageRecords[recordIndex].skyActive = 2u;
    directStageRecords[recordIndex].skyViewReady = 0u;
    directStageRecords[recordIndex].skyError = 0u;
    for (var emitterIndex = 0u; emitterIndex < 9u; emitterIndex++) {
      directLocalStoreVisibility(recordIndex, emitterIndex, 0.0);
    }
  }
` + main.slice(guardEnd, loadStart) + main.slice(loadEnd);
      return once(code, main, replacement);
    });
    const character = localStage('direct-shadow-character.wgsl', code => once(code, '  let lane = gid.z;',
      '  if (directStageRecords[recordIndex].skyActive != 2u) { return; }\n  let lane = gid.z;'));
    const reduce = localStage('direct-shadow-reduce.wgsl', code => once(code, '  let emitter =',
      '  if (directStageRecords[recordIndex].skyActive != 2u) { return; }\n  let emitter ='));
    const lighting = localStage('direct-lighting.wgsl', code => {
      const main = range(code, 'directMain').text;
      let updated = once(main,
        '  directStageRecords[recordIndex].color = shadeLocalInternal(camPos, rd, hit, 1.0, 1.0);',
        `  directStageRecords[recordIndex].color = shadeLocalInternal(camPos, rd, hit, 1.0, 1.0);
  directStageRecords[recordIndex].skyActive = 0u;
  directStageRecords[recordIndex].skyPhase = 0u;`);
      updated = once(updated, '    directStageRecords[recordIndex].color = vec3f(0.0); return;',
        '    directStageRecords[recordIndex].queryError = 1u;\n    directStageRecords[recordIndex].color = vec3f(0.0); return;');
      return once(code, main, updated);
    });
    let body = graph.files['direct-sky-sun-body.wgsl'];
    body = once(body, '  var direction = vec3f(0.0);\n  if (phase == 0u) {', `  var direction = vec3f(0.0);
  if (directStageRecords[recordIndex].skyActive == 2u) {
    if (directStageRecords[recordIndex].skyPhase != directStageRecords[recordIndex].skyViewReady + 1u
        || lane >= directStageRecords[recordIndex].skyExpected || lane >= 5u
        || directStageRecords[recordIndex].skyQueries[lane].state != 2u) { return; }
    origin = directStageRecords[recordIndex].skyQueries[lane].origin;
    direction = directStageRecords[recordIndex].skyQueries[lane].position;
  } else if (phase == 0u) {`);
    const localBody = range(shadow.files['direct-shadow-body.wgsl'], 'directMain').text;
    const tailStart = localBody.indexOf('  var state =');
    if (tailStart < 0 || !localBody.endsWith('\n}')) throw Error('Direct local body predicate changed');
    const localTail = remap(localBody.slice(tailStart, -2));
    body = once(body, '  let ready = select(4u, 2u, abs(root) <= 3.402823e38);',
      `  if (directStageRecords[recordIndex].skyActive == 2u) {
    if (!(abs(root) <= 3.402823e38)) {
      directStageRecords[recordIndex].skyQueries[lane].state = 0u; return;
    }
    let sample = directLocalLoad(recordIndex, lane);
    let distance = root;
${localTail}
    return;
  }
  let ready = select(4u, 2u, abs(root) <= 3.402823e38);`);
    body = selector.selectStageModuleSource(body + '\n' + sample + helpers, 'directMain');
    const files = {};
    for (const [file, original] of Object.entries(graph.files)) {
      if (file === 'direct-lighting.wgsl') {
        files[prepareFile] = prepare;
        files['direct-shadow-body.wgsl'] = body;
        files['direct-shadow-character.wgsl'] = character;
        files['direct-shadow-reduce.wgsl'] = reduce;
      }
      let code = file === 'direct-lighting.wgsl' ? lighting : original;
      if (['direct-sky-view-body.wgsl', 'direct-sky-sun-body.wgsl', 'direct-solar-air-body.wgsl'].includes(file)) code = body;
      if (file === 'direct-solar-air-prepare.wgsl') code = once(code,
        '  directStageRecords[recordIndex].skyActive = 0u;',
        `  if (directStageRecords[recordIndex].skyActive == 2u) { directStageRecords[recordIndex].skyError = 1u; }
  directStageRecords[recordIndex].skyActive = 0u;`);
      if (file === 'direct-solar-lighting.wgsl') code = once(code,
        '    directStageRecords[directSolarRecord].skyViewReady = 5u; return -1.0;',
        '    directStageRecords[directSolarRecord].skyViewReady = 5u;\n    directStageRecords[directSolarRecord].skyError = 1u; return -1.0;');
      files[file] = code;
    }
    const catalog = getLocalStageCatalog();
    if (Object.keys(files).join() !== catalog.map(stage => stage.file).join())
      throw Error('Direct local composed catalog mismatch');
    const localSchedule = shadow.manifest.executionStageIds.slice(1, -4);
    const schedule = graph.manifest.executionStageIds.flatMap(id => id === 'directLighting' ? [...localSchedule, id] : [id]);
    return {...graph,files,manifest:{...graph.manifest,stageCatalog:catalog,stages:Object.keys(files),
      executionStageIds:schedule,stageOrder:schedule.map(id=>id.slice(6).replace(/^./,c=>c.toLowerCase())),
      layouts:{...graph.manifest.layouts,DirectShadowSample:shadow.manifest.layouts.DirectShadowSample},
      shadowQueries:{version:2,emitters:shadow.manifest.shadowQueries.emitters,samples:5,
        reusedSkyPool:true,activeKind:2,samplesOffset:48,distanceFirstSlot:5,visibilityFirstSlot:10},
      execution:'Canonical sky; per-emitter local gather/body/character/body/reduce; local color; solar visibility and surface extinction. One464B pool and identical body module for four stage IDs.',
    }};
  }
  function getClearStageCatalog() {
    const catalog = getLocalStageCatalog(), at = catalog.findIndex(stage => stage.id === 'directSolarVisibility');
    if (at < 0) throw Error('Direct Sun query catalog changed');
    catalog.splice(at, 0,
      {id:'directSunShadowPrepare',file:'direct-sun-shadow-prepare.wgsl',readonly:false,workgroupsZ:1},
      {id:'directSunShadowBody',file:'direct-sun-shadow-body.wgsl',readonly:false,workgroupsZ:10},
      {id:'directSunShadowCharacter',file:'direct-sun-shadow-character.wgsl',readonly:false,workgroupsZ:10});
    return catalog;
  }
  function composeClearDirectTransport(base) {
    const graph = composeSkySolarLocalTransport(base);
    const selector = window.EngineWgslModuleSelector, range = selector.functionRange;
    const file = 'direct-solar-visibility.wgsl', original = base.files[file];
    const compact = original.match(/struct DirectCompactPixel\s*\{[^}]*\}/)?.[0];
    const shared = graph.files[file].match(/struct DirectSkyQuery\s*\{[^}]*\}\s*struct DirectCompactPixel\s*\{[^}]*\}/)?.[0];
    if (!compact || !shared || /\bdirectSunRecord\b/.test(original)) throw Error('Direct Sun query ABI collision');
    const direction = range(original, 'directionalShadow').text;
    if ((direction.match(/\bintersectGravityBody\(/g) || []).length !== 2
      || (direction.match(/\bcharacterShadowBlocked\(/g) || []).length !== 3)
      throw Error('Directional shadow query policy changed');
    once(direction, '  let ro = pos + normal * 0.025 + lightDir * 0.002;', '');
    once(direction, '    var sampleCount = 10;', '');
    const hard = `    if (receiverIsGravityBody < 0.5) {
      let tP = intersectGravityBody(ro, lightDir);
      if (tP > 0.0) { return 0.0; }
    }
    if (characterShadowBlocked(ro, lightDir, 1.0e20)) {
      return 0.0;
    }
    return 1.0;`;
    let gather = once(direction, hard, `    directSunStore(0u, ro, lightDir, select(3u, 2u, receiverIsGravityBody < 0.5));
    directStageRecords[directSunRecord].skyExpected = 1u;
    return 1.0;`);
    gather = once(gather, `      if (!blocked && receiverIsGravityBody < 0.5) {
        let tP = intersectGravityBody(sampleRo, dir);
        if (tP > 0.0) { blocked = true; }
      }
      if (!blocked && characterShadowBlocked(sampleRo, dir, 1.0e20)) {
        blocked = true;
      }
      if (!blocked) { visibility = visibility + 1.0; }`,
      `      let state = select(select(3u, 2u, receiverIsGravityBody < 0.5), 1u, blocked);
      directSunStore(u32(i), sampleRo, dir, state);`);
    gather = once(gather, '    return visibility / f32(sampleCount);',
      '    directStageRecords[directSunRecord].skyExpected = u32(sampleCount);\n    return 1.0;');
    gather = once(gather, `  if (characterShadowBlocked(ro, lightDir, 1.0e20)) {
    return 0.0;
  }
  return clamp(visibility, 0.0, 1.0);`,
      `  directSunStore(0u, ro, lightDir, 3u);
  directStageRecords[directSunRecord].skyExpected = 1u;
  return clamp(visibility, 0.0, 1.0);`);
    if (/\b(?:intersectGravityBody|characterShadowBlocked)\(/.test(gather)) throw Error('Unsplit directional shadow closure');
    const caller = range(original, 'shadeSolarVisibility').text;
    if ((caller.match(/\bdirectionalShadow\(/g) || []).length !== 1)
      throw Error('Directional solar caller policy changed');
    const main = range(original, 'directMain').text;
    const guardEnd = main.indexOf('  let baseUv =');
    const loadEnd = main.indexOf('  directStageRecords[recordIndex].solarVisibility =');
    if (guardEnd < 0 || loadEnd < guardEnd) throw Error('Directional solar entry policy changed');
    const guardLoad = main.slice(0, loadEnd);
    const prepareMain = guardLoad + `  if (directStageRecords[recordIndex].skyActive == 2u) { directStageRecords[recordIndex].skyError = 1u; }
  directStageRecords[recordIndex].skyActive = 3u;
  directStageRecords[recordIndex].skyPhase = 1u;
  directStageRecords[recordIndex].skyViewReady = 0u;
  directStageRecords[recordIndex].skyExpected = 0u;
  for (var lane = 0u; lane < 10u; lane++) { directStageRecords[recordIndex].skyQueries[lane] = DirectSkyQuery(); }
  directSunRecord = recordIndex;
  directStageRecords[recordIndex].skyViewRoot = shadeSolarVisibility(camPos, rd, hit, 1.0);
}`;
    const helper = `
var<private> directSunRecord:u32;
fn directSunStore(lane:u32, origin:vec3f, direction:vec3f, state:u32) {
  directStageRecords[directSunRecord].skyQueries[lane] = DirectSkyQuery(origin, 0.0, direction, state);
}
`;
    let prepare = once(once(once(original, compact, shared), direction, gather), main, prepareMain) + helper;
    prepare = selector.selectStageModuleSource(prepare, 'directMain');
    let body = graph.files['direct-shadow-body.wgsl'];
    body = once(body, '  } else if (phase == 0u) {', `  } else if (directStageRecords[recordIndex].skyActive == 3u) {
    if (phase != 1u || lane >= directStageRecords[recordIndex].skyExpected || lane >= 10u
        || directStageRecords[recordIndex].skyQueries[lane].state != 2u) { return; }
    origin = directStageRecords[recordIndex].skyQueries[lane].origin;
    direction = directStageRecords[recordIndex].skyQueries[lane].position;
  } else if (phase == 0u) {`);
    body = once(body, `  if (directStageRecords[recordIndex].skyActive == 2u) {
    if (!(abs(root) <= 3.402823e38)) {`,
      `  if (directStageRecords[recordIndex].skyActive == 3u) {
    let state = select(3u, 1u, root > 0.0);
    directStageRecords[recordIndex].skyQueries[lane].state = select(0u, state, abs(root) <= 3.402823e38);
    return;
  }
  if (directStageRecords[recordIndex].skyActive == 2u) {
    if (!(abs(root) <= 3.402823e38)) {`);
    body = selector.selectStageModuleSource(body, 'directMain');
    let character = graph.files['direct-shadow-character.wgsl'];
    character = once(character, '  if (directStageRecords[recordIndex].skyActive != 2u) { return; }',
      '  let sunQuery = directStageRecords[recordIndex].skyActive == 3u;\n  if (directStageRecords[recordIndex].skyActive != 2u && !sunQuery) { return; }');
    character = once(character, 'lane >= 5u', 'lane >= select(5u, 10u, sunQuery)');
    character = once(character, '  let sample = directLocalLoad(recordIndex, lane);',
      `  var sample:DirectShadowSample;
  if (sunQuery) {
    let query = directStageRecords[recordIndex].skyQueries[lane];
    sample = DirectShadowSample(query.origin, query.state, query.position, 1.0e20);
  } else { sample = directLocalLoad(recordIndex, lane); }`);
    character = once(character, 'var state = select(4u, 2u, directStageRecords[recordIndex].skyViewReady == 0u);',
      'var state = select(4u, 2u, !sunQuery && directStageRecords[recordIndex].skyViewReady == 0u);');
    character = once(character, 'characterShadowBlocked(sample.origin, sample.direction, sample.distance - 0.02)',
      'characterShadowBlocked(sample.origin, sample.direction, select(sample.distance - 0.02, 1.0e20, sunQuery))');
    character = selector.selectStageModuleSource(character, 'directMain');
    const reduceMain = guardLoad + `  let count = directStageRecords[recordIndex].skyExpected;
  var visibility = directStageRecords[recordIndex].skyViewRoot;
  var invalid = directStageRecords[recordIndex].skyActive != 3u || directStageRecords[recordIndex].skyPhase != 1u || count > 10u;
  if (!invalid && count > 0u) {
    var sum = 0.0;
    for (var lane = 0u; lane < count; lane++) {
      let state = directStageRecords[recordIndex].skyQueries[lane].state;
      if (state == 4u) { sum += 1.0; }
      else if (state != 1u) { invalid = true; }
    }
    visibility *= sum / f32(count);
  }
  if (invalid) { directStageRecords[recordIndex].skyError = 1u; visibility = 0.0; }
  directStageRecords[recordIndex].solarVisibility = visibility;
  directStageRecords[recordIndex].skyActive = 0u;
  directStageRecords[recordIndex].skyPhase = 0u;
  directStageRecords[recordIndex].skyViewReady = 0u;
}`;
    const reduce = selector.selectStageModuleSource(once(once(original, compact, shared), main, reduceMain), 'directMain');
    const files = {};
    for (const [name, originalCode] of Object.entries(graph.files)) {
      if (name === file) {
        files['direct-sun-shadow-prepare.wgsl'] = prepare;
        files['direct-sun-shadow-body.wgsl'] = body;
        files['direct-sun-shadow-character.wgsl'] = character;
      }
      let code = name === file ? reduce : originalCode;
      if (['direct-sky-view-body.wgsl','direct-sky-sun-body.wgsl','direct-shadow-body.wgsl','direct-solar-air-body.wgsl'].includes(name)) code = body;
      if (name === 'direct-shadow-character.wgsl') code = character;
      if (name === 'direct-solar-air-prepare.wgsl') code = once(code,
        'if (directStageRecords[recordIndex].skyActive == 2u)',
        'if (directStageRecords[recordIndex].skyActive == 2u || directStageRecords[recordIndex].skyActive == 3u)');
      files[name] = code;
    }
    const catalog = getClearStageCatalog();
    if (Object.keys(files).join() !== catalog.map(stage => stage.file).join()) throw Error('Clear Direct catalog mismatch');
    const schedule = graph.manifest.executionStageIds.flatMap(id => id === 'directSolarVisibility'
      ? ['directSunShadowPrepare','directSunShadowBody','directSunShadowCharacter',id] : [id]);
    return {...graph,files,manifest:{...graph.manifest,stageCatalog:catalog,stages:Object.keys(files),executionStageIds:schedule,
      stageOrder:schedule.map(id=>id.slice(6).replace(/^./,c=>c.toLowerCase())),
      directionalQueries:{version:1,activeKind:3,slots:10,hardSamples:1,softSamples:10,analyticSamples:1},
      execution:'Shared464B clear-world Direct: sky, local emitter queries, directional primitive gather/body/character/reduction, surface extinction and color. Five body IDs and two character IDs share modules.',
    }};
  }
  function getQueryDispatchRules(manifest) {
    if (!manifest?.directionalQueries) return null;
    const emitters = manifest.shadowQueries?.emitters;
    if (manifest.directionalQueries.version !== 1 || manifest.shadowQueries?.version !== 2
        || ![1, 9].includes(emitters)) throw Error('Unsupported Direct dispatch policy');
    const local = ['directShadowPrepare','directShadowBody','directShadowCharacter','directShadowBody','directShadowReduce'];
    let expected = ['directPrepare','directSkyViewBody','directSkySunPrepare','directSkySunBody','directSkyResolve',
      ...Array.from({length:emitters},()=>local).flat(), 'directLighting',
      'directSunShadowPrepare','directSunShadowBody','directSunShadowCharacter','directSolarVisibility',
      'directSolarAirPrepare','directSolarAirBody','directSolarLighting','directCompose'];
    if (manifest.queryPhasePruning) {
      if (JSON.stringify(manifest.queryPhasePruning) !== JSON.stringify({version:1,headlampFirstBody:false,lineSecondBody:false}))
        throw Error('Unsupported Direct query phase policy');
      expected = pruneLocalBodyPhases(expected);
    }
    if (manifest.executionStageIds?.join() !== expected.join()) throw Error('Direct dispatch schedule changed');
    const catalog = getClearStageCatalog();
    if (JSON.stringify(manifest.stageCatalog) !== JSON.stringify(catalog)) throw Error('Direct dispatch catalog changed');
    const byId = new Map(catalog.map(stage=>[stage.id,stage.workgroupsZ??1]));
    // Preserve the distinct headlamp/Sun (<2.5) and line (>2.5) boundaries.
    const intervals = [[.5,false,1,1,1],[1.5,true,4,1,10],[2.5,false,4,3,10],
      [2.5,true,1,3,1],[null,false,1,5,1]];
    return Object.freeze({uniformIndex:14,rounding:'f32',intervals:Object.freeze(intervals.map(([upperBound,inclusive,head,line,sun])=>{
      let emitter = -1;
      const depths = expected.map(id=>{
        if (id === 'directShadowPrepare') emitter++;
        if (id === 'directShadowBody' || id === 'directShadowCharacter') return emitter === 0 ? head : line;
        if (id === 'directSunShadowBody' || id === 'directSunShadowCharacter') return sun;
        return byId.get(id);
      });
      return Object.freeze({upperBound,inclusive,depths:Object.freeze(depths)});
    }))});
  }
  function optimizeClearQueryInitialization(graph) {
    if (!getQueryDispatchRules(graph?.manifest) || graph.manifest.localQueryInitialization)
      throw Error('Unsupported Direct local initialization policy');
    const file = 'direct-shadow-prepare.wgsl',prepare = graph.files[file];
    const reset = '  for (var i = 0u; i < 5u; i++) { directLocalStoreSample(recordIndex, i, DirectShadowSample()); }';
    const body = graph.files['direct-shadow-body.wgsl'],character = graph.files['direct-shadow-character.wgsl'];
    const localStart = body?.indexOf('  if (directStageRecords[recordIndex].skyActive == 2u) {');
    const localEnd = body?.indexOf('  } else if',localStart);
    if (!(localStart >= 0 && localEnd > localStart)) throw Error('Direct local initialization guard changed');
    const localBody = body.slice(localStart,localEnd);
    for (const [source,guard] of [[prepare,'  directStageRecords[recordIndex].skyExpected = 0u;'],
      [prepare,'directLocalStoreSample(index, lane, DirectShadowSample(origin, state, direction, distance));'],
      [prepare,'directStageRecords[index].skyQueries[lane].state = 4u;'],
      [localBody,'|| lane >= directStageRecords[recordIndex].skyExpected || lane >= 5u'],
      [localBody,'|| directStageRecords[recordIndex].skyQueries[lane].state != 2u) { return; }'],
      [character,'  if (sample.state != 3u) { return; }']]) {
      if (typeof source !== 'string' || !source.includes(guard)) throw Error('Direct local initialization guard changed');
    }
    // Every pending lane is written by directShadowStore. Clear-only near rays
    // publish state4; consumers return before using their stale ray fields.
    const optimized = once(prepare,reset,'');
    return {...graph,files:{...graph.files,[file]:optimized},manifest:{...graph.manifest,
      localQueryInitialization:Object.freeze({version:1,resetSamples:false})}};
  }
  function resolveQueryDispatchDepths(rules, shadowMode) {
    if (!rules || typeof shadowMode !== 'number' || !Number.isFinite(shadowMode)) return null;
    const mode = Math.fround(shadowMode);
    if (!Number.isFinite(mode)) return null;
    return rules.intervals.find(rule=>rule.upperBound === null
      || (rule.inclusive ? mode <= rule.upperBound : mode < rule.upperBound)).depths;
  }
  function getQueryDemandRules(manifest) {
    if (!getQueryDispatchRules(manifest)) return null;
    let emitter = -1;
    const sourceByOccurrence = manifest.executionStageIds.map(id=>{
      if (id === 'directShadowPrepare') emitter++;
      return id === 'directShadowBody' || id === 'directShadowCharacter' ? emitter : null;
    });
    return Object.freeze({version:1,headlampUniformIndex:35,lineCountUniformIndex:90,
      headlampDisabledAtOrBelow:Math.fround(.001),maxLineCount:8,
      optionalStageIds:Object.freeze(['directShadowBody','directShadowCharacter']),
      sourceByOccurrence:Object.freeze(sourceByOccurrence)});
  }
  function optimizeClearQueryStorageInitialization(graph) {
    if (!getQueryDispatchRules(graph?.manifest) || graph.manifest.localQueryInitialization?.version !== 1
        || graph.manifest.localQueryInitialization.resetSamples !== false || graph.manifest.queryStorageInitialization)
      throw Error('Unsupported Direct query storage initialization policy');
    const primaryFile = 'direct-prepare.wgsl',sunFile = 'direct-sun-shadow-prepare.wgsl';
    const primary = graph.files[primaryFile],sun = graph.files[sunFile];
    const body = graph.files['direct-sky-view-body.wgsl'],character = graph.files['direct-sun-shadow-character.wgsl'];
    const sunStart = body?.indexOf('  } else if (directStageRecords[recordIndex].skyActive == 3u) {');
    const sunEnd = body?.indexOf('  } else if (phase == 0u)',sunStart);
    if (!(sunStart >= 0 && sunEnd > sunStart)) throw Error('Direct query storage guard changed');
    const sunBody = body.slice(sunStart,sunEnd);
    for (const [source,guard] of [[primary,'directStageRecords[recordIndex].skyQueries[0].origin = uCamPos() + localUp * SURFACE_RAY_BIAS;'],
      [body,'if (lane != 0u || directStageRecords[recordIndex].skyViewReady != 1u) { return; }'],
      [graph.files['direct-sky-sun-prepare.wgsl'],'for (var i = 0u; i < 13u; i++) { directStageRecords[recordIndex].skyQueries[i] = DirectSkyQuery(); }'],
      [sun,'directStageRecords[directSunRecord].skyQueries[lane] = DirectSkyQuery(origin, 0.0, direction, state);'],
      [sun,'  directStageRecords[recordIndex].skyExpected = 0u;'],
      [sunBody,'lane >= directStageRecords[recordIndex].skyExpected || lane >= 10u'],
      [sunBody,'directStageRecords[recordIndex].skyQueries[lane].state != 2u) { return; }'],
      [character,'lane >= directStageRecords[recordIndex].skyExpected || lane >= select(5u, 10u, sunQuery)'],
      [character,'  if (sample.state != 3u) { return; }']]) {
      if (typeof source !== 'string' || !source.includes(guard)) throw Error('Direct query storage guard changed');
    }
    const initial = `  directStageRecords[recordIndex] = DirectCompactPixel(color, 1.0,
    -1.0, select(2u, 1u, viewPending), 0u, skyRequested, 0u, 0u, array<DirectSkyQuery, 13>());`;
    const metadata = `  directStageRecords[recordIndex].color = color;
  directStageRecords[recordIndex].solarVisibility = 1.0;
  directStageRecords[recordIndex].skyViewRoot = -1.0;
  directStageRecords[recordIndex].skyViewReady = select(2u, 1u, viewPending);
  directStageRecords[recordIndex].skyPhase = 0u;
  directStageRecords[recordIndex].skyActive = skyRequested;
  directStageRecords[recordIndex].skyError = 0u;
  directStageRecords[recordIndex].skyExpected = 0u;`;
    const sunReset = '  for (var lane = 0u; lane < 10u; lane++) { directStageRecords[recordIndex].skyQueries[lane] = DirectSkyQuery(); }';
    return {...graph,files:{...graph.files,[primaryFile]:once(primary,initial,metadata),[sunFile]:once(sun,sunReset,'')},
      manifest:{...graph.manifest,queryStorageInitialization:Object.freeze({version:1,primaryQueries:false,sunQueries:false})}};
  }
  function composeOptimizedClearDirectTransport(base) {
    return optimizeClearQueryStorageInitialization(optimizeClearQueryInitialization(composeClearDirectTransport(base)));
  }
  function pruneLocalBodyPhases(schedule) {
    let emitter = -1, body = 0;
    return schedule.filter(id=>{
      if (id === 'directShadowPrepare') { emitter++; body = 0; }
      if (id !== 'directShadowBody') return true;
      body++;
      return emitter === 0 ? body !== 1 : body !== 2;
    });
  }
  function optimizeClearQueryPhases(graph) {
    if (!getQueryDispatchRules(graph?.manifest) || graph.manifest.queryPhasePruning
        || graph.manifest.queryStorageInitialization?.version !== 1
        || graph.manifest.queryStorageInitialization.primaryQueries !== false
        || graph.manifest.queryStorageInitialization.sunQueries !== false)
      throw Error('Unsupported Direct query phase policy');
    const range = window.EngineWgslModuleSelector.functionRange;
    const prepare = graph.files['direct-shadow-prepare.wgsl'];
    const helper = `fn directShadowStore(index:u32, lane:u32, pos:vec3f, normal:vec3f, lightPos:vec3f, kind:u32) {
  let delta = lightPos - pos;
  let distance = length(delta);
  if (kind >= 2u && distance <= 0.04) {
    directStageRecords[index].skyQueries[lane].state = 4u;
    return;
  }
  let direction = delta / distance;
  let origin = shadowRayOrigin(pos, normal, direction);
  var state = select(2u, 3u, kind < 2u || kind == 3u);
  if ((kind == 0u || kind == 2u) && directShadowPrimitiveBlocked(origin, direction, distance)) { state = 1u; }
  directLocalStoreSample(index, lane, DirectShadowSample(origin, state, direction, distance));
}`;
    const characterTail = `  if (sample.state != 3u) { return; }
  var state = select(4u, 2u, !sunQuery && directStageRecords[recordIndex].skyViewReady == 0u);
  if (characterShadowBlocked(sample.origin, sample.direction, select(sample.distance - 0.02, 1.0e20, sunQuery))) { state = 1u; }
  directStageRecords[recordIndex].skyQueries[lane].state = state;
}`;
    const characterLoad = `  let sunQuery = directStageRecords[recordIndex].skyActive == 3u;
  if (directStageRecords[recordIndex].skyActive != 2u && !sunQuery) { return; }
  let lane = gid.z;
  if (directStageRecords[recordIndex].skyPhase != directStageRecords[recordIndex].skyViewReady + 1u) { return; }
  if (lane >= directStageRecords[recordIndex].skyExpected || lane >= select(5u, 10u, sunQuery)) { return; }
  var sample:DirectShadowSample;
  if (sunQuery) {
    let query = directStageRecords[recordIndex].skyQueries[lane];
    sample = DirectShadowSample(query.origin, query.state, query.position, 1.0e20);
  } else { sample = directLocalLoad(recordIndex, lane); }
`;
    const main = range(prepare, 'directMain').text;
    const character = range(graph.files['direct-shadow-character.wgsl'], 'directMain').text;
    const body = range(graph.files['direct-shadow-body.wgsl'], 'directMain').text;
    const localStart = body.indexOf('  if (directStageRecords[recordIndex].skyActive == 2u) {');
    const localEnd = body.indexOf('  } else if', localStart);
    const localGuard = `  if (directStageRecords[recordIndex].skyActive == 2u) {
    if (directStageRecords[recordIndex].skyPhase != directStageRecords[recordIndex].skyViewReady + 1u
        || lane >= directStageRecords[recordIndex].skyExpected || lane >= 5u
        || directStageRecords[recordIndex].skyQueries[lane].state != 2u) { return; }
    origin = directStageRecords[recordIndex].skyQueries[lane].origin;
    direction = directStageRecords[recordIndex].skyQueries[lane].position;
`;
    const store = `fn directLocalStoreSample(index:u32, lane:u32, value:DirectShadowSample) {
  directStageRecords[index].skyQueries[lane] = DirectSkyQuery(value.origin, 0.0, value.direction, value.state);
  directStageRecords[index].skyQueries[5u + lane].root = value.distance;
}`;
    const load = `fn directLocalLoad(index:u32, lane:u32) -> DirectShadowSample {
  let query = directStageRecords[index].skyQueries[lane];
  return DirectShadowSample(query.origin, query.state, query.position,
    directStageRecords[index].skyQueries[5u + lane].root);
}`;
    const kinds = [...main.matchAll(/directShadowStore\([^;]*, ([0-3])u\);/g)].map(match=>Number(match[1]));
    const expectedKinds = graph.manifest.shadowQueries.emitters === 1 ? [0,0,1] : [0,0,1,3,2,2];
    const head = main.indexOf('  if (emitter == 0u) {');
    const line = main.indexOf('  let lightIndex = emitter - 1u;');
    const headCalls = (main.slice(head, line < 0 ? undefined : line).match(/directShadowStore\(/g) || []).length;
    if (range(prepare, 'directShadowStore').text !== helper
        || range(prepare, 'directLocalStoreSample').text !== store
        || range(graph.files['direct-shadow-character.wgsl'], 'directLocalLoad').text !== load
        || range(graph.files['direct-shadow-body.wgsl'], 'directLocalLoad').text !== load
        || character.slice(character.indexOf('  let sunQuery =')) !== characterLoad + characterTail
        || !main.includes('  let emitter = directStageRecords[recordIndex].skyViewReady;')
        || head < 0 || headCalls !== 3 || kinds.join() !== expectedKinds.join()
        || (main.match(/directShadowStore\(/g) || []).length !== expectedKinds.length
        || (graph.manifest.shadowQueries.emitters === 9 && line <= head)
        || localStart < 0 || localEnd <= localStart || body.slice(localStart,localEnd) !== localGuard
        || !body.includes('var state = select(3u, 4u, directStageRecords[recordIndex].skyViewReady == 0u);'))
      throw Error('Direct query phase state policy changed');
    // Head rays start character-pending; line rays finish after character.
    // Only remove body dispatches that cannot observe a body-pending lane.
    const schedule = pruneLocalBodyPhases(graph.manifest.executionStageIds);
    return {...graph, manifest:{...graph.manifest,executionStageIds:schedule,
      stageOrder:schedule.map(id=>id.slice(6).replace(/^./,c=>c.toLowerCase())),
      queryPhasePruning:Object.freeze({version:1,headlampFirstBody:false,lineSecondBody:false})}};
  }
  function resolveQueryDispatchMask(rules, demand) {
    if (!rules || !demand || typeof demand !== 'object') return null;
    const finiteF32 = value => typeof value === 'number' && Number.isFinite(value)
      && Number.isFinite(Math.fround(value)) ? Math.fround(value) : null;
    const intensity = finiteF32(demand.headlampIntensity),lines = finiteF32(demand.lineCount);
    const headDisabled = intensity !== null && intensity <= rules.headlampDisabledAtOrBelow;
    // Valid integral uploaded counts agree with i32(characterParams.z + .5).
    // Unknown/fractional counts retain every line query instead of guessing.
    const knownLines = lines !== null && Number.isInteger(lines) && lines >= 0 && lines <= rules.maxLineCount;
    const mask = rules.sourceByOccurrence.map(source=>source === null || (source === 0
      ? !headDisabled : !knownLines || source <= lines));
    return mask.every(Boolean) ? null : Object.freeze(mask);
  }
  window.EngineDirectQueryComposer = {composeSkySolarTransport,getStageCatalog,composeSkySolarLocalTransport,getLocalStageCatalog,
    composeClearDirectTransport,getClearStageCatalog,getQueryDispatchRules,resolveQueryDispatchDepths,getQueryDemandRules,resolveQueryDispatchMask,
    optimizeClearQueryInitialization,optimizeClearQueryStorageInitialization,optimizeClearQueryPhases,composeOptimizedClearDirectTransport};
})();
