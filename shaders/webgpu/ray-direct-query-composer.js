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
  window.EngineDirectQueryComposer = {composeSkySolarTransport,getStageCatalog};
})();
